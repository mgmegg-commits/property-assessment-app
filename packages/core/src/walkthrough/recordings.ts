/**
 * A walk-through can have several voice memos: Cecil may stop for lunch and
 * start a new recording after. v1's page puts them on one timeline that starts
 * when the first recording started (v1 src/js/walkthrough/recordings.js at
 * caaa513, which combines the memos and places the photos):
 *
 *   walkthrough.recordings: [{ index: 1, fileName, startedAt, durationMs, offsetS }]  (in the order recorded)
 *   transcript segments:    [{ id: "s1", recording: 1, start, end, text }]            (seconds from the walk's start)
 *
 * Remark ids run on across recordings (s1 … s40, s41 …). Only what the server
 * needs is ported here: which recording a remark belongs to, and an older
 * walk-through's one recording (the schema 7 migration).
 */

/* eslint-disable @typescript-eslint/no-explicit-any -- a walk-through saved by an earlier version has no fixed shape */

/** One voice memo of a walk-through. */
export interface Recording {
  /** 1, 2, … in the order recorded. */
  index: number;
  fileName: string;
  /** When it started (epoch ms). */
  startedAt: number;
  durationMs: number;
  /** Seconds from the start of the first recording. */
  offsetS: number;
}

/** The recording a remark belongs to (remarks from before several recordings have none: recording 1). */
export const recordingOf = (segment: { recording?: number | null }): number => segment.recording || 1;

/** How many recordings the remarks come from. */
export const recordingCount = (segments: { recording?: number | null }[]): number => new Set(segments.map(recordingOf)).size;

/** Older walk-throughs had one recording described on the walk-through itself. */
export function recordingsOf(walk: any): Recording[] {
  if (walk?.recordings?.length) return walk.recordings;
  if (!walk?.startedAt) return [];
  return [{ index: 1, fileName: walk.fileName || "", startedAt: walk.startedAt, durationMs: walk.durationMs || 0, offsetS: 0 }];
}

/* eslint-enable @typescript-eslint/no-explicit-any */
