# Legal compliance check, 2026-12-20

Scope: the website at jobshell.dev, deployed from `feat/legal-compliance` (0c1c9c3). This is a
technical check, not legal advice.

## Verified in production
- Web Analytics loads without consent on `/`, `/privacy`, `/install-macos.html` and `/app/`, the
  report answers 204, no cookies; opt-out sends nothing on later loads; opt-in restores it. The
  beacon carries nothing from the waitlist.
- Privacy page shows version 2026-12-20.1 in Italian, English and Spanish.
- Waitlist: no prechecked box, empty submit sends nothing, the consent text states 14+ and links the
  notice, a test sign-up stored source, version and no public consent.
- Test record only: one-click unsubscribe recorded, export returned it, deletion removed it
  (92 rows before and after). Export and deletion ran as SQL through the Cloudflare connector, not
  through `scripts/gdpr.mjs`, because wrangler is not logged in on this machine.
- Unsubscribe page loads no analytics. CSP errors: none.

- Legal notice shows the owner's tax ID (from the deploy variable), on `/privacy` only.

## Verified by tests only
- Admin notice has no personal data. The webinar form is closed (92 of 100 adherents), so no answer,
  confirmation or notice was sent in production. Resend secrets were not checked.
- Campaign recipient filtering. No campaign email was sent.

## Open gaps
| Gap | Action (owner) |
|---|---|
| **Automatic deletion fails**: retention run 50612429092 ended with `Authentication error [code: 10000]` | Give the GitHub secret `CLOUDFLARE_API_TOKEN` the permission D1: Edit, then run the workflow. The first record expires in November 2028 |
| Scheduled jobs run from `main`, which still has the monthly 24-month purge | Merge the branch |
| Registry, professional-title and authorisation data (art. 10.1.b-d) | Say whether any applies |
| Rate limiting is per Worker instance only; no WAF rule was checked or changed | Decide on a Cloudflare rate-limiting rule |
| MFA and audit logs on Cloudflare, GitHub, Resend and the mailbox: not verified | Check each account |
| Database restore never rehearsed | Rehearse on a copy |
| Legal basis for analytics without consent | See `website-analytics-assessment.md` |

No admin web page exists, so there is no site admin login to secure. The LSSI art. 10 list is from
[BOE](https://www.boe.es/buscar/act.php?id=BOE-A-2002-13758); retention limits and recovery are in
[gdpr-requests.md](gdpr-requests.md).

## Update 2026-12-21: first-touch source and storage disclosure

Scope: branch `feat/first-touch-attribution`. Technical check, not legal advice, and not a statement
of full compliance with GDPR, LSSI or ePrivacy.

### Processing record entry: source of a sign-up
| Field | Value |
|---|---|
| Purpose | know which channel a sign-up or webinar answer came from, in aggregate |
| Data | `utm_source`, `utm_medium`, `utm_campaign`, `utm_content`, `ref`, referring host, landing path without query, arrival time |
| Never kept | IP address, full referrer, query strings beyond the five labels, device fingerprint, cross-site identifiers |
| Basis | legitimate interest (GDPR art. 6.1.f), with the right to object; it is personal data once linked to the email |
| Where | same row as the sign-up (`waitlist`) or webinar answer (`webinar_availability`) in Cloudflare D1 |
| Recipients | Cloudflare (processor). Resend receives none of it |
| Retention and erasure | with the row: purge at 23 months, erasure and withdrawal as for the row, included in the rights export |
| Browser | nothing stored: read once per visit and held in page memory |

### Changed
- Privacy notice version `2026-12-21.1` in Italian, English and Spanish: source data, the table of
  every browser storage item and third-party load, the storage probe, Cloudflare error reports, the
  query string in the address Cloudflare receives, and the withdrawal path in the dialog.
- No banner, no marketing consent, no profiling, no new tracker.

### Questions for the Spanish adviser
1. Does Cloudflare Web Analytics meet the AEPD audience-measurement exemption, so opt-out without a
   banner is enough, or is an opt-in banner needed (see `website-analytics-assessment.md`)?
2. Is Cloudflare a processor only for the beacon data, and are the EU to US safeguards enough?
3. Are the `NEL` reports covered by legitimate interest and the hosting agreement?
4. Is legitimate interest the right basis for the source labels, and is 23 months proportionate?
5. Does the record of processing need separate entries for attribution and analytics?
6. Is the storage probe correctly treated as strictly necessary?
