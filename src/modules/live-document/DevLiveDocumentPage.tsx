// TEMPORARY dev-only page for /dev/live-document/:id (e2e/live-editor.spec.ts).
// REMOVE IN TASK 10, when the editor is wired into task reports. Loaded only when
// import.meta.env.DEV (see main.tsx), so it is not in production builds.
import { useEffect, useState } from "react";
import LiveDocumentEditor, { type LiveDocumentEditorHandle, type LiveDocumentSection } from "./LiveDocumentEditor";

const SESSION_KEY = "psc-app2-session";
const COLOURS = ["#2563eb", "#7c3aed", "#db2777", "#ea580c", "#16a34a", "#0891b2"];

type StoredSession = { token: string; user: { id: string; name: string } };

const readSession = (): StoredSession | null => {
  try {
    const raw = localStorage.getItem(SESSION_KEY) || sessionStorage.getItem(SESSION_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed?.token && parsed?.user?.id ? { token: String(parsed.token), user: { id: String(parsed.user.id), name: String(parsed.user.name ?? "") } } : null;
  } catch {
    return null;
  }
};

const colourFor = (id: string) => COLOURS[[...id].reduce((sum, character) => sum + character.charCodeAt(0), 0) % COLOURS.length]!;

export default function DevLiveDocumentPage({ documentId }: { documentId: string }) {
  const [session, setSession] = useState(readSession);
  const [sections, setSections] = useState<LiveDocumentSection[]>([]);

  // A sign-in in another tab (or a test replacing the session) hands the editor the new token.
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === SESSION_KEY) setSession(readSession());
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  if (!session) return <main style={{ padding: 24 }}>Sign in to APP2 in this browser first, then reload this page.</main>;
  return (
    <main style={{ padding: 24, maxWidth: 960, margin: "0 auto" }}>
      <h1 style={{ fontSize: 18 }}>Live document (development only)</h1>
      <p style={{ fontSize: 13 }}>Sections: {sections.map((section) => section.title || "Untitled").join(" · ") || "none"}</p>
      <LiveDocumentEditor
        documentId={documentId}
        token={session.token}
        user={{ id: session.user.id, name: session.user.name, colour: colourFor(session.user.id) }}
        onSectionsChange={setSections}
        // The e2e test drives the toolbar handle through this (dev page only).
        ref={(handle) => {
          (window as unknown as { liveDocumentEditor?: LiveDocumentEditorHandle | null }).liveDocumentEditor = handle;
        }}
      />
    </main>
  );
}
