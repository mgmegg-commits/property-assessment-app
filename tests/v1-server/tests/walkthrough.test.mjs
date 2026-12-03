/**
 * Walk-throughs with several voice memos, notes for the draft, and sections
 * nobody talked about:  node --test tests/walkthrough.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { combineRecordings, placeInWalk, recordingsOf } from "../src/js/walkthrough/recordings.js";
import { placePhotos } from "../src/js/drafting/placePhotos.js";
import { buildDraftPrompt, transcriptLines, walkPhotoLabels } from "../src/js/drafting/prompt.js";
import { readDraft } from "../src/js/drafting/claudeDraft.js";
import { applyDraft } from "../src/js/drafting/applyDraft.js";
import { newAssessment, migrateAssessment, SCHEMA_VERSION } from "../src/js/model/assessment.js";
import { noIssuesSentence, isSectionNotDiscussed } from "../src/js/model/sections.js";

const NINE = Date.parse("2026-11-03T09:00:00-06:00");
const MIN = 60000;
const morning = { fileName: "Morning.m4a", startedAt: NINE, durationMs: 30 * MIN, segments: [
  { id: "s1", start: 5, end: 10, text: "Starting at the roof." },
  { id: "s2", start: 60, end: 70, text: "Ponding at the northeast drain." },
] };
const afternoon = { fileName: "After lunch.m4a", startedAt: NINE + 4 * 60 * MIN, durationMs: 20 * MIN, segments: [
  { id: "s1", start: 30, end: 40, text: "Back from lunch. Parking lot now." },
  { id: "s2", start: 120, end: 130, text: "Alligatoring by the dumpster." },
] };

test("several memos make one walk, in the order recorded, with remark ids running on", () => {
  const { walkStart, recordings, segments } = combineRecordings([afternoon, morning]);
  assert.equal(walkStart, NINE);
  assert.deepEqual(recordings.map((r) => [r.index, r.fileName, r.offsetS]), [[1, "Morning.m4a", 0], [2, "After lunch.m4a", 4 * 3600]]);
  assert.deepEqual(segments.map((s) => [s.id, s.recording, s.start]), [["s1", 1, 5], ["s2", 1, 60], ["s3", 2, 4 * 3600 + 30], ["s4", 2, 4 * 3600 + 120]]);
});

test("a photo belongs to the recording it was taken during; lunch photos to none", () => {
  const { walkStart, recordings } = combineRecordings([morning, afternoon]);
  assert.deepEqual(placeInWalk(NINE + 2 * MIN, recordings, walkStart), { recording: 1, offsetMs: 2 * MIN });
  assert.equal(placeInWalk(NINE + 2 * 60 * MIN, recordings, walkStart), null, "taken at lunch: an overview photo");
  assert.deepEqual(placeInWalk(NINE + 4 * 60 * MIN + 3 * MIN, recordings, walkStart), { recording: 2, offsetMs: (4 * 60 + 3) * MIN });
});

test("a photo is matched only to its own recording's remarks", () => {
  const { segments } = combineRecordings([morning, afternoon]);
  const issues = [{ sourceSegmentIds: ["s2"] }, { sourceSegmentIds: ["s4"] }];
  const photos = [
    { id: "drain", recording: 1, offsetMs: 65 * 1000 },
    { id: "afterLunchFirst", recording: 2, offsetMs: (4 * 3600 + 10) * 1000 }, // before he said anything after lunch
    { id: "asphalt", recording: 2, offsetMs: (4 * 3600 + 125) * 1000 },
  ];
  const placement = placePhotos(photos, segments, issues);
  assert.deepEqual([placement.get("drain"), placement.get("afterLunchFirst"), placement.get("asphalt")], [0, null, 1],
    "the last remark before lunch doesn't claim a photo taken after it");
});

test("the transcript marks each recording, and times past an hour read h:mm:ss", () => {
  const { segments } = combineRecordings([morning, afternoon]);
  const lines = transcriptLines(segments).split("\n");
  assert.deepEqual(lines.filter((l) => l.startsWith("---")), ["--- Recording 1 starts ---", "--- Recording 2 starts ---"]);
  assert.ok(lines.includes("[s3 4:00:30-4:00:40] Back from lunch. Parking lot now."));
  assert.ok(!transcriptLines(morning.segments).includes("Recording"), "one recording reads as before");
});

function walkReport(notes) {
  const { walkStart, recordings, segments } = combineRecordings([morning, afternoon]);
  const a = newAssessment({ templateKey: "healthcare", propertyName: "Two memos" });
  a.walkthrough = { walkId: "w1", recordings, startedAt: walkStart, notes };
  const photo = (id, recording, offsetS) => ({ id, walkId: "w1", recording, offsetMs: offsetS * 1000, status: "report", item: null, findings: [], alsoIn: [], markup: [], overview: false });
  a.photos = [photo("room214", 2, 4 * 3600 + 35), photo("drain", 1, 65), photo("lunch", null, null)];
  a.photos[2].offsetMs = null;
  return { a, segments };
}

test("notes go to Claude, with the photos labelled by when they were taken", () => {
  const { a, segments } = walkReport("Leave photos of room numbers out of the report, those are only for reference.");
  assert.deepEqual(walkPhotoLabels(a).map(({ label, photo }) => [label, photo.id]), [["P1", "drain"], ["P2", "room214"]], "in the order taken; lunch photos aren't listed");
  const prompt = buildDraftPrompt(a, segments);
  assert.match(prompt, /<notes>\nLeave photos of room numbers out of the report, those are only for reference\.\n<\/notes>/);
  assert.match(prompt, /\[P2 4:00:35, during s3\]/);
  assert.match(prompt, /"excludePhotos": \["P3"\]/, "the answer format asks for them");
  assert.doesNotMatch(buildDraftPrompt(walkReport("").a, segments), /<notes>|\[P1/, "no notes, no notes block");
});

test("photos the notes leave out are Excluded (kept in the app); re-drafting puts them back first", () => {
  const { a, segments } = walkReport("Leave room number photos out.");
  const draft = readDraft({ issues: [], subsections: [], sections: [], excludePhotos: ["P2", "P9", "nonsense", "P2"] }, segments);
  assert.deepEqual(draft.excludePhotos, ["P2", "P9"]);
  applyDraft(a, { draft, segments, placement: new Map(), walkId: "w1" });
  const room = a.photos.find((p) => p.id === "room214");
  assert.deepEqual([room.status, room.excludedByDraft], ["excluded", true]);
  assert.equal(a.walkthrough.excludedCount, 1, "P9 isn't a photo");
  applyDraft(a, { draft: readDraft({ issues: [] }, segments), segments, placement: new Map(), walkId: "w1" });
  assert.deepEqual([room.status, room.excludedByDraft], ["report", undefined]);
});

test("a section nobody talked about says so", () => {
  const a = newAssessment({ templateKey: "healthcare" });
  const structure = a.sections.find((s) => s.key === "str");
  assert.equal(noIssuesSentence(structure), "No structural issues were observed or reported.");
  assert.equal(noIssuesSentence(a.sections.find((s) => s.key === "mep")), "No MEP issues were observed or reported.");
  assert.equal(noIssuesSentence({ key: "x", title: "Amenities" }), "No amenities issues were observed or reported.");
  assert.equal(isSectionNotDiscussed(structure), true);
  structure.items[0].rating = "G";
  assert.equal(isSectionNotDiscussed(structure), false, "once anything is rated, it's his to write");
  assert.equal(isSectionNotDiscussed(a.sections.find((s) => s.compliance)), false, "not the compliance checklist");
});

test("schema 7: an older walk-through becomes one recording, with empty notes", () => {
  const a = migrateAssessment({ schema: 6, sections: [], photos: [{ id: "p", walkId: "w", offsetMs: 5000 }, { id: "q", walkId: "w", offsetMs: null }],
    walkthrough: { walkId: "w", fileName: "Walk.m4a", startedAt: NINE, durationMs: 30 * MIN } });
  assert.equal(SCHEMA_VERSION, 7);
  assert.deepEqual(a.walkthrough.recordings, [{ index: 1, fileName: "Walk.m4a", startedAt: NINE, durationMs: 30 * MIN, offsetS: 0 }]);
  assert.equal(a.walkthrough.notes, "");
  assert.deepEqual(a.photos.map((p) => p.recording), [1, undefined]);
  assert.deepEqual(recordingsOf({}), []);
});
