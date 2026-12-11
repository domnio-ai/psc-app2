// Puts the cursor in the field a Fix button asked for. The field can be missing, hidden or
// disabled for a moment (a panel opening, a list still loading), and a re-render can take the
// focus back: so keep trying, a frame at a time, for up to `timeoutMs`, until it holds. Stops at
// once when the person clicks or types, so it never takes the cursor away from them.
export function focusWhenReady(find: () => HTMLElement | null, timeoutMs = 2000): void {
  if (typeof window === "undefined") return;
  const started = performance.now();
  let stopped = false;
  let scrolled = false;
  const stop = () => {
    stopped = true;
    document.removeEventListener("pointerdown", stop, true);
    document.removeEventListener("keydown", stop, true);
  };
  document.addEventListener("pointerdown", stop, true);
  document.addEventListener("keydown", stop, true);
  const tick = () => {
    if (stopped) return;
    const field = find();
    const ready = field && !(field as HTMLInputElement).disabled && field.getClientRects().length > 0;
    if (ready && document.activeElement !== field) {
      if (!scrolled) {
        field.scrollIntoView({ block: "center" });
        scrolled = true;
      }
      field.focus({ preventScroll: true });
    }
    if (performance.now() - started < timeoutMs) requestAnimationFrame(tick);
    else stop();
  };
  requestAnimationFrame(tick);
}
