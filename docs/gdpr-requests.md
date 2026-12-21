# Personal data requests, retention and recovery

## Access
The data lives in one Cloudflare D1 database. Only someone holding the maintainer's Cloudflare
account or a token with D1 edit rights can read or change it; there is no web admin page. Keep
multi-factor authentication on the Cloudflare, GitHub, Resend and mailbox accounts.

## Handling a request (GDPR art. 12: answer within one month)
1. Check the request comes from the address it concerns (reply to it and wait for confirmation).
2. With `D1_DATABASE_NAME`, `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` set, run
   `node scripts/gdpr.mjs <export|delete|hide|withdraw-webinar|unsubscribe> <email>`.
3. Send an export to that address only, then delete the local file. The export is `SELECT *` on both tables, so it carries the first-touch source fields (`utm_source`, `utm_medium`, `utm_campaign`, `utm_content`, `ref`, `referrer_host`, `landing_path`, `first_touch_at`) together with the rest of the record. Erasure removes the same rows, so the source goes with them.
4. Rectification: change the field with `wrangler d1 execute`, or delete and let the person sign up again.
5. Record the date, the action and the outcome outside this repository.

## Retention
`.github/workflows/waitlist-retention.yml` runs daily and deletes rows older than 23 months. The source fields are columns of those rows, so they follow the same limit; there is no separate source table to purge.
GitHub runs schedules from the default branch only and disables them after 60 days without
repository activity: check the workflow's last run monthly.

## Backups and logs
- D1 Time Travel can restore any minute of the last 7 days (Workers Free) or 30 days (Paid), so
  deleted rows stay recoverable for that long. It cannot be purged per person.
  [Cloudflare docs](https://developers.cloudflare.com/d1/reference/time-travel/)
- Restore: `wrangler d1 time-travel restore <db> --timestamp=<unix>`. It overwrites the database, so
  afterwards repeat every deletion and unsubscribe made after that time, then run
  `scripts/sql/purge-waitlist.sql`. The restore procedure has not been rehearsed.
- Resend keeps sent emails and logs for 30 days and offers no per-message deletion.
  [Resend GDPR](https://resend.com/security/gdpr)
- Pages Functions logs are not stored.
  [Cloudflare docs](https://developers.cloudflare.com/pages/functions/debugging-and-logging/)
- The local `.webinar-sent.log` holds hashes of addresses: delete it when a campaign is complete.
