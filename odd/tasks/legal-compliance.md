# Legal compliance audit and fixes

Branch `feat/legal-compliance` (from `feat/analytics-default-on`, which is what production runs). Runner: `make test-website`. Delivery: ask-on-risk.

## Specs

User's wording, verbatim:

- S1 "Verify production behavior matches privacy exactly: analytics beacon loads by default without Accept, opt out prevents later analytics requests, opt in restores them, no cookies, no cross-site tracking, no joining analytics data with waitlist identities."
- S2 "Remove personal data from admin Gmail notifications. Send only a generic notice that a webinar availability response was received, with no email, selected slots, note, name, or other personal data. Keep participant confirmation and final announcement through Resend."
- S3 "Implement or verify automatic deletion or documented expiry workflow for waitlist and webinar records at consent withdrawal, deletion request, and no later than 24 months. Include backups and logs where technically applicable, or report exact limits."
- S4 "Implement or verify consent records: separate waitlist, public visibility, webinar, and any marketing consent; timestamp, privacy version, source, withdrawal state. No prechecked marketing consent. Every non-transactional email must have simple unsubscribe."
- S5 "Add a protected admin workflow or documented export and deletion procedure for GDPR rights requests across waitlist and webinar data."
- S6 "Check LSSI article 10 legal notice fields. Report missing fields, especially NIF, without inventing or publishing a guessed value. Ask the owner for the exact NIF before publishing it."
- S7 "Verify age gate or declaration for minimum age 14, form validation, privacy links, consent text, and error handling."
- S8 "Verify security headers, CSP, rate limits, secret handling, admin authentication, MFA support where applicable, audit logs, and backup restore procedure. Report gaps."
- S9 "Update privacy and legal notice in Italian, English, and Spanish consistently after behavior changes, especially Gmail notification data and retention."
- S10 "Build, test, deploy production, and verify fresh browser profile, opt out, opt in, waitlist form, webinar form, admin notification content without personal data, rights export or deletion test data only, and no CSP errors."
- Limits: "Do not change DNS, Cloudflare WAF, or unrelated UI. Stop and report if a legal claim cannot be verified from official provider documentation."

## Tasks

- [x] T1 S2 generic admin notice (inline)
- [x] T2 S3, S4 migration 0005, unsubscribe, withdrawal state, retention (inline; risk item 1: additive migration on stored data)
- [x] T3 S5 rights export and deletion script and procedure (inline)
- [x] T4 S9, S6, S3, S8 privacy text and compliance report (inline)
- [ ] T5 S1, S7, S10 migrate, deploy, live verification; independent verifier before deploy

## Log

- L1 2026-12-20: request as quoted in Specs.
- L2 Baseline: production D1 `jobshell-waitlist` (region ENAM) has 92 waitlist rows, 0 webinar rows, oldest 2026-12-11. Admin email carries role, email, note, slots. No withdrawal state, no one-click unsubscribe. No run of `waitlist-retention` listed. `JOBSHELL_CONTROLLER_TAX_ID` is not set.
- L3 2026-12-20: "Use my exact NIF/NIE I provided in chat for LSSI legal notice only." None found in this session; asked the owner.
- L4 T1-T3 in 3882401; native review approved after a4ae1d1 (blocked-storage opt-out). Independent verifier blockers (webinar withdrawal ignored by campaigns, rights script rejected valid addresses) fixed in the next commit.
- L5 Deployed 0c1c9c3; live checks in docs/legal-compliance-report.md. T5 stays open: retention job fails (token lacks D1 permission), NIF not provided.
