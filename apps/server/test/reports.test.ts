/**
 * Assessments (v1's reports) on v2, beyond what v1's own tests (tests/v1-server)
 * check: they come back exactly as saved, deleting hides, every route needs
 * the sign-in, and the quirks of v1's page (empty JSON bodies) work.
 */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FIXTURES, startTestApp, type TestApp } from "./helpers.js";

const fixture = (name: string) => JSON.parse(readFileSync(`${FIXTURES}${name}`, "utf8"));

let app: TestApp;
beforeAll(async () => {
  app = await startTestApp();
  await app.signIn();
});
afterAll(() => app.close());

describe("every route needs the sign-in", () => {
  it("answers 401 without it", async () => {
    const closed: [string, string][] = [
      ["GET", "/api/assessments"], ["GET", "/api/assessments/version"], ["GET", "/api/assessments/x"], ["PUT", "/api/assessments/x"], ["DELETE", "/api/assessments/x"],
      ["GET", "/api/settings"], ["PUT", "/api/settings"], ["GET", "/api/docs/transcripts"], ["GET", "/api/docs/transcripts/x"], ["PUT", "/api/docs/transcripts/x"],
      ["POST", "/api/assessments/x/draft"], ["GET", "/api/jobs/x"], ["POST", "/api/spelling"],
    ];
    for (const [method, url] of closed) {
      const response = await app.anonymous(method, url, method === "PUT" || method === "POST" ? {} : undefined);
      expect(response.status, `${method} ${url}`).toBe(401);
      expect(response.json).toEqual({ error: "Sign in first." });
    }
  });
});

describe("reports", () => {
  it("come back exactly as v1's page saved them, in v1's shape (schema 6)", async () => {
    const report = fixture("v1/documents/assessment-schema-6.json");
    expect((await app.call("PUT", `/api/assessments/${report.id}`, report)).status).toBe(200);
    const back = (await app.call("GET", `/api/assessments/${report.id}`)).json;
    expect(back).toEqual(report);
    expect(back.schema).toBe(6);
    expect((await app.call("GET", "/api/assessments")).json.assessments).toContainEqual(report);
  });

  it("even a report v1's first version saved (no schema number) is kept as it was", async () => {
    const old = fixture("v1/v1-assessment.json");
    await app.call("PUT", `/api/assessments/${old.id}`, old);
    expect((await app.call("GET", `/api/assessments/${old.id}`)).json).toEqual(old);
  });

  it("are listed in the order they were made", async () => {
    const ids = ["order-1", "order-2", "order-3"];
    for (const id of ids) await app.call("PUT", `/api/assessments/${id}`, { ...fixture("v1/documents/assessment-schema-6.json"), id });
    await app.call("PUT", "/api/assessments/order-1", { ...fixture("v1/documents/assessment-schema-6.json"), id: "order-1", weather: "Edited later" });
    const listed = (await app.call("GET", "/api/assessments")).json.assessments.map((a: { id: string }) => a.id).filter((id: string) => ids.includes(id));
    expect(listed).toEqual(ids);
  });

  it("the version number changes whenever a report does", async () => {
    const before = (await app.call("GET", "/api/assessments/version")).json.version;
    const saved = (await app.call("PUT", "/api/assessments/a-version-check", { ...fixture("v1/documents/assessment-schema-6.json"), id: "a-version-check" })).json;
    expect(saved).toMatchObject({ ok: true });
    expect(saved.version).toBeGreaterThan(before);
    expect((await app.call("GET", "/api/assessments/version")).json.version).toBe(saved.version);
  });

  it("a document that isn't this report is refused", async () => {
    const report = fixture("v1/documents/assessment-schema-6.json");
    expect((await app.call("PUT", "/api/assessments/someone-else", report)).status).toBe(400);
    expect((await app.call("PUT", `/api/assessments/${report.id}`, { ...report, kind: "photo" })).status).toBe(400);
    expect((await app.call("PUT", "/api/assessments/bad%20id", { ...report, id: "bad id" })).status).toBe(400);
    expect((await app.call("PUT", `/api/assessments/${report.id}`, [1, 2])).status).toBe(400);
  });

  it("an unknown report is a 404 in words", async () => {
    const response = await app.call("GET", "/api/assessments/nothere");
    expect(response.status).toBe(404);
    expect(response.json).toEqual({ error: "Report not found." });
  });

  it("deleting hides a report but keeps it", async () => {
    const report = { ...fixture("v1/documents/assessment-schema-6.json"), id: "a-to-delete" };
    await app.call("PUT", "/api/assessments/a-to-delete", report);
    const before = (await app.call("GET", "/api/assessments/version")).json.version;
    expect((await app.call("DELETE", "/api/assessments/a-to-delete")).status).toBe(200);
    expect((await app.call("GET", "/api/assessments/a-to-delete")).status).toBe(404);
    expect((await app.call("GET", "/api/assessments")).json.assessments.map((a: { id: string }) => a.id)).not.toContain("a-to-delete");
    expect((await app.call("GET", "/api/assessments/version")).json.version).toBeGreaterThan(before);
    const row = app.db.prepare("SELECT doc, deleted_at FROM report WHERE id = 'a-to-delete'").get() as { doc: string; deleted_at: string };
    expect(row.deleted_at).not.toBeNull();
    expect(JSON.parse(row.doc)).toEqual(report);
  });

  it("are kept in DATA_DIR/reports.sqlite and are still there after a restart", async () => {
    const own = await startTestApp();
    await own.signIn();
    const report = { ...fixture("v1/documents/assessment-schema-6.json"), id: "survives" };
    await own.call("PUT", "/api/assessments/survives", report);
    const { openDatabase } = await import("../src/db.js");
    const reopened = openDatabase(own.config.dataDir);
    expect(JSON.parse((reopened.prepare("SELECT doc FROM report WHERE id = 'survives'").get() as { doc: string }).doc)).toEqual(report);
    reopened.close();
    await own.close();
  });
});

