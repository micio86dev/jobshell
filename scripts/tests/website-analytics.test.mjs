import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (path) => readFile(new URL(`../../website/${path}`, import.meta.url), 'utf8');

test('the CSP allows only the Cloudflare Web Analytics origins on top of the existing policy', async () => {
  const policy = (await read('_headers')).match(/Content-Security-Policy: (.*)/)?.[1];
  assert.deepEqual(policy?.split('; ').sort(), [
    "base-uri 'none'",
    "connect-src 'self' https://cloudflareinsights.com",
    "default-src 'self'",
    "form-action 'none'",
    "frame-ancestors 'none'",
    "img-src 'self' data:",
    "script-src 'self' https://static.cloudflareinsights.com",
    "style-src 'self' 'unsafe-inline'",
  ]);
});

test('the privacy page discloses Cloudflare Web Analytics in every language', async () => {
  const page = await read('privacy.html');
  const dictionaries = await read('i18n-extra.js');
  for (const key of ['priv.d.a', 'priv.p.7']) {
    assert.match(page, new RegExp(`data-i18n="${key}">[^<]*Cloudflare Web Analytics`));
    assert.equal(dictionaries.match(new RegExp(`"${key}": "[^"]*Cloudflare Web Analytics`, 'g'))?.length, 3);
  }
  assert.doesNotMatch(page + dictionaries, /strumenti di statistica|analytics or advertising|herramientas de estadísticas/);
});
