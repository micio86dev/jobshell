import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { CONSENT_VERSION as waitlistVersion } from '../../functions/_lib/waitlist.js';
import { CONSENT_VERSION as webinarVersion } from '../../functions/_lib/webinar.js';

const read = (p) => readFile(new URL(`../../${p}`, import.meta.url), 'utf8');
const dictionaries = async () => {
  const context = { window: {} };
  vm.runInNewContext(await read('website/i18n-extra.js'), context);
  return context.window.JOBSHELL_I18N_EXTRA;
};
const LANGS = ['it', 'en', 'es'];

test('the consent version and the date of the notice are the same everywhere', async () => {
  assert.equal(waitlistVersion, '2026-12-21.1');
  assert.equal(webinarVersion, waitlistVersion);
  const d = await dictionaries();
  for (const lang of LANGS) assert.ok(d[lang]['priv.updated'].includes(waitlistVersion), lang);
  assert.match(d.it['priv.updated'], /21 dicembre 2026/);
  assert.match(d.en['priv.updated'], /21 December 2026/);
  assert.match(d.es['priv.updated'], /21 de diciembre de 2026/);
  assert.match(await read('website/privacy.html'), /21 dicembre 2026 \(versione del consenso 2026-12-21\.1\)/);
});

test('the notice lists the source data, says what is never kept, and no longer says it does not identify you', async () => {
  const d = await dictionaries();
  const never = { it: /indirizzo IP[^.]*impronte/, en: /IP address[^.]*fingerprint/, es: /dirección IP[^.]*huellas/ };
  const domain = { it: /dominio/, en: /domain/, es: /dominio/ };
  for (const lang of LANGS) {
    for (const key of ['priv.d.p']) {
      const text = d[lang][key];
      for (const label of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'ref']) assert.ok(text.includes(label), `${lang} ${label}`);
      assert.match(text, domain[lang], lang);
      assert.match(text, never[lang], lang);
      assert.doesNotMatch(text, /non ti identificano|do not identify you|no te identifican/, lang);
    }
    assert.match(d[lang]['priv.d.w'], /utm|source|fuente|fonte/i, lang);
    assert.match(d[lang]['priv.p.5'], /utm_content/, lang);
    assert.match(d[lang]['priv.k.p'], /(fonte|source|fuente)/i, lang);
  }
});

test('the Cloudflare statistics line says the address sent includes what follows the question mark', async () => {
  const d = await dictionaries();
  assert.match(d.it['priv.d.a'], /punto interrogativo/);
  assert.match(d.en['priv.d.a'], /question mark/);
  assert.match(d.es['priv.d.a'], /signo de interrogación/);
});

test('every item the site stores or loads is in a table with provider, purpose, duration and basis, in every language', async () => {
  const html = await read('website/privacy.html');
  const d = await dictionaries();
  assert.match(html, /<table[\s\S]*<\/table>/);
  const keys = [...html.matchAll(/data-i18n="(priv\.e\.t\.[^"]+)"/g)].map((m) => m[1]);
  assert.equal(keys.filter((k) => /\.r\d+c1$/.test(k)).length, 4);
  for (const key of keys) for (const lang of LANGS) assert.ok(d[lang][key], `${lang} ${key}`);
  for (const lang of LANGS) {
    const table = keys.map((k) => d[lang][k]).join(' | ');
    for (const needle of ['jobshell.analytics', 'jobshell.analytics.probe', 'Cloudflare Web Analytics', 'NEL', '7']) assert.ok(table.includes(needle), `${lang} ${needle}`);
    assert.ok(table.includes('art. 6.1.f') || table.includes('6.1.f'), lang);
  }
  assert.match(d.it['priv.e.t.r1c5'], /22\.2 LSSI/);
  assert.match(d.it['priv.r.p'], /rapporti tecnici sugli errori di rete/);
});

test('the storage paragraph discloses the momentary probe and the withdrawal path', async () => {
  const d = await dictionaries();
  assert.match(d.it['priv.e.p'], /prova/);
  assert.match(d.it['priv.e.p'], /Preferenze statistiche/);
  assert.match(d.en['priv.e.p'], /test/);
  assert.match(d.es['priv.e.p'], /prueba/);
  assert.doesNotMatch(d.it['priv.e.p'], /solo la disattivazione/);
});

test('no copy of the notice or of the statistics dialog uses a dash as punctuation', async () => {
  const d = await dictionaries();
  for (const lang of LANGS) for (const [key, value] of Object.entries(d[lang])) if (key.startsWith('priv.')) assert.doesNotMatch(value, /—|–/, `${lang} ${key}`);
  assert.doesNotMatch(await read('website/consent.js'), /—|–/);
  assert.doesNotMatch(await read('website/privacy.html'), /—|–/);
});

test('the sentence about network error reports sits between two full stops, in every language', async () => {
  const d = await dictionaries();
  const html = await read('website/privacy.html');
  for (const lang of LANGS) assert.doesNotMatch(d[lang]['priv.r.p'], /\.\.|\) [A-Z]/, lang);
  assert.doesNotMatch(html, /\.\. /);
  assert.match(d.it['priv.r.p'], /standard\)\. Come ogni servizio di hosting[^.]*dell'archiviazione\. Quando scarichi/);
});
