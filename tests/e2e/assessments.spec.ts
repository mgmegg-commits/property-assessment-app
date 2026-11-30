/**
 * Assessments in v1's own screens, against v2's server, at iPhone, iPad and
 * desktop sizes: make one, edit its Details, find it in the list.
 */
import { expect, test } from "@playwright/test";
import { blockCdns, signIn, unique, watchForErrors } from "./helpers.js";

test.beforeEach(async ({ context }) => blockCdns(context));

test("make an assessment, edit its details, and find it in the list", async ({ page }, testInfo) => {
  const errors = watchForErrors(page);
  await signIn(page.request);
  await page.goto("/");
  const name = unique(testInfo, "Maple Court");
  await page.click('[data-act="newAssessment"]');
  await page.fill("#newProperty", name);
  await page.fill("#newClient", "Test Client LLC");
  await page.click('#newAssessmentForm button[type="submit"]');
  await page.waitForURL(/#a-[a-z0-9]+-/);
  const id = page.url().match(/#a-([a-z0-9]+)-/)![1]!;

  await page.goto(`/#a-${id}-details`);
  const weather = page.locator('[data-bind="weather"]');
  await weather.fill("Clear, 61°F");
  await expect(page.locator("#savestate")).toHaveText("Saved", { timeout: 15_000 });
  const saved = await (await page.request.get(`/api/assessments/${id}`)).json();
  expect(saved).toMatchObject({ propertyName: name, clientName: "Test Client LLC", weather: "Clear, 61°F", schema: 6, status: "draft" });

  await page.goto("/");
  const card = page.locator(`[data-act="openAssessment"][data-id="${id}"]`);
  await expect(card).toContainText(name);
  // Every screen works at iPhone width: nothing wider than the window.
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  await card.click();
  await expect(page).toHaveURL(new RegExp(`#a-${id}-`));
  expect(errors).toEqual([]);
});
