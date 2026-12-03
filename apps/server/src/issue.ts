/**
 * Issuing a report. v1's page issues a revision by saving the report with
 * status "issued" (and locks it on screen). The server then:
 *
 * - keeps a frozen copy of the report as issued, with the branding it was
 *   issued with (issued_report). It never changes, and a revision is a new row;
 * - refuses any later change to that revision, so the report stays as issued
 *   until Cecil starts a revision (v1's "Start revision", revision + 1);
 * - answers the save with { issued: { revision } }, and the browser makes the
 *   PDF with v1's own PDF code (apps/v1-web/v1-pdf.js) and sends it back
 *   (public/v1-extras.js). The PDF is kept with the frozen copy, once.
 *
 *   GET  /api/issued                     every issued revision, newest first
 *   GET  /api/issued/:id/:revision       its frozen copy and settings
 *   GET  /api/issued/:id/:revision/pdf   its PDF (a download)
 *   POST /api/issued/:id/:revision/pdf   saves its PDF (application/pdf), once
 */
import express, { type Router } from "express";
import { V1_SCHEMA_VERSION, formatDateShort, migrateAssessment } from "@crb/core";
import { now, type Db } from "./db.js";
import { HttpError, handle } from "./http.js";
import { MB } from "./v1api.js";
import { assertId, type Json, type Storage } from "./storage.js";

export const PDF_LIMIT = 300 * MB;

/** What v1's page changes on every save, by design (when, which tab, the day's version, when text was edited): not part of the report. */
export const BOOKKEEPING_FIELDS = ["updatedAt", "_by", "versionDay", "textEditedAt"];

/** The report's content, for comparing two saves: keys in a fixed order, bookkeeping left out. */
export function reportContent(doc: Json): string {
  const sorted = (value: Json): Json => {
    if (Array.isArray(value)) return value.map(sorted);
    if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map((k) => [k, sorted(value[k])]));
    return value;
  };
  const top = Object.fromEntries(Object.entries(doc ?? {}).filter(([key]) => !BOOKKEEPING_FIELDS.includes(key)));
  return JSON.stringify(sorted(top));
}

export class LockedRevision extends HttpError {
  constructor(revision: number) {
    super(409, `Revision ${revision} has been issued and is locked. Start a revision to change it.`);
  }
}

const revisionOf = (doc: Json): number => {
  const revision = doc?.revision ?? 0;
  if (!Number.isInteger(revision) || revision < 0) throw new HttpError(400, "The report's revision number isn't valid.");
  return revision;
};

/**
 * A save may not change an issued revision; starting a new revision (a higher
 * number) is fine. v1's page upgrades a report saved in an older shape when it
 * opens it (schema 6 to 7 adds the walk-through's recordings and notes), so
 * the same report sent back in the newer shape isn't a change.
 */
export function checkNotFrozen(doc: Json, previous: Json | null): void {
  if (!previous || previous.status !== "issued") return;
  const was = revisionOf(previous);
  const next = revisionOf(doc);
  if (next > was) return;
  if (next < was) throw new LockedRevision(was);
  const content = reportContent(doc);
  if (content === reportContent(previous)) return;
  if (content === reportContent(migrateAssessment(structuredClone(previous), { to: V1_SCHEMA_VERSION }))) return;
  throw new LockedRevision(was);
}

export interface IssuedSummary {
  reportId: string;
  revision: number;
  issuedAt: string;
  propertyName: string;
  clientName: string;
  date: string;
  pdf: { pages: number | null; savedAt: string; bytes: number } | null;
}

interface IssuedRow {
  report_id: string;
  revision: number;
  issued_at: string;
  doc: string;
  settings: string;
  pdf_file_id: string | null;
  pdf_pages: number | null;
  pdf_at: string | null;
  created_at: string;
}

export class IssuedReports {
  constructor(private readonly db: Db, private readonly storage: Storage) {}

  /**
   * Called inside the transaction that saves a report: when this save issues
   * a revision not seen before, keeps its frozen copy and says so.
   */
  recordIfIssued(doc: Json): { issued?: { revision: number } } {
    if (doc.status !== "issued") return {};
    const revision = revisionOf(doc);
    if (this.get(doc.id, revision)) return {};
    const issuedAt = typeof doc.issuedAt === "number" && Number.isFinite(doc.issuedAt) ? new Date(doc.issuedAt).toISOString() : now();
    this.insert({ reportId: doc.id, revision, issuedAt, doc, settings: this.storage.getSettings() ?? {} });
    return { issued: { revision } };
  }

  insert({ reportId, revision, issuedAt, doc, settings, createdAt = now() }: { reportId: string; revision: number; issuedAt: string; doc: Json; settings: Json; createdAt?: string }): void {
    this.db.prepare("INSERT INTO issued_report (report_id, revision, issued_at, doc, settings, created_at) VALUES (?, ?, ?, ?, ?, ?)")
      .run(assertId(reportId), revision, issuedAt, JSON.stringify(doc), JSON.stringify(settings ?? {}), createdAt);
  }

  private row(reportId: string, revision: number): IssuedRow | undefined {
    return this.db.prepare("SELECT * FROM issued_report WHERE report_id = ? AND revision = ?").get(assertId(reportId), revision) as IssuedRow | undefined;
  }

