/**
 * Issuing: a frozen copy of each issued revision, the report locked until a
 * revision is started, and the PDF kept with the frozen copy, once.
 */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BOOKKEEPING_FIELDS, pdfFileName, reportContent } from "../src/issue.js";
import { loadV1Page } from "../src/v1page.js";
import { FIXTURES, V1_WEB, startTestApp, type TestApp } from "./helpers.js";

/* eslint-disable @typescript-eslint/no-explicit-any -- reports are plain JSON */
const fixture = (name: string): any => JSON.parse(readFileSync(`${FIXTURES}${name}`, "utf8"));
const PDF = Buffer.from("%PDF-1.3\n% a stand-in for the report's PDF\n%%EOF\n");

let app: TestApp;
beforeAll(async () => {
  app = await startTestApp({ v1Page: loadV1Page(V1_WEB) });
  await app.signIn();
  await app.call("PUT", "/api/settings", { company: "Cecil Ingram Properties LLC", accent: "#1F4B6E" });
});
afterAll(() => app.close());

let counter = 0;
/** A fresh draft report (v1's schema 6), saved. */
async function draft(overrides: Record<string, unknown> = {}) {
  const report = { ...fixture("v1/documents/assessment-schema-6.json"), id: `issue-${++counter}`, status: "draft", revision: 0, history: [], ...overrides };
  expect((await app.call("PUT", `/api/assessments/${report.id}`, report)).status).toBe(200);
  return report;
}
/** What v1's page sends when Cecil taps Issue. */
const issuedVersion = (report: any) => ({ ...report, status: "issued", issuedAt: Date.UTC(2026, 10, 30, 15), history: [...report.history, { rev: report.revision, at: Date.UTC(2026, 10, 30, 15) }] });

