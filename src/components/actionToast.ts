// A short confirmation shown after a window closes on a finished action ("Report approved…"),
// so the outcome stays visible on the page the person returns to. One at a time; it leaves by
// itself after a few seconds or when its close button is pressed.

let current: HTMLElement | null = null;
let timer: number | undefined;

export function showActionToast(message: string, tone: "success" | "info" | "error" = "success") {
  if (typeof document === "undefined") return;
  current?.remove();
  window.clearTimeout(timer);
  const toast = document.createElement("div");
  toast.className = `app-action-toast ${tone}`;
  toast.setAttribute("role", tone === "error" ? "alert" : "status");
  const text = document.createElement("span");
  text.textContent = message;
  const close = document.createElement("button");
  close.type = "button";
  close.setAttribute("aria-label", "Dismiss message");
  close.textContent = "×";
  close.onclick = () => toast.remove();
  toast.append(text, close);
  document.body.append(toast);
  current = toast;
  timer = window.setTimeout(() => toast.remove(), tone === "error" ? 12000 : 7000);
}
