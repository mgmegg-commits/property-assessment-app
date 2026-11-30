import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { openDatabase, type Db } from "../src/db.js";
import { MigrationError, currentVersion, migrate, readMigrations } from "../src/migrate.js";

const m = (version: number, sql: string, name = `step_${version}`) => ({ version, name, sql });

describe("readMigrations", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "crb-migrations-"));
    return () => rm(dir, { recursive: true, force: true });
  });

  it("reads the app's own migrations, numbered from 1 with no gaps", () => {
    const migrations = readMigrations();
    expect(migrations.length).toBeGreaterThan(0);
    expect(migrations.map((x) => x.version)).toEqual(migrations.map((_, i) => i + 1));
    expect(migrations[0]).toMatchObject({ version: 1, name: "storage" });
  });

  it("reads files in number order", async () => {
    await writeFile(path.join(dir, "0002_second.sql"), "SELECT 2;");
    await writeFile(path.join(dir, "0001_first.sql"), "SELECT 1;");
    expect(readMigrations(dir).map((x) => x.name)).toEqual(["first", "second"]);
  });

  it("rejects a gap in the numbering, or a badly named file", async () => {
    await writeFile(path.join(dir, "0001_first.sql"), "SELECT 1;");
    await writeFile(path.join(dir, "0003_third.sql"), "SELECT 3;");
    expect(() => readMigrations(dir)).toThrow(/should be number 0002/);
    await rm(path.join(dir, "0003_third.sql"));
    await writeFile(path.join(dir, "second.sql"), "SELECT 1;");
    expect(() => readMigrations(dir)).toThrow(/0001_short_name\.sql/);
  });
});

describe("migrate", () => {
  let db: Db;
  beforeEach(() => {
    db = openDatabase(":memory:");
    return () => db.close();
  });

  it("applies every migration once, in order, and records it", () => {
    const steps = [m(1, "CREATE TABLE a (n int);"), m(2, "INSERT INTO a VALUES (2);")];
    expect(currentVersion(db)).toBe(0);
    expect(migrate(db, steps)).toEqual({ applied: [1, 2], current: 2 });
    expect(migrate(db, steps)).toEqual({ applied: [], current: 2 });
    expect(db.prepare("SELECT n FROM a").all()).toEqual([{ n: 2 }]);
  });

  it("applies only the new ones after an update", () => {
    migrate(db, [m(1, "CREATE TABLE a (n int);")]);
    expect(migrate(db, [m(1, "CREATE TABLE a (n int);"), m(2, "ALTER TABLE a ADD COLUMN t text;")])).toEqual({ applied: [2], current: 2 });
  });

  it("keeps nothing from a migration that fails, and says which one", () => {
    const steps = [m(1, "CREATE TABLE a (n int);"), m(2, "CREATE TABLE b (n int); INSERT INTO missing VALUES (1);", "broken")];
    expect(() => migrate(db, steps)).toThrow(/Migration 2 \(broken\) failed/);
    expect(currentVersion(db)).toBe(1);
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name = 'b'").get()).toBeUndefined();
  });

  it("refuses a database updated by a newer version of the app", () => {
    migrate(db, [m(1, "CREATE TABLE a (n int);"), m(2, "SELECT 1;")]);
    let error: unknown;
    try { migrate(db, [m(1, "CREATE TABLE a (n int);")]); } catch (e) { error = e; }
    expect(error).toBeInstanceOf(MigrationError);
    expect((error as Error).message).toMatch(/newer version of the app \(migration 2\)/);
  });

  it("applies the app's own migrations to an empty database", () => {
    const own = readMigrations();
    expect(migrate(db, own).current).toBe(own.length);
  });
});

/*
 * One test per migration of the app's own: a database at the version before
 * it, holding data, is updated, and the data is still there and still reads.
 * Add a block here with every new migration.
 */
describe("the app's own migrations, with data in the database", () => {
  const own = readMigrations();
  const upTo = (db: Db, version: number) => migrate(db, own.slice(0, version));

  it("0001 storage: reports, settings, documents, files and jobs; nothing can be removed", () => {
    const db = openDatabase(":memory:");
    upTo(db, 1);
    const at = new Date().toISOString();
    db.prepare("INSERT INTO report (id, doc, created_at, updated_at) VALUES ('r1', '{\"id\":\"r1\"}', ?, ?)").run(at, at);
    db.prepare("INSERT INTO file (id, content_type, bytes, sha256, created_at) VALUES ('f1', 'image/jpeg', 3, 'x', ?)").run(at);
    expect(() => db.prepare("DELETE FROM file WHERE id = 'f1'").run()).toThrow(/never removed/);
    expect(() => db.prepare("DELETE FROM report WHERE id = 'r1'").run()).toThrow(/never removed/);
    expect(() => db.prepare("INSERT INTO report (id, doc, created_at, updated_at) VALUES ('r2', 'not json', ?, ?)").run(at, at)).toThrow();
    expect(() => db.prepare("INSERT INTO doc (collection, id, doc, updated_at) VALUES ('secrets', 'x', '{}', ?)").run(at)).toThrow();
    // Everything after 0001 keeps what 0001 stored.
    migrate(db, own);
    expect(db.prepare("SELECT doc FROM report WHERE id = 'r1'").get()).toEqual({ doc: "{\"id\":\"r1\"}" });
    expect(db.prepare("SELECT count(*) AS n FROM file").get()).toEqual({ n: 1 });
    db.close();
  });

  it("0002 issued reports: reports saved before it stay as they were; a frozen copy never changes", () => {
    const db = openDatabase(":memory:");
    upTo(db, 1);
    const at = new Date().toISOString();
    db.prepare("INSERT INTO report (id, doc, created_at, updated_at) VALUES ('r1', '{\"id\":\"r1\",\"status\":\"issued\"}', ?, ?)").run(at, at);
    upTo(db, 2);
    expect(db.prepare("SELECT doc FROM report WHERE id = 'r1'").get()).toEqual({ doc: "{\"id\":\"r1\",\"status\":\"issued\"}" });
    expect(db.prepare("SELECT count(*) AS n FROM issued_report").get()).toEqual({ n: 0 });
    db.prepare("INSERT INTO issued_report (report_id, revision, issued_at, doc, settings, created_at) VALUES ('r1', 0, ?, '{}', '{}', ?)").run(at, at);
    expect(() => db.prepare("INSERT INTO issued_report (report_id, revision, issued_at, doc, settings, created_at) VALUES ('nope', 0, ?, '{}', '{}', ?)").run(at, at)).toThrow();
    expect(() => db.prepare("UPDATE issued_report SET doc = '[]'").run()).toThrow(/never changes/);
    db.prepare("INSERT INTO file (id, content_type, bytes, sha256, created_at) VALUES ('pdf1', 'application/pdf', 3, 'x', ?)").run(at);
    db.prepare("UPDATE issued_report SET pdf_file_id = 'pdf1', pdf_pages = 3, pdf_at = ?").run(at);
    expect(() => db.prepare("UPDATE issued_report SET pdf_file_id = NULL").run()).toThrow(/never changes/);
    db.close();
  });
});
