#!/usr/bin/env node
// Builds the download site into build/website. The app version is read from the desktop app's
// Tauri configuration, so the site always names the version it was deployed with. The source in
// website/ keeps the __VERSION__ placeholder and is never edited by hand for a release.
import { existsSync } from 'node:fs';
import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const source = join(root, 'website');
const target = join(root, 'build', 'website');

const config = JSON.parse(await readFile(join(root, 'poc/session-poc/app/tauri.conf.json'), 'utf8'));
const version = String(config.version ?? '');
if (!/^\d+\.\d+\.\d+$/.test(version)) {
  throw new Error(`the app version must be MAJOR.MINOR.PATCH, found "${version}"`);
}

await rm(target, { recursive: true, force: true });
await mkdir(dirname(target), { recursive: true });
await cp(source, target, { recursive: true });

// Who runs the site (GDPR art. 13 and the Spanish LSSI art. 10) comes from the environment, never
// from the source, so staging and production can differ and a change needs no code edit.
// A local `.env.website` file is read when it exists; variables already set win over it.
const localEnv = process.env.JOBSHELL_ENV_FILE ?? join(root, '.env.website');
if (existsSync(localEnv)) process.loadEnvFile(localEnv);

const legal = {
  name: (process.env.JOBSHELL_CONTROLLER_NAME ?? '').trim(),
  address: (process.env.JOBSHELL_CONTROLLER_ADDRESS ?? '').trim(),
  email: (process.env.JOBSHELL_CONTACT_EMAIL ?? '').trim(),
  taxId: (process.env.JOBSHELL_CONTROLLER_TAX_ID ?? '').trim(),
};
const missing = [
  ['JOBSHELL_CONTROLLER_NAME', legal.name],
  ['JOBSHELL_CONTROLLER_ADDRESS', legal.address],
  ['JOBSHELL_CONTACT_EMAIL', legal.email],
].filter(([, value]) => value === '').map(([key]) => key);
if (missing.length > 0) {
  throw new Error(`the privacy notice needs ${missing.join(', ')}: set them (see website/legal.env.example)`);
}
// Plain addresses only: the value is written into HTML and into JavaScript string literals.
if (!/^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(legal.email)) {
  throw new Error('JOBSHELL_CONTACT_EMAIL is not an email address');
}

const escapeHtml = (value) =>
  value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');

const replacements = {
  __VERSION__: version,
  __CONTACT_HREF__: `mailto:${legal.email}`,
  __CONTACT_EMAIL__: escapeHtml(legal.email),
  __CONTROLLER_NAME__: escapeHtml(legal.name),
  __CONTROLLER_ADDRESS__: escapeHtml(legal.address),
  __CONTROLLER_TAX_ID__: escapeHtml(legal.taxId),
};

const textFiles = (await readdir(target, { recursive: true })).filter((name) => /\.(html|js|css)$/.test(name));
let replaced = 0;
for (const name of textFiles) {
  const path = join(target, name);
  const text = await readFile(path, 'utf8');
  // The tax id line exists only when a tax id is configured.
  let next = legal.taxId === ''
    ? text.replace(/<!--tax-id-->[\s\S]*?<!--\/tax-id-->/g, '')
    : text.replaceAll('<!--tax-id-->', '').replaceAll('<!--/tax-id-->', '');
  for (const [placeholder, value] of Object.entries(replacements)) {
    replaced += next.split(placeholder).length - 1;
    next = next.replaceAll(placeholder, () => value);
  }
  if (next !== text) await writeFile(path, next);
}

for (const name of textFiles) {
  const built = await readFile(join(target, name), 'utf8');
  const left = built.match(/__[A-Z_]{4,}__/);
  if (left) throw new Error(`a placeholder (${left[0]}) was left in ${name}`);
}
console.log(`website ${version}: ${replaced} placeholders in ${textFiles.length} files -> build/website`);