describe("issuing a revision", () => {
  it("keeps a frozen copy of the report as issued, with its branding, and says so once", async () => {
    const report = await draft();
    const issued = issuedVersion(report);
    const response = await app.call("PUT", `/api/assessments/${report.id}`, issued);
    expect(response.status).toBe(200);
    expect(response.json).toMatchObject({ ok: true, issued: { revision: 0 } });
    const frozen = (await app.call("GET", `/api/issued/${report.id}/0`)).json;
    expect(frozen).toEqual({ reportId: report.id, revision: 0, issuedAt: "2026-11-30T15:00:00.000Z", doc: issued, settings: { company: "Cecil Ingram Properties LLC", accent: "#1F4B6E" }, pdf: false });
    // Saving it again (v1 saves after issuing too) isn't a second issue.
    const again = await app.call("PUT", `/api/assessments/${report.id}`, { ...issued, updatedAt: Date.now(), _by: "another tab" });
    expect(again.status).toBe(200);
    expect(again.json.issued).toBeUndefined();
  });

  it("locks the issued revision: changes are refused in words, and the report stays as issued", async () => {
    const report = await draft();
    const issued = issuedVersion(report);
    await app.call("PUT", `/api/assessments/${report.id}`, issued);
    const edited = structuredClone(issued);
    edited.sections[0].items[0].findings[0].description = "Changed after issuing";
    for (const attempt of [edited, { ...issued, weather: "Rain" }, { ...issued, status: "draft" }, { ...issued, revision: -1 }]) {
      const response = await app.call("PUT", `/api/assessments/${report.id}`, attempt);
      expect(response.status).toBeGreaterThanOrEqual(400);
    }
    const refused = await app.call("PUT", `/api/assessments/${report.id}`, { ...issued, weather: "Rain" });
    expect(refused.status).toBe(409);
    expect(refused.json).toEqual({ error: "Revision 0 has been issued and is locked. Start a revision to change it." });
    expect((await app.call("GET", `/api/assessments/${report.id}`)).json).toEqual(issued);
  });

  it("v1's bookkeeping (when, which tab, the day's version, when text was edited) may still change", async () => {
    const report = await draft();
    const issued = issuedVersion(report);
    await app.call("PUT", `/api/assessments/${report.id}`, issued);
    const touched = { ...issued, updatedAt: 1, _by: "tab-2", versionDay: "2026-12-01", textEditedAt: 2 };
    expect((await app.call("PUT", `/api/assessments/${report.id}`, touched)).status).toBe(200);
    expect(BOOKKEEPING_FIELDS).toEqual(["updatedAt", "_by", "versionDay", "textEditedAt"]);
    expect(reportContent({ b: 1, a: { d: 1, c: 2 } })).toBe(reportContent({ a: { c: 2, d: 1 }, b: 1 }));
  });

  it("a report issued before schema 7, sent back as v1's page upgrades it on opening, isn't a change; it stays locked", async () => {
    const walkthrough = { walkId: "w1", source: "voice memo", fileName: "Walk.m4a", startedAt: 1793700100000, durationMs: 15000, photoCount: 1 };
    const report = await draft({ walkthrough });
    const issued = issuedVersion(report);
    expect(issued.schema).toBe(6);
    await app.call("PUT", `/api/assessments/${report.id}`, issued);
    // v1's page (schema 7) opens it: one recording, empty notes, its walk photo in recording 1.
    const opened = structuredClone(issued);
    Object.assign(opened, { schema: 7, walkthrough: { ...walkthrough, recordings: [{ index: 1, fileName: "Walk.m4a", startedAt: 1793700100000, durationMs: 15000, offsetS: 0 }], notes: "" } });
    for (const photo of opened.photos) if (photo.walkId && photo.offsetMs != null) photo.recording = 1;
    expect((await app.call("PUT", `/api/assessments/${report.id}`, opened)).status).toBe(200);
    // Still locked against real changes, and the frozen copy is untouched.
    expect((await app.call("PUT", `/api/assessments/${report.id}`, { ...opened, walkthrough: { ...opened.walkthrough, notes: "Changed" } })).status).toBe(409);
    expect((await app.call("PUT", `/api/assessments/${report.id}`, { ...issued, weather: "Rain" })).status).toBe(409);
    expect((await app.call("GET", `/api/issued/${report.id}/0`)).json.doc).toEqual(issued);
  });

  it("starting a revision unlocks the report; issuing it adds revision 1 and leaves revision 0 as it was", async () => {
    const report = await draft();
    const rev0 = issuedVersion(report);
    await app.call("PUT", `/api/assessments/${report.id}`, rev0);
    const started = { ...rev0, status: "draft", revision: 1 };
    expect((await app.call("PUT", `/api/assessments/${report.id}`, started)).status).toBe(200);
    const edited = { ...started, weather: "Clear after the revision" };
    expect((await app.call("PUT", `/api/assessments/${report.id}`, edited)).status).toBe(200);
    const rev1 = issuedVersion(edited);
    expect((await app.call("PUT", `/api/assessments/${report.id}`, rev1)).json.issued).toEqual({ revision: 1 });
    expect((await app.call("GET", `/api/issued/${report.id}/0`)).json.doc).toEqual(rev0);
    expect((await app.call("GET", `/api/issued/${report.id}/1`)).json.doc.weather).toBe("Clear after the revision");
  });

  it("the database refuses to change or remove a frozen copy", async () => {
    const report = await draft();
    await app.call("PUT", `/api/assessments/${report.id}`, issuedVersion(report));
    expect(() => app.db.prepare("UPDATE issued_report SET doc = '{}' WHERE report_id = ?").run(report.id)).toThrow(/never changes/);
    expect(() => app.db.prepare("UPDATE issued_report SET settings = '{}' WHERE report_id = ?").run(report.id)).toThrow(/never changes/);
    expect(() => app.db.prepare("DELETE FROM issued_report WHERE report_id = ?").run(report.id)).toThrow(/never removed/);
  });

  it("lists every issued revision, newest first, leaving out deleted reports", async () => {
    const kept = await draft({ propertyName: "Listed Place" });
    await app.call("PUT", `/api/assessments/${kept.id}`, { ...issuedVersion(kept), issuedAt: Date.UTC(2030, 0, 1) });
    const gone = await draft({ propertyName: "Deleted Place" });
    await app.call("PUT", `/api/assessments/${gone.id}`, issuedVersion(gone));
    await app.call("DELETE", `/api/assessments/${gone.id}`);
    const { issued } = (await app.call("GET", "/api/issued")).json;
    expect(issued[0]).toEqual({ reportId: kept.id, revision: 0, issuedAt: "2030-01-01T00:00:00.000Z", propertyName: "Listed Place", clientName: kept.clientName, date: kept.date, pdf: null });
    expect(issued.map((i: any) => i.reportId)).not.toContain(gone.id);
  });
});

