import { StrictMode } from "react";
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

// After an update the old file names no longer exist, so a tab opened before the update cannot
// load a screen's code ("Unable to preload CSS"). Reload once to pick up the new version; the
// guard stops a reload loop if the files are genuinely missing.
const RELOAD_KEY = "redesy.reloadedForUpdate";
window.addEventListener("vite:preloadError", (event) => {
  let last = 0;
  try { last = Number(sessionStorage.getItem(RELOAD_KEY) || 0); } catch { /* storage blocked */ }
  if (Date.now() - last < 30000) return;
  event.preventDefault();
  try { sessionStorage.setItem(RELOAD_KEY, String(Date.now())); } catch { /* storage blocked */ }
  window.location.reload();
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AppErrorBoundary><App /></AppErrorBoundary>
  </StrictMode>,
);



