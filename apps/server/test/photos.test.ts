/**
 * Photos: stored under DATA_DIR/files, served with their type, attached to
 * findings through the report (one finding, many photos), and never removed:
 * deleting hides a photo.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FIXTURES, startTestApp, type TestApp } from "./helpers.js";

const JPEG = readFileSync(`${FIXTURES}v1/IMG_100.jpg`);
const fixture = (name: string) => JSON.parse(readFileSync(`${FIXTURES}${name}`, "utf8"));

let app: TestApp;
beforeAll(async () => {
  app = await startTestApp();
  await app.signIn();
});
afterAll(() => app.close());

const upload = async (body: Buffer = JPEG, type = "image/jpeg") => (await app.call("POST", "/api/files", body, { "content-type": type })).json.id as string;

describe("photos", () => {
  it("need the sign-in to upload, view or delete", async () => {
    const id = await upload();
    expect((await app.anonymous("POST", "/api/files", JPEG, { "content-type": "image/jpeg" })).status).toBe(401);
    expect((await app.anonymous("GET", `/files/${id}`)).status).toBe(401);
    expect((await app.anonymous("DELETE", `/api/files/${id}`)).status).toBe(401);
  });

  it("are stored in DATA_DIR/files and served back byte for byte, with their type", async () => {
    const response = await app.call("POST", "/api/files", JPEG, { "content-type": "image/jpeg" });
    expect(response.status).toBe(201);
    const { id } = response.json;
    expect(readFileSync(path.join(app.config.dataDir, "files", id)).equals(JPEG)).toBe(true);
    const back = await app.call("GET", `/files/${id}`);
    expect(back.status).toBe(200);
    expect(back.headers.get("content-type")).toBe("image/jpeg");
    expect(back.body.equals(JPEG)).toBe(true);
    for (const type of ["image/png", "image/webp"]) expect((await app.call("POST", "/api/files", JPEG, { "content-type": type })).status).toBe(201);
  });

  it("are recorded with their size and fingerprint", async () => {
    const id = await upload();
    const row = app.db.prepare("SELECT content_type, bytes, sha256, hidden_at FROM file WHERE id = ?").get(id);
    expect(row).toMatchObject({ content_type: "image/jpeg", bytes: JPEG.length, hidden_at: null });
    expect((row as { sha256: string }).sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it("deleting hides a photo: the file stays, and an older version of a report can still show it", async () => {
    const id = await upload();
    expect((await app.call("DELETE", `/api/files/${id}`)).status).toBe(200);
    expect(existsSync(path.join(app.config.dataDir, "files", id))).toBe(true);
    expect((await app.call("GET", `/files/${id}`)).status).toBe(200);
    const row = app.db.prepare("SELECT hidden_at FROM file WHERE id = ?").get(id) as { hidden_at: string | null };
    expect(row.hidden_at).not.toBeNull();
    // Deleting twice keeps the first time.
    await app.call("DELETE", `/api/files/${id}`);
    expect((app.db.prepare("SELECT hidden_at FROM file WHERE id = ?").get(id) as { hidden_at: string }).hidden_at).toBe(row.hidden_at);
    // The database refuses to remove a file's record.
    expect(() => app.db.prepare("DELETE FROM file WHERE id = ?").run(id)).toThrow(/never removed/);
  });

  it("one finding, many photos: a report attaching several photos to a finding comes back with all of them", async () => {
    const report = fixture("v1/documents/assessment-schema-6.json");
    const finding = report.sections[0].items[0].findings[0];
    const ids = [await upload(), await upload(), await upload()];
    report.photos = ids.map((asset, n) => ({ ...report.photos[0], id: `p-many-${n}`, asset, findings: [finding.id], order: n }));
    await app.call("PUT", `/api/assessments/${report.id}`, report);
    const back = (await app.call("GET", `/api/assessments/${report.id}`)).json;
    const attached = back.photos.filter((p: { findings: string[] }) => p.findings.includes(finding.id));
    expect(attached.map((p: { asset: string }) => p.asset)).toEqual(ids);
    for (const p of attached) expect((await app.call("GET", `/files/${p.asset}`)).status).toBe(200);
  });

  it("only JPEG, PNG and WebP, with v1's words", async () => {
    for (const [body, type] of [[Buffer.from("<svg/>"), "image/svg+xml"], [Buffer.from("x"), "text/html"], [Buffer.alloc(0), "image/jpeg"]] as const) {
      const response = await app.call("POST", "/api/files", body, { "content-type": type });
      expect(response.status, type).toBe(415);
      expect(response.json).toEqual({ error: "Only JPEG, PNG and WebP images can be stored." });
    }
  });

  it("an unknown file is a 404, and an id can't reach outside the files folder", async () => {
    expect((await app.call("GET", "/files/nothere")).status).toBe(404);
    expect((await app.call("GET", "/files/..%2Freports.sqlite")).status).toBe(400);
  });
});
