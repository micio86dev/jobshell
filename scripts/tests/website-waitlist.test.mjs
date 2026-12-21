import test from 'node:test';
import assert from 'node:assert/strict';
import { handleJoin, handleStats, validate, initials, resetRateLimit, createMemoryStore } from '../../functions/_lib/waitlist.js';

const valid = { name: 'Mario Rossi', email: 'Mario@Example.com', role: 'developer', city: 'Roma', interests: ['ai', 'bogus'], consent: true };
const post = (body, headers = {}) =>
  new Request('https://jobshell.dev/api/waitlist', { method: 'POST', body: JSON.stringify(body), headers: { origin: 'https://jobshell.dev', 'cf-connecting-ip': '1.1.1.1', ...headers } });

test.beforeEach(() => resetRateLimit());

test('validate normalizes and rejects bad input', () => {
  const ok = validate(valid);
  assert.equal(ok.ok, true);
  assert.equal(ok.value.email, 'mario@example.com');
  assert.deepEqual(ok.value.interests, ['ai']);
  assert.deepEqual(validate({ ...valid, email: 'nope' }).fields, { email: 'invalid' });
  assert.deepEqual(validate({ ...valid, consent: false }).fields, { consent: 'required' });
  assert.deepEqual(validate({ ...valid, role: 'x' }).fields, { role: 'required' });
});

test('initials never expose the full name', () => {
  assert.equal(initials('Mario Rossi'), 'MR');
  assert.equal(initials('anna'), 'A');
});

test('join stores, counts, and never leaks the email', async () => {
  const before = await (await handleStats({})).json();
  const res = await handleJoin(post({ ...valid, publicListing: true, email: `a${Date.now()}@x.it` }), {});
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.stats.total, before.total + 1);
  assert.equal(body.stats.demo, true);
  assert.equal(body.stats.latest[0].initials, 'MR');
  assert.equal(JSON.stringify(body).includes('@'), false);
});

test('duplicate email gets 409', async () => {
  const email = `dup${Date.now()}@x.it`;
  assert.equal((await handleJoin(post({ ...valid, email }), {})).status, 200);
  const again = await handleJoin(post({ ...valid, email: email.toUpperCase() }), {});
  assert.equal(again.status, 409);
  assert.deepEqual(await again.json(), { error: 'duplicate' });
});

test('invalid email gets 400 with the field', async () => {
  const res = await handleJoin(post({ ...valid, email: 'bad' }), {});
  assert.equal(res.status, 400);
  assert.deepEqual((await res.json()).fields, { email: 'invalid' });
});

test('honeypot looks like success but stores nothing', async () => {
  const before = (await (await handleStats({})).json()).total;
  const res = await handleJoin(post({ ...valid, email: 'bot@x.it', website: 'http://spam' }), {});
  assert.equal(res.status, 200);
  assert.equal((await (await handleStats({})).json()).total, before);
});

test('cross-origin posts are refused and the rate limit kicks in', async () => {
  assert.equal((await handleJoin(post(valid, { origin: 'https://evil.example' }), {})).status, 403);
  let last;
  for (let i = 0; i < 6; i++) last = await handleJoin(post({ ...valid, email: `r${i}${Date.now()}@x.it` }), {});
  assert.equal(last.status, 429);
});

test('a malformed Origin header gets 403, not a crash', async () => {
  assert.equal((await handleJoin(post(valid, { origin: 'null' }), {})).status, 403);
});

test('oversized bodies get 413 too_large', async () => {
  const res = await handleJoin(post({ ...valid, name: 'A'.repeat(5000), email: `big${Date.now()}@x.it` }), {});
  assert.equal(res.status, 413);
  assert.deepEqual(await res.json(), { error: 'too_large' });
});

test('D1 store maps duplicates and builds stats without emails', async () => {
  const calls = [];
  const db = {
    prepare(sql) {
      calls.push(sql);
      return {
        bind() { return this; },
        async run() { return { meta: { changes: 0 } }; },
        async first() { return { n: 3 }; },
        async all() { return { results: sql.includes('GROUP BY') ? [{ role: 'developer', n: 3 }] : [{ name: 'Luca Bianchi', role: 'developer', city: '' }] }; },
      };
    },
  };
  assert.equal((await handleJoin(post(valid), { DB: db })).status, 409);
  const stats = await (await handleStats({ DB: db })).json();
  assert.equal(stats.demo, false);
  assert.equal(stats.total, 3);
  assert.equal(stats.byRole.developer, 3);
  assert.equal(stats.latest[0].initials, 'LB');
  assert.ok(!calls.some((s) => /SELECT[^;]*email/i.test(s)));
});

test('memory store is isolated per instance', async () => {
  const a = createMemoryStore();
  await a.add({ name: 'A B', email: 'a@b.it', role: 'other', city: '', interests: [], createdAt: '' });
  assert.equal((await createMemoryStore().stats()).total, 0);
});

