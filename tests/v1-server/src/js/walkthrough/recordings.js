/**
 * A walk-through can have several voice memos: Cecil may stop for lunch and
 * start a new recording after. They're put on one timeline that starts when
 * the first recording started:
 *
 *   recordings: [{ index: 1, fileName, startedAt, durationMs, offsetS }]  (in the order recorded)
 *   segments:   [{ id: "s1", recording: 1, start, end, text }]            (seconds from the walk's start)
 *
 * Remark ids run on across recordings (s1, s2, … s40, s41, …), so Claude cites
 * them as one transcript. A photo belongs to the recording it was taken
 * during, and is matched only to that recording's remarks; photos taken
 * between recordings (lunch) or outside them become overview photos.
 */
import { isDuringRecording } from "./alignment.js";

/**
 * memos: [{ fileName, startedAt, durationMs, segments }] in any order.
 * Returns { walkStart, recordings, segments }.
 */
export function combineRecordings(memos) {
  const ordered = memos.slice().sort((x, y) => x.startedAt - y.startedAt);
  const walkStart = ordered.length ? ordered[0].startedAt : null;
  const recordings = [];
  const segments = [];
  ordered.forEach((memo, i) => {
    const offsetS = (memo.startedAt - walkStart) / 1000;
    recordings.push({ index: i + 1, fileName: memo.fileName, startedAt: memo.startedAt, durationMs: memo.durationMs, offsetS });
    for (const s of memo.segments) {
      segments.push({ id: `s${segments.length + 1}`, recording: i + 1, start: round(s.start + offsetS), end: round(s.end + offsetS), text: s.text });
    }
  });
  return { walkStart, recordings, segments };
}

const round = (seconds) => Math.round(seconds * 100) / 100;

/** Which recording a photo was taken during: { recording, offsetMs } from the walk's start, or null (overview). */
export function placeInWalk(takenAt, recordings, walkStart) {
  for (const r of recordings) {
    if (isDuringRecording(takenAt, r.startedAt, r.durationMs)) {
      const end = r.startedAt + (r.durationMs || 0);
      const clamped = r.durationMs ? Math.min(Math.max(takenAt, r.startedAt), end) : Math.max(takenAt, r.startedAt);
      return { recording: r.index, offsetMs: clamped - walkStart };
    }
  }
  return null;
}

/** The recording a remark belongs to (remarks from before this change have none: recording 1). */
export const recordingOf = (segment) => segment.recording || 1;

/** Older walk-throughs had one recording described on the walk-through itself. */
export function recordingsOf(walk) {
  if (walk?.recordings?.length) return walk.recordings;
  if (!walk?.startedAt) return [];
  return [{ index: 1, fileName: walk.fileName || "", startedAt: walk.startedAt, durationMs: walk.durationMs || 0, offsetS: 0 }];
}
