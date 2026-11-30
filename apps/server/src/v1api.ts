/**
 * v1's JSON API (v1 server/app.js at 03104a2), route for route, so v1's page
 * works unchanged. Only the storage differs: SQLite and files under DATA_DIR
 * instead of v1's files. v1's own tests/server.test.mjs runs against it
 * (tests/v1-server).
 *
 *   GET  /api/assessments/version    a number that changes when any report does
 *   GET  /api/assessments            { version, assessments }
 *   GET|PUT|DELETE /api/assessments/:id   (DELETE hides the report)
 *   GET|PUT /api/settings
 *   GET  /api/docs/:collection, GET|PUT /api/docs/:collection/:id
 *   POST /api/files, GET /files/:id, DELETE /api/files/:id (hides the file)
 *   POST /api/assessments/:id/draft, GET /api/jobs/:id
 *   POST /api/spelling
 *
 * Sign-in (/api/session, /api/login, /api/logout) is in app.ts. Every route
 * here needs it.
 */
import express, { type Router } from "express";
import { HttpError, handle } from "./http.js";
import { DraftFailed } from "./claude.js";
import { transaction } from "./db.js";
import type { DraftingService } from "./drafting.js";
import { DOC_COLLECTIONS, assertId, type Json, type Storage } from "./storage.js";

export const MB = 1_048_576;
export const JSON_LIMIT = 4 * MB;
export const FILE_LIMIT = 25 * MB;
/** What v1's page sends: photos (HEIC is turned into JPEG on the device) and logos. */
export const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];

/** Called inside the transaction that saves a report, with the report as it was before (or null). May throw to refuse the save. */
export type OnReportSaving = (doc: Json, previous: Json | null) => void;

export interface V1ApiOptions {
  storage: Storage;
  drafting: DraftingService;
  /** Checks and records that run with every save (issuing: issue.ts). */
  onReportSaving?: OnReportSaving[];
  /** What a save answers besides { ok, version } (issue.ts says when a revision was just issued). */
  onReportSaved?: (doc: Json, previous: Json | null) => Record<string, unknown>;
}

const docCollection = (name: unknown): string => {
  if (typeof name !== "string" || !DOC_COLLECTIONS.has(name)) throw new HttpError(404, "Not found.");
  return name;
};

const param = (value: unknown): string => assertId(value);

export function v1Api({ storage, drafting, onReportSaving = [], onReportSaved }: V1ApiOptions): Router {
  const api = express.Router();
  const json = express.json({ limit: JSON_LIMIT });

  /* ---------- Reports ---------- */
  api.get("/api/assessments/version", handle(() => ({ version: storage.version() })));
  api.get("/api/assessments", handle(() => ({ version: storage.version(), assessments: storage.listAssessments() })));
  api.get("/api/assessments/:id", handle((request) => {
    const doc = storage.getAssessment(param(request.params.id));
    if (!doc) throw new HttpError(404, "Report not found.");
    return doc;
  }));
  api.put("/api/assessments/:id", json, handle((request) => {
    const doc = request.body as Json;
    if (!doc || typeof doc !== "object" || doc.id !== param(request.params.id) || doc.kind !== "assessment") {
      throw new HttpError(400, "The document doesn't match this report.");
    }
    // One transaction, run without a pause: saves of a report are one at a time, so issuing is seen exactly once.
    const extra = transaction(storage.db, () => {
      const previous = storage.getAssessment(doc.id);
      for (const check of onReportSaving) check(doc, previous);
      storage.saveAssessment(doc);
      return onReportSaved ? onReportSaved(doc, previous) : {};
    });
    return { ok: true, version: storage.version(), ...extra };
  }));
  api.delete("/api/assessments/:id", handle((request) => {
    storage.deleteAssessment(param(request.params.id));
    return { ok: true };
  }));

  /* ---------- Settings ---------- */
  api.get("/api/settings", handle(() => storage.getSettings() || {}));
  api.put("/api/settings", json, handle((request) => {
    storage.saveSettings(request.body);
    return { ok: true };
  }));

  /* ---------- Transcripts, training examples and versions ---------- */
  api.get("/api/docs/:collection", handle((request) => storage.listDocs(docCollection(request.params.collection))));
  api.get("/api/docs/:collection/:id", handle((request) => {
    const doc = storage.getDoc(docCollection(request.params.collection), param(request.params.id));
    // ?optional=1: the page is only checking (e.g. a report with no versions yet), so a missing doc is null, not an error.
    if (!doc && request.query.optional === "1") return null;
    if (!doc) throw new HttpError(404, "Not found.");
    return doc;
  }));
  api.put("/api/docs/:collection/:id", json, handle((request) => {
    storage.putDoc(docCollection(request.params.collection), param(request.params.id), request.body);
    return { ok: true };
  }));

  /* ---------- Photos and logos ---------- */
  // Photos belong to a report through the report itself (photos[], each finding's photos): one finding, many photos.
  const image = express.raw({ type: () => true, limit: FILE_LIMIT });
  api.post("/api/files", image, handle(async (request, response) => {
    const type = String(request.headers["content-type"] || "").split(";")[0]!.trim().toLowerCase();
    if (!IMAGE_TYPES.includes(type) || !Buffer.isBuffer(request.body) || request.body.length === 0) {
      throw new HttpError(415, "Only JPEG, PNG and WebP images can be stored.");
    }
    response.status(201);
    return { id: await storage.putFile(request.body, type) };
  }));
  api.get("/files/:id", (request, response, next) => {
    try {
      const meta = storage.getFileMeta(param(request.params.id));
      if (!meta) throw new HttpError(404, "File not found.");
      // A hidden ("deleted") file is still served: an earlier version of a report may show it.
      response
        .setHeader("content-type", meta.contentType)
        .setHeader("content-length", String(meta.bytes))
        .setHeader("cache-control", "private, max-age=31536000, immutable");
      const stream = storage.fileStream(meta.id);
      stream.on("error", next);
      stream.pipe(response);
    } catch (error) {
      next(error);
    }
  });
  api.delete("/api/files/:id", handle((request) => {
    storage.hideFile(param(request.params.id));
    return { ok: true };
  }));

  /* ---------- Drafting ---------- */
  api.post("/api/assessments/:id/draft", json, handle((request, response) => {
    response.status(202);
    return drafting.start(param(request.params.id));
  }));
  api.get("/api/jobs/:id", handle((request) => {
    const job = drafting.getJob(param(request.params.id));
    if (!job) throw new HttpError(404, "Job not found.");
    return job;
  }));

  /* ---------- Spelling check ---------- */
  api.post("/api/spelling", json, handle(async (request) => {
    const texts = (request.body as { texts?: unknown } | null)?.texts;
    if (!Array.isArray(texts) || texts.length > 2000 || !texts.every((t) => typeof t === "string")) throw new HttpError(400, "Send the texts to check as a list.");
    try {
      return await drafting.checkSpelling(texts);
    } catch (error) {
      if (error instanceof DraftFailed) throw new HttpError(503, error.message);
      throw error;
    }
  }));

  return api;
}
