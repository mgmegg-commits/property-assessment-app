# Test fixtures

Test data only: no client data, ever (CLAUDE.md). Nothing here is a real property or report.

| Path | What it is | How it was made |
| --- | --- | --- |
| `v1/IMG_100.jpg` … `IMG_107.jpg`, `v1/walk-photos/` | Generated test photos with camera time and GPS | Copied from v1 `tests/fixtures` at 03104a2 |
| `v1/v1-assessment.json` | A report saved by v1's first version (no schema number, so schema 1) | Copied from v1 `tests/fixtures` at 03104a2 |
| `v1/documents/assessment-schema-6.json` | A full report as v1 saves it today: findings with assignee and due date, an observation, a hidden and a custom subsection, a suggested subsection with drafted values, photos with markup, a numbered area, a photo in two places | Built with v1's own `newAssessment()` and model functions at 03104a2 |
| `v1/documents/assessment-schema-5.json` … `-1.json` | The same report in each older shape | From schema 6, undoing one step at a time: 5 has no `alsoIn` or `actionOrder`; 4 no `facilityContact` or `priorityScheme`; 3 `addedByDraft` instead of `suggested`; 2 `owner` instead of `assignee`; 1 no schema number, `issues`, `nmi`, `narrative`, `obsOnly`, and photos with `issues` and no markup |
| `v1/documents/assessment-schema-7.json` | The schema 6 report as v1 saves it since Dec 3, 2026, after a walk-through with two voice memos and a lunch break: the walk-through's recordings and notes for the draft, a walk photo in each recording, a room-number photo left out of the report by the draft (`excludedByDraft`), a photo taken at lunch (no recording) | Built with v1's own `migrateAssessment()`, `combineRecordings()` and `placeInWalk()` at caaa513 |
| `v1/documents/transcript-two-recordings.json` | That walk-through's transcript: two recordings, remark ids running on (s1 … s4), each remark with its recording | The same |
| `v1/documents/transcript.json` | A walk-through transcript as v1 saves it (no schema number) | By hand, in the shape v1's `uploadActions.js` saves |
| `v1/backup.json` | v1's "Download all assessment data (JSON)" file: settings and three reports (the schema 6 report, the first-version report, and an issued revision 1 of the schema 6 report), no photo files | Built from the fixtures above in v1's `downloadBackup()` shape |
| `v2/backup-version-1.json` | `backup.json` from a v2 backup, backup version 1: settings, a draft, an issued and a deleted report, a transcript, an issued revision, one photo's details | Made by v2's `makeBackup()` from the fixtures above |
| `v2/assessment-schema-7.json` | A report made and issued in v2 (Required / Recommended, no assignee or due date), when v2's own step was numbered 7. It's step 8 now (v1 took 7); this report has no walk-through and nothing to move, so it reads the same either way | Built with v2's `@crb/core` |

Fixture documents are never edited once committed: a new shape gets a new fixture (CLAUDE.md, "Old data always opens"). `packages/core/test/migrations.test.ts` upgrades every report; `apps/server/test/backup.test.ts` reads every backup.
