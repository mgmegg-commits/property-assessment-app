/**
 * v1's page, served unchanged, working against v2's server: sign-in with a
 * username, photos from v1's own screens, and a report round-tripped through
 * v1's load and save.
 */
import { expect, test } from "@playwright/test";
import { PASSWORD, blockCdns, signIn, unique, v1Report, watchForErrors } from "./helpers.js";

test.beforeEach(async ({ context }) => {
  await blockCdns(context);
  await context.addInitScript({ content: 'localStorage.setItem("crb.testTools", "1");' });
});

test("sign in with the username and password; the username is remembered on this device", async ({ page }) => {
  const errors = watchForErrors(page);
  await page.goto("/");
  const username = page.locator("#crbUsername");
  await expect(username).toBeVisible();
  await expect(username).toHaveAttribute("autocapitalize", "none");
  await username.fill("Cecil");
  await page.fill("#loginPassword", "wrong");
  await page.click('#loginForm button[type="submit"]');
  await expect(page.getByText("That username or password isn't right.")).toBeVisible();
  // v1 redraws its sign-in screen to show the message; the username is still there.
  await expect(page.locator("#crbUsername")).toHaveValue("Cecil");
  await page.fill("#loginPassword", PASSWORD);
  // v1 reloads the page itself once signed in; wait for that reload to finish before reloading again.
  const reloaded = page.waitForEvent("load");
  await page.click('#loginForm button[type="submit"]');
  await reloaded;
  await expect(page.locator("#loginForm")).toHaveCount(0);
  expect((await (await page.request.get("/api/session")).json()).authenticated).toBe(true);

  await page.context().clearCookies();
  await page.reload();
  await expect(page.locator("#crbUsername")).toHaveValue("Cecil");
  expect(errors).toEqual([]);
});

test("photos added in v1's screens are stored, attached to findings, and served", async ({ page }, testInfo) => {
  test.skip(!testInfo.project.name.startsWith("desktop"), "one browser size is enough for v1's own screens");
  test.setTimeout(120_000);
  const errors = watchForErrors(page);
  await signIn(page.request);
  await page.goto("/");
  // v1's test tools build a report from its test photos, uploading each one.
  await page.click('[data-act="testNewAssessment"]');
  await page.waitForURL(/#a-[a-z0-9]+-review/, { timeout: 60_000 });
  const id = page.url().match(/#a-([a-z0-9]+)-/)![1]!;
  await expect(page.locator("#savestate")).toHaveText("Saved", { timeout: 30_000 });
  const report = await (await page.request.get(`/api/assessments/${id}`)).json();
  expect(report.photos.length).toBe(12);
  for (const photo of report.photos) {
    const file = await page.request.get(`/files/${photo.asset}`);
    expect(file.status()).toBe(200);
    expect(file.headers()["content-type"]).toBe("image/jpeg");
  }
  // Photos are attached to findings in the report itself (several photos can share a finding; see photos.test.ts).
  expect(report.photos.some((p: { findings: string[] }) => p.findings.length > 0)).toBe(true);
  expect(errors).toEqual([]);
});

test("a report round-trips through v1's load and save with nothing else changed", async ({ page }, testInfo) => {
  test.skip(!testInfo.project.name.startsWith("desktop"), "one browser size is enough for v1's own screens");
  await signIn(page.request);
  const original = v1Report(unique(testInfo, "Round Trip"));
  await page.request.put(`/api/assessments/${original.id}`, { data: original });

  await page.goto(`/#a-${original.id}-details`);
  const weather = page.locator('[data-bind="weather"]');
  await expect(weather).toHaveValue(original.weather);
  await weather.fill("Raining hard");
  await expect(page.locator("#savestate")).toHaveText("Saved", { timeout: 15_000 });
  await weather.fill(original.weather);
  await expect(page.locator("#savestate")).toHaveText("Saved", { timeout: 15_000 });
  await expect.poll(async () => (await (await page.request.get(`/api/assessments/${original.id}`)).json()).weather).toBe(original.weather);

  const saved = await (await page.request.get(`/api/assessments/${original.id}`)).json();
  // What v1's page changes on every save, by design: when, which tab, the day's version, and when text was edited.
  const bookkeeping = ["updatedAt", "_by", "versionDay", "textEditedAt"];
  const without = (doc: Record<string, unknown>) => Object.fromEntries(Object.entries(doc).filter(([k]) => !bookkeeping.includes(k)));
  // v1's page saves the report in its own schema (7): the one change is that its walk photo belongs to recording 1.
  const upgraded = { ...original, schema: 7, photos: original.photos.map((p: { walkId?: string }) => (p.walkId ? { ...p, recording: 1 } : p)) };
  expect(without(saved)).toEqual(without(upgraded));
  expect(saved.schema).toBe(7);
  expect(saved.sections[0].items[0].findings[0].action).toMatchObject({ assignee: "Facility maintenance", due: "2027-03-01" });
});
