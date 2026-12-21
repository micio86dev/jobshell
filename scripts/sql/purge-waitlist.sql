-- Retention: the privacy notice promises no more than 24 months. The job runs daily and deletes at
-- 23 months, so the last backups (Cloudflare D1 Time Travel, up to 30 days) also expire within 24.
DELETE FROM webinar_availability WHERE created_at < strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-23 months');
DELETE FROM waitlist WHERE created_at < strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-23 months');
