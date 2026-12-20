-- Consent records: where each consent came from, when public visibility was agreed and withdrawn,
-- when a webinar answer was withdrawn, and the email opt-out with its one-click token.
ALTER TABLE waitlist ADD COLUMN consent_source TEXT NOT NULL DEFAULT 'website-form';
ALTER TABLE waitlist ADD COLUMN public_consent_at TEXT NOT NULL DEFAULT '';
ALTER TABLE waitlist ADD COLUMN public_withdrawn_at TEXT NOT NULL DEFAULT '';
ALTER TABLE waitlist ADD COLUMN webinar_withdrawn_at TEXT NOT NULL DEFAULT '';
ALTER TABLE waitlist ADD COLUMN email_opt_out_at TEXT NOT NULL DEFAULT '';
ALTER TABLE waitlist ADD COLUMN unsubscribe_token TEXT NOT NULL DEFAULT '';
ALTER TABLE webinar_availability ADD COLUMN consent_source TEXT NOT NULL DEFAULT 'website-form';

UPDATE waitlist SET unsubscribe_token = lower(hex(randomblob(16))) WHERE unsubscribe_token = '';
UPDATE waitlist SET public_consent_at = created_at WHERE public_listing = 1;
CREATE INDEX waitlist_unsubscribe_token ON waitlist (unsubscribe_token);

CREATE TRIGGER waitlist_consent_record AFTER INSERT ON waitlist
BEGIN
  UPDATE waitlist SET unsubscribe_token = lower(hex(randomblob(16))),
    public_consent_at = CASE WHEN NEW.public_listing = 1 THEN NEW.created_at ELSE '' END
  WHERE id = NEW.id;
END;

-- A new answer is a new consent, so an earlier withdrawal no longer applies.
CREATE TRIGGER webinar_consent_renewed AFTER INSERT ON webinar_availability
BEGIN
  UPDATE waitlist SET webinar_withdrawn_at = '' WHERE email = NEW.email;
END;

-- A webinar answer never outlives its waitlist entry (deletion request or retention).
CREATE TRIGGER waitlist_delete_webinar AFTER DELETE ON waitlist
BEGIN
  DELETE FROM webinar_availability WHERE email = OLD.email;
END;
