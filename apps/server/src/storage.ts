/**
 * v1's storage (v1 server/storage.js), in SQLite, with files on disk.
 *
 *   report          v1's reports, exactly as v1's page sends them (schema 6)
 *   setting         Branding & settings, one document
 *   doc             transcripts, training examples, versions, version indexes
 *   job             drafting jobs
 *
 * Nothing is ever removed: deleting a report hides it.
 */
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { now, type Db } from "./db.js";

const ID = /^[A-Za-z0-9_-]{1,80}$/;
/** Collections v1's page may read and write as plain documents. */
export const DOC_COLLECTIONS = new Set(["transcripts", "training", "versions", "versionIndex"]);

export class BadId extends Error {
  readonly statusCode = 400;
  constructor() { super("Invalid id"); }
}

/** Ids come from URLs; anything else could reach outside the data folder. */
export function assertId(id: unknown): string {
  if (typeof id !== "string" || !ID.test(id)) throw new BadId();
  return id;
}

export const isId = (id: unknown): id is string => typeof id === "string" && ID.test(id);

export const newId = (): string => randomUUID().replace(/-/g, "");

/* eslint-disable @typescript-eslint/no-explicit-any -- v1's documents are opaque JSON to the server */
export type Json = any;

const parse = (row: unknown): Json | null => (row ? JSON.parse((row as { doc: string }).doc) : null);

export class Storage {
  constructor(readonly db: Db, readonly dataDir: string) {
    mkdirSync(this.filesDir, { recursive: true });
  }

  get filesDir(): string {
    return path.join(this.dataDir, "files");
  }

  /* ---------- Reports ---------- */

  /** The number that changes whenever a report changes (v1's "version"). */
  version(): number {
    return (this.db.prepare("SELECT value FROM change_counter WHERE id = 1").get() as { value: number }).value;
  }

  private bumpVersion(): void {
    this.db.prepare("UPDATE change_counter SET value = value + 1 WHERE id = 1").run();
  }

  listAssessments(): Json[] {
    return this.db.prepare("SELECT doc FROM report WHERE deleted_at IS NULL ORDER BY created_at, id").all().map(parse);
  }

  getAssessment(id: string): Json | null {
    return parse(this.db.prepare("SELECT doc FROM report WHERE id = ? AND deleted_at IS NULL").get(assertId(id)));
  }

  /** Whether a report with this id was ever saved, hidden or not. */
  hasAssessment(id: string): boolean {
    return Boolean(this.db.prepare("SELECT 1 FROM report WHERE id = ?").get(assertId(id)));
  }

  /** Saves a report as sent (bringing a hidden one back, as v1 did). Call inside a transaction with its checks. */
  saveAssessment(doc: Json): void {
    const at = now();
    this.db.prepare(
      `INSERT INTO report (id, doc, created_at, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET doc = excluded.doc, updated_at = excluded.updated_at, deleted_at = NULL`,
    ).run(assertId(doc.id), JSON.stringify(doc), at, at);
    this.bumpVersion();
  }

  /** "Delete": the report leaves the list and answers 404, but is kept. */
  deleteAssessment(id: string): void {
    this.db.prepare("UPDATE report SET deleted_at = coalesce(deleted_at, ?) WHERE id = ?").run(now(), assertId(id));
    this.bumpVersion();
  }

  /* ---------- Settings ---------- */

  getSettings(): Json | null {
    return parse(this.db.prepare("SELECT doc FROM setting WHERE id = 1").get());
  }

  saveSettings(doc: Json): void {
    this.db.prepare("INSERT INTO setting (id, doc, updated_at) VALUES (1, ?, ?) ON CONFLICT (id) DO UPDATE SET doc = excluded.doc, updated_at = excluded.updated_at")
      .run(JSON.stringify(doc ?? {}), now());
  }

  /* ---------- Documents ---------- */

  getDoc(collection: string, id: string): Json | null {
    return parse(this.db.prepare("SELECT doc FROM doc WHERE collection = ? AND id = ?").get(collection, assertId(id)));
  }

  putDoc(collection: string, id: string, doc: Json): void {
    this.db.prepare(
      `INSERT INTO doc (collection, id, doc, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT (collection, id) DO UPDATE SET doc = excluded.doc, updated_at = excluded.updated_at`,
    ).run(collection, assertId(id), JSON.stringify(doc ?? null), now());
  }

  listDocs(collection: string): Json[] {
    return this.db.prepare("SELECT doc FROM doc WHERE collection = ? ORDER BY id").all(collection).map(parse);
  }

  /* ---------- Drafting jobs ---------- */

  saveJob(job: Json): void {
    const at = now();
    this.db.prepare(
      `INSERT INTO job (id, assessment_id, status, doc, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET status = excluded.status, doc = excluded.doc, updated_at = excluded.updated_at`,
    ).run(job.id, job.assessmentId, job.status, JSON.stringify(job), at, at);
  }

  getJob(id: string): Json | null {
    return parse(this.db.prepare("SELECT doc FROM job WHERE id = ?").get(assertId(id)));
  }

  runningJobs(): Json[] {
    return this.db.prepare("SELECT doc FROM job WHERE status = 'running'").all().map(parse);
  }
}
/* eslint-enable @typescript-eslint/no-explicit-any */
