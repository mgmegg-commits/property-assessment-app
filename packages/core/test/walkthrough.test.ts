/**
 * Walk-throughs with several voice memos (a break for lunch), as the server's
 * drafting prompt shows them. Combining the memos and matching photos happen
 * in v1's page; v1's own tests for those run on the pinned v1 code in
 * tests/v1-server/tests/walkthrough.test.mjs (npm run test:v1-server).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "vitest";
import { buildDraftPrompt, clock, newAssessment, recordingCount, recordingOf, transcriptLines, type PromptSegment } from "@crb/core";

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
