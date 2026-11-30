/**
 * v1's page, served unchanged, working against v2's server: sign-in with a
 * username, and a report round-tripped through v1's load and save.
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
  await page.click('#loginForm button[type="submit"]');
  await expect(page.locator("#loginForm")).toHaveCount(0);
  expect((await (await page.request.get("/api/session")).json()).authenticated).toBe(true);

  await page.context().clearCookies();
  await page.reload();
  await expect(page.locator("#crbUsername")).toHaveValue("Cecil");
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
  expect(without(saved)).toEqual(without(original));
  expect(saved.schema).toBe(6);
  expect(saved.sections[0].items[0].findings[0].action).toMatchObject({ assignee: "Facility maintenance", due: "2027-03-01" });
});
