/**
 * Asks Claude for the draft, from the page itself: the artifact's `sample`
 * capability runs the request on the viewer's own Claude account, so there
 * is no server and no API key. The first request asks the viewer's permission.
 */
import { buildDraftPrompt } from "./prompt.js";

export class DraftFailed extends Error {}

const PRIORITIES = new Set(["High", "Medium", "Low"]);

/** Words for each way the request can fail (see the sample capability's error codes). */
function describeSampleError(e) {
  switch (e?.code) {
    case "not_granted": return "Drafting needs your permission to ask Claude. Allow it from the artifact's Permissions menu, then try again.";
    case "rate_limited": return "Claude is busy right now. Try again in a minute.";
    case "prompt_too_large": return "This walk-through is too long to draft in one go.";
    case "refused": return "Claude declined to draft this transcript. Write the findings by hand, or try again.";
    case "invalid_json":
    case "empty_completion": return "Claude's answer couldn't be read as a list of findings. Try again.";
    case "session_expired": return "Your claude.ai session expired. Reload the page and try again.";
    case "sampling_disabled": return "Asking Claude from artifacts is turned off for your account.";
    default: return "The draft didn't finish. Try again.";
  }
}

const asText = (value) => (typeof value === "string" ? value.trim() : "");
const RATING_CODES = new Set(["G", "F", "P", "NA"]);

/** Only segment ids the transcript has, once each. */
const segmentIds = (value, known) => [...new Set((Array.isArray(value) ? value : []).filter((id) => known.has(id)))];

/** Where an entry goes: a listed subsection id, or a new subsection's name under a section. */
const placement = (entry) => ({
  sectionId: asText(entry?.sectionId),
  subsectionId: asText(entry?.subsectionId),
  newSubsectionName: asText(entry?.newSubsectionName),
});

/** Keeps well-formed issues, and only segment ids the transcript has. */
export function readIssues(answer, segments) {
  const known = new Set(segments.map((s) => s.id));
  const issues = Array.isArray(answer?.issues) ? answer.issues : [];
  return issues
    .map((issue) => ({
      ...placement(issue),
      categoryPath: asText(issue?.categoryPath), // the first answer format; still understood
      title: asText(issue?.title),
      description: asText(issue?.description),
      location: asText(issue?.location),
      recommendation: asText(issue?.recommendation),
      priority: PRIORITIES.has(issue?.priority) ? issue.priority : "Medium",
      sourceSegmentIds: segmentIds(issue?.sourceSegmentIds, known),
    }))
    .filter((issue) => issue.title || issue.description);
}

/**
 * The whole draft, checked: { issues, subsections (rating and note for each one
 * discussed), sections (summaries) }. Unknown ratings are dropped.
 */
export function readDraft(answer, segments) {
  const known = new Set(segments.map((s) => s.id));
  const subsections = (Array.isArray(answer?.subsections) ? answer.subsections : [])
    .map((entry) => ({
      ...placement(entry),
      rating: RATING_CODES.has(entry?.rating) ? entry.rating : "",
      note: asText(entry?.note),
      sourceSegmentIds: segmentIds(entry?.sourceSegmentIds, known),
    }))
    .filter((entry) => (entry.subsectionId || entry.newSubsectionName) && (entry.rating || entry.note));
  const sections = (Array.isArray(answer?.sections) ? answer.sections : [])
    .map((entry) => ({ sectionId: asText(entry?.sectionId), summary: asText(entry?.summary) }))
    .filter((entry) => entry.sectionId && entry.summary);
  const excludePhotos = [...new Set((Array.isArray(answer?.excludePhotos) ? answer.excludePhotos : []).filter((x) => typeof x === "string" && /^P\d+$/.test(x)))];
  return { issues: readIssues(answer, segments), subsections, sections, excludePhotos };
}

/**
 * Returns the checked draft (readDraft). `fresh` makes Claude answer anew rather
 * than replay an identical request from the last few minutes (for Re-draft).
 */
export async function draftReport({ assessment, segments, examples, phrases = [], fresh = false }) {
  const sample = typeof window.claude?.use === "function" ? await window.claude.use("sample") : null;
  if (!sample) throw new DraftFailed("Drafting asks Claude, which works when the app is opened on claude.ai.");
  let answer;
  try {
    answer = await sample.json(buildDraftPrompt(assessment, segments, examples, phrases), { modelTier: "complex", ...(fresh ? { cache: false } : {}) });
  } catch (e) {
    throw new DraftFailed(describeSampleError(e));
  }
  return readDraft(answer, segments);
}
