-- Issued reports: issuing a revision keeps a frozen copy of the report as it
-- was issued, the branding it was issued with, and (once the browser has made
-- it with v1's own PDF code) its PDF. A frozen copy never changes; its PDF is
-- added once and never replaced. A new revision is a new row.
--
-- The action tracker (next step) will hang its items off (report_id, revision)
-- and each finding's id in the frozen copy.
CREATE TABLE issued_report (
  report_id TEXT NOT NULL REFERENCES report (id),
  revision INTEGER NOT NULL CHECK (revision >= 0),
  issued_at TEXT NOT NULL,
  -- The report exactly as v1's page sent it when issuing (its own "schema" says its shape).
  doc TEXT NOT NULL CHECK (json_valid(doc)),
  -- Branding & settings at the time, so the PDF can be made again identically.
  settings TEXT NOT NULL CHECK (json_valid(settings)),
  pdf_file_id TEXT REFERENCES file (id),
  pdf_pages INTEGER,
  pdf_at TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (report_id, revision)
);

CREATE TRIGGER issued_report_is_frozen BEFORE UPDATE ON issued_report
WHEN NEW.report_id IS NOT OLD.report_id OR NEW.revision IS NOT OLD.revision OR NEW.issued_at IS NOT OLD.issued_at
  OR NEW.doc IS NOT OLD.doc OR NEW.settings IS NOT OLD.settings OR NEW.created_at IS NOT OLD.created_at
  OR (OLD.pdf_file_id IS NOT NULL AND (NEW.pdf_file_id IS NOT OLD.pdf_file_id OR NEW.pdf_pages IS NOT OLD.pdf_pages OR NEW.pdf_at IS NOT OLD.pdf_at))
BEGIN
  SELECT RAISE(ABORT, 'an issued report never changes');
END;

CREATE TRIGGER issued_report_is_never_removed BEFORE DELETE ON issued_report
BEGIN
  SELECT RAISE(ABORT, 'an issued report is never removed');
END;
