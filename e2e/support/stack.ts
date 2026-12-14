import { spawn, type ChildProcess } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Transform } from "node:stream";
import type { Page } from "@playwright/test";
import { createRequire } from "node:module";
// @ts-expect-error plain JS helper shared with the backend tests
import { createLiveTestDatabase, seedTask, seedUsers } from "../../backend/test/support/live-db.js";
import { API_PORT, COLLAB_PORT, WEB_ORIGIN, WEB_PORT } from "./ports";

export { API_PORT, COLLAB_PORT, WEB_ORIGIN, WEB_PORT };

const root = path.resolve(import.meta.dirname, "..", "..");
const backendDir = path.join(root, "backend");
const pg = createRequire(path.join(backendDir, "package.json"))("pg");
const logDir = path.join(root, "test-results", "stack-logs");
export const seedFile = path.join(root, "e2e", ".seed.json");
/** Process id of the running collab server (the stack restarts it when it dies). */
export const collabPidFile = path.join(root, "e2e", ".collab.pid");
/** How long the stack waits before restarting a collab server that died. */
const COLLAB_RESTART_DELAY_MS = 2_000;

/** Test-only signing secret of the e2e API and collab processes (tests sign expired tokens with it). */
export const E2E_JWT_SECRET = "e2e-jwt-secret-for-playwright-0123456789";
/** Set by startStack in the runner process; Playwright passes it to the test workers. Never log it. */
export const E2E_DATABASE_URL_ENV = "E2E_DATABASE_URL";

export type Role = "owner" | "manager" | "reviewer" | "member" | "outsider";
export type SeedUser = { id: string; email: string; password: string; role: string };
export type Seed = {
  apiUrl: string;
  users: Record<Role, SeedUser>;
  assignmentId: string;
  taskId: string;
};

async function waitFor(url: string, child: ChildProcess, label: string, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`${label} exited early with code ${child.exitCode}`);
    try {
      const response = await fetch(url);
      if (response.status < 500) return;
    } catch {
      /* not up yet */
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`${label} did not become ready at ${url}`);
}

/** Replaces connection URLs, JWTs and bearer tokens in child output before it reaches a log file. */
const redactor = (secrets: string[]) =>
  new Transform({
    transform(chunk, _encoding, done) {
      let text = String(chunk);
      for (const secret of secrets) if (secret) text = text.split(secret).join("[redacted]");
      text = text
        .replace(/postgres(?:ql)?:\/\/\S+/gi, "[redacted-db-url]")
        .replace(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g, "[redacted-jwt]")
        .replace(/(bearer\s+)\S+/gi, "$1[redacted]")
        .replace(/([?&]access=)[^&\s"']+/gi, "$1[redacted]");
      done(null, text);
    },
  });

/** Waits for a child to exit (kills it first if it is running). */
const stopChild = (child: ChildProcess) =>
  new Promise<void>((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) return resolve();
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
    }, 10_000);
    child.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
    child.kill();
  });

/**
 * Creates an isolated test database, seeds it, and starts the API (8100), the collab server
 * (8110) and Vite (5273) against it. Requires TEST_DATABASE_ADMIN_URL, which is not passed on
 * to the child processes. Child output goes to test-results/stack-logs/*.log with secrets
 * redacted. Returns a stop() that waits for the processes to exit, drops the database and
 * deletes the seed file.
 */
