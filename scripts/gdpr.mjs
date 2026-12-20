#!/usr/bin/env node
// Handles one person's GDPR request on the production database. Access needs the maintainer's own
// Cloudflare token (docs/gdpr-requests.md). Verify who is asking before running it.
//
//   node scripts/gdpr.mjs export person@example.com > person.json   access and portability (art. 15, 20)
//   node scripts/gdpr.mjs delete person@example.com                 erasure, or waitlist consent withdrawn
//   node scripts/gdpr.mjs hide person@example.com                   public visibility withdrawn
//   node scripts/gdpr.mjs withdraw-webinar person@example.com       webinar consent withdrawn
//   node scripts/gdpr.mjs unsubscribe person@example.com            no more campaign emails
import { pathToFileURL } from 'node:url';
import { EMAIL_RE } from '../functions/_lib/waitlist.js';
import { d1Query } from './d1-query.mjs';

const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";

export function rights(action, address, query) {
  const email = String(address ?? '').trim().toLowerCase();
  // The same rule as sign-up, so everyone who could join can be exported or deleted.
  if (!EMAIL_RE.test(email) || email.length > 254) throw new Error('give one email address');
  // wrangler takes no bound parameters: the address is a SQL string literal with quotes doubled.
  const where = `WHERE email = '${email.replaceAll("'", "''")}'`;
  const found = () => query(`SELECT COUNT(*) AS n FROM waitlist ${where}`)[0].n;
  if (action === 'export') {
    // The unsubscribe token is a credential, not information about the person.
    const waitlist = query(`SELECT * FROM waitlist ${where}`).map(({ unsubscribe_token: _token, ...row }) => row);
    return { waitlist, webinar: query(`SELECT * FROM webinar_availability ${where}`) };
  }
  const before = found();
  if (action === 'delete') {
    query(`DELETE FROM webinar_availability ${where}`);
    query(`DELETE FROM waitlist ${where}`);
  } else if (action === 'hide') {
    query(`UPDATE waitlist SET public_listing = 0, public_withdrawn_at = ${NOW} ${where}`);
  } else if (action === 'withdraw-webinar') {
    query(`DELETE FROM webinar_availability ${where}`);
    query(`UPDATE waitlist SET webinar_withdrawn_at = ${NOW} ${where}`);
  } else if (action === 'unsubscribe') {
    query(`UPDATE waitlist SET email_opt_out_at = ${NOW} ${where}`);
  } else throw new Error(`unknown action "${action}"`);
  return { action, matched: before };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    const [action, email] = process.argv.slice(2);
    console.log(JSON.stringify(rights(action, email, (sql) => d1Query(process.env, sql)), null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
