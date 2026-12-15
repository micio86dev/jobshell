-- Where a sign-up came from: the utm_source, utm_medium, utm_campaign and ref values in the link.
-- Plain short labels, empty when the link carried none. Never returned by the public statistics.
ALTER TABLE waitlist ADD COLUMN utm_source TEXT NOT NULL DEFAULT '';
ALTER TABLE waitlist ADD COLUMN utm_medium TEXT NOT NULL DEFAULT '';
ALTER TABLE waitlist ADD COLUMN utm_campaign TEXT NOT NULL DEFAULT '';
ALTER TABLE waitlist ADD COLUMN ref TEXT NOT NULL DEFAULT '';
