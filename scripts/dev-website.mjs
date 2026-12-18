#!/usr/bin/env node
// Local preview of the site with the waitlist API in demo mode (in-memory, no services, no keys).
// Usage: node scripts/dev-website.mjs [port] [--seed-adherents N]   (builds first, then serves
// build/website). The seed fills the in-memory waitlist to preview the webinar form; local only.
// It mimics Cloudflare Pages: directory index files, /app -> /app/, and the /api functions.
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { join, extname, dirname, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleJoin, handleStats, storeFor } from '../functions/_lib/waitlist.js';
import { handleWebinarGet, handleWebinarPost } from '../functions/_lib/webinar.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const site = join(root, 'build', 'website');
const args = process.argv.slice(2);
const seedAt = args.indexOf('--seed-adherents');
const seed = seedAt === -1 ? 0 : Number(args.splice(seedAt, 2)[1]);
const port = Number(args[0] ?? 8788);
for (let i = 0; i < seed; i++) {
  await storeFor({}).add({ name: `Test ${i}`, email: `test${i}@example.invalid`, role: 'developer', city: '', interests: [], publicListing: false });
}
execFileSync('node', [join(root, 'scripts/build-website.mjs')], { stdio: 'inherit' });

const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.ico': 'image/x-icon' };

async function readBody(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  return Buffer.concat(chunks);
}

createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  try {
    if (url.pathname === '/api/waitlist' && req.method === 'POST') {
      const request = new Request(url, { method: 'POST', headers: { ...req.headers, 'cf-connecting-ip': req.socket.remoteAddress ?? 'local' }, body: await readBody(req) });
      return send(res, await handleJoin(request, {}));
    }
    if (url.pathname === '/api/waitlist/stats' && req.method === 'GET') return send(res, await handleStats({}));
    if (url.pathname === '/api/webinar' && req.method === 'GET') return send(res, await handleWebinarGet({}));
    if (url.pathname === '/api/webinar' && req.method === 'POST') {
      const request = new Request(url, { method: 'POST', headers: { ...req.headers, 'cf-connecting-ip': req.socket.remoteAddress ?? 'local' }, body: await readBody(req) });
      return send(res, await handleWebinarPost(request, {}));
    }

    let path = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, '');
    let file = join(site, path);
    const info = await stat(file).catch(() => null);
    if (info?.isDirectory()) {
      if (!url.pathname.endsWith('/')) { res.writeHead(308, { location: `${url.pathname}/` }); return res.end(); }
      file = join(file, 'index.html');
    }
    const body = await readFile(file);
    const csp = (await readFile(join(root, 'website/_headers'), 'utf8')).match(/Content-Security-Policy: (.*)/)?.[1];
    res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream', 'content-security-policy': csp ?? '' });
    res.end(body);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('Not found');
  }
}).listen(port, () => console.log(`Jobshell site (demo mode) on http://localhost:${port}`));

async function send(res, response) {
  res.writeHead(response.status, Object.fromEntries(response.headers));
  res.end(Buffer.from(await response.arrayBuffer()));
}
