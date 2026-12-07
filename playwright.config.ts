import { defineConfig } from "@playwright/test";
import { WEB_ORIGIN } from "./e2e/support/ports";

export default defineConfig({
  testDir: "./e2e",
  testMatch: "**/*.spec.ts",
  globalSetup: "./e2e/support/global-setup.ts",
  fullyParallel: false,
  workers: 1,
  timeout: 120_000,
  expect: { timeout: 30_000 },
  reporter: "list",
  use: {
    baseURL: WEB_ORIGIN,
    // No traces: they record request headers and localStorage, i.e. session tokens. A failure
    // screenshot and the stack logs under test-results/stack-logs (redacted) are kept instead.
    trace: "off",
    screenshot: "only-on-failure",
  },
});
