# jobshell.dev website

The public site for Jobshell: a static Cloudflare Pages site with a waitlist API. The home
`/` is the platform-validation landing with a public counter; the old Jobshell app home lives
at `/app/`. This README documents how the site runs locally, how it deploys, and what it needs
in production.

## Stack

- **Static site**: `website/` is plain HTML, CSS and vanilla JS (no framework, no bundler).
  `scripts/build-website.mjs` copies it to `build/website/` and replaces the `__VERSION__` and
  `__CONTACT_HREF__` placeholders, so the deployed site names the app version it shipped with.
- **Pages Functions**: `functions/_lib/waitlist.js` holds the waitlist logic (validation,
  storage, public statistics); `functions/api/waitlist/index.js` and `…/stats.js` are thin
  pass-throughs. Cloudflare Pages picks the `functions/` directory up automatically when
  deploying with `wrangler pages deploy`.
- **D1**: in production a Cloudflare D1 database is bound as `DB`. The schema is
  `migrations/0001_waitlist.sql`. Without that binding the API falls back to an in-memory
  store (demo mode): nothing is persisted and the response says `demo: true`.

## Running locally (demo mode, no services, no keys)

```bash
node scripts/dev-website.mjs [port]   # default port 8788
```

It builds first (`scripts/build-website.mjs`), then serves `build/website/` on
`http://localhost:<port>`: directory index files, `/app` → `/app/`, and the `/api/waitlist`
and `/api/waitlist/stats` functions routed into the pure lib with `{}` env, so the API runs in
demo mode. No `DB` binding, no paid service, no API key is involved. The build needs the
controller details below (a local `.env.website` file works, see `website/legal.env.example`).

## Deploying

```bash
scripts/deploy-website.sh
```

It runs `scripts/build-website.mjs` and then
`wrangler pages deploy build/website --project-name jobshell --branch main --commit-dirty=true`.
It needs `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` (the same variables the CI
workflow `.github/workflows/site.yml` uses). Deploy is a maintainer decision, not an automatic
step.

## What production needs

1. **D1 binding**: create a D1 database for the `jobshell` Pages project and bind it as `DB`
   in the Cloudflare dashboard. Apply `migrations/0001_waitlist.sql` so the `waitlist` table
   exists.
2. **Rate-limiting rule**: add a Cloudflare rate-limiting rule on `/api/waitlist`. The
   in-isolate limiter in `functions/_lib/waitlist.js` is best-effort (5 hits per hour per
   isolate); the dashboard rule is the production guarantee.
3. **Who runs the site** (privacy notice, GDPR art. 13 and LSSI art. 10), read at build time
   from the environment so staging and production differ without a code change:
   `JOBSHELL_CONTROLLER_NAME`, `JOBSHELL_CONTROLLER_ADDRESS` and `JOBSHELL_CONTACT_EMAIL` are
   required (the build fails naming the missing ones); `JOBSHELL_CONTROLLER_TAX_ID` is optional
   and shown only when set. Locally they come from `.env.website` (git-ignored); in CI from the
   repository variables of the same names (`.github/workflows/site.yml`).
   Apply `migrations/0002_consent.sql` too (separate optional public listing, consent version)
   **before** deploying this version: the new code writes those columns, so sign-ups fail until
   the migration has run (`wrangler d1 execute <db> --remote --file migrations/0002_consent.sql`).
5. **Retention (24 months)**: `.github/workflows/waitlist-retention.yml` runs
   `scripts/sql/purge-waitlist.sql` monthly; it needs the variable `D1_DATABASE_NAME` and a
   Cloudflare token with D1 edit rights.
6. **A deletion request**: `scripts/waitlist-delete.sh <email>` removes one entry. Answer within one month.
4. **No email is ever public**: `buildStats` never returns an email; the public counter shows
   only initials, role and city. The D1 stats query selects `name, role, city` only, never
   `email` (the test pins this).

## The waitlist API

- **POST `/api/waitlist`** — joins the waitlist. Validates `name` (≥2 chars), `email` (regex),
  `role` (whitelist), `city` (optional), `interests` (whitelist + dedupe), mandatory `consent` and the optional `publicListing` (exactly `true` to appear in the public counter).
  Duplicate email → `409 { error: "duplicate" }`. Invalid fields → `400 { error: "invalid", fields }`.
  Honeypot (`website` field filled) → a normal-looking `200` success that stores nothing.
  Rate limit exceeded → `429 { error: "rate_limited" }`. Oversized body → `413 { error: "too_large" }`.
  Cross-origin → `403 { error: "forbidden" }`. A malformed `Origin` header is refused, never a 500.
- **GET `/api/waitlist/stats`** — public statistics: `total`, `byRole`, `latest` (initials, role,
  city), and `demo`. Never carries an email.

## Tests

```bash
make test-website        # offline tests, then the local build
# or directly:
node --test "scripts/tests/*.test.mjs"
node scripts/build-website.mjs
```

`scripts/tests/website-waitlist.test.mjs` runs 11 offline tests with no network: validation,
initials, join+stats+no-email-leak, duplicate 409, invalid email 400, honeypot, cross-origin
403 + rate 429, malformed Origin 403, oversized 413, D1 store mapping, and memory-store
isolation. All of them assert through the public interface (`handleJoin`/`handleStats`), never
internal storage.

## i18n

The landing is translated in Italian (default), English and Spanish. `website/i18n.js` applies
the dictionaries from `window.JOBSHELL_I18N_EXTRA` (registered by `website/i18n-extra.js`), and
`website/landing.js` re-renders the dynamic parts (role labels, status messages) on the
`jobshell:lang` event so the counter and form stay translated when the language changes.

## Webinar availability

`GET`/`POST /api/webinar`, form logic in `website/webinar.js`, server in `functions/_lib/webinar*.js`.
Operation, variables, Resend setup and maintainer scripts: [`docs/website.md`](../docs/website.md#first-webinar-availability).
