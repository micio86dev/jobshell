#!/usr/bin/env node
// Downloads the pinned browser with the packaged Node and agent, then starts it headless.
// Usage: node scripts/check-browser.mjs <folder that holds `agent` and `runtime`>   (needs network)
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const bundle = resolve(process.argv[2] ?? 'poc/session-poc/app/bundle');
const node = join(bundle, 'runtime', process.platform === 'win32' ? 'node.exe' : 'node');
const dir = mkdtempSync(join(tmpdir(), 'jobshell-browser-'));
const found = spawnSync(node, ['src/browser-cli.ts', '--dir', dir], { cwd: join(bundle, 'agent'), encoding: 'utf8', timeout: 600_000 });
assert.equal(found.status, 0, found.stderr);
const chrome = found.stdout.trim();
const page = spawnSync(chrome, ['--headless=new', '--no-sandbox', `--user-data-dir=${join(dir, 'profile')}`, '--dump-dom', 'data:text/html,jobshell-browser'], { encoding: 'utf8', timeout: 120_000 });
assert.equal(page.status, 0, page.error?.message ?? page.stderr);
assert.match(page.stdout, /jobshell-browser/);
console.log(`browser ok: ${chrome}`);
