/**
 * Upload a walk-through in v1's screens, on v2's server, with a stand-in for
 * Claude (tests/e2e/serve.ts): two voice memos with a lunch break, photos
 * (one taken at lunch, one right after the second recording started, before
 * he said anything), notes for the draft, and a draft that leaves the
 * room-number photo out of the report. At iPhone, iPad and desktop sizes.
 *
 * The walk (Chicago time, like Cecil's phone):
 *   Recording 1 "Morning.m4a"      9:00:00–9:00:14   roof drain 9:00:04 (s2), sidewalk 9:00:09 (s3)
 *   lunch                                             lobby 9:20:00
 *   Recording 2 "After lunch.m4a"  9:44:40–9:45:10   first photo 9:44:43 (before s4), room 214 9:44:51 (s4), parking 9:45:00 (s5)
 */
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { voiceMemo, retimedPhoto } from "./fakeMedia.js";
import { blockCdns, signIn, unique, watchForErrors, widthOverflow } from "./helpers.js";

test.use({ timezoneId: "America/Chicago" });

test.beforeEach(async ({ context }) => {
  await blockCdns(context);
});

const NINE = Date.parse("2026-11-03T09:00:00-06:00");
const photo = (name: string) => readFileSync(new URL(`../fixtures/v1/walk-photos/${name}.jpg`, import.meta.url));
const jpeg = (name: string, buffer: Buffer) => ({ name: `${name}.jpg`, mimeType: "image/jpeg", buffer });
const m4a = (name: string, buffer: Buffer) => ({ name, mimeType: "audio/x-m4a", buffer });

const MORNING = voiceMemo({ startedMs: NINE, durationSec: 14, sentences: [
  ["Okay, we're starting at the main entrance.", 0.2, 2.2],
  ["Roof drain on the northeast corner is clogged, water is ponding around it.", 2.5, 7.0],
  ["This sidewalk panel by the front door is lifted about an inch, that's a trip hazard.", 7.2, 12.5],
] });
const AFTERNOON = voiceMemo({ startedMs: NINE + (44 * 60 + 40) * 1000, durationSec: 30, sentences: [
  ["Back from lunch, this is room 214.", 10.0, 13.0],
  ["The asphalt by the dumpster is alligatoring and needs to be cut out and repaved.", 16.0, 24.0],
] });
/** Chosen by mistake, then removed: it would have been recording 1. */
const MISTAKE = voiceMemo({ startedMs: NINE - 3600_000, durationSec: 10, sentences: [["Testing, testing.", 1, 3]] });

const PHOTOS = [
  jpeg("roof-drain", photo("roof-drain")),
  jpeg("sidewalk", photo("sidewalk")),
  jpeg("lobby", retimedPhoto(photo("lobby"), "2026:11:03 09:00:20", "2026:11:03 09:20:00")),
  jpeg("first-after-lunch", retimedPhoto(photo("lobby"), "2026:11:03 09:00:20", "2026:11:03 09:44:43")),
  jpeg("room-214", retimedPhoto(photo("sidewalk"), "2026:11:03 09:00:09", "2026:11:03 09:44:51")),
  jpeg("parking-after", photo("parking-after")),
];

const NOTES = "Leave photos of room numbers out of the report, those are only for reference.";
const issue = (sectionId: string, subsectionId: string, title: string, segment: string) => ({
  sectionId, subsectionId, newSubsectionName: "", title, description: `${title}.`, location: "", recommendation: `${title}.`, priority: "Medium", sourceSegmentIds: [segment],
});
/** Claude's stand-in answer: three issues, and the room-number photo (P4) left out, as the notes ask. P9 isn't a photo. */
const DRAFT = {
  issues: [
    issue("env", "env.roof", "Clear and repair roof drain", "s2"),
    issue("site", "site.walks", "Repair lifted sidewalk panel", "s3"),
    issue("site", "site.paving", "Repair alligatoring asphalt", "s5"),
  ],
  subsections: [], sections: [],
  excludePhotos: ["P4", "P9"],
};

/* eslint-disable @typescript-eslint/no-explicit-any -- reports are plain JSON */
async function saved(page: Page, id: string): Promise<any> {
  return (await page.request.get(`/api/assessments/${id}`)).json();
}

