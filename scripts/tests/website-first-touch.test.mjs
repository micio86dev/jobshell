import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { createD1Store, handleJoin, handleStats, resetRateLimit } from '../../functions/_lib/waitlist.js';
import { createD1WebinarStore, handleWebinarPost } from '../../functions/_lib/webinar.js';
import { SLOTS } from '../../functions/_lib/webinar-slots.js';
import { rights } from '../gdpr.mjs';
import { attributionSql, report } from '../attribution-report.mjs';

const root = new URL('../../', import.meta.url);

async function database() {
  const db = new DatabaseSync(':memory:');
  for (const name of (await readdir(new URL('migrations/', root))).sort()) {
    db.exec(await readFile(new URL(`migrations/${name}`, root), 'utf8'));
  }
  return db;
}
// The D1 shape the Pages functions use: `?N` placeholders become named parameters, so a value
// used twice in one statement (as created_at and updated_at are) binds correctly.
const d1 = (db) => ({
  prepare: (sql) => {
    const statement = db.prepare(sql.replace(/\?(\d+)/g, '$$p$1'));
    const named = (args) => Object.fromEntries(args.map((value, i) => [`$p${i + 1}`, value]));
    return {
      bind: (...args) => ({
        run: async () => ({ meta: { changes: statement.run(named(args)).changes } }),
        first: async () => statement.get(named(args)),
        all: async () => ({ results: statement.all(named(args)) }),
      }),
      first: async () => statement.get(),
      all: async () => ({ results: statement.all() }),
    };
  },
});
const NOW = Date.parse('2026-12-21T10:00:00.000Z');
const touch = {
  utmSource: 'linkedin', utmMedium: 'organic_social', utmCampaign: 'jobshell_100_compleanno_23dic', utmContent: 'post1',
  ref: 'share', referrerHost: 'www.linkedin.com', landingPath: '/', firstTouchAt: '2026-12-21T09:59:00.000Z',
};
const join = { name: 'Mario Rossi', role: 'developer', city: '', interests: [], consent: true };
const post = (url, body) =>
  new Request(url, { method: 'POST', body: JSON.stringify(body), headers: { origin: 'https://jobshell.dev', 'cf-connecting-ip': '3.3.3.3' } });

test.beforeEach(() => resetRateLimit());

test('a sign-up stores the first touch, nothing more, and the public counter does not change', async () => {
  const db = await database();
  const env = { DB: d1(db) };
  const before = await (await handleStats(env)).json();
  const res = await handleJoin(post('https://jobshell.dev/api/waitlist', { ...join, email: 'a@example.com', ...touch, referrer: 'https://www.linkedin.com/feed?token=secret', ip: '9.9.9.9' }), env, NOW);
  assert.equal(res.status, 200);
  const row = db.prepare('SELECT * FROM waitlist').get();
  assert.deepEqual(
    [row.utm_source, row.utm_medium, row.utm_campaign, row.utm_content, row.ref, row.referrer_host, row.landing_path, row.first_touch_at],
    ['linkedin', 'organic_social', 'jobshell_100_compleanno_23dic', 'post1', 'share', 'www.linkedin.com', '/', '2026-12-21T09:59:00.000Z'],
  );
  assert.ok(!JSON.stringify(row).includes('secret'));
  assert.ok(!JSON.stringify(row).includes('9.9.9.9'));
  const after = await (await handleStats(env)).json();
  assert.deepEqual(Object.keys(after), Object.keys(before));
  assert.equal(after.total, before.total + 1);
  assert.ok(!JSON.stringify(after).includes('linkedin'));
});

test('a sign-up with no source is stored as unknown or direct, with the arrival time of the request', async () => {
  const db = await database();
  await handleJoin(post('https://jobshell.dev/api/waitlist', { ...join, email: 'b@example.com' }), { DB: d1(db) }, NOW);
  const row = db.prepare('SELECT * FROM waitlist').get();
  assert.deepEqual([row.utm_source, row.utm_content, row.ref, row.referrer_host, row.landing_path], ['', '', '', '', '']);
  assert.equal(row.first_touch_at, '2026-12-21T10:00:00.000Z');
});

test('the webinar answer keeps the first touch of the first answer, a later answer does not overwrite it', async () => {
  const db = await database();
  const env = { DB: d1(db) };
  const waitlist = createD1Store(env.DB);
  await waitlist.add({ ...join, email: 'm@example.com', createdAt: '2026-12-20T10:00:00.000Z' });
  const [first, second] = SLOTS.map((s) => s.id);
  const send = (slots, extra) =>
    handleWebinarPost(post('https://jobshell.dev/api/webinar', { email: 'm@example.com', slots, consent: true, ...extra }), env, {
      waitlist: { stats: async () => ({ total: 100 }), roleFor: async () => 'developer' },
      store: createD1WebinarStore(env.DB), now: NOW, log() {},
    });
  assert.equal((await send([first], touch)).status, 200);
  assert.equal((await send([second], { utmSource: 'youtube', referrerHost: 'www.youtube.com' })).status, 200);
  const row = db.prepare('SELECT * FROM webinar_availability').get();
  assert.deepEqual([row.utm_source, row.referrer_host, row.landing_path, row.first_touch_at], ['linkedin', 'www.linkedin.com', '/', '2026-12-21T09:59:00.000Z']);
  assert.equal(row.slots, JSON.stringify([second]));
});

