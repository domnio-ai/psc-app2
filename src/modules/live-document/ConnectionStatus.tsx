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

const tone = (status: LiveDocumentStatus) => {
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
        className={`live-document__status live-document__status--${tone(status)}`}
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
