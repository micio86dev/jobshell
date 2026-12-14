#!/usr/bin/env node
// Runs the packaged agent with the packaged Node, offline and with an empty user folder.
// Usage: node scripts/smoke-agent.mjs <folder that holds `agent` and `runtime`>
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const bundle = resolve(process.argv[2] ?? 'poc/session-poc/app/bundle');
const agent = join(bundle, 'agent');
const node = join(bundle, 'runtime', process.platform === 'win32' ? 'node.exe' : 'node');
const home = mkdtempSync(join(tmpdir(), 'jobshell-smoke-'));
const env = { PATH: '', HOME: home, USERPROFILE: home, SystemRoot: process.env['SystemRoot'] ?? '', TEMP: home, TMP: home, TMPDIR: home };

const run = (args, input = '') => {
  const result = spawnSync(node, args, { cwd: agent, env, input, encoding: 'utf8', timeout: 60_000 });
  assert.equal(result.status, 0, `${args.join(' ')}: ${result.error?.message ?? result.stderr}`);
  return result.stdout;
};

// A one-page PDF written here, so the PDF reader is exercised with its packaged dependency.
const pdf = () => {
  const stream = 'BT /F1 12 Tf 72 720 Td (Jobshell smoke) Tj ET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let body = '%PDF-1.4\n';
  const offsets = objects.map((object, index) => {
    const offset = body.length;
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const start = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}`;
  return `${body}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`;
};

try {
  assert.match(run(['src/pdf-text-cli.ts'], pdf()), /Jobshell smoke/);
  assert.match(run(['src/validate-profile-cli.ts'], readFileSync(join(agent, 'profile.example.json'), 'utf8')), /"ok":true/);
  JSON.parse(run(['src/source-settings-cli.ts', 'list', '--json']));
  // Loads the whole lead pipeline and its imports; without a profile it stops before any request.
  const leads = spawnSync(node, ['src/leads/cli.ts'], { cwd: agent, env, encoding: 'utf8', timeout: 60_000 });
  assert.doesNotMatch(leads.stderr, /ERR_MODULE_NOT_FOUND|SyntaxError/, leads.stderr);
  // The browser downloader and its dependencies are packaged: asked without a folder, it refuses.
  const browser = spawnSync(node, ['src/browser-cli.ts'], { cwd: agent, env, encoding: 'utf8', timeout: 60_000 });
  assert.equal(browser.status, 2, browser.stderr);
  assert.match(browser.stderr, /--dir <folder> is required/);
  console.log(`smoke ok: ${bundle}`);
} finally {
  rmSync(home, { recursive: true, force: true });
}
