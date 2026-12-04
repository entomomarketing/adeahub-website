-- Job applications sent through the careers page form (D1 database "adeahub-careers").
-- Written by the website Worker (src/worker.js); read, exported and deleted by the applications page, the Worker
-- "adeahub-careers-admin" (src/careers-admin.js). The CV file itself is in the KV namespace "adeahub-careers-files"
-- under the key cv/<id>. See docs/JOB-APPLICATIONS.md.
-- Apply with: npx wrangler d1 migrations apply adeahub-careers --remote

CREATE TABLE applications (
  id              TEXT PRIMARY KEY,               -- random UUID
  received_at     TEXT NOT NULL,                  -- ISO 8601, UTC
  test            INTEGER NOT NULL DEFAULT 0,     -- 1 = sent from staging or a version preview, not the live site
  name            TEXT NOT NULL,                  -- first and last name, for lists and search
  email           TEXT NOT NULL,
  job_area        TEXT,
  fields          TEXT NOT NULL,                  -- JSON: every cleaned answer, keyed by field name (src/forms.json)
  cv_name         TEXT,                           -- attached CV: file name, MIME type, size in bytes, CRC-32
  cv_type         TEXT,
  cv_size         INTEGER,
  cv_crc32        INTEGER,
  page_uri        TEXT,                           -- the page the form was sent from
  consent_text    TEXT,                           -- the consent line the applicant ticked, and its version
  consent_version TEXT,
  email_status    TEXT NOT NULL DEFAULT 'pending' -- sent | failed | off (email not set up yet) | pending
);
CREATE INDEX applications_by_date ON applications (received_at);

-- Who looked at or removed what: exports, CV downloads, deletions (kept as long as the applications).
CREATE TABLE audit (
  at      TEXT NOT NULL,                          -- ISO 8601, UTC
  who     TEXT NOT NULL,                          -- the signed-in email address (Cloudflare Access)
  action  TEXT NOT NULL,                          -- export-xlsx | export-zip | download-cv | delete | retention
  detail  TEXT
);
CREATE INDEX audit_by_date ON audit (at);
