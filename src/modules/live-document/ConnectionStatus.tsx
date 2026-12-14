import { useEffect, useState } from "react";
import type { LiveConnection, Peer } from "./useLiveDocument";

/** Status texts, character for character (plan 2026-12-07, global constraints). */
export const LIVE_STATUS = {
  saved: "Saved",
  saving: "Saving…",
  offline: "Offline: your changes are kept on this computer and will sync",
  locked: "Read-only: submitted for review",
  readOnly: "Read-only",
  sessionEnded: "Your session has ended. Sign in again to keep syncing; your changes are kept on this computer.",
  noAccess: "You can no longer open this document.",
} as const;

export type LiveDocumentStatus = (typeof LIVE_STATUS)[keyof typeof LIVE_STATUS];

type StatusInput = {
  connection: LiveConnection;
  /** The DocumentView says this user may edit (and the document is not locked). */
  canEdit: boolean;
  locked: boolean;
};

export function liveDocumentStatus({ connection, canEdit, locked }: StatusInput): LiveDocumentStatus {
  if (locked) return LIVE_STATUS.locked;
  if (connection.problem === "access") return LIVE_STATUS.noAccess;
  if (connection.problem === "session") return LIVE_STATUS.sessionEnded;
  if (!canEdit || connection.scope === "readonly") return LIVE_STATUS.readOnly;
  if (connection.online === false) return LIVE_STATUS.offline;
  if (connection.online === null || !connection.synced || connection.unsyncedChanges > 0) return LIVE_STATUS.saving;
  return LIVE_STATUS.saved;
}

/** How long the status stays on "Saving…" after the last change reached the server. */
export const SAVED_SETTLE_MS = 900;

/**
 * The status as shown: "Saving…" while someone types, "Saved" once changes stop and the server
 * has them all. Each keystroke reaches the server within milliseconds, so the raw status flips
 * Saving/Saved on every key: shown as is, the status line flickers while typing.
 */
export function useSteadyStatus(status: LiveDocumentStatus): LiveDocumentStatus {
  const [shown, setShown] = useState(status);
  useEffect(() => {
    if (!(status === LIVE_STATUS.saved && shown === LIVE_STATUS.saving)) {
      if (status !== shown) setShown(status);
      return;
    }
    const timer = window.setTimeout(() => setShown(status), SAVED_SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [status, shown]);
  return shown;
}

export const statusTone = (status: LiveDocumentStatus) => {
  if (status === LIVE_STATUS.saved) return "saved";
  if (status === LIVE_STATUS.saving) return "saving";
  if (status === LIVE_STATUS.offline) return "offline";
  if (status === LIVE_STATUS.locked || status === LIVE_STATUS.readOnly) return "read-only";
  return "problem";
};

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]!.toUpperCase())
    .join("") || "?";

/** The save/connection status line and who else has the document open. */
export default function ConnectionStatus({ status, peers }: { status: LiveDocumentStatus; peers: Peer[] }) {
  return (
    <div className="live-document__status-bar">
      <p
        className={`live-document__status live-document__status--${statusTone(status)}`}
        role="status"
        aria-live="polite"
        data-testid="live-document-status"
      >
        {status}
      </p>
      {peers.length > 0 && (
        <ul className="live-document__presence" aria-label="Also editing">
          {peers.map((peer) => (
            <li key={peer.clientId} className="live-document__avatar" style={{ backgroundColor: peer.colour }} title={peer.name}>
              <span aria-hidden="true">{initials(peer.name)}</span>
              <span className="live-document__visually-hidden">{peer.name}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
