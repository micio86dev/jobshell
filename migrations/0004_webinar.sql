-- Availability for the first Jobshell webinar. One row per email: a second answer updates it.
-- Only the slot counts are ever public.
CREATE TABLE IF NOT EXISTS webinar_availability (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  email           TEXT NOT NULL UNIQUE,
  name            TEXT NOT NULL DEFAULT '',
  role            TEXT NOT NULL,
  slots           TEXT NOT NULL,
  note            TEXT NOT NULL DEFAULT '',
  consent_version TEXT NOT NULL,
  consent_at      TEXT NOT NULL,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);