  get(reportId: string, revision: number) {
    const row = this.row(reportId, revision);
    if (!row) return null;
    return { reportId: row.report_id, revision: row.revision, issuedAt: row.issued_at, createdAt: row.created_at, doc: JSON.parse(row.doc) as Json, settings: JSON.parse(row.settings) as Json,
      pdfFileId: row.pdf_file_id, pdfPages: row.pdf_pages, pdfAt: row.pdf_at };
  }

  /** Every issued revision (of reports not deleted), newest first. */
  list(): IssuedSummary[] {
    const rows = this.db.prepare(
      `SELECT i.*, f.bytes AS pdf_bytes FROM issued_report i
       JOIN report r ON r.id = i.report_id AND r.deleted_at IS NULL
       LEFT JOIN file f ON f.id = i.pdf_file_id
       ORDER BY i.issued_at DESC, i.report_id, i.revision DESC`,
    ).all() as unknown as (IssuedRow & { pdf_bytes: number | null })[];
    return rows.map((row) => {
      const doc = JSON.parse(row.doc) as Json;
      return {
        reportId: row.report_id, revision: row.revision, issuedAt: row.issued_at,
        propertyName: String(doc.propertyName ?? ""), clientName: String(doc.clientName ?? ""), date: String(doc.date ?? ""),
        pdf: row.pdf_file_id ? { pages: row.pdf_pages, savedAt: row.pdf_at ?? "", bytes: row.pdf_bytes ?? 0 } : null,
      };
    });
  }

  /** Every issued revision, whole (for the backup). */
  all() {
    return (this.db.prepare("SELECT report_id, revision FROM issued_report ORDER BY created_at, report_id, revision").all() as { report_id: string; revision: number }[])
      .map((r) => this.get(r.report_id, r.revision)!);
  }

  /** Adds the PDF to an issued revision, once. */
  setPdf(reportId: string, revision: number, fileId: string, pages: number | null, at: string = now()): boolean {
    const result = this.db.prepare("UPDATE issued_report SET pdf_file_id = ?, pdf_pages = ?, pdf_at = ? WHERE report_id = ? AND revision = ? AND pdf_file_id IS NULL")
      .run(fileId, pages, at, assertId(reportId), revision);
    return result.changes === 1;
  }
}

/** "The Arbors 11-03-2026 Rev 1.pdf", as v1's Download PDF names it. */
export function pdfFileName(doc: Json, revision: number): string {
  const name = String(doc.propertyName || "Assessment").replace(/[^\w\- ]+/g, "").trim();
  return `${name} ${formatDateShort(doc.date).replace(/\//g, "-")}`.trim() + ` Rev ${revision}.pdf`;
}

const revisionParam = (value: unknown): number => {
  const revision = Number(value);
  if (!/^\d{1,6}$/.test(String(value)) || !Number.isInteger(revision)) throw new HttpError(400, "Invalid revision");
  return revision;
};

export function issuedApi(issued: IssuedReports, storage: Storage): Router {
  const api = express.Router();

  const find = (id: unknown, revision: unknown) => {
    const found = issued.get(assertId(id), revisionParam(revision));
    if (!found) throw new HttpError(404, "That issued report isn't here.");
    return found;
  };

  api.get("/api/issued", handle(() => ({ issued: issued.list() })));
  api.get("/api/issued/:id/:revision", handle((request) => {
    const found = find(request.params.id, request.params.revision);
    return { reportId: found.reportId, revision: found.revision, issuedAt: found.issuedAt, doc: found.doc, settings: found.settings, pdf: Boolean(found.pdfFileId) };
  }));
  api.get("/api/issued/:id/:revision/pdf", (request, response, next) => {
    try {
      const found = find(request.params.id, request.params.revision);
      const meta = found.pdfFileId ? storage.getFileMeta(found.pdfFileId) : null;
      if (!meta) throw new HttpError(404, "This revision's PDF hasn't been saved yet.");
      const name = pdfFileName(found.doc, found.revision);
      response
        .setHeader("content-type", "application/pdf")
        .setHeader("content-length", String(meta.bytes))
        .setHeader("content-disposition", `attachment; filename="${name.replace(/"/g, "")}"; filename*=UTF-8''${encodeURIComponent(name)}`)
        .setHeader("cache-control", "private, max-age=31536000, immutable");
      const stream = storage.fileStream(meta.id);
      stream.on("error", next);
      stream.pipe(response);
    } catch (error) {
      next(error);
    }
  });
  api.post("/api/issued/:id/:revision/pdf", express.raw({ type: () => true, limit: PDF_LIMIT }), handle(async (request, response) => {
    const found = find(request.params.id, request.params.revision);
    const body = request.body as unknown;
    const type = String(request.headers["content-type"] || "").split(";")[0]!.trim().toLowerCase();
    if (type !== "application/pdf" || !Buffer.isBuffer(body) || body.subarray(0, 5).toString("latin1") !== "%PDF-") {
      throw new HttpError(415, "Send the report's PDF.");
    }
    if (found.pdfFileId) throw new HttpError(409, "This revision's PDF is already saved.");
    const pagesHeader = Number(request.headers["x-pdf-pages"]);
    const pages = Number.isInteger(pagesHeader) && pagesHeader > 0 ? pagesHeader : null;
    const fileId = await storage.putFile(body, "application/pdf");
    if (!issued.setPdf(found.reportId, found.revision, fileId, pages)) {
      // Another device saved it first; this copy is kept (files never are removed), hidden.
      storage.hideFile(fileId);
      throw new HttpError(409, "This revision's PDF is already saved.");
    }
    response.status(201);
    return { ok: true, pages };
  }));

  return api;
}