test('the public counter lists only people who opted in, and still counts everyone', async () => {
  const env = {};
  const private1 = await handleJoin(post({ ...valid, email: 'private@example.com', name: 'Paola Neri' }), env);
  assert.equal(private1.status, 200);
  const body = await (await handleJoin(post({ ...valid, email: 'public@example.com', name: 'Carlo Verdi', publicListing: true }), env)).json();
  const listed = body.stats.latest.map((entry) => entry.initials);
  assert.ok(listed.includes('CV'));
  assert.ok(!listed.includes('PN'));
  const after = await (await handleStats(env)).json();
  assert.equal(after.total, body.stats.total);
  assert.ok(after.total > after.latest.length);
});

test('the public listing is off unless it is exactly true', () => {
  assert.equal(validate(valid).value.publicListing, false);
  assert.equal(validate({ ...valid, publicListing: 'yes' }).value.publicListing, false);
  assert.equal(validate({ ...valid, publicListing: true }).value.publicListing, true);
});

test('D1 keeps the consent version and the listing choice with the entry', async () => {
  const bound = [];
  const db = {
    prepare(sql) {
      return {
        bind(...args) { bound.push({ sql, args }); return this; },
        async run() { return { meta: { changes: 1 } }; },
        async first() { return { n: 1 }; },
        async all() { return { results: [] }; },
      };
    },
  };
  assert.equal((await handleJoin(post({ ...valid, publicListing: true }), { DB: db })).status, 200);
  const insert = bound.find((b) => b.sql.startsWith('INSERT'));
  assert.match(insert.sql, /public_listing, consent_version/);
  assert.equal(insert.args[6], 1);
  assert.match(insert.args[7], /^\d{4}-\d{2}-\d{2}(\.\d+)?$/);
  const latest = bound.find((b) => /ORDER BY id DESC/.test(b.sql));
  assert.match(latest.sql, /WHERE public_listing = 1/);
});

test('the campaign source is kept, cleaned, and never returned by the public stats', async () => {
  const ok = validate({ ...valid, utmSource: 'reddit', utmMedium: 'post', utmCampaign: 'dic-2026', ref: 'ana' });
  assert.deepEqual([ok.value.utmSource, ok.value.utmMedium, ok.value.utmCampaign, ok.value.ref], ['reddit', 'post', 'dic-2026', 'ana']);
  const dirty = validate({ ...valid, utmSource: '<script>x</script>', ref: 'a'.repeat(300), utmMedium: 42 });
  assert.equal(dirty.value.utmSource, 'scriptxscript');
  assert.equal(dirty.value.ref.length, 100);
  assert.equal(dirty.value.utmMedium, '');
  assert.equal(validate(valid).value.utmCampaign, '');
  const body = await (await handleJoin(post({ ...valid, email: 'src@example.com', utmSource: 'reddit' }), {})).json();
  assert.ok(!JSON.stringify(body).includes('reddit'));
});

test('D1 stores the source columns with the entry', async () => {
  const bound = [];
  const db = { prepare(sql) { return { bind(...a) { bound.push({ sql, a }); return this; }, async run() { return { meta: { changes: 1 } }; }, async first() { return { n: 1 }; }, async all() { return { results: [] }; } }; } };
  await handleJoin(post({ ...valid, utmSource: 'reddit', utmMedium: 'post', utmCampaign: 'dic', ref: 'ana' }), { DB: db });
  const insert = bound.find((b) => b.sql.startsWith('INSERT'));
  assert.match(insert.sql, /consent_version, utm_source, utm_medium, utm_campaign, ref, /);
  assert.deepEqual(insert.a.slice(8, 12), ['reddit', 'post', 'dic', 'ana']);
});

test('the first touch is allowlisted and capped: no markup, no full referrer, no path query, no odd timestamp', () => {
  const NOW = Date.parse('2026-12-21T10:00:00.000Z');
  const ok = validate({
    ...valid,
    utmSource: '<b>linkedin</b>', utmMedium: 'organic_social', utmCampaign: 'x'.repeat(300), utmContent: 'post 1; DROP',
    ref: 'share', referrerHost: 'WWW.LinkedIn.com/feed?token=secret', landingPath: '/?a=1', firstTouchAt: 'yesterday',
  }, NOW);
  assert.equal(ok.ok, true);
  const v = ok.value;
  assert.equal(v.utmSource, 'blinkedinb');
  assert.equal(v.utmCampaign.length, 100);
  assert.equal(v.utmContent, 'post 1 DROP');
  assert.equal(v.referrerHost, '');
  assert.equal(v.landingPath, '');
  assert.equal(v.firstTouchAt, '2026-12-21T10:00:00.000Z');
});

test('a plausible first touch is kept and an implausible time is replaced by the request time', () => {
  const NOW = Date.parse('2026-12-21T10:00:00.000Z');
  const keep = (at) => validate({ ...valid, landingPath: '/privacy.html', firstTouchAt: at }, NOW).value;
  assert.equal(keep('2026-12-21T09:30:00.000Z').firstTouchAt, '2026-12-21T09:30:00.000Z');
  assert.equal(keep('2026-12-21T09:30:00.000Z').landingPath, '/privacy.html');
  assert.equal(keep('2026-12-19T09:30:00.000Z').firstTouchAt, '2026-12-21T10:00:00.000Z');
  assert.equal(keep('2027-01-01T00:00:00.000Z').firstTouchAt, '2026-12-21T10:00:00.000Z');
  assert.equal(validate(valid, NOW).value.referrerHost, '');
});
