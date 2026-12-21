import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { resetRateLimit } from '../../functions/_lib/waitlist.js';
import { handleWebinarGet, handleWebinarPost, createMemoryWebinarStore, createD1WebinarStore } from '../../functions/_lib/webinar.js';
import { SLOTS } from '../../functions/_lib/webinar-slots.js';
import { inviteEmail, finalEmail } from '../../functions/_lib/webinar-email.js';

// Everyone joined, except addresses starting with "stranger".
const adherents = (total) => ({
  async stats() { return { total }; },
  async roleFor(email) { return email.startsWith('stranger') ? '' : 'developer'; },
});
const deps = (total = 100) => ({ waitlist: adherents(total), store: createMemoryWebinarStore() });

const [FIRST, SECOND, THIRD] = SLOTS.map((s) => s.id);
const valid = {
  email: 'Mario@Example.com',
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
  assert.deepEqual(await fields({ consent: false }), { consent: 'required' });
  assert.equal((await read(d)).responses, 0);
});

test('only someone who already joined can answer; the note is optional', async () => {
  const d = deps();
  const refused = await send({ ...valid, email: 'stranger@x.it' }, d);
  assert.deepEqual([refused.status, refused.body.error], [403, 'not_member']);
  assert.equal((await read(d)).responses, 0);
  assert.equal((await send({ email: 'a@b.it', slots: [THIRD], consent: true }, d)).status, 200);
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
    assert.doesNotMatch(text, /mario|dopo le 18|example\.com|developer/i);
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

// ---- emails ----
const SITE = 'https://jobshell.dev/#disponibilita-webinar';
const mailEnv = {
  RESEND_API_KEY: 're_secret_value', RESEND_FROM_EMAIL: 'Jobshell <webinar@jobshell.dev>',
  JOBSHELL_ADMIN_EMAIL: 'admin@example.org',
};
async function submitWithMail(env, fetchImpl, body = valid) {
  const logs = [];
  const tasks = [];
  const d = { ...deps(), fetch: fetchImpl, log: (line) => logs.push(line), waitUntil: (p) => tasks.push(p) };
  const res = await handleWebinarPost(post(body), env, d);
  await Promise.all(tasks);
  return { status: res.status, view: await read(d), logs: logs.join('\n') };
}

test('a saved answer sends a confirmation and an admin notification', async () => {
  const sent = [];
  const res = await submitWithMail(mailEnv, async (url, init) => {
    assert.equal(url, 'https://api.resend.com/emails');
    assert.equal(init.headers.authorization, 'Bearer re_secret_value');
    sent.push(JSON.parse(init.body));
    return new Response('{}', { status: 200 });
  }, { ...valid, note: '<b>ciao</b>' });
  assert.equal(res.status, 200);
  const [confirm, admin] = ['mario@example.com', 'admin@example.org'].map((to) => sent.find((m) => m.to[0] === to));
  assert.equal(sent.length, 2);
  assert.equal(confirm.from, mailEnv.RESEND_FROM_EMAIL);
  assert.ok(confirm.html.includes(SITE) && confirm.text.includes(SITE));
  assert.match(confirm.text, /venerdì 8 gennaio 2027, dalle 17:00 alle 19:00/);
  assert.match(confirm.text, /ora italiana/);
  // A stranger's address can be typed into the form: the confirmation repeats none of the free text.
  assert.doesNotMatch(confirm.text + confirm.html, /ciao|developer/);
  assert.match(admin.text, /risposta di disponibilità/);
  assert.doesNotMatch(`${admin.subject} ${admin.html} ${admin.text}`, /@|developer|ciao|1 su 1|2027/);
});

test('without Resend credentials the answer is saved and nothing is sent', async () => {
  const res = await submitWithMail({}, async () => assert.fail('no request expected'));
  assert.equal(res.status, 200);
  assert.equal(res.view.responses, 1);
  assert.match(res.logs, /not configured/);
});

test('a failing Resend keeps the answer and logs no secret', async () => {
  for (const failing of [
    async () => new Response('{"message":"domain not verified"}', { status: 403 }),
    async () => { throw new Error('re_secret_value mario@example.com'); },
  ]) {
    resetRateLimit();
    const res = await submitWithMail(mailEnv, failing);
    assert.equal(res.status, 200);
    assert.equal(res.view.responses, 1);
    assert.match(res.logs, /failed/);
    assert.doesNotMatch(res.logs, /re_secret_value|mario/);
  }
});

test('the invite and final announcement link back to the form, without em dashes', () => {
  const invite = inviteEmail({ site: 'https://jobshell.dev', contact: 'privacy@example.com' });
  assert.ok(invite.text.includes(SITE));
  assert.match(invite.html, /Scegli quando puoi partecipare/);
  assert.match(invite.text, /100 aderenti/);
  assert.match(invite.text, /MicioDev/);
  assert.match(invite.text, /privacy@example\.com/);
  const final = finalEmail({ site: 'https://jobshell.dev', contact: 'privacy@example.com', slotId: FIRST });
  assert.ok(final.text.includes(SITE));
  assert.match(final.text, /venerdì 8 gennaio 2027/);
  for (const mail of [invite, final]) assert.doesNotMatch(mail.subject + mail.text + mail.html, /\u2014/);
});

test('the D1 store runs against the real schema: one row per email, first date kept', async () => {
  const sqlite = new DatabaseSync(':memory:');
  // Every migration in order, as production applies them.
  for (const name of readdirSync(new URL('../../migrations/', import.meta.url)).sort()) {
    sqlite.exec(readFileSync(new URL(`../../migrations/${name}`, import.meta.url), 'utf8'));
  }
  const db = {
    prepare(sql) {
      const statement = sqlite.prepare(sql.replace(/\?\d+/g, (p) => `$p${p.slice(1)}`));
      let params = {};
      return {
        bind(...values) { params = Object.fromEntries(values.map((v, i) => [`$p${i + 1}`, v])); return this; },
        async first() { return statement.get(params); },
        async all() { return { results: statement.all() }; },
      };
    },
  };
  const store = createD1WebinarStore(db);
  const entry = { email: 'a@b.it', slots: [FIRST], note: '' };
  assert.deepEqual(await store.upsert({ ...entry, now: 't1' }), { created: true });
  assert.deepEqual(await store.upsert({ ...entry, slots: [SECOND], now: 't2' }), { created: false });
  assert.deepEqual(await store.aggregate(), { responses: 1, counts: { [SECOND]: 1 } });
  const row = sqlite.prepare('SELECT created_at AS c, updated_at AS u FROM webinar_availability').get();
  assert.deepEqual({ ...row }, { c: 't1', u: 't2' });
});
