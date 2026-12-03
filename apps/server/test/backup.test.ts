/**
 * Backup and import: v1's backup file imports (older reports brought up to
 * v1's schema 7), v2's full backup holds everything including every photo,
 * and importing it into an empty copy gives back the same copy. Importing
 * only adds, so doing it twice changes nothing.
 */
import { readFileSync } from "node:fs";
import { Readable } from "node:stream";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BACKUP_FORMAT, BACKUP_VERSION, readBackup, type Backup } from "../src/backup.js";
import { readTar, tarEnd, tarHeader, tarPadding } from "../src/tar.js";
import { FIXTURES, startTestApp, type TestApp } from "./helpers.js";

/* eslint-disable @typescript-eslint/no-explicit-any -- backups are plain JSON */
const fixture = (name: string): any => JSON.parse(readFileSync(`${FIXTURES}${name}`, "utf8"));
const JPEG = readFileSync(`${FIXTURES}v1/IMG_101.jpg`);
const PNG_LOGO = readFileSync(`${FIXTURES}v1/IMG_102.jpg`);
const PDF = Buffer.from("%PDF-1.3\n% stand-in\n%%EOF\n");

/** Reads a .tar into { name: bytes }. */
async function untar(bytes: Buffer, chunkSize = 64 * 1024): Promise<Record<string, Buffer>> {
  const entries: Record<string, Buffer> = {};
  const chunks = function* () { for (let i = 0; i < bytes.length; i += chunkSize) yield bytes.subarray(i, i + chunkSize); };
  await readTar(Readable.from(chunks()), ({ name }) => {
    const parts: Buffer[] = [];
    return { write: (c) => { parts.push(Buffer.from(c)); }, end: () => { entries[name] = Buffer.concat(parts); } };
  });
  return entries;
}

function tarOf(files: Record<string, Buffer>, { end = true } = {}): Buffer {
  const parts: Buffer[] = [];
  for (const [name, body] of Object.entries(files)) parts.push(tarHeader(name, body.length), body, tarPadding(body.length));
  if (end) parts.push(tarEnd());
  return Buffer.concat(parts);
}

let app: TestApp;
beforeAll(async () => {
  app = await startTestApp();
  await app.signIn();
});
afterAll(() => app.close());

describe("sign-in", () => {
  it("backup and import need it", async () => {
    expect((await app.anonymous("GET", "/api/backup")).status).toBe(401);
    expect((await app.anonymous("POST", "/api/import", fixture("v1/backup.json"))).status).toBe(401);
  });
});

