/**
 * The assessment document: the report Cecil edits, as one JSON document.
 * The shape is v1's (schema 7, described in v1 src/js/model/assessment.js)
 * plus v2's schema 8: assignee and due date left the report (model/migrations.ts).
 *
 *   assessment.sections[]                     the report's own list, copied from the standard list when it
 *                                             was made; `key` never changes (model/sections.ts)
 *   assessment.sections[].items[]             subsections: `key`, `label`, `rating`, `notes`, `hidden`,
 *                                             `suggested` (added by a draft), `drafted` (values not yet accepted)
 *   assessment.sections[].items[].findings[]  each finding has an `action` (title, recommendation,
 *                                             priority) unless `observationOnly`; who fixes it and by
 *                                             when live on the action item, not in the report
 *   assessment.photos[]                       `item` (ref "sectionKey.itemKey"), `findings` (ids), `markup` (shapes),
 *                                             `alsoIn` (extra places: "item:<ref>" / "finding:<id>"),
 *                                             `overview` (a general property photo), `order` (position within its group)
 *   finding.sources                           transcript remarks a drafted finding came from
 */
import type { Recording } from "../walkthrough/recordings.js";

export type RatingCode = "G" | "F" | "P" | "NA";
export type Rating = RatingCode | "";
/** A section's rating: set, or "auto" (worked out from its subsections). */
export type SectionRating = Rating | "auto";
export type PriorityScheme = "hml" | "rr";
export type ActionOrder = "report" | "priority" | "due";
export type PhotoStatus = "report" | "appendix" | "excluded";
export type ReportStatus = "draft" | "issued";

export interface Action {
  title: string;
  recommendation: string;
  /** A code in the report's scheme: H / M / L or REQ / REC. Empty until chosen. */
  priority: string;
}

/**
 * Who fixes an action item and by when ("YYYY-MM-DD"). Set by the client and
 * facility on the live action item, never by the assessor.
 */
export interface FollowUp {
  assignee?: string;
  due?: string;
}

/** Follow-up for each finding, by finding id: the live action items' values. */
export type FollowUpLookup = ReadonlyMap<string, FollowUp>;

/** A transcript remark a drafted finding came from. */
export interface Source {
  segmentId: string;
  start: number;
  end: number;
  text: string;
}

export interface Finding {
  id: string;
  description: string;
  location: string;
  observationOnly: boolean;
  action: Action;
  /** Made by a draft and not yet changed by Cecil. */
  drafted?: boolean;
  sources?: Source[];
  /**
   * An assignee or due date saved by v1, which kept them on the finding
   * (schema 7 moved them here). Importing the report makes them the action
   * item's starting values. Reports made in v2 never have one.
   */
  v1FollowUp?: FollowUp;
}

export interface DraftedMarks {
  rating?: boolean;
  notes?: boolean;
  summary?: boolean;
}

export interface Item {
  key: string;
  label: string;
  hidden: boolean;
  rating: Rating;
  noMaterialIssues: boolean;
  notes: string;
  /** Regulatory Compliance: confirmed by the tenant. */
  confirmed: boolean;
  findings: Finding[];
  /** Added by Cecil (or kept from a draft), not from the template. */
  custom?: boolean;
  /** Added by a draft because nothing in the list fit; Cecil keeps, renames or merges it. */
  suggested?: boolean;
  drafted?: DraftedMarks;
}

export interface Section {
  key: string;
  title: string;
  /** Regulatory Compliance: confirmed by the tenant, never rated. */
  compliance: boolean;
  rating: SectionRating;
  summary: string;
  items: Item[];
  drafted?: DraftedMarks;
}

export type MarkupType = "arrow" | "circle" | "area" | "text";

/** A shape drawn on a photo, in fractions of its width and height (v1 photos/markup.js). */
export interface MarkupShape {
  type: MarkupType;
  color: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  /** A text label's words. */
  text?: string;
  /** A numbered area's close-up photo. */
  photoId?: string | null;
}

