/**
 * Database migrations: numbered SQL files in apps/server/migrations
 * (0001_storage.sql, 0002_…), applied in order when the app starts, each in
 * its own transaction. They only go forward, and files are never edited once
 * merged.
 *
 * The app refuses to start against a database that has a migration this
 * version doesn't know, so an older copy of the app can't damage newer data.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { now, transaction, type Db } from "./db.js";

export interface Migration {
  version: number;
  name: string;
  sql: string;
}

export const MIGRATIONS_DIR = fileURLToPath(new URL("../migrations/", import.meta.url));
const FILE_NAME = /^(\d{4})_([a-z0-9_]+)\.sql$/;

export class MigrationError extends Error {}

/** Reads the migration files, checking they're numbered 1, 2, 3… with no gaps. */
export function readMigrations(dir: string = MIGRATIONS_DIR): Migration[] {
  const names = readdirSync(dir).filter((name) => name.endsWith(".sql")).sort();
  return names.map((file, index) => {
    const match = FILE_NAME.exec(file);
    if (!match) throw new MigrationError(`Migration file ${file} should be named like 0001_short_name.sql.`);
    const version = Number(match[1]);
    if (version !== index + 1) throw new MigrationError(`Migration ${file} should be number ${String(index + 1).padStart(4, "0")}.`);
    return { version, name: match[2]!, sql: readFileSync(path.join(dir, file), "utf8") };
  });
}

export interface MigrationResult {
  /** Versions applied by this run. */
  applied: number[];
  /** The database's version afterwards. */
  current: number;
}

export function migrate(db: Db, migrations: Migration[] = readMigrations()): MigrationResult {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    applied_at TEXT NOT NULL
  )`);
  const done = new Set((db.prepare("SELECT version FROM schema_migrations").all() as { version: number }[]).map((r) => r.version));
  const known = new Set(migrations.map((m) => m.version));
  const unknown = [...done].filter((v) => !known.has(v)).sort((a, b) => a - b);
  if (unknown.length) {
    throw new MigrationError(`This database has been updated by a newer version of the app (migration ${unknown.join(", ")}). Install that version or newer; this one won't start, so it can't damage newer data.`);
  }
  const applied: number[] = [];
  for (const migration of migrations) {
    if (done.has(migration.version)) continue;
    try {
      transaction(db, () => {
        db.exec(migration.sql);
        db.prepare("INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)").run(migration.version, migration.name, now());
      });
    } catch (error) {
      throw new MigrationError(`Migration ${migration.version} (${migration.name}) failed, and nothing from it was kept: ${(error as Error).message}`, { cause: error });
    }
    applied.push(migration.version);
    done.add(migration.version);
  }
  return { applied, current: currentVersion(db) };
}

/** The database's current migration version (0 when none has run). */
export function currentVersion(db: Db): number {
  const table = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'").get();
  if (!table) return 0;
  const row = db.prepare("SELECT max(version) AS version FROM schema_migrations").get() as { version: number | null };
  return row.version ?? 0;
}
