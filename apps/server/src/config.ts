/**
 * Server settings, all from environment variables. Secrets (APP_USERNAME,
 * APP_PASSWORD, SESSION_SECRET, ANTHROPIC_API_KEY) stay on the server and are
 * never logged or sent to a browser.
 *
 * Everything the app keeps (the SQLite database and every photo) lives under
 * one folder, DATA_DIR. On Render that's the persistent disk at /var/data.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

export type AppEnv = "production" | "development";

export interface Config {
  port: number;
  host: string;
  /** "development" is a test copy that may load test data; "production" is a real copy. */
  env: AppEnv;
  /** Import the test backup in `fixturesDir` the first time the database is empty. */
  loadFixtures: boolean;
  fixturesDir: string | null;
  /** v1's front end, built from a pinned commit (apps/v1-web). */
  v1Web: string;
  logLevel: LogLevel;
  /** The one sign-in. */
  username: string;
  password: string;
  /** Signs the sign-in cookie. */
  sessionSecret: string;
  /** Mark the cookie Secure (when every address is HTTPS, as on Render). */
  secureCookies: boolean;
  /** The database is <dataDir>/reports.sqlite; photos and PDFs are under <dataDir>/files. */
  dataDir: string;
  draftModel: string;
  trainingExamples: number;
  /** Whether a Claude API key is set. Drafting explains itself when it isn't. */
  claudeConfigured: boolean;
}

export const LOG_LEVELS = ["silent", "error", "warn", "info", "debug"] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

const required = (name: string, what: string) => z.string({ error: `Set ${name}, ${what}.` }).min(1, `Set ${name}, ${what}.`);

const Env = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  HOST: z.string().min(1).default("0.0.0.0"),
  APP_ENV: z.enum(["production", "development"], { error: "APP_ENV must be production or development." }).default("production"),
  LOAD_FIXTURES: z.enum(["0", "1"], { error: "LOAD_FIXTURES must be 0 or 1." }).default("0"),
  FIXTURES_DIR: z.string().min(1).optional(),
  V1_WEB: z.string().min(1).optional(),
  LOG_LEVEL: z.enum(LOG_LEVELS, { error: `LOG_LEVEL must be one of ${LOG_LEVELS.join(", ")}.` }).default("info"),
  APP_USERNAME: required("APP_USERNAME", "the username to sign in with"),
  APP_PASSWORD: required("APP_PASSWORD", "the password to sign in with"),
  SESSION_SECRET: z.string({ error: "Set SESSION_SECRET to a long random string." }).min(16, "SESSION_SECRET must be at least 16 characters."),
  SECURE_COOKIES: z.enum(["0", "1"], { error: "SECURE_COOKIES must be 0 or 1." }).default("0"),
  DATA_DIR: z.string().min(1).default("data"),
  DRAFT_MODEL: z.string().min(1).default("claude-opus-5-5"),
  TRAINING_EXAMPLES: z.coerce.number().int().min(0).max(10).default(3),
  ANTHROPIC_API_KEY: z.string().optional(),
});

export class ConfigError extends Error {}

export const DEFAULT_V1_WEB = fileURLToPath(new URL("../../v1-web/", import.meta.url));

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = Env.safeParse(env);
  if (!parsed.success) throw new ConfigError(parsed.error.issues.map((issue) => issue.message).join(" "));
  const e = parsed.data;
  const loadFixtures = e.LOAD_FIXTURES === "1";
  if (loadFixtures && e.APP_ENV !== "development") throw new ConfigError("Test data can only be loaded in a development copy (APP_ENV=development).");
  if (loadFixtures && !e.FIXTURES_DIR) throw new ConfigError("Set FIXTURES_DIR to the folder of test data to load.");
  return {
    port: e.PORT,
    host: e.HOST,
    env: e.APP_ENV,
    loadFixtures,
    fixturesDir: e.FIXTURES_DIR ?? null,
    v1Web: e.V1_WEB ?? DEFAULT_V1_WEB,
    logLevel: e.LOG_LEVEL,
    username: e.APP_USERNAME,
    password: e.APP_PASSWORD,
    sessionSecret: e.SESSION_SECRET,
    secureCookies: e.SECURE_COOKIES === "1",
    dataDir: path.resolve(e.DATA_DIR),
    draftModel: e.DRAFT_MODEL,
    trainingExamples: e.TRAINING_EXAMPLES,
    claudeConfigured: Boolean(e.ANTHROPIC_API_KEY),
  };
}
