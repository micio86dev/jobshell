# Webinar availability

Objective: collect availability for the first Jobshell webinar once the waitlist reaches 100 adherents.
Branch: `feature/webinar-availability` · Delivery: ask-on-risk · Tests: `make test-website`, `make lint`

## Specs

- S1 Activation: "Read the real adherent counter from the existing source of truth. Before 100 adherents, keep the current validation landing behavior and do not show the availability form as active. At 100 or more adherents, show the webinar availability section prominently on the home page and keep the existing adherent form available." No environment override (the project has no such pattern).
- S2 Fields (amended by L11: members only, no name or role field): "Name, optional. Email, required, validated. Role, required select: Developer, Developer looking for work, Freelancer, Senior, Creator or trainer, Designer or UX UI, SEO, Systems or DevOps, Cybersecurity, Other IT professional. Availability selections, required, multiple choice. Optional note, short text, for constraints or topics. Privacy consent checkbox, required, linked to the existing privacy page. Honeypot or existing anti spam protection. Add rate limiting if the existing stack supports it easily."
- S3 Slots: Europe/Rome, labelled "ora italiana". Generic data model. Each of 17:00 to 19:00 and 19:00 to 21:00 on 8, 9, 12, 13, 14, 15 January 2027 (maintainer chose to keep these dates with the real weekdays: Fri, Sat, Tue, Wed, Thu, Fri). "Do not offer December dates. Do not offer slots ending after 21:30 ora italiana."
- S4 Anchor and UX: stable anchor `#disponibilita-webinar`; "When the anchor opens, scroll directly to the form, highlight it briefly, and put focus on the first useful field without breaking mobile layout." Plain anchor, no personal data in URL. Large tap targets, obvious selected state, sticky submit on small screens, short helper text, aggregate visible near the form. "After submission, show success state, selected slots, top aggregate slots, and a button to update availability."
- S5 Aggregate: total responses; each date and time range with count and percentage; most requested highlighted; updates after submit; same email updates instead of duplicating and "Tell the user their availability was updated." Public output is aggregate only.
- S6 Storage: D1. Email, optional name, role, selected slots, optional note, consent timestamp, created at, updated at. No public admin list; smallest protected export.
- S7 Email (Resend): env `RESEND_API_KEY`, `RESEND_FROM_EMAIL`, `JOBSHELL_ADMIN_EMAIL`, `PUBLIC_SITE_URL`. (1) Invite to adherents, manual script only, button "Scegli quando puoi partecipare" to `https://jobshell.dev/#disponibilita-webinar`, two short lines: we reached 100, Alessandro as MicioDev hosts the first webinar after 7 January 2027 afternoon or evening not too late, choose all ranges that work, he picks the most requested; unsubscribe or preference handling. (2) Confirmation with selected slots in ora italiana and update button. (3) Admin notification: role, slots, note, current top slots and counts, email allowed. (4) Final announcement, manual only, links to jobshell.dev. Missing or failing Resend: submission still saved, no crash, no secret in logs.
- S8 Copy: Italian UI; "Never use em dashes in user visible text or emails." No founder, no MicioDev brand inside Jobshell; Alessandro hosts as MicioDev. The date is not decided. CTA "Dai la tua disponibilità". EN and ES keys too (existing i18n test requires parity).
- S9 Report: changed files, data model, activation rule, email flows, env vars, Resend domain status and exact DNS records (never invented; no DNS change), tests run, manual steps.

## Tasks

- [x] T1 lib, API, migration, tests (S1-S3, S5, S6) · inline · 4f4228e
- [x] T2 email module and tests (S7, S8) · inline · fb941a4
- [x] T3 landing section, JS, CSS, i18n, UI tests (S1, S4, S5, S8) · inline · 4762e0e
- [x] T4 scripts, retention, deletion (S6, S7) · inline · f0691c7, 5154963 · independent verifier PASS after one correction
- [x] T5 privacy, docs, env example, CHANGELOG, DNS check (S9) · inline · 430fbfd
- [x] T6 full checks and browser check · site tests 75/75, build and eslint pass; desktop (Chrome) and 390px (Playwright) checked

## Log

- L1 (2026-12-18): maintainer request "Build the Jobshell first webinar availability feature. Keep it minimal, production ready, and consistent with the existing jobshell.dev stack and design. Do not redesign the landing page." (specs above quote it).
- L2 (2026-12-18): slot weekdays in the request did not match the dates; maintainer chose "Keep dates".
- L3 (2026-12-18): plan approved.
- L4 (2026-12-18): maintainer asked why the form asks the role again. Proposed: optional role, filled server-side from the waitlist when the email matches. Awaiting answer.
- L5 (2026-12-18): read-only dig: jobshell.dev uses Cloudflare DNS; no Resend DKIM, `send` or DMARC records found. No DNS change made.
- L6 (2026-12-18): verifier blocker: a mail re-run after 24h duplicated sends. Fixed with a local hash ledger and stop on 429.
- L7 (2026-12-18): the first pre-commit review of T3 failed (output truncated, findings lost); the rerun passed. Not live tested: Resend sending, remote D1.
- L8 (2026-12-18): maintainer: "si va bene" to an optional role filled from the waitlist (amends S2).
- L9 (2026-12-18): maintainer: "il selettore della lingua nella navbar forse non ha senso. La toglierei e prendiamo (già è così) la lingua dal browser ma poi di callback metti Italiano (ora dovrebbe essere inglese)". Keep the site ready for more languages.
- L10 (2026-12-18): Resend account lists only `voxtranslate.app`; `jobshell.dev` is not added. Read-only check, nothing changed.
- L11 (2026-12-18): maintainer: "quando l'email coincide con l'adesione il ruolo non ha senso mostrarlo" then "chi setta la propria disponibilità deve aver aderito prima eh". Replaces L8: only adherents answer, so role and name are never asked (name removal follows the same reason). Extra roles (designer, SEO, DevOps, cybersecurity) are dropped; the join form's roles apply.
- L12 (2026-12-18): maintainer: "glielo scrivi che deve usare la stessa mail con cui ha aderito, e se non ha ancora aderito click su un link per portarlo al form di adesione e dopo averlo compilato gli apri subito quello delle disponibilità con la mail già settata e magari campo disabilitato (non serve dargli possibilità di modificarlo, riceverebbe errore)" (amends S4).

- L13 (2026-12-18): maintainer: "ok procediamo con tutto". Done: remote migration 0004, Pages variables (maintainer added RESEND_API_KEY), branch pushed, site deployed with workflow run 50285705307. Live checks: API closed at 83 adherents, section hidden, no switcher, privacy updated. Not testable until 100: form submission and email from production. Pending: PR to develop, rate-limit rule, privacy review, invite.
- L14 (2026-12-18): merged (PR #36, #37) and deployed from main. Cloudflare rate limit rule "Forms API rate limit" on /api/webinar and /api/waitlist, 10 requests per 10s per IP, verified with 429s. Still untested: email from the production form (opens at 100).
- L15 (2026-12-18): maintainer approved ("si completa tutto") the DMARC record `_dmarc TXT v=DMARC1; p=none;` and three privacy corrections. Resend DPA is incorporated in its terms; nothing to sign.
