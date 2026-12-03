/**
 * Backup and import.
 *
 *   GET  /api/backup   a full backup: one .tar file holding backup.json (every
 *                      report, settings, transcript, version, training example
 *                      and issued report) and files/<id> (every photo, logo and
 *                      issued PDF, hidden ones included)
 *   POST /api/import   loads a backup: v1's "Download all assessment data
 *                      (JSON)" file, a v2 backup (.tar), or its backup.json
 *
 * Importing only adds: a report, document, issued revision or file already
 * here is left as it is, so importing the same file twice changes nothing.
 * Settings are taken only when none are saved here yet.
 *
 * backup.json has its own version number (BACKUP_VERSION). v1's backup file
 * has none and counts as version 0; readBackup() brings either up to date.
 */
import { createHash } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { open, rename, rm } from "node:fs/promises";
import { once } from "node:events";
import express, { type Request, type Response, type Router } from "express";
import { APP_NAME, V1_SCHEMA_VERSION, documentSchema, migrateAssessment } from "@crb/core";
import { now, transaction } from "./db.js";
import { HttpError, handle } from "./http.js";
import type { IssuedReports } from "./issue.js";
import { MB } from "./v1api.js";
import { DOC_COLLECTIONS, isId, type FileMeta, type Json, type Storage } from "./storage.js";
import { TarError, readTar, tarEnd, tarHeader, tarPadding } from "./tar.js";

export const BACKUP_FORMAT = "cecils-report-builder-backup";
export const BACKUP_VERSION = 1;
/** The report shape v1's screens read and write. Imported reports are brought up to it, never past it. */
export const V1_REPORT_SCHEMA = V1_SCHEMA_VERSION;
const JSON_IMPORT_LIMIT = 200 * MB;
const MANIFEST_LIMIT = 512 * MB;

export interface Backup {
  format: typeof BACKUP_FORMAT;
  backupVersion: typeof BACKUP_VERSION;
  app: string;
  appVersion: string;
  exportedAt: string;
  settings: Json | null;
  /** Reports in v1's shape, as v1's backup file has them. */
  assessments: Json[];
  /** Deleted (hidden) reports, kept as everything is. */
  deletedAssessments: { doc: Json; deletedAt: string }[];
  documents: Record<string, { id: string; doc: Json }[]>;
  issued: { reportId: string; revision: number; issuedAt: string; createdAt: string; doc: Json; settings: Json; pdfFileId: string | null; pdfPages: number | null; pdfAt: string | null }[];
  /** Files in the archive under files/<id>. */
  files: FileMeta[];
}

export class BackupError extends HttpError {
  constructor(message: string) {
    super(400, message);
  }
}

/* ---------- Reading a backup (and bringing an older one up to date) ---------- */

const isObject = (value: unknown): value is Record<string, Json> => Boolean(value) && typeof value === "object" && !Array.isArray(value);

/** v1's backup file: { exportedAt, app, settings, assessments }, no photo files. */
function fromV1Backup(raw: Record<string, Json>): Backup {
  return {
    format: BACKUP_FORMAT, backupVersion: BACKUP_VERSION, app: String(raw.app ?? APP_NAME), appVersion: "v1",
    exportedAt: String(raw.exportedAt ?? ""), settings: isObject(raw.settings) ? raw.settings : null,
    assessments: raw.assessments as Json[], deletedAssessments: [], documents: {}, issued: [], files: [],
  };
}

/** Brings any backup this app has ever written (or v1's) up to BACKUP_VERSION. */
export function readBackup(raw: unknown): Backup {
  if (!isObject(raw)) throw new BackupError("This file isn't a Report Builder backup.");
  if (raw.format !== BACKUP_FORMAT) {
    if (Array.isArray(raw.assessments)) return fromV1Backup(raw);
    throw new BackupError("This file isn't a Report Builder backup.");
  }
  const version = raw.backupVersion;
  if (!Number.isInteger(version) || version < 1) throw new BackupError("This backup's version number isn't valid.");
  if (version > BACKUP_VERSION) throw new BackupError("This backup was made by a newer version of the app. Update this copy first, then import it.");
  // Version 1 is current. A later version adds its step here: if (backup.backupVersion === 1) { …; backup.backupVersion = 2; }
  const backup = raw as unknown as Backup;
  return {
    ...backup,
    settings: isObject(backup.settings) ? backup.settings : null,
    assessments: Array.isArray(backup.assessments) ? backup.assessments : [],
    deletedAssessments: Array.isArray(backup.deletedAssessments) ? backup.deletedAssessments : [],
    documents: isObject(backup.documents) ? backup.documents : {},
    issued: Array.isArray(backup.issued) ? backup.issued : [],
    files: Array.isArray(backup.files) ? backup.files : [],
  };
}

