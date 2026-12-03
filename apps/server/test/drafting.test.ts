/**
 * Drafting a walk-through on the server, with a stand-in Claude client: the
 * prompt is built from the saved report and transcript (several recordings,
 * notes for the draft, the walk's photos), and the checked answer goes back
 * to v1's page, which applies it.
 */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ClaudeClient } from "../src/claude.js";
import { FIXTURES, startTestApp, type TestApp } from "./helpers.js";

/* eslint-disable @typescript-eslint/no-explicit-any -- reports and requests are plain JSON */
const fixture = (name: string): any => JSON.parse(readFileSync(`${FIXTURES}${name}`, "utf8"));

/** Claude's answer for the next draft, and every request it was sent. */
const claudeSays: { answer: any } = { answer: { issues: [], subsections: [], sections: [], excludePhotos: [] } };
const requests: any[] = [];
const claude: ClaudeClient = {
  beta: { messages: { stream(params: unknown) {
    requests.push(params);
    return { finalMessage: async () => ({ stop_reason: "end_turn", parsed_output: structuredClone(claudeSays.answer) }) };
  } } },
};

let app: TestApp;
beforeAll(async () => {
  app = await startTestApp({ claude, config: { claudeConfigured: true } });
  await app.signIn();
});
afterAll(() => app.close());

/** Saves the report and transcript as v1's page does, drafts, and returns the finished job and the prompt. */
async function draft(report: any, transcript: any): Promise<{ job: any; prompt: string; request: any }> {
  expect((await app.call("PUT", `/api/assessments/${report.id}`, report)).status).toBe(200);
  expect((await app.call("PUT", `/api/docs/transcripts/${report.id}`, { ...transcript, assessmentId: report.id })).status).toBe(200);
  let job = (await app.call("POST", `/api/assessments/${report.id}/draft`, {})).json;
  for (let i = 0; i < 100 && job.status === "running"; i++) {
    await new Promise((r) => setTimeout(r, 10));
    job = (await app.call("GET", `/api/jobs/${job.id}`)).json;
  }
  const request = requests.at(-1);
  return { job, request, prompt: request.messages[0].content };
}

describe("a walk-through with two voice memos", () => {
  it("the prompt marks where each recording starts, with times past an hour as h:mm:ss", async () => {
    const report = { ...fixture("v1/documents/assessment-schema-7.json"), id: "two-memos" };
    const { job, prompt } = await draft(report, fixture("v1/documents/transcript-two-recordings.json"));
    expect(job.status).toBe("done");
    expect(prompt).toContain("from the start of the first recording; there are several recordings, with breaks between them):\n--- Recording 1 starts ---\n[s1 0:01-0:04] Roof has storm damage on the west side.");
    expect(prompt).toContain("[s2 0:05-0:09] The pool deck is cracked all along the edge.\n--- Recording 2 starts ---\n[s3 2:00:20-2:00:24] Back from lunch. This is room 214.");
  });

  it("a walk-through with one memo reads as it always did", async () => {
    const report = { ...fixture("v1/documents/assessment-schema-6.json"), id: "one-memo" };
    const { prompt } = await draft(report, fixture("v1/documents/transcript.json"));
    expect(prompt).toContain("Walk-through transcript (segment id, start-end as minutes:seconds from the start of the recording):\n[s1 0:01-0:04] Roof has storm damage on the west side.");
    expect(prompt).not.toMatch(/Recording 1|several recordings/);
  });
});

describe("notes for the draft", () => {
  it("go to Claude with the photos labelled; the answer's schema has excludePhotos; only listed photos come back", async () => {
    const report = { ...fixture("v1/documents/assessment-schema-7.json"), id: "with-notes" };
    claudeSays.answer = { issues: [], subsections: [], sections: [], excludePhotos: ["P2", "P7", "lunch"] };
    const { job, prompt, request } = await draft(report, fixture("v1/documents/transcript-two-recordings.json"));
    expect(prompt).toContain("Cecil's notes for this walk-through. Follow them:\n<notes>\nLeave photos of room numbers out of the report, those are only for reference.\n</notes>");
    expect(prompt).toContain("[P1 0:06, during s2]\n[P2 2:00:21, during s3]");
    expect(Object.keys(request.output_config.format.schema.properties).sort()).toEqual(["excludePhotos", "issues", "sections", "subsections"]);
    expect(job.status).toBe("done");
    expect(job.draft.excludePhotos).toEqual(["P2"]);
  });

  it("a re-draft uses the notes as they are now; without notes, nothing is left out", async () => {
    const report = { ...fixture("v1/documents/assessment-schema-7.json"), id: "notes-changed" };
    claudeSays.answer = { issues: [], subsections: [], sections: [], excludePhotos: ["P1"] };
    await draft(report, fixture("v1/documents/transcript-two-recordings.json"));
    // Cecil changes the notes on the Findings tab; v1's page saves, then asks again.
    const changed = { ...report, walkthrough: { ...report.walkthrough, notes: "Call the parking lot \"surface parking\"." } };
    const again = await draft(changed, fixture("v1/documents/transcript-two-recordings.json"));
    expect(again.prompt).toContain("<notes>\nCall the parking lot \"surface parking\".\n</notes>");
    expect(again.prompt).not.toContain("room numbers");
    const cleared = await draft({ ...report, walkthrough: { ...report.walkthrough, notes: "" } }, fixture("v1/documents/transcript-two-recordings.json"));
    expect(cleared.prompt).not.toMatch(/<notes>|\[P1 /);
    expect(cleared.job.draft.excludePhotos).toEqual([]);
  });
});
