-- Retention: sign-ups are deleted 24 months after they were made (see the privacy notice).
DELETE FROM waitlist WHERE created_at < strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-24 months');
DELETE FROM webinar_availability WHERE created_at < strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-24 months');