describe("settings and documents", () => {
  it("settings start empty and come back as saved", async () => {
    const fresh = await startTestApp();
    await fresh.signIn();
    expect((await fresh.call("GET", "/api/settings")).json).toEqual({});
    await fresh.close();
    const settings = { company: "Cecil Ingram Properties LLC", preparedBy: "Cecil Ingram", phrases: [{ id: "p1", title: "T", text: "X" }] };
    await app.call("PUT", "/api/settings", settings);
    expect((await app.call("GET", "/api/settings")).json).toEqual(settings);
  });

  it("transcripts, versions and their index are kept per report", async () => {
    const transcript = fixture("v1/documents/transcript.json");
    await app.call("PUT", "/api/docs/transcripts/a1", transcript);
    expect((await app.call("GET", "/api/docs/transcripts/a1")).json).toEqual(transcript);
    await app.call("PUT", "/api/docs/versionIndex/a1", { versions: [{ id: "v1", reason: "issued" }] });
    expect((await app.call("GET", "/api/docs/versionIndex/a1")).json).toEqual({ versions: [{ id: "v1", reason: "issued" }] });
    expect((await app.call("GET", "/api/docs/versionIndex")).json).toContainEqual({ versions: [{ id: "v1", reason: "issued" }] });
  });

  it("a missing document is a 404, or null when the page is only checking", async () => {
    expect((await app.call("GET", "/api/docs/versions/none")).status).toBe(404);
    const optional = await app.call("GET", "/api/docs/versions/none?optional=1");
    expect(optional.status).toBe(200);
    expect(optional.text).toBe("null");
  });

  it("only v1's collections exist", async () => {
    expect((await app.call("GET", "/api/docs/secrets")).status).toBe(404);
    expect((await app.call("PUT", "/api/docs/secrets/x", {})).status).toBe(404);
    expect((await app.call("GET", "/api/docs/transcripts/..%2F..%2Fetc")).status).toBe(400);
  });
});

describe("drafting", () => {
  it("starting a draft with v1's empty JSON body works, and explains a missing key", async () => {
    const report = { ...fixture("v1/documents/assessment-schema-6.json"), id: "to-draft" };
    await app.call("PUT", "/api/assessments/to-draft", report);
    await app.call("PUT", "/api/docs/transcripts/to-draft", fixture("v1/documents/transcript.json"));
    const started = await app.call("POST", "/api/assessments/to-draft/draft", undefined, { "content-type": "application/json" });
    expect(started.status).toBe(202);
    let job = started.json;
    for (let i = 0; i < 50 && job.status === "running"; i++) {
      await new Promise((r) => setTimeout(r, 20));
      job = (await app.call("GET", `/api/jobs/${job.id}`)).json;
    }
    expect(job).toMatchObject({ status: "failed", error: expect.stringMatching(/ANTHROPIC_API_KEY/) });
  });

  it("a draft that was running when the website restarted says so", async () => {
    const own = await startTestApp();
    own.db.prepare("INSERT INTO job (id, assessment_id, status, doc, created_at, updated_at) VALUES ('j1', 'a', 'running', ?, 'x', 'x')")
      .run(JSON.stringify({ id: "j1", assessmentId: "a", status: "running" }));
    const restarted = await startTestApp({ db: own.db, config: { dataDir: own.config.dataDir } });
    await restarted.signIn();
    expect((await restarted.call("GET", "/api/jobs/j1")).json).toMatchObject({ status: "failed", error: expect.stringMatching(/restarted/) });
    await restarted.close();
    await own.close();
  });

  it("the spelling check needs a list of texts", async () => {
    expect((await app.call("POST", "/api/spelling", { texts: "one" })).status).toBe(400);
    const noKey = await app.call("POST", "/api/spelling", { texts: ["one"] });
    expect(noKey.status).toBe(503);
    expect(noKey.json.error).toMatch(/ANTHROPIC_API_KEY/);
  });
});
