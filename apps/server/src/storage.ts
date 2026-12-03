/**
 * v1's storage (v1 server/storage.js), in SQLite, with files on disk.
 *
 *   report          v1's reports, exactly as v1's page sends them (schema 7 since v1 caaa513; older ones as they were saved)
 *   setting         Branding & settings, one document
 *   doc             transcripts, training examples, versions, version indexes
 *   file            photos, logos and issued PDFs; the bytes are DATA_DIR/files/<id>
 *   job             drafting jobs
 *
 * Nothing is ever removed: deleting a report or a photo hides it.
 */
import { createHash, randomUUID } from "node:crypto";
import { createReadStream, mkdirSync } from "node:fs";
import { rename, writeFile } from "node:fs/promises";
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

export interface FileMeta {
  id: string;
  contentType: string;
  bytes: number;
  sha256: string;
  createdAt: string;
  hiddenAt: string | null;
}

interface FileRow { id: string; content_type: string; bytes: number; sha256: string; created_at: string; hidden_at: string | null }
const fileMeta = (row: FileRow): FileMeta => ({ id: row.id, contentType: row.content_type, bytes: row.bytes, sha256: row.sha256, createdAt: row.created_at, hiddenAt: row.hidden_at });

export const sha256 = (data: Buffer): string => createHash("sha256").update(data).digest("hex");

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

  /* ---------- Files ---------- */

  filePath(id: string): string {
    return path.join(this.filesDir, assertId(id));
  }

  /**
   * Stores a file's bytes under a new id. They're written to a temporary file
   * first, so a crash never leaves half a photo, and recorded only once
   * they're on disk.
   */
  async putFile(buffer: Buffer, contentType: string): Promise<string> {
    const id = newId();
    const file = this.filePath(id);
    const temp = `${file}.${process.pid}.tmp`;
    await writeFile(temp, buffer);
    await rename(temp, file);
    this.recordFile({ id, contentType, bytes: buffer.length, sha256: sha256(buffer), createdAt: now(), hiddenAt: null });
    return id;
  }

  /** Records a file already on disk at filePath(id) (putFile, or a restored backup). */
  recordFile(meta: FileMeta): void {
    this.db.prepare("INSERT INTO file (id, content_type, bytes, sha256, created_at, hidden_at) VALUES (?, ?, ?, ?, ?, ?)")
      .run(assertId(meta.id), meta.contentType, meta.bytes, meta.sha256, meta.createdAt, meta.hiddenAt);
  }

  getFileMeta(id: string): FileMeta | null {
    const row = this.db.prepare("SELECT * FROM file WHERE id = ?").get(assertId(id)) as FileRow | undefined;
    return row ? fileMeta(row) : null;
  }

  listFiles(): FileMeta[] {
    return (this.db.prepare("SELECT * FROM file ORDER BY created_at, id").all() as unknown as FileRow[]).map(fileMeta);
  }

  fileStream(id: string) {
    return createReadStream(this.filePath(id));
  }

  /** "Delete": the file is hidden, never removed, so older versions of a report still show it. */
  hideFile(id: string): void {
    this.db.prepare("UPDATE file SET hidden_at = coalesce(hidden_at, ?) WHERE id = ?").run(now(), assertId(id));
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