describe("the issued PDF", () => {
  it("is saved once with the frozen copy, and downloads with v1's file name", async () => {
    const report = await draft({ propertyName: "The Arbors", date: "2026-11-03" });
    await app.call("PUT", `/api/assessments/${report.id}`, issuedVersion(report));
    expect((await app.call("GET", `/api/issued/${report.id}/0/pdf`)).status).toBe(404);

    const saved = await app.call("POST", `/api/issued/${report.id}/0/pdf`, PDF, { "content-type": "application/pdf", "x-pdf-pages": "14" });
    expect(saved.status).toBe(201);
    expect(saved.json).toEqual({ ok: true, pages: 14 });
    expect((await app.call("GET", `/api/issued/${report.id}/0`)).json.pdf).toBe(true);
    const listed = (await app.call("GET", "/api/issued")).json.issued.find((i: any) => i.reportId === report.id);
    expect(listed.pdf).toMatchObject({ pages: 14, bytes: PDF.length });

    const download = await app.call("GET", `/api/issued/${report.id}/0/pdf`);
    expect(download.status).toBe(200);
    expect(download.headers.get("content-type")).toBe("application/pdf");
    expect(download.headers.get("content-disposition")).toContain('filename="The Arbors 11-03-2026 Rev 0.pdf"');
    expect(download.body.equals(PDF)).toBe(true);

    const second = await app.call("POST", `/api/issued/${report.id}/0/pdf`, Buffer.from("%PDF-1.3 another"), { "content-type": "application/pdf" });
    expect(second.status).toBe(409);
    expect((await app.call("GET", `/api/issued/${report.id}/0/pdf`)).body.equals(PDF)).toBe(true);
    expect(() => app.db.prepare("UPDATE issued_report SET pdf_file_id = NULL WHERE report_id = ?").run(report.id)).toThrow(/never changes/);
  });

  it("must be a PDF, for a revision that was issued", async () => {
    const report = await draft();
    await app.call("PUT", `/api/assessments/${report.id}`, issuedVersion(report));
    expect((await app.call("POST", `/api/issued/${report.id}/0/pdf`, Buffer.from("<html>"), { "content-type": "application/pdf" })).status).toBe(415);
    expect((await app.call("POST", `/api/issued/${report.id}/0/pdf`, PDF, { "content-type": "text/plain" })).status).toBe(415);
    expect((await app.call("POST", `/api/issued/${report.id}/7/pdf`, PDF, { "content-type": "application/pdf" })).status).toBe(404);
    expect((await app.call("GET", `/api/issued/${report.id}/x`)).status).toBe(400);
  });

  it("is named the way v1 names its Download PDF", () => {
    expect(pdfFileName({ propertyName: "Maple Court / East", date: "2026-02-09" }, 2)).toBe("Maple Court  East 02-09-2026 Rev 2.pdf");
    expect(pdfFileName({}, 0)).toBe("Assessment Rev 0.pdf");
  });
});

describe("sign-in", () => {
  it("every issued-report route, and the PDFs & backup page, need it", async () => {
    for (const [method, url] of [["GET", "/api/issued"], ["GET", "/api/issued/x/0"], ["GET", "/api/issued/x/0/pdf"], ["POST", "/api/issued/x/0/pdf"]]) {
      expect((await app.anonymous(method!, url!)).status, `${method} ${url}`).toBe(401);
    }
    expect((await app.anonymous("GET", "/backup", undefined, { accept: "text/html" })).status).toBe(303);
  });

  it("signed in, the PDFs & backup page loads its scripts from this site and v1's PDF library host only", async () => {
    const page = await app.call("GET", "/backup", undefined, { accept: "text/html" });
    expect(page.status).toBe(200);
    expect(page.text).toContain("PDFs &amp; backup");
    expect(page.headers.get("content-security-policy")).toContain("script-src 'self' https://cdnjs.cloudflare.com;");
    expect(page.headers.get("content-security-policy")).toContain("style-src 'self';");
  });

  it("v1's PDF code is served as built from the pinned commit (it holds no data)", async () => {
    const script = await app.anonymous("GET", "/app/v1-pdf.js");
    expect(script.status).toBe(200);
    expect(script.headers.get("content-type")).toMatch(/javascript/);
    expect(script.body.equals(readFileSync(`${V1_WEB}v1-pdf.js`))).toBe(true);
    expect(script.text).toContain("crbV1Pdf");
  });
});
