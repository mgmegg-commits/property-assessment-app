/**
 * Issuing: in v1's own screens, Issue locks the report and its PDF is made
 * with v1's PDF code and saved with the issued report. The PDFs & backup page
 * lists it, at iPhone, iPad and desktop sizes.
 */
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { blockCdns, issueReport, pdfText, signIn, unique, watchForErrors, widthOverflow } from "./helpers.js";

test.beforeEach(async ({ context }) => {
  await blockCdns(context);
  await context.addInitScript({ content: 'localStorage.setItem("crb.testTools", "1");' });
});

test("Issue in v1's screens locks the report and saves its PDF", async ({ page }, testInfo) => {
  test.skip(!testInfo.project.name.startsWith("desktop"), "one browser size is enough for v1's own screens");
  test.setTimeout(180_000);
  const errors = watchForErrors(page);
  const saveErrors: number[] = [];
  page.on("response", (r) => { if (r.request().method() === "PUT" && r.url().includes("/api/assessments/") && !r.ok()) saveErrors.push(r.status()); });
  await signIn(page.request);
  await page.goto("/");
  await page.click('[data-act="testNewAssessment"]');
  await page.waitForURL(/#a-[a-z0-9]+-review/, { timeout: 60_000 });
  const id = page.url().match(/#a-([a-z0-9]+)-/)![1]!;
  await expect(page.locator("#savestate")).toHaveText("Saved", { timeout: 30_000 });

  await page.click('[data-act="issueReport"]');
  await expect(page.getByText(/issued and locked/)).toBeVisible();
  const status = page.locator("#crbPdfStatus");
  await expect(status).toContainText("Its PDF is saved", { timeout: 120_000 });

  const issued = await (await page.request.get(`/api/issued/${id}/0`)).json();
  expect(issued.pdf).toBe(true);
  expect(issued.doc.status).toBe("issued");
  const pdf = await page.request.get(`/api/issued/${id}/0/pdf`);
  expect(pdf.headers()["content-type"]).toBe("application/pdf");
  expect((await pdf.body()).subarray(0, 5).toString()).toBe("%PDF-");

  // Looking around the issued report in v1's screens saves nothing that the lock refuses.
  for (const tab of ["details", "photos", "findings", "review", "report"]) {
    await page.goto(`/#a-${id}-${tab}`);
    await page.waitForTimeout(300);
  }
  expect(saveErrors).toEqual([]);
  // A change from anywhere else is refused.
  const current = await (await page.request.get(`/api/assessments/${id}`)).json();
  const refused = await page.request.put(`/api/assessments/${id}`, { data: { ...current, weather: "Changed after issuing" } });
  expect(refused.status()).toBe(409);

  // The home page's PDFs & backup button lists it.
  await page.goto("/");
  await page.click("#crbBackup");
  await expect(page).toHaveURL(/\/backup$/);
  await expect(page.locator(`a[href="/api/issued/${id}/0/pdf"]`)).toHaveText("Download PDF");
  expect(errors).toEqual([]);
});

test("PDFs & backup: make the PDF of a revision whose PDF wasn't saved, then download it", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  const errors = watchForErrors(page);
  await signIn(page.request);
  const name = unique(testInfo, "Birch Hollow");
  const id = await issueReport(page.request, name);
  await page.goto("/backup");
  const item = page.locator(".item", { hasText: name });
  await expect(item).toContainText("Not saved yet");
  await item.getByRole("button", { name: "Make the PDF" }).click();
  await expect(page.locator("#issuedStatus")).toHaveText("PDF saved.", { timeout: 90_000 });
  const download = page.locator(".item", { hasText: name }).getByRole("link", { name: "Download PDF" });
  await expect(download).toHaveAttribute("href", `/api/issued/${id}/0/pdf`);
  const [file] = await Promise.all([page.waitForEvent("download"), download.click()]);
  expect(file.suggestedFilename()).toMatch(/ Rev 0\.pdf$/);
  // Every main section is in the report: the two the fixture's walk never touched say so; the others print as they are.
  const text = pdfText(readFileSync((await file.path())!));
  // Under its heading (after its rating and sentence, when it has them), before its subsections.
  expect(text).toMatch(/\nStructure\n(?:.*\n){0,3}No structural issues were observed or reported\.\n2\.1\n/);
  expect(text).toMatch(/\nMEP Systems\n(?:.*\n){0,3}No MEP issues were observed or reported\.\n4\.1\n/);
  expect(text).toContain("The envelope is in fair condition.");
  expect(text).not.toMatch(/No (building envelope|interior|site) issues/);
  // Every screen works at iPhone width.
  const width = await widthOverflow(page);
  expect(width.overflow, width.culprits.join("\n")).toBeLessThanOrEqual(1);
  expect(errors).toEqual([]);
});
