/**
 * Walk-throughs with several voice memos (a break for lunch), and Cecil's
 * notes for the draft, as the server's drafting prompt shows them; and the
 * line a section nobody talked about prints. Combining the memos and matching photos happen
 * in v1's page; v1's own tests for those run on the pinned v1 code in
 * tests/v1-server/tests/walkthrough.test.mjs (npm run test:v1-server).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "vitest";
import { buildDraftPrompt, clock, isSectionNotDiscussed, newAssessment, newFinding, noIssuesSentence, readDraft, recordingCount, recordingOf, transcriptLines, walkPhotoLabels, type Assessment, type PromptSegment } from "@crb/core";

const FIXTURES = new URL("../../../tests/fixtures/", import.meta.url);
const read = (path: string) => JSON.parse(readFileSync(new URL(path, FIXTURES), "utf8"));

/** Two memos four hours apart, combined as v1's page does: ids run on, times from the first one's start. */
const TWO: PromptSegment[] = [
  { id: "s1", recording: 1, start: 5, end: 10, text: "Starting at the roof." },
  { id: "s2", recording: 1, start: 60, end: 70, text: "Ponding at the northeast drain." },
  { id: "s3", recording: 2, start: 4 * 3600 + 30, end: 4 * 3600 + 40, text: "Back from lunch. Parking lot now." },
  { id: "s4", recording: 2, start: 4 * 3600 + 120, end: 4 * 3600 + 130, text: "Alligatoring by the dumpster." },
];
/** One memo, saved before several were possible: no recording on its remarks. */
const ONE: PromptSegment[] = [
  { id: "s1", start: 0.2, end: 2.2, text: "Okay, we're starting at the main entrance." },
  { id: "s2", start: 2.5, end: 7, text: "Roof drain on the northeast corner is clogged." },
];

describe("the transcript in the prompt", () => {
  test("times under an hour read as before; past an hour, h:mm:ss", () => {
    assert.deepEqual([clock(0), clock(7.4), clock(187), clock(3599.4)], ["0:00", "0:07", "3:07", "59:59"]);
    assert.deepEqual([clock(3600), clock(4 * 3600 + 30), clock(3600 + 12 * 60 + 5)], ["1:00:00", "4:00:30", "1:12:05"]);
  });

  test("with several recordings, a line marks where each one starts, and ids run on", () => {
    const lines = transcriptLines(TWO).split("\n");
    assert.deepEqual(lines, [
      "--- Recording 1 starts ---",
      "[s1 0:05-0:10] Starting at the roof.",
      "[s2 1:00-1:10] Ponding at the northeast drain.",
      "--- Recording 2 starts ---",
      "[s3 4:00:30-4:00:40] Back from lunch. Parking lot now.",
      "[s4 4:02:00-4:02:10] Alligatoring by the dumpster.",
    ]);
    assert.equal(recordingCount(TWO), 2);
  });

  test("the prompt tells Claude there are several recordings with breaks", () => {
    const prompt = buildDraftPrompt(newAssessment({ templateKey: "healthcare", propertyName: "Two memos" }), TWO);
    assert.match(prompt, /Walk-through transcript \(segment id, start-end as minutes:seconds, or hours:minutes:seconds, from the start of the first recording; there are several recordings, with breaks between them\):\n--- Recording 1 starts ---\n\[s1 0:05-0:10\]/);
  });

  test("with one recording, everything reads exactly as it did", () => {
    assert.equal(transcriptLines(ONE), "[s1 0:00-0:02] Okay, we're starting at the main entrance.\n[s2 0:03-0:07] Roof drain on the northeast corner is clogged.");
    const prompt = buildDraftPrompt(newAssessment({ templateKey: "healthcare", propertyName: "One memo" }), ONE);
    assert.match(prompt, /Walk-through transcript \(segment id, start-end as minutes:seconds from the start of the recording\):\n\[s1 0:00-0:02\] Okay/);
    assert.doesNotMatch(prompt, /Recording 1|several recordings|hours/);
    // A long single recording says its times can run past an hour, and marks nothing.
    const long = [...ONE, { id: "s3", start: 3700, end: 3710, text: "Still going." }];
    assert.match(buildDraftPrompt(newAssessment({ templateKey: "healthcare" }), long), /minutes:seconds, or hours:minutes:seconds, from the start of the recording\):\n\[s1/);
    assert.match(transcriptLines(long), /\[s3 1:01:40-1:01:50\] Still going\.$/);
  });

  test("a stored two-recording transcript reads with its markers; remarks with no recording are recording 1", () => {
    const t = read("v1/documents/transcript-two-recordings.json");
    assert.match(transcriptLines(t.segments), /--- Recording 2 starts ---\n\[s3 2:00:20-2:00:24\] Back from lunch\. This is room 214\./);
    assert.deepEqual(read("v1/documents/transcript.json").segments.map(recordingOf), [1, 1, 1]);
  });
});

/** The schema 7 fixture: two recordings, notes, a walk photo in each recording and one taken at lunch. */
const twoMemoReport = (notes?: string): Assessment => {
  const a = read("v1/documents/assessment-schema-7.json") as Assessment;
  if (notes !== undefined) a.walkthrough!.notes = notes;
  return a;
};
const twoMemoSegments = (): PromptSegment[] => read("v1/documents/transcript-two-recordings.json").segments;

