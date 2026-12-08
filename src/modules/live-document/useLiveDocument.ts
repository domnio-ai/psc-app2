// The collaborative session behind one live document: Y.Doc, offline copy (IndexedDB),
// Hocuspocus provider, DocumentView and the connection state the status line shows.
import { useCallback, useEffect, useRef, useState } from "react";
import * as Y from "yjs";
import { IndexeddbPersistence } from "y-indexeddb";
import { HocuspocusProvider, type HocuspocusProviderWebsocket } from "@hocuspocus/provider";
import { fetchDocumentView, LiveDocumentApiError, type DocumentView } from "./liveDocumentApi";

/** Close code the collab server uses when a connection's access changed (e.g. the report locked). */
const ACCESS_CHANGED = 4403;
/** Asset tokens last 1 h; fetch a new DocumentView (and token) well before that. */
const VIEW_REFRESH_MS = 45 * 60 * 1000;
/** Retries after the API could not be reached or failed (5xx): 2 s, doubling, at most 60 s. */
const VIEW_RETRY_FIRST_MS = 2_000;
const VIEW_RETRY_MAX_MS = 60_000;

export type LiveSession = { ydoc: Y.Doc; provider: HocuspocusProvider };

export type LiveConnection = {
  /** null until the first connection attempt settles. */
  online: boolean | null;
  synced: boolean;
  unsyncedChanges: number;
  /** 'session': the sign-in expired; 'access': this user may no longer open the document. */
  problem: "session" | "access" | null;
  /** Scope the collab server granted on the current connection. */
  scope: "read-write" | "readonly" | null;
};

/** Someone else with the document open. `cursor` is their selection as Yjs relative positions. */
export type Peer = { clientId: number; userId: string; name: string; colour: string; cursor: { anchor: unknown; head: unknown } | null };

const INITIAL_CONNECTION: LiveConnection = { online: null, synced: false, unsyncedChanges: 0, problem: null, scope: null };

/** The provider's own socket (one per document: the server closes the whole socket on access changes). */
const socketOf = (provider: HocuspocusProvider): HocuspocusProviderWebsocket => provider.configuration.websocketProvider;

/**
 * Opens a new socket so the provider authenticates again with the current token. Messages queued
 * while the socket was closed are dropped: the sync handshake on open sends everything the server
 * lacks, so they are redundant, and a long queue would exceed the server's pre-auth queue limit.
 */
function reconnect(provider: HocuspocusProvider) {
  const socket = socketOf(provider);
  const open = () => {
    // messageQueue is private in the typings; it is a plain array on the socket provider (4.9.0).
    (socket as unknown as { messageQueue: unknown[] }).messageQueue = [];
    void socket.connect();
  };
  if (socket.status === "disconnected") return open();
  const afterClose = () => {
    socket.off("disconnect", afterClose);
    open();
  };
  socket.on("disconnect", afterClose);
  socket.disconnect();
}

