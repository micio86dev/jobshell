-- Consent records and the optional public listing.
-- public_listing: 1 only when the person ticked the separate, optional box. Entries made before
-- this migration agreed to a single combined consent; they stay counted in the total but are not
-- listed publicly until the person opts in again.
-- consent_version: the version of the consent text and privacy notice agreed to ('legacy' before).
ALTER TABLE waitlist ADD COLUMN public_listing INTEGER NOT NULL DEFAULT 0;
ALTER TABLE waitlist ADD COLUMN consent_version TEXT NOT NULL DEFAULT 'legacy';
