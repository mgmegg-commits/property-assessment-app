/**
 * Lining up uploaded photos with an uploaded recording.
 *
 * Each photo knows when it was taken (from its camera data). The recording's
 * start time comes from the file, but files don't all say the same thing:
 * an iPhone video records its start time; other files may only give a
 * creation time that is really when the recording ended, or a "last modified"
 * time. So every plausible start time is tried, and the one that puts the most
 * photos inside the recording wins. Cecil can still correct it by hand.
 */

const TOLERANCE_MS = 5000; // photos a few seconds outside the recording still count

/** Plausible start times, most trustworthy first. */
export function startCandidates(info) {
  const candidates = [];
  const add = (start, source) => { if (Number.isFinite(start) && start > 0) candidates.push({ start, source }); };
  const duration = info.durationMs || 0;
  add(info.creationDateMs, "the recording's start time");
  add(info.createdMs, "the recording's creation time");
  if (duration) add(info.createdMs - duration, "the recording's creation time, read as its end");
  if (duration) add(info.lastModified - duration, "when the file was last saved, read as the end");
  add(info.lastModified, "when the file was last saved");
  return candidates;
}

export function isDuringRecording(takenAt, start, durationMs) {
  if (!Number.isFinite(takenAt)) return false;
  const end = durationMs ? start + durationMs : Infinity;
  return takenAt >= start - TOLERANCE_MS && takenAt <= end + TOLERANCE_MS;
}

const countInside = (photoTimes, start, durationMs) => photoTimes.filter((t) => isDuringRecording(t, start, durationMs)).length;

/**
 * Picks the start time that fits the photos best: { start, source, inside }.
 * With no photos (or no candidates) it falls back to the most trustworthy one.
 */
export function chooseStart(info, photoTimes) {
  const candidates = startCandidates(info);
  if (!candidates.length) return null;
  let best = { ...candidates[0], inside: countInside(photoTimes, candidates[0].start, info.durationMs) };
  for (const candidate of candidates.slice(1)) {
    const inside = countInside(photoTimes, candidate.start, info.durationMs);
    if (inside > best.inside) best = { ...candidate, inside };
  }
  return best;
}

/**
 * The photo's time from the start of the recording in ms, or null when it was
 * taken outside the recording (it then becomes an overview photo).
 */
export function offsetInRecording(takenAt, start, durationMs) {
  if (!isDuringRecording(takenAt, start, durationMs)) return null;
  const offset = takenAt - start;
  return Math.max(0, durationMs ? Math.min(offset, durationMs) : offset);
}
