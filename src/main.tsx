import { StrictMode, Suspense, lazy } from "react";
import { createRoot } from "react-dom/client";

/* Central stylesheet manifest; feature-only styles remain with their components. */
import "./app-styles.css";
/* Browser guards and theme setup run before React paints the workspace. */
import "./text-encoding-guard";
import { applyStoredThemeToDocument } from "./theme-preferences";
import App from "./App";
import AppErrorBoundary from "./AppErrorBoundary";

// Apply the saved device theme before React paints the login or authenticated shell.
applyStoredThemeToDocument();

// TEMPORARY dev-only route /dev/live-document/:id for the live document editor e2e test.
// REMOVE IN TASK 10. import.meta.env.DEV is false in production builds, so this branch and its
// lazy chunk are dropped there.
const devLiveDocumentId = import.meta.env.DEV ? /^\/dev\/live-document\/([^/]+)\/?$/.exec(window.location.pathname)?.[1] : undefined;
const DevLiveDocumentPage = import.meta.env.DEV ? lazy(() => import("./modules/live-document/DevLiveDocumentPage")) : null;

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AppErrorBoundary>
      {devLiveDocumentId && DevLiveDocumentPage ? (
        <Suspense fallback={null}>
          <DevLiveDocumentPage documentId={decodeURIComponent(devLiveDocumentId)} />
        </Suspense>
      ) : (
        <App />
      )}
    </AppErrorBoundary>
  </StrictMode>,
);



