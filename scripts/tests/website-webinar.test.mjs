import test from 'node:test';
import assert from 'node:assert/strict';
import { resetRateLimit } from '../../functions/_lib/waitlist.js';
import { handleWebinarGet, handleWebinarPost, createMemoryWebinarStore, createD1WebinarStore } from '../../functions/_lib/webinar.js';
import { SLOTS } from '../../functions/_lib/webinar-slots.js';

const adherents = (total) => ({ async stats() { return { total }; } });
const deps = (total = 100) => ({ waitlist: adherents(total), store: createMemoryWebinarStore() });

const [FIRST, SECOND, THIRD] = SLOTS.map((s) => s.id);
const valid = {
  name: 'Mario Rossi', email: 'Mario@Example.com', role: 'developer',
  slots: [FIRST, SECOND], note: 'Meglio dopo le 18', consent: true,
};
const post = (body, headers = {}) =>
  new Request('https://jobshell.dev/api/webinar', {
    method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body),
    headers: { origin: 'https://jobshell.dev', 'cf-connecting-ip': '2.2.2.2', ...headers },
  });
const send = async (body, d, headers) => {
  const res = await handleWebinarPost(post(body, headers), {}, d);
  return { status: res.status, body: await res.json() };
};
const read = async (d) => (await handleWebinarGet({}, d)).json();
const count = (aggregate, id) => aggregate.slots.find((s) => s.id === id).count;

test.beforeEach(() => resetRateLimit());

test('the slots are the agreed ones, in Italian time, never ending after 21:30', () => {
  assert.equal(SLOTS.length, 12);
  assert.deepEqual([...new Set(SLOTS.map((s) => s.date))],
    ['2027-01-08', '2027-01-09', '2027-01-12', '2027-01-13', '2027-01-14', '2027-01-15']);
  for (const slot of SLOTS) {
    assert.ok(slot.date > '2027-01-07');
    assert.ok(slot.start >= '17:00' && slot.end <= '21:30');
  }
  assert.equal(new Set(SLOTS.map((s) => s.id)).size, 12);
});

test('below 100 adherents the webinar is closed and stores nothing', async () => {
  const d = deps(99);
  const view = await read(d);
  assert.equal(view.open, false);
  assert.equal(view.adherents, 99);
  const res = await send(valid, d);
  assert.equal(res.status, 403);
  assert.equal(res.body.error, 'closed');
  assert.equal((await d.store.aggregate()).responses, 0);
});

test('at 100 adherents it opens and a valid answer is counted', async () => {
  const d = deps(100);
  assert.equal((await read(d)).open, true);
  const res = await send(valid, d);
  assert.equal(res.status, 200);
  assert.equal(res.body.updated, false);
  assert.deepEqual(res.body.selected, [FIRST, SECOND]);
  const view = await read(d);
  assert.equal(view.timezone, 'Europe/Rome');
  assert.equal(view.responses, 1);
  assert.equal(count(view, FIRST), 1);
  assert.equal(count(view, THIRD), 0);
});

test('invalid input is refused with the failing fields', async () => {
  const d = deps();
  const fields = async (patch) => {
    const res = await send({ ...valid, ...patch }, d);
    assert.equal(res.status, 400);
    return res.body.fields;
  };
  assert.deepEqual(await fields({ email: 'nope' }), { email: 'invalid' });
  assert.deepEqual(await fields({ email: '' }), { email: 'required' });
  assert.deepEqual(await fields({ slots: [] }), { slots: 'required' });
  assert.deepEqual(await fields({ slots: ['2026-12-20-17'] }), { slots: 'required' });
  resetRateLimit();
  assert.deepEqual(await fields({ role: 'founder' }), { role: 'required' });
  assert.deepEqual(await fields({ consent: false }), { consent: 'required' });
  assert.equal((await read(d)).responses, 0);
});

test('name and note are optional', async () => {
  const d = deps();
  const res = await send({ email: 'a@b.it', role: 'security', slots: [THIRD], consent: true }, d);
  assert.equal(res.status, 200);
  assert.equal((await read(d)).responses, 1);
});

test('the same email updates its answer instead of counting twice', async () => {
  const d = deps();
  await send(valid, d);
  const res = await send({ ...valid, email: 'mario@example.com', slots: [THIRD, THIRD] }, d);
  assert.equal(res.body.updated, true);
  assert.deepEqual(res.body.selected, [THIRD]);
  const view = await read(d);
  assert.equal(view.responses, 1);
  assert.equal(count(view, FIRST), 0);
  assert.equal(count(view, THIRD), 1);
});

test('aggregates give counts and percentages, most requested first', async () => {
  const d = deps();
  await send({ ...valid, email: 'a@x.it', slots: [SECOND, THIRD] }, d);
  await send({ ...valid, email: 'b@x.it', slots: [SECOND] }, d);
  const view = await read(d);
  assert.equal(view.responses, 2);
  assert.deepEqual(view.slots.slice(0, 2).map((s) => [s.id, s.count, s.pct]), [[SECOND, 2, 100], [THIRD, 1, 50]]);
  assert.equal(view.slots.length, 12);
});

test('public responses never carry personal data', async () => {
  const d = deps();
  const res = await send(valid, d);
  for (const text of [JSON.stringify(res.body), JSON.stringify(await read(d))]) {
    assert.doesNotMatch(text, /mario|rossi|dopo le 18|example\.com|developer/i);
  }
});

test('bots, other origins, floods and bad bodies are stopped', async () => {
  const d = deps();
  const bot = await send({ ...valid, website: 'spam' }, d);
  assert.equal(bot.status, 200);
  assert.equal((await read(d)).responses, 0);
  assert.equal((await send(valid, d, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await send('{', d)).status, 400);
  assert.equal((await send('x'.repeat(5000), d)).status, 413);
  resetRateLimit();
  for (let i = 0; i < 10; i++) await send(valid, d);
  assert.equal((await send(valid, d)).status, 429);
});

test('the D1 store upserts by email and reads only the slots for the aggregate', async () => {
  const seen = [];
  const db = {
    prepare(sql) {
      seen.push(sql);
      return {
        bind() { return this; },
        async first() { return { created_at: '2026-12-18T10:00:00.000Z' }; },
        async all() { return { results: [{ slots: JSON.stringify([FIRST]) }] }; },
      };
    },
  };
  const store = createD1WebinarStore(db);
  const entry = { ...valid, email: 'mario@example.com', now: '2026-12-19T10:00:00.000Z' };
  assert.deepEqual(await store.upsert(entry), { created: false });
  assert.match(seen[0], /ON CONFLICT\s*\(email\) DO UPDATE/);
  const update = seen[0].split('DO UPDATE')[1];
  assert.doesNotMatch(update, /created_at\s*=/);
  assert.deepEqual(await store.aggregate(), { responses: 1, counts: { [FIRST]: 1 } });
  assert.match(seen[1], /^SELECT slots FROM webinar_availability$/);
});
