/**
 * Starts the built server for the browser tests: an empty data folder (a new
 * SQLite database and no photos), as a production copy.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

Object.assign(process.env, {
  APP_ENV: "production",
  HOST: "127.0.0.1",
  PORT: process.env.PORT ?? "3100",
  LOG_LEVEL: "warn",
  APP_USERNAME: "cecil",
  APP_PASSWORD: "e2e-password",
  SESSION_SECRET: "e2e-session-secret-0123456789abcdef",
  DATA_DIR: mkdtempSync(path.join(tmpdir(), "crb-e2e-data-")),
  ANTHROPIC_API_KEY: "",
});
await import("../../apps/server/dist/main.js");