describe("notes for the draft", () => {
  test("go in the prompt as instructions, with the walk's photos labelled in the order taken", () => {
    const prompt = buildDraftPrompt(twoMemoReport(), twoMemoSegments());
    assert.match(prompt, /Cecil's notes for this walk-through\. Follow them:\n<notes>\nLeave photos of room numbers out of the report, those are only for reference\.\n<\/notes>/);
    assert.match(prompt, /You can't see the photos\. Only when his notes say to leave certain photos out of the report, and the transcript makes clear which photos those are/);
    assert.match(prompt, /otherwise leave excludePhotos empty\.\n\[P1 0:06, during s2\]\n\[P2 2:00:21, during s3\]\n\nWalk-through transcript/, "P1, P2 with when each was taken and its remark; the lunch photo isn't listed");
    assert.match(prompt, /"excludePhotos": \["P3"\]\}$/, "the answer format asks for them");
    // The notes come after the report's list and before the transcript.
    assert.ok(prompt.indexOf("This report's sections") < prompt.indexOf("<notes>") && prompt.indexOf("<notes>") < prompt.indexOf("Walk-through transcript ("));
  });

  test("the labels are the ones v1's page uses: walk photos with a time, in the order taken", () => {
    assert.deepEqual(walkPhotoLabels(twoMemoReport()).map(({ label, photo }) => [label, photo.id]), [["P1", "p6"], ["P2", "p7"]]);
    assert.deepEqual(walkPhotoLabels({ photos: [] }), [], "no walk-through, no labels");
  });

  test("a photo is described by its own recording's remarks: after lunch, before he spoke, it's before anything was said", () => {
    const a = twoMemoReport();
    const early = { ...a.photos.find((p) => p.id === "p7")!, id: "p9", offsetMs: 7205 * 1000 }; // recording 2 started at 2:00:00; first remark 2:00:20
    a.photos.push(early);
    const prompt = buildDraftPrompt(a, twoMemoSegments());
    assert.match(prompt, /\[P2 2:00:05, before anything was said\]/, "not after s2, the last remark before lunch");
    assert.match(prompt, /\[P3 2:00:21, during s3\]/);
  });

  test("no notes, no notes block and no photo list", () => {
    for (const notes of ["", "   "]) {
      const prompt = buildDraftPrompt(twoMemoReport(notes), twoMemoSegments());
      assert.doesNotMatch(prompt, /<notes>|notes for this walk-through|\[P1 /);
    }
    assert.doesNotMatch(buildDraftPrompt(newAssessment({ templateKey: "healthcare" }), ONE), /<notes>|\[P1 /, "nor without a walk-through");
  });

  test("Claude's excludePhotos: only labels like P2, once each", () => {
    const draft = readDraft({ issues: [], subsections: [], sections: [], excludePhotos: ["P2", "P9", "nonsense", "P2", 3, "p1"] }, twoMemoSegments());
    assert.deepEqual(draft.excludePhotos, ["P2", "P9"]);
    assert.deepEqual(readDraft({ issues: [] }, []).excludePhotos, [], "an answer without it leaves nothing out");
  });
});

describe("every main section is in the report", () => {
  test("a section nobody talked about says so, in Cecil's words", () => {
    const a = newAssessment({ templateKey: "healthcare" });
    const sentence = (key: string) => noIssuesSentence(a.sections.find((s) => s.key === key)!);
    assert.deepEqual(["env", "str", "int", "mep", "site"].map(sentence), [
      "No building envelope issues were observed or reported.",
      "No structural issues were observed or reported.",
      "No interior issues were observed or reported.",
      "No MEP issues were observed or reported.",
      "No site issues were observed or reported.",
    ]);
    assert.equal(noIssuesSentence({ key: "x1", title: "Amenities" }), "No amenities issues were observed or reported.");
    assert.equal(noIssuesSentence({ key: "x2", title: "Pool & Spa" }), "No pool & spa issues were observed or reported.");
    assert.equal(noIssuesSentence({ key: "x3", title: "HVAC Controls" }), "No HVAC controls issues were observed or reported.", "all-caps words stay");
  });

  test("it applies only while nothing in the section is rated, noted, found or summarised", () => {
    const fresh = () => newAssessment({ templateKey: "healthcare" }).sections.find((s) => s.key === "str")!;
    assert.equal(isSectionNotDiscussed(fresh()), true);
    const rated = fresh(); rated.items[0]!.rating = "G";
    const noted = fresh(); noted.items[1]!.notes = "Slab looks sound.";
    const found = fresh(); found.items[0]!.findings.push(newFinding());
    const summarised = fresh(); summarised.summary = "The structure is sound.";
    const blank = fresh(); blank.summary = "   "; blank.items[0]!.notes = " ";
    assert.deepEqual([rated, noted, found, summarised, blank].map(isSectionNotDiscussed), [false, false, false, false, true]);
    const compliance = newAssessment({ templateKey: "healthcare" }).sections.find((s) => s.compliance)!;
    assert.equal(isSectionNotDiscussed(compliance), false, "the Regulatory Compliance checklist isn't affected");
  });

  test("in the fixture report, Structure and MEP Systems weren't discussed", () => {
    const a = read("v1/documents/assessment-schema-6.json") as Assessment;
    assert.deepEqual(a.sections.filter(isSectionNotDiscussed).map((s) => s.key), ["str", "mep"]);
  });
});