export function useLiveDocument({ documentId, token, userId }: { documentId: string; token: string; userId: string }) {
  const tokenRef = useRef(token);
  const assetTokenRef = useRef("");
  /** Fires "change" when the asset token changes, so images shown without one can load. */
  const assetTokenEvents = useRef(new EventTarget());
  const viewRequest = useRef(0);
  const viewRetry = useRef<{ timer: number | undefined; delay: number }>({ timer: undefined, delay: 0 });
  const refreshViewRef = useRef<() => Promise<void>>(async () => undefined);
  const [view, setView] = useState<DocumentView | null>(null);
  const [viewError, setViewError] = useState<string | null>(null);
  const [session, setSession] = useState<LiveSession | null>(null);
  const [connection, setConnection] = useState<LiveConnection>(INITIAL_CONNECTION);
  const [peers, setPeers] = useState<Peer[]>([]);

  /** Fetches the DocumentView (access, lock, asset token). Keeps the last good view on failure. */
  const refreshView = useCallback(async () => {
    const request = ++viewRequest.current;
    window.clearTimeout(viewRetry.current.timer);
    try {
      const next = await fetchDocumentView(documentId, tokenRef.current);
      if (request !== viewRequest.current) return;
      viewRetry.current.delay = 0;
      if (assetTokenRef.current !== next.assetToken) {
        assetTokenRef.current = next.assetToken;
        assetTokenEvents.current.dispatchEvent(new Event("change"));
      }
      setView(next);
      setViewError(null);
      setConnection((current) => (current.problem === "access" ? { ...current, problem: null } : current));
    } catch (error) {
      if (request !== viewRequest.current) return;
      const status = error instanceof LiveDocumentApiError ? error.status : 0;
      if (status === 401) setConnection((current) => ({ ...current, problem: "session" }));
      else if (status === 403 || status === 404) {
        setConnection((current) => ({ ...current, problem: "access" }));
        setViewError(error instanceof Error ? error.message : "You cannot open this document.");
      } else {
        setViewError(error instanceof Error ? error.message : "The document could not be loaded.");
        // Unreachable or failing API: try again, so a short outage on open does not leave the
        // document without its view (lock state, asset token) until the next 45-minute refresh.
        if (status === 0 || status >= 500) {
          const retry = viewRetry.current;
          retry.delay = Math.min(VIEW_RETRY_MAX_MS, retry.delay ? retry.delay * 2 : VIEW_RETRY_FIRST_MS);
          retry.timer = window.setTimeout(() => void refreshViewRef.current(), retry.delay);
        }
      }
    }
  }, [documentId]);
  refreshViewRef.current = refreshView;

  useEffect(() => {
    setView(null);
    setViewError(null);
    // Asset tokens name one document: never show this document's images with another's token.
    assetTokenRef.current = "";
    void refreshView();
    const timer = window.setInterval(() => void refreshView(), VIEW_REFRESH_MS);
    const retry = viewRetry.current;
    return () => {
      window.clearInterval(timer);
      window.clearTimeout(retry.timer);
      retry.delay = 0;
      // Ignore a request still in flight (and do not let its failure schedule a retry).
      viewRequest.current += 1;
    };
  }, [refreshView]);

  // Y.Doc + offline copy first, then the provider: local text is loaded before any server state
  // arrives, and both merge (Yjs never overwrites the offline copy with an empty server state).
  useEffect(() => {
    const ydoc = new Y.Doc();
    // One offline copy per user: on a shared computer, edits one person left unsent must never
    // be synced later under the next person's sign-in.
    const persistence = new IndexeddbPersistence(`app2-doc:${userId}:${documentId}`, ydoc);
    let provider: HocuspocusProvider | null = null;
    let cancelled = false;
    setSession(null);
    setConnection(INITIAL_CONNECTION);
    setPeers([]);

    persistence.whenSynced
      .catch(() => undefined) // No IndexedDB (e.g. a locked-down profile): edit online only.
      .then(() => {
        if (cancelled) return;
        const live = new HocuspocusProvider({
          url: `${window.location.origin.replace(/^http/, "ws")}/collab`,
          name: `document:${documentId}`,
          document: ydoc,
          token: () => tokenRef.current,
        });
        provider = live;
        const readCounters = () =>
          setConnection((current) => ({ ...current, synced: live.isSynced, unsyncedChanges: live.unsyncedChanges }));
        live.on("status", ({ status }: { status: string }) => {
          setConnection((current) => ({
            ...current,
            online: status === "connected" ? true : status === "disconnected" ? false : current.online,
            synced: live.isSynced,
            unsyncedChanges: live.unsyncedChanges,
          }));
        });
        live.on("synced", readCounters);
        live.on("unsyncedChanges", readCounters);
        let grantedScope: LiveConnection["scope"] = null;
        live.on("authenticated", ({ scope }: { scope: LiveConnection["scope"] }) => {
          // Access changed on the server (locked, unlocked, reassigned): read the new view.
          if (grantedScope !== null && grantedScope !== scope) void refreshView();
          grantedScope = scope;
          setConnection((current) => ({ ...current, scope, problem: null }));
        });
        live.on("authenticationFailed", () => {
          // Stop retrying with a token the server refused; edits keep going to IndexedDB.
          socketOf(live).disconnect();
          setConnection((current) => ({ ...current, problem: "session", scope: null }));
          // 401 confirms an ended session; 403/404 means access was withdrawn.
          void refreshView();
        });
        live.on("close", ({ event }: { event: CloseEvent }) => {
          readCounters();
          if (event?.code === ACCESS_CHANGED) void refreshView();
        });
        live.on(
          "awarenessChange",
          ({ states }: { states: Array<{ clientId: number; user?: { id?: string; name?: string; color?: string }; cursor?: { anchor: unknown; head: unknown } | null }> }) => {
          const peers = states
            .filter((state) => state.clientId !== ydoc.clientID && state.user?.name)
            .map((state) => ({
              clientId: state.clientId,
              userId: String(state.user!.id ?? ""),
              name: String(state.user!.name),
              colour: String(state.user!.color ?? "#64748b"),
              cursor: state.cursor ?? null,
            }));
          // The caret extension sets this user's awareness while Tiptap builds the editor, which
          // happens during a render: update after it, never inside it.
          queueMicrotask(() => {
            if (!cancelled) setPeers(peers);
          });
          },
        );
        setSession({ ydoc, provider: live });
      });

    return () => {
      cancelled = true;
      provider?.destroy();
      void persistence.destroy();
      ydoc.destroy();
    };
  }, [documentId, userId, refreshView]);

  // A new session token (signed in again, or replaced): authenticate again on a new socket,
  // keeping the Y.Doc and its unsent edits, and refresh the view and asset token.
  useEffect(() => {
    if (tokenRef.current === token) return;
    tokenRef.current = token;
    setConnection((current) => (current.problem === "session" ? { ...current, problem: null } : current));
    if (session) reconnect(session.provider);
    void refreshView();
  }, [token, session, refreshView]);

  return { view, viewError, session, connection, peers, refreshView, assetTokenRef, assetTokenEvents, tokenRef };
}
