/*
 * The entry point for apps/v1-web/v1-pdf.js: v1's own PDF code (export/pdf.js,
 * with photos/markup.js and the model it uses), bundled from the same pinned
 * v1 commit as v1's page by scripts/refresh-v1.sh. It's copied into the v1
 * checkout's src/ folder to build, so the imports are v1's own paths.
 *
 * The server's pages call window.crbV1Pdf.build(report, settings) to make the
 * issued PDF in the browser, exactly as v1's "Download PDF" does.
 */
import { store } from "./js/store/store.js";
import { buildReportPdf } from "./js/export/pdf.js";
import { defaultSettings } from "./js/state.js";
import { migrateAssessment } from "./js/model/assessment.js";
import { deepClone } from "./js/util/ids.js";

window.crbV1Pdf = {
  /**
   * Returns { blob, pages }. Settings are filled in with v1's defaults, and a
   * report saved in an older shape is upgraded in memory first, as v1's page
   * does before it prints (a frozen copy itself is never changed).
   */
  async build(assessment, savedSettings, onProgress = () => {}) {
    if (!store.backend) await store.init();
    const settings = { ...defaultSettings(), ...(savedSettings || {}) };
    return buildReportPdf(migrateAssessment(deepClone(assessment)), settings, { includeAppendix: true, onProgress });
  },
};
