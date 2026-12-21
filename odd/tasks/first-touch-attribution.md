# First-touch attribution and consent audit

Objective: privacy-minimal first-touch source for sign-ups and webinar answers, plus a privacy notice that discloses every browser storage item and Cloudflare report.
Branch: feat/first-touch-attribution. Delivery: ask-on-risk (push, PR and deploy are the maintainer's calls). Runner: `node --test scripts/tests/website-*.test.mjs`.

## Specs
- S1: "store only utm_source, utm_medium, utm_campaign, utm_content, ref, referrer host, landing path, and timestamp."
- S2: "Never store full referrer URL, query strings beyond approved UTM and ref values, IP address, user agent fingerprint, device fingerprint, or cross-site identifiers. Sanitize and allowlist values, cap lengths, default unknown or direct."
- S3: "Source data must follow the same retention and deletion rules as the related signup or webinar record, and must be included in rights export and deletion handling."
- S4: "Preserve existing counter, forms, consents, analytics opt out, and deletion flow."
- S5: Privacy notice: new version and date, data categories, purpose, basis, recipients only if involved, retention, rights, opt out. "Do not add marketing consent, profiling, ad tracking, or third-party trackers." Italian copy, no em dash.
- S6: Cookie audit: inventory every storage item and provider (name, provider, purpose, duration, class) in the privacy notice; disclose the Cloudflare NEL report and the momentary storage probe; the withdrawal path is visible in the dialog. No banner, no redesign.
- S7 (decision 2026-12-21): first touch covers the current visit only, kept in memory, never stored in the browser.

## Tasks
- T1 (S1-S4, S7) migration 0007, client snapshot, server `firstTouch`, stores, report script, tests. Route: inline. Status: done, 122 website tests green (110 before, RED observed with 6 failing), lint clean. Commit: ad413dd.
- T2 (S5, S6) CONSENT_VERSION 2026-12-21.1, privacy copy IT/EN/ES, storage table, dialog copy, docs, tests. Route: inline. Status: done, 130 website tests green (RED observed with 6 failing before the copy), lint clean. Commit: next one.
- T3 deploy (migration, then site) and production verification. Status: needs maintainer go-ahead.

## Log
- L1 (2026-12-21): the maintainer pasted two briefs: "Jobshell production attribution and legal copy update, no redesign, no test signups, no personal data export." and "Jobshell production cookie bar and consent audit, plan first, no redesign, no test signups, no personal data export."
- L2 (2026-12-21): first touch = current visit only (AskUserQuestion answer "Current visit only (Recommended)").
