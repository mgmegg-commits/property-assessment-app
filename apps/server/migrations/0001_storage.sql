-- v1's storage, in SQLite (v1 kept these as files). v1's front end sends whole
-- JSON documents; each is kept exactly as sent, as JSON text. Times are ISO
-- 8601 in UTC. Ids are checked by the app (letters, digits, _ and -).

-- Reports (v1 "assessments"), in v1's shape (schema 6). Never migrated here:
-- v1's screens read them back as they were saved. Each document carries its
-- own schema number.
CREATE TABLE report (
  id TEXT PRIMARY KEY,
  doc TEXT NOT NULL CHECK (json_valid(doc)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  -- "Delete" hides a report; reports are kept forever.
  deleted_at TEXT
);

-- Branding & settings: one document.
CREATE TABLE setting (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  doc TEXT NOT NULL CHECK (json_valid(doc)),
  updated_at TEXT NOT NULL
);

-- Transcripts, training examples and versions, by collection and id.
CREATE TABLE doc (
  collection TEXT NOT NULL CHECK (collection IN ('transcripts', 'training', 'versions', 'versionIndex')),
  id TEXT NOT NULL,
  doc TEXT NOT NULL CHECK (json_valid(doc)),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (collection, id)
);

-- Photos, logos and issued PDFs: the bytes are on disk under DATA_DIR/files/<id>.
-- "Delete" hides a file; it's never removed, so older versions still show it.
CREATE TABLE file (
  id TEXT PRIMARY KEY,
  content_type TEXT NOT NULL,
  bytes INTEGER NOT NULL CHECK (bytes >= 0),
  sha256 TEXT NOT NULL,
  created_at TEXT NOT NULL,
  hidden_at TEXT
);
CREATE TRIGGER file_is_never_removed BEFORE DELETE ON file
BEGIN
  SELECT RAISE(ABORT, 'files are never removed; hide them instead');
END;
CREATE TRIGGER report_is_never_removed BEFORE DELETE ON report
BEGIN
  SELECT RAISE(ABORT, 'reports are never removed; hide them instead');
END;

-- Drafting jobs, as v1's job documents.
CREATE TABLE job (
  id TEXT PRIMARY KEY,
  assessment_id TEXT NOT NULL,
  status TEXT NOT NULL,
  doc TEXT NOT NULL CHECK (json_valid(doc)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX job_status ON job (status);

-- v1's "version": a number that changes whenever any report changes, so the
-- page knows to fetch the list again.
CREATE TABLE change_counter (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  value INTEGER NOT NULL
);
INSERT INTO change_counter (id, value) VALUES (1, 1);
