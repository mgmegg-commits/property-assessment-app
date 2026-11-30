/** Shared pieces for the server tests: a fresh app on a random port, with its own data folder. */
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildApp, type AppConfig, type AppOptions } from "../src/app.js";
import { openDatabase, type Db } from "../src/db.js";
import { migrate } from "../src/migrate.js";

export const V1_WEB = fileURLToPath(new URL("../../v1-web/", import.meta.url));
export const FIXTURES = fileURLToPath(new URL("../../../tests/fixtures/", import.meta.url));
export const USERNAME = "cecil";
export const PASSWORD = "test-password";

/** A whole app configuration for tests: a fresh data folder each time. */
export function testConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    env: "production",
    username: USERNAME,
    password: PASSWORD,
    sessionSecret: "a-test-session-secret-0123456789",
    secureCookies: false,
    dataDir: mkdtempSync(path.join(tmpdir(), "crb-data-")),
    draftModel: "claude-opus-5-5",
    trainingExamples: 3,
    claudeConfigured: false,
    ...overrides,
  };
}

export interface CallResult {
  status: number;
  headers: Headers;
  text: string;
  body: Buffer;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- test responses are checked field by field
  json: any;
}

export interface TestApp {
  db: Db;
  config: AppConfig;
  base: string;
  /** Calls the app with this test's sign-in cookie (after signIn()). */
  call(method: string, url: string, body?: unknown, headers?: Record<string, string>): Promise<CallResult>;
  /** Calls the app with no cookie. */
  anonymous(method: string, url: string, body?: unknown, headers?: Record<string, string>): Promise<CallResult>;
  signIn(): Promise<void>;
  close(): Promise<void>;
}

export async function startTestApp(options: Partial<Omit<AppOptions, "config" | "db">> & { config?: Partial<AppConfig>; db?: Db } = {}): Promise<TestApp> {
  const config = testConfig(options.config);
  const db = options.db ?? openDatabase(config.dataDir);
  if (!options.db) migrate(db);
  const app = buildApp({ version: "test", ...options, config, db });
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", () => resolve()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  let cookie = "";

  const request = async (withCookie: boolean, method: string, url: string, body?: unknown, headers: Record<string, string> = {}): Promise<CallResult> => {
    const raw = body instanceof Buffer || body instanceof Uint8Array || typeof body === "string";
    const response = await fetch(base + url, {
      method,
      redirect: "manual",
      headers: { ...(withCookie && cookie ? { cookie } : {}), ...(body !== undefined && !raw ? { "content-type": "application/json" } : {}), ...headers },
      body: body === undefined ? undefined : raw ? (body as BodyInit) : JSON.stringify(body),
    });
    const buffer = Buffer.from(await response.arrayBuffer());
    const text = buffer.toString("utf8");
    let json = null;
    try { json = JSON.parse(text); } catch { /* not JSON */ }
    return { status: response.status, headers: response.headers, text, body: buffer, json };
  };

  return {
    db, config, base,
    call: (method, url, body, headers) => request(true, method, url, body, headers),
    anonymous: (method, url, body, headers) => request(false, method, url, body, headers),
    async signIn() {
      const response = await request(false, "POST", "/api/login", { username: USERNAME, password: PASSWORD });
      if (response.status !== 200) throw new Error(`sign-in failed: ${response.text}`);
      cookie = String(response.headers.get("set-cookie")).split(";")[0]!;
    },
    async close() {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      if (!options.db) db.close();
      await rm(config.dataDir, { recursive: true, force: true });
    },
  };
}