export interface Photo {
  id: string;
  /** The stored file shown in the report (the rotated one after a rotation). */
  asset?: string;
  /** The camera's original file, when kept. */
  original?: string | null;
  name?: string;
  /** name|size|lastModified, to skip a photo added twice. */
  sig?: string;
  takenAt?: number;
  lat?: number | null;
  lng?: number | null;
  w?: number;
  h?: number;
  caption: string;
  status: PhotoStatus;
  /** The subsection ref it's placed in, or null (Unsorted or overview). */
  item: string | null;
  findings: string[];
  alsoIn: string[];
  markup: MarkupShape[];
  overview?: boolean;
  order?: number;
  addedAt?: number;
  /** The walk-through it came from, the recording it was taken during, and when (ms from the start of the walk's first recording); offsetMs is null for a photo taken outside every recording. */
  walkId?: string;
  offsetMs?: number | null;
  recording?: number | null;
  /** Set to Excluded by a draft, because Cecil's notes for the draft said to leave it out. Cleared when he sets its state himself. */
  excludedByDraft?: boolean;
}

/** The walk-through a report was drafted from (schema 7: several recordings, and notes for the draft). */
export interface Walkthrough {
  walkId: string;
  source?: string;
  recordings: Recording[];
  /** All recordings' file names, when the first started, and their total length. */
  fileName?: string;
  startedAt?: number;
  durationMs?: number;
  photoCount?: number;
  /** Cecil's notes for the draft: instructions Claude follows. */
  notes: string;
  draftedAt?: number;
  issueCount?: number;
  ratedCount?: number;
  /** Photos the last draft left out of the report, as the notes asked. */
  excludedCount?: number;
  examplesUsed?: number;
}

export interface Person {
  name: string;
  title?: string;
  org?: string;
}

export interface Parcel {
  pid: string;
  address?: string;
  desc?: string;
}

export interface IssueHistoryEntry {
  rev: number;
  at?: number;
}

export interface Assessment {
  id: string;
  kind: "assessment";
  schema: number;
  templateKey: string;
  templateName: string;
  templateVersion: number;
  propertyName: string;
  clientName: string;
  priorityScheme: PriorityScheme;
  actionOrder: ActionOrder;
  /** The day the last automatic daily version was saved. */
  versionDay: string;
  useType: string;
  operator: string;
  facilityContact: string;
  address: string;
  lat: string;
  lng: string;
  date: string;
  time: string;
  preparedBy: string;
  weather: string;
  personnel: Person[];
  parcels: Parcel[];
  generalComments: string;
  sections: Section[];
  photos: Photo[];
  coverPhoto: string | null;
  status: ReportStatus;
  revision: number;
  history: IssueHistoryEntry[];
  issuedAt?: number;
  createdAt: number;
  updatedAt: number;
  copiedFrom?: { id: string; date: string };
  spellCheckedAt?: number;
  textEditedAt?: number;
  walkthrough?: Walkthrough;
}

/** A standard list as stored in settings: what new reports on a template start with. */
export interface ListSection {
  key: string;
  title: string;
  compliance: boolean;
  items: { key: string; label: string }[];
}

export interface Phrase {
  id: string;
  title: string;
  text: string;
}

/** Report settings (v1's Branding & settings); in v2, an organization's. */
export interface ReportSettings {
  company: string;
  contact: string;
  preparedBy: string;
  accent: string;
  logo: string | null;
  disclaimer: string;
  defaultPriorityScheme: PriorityScheme;
  phrases: Phrase[];
  /** How a subsection with no rating, notes or findings prints: its name only, or its name then notDiscussedText. */
  notDiscussedPrint: "name" | "text";
  notDiscussedText: string;
  /** Cecil's own standard lists, once he edits one (model/sections.ts). */
  sectionLists?: Partial<Record<string, ListSection[]>>;
}
