/**
 * v1's createApp(config, { claude, log }), backed by the v2 server, so v1's
 * own tests/server.test.mjs (copied unchanged by scripts/refresh-v1.sh) runs
 * against v2. Each app gets its own SQLite database in the test's data folder.
 *
 * v1 signs in with a password alone; v2 also needs a username. This adapter
 * (and only this adapter) adds the test username to v1's sign-in requests.
 *
 * Uses the built server (npm run build first): npm run test:v1-server.
 */
import http from "node:http";
import express from "express";
import { buildApp } from "../../../apps/server/dist/app.js";
import { openDatabase } from "../../../apps/server/dist/db.js";
import { migrate } from "../../../apps/server/dist/migrate.js";

const USERNAME = "v1-tests";

export async function createApp(config, { claude = null, log = console } = {}) {
  const db = openDatabase(config.dataDir);
  migrate(db);
  const app = buildApp({
    config: {
      env: "production",
      username: USERNAME,
      password: config.password,
      // v2 needs at least 16 characters; v1's tests use a short one.
      sessionSecret: String(config.sessionSecret).padEnd(16, "-"),
      secureCookies: false,
      dataDir: config.dataDir,
      draftModel: config.draftModel,
      trainingExamples: config.trainingExamples,
      claudeConfigured: config.claudeConfigured,
    },
    db,
    version: "v1-tests",
    claude,
    log: { error: (...args) => log.error?.(...args), warn: () => {}, info: () => {}, debug: () => {} },
  });
  const outer = express();
  outer.post("/api/login", express.json(), (request, _response, next) => {
    request.body = { ...request.body, username: USERNAME };
    next();
  });
  outer.use(app);
  const server = http.createServer(outer);
  server.on("close", () => db.close());
  return { server, app };
}