test('the rights export carries the source fields and erasure removes them with the record', async () => {
  const db = await database();
  const env = { DB: d1(db) };
  await handleJoin(post('https://jobshell.dev/api/waitlist', { ...join, email: 'me@example.com', ...touch }), env, NOW);
  await createD1WebinarStore(env.DB).upsert({ email: 'me@example.com', slots: ['x'], note: '', now: '2026-12-21T10:00:00.000Z', ...touch, firstTouchAt: touch.firstTouchAt });
  const exec = (sql) => db.prepare(sql).all();
  const data = rights('export', 'me@example.com', exec);
  assert.equal(data.waitlist[0].referrer_host, 'www.linkedin.com');
  assert.equal(data.waitlist[0].first_touch_at, touch.firstTouchAt);
  assert.equal(data.webinar[0].utm_source, 'linkedin');
  assert.equal(data.webinar[0].landing_path, '/');
  rights('delete', 'me@example.com', exec);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM waitlist').get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM webinar_availability').get().n, 0);
});

test('the retention purge removes the source with the record', async () => {
  const db = await database();
  db.prepare("INSERT INTO waitlist (name, email, role, created_at, utm_source, referrer_host) VALUES ('N', 'old@example.com', 'other', '2020-01-01T00:00:00.000Z', 'x', 'y.example')").run();
  db.exec(await readFile(new URL('scripts/sql/purge-waitlist.sql', root), 'utf8'));
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM waitlist').get().n, 0);
});

test('the migration adds empty columns to existing sign-ups and answers', async () => {
  const db = new DatabaseSync(':memory:');
  const names = (await readdir(new URL('migrations/', root))).sort().filter((n) => n < '0007');
  for (const name of names) db.exec(await readFile(new URL(`migrations/${name}`, root), 'utf8'));
  db.prepare("INSERT INTO waitlist (name, email, role, created_at) VALUES ('N', 'e@example.com', 'other', '2026-12-01T00:00:00.000Z')").run();
  db.prepare("INSERT INTO webinar_availability (email, slots, consent_version, consent_at, created_at, updated_at) VALUES ('e@example.com', '[]', 'v', 'a', 'a', 'a')").run();
  db.exec(await readFile(new URL('migrations/0007_first_touch.sql', root), 'utf8'));
  const w = db.prepare('SELECT utm_content, referrer_host, landing_path, first_touch_at FROM waitlist').get();
  assert.deepEqual({ ...w }, { utm_content: '', referrer_host: '', landing_path: '', first_touch_at: '' });
  const a = db.prepare('SELECT utm_source, utm_content, ref, referrer_host, landing_path, first_touch_at FROM webinar_availability').get();
  assert.deepEqual({ ...a }, { utm_source: '', utm_content: '', ref: '', referrer_host: '', landing_path: '', first_touch_at: '' });
});

test('the attribution report is counts by day and source only, with the unknown share', async () => {
  const db = await database();
  const add = (email, at, source, ref = '') =>
    db.prepare("INSERT INTO waitlist (name, email, role, created_at, utm_source, ref) VALUES ('N', ?, 'other', ?, ?, ?)").run(email, at, source, ref);
  add('1@example.com', '2026-12-15T08:00:00.000Z', 'linkedin');
  add('2@example.com', '2026-12-15T09:00:00.000Z', 'linkedin');
  add('3@example.com', '2026-12-15T10:00:00.000Z', '');
  add('4@example.com', '2026-12-16T10:00:00.000Z', '', 'share');
  add('5@example.com', '2026-12-22T10:00:00.000Z', 'tiktok');
  db.prepare("INSERT INTO webinar_availability (email, slots, consent_version, consent_at, created_at, updated_at) VALUES ('1@example.com', '[]', 'v', 'a', '2026-12-16T11:00:00.000Z', 'a')").run();
  const out = report((sql) => db.prepare(sql).all(), { from: '2026-12-15', to: '2026-12-21' });
  assert.deepEqual(out.signups, [
    { day: '2026-12-15', source: 'linkedin', n: 2 },
    { day: '2026-12-15', source: 'direct/unknown', n: 1 },
    { day: '2026-12-16', source: 'share', n: 1 },
  ]);
  assert.deepEqual(out.webinar, [{ day: '2026-12-16', n: 1 }]);
  assert.deepEqual(out.unknown, { n: 1, of: 4, pct: 25 });
  assert.ok(!JSON.stringify(out).includes('@'));
  assert.match(attributionSql({ from: '2026-12-15', to: '2026-12-21' }).signups, /2026-12-15/);
  assert.throws(() => report(() => [], { from: "x'; DROP", to: '2026-12-21' }));
});
