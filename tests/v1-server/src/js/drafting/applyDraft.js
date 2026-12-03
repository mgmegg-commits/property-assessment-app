/**
 * Writes a draft into the assessment, using the report's own list:
 *   - each issue becomes a finding (with its action) under its subsection,
 *     carrying the transcript remarks it came from;
 *   - each discussed subsection gets a drafted rating and note, and each
 *     discussed section a drafted summary, but only where Cecil hasn't set one;
 *   - when nothing in the list fits, a subsection marked "suggested" is added.
 *
 * Drafted values stay marked until Cecil accepts or changes them
 * (model/sections.js). Re-drafting replaces only what's still drafted:
 * drafted findings, drafted values, and suggested subsections left empty.
 * Findings, ratings and notes Cecil wrote, and photos that aren't from this
 * walk-through, are left alone.
 */
import { newFinding, itemRef, findItem } from "../model/assessment.js";
import { newItem, draftedPriority } from "../model/templates.js";
import { newItemKey, markDrafted, isDrafted, hasContent, itemContent } from "../model/sections.js";
import { walkPhotoLabels } from "./prompt.js";

const normalize = (s) => String(s || "").toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, " ").trim();
const conditionSections = (a) => a.sections.filter((s) => !s.compliance);

/** The section an id or name points to; the first condition section otherwise. */
function sectionFor(a, sectionId, sectionName = "") {
  const sections = conditionSections(a);
  return sections.find((s) => s.key === sectionId)
    || sections.find((s) => normalize(s.title) === normalize(sectionName))
    || sections[0];
}

/** An existing subsection with this name in the section, or a new suggested one. */
function namedItem(section, name) {
  const label = name.replace(/^other\s*:\s*/i, "").trim() || "Other observations";
  let item = section.items.find((i) => normalize(i.label) === normalize(label));
  if (!item) {
    item = { ...newItem(newItemKey(), label), custom: true, suggested: true };
    section.items.push(item);
  }
  return item;
}

/** "Section / Item" from the first answer format. */
function categoryTarget(a, categoryPath) {
  const [sectionName = "", ...rest] = String(categoryPath).split("/").map((s) => s.trim());
  const itemName = rest.join(" / ");
  const named = conditionSections(a).find((s) => normalize(s.title) === normalize(sectionName));
  for (const section of named ? [named, ...conditionSections(a)] : conditionSections(a)) {
    const item = section.items.find((i) => normalize(i.label) === normalize(itemName));
    if (item) return { section, item };
  }
  const section = sectionFor(a, "", sectionName);
  return { section, item: namedItem(section, itemName) };
}

/**
 * Finds where an issue or rating goes: the listed subsection id, else a
 * subsection by the new name (added as suggested), else the old "Section / Item" path.
 */
export function resolveTarget(a, { sectionId = "", subsectionId = "", newSubsectionName = "", categoryPath = "" }) {
  const listed = subsectionId && findItem(a, subsectionId);
  let target;
  if (listed && !listed.section.compliance) target = { section: listed.section, item: listed.item };
  else if (newSubsectionName) {
    const section = sectionFor(a, sectionId);
    target = { section, item: namedItem(section, newSubsectionName) };
  } else if (categoryPath) target = categoryTarget(a, categoryPath);
  else {
    const section = sectionFor(a, sectionId);
    target = { section, item: namedItem(section, "Other observations") };
  }
  target.item.hidden = false;
  return target;
}

function removePreviousDraft(a, walkId) {
  const removed = new Set();
  for (const section of a.sections) {
    for (const item of section.items) {
      item.findings = item.findings.filter((f) => {
        if (f.drafted) removed.add(f.id);
        return !f.drafted;
      });
    }
  }
  for (const photo of a.photos) {
    photo.findings = photo.findings.filter((id) => !removed.has(id));
    photo.alsoIn = (photo.alsoIn || []).filter((place) => !removed.has(place.slice(8)));
    if (photo.walkId === walkId) Object.assign(photo, { item: null, findings: [], overview: false, alsoIn: [] });
    if (photo.walkId === walkId && photo.excludedByDraft) { photo.status = "report"; delete photo.excludedByDraft; }
  }
  for (const section of a.sections) {
    if (isDrafted(section, "summary")) { section.summary = ""; delete section.drafted; }
    for (const item of section.items) {
      if (isDrafted(item, "rating")) item.rating = "";
      if (isDrafted(item, "notes")) item.notes = "";
      delete item.drafted;
    }
    // Suggested subsections an earlier draft added, now empty, go too.
    section.items = section.items.filter((item) => !(item.suggested && !item.rating && !hasContent(itemContent(a, section, item))));
  }
}

/** Sets a drafted value, unless Cecil already set one. */
function fillDrafted(entry, field, value) {
  if (!value || String(entry[field] || "").trim()) return false;
  entry[field] = value;
  markDrafted(entry, field);
  return true;
}

/** draft = { issues, subsections, sections } (claudeDraft.js readDraft). */
export function applyDraft(a, { draft, segments, placement, walkId, assignee = "" }) {
  const { issues, subsections = [], sections = [], excludePhotos = [] } = draft;
  removePreviousDraft(a, walkId);
  const segmentById = new Map(segments.map((s) => [s.id, s]));

  const created = issues.map((issue) => {
    const { section, item } = resolveTarget(a, issue);
    const finding = newFinding({ assignee });
    Object.assign(finding, {
      description: issue.description,
      location: issue.location || "",
      drafted: true,
      sources: issue.sourceSegmentIds.map((id) => segmentById.get(id)).filter(Boolean)
        .map(({ id, start, end, text }) => ({ segmentId: id, start, end, text })),
    });
    Object.assign(finding.action, { title: issue.title, recommendation: issue.recommendation, priority: draftedPriority(a, issue.priority) });
    item.findings.push(finding);
    return { finding, ref: itemRef(section, item) };
  });

  let rated = 0;
  for (const entry of subsections) {
    const { item } = resolveTarget(a, entry);
    if (fillDrafted(item, "rating", entry.rating)) rated++;
    fillDrafted(item, "notes", entry.note);
    if (!["G", "F"].includes(item.rating)) item.noMaterialIssues = false;
  }
  for (const entry of sections) {
    const section = conditionSections(a).find((s) => s.key === entry.sectionId);
    if (section) fillDrafted(section, "summary", entry.summary);
  }

  // Photos his notes say to leave out (labels from the prompt): kept in the app, out of the report.
  const labelled = new Map(walkPhotoLabels(a).map(({ label, photo }) => [label, photo]));
  for (const label of excludePhotos) {
    const photo = labelled.get(label);
    if (photo && photo.status === "report") Object.assign(photo, { status: "excluded", excludedByDraft: true });
  }

  for (const photo of a.photos.filter((p) => p.walkId === walkId)) {
    const index = placement.get(photo.id);
    if (index != null && created[index]) Object.assign(photo, { item: created[index].ref, findings: [created[index].finding.id], overview: false });
    else Object.assign(photo, { item: null, findings: [], overview: true });
  }

  a.walkthrough = { ...a.walkthrough, draftedAt: Date.now(), issueCount: issues.length, ratedCount: rated, excludedCount: excludePhotos.filter((l) => labelled.has(l)).length };
  return a;
}
