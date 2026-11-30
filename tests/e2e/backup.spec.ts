/**
 * The PDFs & backup page at iPhone, iPad and desktop sizes: import v1's
 * backup file, then download a full backup.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { blockCdns, signIn, watchForErrors, widthOverflow } from "./helpers.js";

test.beforeEach(async ({ context }) => blockCdns(context));

test("import v1's backup file, open an imported report, and download a full backup", async ({ page }, testInfo) => {
  const errors = watchForErrors(page);
  await signIn(page.request);
  // v1's backup fixture, with ids no other browser in this run uses.
  const v1 = JSON.parse(readFileSync(new URL("../fixtures/v1/backup.json", import.meta.url), "utf8"));
  // Letters and digits only: v1's screens find a report by its id in the address (#a-<id>-<tab>).
  const tag = `${testInfo.project.name}${Date.now().toString(36)}`.toLowerCase().replace(/[^a-z0-9]/g, "");
  v1.assessments = v1.assessments.map((a: { id: string }) => ({ ...a, id: `${a.id}${tag}` }));
  const file = testInfo.outputPath("Report Builder backup 11-24-2026.json");
  writeFileSync(file, JSON.stringify(v1));

  await page.goto("/backup");
  await page.setInputFiles("#importFile", file);
  await page.click("#importButton");
  const status = page.locator("#importStatus");
  await expect(status).toContainText("Imported 3 reports.");
  await expect(status).toContainText("photos aren't in this file");
  // The imported issued report is listed, ready for its PDF.
  await expect(page.locator(".item", { hasText: "Juniper Flats" }).first()).toContainText("Rev 1");

  // Every screen works at iPhone width.
  const width = await widthOverflow(page);
  expect(width.overflow, width.culprits.join("\n")).toBeLessThanOrEqual(1);

  const [download] = await Promise.all([page.waitForEvent("download"), page.click("#downloadBackup")]);
  expect(download.suggestedFilename()).toMatch(/^Report Builder backup \d{4}-\d{2}-\d{2}\.tar$/);
  const saved = testInfo.outputPath("backup.tar");
  await download.saveAs(saved);
  const tar = readFileSync(saved);
  expect(tar.subarray(0, 11).toString()).toBe("backup.json");
  expect(tar.toString("latin1")).toContain(`a-fixture-schema-6${tag}`);

  // An imported report opens in v1's screens.
  await page.goto(`/#a-av1fixture01${tag}-details`);
  await expect(page.locator('[data-bind="weather"]')).toBeVisible();
  expect(errors).toEqual([]);
});