describe("importing v1's backup file", () => {
  it("adds its reports, settings and a frozen copy of its issued report, bringing older reports up to v1's schema 7", async () => {
    const own = await startTestApp();
    await own.signIn();
    const v1 = fixture("v1/backup.json");
    const response = await own.call("POST", "/api/import", v1);
    expect(response.status).toBe(200);
    expect(response.json).toMatchObject({ reports: { added: 3, alreadyHere: 0 }, issued: { added: 1, alreadyHere: 0 }, settings: "added", problems: [] });
    // v1's backup has no photo files: say how many photos will show as missing.
    expect(response.json.missingPhotos).toBe(new Set(v1.assessments.flatMap((a: any) => (a.photos ?? []).map((p: any) => p.asset)).filter(Boolean)).size);

    const list = (await own.call("GET", "/api/assessments")).json.assessments;
    expect(list.map((a: any) => a.id).sort()).toEqual(["a-backup-issued", "a-fixture-schema-6", "av1fixture01"]);
    expect(list.every((a: any) => a.schema === 7 && a.kind === "assessment")).toBe(true);
    // Brought up with v1's own step: the walk photo belongs to recording 1; nothing else changes.
    const upgraded = (await own.call("GET", "/api/assessments/a-fixture-schema-6")).json;
    expect(upgraded.photos.find((p: any) => p.id === "p6").recording).toBe(1);
    expect(upgraded).toEqual({ ...v1.assessments[0], schema: 7, photos: v1.assessments[0].photos.map((p: any) => (p.walkId ? { ...p, recording: 1 } : p)) });
    const old = (await own.call("GET", "/api/assessments/av1fixture01")).json;
    expect(old.propertyName).toBe("First-version draft");
    expect(old.sections.flatMap((s: any) => s.items.flatMap((i: any) => i.findings ?? [])).length).toBeGreaterThan(0);
    expect((await own.call("GET", "/api/settings")).json).toEqual(v1.settings);
    const frozen = (await own.call("GET", "/api/issued/a-backup-issued/1")).json;
    expect(frozen).toMatchObject({ revision: 1, issuedAt: "2026-10-14T16:00:00.000Z", pdf: false });
    expect(frozen.doc).toEqual({ ...v1.assessments[2], schema: 7, photos: v1.assessments[2].photos.map((p: any) => (p.walkId ? { ...p, recording: 1 } : p)) });
    // The imported issued report is locked like any other.
    expect((await own.call("PUT", "/api/assessments/a-backup-issued", { ...v1.assessments[2], weather: "x" })).status).toBe(409);

    const again = await own.call("POST", "/api/import", v1);
    expect(again.json).toMatchObject({ reports: { added: 0, alreadyHere: 3 }, issued: { added: 0 }, settings: "kept" });
    await own.close();
  });

  it("takes a report v1 saved with several recordings and notes (schema 7) exactly as it is", async () => {
    const own = await startTestApp();
    await own.signIn();
    const report = fixture("v1/documents/assessment-schema-7.json");
    const response = await own.call("POST", "/api/import", { app: "Cecil's Report Builder", exportedAt: "2026-12-03T12:00:00Z", settings: null, assessments: [report] });
    expect(response.json).toMatchObject({ reports: { added: 1 }, problems: [] });
    expect((await own.call("GET", `/api/assessments/${report.id}`)).json).toEqual(report);
    await own.close();
  });

  it("refuses a file that isn't a backup, in words, and leaves out reports it can't open", async () => {
    for (const body of [{}, { hello: "world" }, [1, 2]]) {
      const response = await app.call("POST", "/api/import", body);
      expect(response.status).toBe(400);
      expect(response.json.error).toMatch(/isn't a Report Builder backup/);
    }
    expect((await app.call("POST", "/api/import", "hello", { "content-type": "text/plain" })).json.error).toMatch(/Choose a backup file/);
    expect((await app.call("POST", "/api/import", { format: BACKUP_FORMAT, backupVersion: BACKUP_VERSION + 1 })).json.error).toMatch(/newer version/);
    const newer = { ...fixture("v2/assessment-schema-7.json"), id: "from-the-future", schema: 8 };
    const mixed = await app.call("POST", "/api/import", { app: "Cecil's Report Builder", assessments: [newer, { id: "bad id" }, { id: "x1", kind: "photo" }] });
    expect(mixed.status).toBe(200);
    expect(mixed.json.reports.added).toBe(0);
    expect(mixed.json.problems).toHaveLength(3);
    expect((await app.call("GET", "/api/assessments/from-the-future")).status).toBe(404);
  });
});

describe("the v2 backup", () => {
  /** A copy with one of everything: reports (one deleted), settings with a logo, documents, photos (one hidden), an issued revision with its PDF. */
  async function fullCopy(): Promise<TestApp> {
    const own = await startTestApp();
    await own.signIn();
    const upload = async (body: Buffer, type = "image/jpeg") => (await own.call("POST", "/api/files", body, { "content-type": type })).json.id as string;
    const photo = await upload(JPEG);
    const hiddenPhoto = await upload(JPEG);
    await own.call("DELETE", `/api/files/${hiddenPhoto}`);
    const logo = await upload(PNG_LOGO);
    await own.call("PUT", "/api/settings", { company: "Cecil Ingram Properties LLC", logo });
    const report = fixture("v1/documents/assessment-schema-6.json");
    report.photos = report.photos.map((p: any, n: number) => ({ ...p, asset: n === 0 ? hiddenPhoto : photo }));
    await own.call("PUT", `/api/assessments/${report.id}`, report);
    const issuedReport = { ...report, id: "full-issued", status: "issued", revision: 0, issuedAt: Date.UTC(2026, 10, 2), history: [{ rev: 0, at: Date.UTC(2026, 10, 2) }] };
    await own.call("PUT", "/api/assessments/full-issued", issuedReport);
    await own.call("POST", "/api/issued/full-issued/0/pdf", PDF, { "content-type": "application/pdf", "x-pdf-pages": "9" });
    await own.call("PUT", "/api/assessments/full-deleted", { ...report, id: "full-deleted" });
    await own.call("DELETE", "/api/assessments/full-deleted");
    await own.call("PUT", `/api/docs/transcripts/${report.id}`, fixture("v1/documents/transcript.json"));
    await own.call("PUT", `/api/docs/versionIndex/${report.id}`, { versions: [{ id: "v1" }] });
    return own;
  }

  it("is one .tar: backup.json first (versioned), then every photo, logo and PDF, hidden ones included", async () => {
    const own = await fullCopy();
    const response = await own.call("GET", "/api/backup");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/x-tar");
    expect(response.headers.get("content-disposition")).toMatch(/^attachment; filename="Report Builder backup \d{4}-\d{2}-\d{2}\.tar"$/);
    const entries = await untar(response.body, 777);
    const names = Object.keys(entries);
    expect(names[0]).toBe("backup.json");
    const backup: Backup = JSON.parse(entries["backup.json"]!.toString());
    expect(backup).toMatchObject({ format: BACKUP_FORMAT, backupVersion: BACKUP_VERSION, app: "Cecil's Report Builder", appVersion: "test" });
    expect(backup.assessments.map((a) => a.id).sort()).toEqual(["a-fixture-schema-6", "full-issued"]);
    expect(backup.deletedAssessments.map((d) => d.doc.id)).toEqual(["full-deleted"]);
    expect(backup.documents.transcripts).toHaveLength(1);
    expect(backup.issued).toHaveLength(1);
    expect(backup.issued[0]).toMatchObject({ reportId: "full-issued", revision: 0, pdfPages: 9 });
    expect(backup.files).toHaveLength(4);
    expect(backup.files.filter((f) => f.hiddenAt)).toHaveLength(1);
    for (const file of backup.files) {
      expect(entries[`files/${file.id}`]?.length, file.id).toBe(file.bytes);
      expect(entries[`files/${file.id}`]!.equals((await own.call("GET", `/files/${file.id}`)).body)).toBe(true);
    }
    await own.close();
  });

  it("imported into an empty copy, gives back the same copy; importing again changes nothing", async () => {
    const source = await fullCopy();
    const tar = (await source.call("GET", "/api/backup")).body;
    const target = await startTestApp();
    await target.signIn();
    const imported = await target.call("POST", "/api/import", tar, { "content-type": "application/x-tar" });
    expect(imported.status).toBe(200);
    expect(imported.json).toEqual({
      reports: { added: 3, alreadyHere: 0 }, issued: { added: 1, alreadyHere: 0 }, documents: { added: 2, alreadyHere: 0 },
      files: { added: 4, alreadyHere: 0 }, settings: "added", missingPhotos: 0, problems: [],
    });
    for (const url of ["/api/assessments", "/api/settings", "/api/issued", "/api/docs/transcripts", "/api/docs/versionIndex", "/api/assessments/full-deleted"]) {
      const [a, b] = [await source.call("GET", url), await target.call("GET", url)];
      expect(b.status, url).toBe(a.status);
      if (url === "/api/assessments") expect(b.json.assessments).toEqual(a.json.assessments);
      else expect(b.json, url).toEqual(a.json);
    }
    const sourceFiles = source.db.prepare("SELECT id, content_type, bytes, sha256, hidden_at IS NOT NULL AS hidden FROM file ORDER BY id").all();
    expect(target.db.prepare("SELECT id, content_type, bytes, sha256, hidden_at IS NOT NULL AS hidden FROM file ORDER BY id").all()).toEqual(sourceFiles);
    expect((await target.call("GET", "/api/issued/full-issued/0/pdf")).body.equals(PDF)).toBe(true);
    // The deleted report came back deleted, and the issued one locked.
    expect((await target.call("GET", "/api/assessments/full-deleted")).status).toBe(404);
    // v2's own backup restores reports exactly as saved: one saved before schema 7 isn't upgraded.
    expect((await target.call("GET", "/api/assessments/a-fixture-schema-6")).json.schema).toBe(6);
    const issued = (await target.call("GET", "/api/assessments/full-issued")).json;
    expect((await target.call("PUT", "/api/assessments/full-issued", { ...issued, weather: "x" })).status).toBe(409);

    const again = await target.call("POST", "/api/import", tar, { "content-type": "application/x-tar" });
    expect(again.json).toMatchObject({ reports: { added: 0, alreadyHere: 3 }, files: { added: 0, alreadyHere: 4 }, issued: { added: 0 }, documents: { added: 0 }, settings: "kept" });
    await source.close();
    await target.close();
  });

  it("its backup.json also imports on its own (without the photos)", async () => {
    const source = await fullCopy();
    const entries = await untar((await source.call("GET", "/api/backup")).body);
    const target = await startTestApp();
    await target.signIn();
    const imported = await target.call("POST", "/api/import", JSON.parse(entries["backup.json"]!.toString()));
    expect(imported.json).toMatchObject({ reports: { added: 3 }, files: { added: 0 }, issued: { added: 1 } });
    expect(imported.json.missingPhotos).toBeGreaterThan(0);
    // Without its file, the issued revision's PDF can be made again from the PDFs & backup page.
    expect((await target.call("GET", "/api/issued/full-issued/0")).json.pdf).toBe(false);
    await source.close();
    await target.close();
  });

  it("a damaged photo is left out and said so; a cut-off or foreign archive is refused", async () => {
    const own = await fullCopy();
    const entries = await untar((await own.call("GET", "/api/backup")).body);
    const manifest = JSON.parse(entries["backup.json"]!.toString());
    const victim = manifest.files[0].id;
    const damaged = { ...entries, [`files/${victim}`]: Buffer.alloc(entries[`files/${victim}`]!.length, 7) };
    const target = await startTestApp();
    await target.signIn();
    const result = await target.call("POST", "/api/import", tarOf(damaged), { "content-type": "application/x-tar" });
    expect(result.status).toBe(200);
    expect(result.json.files.added).toBe(3);
    expect(result.json.problems).toEqual([`a file in the backup was damaged and was left out (${victim})`]);
    expect((await target.call("GET", `/files/${victim}`)).status).toBe(404);

    const whole = tarOf(entries);
    const cut = await target.call("POST", "/api/import", whole.subarray(0, 1500), { "content-type": "application/x-tar" });
    expect(cut.status).toBe(400);
    expect(cut.json.error).toMatch(/ended early|can't be read/);
    const foreign = await target.call("POST", "/api/import", tarOf({ "notes.txt": Buffer.from("hi") }), { "content-type": "application/x-tar" });
    expect(foreign.json.error).toMatch(/no backup.json/);
    const junk = await target.call("POST", "/api/import", Buffer.alloc(2048, 65), { "content-type": "application/x-tar" });
    expect(junk.json.error).toMatch(/isn't a backup archive/);
    await own.close();
    await target.close();
  });
});

describe("readBackup: every backup shape this app has read or written comes up to date", () => {
  it("v1's backup file (no version number: version 0)", () => {
    const v1 = fixture("v1/backup.json");
    const backup = readBackup(v1);
    expect(backup).toMatchObject({ format: BACKUP_FORMAT, backupVersion: 1, appVersion: "v1", settings: v1.settings, documents: {}, issued: [], files: [] });
    expect(backup.assessments).toEqual(v1.assessments);
  });

  it("version 1 (tests/fixtures/v2/backup-version-1.json, never edited)", () => {
    const v2 = fixture("v2/backup-version-1.json");
    expect(readBackup(v2)).toEqual(v2);
  });
});

describe("the .tar format", () => {
  it("reads back what it writes, however the bytes arrive", async () => {
    const files = { "backup.json": Buffer.from("{}"), "files/a": Buffer.alloc(513, 1), "files/b": Buffer.alloc(0), "files/c": Buffer.alloc(512, 2) };
    const tar = tarOf(files);
    expect(tar.length % 512).toBe(0);
    for (const size of [1, 7, 512, 100_000]) expect(await untar(tar, size), `chunks of ${size}`).toEqual(files);
  });
});
