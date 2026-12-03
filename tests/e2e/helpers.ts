/** Shared steps for the browser tests. The server is tests/e2e/serve.ts (one database for the whole run). */
import { readFileSync } from "node:fs";
import { inflateSync } from "node:zlib";
import type { APIRequestContext, BrowserContext, Page, TestInfo } from "@playwright/test";

export const USERNAME = "cecil";
export const PASSWORD = "e2e-password";

/* eslint-disable @typescript-eslint/no-explicit-any -- fixture reports are plain JSON */
const fixture = (name: string): any => JSON.parse(readFileSync(new URL(`../fixtures/${name}`, import.meta.url), "utf8"));

/** Libraries v1 loads from CDNs (v1 src/js/config.js), answered from the same versions in node_modules. */
const LOCAL_LIBRARIES: Record<string, string> = {
  "https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js": "../../node_modules/jspdf/dist/jspdf.umd.min.js",
  "https://cdnjs.cloudflare.com/ajax/libs/jspdf-autotable/3.8.2/jspdf.plugin.autotable.min.js": "../../node_modules/jspdf-autotable/dist/jspdf.plugin.autotable.min.js",
  // v1 reads each photo's camera time with exifr (v1 src/js/config.js), for the walk-through upload.
  "https://cdn.jsdelivr.net/npm/exifr@7.1.3/dist/full.umd.js": "../../node_modules/exifr/dist/full.umd.js",
};

/**
 * v1 loads libraries and fonts from CDNs; answer them locally so tests don't
 * need the internet: v1's PDF libraries from node_modules, anything else empty.
 */
export async function blockCdns(context: BrowserContext): Promise<void> {
  // Answer with an empty file of the right type: WebKit logs an error for a stylesheet that isn't CSS.
  const types: Record<string, string> = { stylesheet: "text/css", script: "text/javascript", font: "font/woff2" };
  await context.route(/^https:\/\/(cdnjs\.cloudflare\.com|cdn\.jsdelivr\.net|fonts\.googleapis\.com|fonts\.gstatic\.com)\//,
    (route) => route.fulfill({ status: 200, body: "", contentType: types[route.request().resourceType()] ?? "text/plain" }));
  // Registered last, so these answer first (Playwright tries the newest route first).
  for (const [url, file] of Object.entries(LOCAL_LIBRARIES)) {
    const body = readFileSync(new URL(file, import.meta.url));
    await context.route(url, (route) => route.fulfill({ status: 200, body, contentType: "text/javascript" }));
  }
}

/** A name no other test (or browser) in this run uses. */
export const unique = (testInfo: TestInfo, base: string): string => `${base} ${testInfo.project.name} ${testInfo.workerIndex}-${Date.now().toString(36)}`;

export async function signIn(request: APIRequestContext): Promise<void> {
  const response = await request.post("/api/login", { data: { username: USERNAME, password: PASSWORD } });
  if (!response.ok()) throw new Error(`Couldn't sign in: ${response.status()}`);
}

/** The schema 6 report v1 saved before Dec 3, 2026 (tests/fixtures), as a fresh report. */
export function v1Report(propertyName: string): any {
  const id = `a${Math.random().toString(36).slice(2, 12)}`;
  return { ...fixture("v1/documents/assessment-schema-6.json"), id, propertyName, status: "draft", revision: 0, history: [] };
}

/** Saves a report as issued (as v1's page does when Cecil taps Issue) and returns its id. Its photos are left out (the fixture's photo files aren't on the server). */
export async function issueReport(request: APIRequestContext, propertyName: string): Promise<string> {
  const report = { ...v1Report(propertyName), photos: [], coverPhoto: null };
  const issued = { ...report, status: "issued", issuedAt: Date.now(), history: [{ rev: 0, at: Date.now() }] };
  const response = await request.put(`/api/assessments/${report.id}`, { data: issued });
  if (!response.ok()) throw new Error(`Couldn't issue: ${response.status()} ${await response.text()}`);
  return report.id;
}

/** Console errors and page crashes, ignoring the fixture's missing photo files and the 401 before signing in. */
export function watchForErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error" && !/404|401|Failed to load resource/.test(m.text())) errors.push(m.text());
  });
  page.on("pageerror", (e) => errors.push(e.message));
  return errors;
}

/**
 * How far the page is wider than the window (0 when it fits), and the
 * elements that stick out, so a failure says what to fix.
 */
export async function widthOverflow(page: Page): Promise<{ overflow: number; culprits: string[] }> {
  return page.evaluate(() => {
    const culprits = [...document.querySelectorAll("body *")]
      .filter((e) => e.getBoundingClientRect().right > window.innerWidth + 0.5)
      .slice(0, 8)
      .map((e) => `<${e.tagName.toLowerCase()} class="${e.getAttribute("class") ?? ""}" data-act="${e.getAttribute("data-act") ?? ""}"> right=${Math.round(e.getBoundingClientRect().right)} text="${(e.textContent ?? "").trim().slice(0, 30)}"`);
    return { overflow: document.documentElement.scrollWidth - window.innerWidth, culprits };
  });
}

/**
 * The text a PDF shows, roughly in order: v1's PDF code (jsPDF, standard
 * fonts) writes each line as a (string) Tj in a compressed content stream.
 * Enough to check a sentence is printed, without a PDF reader.
 */
export function pdfText(pdf: Buffer): string {
  const lines: string[] = [];
  const raw = pdf.toString("latin1");
  for (const match of raw.matchAll(/stream\r?\n/g)) {
    const start = match.index + match[0].length;
    const end = raw.indexOf("endstream", start);
    let content: string;
    try { content = inflateSync(pdf.subarray(start, end)).toString("latin1"); } catch { continue; }
    for (const text of content.matchAll(/\(((?:\\.|[^\\)])*)\)\s*Tj/g)) lines.push(text[1]!.replace(/\\([()\\])/g, "$1"));
  }
  return lines.join("\n");
}
