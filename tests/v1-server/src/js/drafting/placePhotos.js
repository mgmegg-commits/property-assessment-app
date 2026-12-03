import { recordingOf } from "../walkthrough/recordings.js";

/**
 * Which issue does each walk-through photo belong to?
 *
 * A photo goes with the remark it was taken during, or else the remark that
 * ended most recently before it. If that remark became an issue, the photo is
 * attached to the issue; otherwise (no remark yet, or a remark that wasn't an
 * observation) it becomes an overview photo.
 *
 * With several recordings (a break for lunch), a photo is matched only to the
 * remarks of the recording it was taken during: the last remark before lunch
 * doesn't claim photos taken after it.
 *
 * An issue can come from several remarks (one problem he mentioned in several
 * places); photos taken during or after any of them all go to that issue.
 *
 * Returns Map(photoId -> issue index, or null for overview).
 */
export function placePhotos(photos, segments, issues) {
  const issueOfSegment = new Map();
  issues.forEach((issue, index) => issue.sourceSegmentIds.forEach((id) => {
    if (!issueOfSegment.has(id)) issueOfSegment.set(id, index);
  }));

  const placement = new Map();
  for (const photo of photos) {
    const t = photo.offsetMs / 1000;
    const own = segments.filter((s) => recordingOf(s) === (photo.recording || 1));
    const during = own.find((s) => s.start <= t && t <= s.end);
    const before = during || own.filter((s) => s.end <= t).reduce((latest, s) => (!latest || s.end > latest.end ? s : latest), null);
    placement.set(photo.id, before && issueOfSegment.has(before.id) ? issueOfSegment.get(before.id) : null);
  }
  return placement;
}
