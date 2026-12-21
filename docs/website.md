# jobshell.dev website

Static site on Cloudflare Pages (project `jobshell`) plus two Pages Functions for the waitlist.

| URL | What |
| --- | --- |
| `/` | Platform validation landing: counter, waitlist form, FAQ (IT default, EN, ES) |
| `/app/` | The previous home: app downloads, features, version status, changelog link |
| `/install-macos.html` | macOS install guide (unchanged, now links back to `/app/`) |
| `POST /api/waitlist` | Sign-up |
| `GET /api/waitlist/stats` | Public counter: total, per role, latest 5 as initials + role + city |
| `GET /api/webinar` | Whether the webinar form is open and the counts per time range |
| `POST /api/webinar` | Save or update one person's availability |

## Run locally (demo mode, no services, no keys)

```sh
node scripts/dev-website.mjs        # builds, then serves http://localhost:8788
node --test "scripts/tests/*.test.mjs"
```

Without a D1 binding the API keeps sign-ups in memory: nothing is persisted and the counter shows a
"demo mode" notice. Restarting the server resets it to zero.

## How sign-ups and the counter work

- `functions/_lib/waitlist.js` holds validation, storage and stats; the two route files are thin wrappers.
- Validation runs in the browser and again on the server (name, email, role, GDPR consent required; city and interests optional).
- Duplicate email returns `409` (shown as "sei già dei nostri"); invalid input `400` with the failing fields.
- Honeypot: a hidden `website` field. Bots get a normal-looking success and nothing is stored.
- Cross-origin POSTs are refused (`403`). A best-effort per-isolate limiter allows 5 sign-ups per hour per IP (`429`).
- The stats endpoint never returns an email; the public list shows initials, role and city only.
- Only real sign-ups are counted: an empty table shows "Sii il primo ad aderire".

## Going online

1. Create the database and apply the schema:
   `wrangler d1 create jobshell-waitlist`, then `wrangler d1 execute jobshell-waitlist --remote --file migrations/0001_waitlist.sql`.
2. In the Pages project `jobshell` → Settings → Bindings, add a D1 binding named `DB` (production and preview).
3. Privacy contact: set `JOBSHELL_CONTACT_EMAIL` in the deploy environment. Without it the "delete my data" link points to the GitHub issues page, which is not a good place for personal data.
4. Add a Cloudflare rate-limiting rule on `POST /api/waitlist` (the in-code limiter is per isolate, not global).
5. Deploy as usual (`scripts/deploy-website.sh` or the `site` workflow). `wrangler pages deploy` run from the repo root picks up `functions/` automatically.
6. Have the privacy text reviewed (controller identity, retention, legal basis) before collecting real data.

The CSP in `website/_headers` allows same-origin scripts, styles and `fetch`, plus the two Cloudflare Web Analytics origins (`static.cloudflareinsights.com` for the script, `cloudflareinsights.com` for the beacon).

The beacon is loaded by `website/consent.js` by default, unless the visitor turned it off under "Statistics preferences" (see [the assessment](website-analytics-assessment.md)). Keep Cloudflare's automatic injection disabled: it ignores the opt-out.

## First webinar availability

- **Activation**: automatic. The form (`/#disponibilita-webinar`) opens when the waitlist total reaches 100, read from the waitlist table itself. There is no override; before that the landing is unchanged and `POST /api/webinar` answers `403 closed`.
- **Members only**: the email must be on the waitlist, else `403 not_member` and a link to join. After joining on the page, the form opens with that email set and locked. Name and role are not asked again; the export and the admin email read them from the waitlist.
- **Options**: edit `functions/_lib/webinar-slots.js`. Times are Italian wall-clock times (`Europe/Rome`).
- **Data**: table `webinar_availability` (`migrations/0004_webinar.sql`), one row per email. A second answer from the same email replaces the first. There is no proof of email ownership, so anyone who knows an address can change its answer.
- **Public output**: totals and counts per slot only.
- **Emails**: confirmation to the participant and notification to `JOBSHELL_ADMIN_EMAIL`. Without Resend settings, or when Resend fails, the answer is still saved.
- **Variables**: see `website/webinar.env.example`.

### Going online

1. `wrangler d1 execute <db> --remote --file migrations/0004_webinar.sql`, **before** deploying. The retention job and `waitlist-delete.sh` need this table too.
2. Set the Pages secrets listed in `website/webinar.env.example`.
3. Add a Cloudflare rate-limiting rule on `POST /api/webinar` (the in-code limit is per isolate).
4. Sign Resend's data processing agreement and have the privacy text reviewed.

### Resend domain

In the Resend dashboard: Domains, Add domain, `jobshell.dev`. Copy every record Resend shows (DKIM, SPF and return-path MX/TXT, optionally DMARC) into Cloudflare, DNS for `jobshell.dev`, exactly as shown and with the proxy off, then press Verify. The values are specific to the account, so they are not repeated here.

### Maintainer scripts

```sh
node scripts/webinar-mail.mjs --template invite                        # dry run
node scripts/webinar-mail.mjs --template invite --to you@example.com --send   # one test
node scripts/webinar-mail.mjs --template invite --send                 # every waitlist entry
node scripts/webinar-mail.mjs --template final --slot 2027-01-12-19 --send
node scripts/webinar-export.mjs > answers.csv                          # personal data: delete after use
```

The mail script records each delivery as a hash in `.webinar-sent.log` (git-ignored). If it stops on a
failure or a Resend quota, run the same command again from the same checkout: only the people not
reached yet are written to. Do not delete the file while a campaign is incomplete.

Preview locally: `node scripts/dev-website.mjs --seed-adherents 100`.

## Consent records and rights requests

Apply `migrations/0005_consent_records.sql` **before** deploying code that sends campaigns or handles unsubscribes. The unsubscribe page loads no analytics, because its address carries a personal token. Rights requests, retention and recovery: [gdpr-requests.md](gdpr-requests.md).

## Webinar invitation

`node scripts/webinar-mail.mjs --template invite` (dry run: prints the text and `Adherents / Answered / Already invited / To write to`).
It skips people who answered, were already invited, unsubscribed or withdrew webinar consent, and writes the time of each send to `waitlist.invite_sent_at` (migration `0006_invite_sent.sql`, apply before running). Add `--at <ISO time>` to have Resend send later (up to 30 days ahead; [Resend docs](https://resend.com/docs/dashboard/emails/schedule-email)) and `--send` to send. A scheduled message can be cancelled in the Resend dashboard; then clear the record with `UPDATE waitlist SET invite_sent_at = '' WHERE email = '...'`.
