/**
 * The database: one SQLite file, <DATA_DIR>/reports.sqlite, opened with
 * Node's built-in SQLite (node:sqlite), so there's nothing native to build.
 *
 * SQLite runs inside the app, so a query is a function call: no server to
 * start or connect to. One app instance writes at a time, which is all one
 * Render service needs.
 */
import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

export type Db = DatabaseSync;

export const DATABASE_FILE = "reports.sqlite";

/** Opens (or creates) the database in `dataDir`; ":memory:" for a throwaway one. */
export function openDatabase(dataDir: string | ":memory:"): Db {
  let file = ":memory:";
  if (dataDir !== ":memory:") {
    mkdirSync(dataDir, { recursive: true });
    file = path.join(dataDir, DATABASE_FILE);
  }
  const db = new DatabaseSync(file);
  // WAL: readers don't wait for a writer. busy_timeout: a second connection waits instead of failing.
  db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
  return db;
}

/**
 * Runs `fn` in one transaction. `fn` must be synchronous (node:sqlite is), so
 * nothing else can run in between: saves of a report are one at a time.
 */
export function transaction<T>(db: Db, fn: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    if (db.isTransaction) db.exec("ROLLBACK");
    throw error;
  }
}

/** The time as stored: ISO 8601 in UTC, e.g. 2026-11-30T15:04:05.123Z. */
export const now = (): string => new Date().toISOString();