/**
 * A report as v1's screens can open it. From v1's backup file, older shapes
 * are brought up to v1's schema (7) with the same steps v1's page runs. From
 * v2's own backup, a report comes back exactly as it was saved (v1's page
 * saved it, so it opens it; one saved before schema 7 is upgraded on screen,
 * as every such report is), so a backup and restore gives back the same copy.
 * Returns the reason instead for something that isn't a report v1 can handle.
 */
export function importableReport(doc: Json, { upgrade = true }: { upgrade?: boolean } = {}): { doc: Json } | { problem: string } {
  if (!isObject(doc) || !isId(doc.id)) return { problem: "a report without a valid id was left out" };
  if (doc.kind !== undefined && doc.kind !== "assessment") return { problem: `"${doc.id}" isn't a report and was left out` };
  const schema = documentSchema(doc);
  if (schema > V1_REPORT_SCHEMA) return { problem: `"${doc.propertyName || doc.id}" was saved by a newer version and was left out` };
  const copy = structuredClone(doc);
  copy.kind ??= "assessment";
  return { doc: upgrade && schema < V1_REPORT_SCHEMA ? migrateAssessment(copy, { to: V1_REPORT_SCHEMA }) : copy };
}

/** v1's backup file is read into a Backup with appVersion "v1" (fromV1Backup). */
const isV1File = (backup: Backup): boolean => backup.appVersion === "v1";

/* ---------- Making a backup ---------- */

export function makeBackup(storage: Storage, issued: IssuedReports, appVersion: string): Backup {
  const db = storage.db;
  const rows = db.prepare("SELECT doc, deleted_at FROM report ORDER BY created_at, id").all() as { doc: string; deleted_at: string | null }[];
  const documents: Backup["documents"] = {};
  for (const collection of DOC_COLLECTIONS) {
    documents[collection] = (db.prepare("SELECT id, doc FROM doc WHERE collection = ? ORDER BY id").all(collection) as { id: string; doc: string }[])
      .map((r) => ({ id: r.id, doc: JSON.parse(r.doc) }));
  }
  return {
    format: BACKUP_FORMAT, backupVersion: BACKUP_VERSION, app: APP_NAME, appVersion, exportedAt: now(),
    settings: storage.getSettings(),
    assessments: rows.filter((r) => !r.deleted_at).map((r) => JSON.parse(r.doc)),
    deletedAssessments: rows.filter((r) => r.deleted_at).map((r) => ({ doc: JSON.parse(r.doc), deletedAt: r.deleted_at! })),
    documents,
    issued: issued.all().map((i) => ({ reportId: i.reportId, revision: i.revision, issuedAt: i.issuedAt, createdAt: i.createdAt, doc: i.doc, settings: i.settings, pdfFileId: i.pdfFileId, pdfPages: i.pdfPages, pdfAt: i.pdfAt })),
    files: storage.listFiles().filter((f) => existsSync(storage.filePath(f.id))),
  };
}

/** Streams the whole backup as a .tar archive: backup.json first, then every file. */
export async function writeBackupTar(backup: Backup, storage: Storage, response: Response): Promise<void> {
  const write = async (chunk: Buffer) => {
    if (response.destroyed) throw new Error("download cancelled");
    if (!response.write(chunk)) await Promise.race([once(response, "drain"), once(response, "close")]);
  };
  const manifest = Buffer.from(JSON.stringify(backup, null, 1));
  await write(tarHeader("backup.json", manifest.length));
  await write(manifest);
  await write(tarPadding(manifest.length));
  for (const file of backup.files) {
    await write(tarHeader(`files/${file.id}`, file.bytes, new Date(file.createdAt)));
    let written = 0;
    for await (const chunk of createReadStream(storage.filePath(file.id))) {
      const piece = chunk as Buffer;
      // A file never changes, but never write more than the header promised.
      const part = piece.subarray(0, Math.max(0, file.bytes - written));
      written += part.length;
      if (part.length) await write(part);
    }
    if (written < file.bytes) await write(Buffer.alloc(file.bytes - written, 0));
    await write(tarPadding(file.bytes));
  }
  await write(tarEnd());
  response.end();
}

/* ---------- Importing ---------- */

