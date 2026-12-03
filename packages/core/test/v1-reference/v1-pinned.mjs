/**
 * v1's own migrateAssessment(), from the v1 commit v2 serves (copied unchanged
 * into tests/v1-server by scripts/refresh-v1.sh). Steps 2 to V1_SCHEMA_VERSION
 * are checked against it, so moving to a v1 with a new schema fails a test
 * until the new step is ported to packages/core.
 */
export { migrateAssessment as migrateAssessmentPinnedV1, SCHEMA_VERSION as PINNED_V1_SCHEMA } from "../../../../tests/v1-server/src/js/model/assessment.js";