export async function startStack(): Promise<{ seed: Seed; stop: () => Promise<void> }> {
  if (!process.env.TEST_DATABASE_ADMIN_URL) throw new Error("TEST_DATABASE_ADMIN_URL is required for e2e tests.");
  const db = await createLiveTestDatabase();
  const children: ChildProcess[] = [];
  let stopped = false;
  const stop = async () => {
    if (stopped) return;
    stopped = true;
    await Promise.all(children.map(stopChild));
    await db.drop();
    rmSync(seedFile, { force: true });
    rmSync(collabPidFile, { force: true });
    delete process.env[E2E_DATABASE_URL_ENV];
  };
  try {
    const users = await seedUsers(db.pool);
    const { assignmentId, taskId } = await seedTask(db.pool, users);
    const apiUrl = `http://127.0.0.1:${API_PORT}/api`;
    const seed: Seed = { apiUrl, users, assignmentId, taskId };
    writeFileSync(seedFile, JSON.stringify(seed, null, 2));
    process.env[E2E_DATABASE_URL_ENV] = db.url;

    const { TEST_DATABASE_ADMIN_URL: adminUrl, ...inherited } = process.env;
    delete inherited[E2E_DATABASE_URL_ENV];
    const secrets = [adminUrl ?? "", db.url, E2E_JWT_SECRET];
    const backendEnv = {
      ...inherited,
      DATABASE_URL: db.url,
      JWT_SECRET: E2E_JWT_SECRET,
      FRONTEND_ORIGIN: WEB_ORIGIN,
      UPLOAD_DIR: mkdtempSync(path.join(tmpdir(), "app2-e2e-uploads-")),
      SMTP_ENABLED: "false",
    };
    mkdirSync(logDir, { recursive: true });
    const launch = (label: string, args: string[], cwd: string, env: NodeJS.ProcessEnv, append = false) => {
      const child = spawn(process.execPath, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
      children.push(child);
      const log = createWriteStream(path.join(logDir, `${label}.log`), { flags: append ? "a" : "w" });
      const redact = redactor(secrets);
      child.stdout?.pipe(redact, { end: false });
      child.stderr?.pipe(redact, { end: false });
      redact.pipe(log);
      child.once("exit", () => redact.end());
      return child;
    };

    // The backend's default Felix address (127.0.0.1:8100) is this test API's own port: Felix
    // requests would call the API itself until it stops answering. Point Felix at a closed port.
    const api = launch("api", ["src/server.js"], backendDir, { ...backendEnv, PORT: String(API_PORT), AI_RESEARCH_URL: "http://127.0.0.1:9" });
    await waitFor(`http://127.0.0.1:${API_PORT}/api/auth/login-directory`, api, "API");

    if (existsSync(path.join(backendDir, "src", "collab-server.js"))) {
      // Supervised like a service: when it dies (a test kills it), it is started again.
      const launchCollab = (restart: boolean): ChildProcess => {
        const collab = launch("collab", ["src/collab-server.js"], backendDir, { ...backendEnv, COLLAB_PORT: String(COLLAB_PORT) }, restart);
        writeFileSync(collabPidFile, String(collab.pid));
        collab.once("exit", () => {
          if (!stopped) setTimeout(() => !stopped && launchCollab(true), COLLAB_RESTART_DELAY_MS);
        });
        return collab;
      };
      await waitFor(`http://127.0.0.1:${COLLAB_PORT}/`, launchCollab(false), "Collab server");
    }

    const vite = launch(
      "vite",
      [path.join(root, "node_modules", "vite", "bin", "vite.js"), "--host", "127.0.0.1", "--port", String(WEB_PORT), "--strictPort"],
      root,
      {
        ...inherited,
        VITE_API_URL: apiUrl,
        FRONTEND_ORIGIN: WEB_ORIGIN,
        COLLAB_PROXY_TARGET: `ws://127.0.0.1:${COLLAB_PORT}`,
      },
    );
    await waitFor(`${WEB_ORIGIN}/`, vite, "Vite");
    return { seed, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}

/**
 * Kills the collab server at once (no clean shutdown: edits it held but had not stored are gone)
 * and waits until the stack has started it again. For tests in the worker processes.
 */
export async function restartCollab({ whileDown }: { whileDown?: () => Promise<void> } = {}) {
  const pid = Number(readFileSync(collabPidFile, "utf8"));
  process.kill(pid, "SIGKILL");
  await whileDown?.();
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (Number(readFileSync(collabPidFile, "utf8")) !== pid) {
      try {
        const response = await fetch(`http://127.0.0.1:${COLLAB_PORT}/`);
        if (response.status < 500) return;
      } catch {
        /* starting */
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("The collab server was not restarted.");
}

/** The whole suite logs the same seeded people in many times, past the real login limit (10 per
 *  person per 15 minutes). Only the isolated test database is touched. */
async function clearLoginLimits() {
  const url = process.env[E2E_DATABASE_URL_ENV];
  if (!url) return;
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    await client.query("DELETE FROM auth_rate_limit_buckets");
  } finally {
    await client.end();
  }
}

/** Logs in over the API and returns the session as the app stores it (storedSessionToken in src/api.ts). */
export async function loginSession(page: Page, seed: Seed, role: Role) {
  const user = seed.users[role];
  await clearLoginLimits();
  const response = await page.request.post(`${seed.apiUrl}/auth/login`, {
    data: { email: user.email, password: user.password },
  });
  if (!response.ok()) throw new Error(`Login as ${role} failed with ${response.status()}`);
  const { token, user: profile } = await response.json();
  return { token: String(token), user: profile };
}

/** Logs in over the API and stores the session exactly as the app does, before any page script runs. */
export async function loginAs(page: Page, seed: Seed, role: Role) {
  const session = await loginSession(page, seed, role);
  await page.addInitScript(
    ([key, value]) => {
      // Only on the first load of this page: a test may replace the session later on purpose.
      if (!sessionStorage.getItem("e2e-session-seeded")) {
        localStorage.setItem(key, value);
        sessionStorage.setItem("e2e-session-seeded", "1");
      }
    },
    ["psc-app2-session", JSON.stringify(session)] as const,
  );
  return session;
}
