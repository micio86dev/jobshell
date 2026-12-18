// Read-only helper for the maintainer scripts: runs one fixed query on the production D1 database
// through wrangler, so access needs the maintainer's own Cloudflare token.
import { execFileSync } from 'node:child_process';

export function d1Query(env, sql) {
  if (!env.D1_DATABASE_NAME) throw new Error('set D1_DATABASE_NAME');
  const out = execFileSync('wrangler', ['d1', 'execute', env.D1_DATABASE_NAME, '--remote', '--json', '--command', sql], {
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  });
  return JSON.parse(out)[0].results;
}