test("two voice memos with a lunch break, notes for the draft, and a photo left out", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  const errors = watchForErrors(page);
  const property = unique(testInfo, "Two Memo Commons");
  await signIn(page.request);
  await page.request.put(`/__e2e/claude/${encodeURIComponent(property)}`, { data: DRAFT });
  await page.goto("/");
  await page.click('[data-act="openWalkUpload"]');
  await page.fill("#uplNewProperty", property);

  // Memos in any order, and more added later; each can be removed. They're listed in the order recorded.
  await page.setInputFiles("#uplMemoIn", [m4a("After lunch.m4a", AFTERNOON)]);
  await expect(page.locator(".memo-row")).toContainText("After lunch.m4a");
  await expect(page.locator("label.file-btn", { hasText: "Add another voice memo" })).toBeVisible();
  await page.setInputFiles("#uplMemoIn", [m4a("Morning.m4a", MORNING), m4a("Mistake.m4a", MISTAKE)]);
  await expect(page.locator(".memo-row")).toHaveCount(3);
  await expect(page.locator(".memo-row").first()).toContainText("Recording 1: Mistake.m4a");
  await page.locator(".memo-row", { hasText: "Mistake.m4a" }).getByRole("button", { name: "Remove" }).click();
  await expect(page.locator(".memo-row")).toHaveCount(2);
  await expect(page.locator(".memo-row").nth(0)).toContainText("Recording 1: Morning.m4a");
  await expect(page.locator(".memo-row").nth(1)).toContainText("Recording 2: After lunch.m4a");

  // Each recording has its own start time, timeline and count; one line for all of them.
  await page.setInputFiles("#uplPhotosIn", PHOTOS);
  const timing = page.locator(".panel", { has: page.locator("#uplStart-1") });
  await expect(timing).toContainText("5 of 6 photos were taken during a recording. 1 photo taken outside (between recordings, or before or after them) will be an overview photo.");
  await expect(page.locator('[id^="uplStart-"]')).toHaveCount(2);
  await expect(page.locator("#uplStart-1")).toHaveValue(/^2026-11-03T09:00(:00)?$/); // browsers drop ":00"
  await expect(page.locator("#uplStart-2")).toHaveValue(/^2026-11-03T09:44:40$/);
  await expect(page.locator(".recording-timing").nth(0)).toContainText("2 photos during it.");
  await expect(page.locator(".recording-timing").nth(1)).toContainText("3 photos during it.");
  await expect(page.locator(".recording-timing").nth(0).locator(".timeline i")).toHaveCount(2);
  await expect(page.locator(".recording-timing").nth(1).locator(".timeline i")).toHaveCount(3);

  await page.fill("#uplNotes", NOTES);
  const width = await widthOverflow(page);
  expect(width.overflow, width.culprits.join("\n")).toBeLessThanOrEqual(1);

  // Add photos and draft: the server asks the stand-in Claude.
  await page.click('[data-act="startWalkUpload"]');
  await page.waitForURL(/#a-[a-z0-9]+-findings/, { timeout: 60_000 });
  const id = page.url().match(/#a-([a-z0-9]+)-/)![1]!;
  await expect(page.locator(".walk-panel")).toContainText("2 voice memos");
  await expect(page.locator(".walk-panel")).toContainText("1 photo left out of the report as your notes asked");
  await expect(page.locator("#savestate")).toHaveText("Saved", { timeout: 15_000 });

  // The report keeps the recordings and the notes; remarks and walk photos know their recording.
  const report = await saved(page, id);
  expect(report.schema).toBe(7);
  expect(report.walkthrough.recordings.map((r: any) => [r.index, r.fileName, r.startedAt, r.durationMs])).toEqual([
    [1, "Morning.m4a", NINE, 14_000], [2, "After lunch.m4a", NINE + (44 * 60 + 40) * 1000, 30_000],
  ]);
  expect(report.walkthrough.notes).toBe(NOTES);
  const transcript = await (await page.request.get(`/api/docs/transcripts/${id}`)).json();
  expect(transcript.segments.map((s: any) => [s.id, s.recording])).toEqual([["s1", 1], ["s2", 1], ["s3", 1], ["s4", 2], ["s5", 2]]);

  // Each photo's place.
  const findingId = (title: string) => report.sections.flatMap((s: any) => s.items.flatMap((i: any) => i.findings)).find((f: any) => f.action?.title === title)?.id;
  const placed = (name: string) => {
    const p = report.photos.find((x: any) => x.name === `${name}.jpg`);
    return { place: p.findings[0] ?? (p.overview ? "overview" : "?"), recording: p.recording ?? null, status: p.status, excludedByDraft: p.excludedByDraft ?? false };
  };
  expect(placed("roof-drain")).toEqual({ place: findingId("Clear and repair roof drain"), recording: 1, status: "report", excludedByDraft: false });
  expect(placed("sidewalk")).toEqual({ place: findingId("Repair lifted sidewalk panel"), recording: 1, status: "report", excludedByDraft: false });
  expect(placed("lobby"), "taken at lunch").toEqual({ place: "overview", recording: null, status: "report", excludedByDraft: false });
  expect(placed("first-after-lunch"), "after recording 2 started, before he spoke: not the morning's last remark").toEqual({ place: "overview", recording: 2, status: "report", excludedByDraft: false });
  expect(placed("room-214"), "left out as the notes asked, kept in the app").toEqual({ place: "overview", recording: 2, status: "excluded", excludedByDraft: true });
  expect(placed("parking-after")).toEqual({ place: findingId("Repair alligatoring asphalt"), recording: 2, status: "report", excludedByDraft: false });

  // What Claude was sent.
  const sent = await (await page.request.get(`/__e2e/claude/${encodeURIComponent(property)}`)).json();
  expect(sent).toHaveLength(1);
  const prompt: string = sent[0].prompt;
  expect(sent[0].schemaKeys).toEqual(["excludePhotos", "issues", "sections", "subsections"]);
  expect(prompt).toContain("there are several recordings, with breaks between them):\n--- Recording 1 starts ---\n[s1 0:00-0:02] Okay, we're starting at the main entrance.");
  expect(prompt).toContain("--- Recording 2 starts ---\n[s4 44:50-44:53] Back from lunch, this is room 214.");
  expect(prompt).toContain(`<notes>\n${NOTES}\n</notes>`);
  expect(prompt).toContain("[P1 0:04, during s2]\n[P2 0:09, during s3]\n[P3 44:43, before anything was said]\n[P4 44:51, during s4]\n[P5 45:00, during s5]");

  // The transcript view marks where each recording starts.
  await page.click('[data-act="showTranscript"]');
  await expect(page.locator(".transcript .rec-break")).toHaveText(["Recording 1", "Recording 2"]);
  await page.click('[data-act="closeModal"]');

  // A section the walk didn't touch says what it will print.
  const structure = report.sections.findIndex((s: any) => s.key === "str");
  await expect(page.locator(`[data-bind="sections.${structure}.summary"]`)).toHaveAttribute("placeholder", "Prints: No structural issues were observed or reported.");
  const envelope = report.sections.findIndex((s: any) => s.key === "env");
  await expect(page.locator(`[data-bind="sections.${envelope}.summary"]`)).toHaveAttribute("placeholder", "");

  // Change the notes and re-draft: the new notes are used, and the photo the last draft left out is back in the report first.
  const notes = page.locator('[data-bind="walkthrough.notes"]');
  await expect(notes).toHaveValue(NOTES);
  await notes.fill("Keep every photo in the report.");
  await expect(page.locator("#savestate")).toHaveText("Saved", { timeout: 15_000 });
  await page.request.put(`/__e2e/claude/${encodeURIComponent(property)}`, { data: { ...DRAFT, excludePhotos: [] } });
  await page.click('[data-act="askRedraft"]');
  await page.click('.modal [data-act="startDraft"]');
  await expect(page.locator(".modal")).toHaveCount(0, { timeout: 60_000 });
  await expect.poll(async () => (await saved(page, id)).photos.find((p: any) => p.name === "room-214.jpg").status, { timeout: 15_000 }).toBe("report");
  const again = await (await page.request.get(`/__e2e/claude/${encodeURIComponent(property)}`)).json();
  expect(again).toHaveLength(2);
  expect(again[1].prompt).toContain("<notes>\nKeep every photo in the report.\n</notes>");
  expect(again[1].prompt).not.toContain("room numbers");
  await expect(page.locator(".walk-panel")).not.toContainText("left out of the report");
  expect(errors).toEqual([]);
});
