/**
 * Starts the server: npm start. Settings come from environment variables; see
 * .env.example and docs/deploy-render.md.
 *
 * On start it opens the database in DATA_DIR, applies any new migrations,
 * then listens. (Test data: v1's "Show testing tools" makes a full test
 * report with photos in one tap.)
 */
import { buildApp } from "./app.js";
import { ConfigError, loadConfig } from "./config.js";
import { openDatabase } from "./db.js";
import { createLog } from "./log.js";
import { MigrationError, migrate } from "./migrate.js";
import { appVersion } from "./version.js";
import { loadV1Page } from "./v1page.js";

async function main(): Promise<void> {
  const config = loadConfig();
  const log = createLog(config.logLevel);
  const version = appVersion();
  const v1Page = loadV1Page(config.v1Web);
  const db = openDatabase(config.dataDir);

  log.info(`Cecil's Report Builder ${version} (${config.env}), v1 front end ${v1Page.version.commit.slice(0, 7)}, data in ${config.dataDir}`);
  const { applied, current } = migrate(db);
  log.info(applied.length ? `Database updated to version ${current} (applied ${applied.join(", ")})` : `Database at version ${current}`);
  if (!config.claudeConfigured) log.info("Drafting is off until ANTHROPIC_API_KEY is set; everything else works.");

  const app = buildApp({ config, db, version, v1Page, log });
  const server = app.listen(config.port, config.host, () => log.info(`Listening on ${config.host}:${config.port}`));
  // A large backup can take a while to download or import; Node's default would cut it off after 5 minutes.
  server.requestTimeout = 2 * 60 * 60 * 1000;

  let stopping = false;
  const stop = (signal: string) => {
    if (stopping) return;
    stopping = true;
    log.info(`${signal}: stopping`);
    server.close(() => {
      db.close();
      process.exit(0);
    });
    // Don't wait forever for open connections (a phone polling, say).
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on("SIGTERM", () => stop("SIGTERM"));
  process.on("SIGINT", () => stop("SIGINT"));
}

main().catch((error: unknown) => {
  const expected = error instanceof ConfigError || error instanceof MigrationError;
  // Plain words for problems someone setting up the app can fix; the full error otherwise.
  console.error(expected ? `Couldn't start: ${(error as Error).message}` : error);
  process.exit(1);
});
