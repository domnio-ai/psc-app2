import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Page } from "@playwright/test";
// @ts-expect-error plain JS helper shared with the backend tests
import { createLiveTestDatabase, seedTask, seedUsers } from "../../backend/test/support/live-db.js";

export const API_PORT = 8100;
export const COLLAB_PORT = 8110;
export const WEB_PORT = 5273;
export const WEB_ORIGIN = `http://127.0.0.1:${WEB_PORT}`;

const root = path.resolve(import.meta.dirname, "..", "..");
const backendDir = path.join(root, "backend");
export const seedFile = path.join(root, "e2e", ".seed.json");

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

/**
 * Creates an isolated test database, seeds it, and starts the API (8100) and
 * Vite (5273) against it. The collab server (8110) starts too once
 * backend/src/collab-server.js exists. Requires TEST_DATABASE_ADMIN_URL.
 * Returns a stop() that kills the processes and drops the database.
 */
export async function startStack(): Promise<{ seed: Seed; stop: () => Promise<void> }> {
  if (!process.env.TEST_DATABASE_ADMIN_URL) throw new Error("TEST_DATABASE_ADMIN_URL is required for e2e tests.");
  const db = await createLiveTestDatabase();
  const children: ChildProcess[] = [];
  const stop = async () => {
    for (const child of children) if (child.exitCode === null) child.kill();
    await db.drop();
  };
  try {
    const users = await seedUsers(db.pool);
    const { assignmentId, taskId } = await seedTask(db.pool, users);
    const apiUrl = `http://127.0.0.1:${API_PORT}/api`;
    const seed: Seed = { apiUrl, users, assignmentId, taskId };
    writeFileSync(seedFile, JSON.stringify(seed, null, 2));

    const backendEnv = {
      ...process.env,
      DATABASE_URL: db.url,
      JWT_SECRET: "e2e-jwt-secret-for-playwright-0123456789",
      FRONTEND_ORIGIN: WEB_ORIGIN,
      UPLOAD_DIR: mkdtempSync(path.join(tmpdir(), "app2-e2e-uploads-")),
      SMTP_ENABLED: "false",
    };
    const launch = (args: string[], cwd: string, env: NodeJS.ProcessEnv) => {
      const child = spawn(process.execPath, args, { cwd, env, stdio: "ignore", windowsHide: true });
      children.push(child);
      return child;
    };

    const api = launch(["src/server.js"], backendDir, { ...backendEnv, PORT: String(API_PORT) });
    await waitFor(`http://127.0.0.1:${API_PORT}/api/auth/login-directory`, api, "API");

    if (existsSync(path.join(backendDir, "src", "collab-server.js"))) {
      const collab = launch(["src/collab-server.js"], backendDir, { ...backendEnv, COLLAB_PORT: String(COLLAB_PORT) });
      await waitFor(`http://127.0.0.1:${COLLAB_PORT}/`, collab, "Collab server");
    }

    const vite = launch(
      [path.join(root, "node_modules", "vite", "bin", "vite.js"), "--host", "127.0.0.1", "--port", String(WEB_PORT), "--strictPort"],
      root,
      { ...process.env, VITE_API_URL: apiUrl },
    );
    await waitFor(`${WEB_ORIGIN}/`, vite, "Vite");
    return { seed, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}

/** Logs in over the API and stores the session exactly as the app does (storedSessionToken in src/api.ts). */
export async function loginAs(page: Page, seed: Seed, role: Role) {
  const user = seed.users[role];
  const response = await page.request.post(`${seed.apiUrl}/auth/login`, {
    data: { email: user.email, password: user.password },
  });
  if (!response.ok()) throw new Error(`Login as ${role} failed with ${response.status()}`);
  const { token, user: profile } = await response.json();
  await page.addInitScript(
    ([key, value]) => localStorage.setItem(key, value),
    ["psc-app2-session", JSON.stringify({ token, user: profile })] as const,
  );
}
