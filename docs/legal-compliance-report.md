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

## Verified by tests only
- Admin notice has no personal data. The webinar form is closed (92 of 100 adherents), so no answer,
  confirmation or notice was sent in production. Resend secrets were not checked.
- Campaign recipient filtering. No campaign email was sent.

## Open gaps
| Gap | Action (owner) |
|---|---|
| **Automatic deletion fails**: retention run 50612429092 ended with `Authentication error [code: 10000]` | Give the GitHub secret `CLOUDFLARE_API_TOKEN` the permission D1: Edit, then run the workflow. The first record expires in November 2028 |
| Scheduled jobs run from `main`, which still has the monthly 24-month purge | Merge the branch |
| **NIF missing** from the legal notice (LSSI art. 10.1.e) | Provide the exact value; it goes in the variable `JOBSHELL_CONTROLLER_TAX_ID` |
| Registry, professional-title and authorisation data (art. 10.1.b-d) | Say whether any applies |
| Rate limiting is per Worker instance only; no WAF rule was checked or changed | Decide on a Cloudflare rate-limiting rule |
| MFA and audit logs on Cloudflare, GitHub, Resend and the mailbox: not verified | Check each account |
| Database restore never rehearsed | Rehearse on a copy |
| Legal basis for analytics without consent | See `website-analytics-assessment.md` |

No admin web page exists, so there is no site admin login to secure. The LSSI art. 10 list is from
[BOE](https://www.boe.es/buscar/act.php?id=BOE-A-2002-13758); retention limits and recovery are in
[gdpr-requests.md](gdpr-requests.md).