export interface ImportSummary {
  reports: { added: number; alreadyHere: number };
  issued: { added: number; alreadyHere: number };
  documents: { added: number; alreadyHere: number };
  files: { added: number; alreadyHere: number };
  settings: "added" | "kept" | "none";
  /** Photos the imported reports show that aren't here (v1's backup has no photo files). */
  missingPhotos: number;
  problems: string[];
}

/** Adds what the backup has and this copy doesn't, in one transaction. Files must already be on disk and recorded. */
export function importBackup(backup: Backup, storage: Storage, issued: IssuedReports): ImportSummary {
  const summary: ImportSummary = {
    reports: { added: 0, alreadyHere: 0 }, issued: { added: 0, alreadyHere: 0 }, documents: { added: 0, alreadyHere: 0 },
    files: { added: 0, alreadyHere: 0 }, settings: "none", missingPhotos: 0, problems: [],
  };
  const db = storage.db;
  const upgrade = isV1File(backup);
  transaction(db, () => {
    const addReport = (raw: Json, deletedAt: string | null) => {
      const result = importableReport(raw, { upgrade });
      if ("problem" in result) return summary.problems.push(result.problem);
      const doc = result.doc;
      if (storage.hasAssessment(doc.id)) return summary.reports.alreadyHere++;
      const at = now();
      db.prepare("INSERT INTO report (id, doc, created_at, updated_at, deleted_at) VALUES (?, ?, ?, ?, ?)").run(doc.id, JSON.stringify(doc), at, at, deletedAt);
      summary.reports.added++;
    };
    for (const doc of backup.assessments) addReport(doc, null);
    for (const { doc, deletedAt } of backup.deletedAssessments) addReport(doc, deletedAt || now());
    if (summary.reports.added) db.prepare("UPDATE change_counter SET value = value + 1 WHERE id = 1").run();

    if (backup.settings) {
      if (storage.getSettings()) summary.settings = "kept";
      else { storage.saveSettings(backup.settings); summary.settings = "added"; }
    }

    for (const [collection, docs] of Object.entries(backup.documents)) {
      if (!DOC_COLLECTIONS.has(collection) || !Array.isArray(docs)) continue;
      for (const { id, doc } of docs) {
        if (!isId(id)) continue;
        if (storage.getDoc(collection, id) !== null) { summary.documents.alreadyHere++; continue; }
        storage.putDoc(collection, id, doc);
        summary.documents.added++;
      }
    }

    // Issued revisions: the backup's frozen copies, then a frozen copy for any issued report that has none (v1's backup).
    const addIssued = (entry: Backup["issued"][number]) => {
      if (!isId(entry.reportId) || !Number.isInteger(entry.revision) || !storage.hasAssessment(entry.reportId)) return;
      if (issued.get(entry.reportId, entry.revision)) return summary.issued.alreadyHere++;
      issued.insert({ reportId: entry.reportId, revision: entry.revision, issuedAt: entry.issuedAt, doc: entry.doc, settings: entry.settings, createdAt: entry.createdAt || now() });
      if (entry.pdfFileId && isId(entry.pdfFileId) && storage.getFileMeta(entry.pdfFileId)) issued.setPdf(entry.reportId, entry.revision, entry.pdfFileId, entry.pdfPages ?? null, entry.pdfAt || now());
      summary.issued.added++;
    };
    for (const entry of backup.issued) addIssued(entry);
    for (const raw of backup.assessments) {
      const result = importableReport(raw, { upgrade });
      if ("problem" in result || result.doc.status !== "issued") continue;
      const doc = result.doc;
      const revision = Number.isInteger(doc.revision) ? doc.revision : 0;
      if (issued.get(doc.id, revision)) continue;
      const issuedAt = typeof doc.issuedAt === "number" ? new Date(doc.issuedAt).toISOString() : now();
      addIssued({ reportId: doc.id, revision, issuedAt, createdAt: now(), doc, settings: backup.settings ?? storage.getSettings() ?? {}, pdfFileId: null, pdfPages: null, pdfAt: null });
    }

    // Photos the imported reports show that this copy doesn't have.
    const missing = new Set<string>();
    for (const raw of backup.assessments) {
      for (const photo of Array.isArray(raw?.photos) ? raw.photos : []) {
        if (isId(photo?.asset) && !storage.getFileMeta(photo.asset)) missing.add(photo.asset);
      }
    }
    summary.missingPhotos = missing.size;
  });
  return summary;
}

