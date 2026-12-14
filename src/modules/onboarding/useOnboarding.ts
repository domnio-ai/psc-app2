import { useCallback, useEffect, useRef, useState } from "react";
import { api, type OnboardingState } from "../../api";

/** Which screen counts as doing a "Getting started" step. */
const STEP_FOR_SCREEN: Record<string, string> = {
  Tasks: "open-tasks",
  "Document Repository": "browse-repository",
  Notifications: "notifications",
};

/**
 * New members' onboarding: whether to show the welcome, and the dashboard checklist.
 * Pass an empty token until the member is signed in (and has set their own password).
 */
export function useOnboarding(token: string, activeScreen: string) {
  const [state, setState] = useState<OnboardingState | null>(null);
  const marking = useRef(new Set<string>());

  const refresh = useCallback(async () => {
    if (!token) { setState(null); return; }
    try {
      setState(await api.onboarding(token));
    } catch {
      setState(null);
    }
  }, [token]);

  useEffect(() => { void refresh(); }, [refresh]);

  // Visiting a screen ticks its step (only while the checklist is showing).
  useEffect(() => {
    const key = STEP_FOR_SCREEN[activeScreen];
    if (!token || !key || !state?.checklist.visible) return;
    if (state.checklist.steps.find((step) => step.key === key)?.done || marking.current.has(key)) return;
    marking.current.add(key);
    api.onboardingStep(token, key).then(refresh).catch(() => marking.current.delete(key));
  }, [activeScreen, token, state, refresh]);

  // Coming back to the dashboard picks up steps done elsewhere (such as writing in a report).
  useEffect(() => {
    if (activeScreen === "Dashboard" && state?.checklist.visible) void refresh();
  }, [activeScreen]);

  return {
    state,
    refresh,
    finishWelcome: async () => { await api.onboardingWelcomed(token); await refresh(); },
    dismiss: async () => { await api.onboardingDismiss(token); await refresh(); },
    replay: async () => { await api.onboardingReplay(token); marking.current.clear(); await refresh(); },
  };
}
