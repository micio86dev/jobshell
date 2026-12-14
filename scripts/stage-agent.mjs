#!/usr/bin/env node
// Puts what an installed app needs next to the desktop crate: the job agent with its production
// dependencies, and the Node that runs this script. `tauri.bundle.conf.json` packs that folder into
// the installers; `smoke-agent.mjs` checks it, staged or installed.
import { spawnSync } from 'node:child_process';
import { copyFile, cp, mkdir, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const source = join(root, 'poc', 'job-agent');
const target = join(root, 'poc', 'session-poc', 'app', 'bundle');
const agent = join(target, 'agent');
const runtime = join(target, 'runtime');
const windows = process.platform === 'win32';

await rm(target, { recursive: true, force: true });
await mkdir(agent, { recursive: true });
await mkdir(runtime, { recursive: true });

for (const entry of ['src', 'extension', 'package.json', 'pnpm-lock.yaml', 'profile.example.json', 'leads.example.json']) {
  await cp(join(source, entry), join(agent, entry), { recursive: true });
}

// Hoisted, so the folder holds real files: an installer does not carry pnpm's links.
const install = spawnSync('pnpm', ['install', '--prod', '--no-optional', '--frozen-lockfile', '--ignore-scripts', '--ignore-workspace', '--config.node-linker=hoisted'], {
  cwd: agent,
  stdio: 'inherit',
  shell: windows,
});
if (install.status !== 0) throw new Error('the agent dependencies could not be installed');

const node = join(runtime, windows ? 'node.exe' : 'node');
await copyFile(process.execPath, node);
// Node's licence travels with its binary: next to it on Windows, one folder up elsewhere.
const licence = [join(dirname(process.execPath), 'LICENSE'), join(dirname(process.execPath), '..', 'LICENSE')].find(existsSync);
if (licence === undefined) throw new Error('the Node licence was not found: stage with an official Node build');
await copyFile(licence, join(runtime, 'LICENSE'));

console.log(`staged the agent and Node ${process.version} in ${target}`);