/** Writes one file of the archive to DATA_DIR/files, checking it against backup.json; records it once complete. */
async function receiveFile(storage: Storage, meta: FileMeta, summary: ImportSummary) {
  const final = storage.filePath(meta.id);
  const temp = `${final}.${process.pid}.import`;
  const handle = await open(temp, "w");
  const hash = createHash("sha256");
  let bytes = 0;
  return {
    async write(chunk: Buffer) {
      hash.update(chunk);
      bytes += chunk.length;
      await handle.write(chunk);
    },
    async end() {
      await handle.close();
      if (bytes !== meta.bytes || hash.digest("hex") !== meta.sha256) {
        await rm(temp, { force: true });
        summary.problems.push(`a file in the backup was damaged and was left out (${meta.id})`);
        return;
      }
      if (storage.getFileMeta(meta.id)) { await rm(temp, { force: true }); summary.files.alreadyHere++; return; }
      await rename(temp, final);
      storage.recordFile({ id: meta.id, contentType: String(meta.contentType), bytes: meta.bytes, sha256: meta.sha256, createdAt: meta.createdAt || now(), hiddenAt: meta.hiddenAt ?? null });
      summary.files.added++;
    },
  };
}

const emptySummary = (): ImportSummary => ({
  reports: { added: 0, alreadyHere: 0 }, issued: { added: 0, alreadyHere: 0 }, documents: { added: 0, alreadyHere: 0 },
  files: { added: 0, alreadyHere: 0 }, settings: "none", missingPhotos: 0, problems: [],
});

/** Imports a .tar backup as it arrives: backup.json first, then each file. */
export async function importTar(source: AsyncIterable<Buffer>, storage: Storage, issued: IssuedReports): Promise<ImportSummary> {
  const fileSummary = emptySummary();
  let backup: Backup | null = null;
  let manifest: Buffer[] = [];
  let expected = new Map<string, FileMeta>();
  await readTar(source, async ({ name, size }) => {
    if (name === "backup.json") {
      if (size > MANIFEST_LIMIT) throw new BackupError("This backup's backup.json is too large.");
      manifest = [];
      return {
        write: (chunk) => { manifest.push(Buffer.from(chunk)); },
        end: () => {
          let raw: unknown;
          try { raw = JSON.parse(Buffer.concat(manifest).toString("utf8")); } catch { throw new BackupError("This backup's backup.json can't be read."); }
          backup = readBackup(raw);
          expected = new Map(backup.files.filter((f) => isId(f.id)).map((f) => [f.id, f]));
        },
      };
    }
    const match = /^files\/([A-Za-z0-9_-]{1,80})$/.exec(name);
    if (!match) return null;
    if (!backup) throw new BackupError("This archive isn't a Report Builder backup (backup.json must come first).");
    const meta = expected.get(match[1]!);
    if (!meta) return null;
    if (storage.getFileMeta(meta.id)) { fileSummary.files.alreadyHere++; return null; }
    return receiveFile(storage, meta, fileSummary);
  });
  if (!backup) throw new BackupError("This archive isn't a Report Builder backup (there's no backup.json in it).");
  const summary = importBackup(backup, storage, issued);
  return { ...summary, files: fileSummary.files, problems: [...fileSummary.problems, ...summary.problems] };
}

/* ---------- Routes ---------- */

const backupFileName = () => `Report Builder backup ${new Date().toISOString().slice(0, 10)}.tar`;

export function backupApi(storage: Storage, issued: IssuedReports, appVersion: string): Router {
  const api = express.Router();

  api.get("/api/backup", async (_request: Request, response: Response) => {
    // One synchronous read: a consistent picture of the database. Files never change once written.
    const backup = makeBackup(storage, issued, appVersion);
    response
      .setHeader("content-type", "application/x-tar")
      .setHeader("content-disposition", `attachment; filename="${backupFileName()}"`)
      .setHeader("cache-control", "no-store");
    try {
      await writeBackupTar(backup, storage, response);
    } catch {
      // The download was cancelled or the connection dropped; nothing to clean up.
      response.destroy();
    }
  });

  api.post("/api/import", (request, response, next) => {
    const type = String(request.headers["content-type"] || "").split(";")[0]!.trim().toLowerCase();
    if (type === "application/json") return next();
    if (type === "application/x-tar" || type === "application/octet-stream") {
      handle(async () => {
        try {
          return await importTar(request, storage, issued);
        } catch (error) {
          if (error instanceof TarError) throw new BackupError(error.message);
          throw error;
        }
      })(request, response, next);
      return;
    }
    next(new BackupError("Choose a backup file: v1's .json backup or a .tar backup from this app."));
  }, express.json({ limit: JSON_IMPORT_LIMIT }), handle((request) => importBackup(readBackup(request.body), storage, issued)));

  return api;
}
