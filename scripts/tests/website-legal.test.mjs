import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const root = new URL('../../', import.meta.url);
const build = (env) =>
  spawnSync(process.execPath, ['scripts/build-website.mjs'], {
    cwd: root,
    encoding: 'utf8',
    env: { PATH: process.env.PATH, JOBSHELL_ENV_FILE: '/nonexistent/.env.website', ...env },
  });
const page = (name) => readFileSync(new URL(`build/website/${name}`, root), 'utf8');
const identity = {
  JOBSHELL_CONTROLLER_NAME: 'Ana <b>& Co</b>',
  JOBSHELL_CONTROLLER_ADDRESS: 'Calle Uno 1, 35600 Town',
  JOBSHELL_CONTACT_EMAIL: 'privacy@example.com',
};

test('the privacy notice names who runs the site, escaped, with a working contact link', () => {
  const result = build(identity);
  assert.equal(result.status, 0, result.stderr);
  const html = page('privacy.html');
  assert.ok(html.includes('Ana &lt;b&gt;&amp; Co&lt;/b&gt;'));
  assert.ok(html.includes('Calle Uno 1, 35600 Town'));
  assert.ok(html.includes('<a href="mailto:privacy@example.com">privacy@example.com</a>'));
  assert.ok(!/__[A-Z_]{4,}__/.test(html));
  assert.ok(!html.includes('<!--tax-id-->'));
});

test('the tax id line appears only when a tax id is set', () => {
  assert.equal(build(identity).status, 0);
  assert.ok(!page('privacy.html').includes('NIF / P. IVA'));
  assert.equal(build({ ...identity, JOBSHELL_CONTROLLER_TAX_ID: 'X1234567Z' }).status, 0);
  assert.ok(page('privacy.html').includes('X1234567Z'));
});

test('the contact address also reaches the translated rights text', () => {
  assert.equal(build(identity).status, 0);
  assert.ok(page('i18n-extra.js').includes('mailto:privacy@example.com'));
});

test('a build without the controller details fails and says which variables are missing', () => {
  const result = build({ JOBSHELL_CONTACT_EMAIL: 'privacy@example.com' });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /JOBSHELL_CONTROLLER_NAME, JOBSHELL_CONTROLLER_ADDRESS/);
});

test('an email that is not an address is refused', () => {
  const result = build({ ...identity, JOBSHELL_CONTACT_EMAIL: 'not an email' });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /not an email address/);
});

test('an address with a backslash or a quote cannot reach the generated JavaScript', () => {
  for (const email of ['a\\b@example.com', "o'x@example.com", 'a"b@example.com', 'a&b@example.com']) {
    const result = build({ ...identity, JOBSHELL_CONTACT_EMAIL: email });
    assert.notEqual(result.status, 0, email);
  }
});

test('the contact email is excluded from Cloudflare obfuscation so it reads without JavaScript', () => {
  assert.equal(build(identity).status, 0);
  assert.ok(page('privacy.html').includes('<!--email_off--><a href="mailto:privacy@example.com">privacy@example.com</a><!--/email_off-->'));
});

test('every contact email link in the privacy page is excluded from Cloudflare obfuscation', () => {
  assert.equal(build(identity).status, 0);
  const html = page('privacy.html');
  const links = html.split('href="mailto:privacy@example.com"').length - 1;
  const guarded = html.split('<!--email_off--><a href="mailto:privacy@example.com">').length - 1;
  assert.ok(links >= 2);
  assert.equal(guarded, links);
});
