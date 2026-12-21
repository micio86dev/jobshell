-- First touch: where the visit that led to a sign-up or a webinar answer came from. Only these
-- plain labels are kept: the utm_* and ref values of the link, the host of the referring site
-- (never its full address), the landing page without any query, and the time of arrival. Never the
-- IP address, the full referrer, a device fingerprint or an identifier from another site.
-- The values live and die with their row: the retention purge, an erasure and the rights export
-- all work on whole rows. They are never part of the public statistics.
ALTER TABLE waitlist ADD COLUMN utm_content TEXT NOT NULL DEFAULT '';
ALTER TABLE waitlist ADD COLUMN referrer_host TEXT NOT NULL DEFAULT '';
ALTER TABLE waitlist ADD COLUMN landing_path TEXT NOT NULL DEFAULT '';
ALTER TABLE waitlist ADD COLUMN first_touch_at TEXT NOT NULL DEFAULT '';

ALTER TABLE webinar_availability ADD COLUMN utm_source TEXT NOT NULL DEFAULT '';
ALTER TABLE webinar_availability ADD COLUMN utm_medium TEXT NOT NULL DEFAULT '';
ALTER TABLE webinar_availability ADD COLUMN utm_campaign TEXT NOT NULL DEFAULT '';
ALTER TABLE webinar_availability ADD COLUMN utm_content TEXT NOT NULL DEFAULT '';
ALTER TABLE webinar_availability ADD COLUMN ref TEXT NOT NULL DEFAULT '';
ALTER TABLE webinar_availability ADD COLUMN referrer_host TEXT NOT NULL DEFAULT '';
ALTER TABLE webinar_availability ADD COLUMN landing_path TEXT NOT NULL DEFAULT '';
ALTER TABLE webinar_availability ADD COLUMN first_touch_at TEXT NOT NULL DEFAULT '';
