#!/usr/bin/env node
// Aggregate source report: sign-ups by day and source, webinar answers by day, and the share with no
// known source. Counts only: no name, email or row ever leaves the database. Access needs the
// maintainer's own Cloudflare token.
//
//   D1_DATABASE_NAME=... node scripts/attribution-report.mjs 2026-12-15 2026-12-21
import { pathToFileURL } from 'node:url';
import { d1Query } from './d1-query.mjs';

const DAY_RE = /^\d{4}-\d\d-\d\d$/;
const UNKNOWN = 'direct/unknown';

// wrangler takes no bound parameters, so the days are checked against a strict shape first.
export function attributionSql({ from, to }) {
  if (!DAY_RE.test(from) || !DAY_RE.test(to)) throw new Error('give two days as YYYY-MM-DD');
  const window = `substr(created_at, 1, 10) BETWEEN '${from}' AND '${to}'`;
  const source = `coalesce(nullif(utm_source, ''), nullif(ref, ''), '${UNKNOWN}')`;
  return {
    signups: `SELECT substr(created_at, 1, 10) AS day, ${source} AS source, COUNT(*) AS n FROM waitlist WHERE ${window} GROUP BY day, source ORDER BY day, n DESC, source`,
    webinar: `SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS n FROM webinar_availability WHERE ${window} GROUP BY day ORDER BY day`,
  };
}

export function report(query, range) {
  const sql = attributionSql(range);
  const signups = query(sql.signups).map(({ day, source, n }) => ({ day, source, n }));
  const webinar = query(sql.webinar).map(({ day, n }) => ({ day, n }));
  const of = signups.reduce((sum, row) => sum + row.n, 0);
  const n = signups.filter((row) => row.source === UNKNOWN).reduce((sum, row) => sum + row.n, 0);
  return { from: range.from, to: range.to, signups, webinar, unknown: { n, of, pct: of ? Math.round((n / of) * 100) : 0 } };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    const [from, to] = process.argv.slice(2);
    process.stdout.write(`${JSON.stringify(report((sql) => d1Query(process.env, sql), { from, to }), null, 2)}\n`);
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exit(1);
  }
}
