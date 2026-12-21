import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { handleUnsubscribe } from '../../functions/_lib/unsubscribe.js';
import { adminEmail } from '../../functions/_lib/webinar-email.js';
import { rights } from '../gdpr.mjs';
import { run } from '../webinar-mail.mjs';

const root = new URL('../../', import.meta.url);

async function database({ before = '' } = {}) {
  const db = new DatabaseSync(':memory:');
  for (const name of (await readdir(new URL('migrations/', root))).sort()) {
    if (name.startsWith('0005')) db.exec(before);
    db.exec(await readFile(new URL(`migrations/${name}`, root), 'utf8'));
  }
  return db;
}
const join = (db, email, publicListing = 0, createdAt = '2026-12-12T10:00:00.000Z') =>
  db.prepare("INSERT INTO waitlist (name, email, role, created_at, public_listing, consent_version) VALUES ('Test', ?, 'other', ?, ?, 'v')").run(email, createdAt, publicListing);
const answer = (db, email) =>
  db.prepare("INSERT INTO webinar_availability (email, slots, consent_version, consent_at, created_at, updated_at) VALUES (?, '[]', 'v', '2026-12-12', '2026-12-12', '2026-12-12')").run(email);
const row = (db, email) => db.prepare('SELECT * FROM waitlist WHERE email = ?').get(email);
const count = (db, table) => db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
// The D1 shape the Pages function uses.
const d1 = (db) => ({ prepare: (sql) => ({ bind: (...args) => ({ run: async () => db.prepare(sql.replace(/\?\d+/g, '?')).run(...args) }) }) });
const query = (db) => (sql) => db.prepare(sql).all();

test('the admin notice carries no personal data and no choices', () => {
  const message = adminEmail();
  const all = `${message.subject}\n${message.html}\n${message.text}`;
  assert.match(all, /risposta di disponibilità/);
  assert.doesNotMatch(all, /@|Ruolo|Nota|Email|Fasce|2027/);
});

test('consent records: source, public consent time and token for old and new rows', async () => {
  const db = await database({ before: "INSERT INTO waitlist (name, email, role, created_at, public_listing) VALUES ('Old', 'old@example.com', 'other', '2026-12-11T00:00:00.000Z', 1)" });
  join(db, 'new@example.com', 1);
  join(db, 'private@example.com', 0);
  for (const email of ['old@example.com', 'new@example.com']) {
    assert.equal(row(db, email).consent_source, 'website-form');
    assert.equal(row(db, email).public_consent_at, row(db, email).created_at);
    assert.match(row(db, email).unsubscribe_token, /^[0-9a-f]{32}$/);
  }
  assert.equal(row(db, 'private@example.com').public_consent_at, '');
  assert.notEqual(row(db, 'old@example.com').unsubscribe_token, row(db, 'new@example.com').unsubscribe_token);
});

test('one-click unsubscribe marks only the token owner and never says who exists', async () => {
  const db = await database();
  join(db, 'a@example.com');
  join(db, 'b@example.com');
  const post = (token) => handleUnsubscribe(new Request(`https://jobshell.dev/api/unsubscribe?token=${token}`, { method: 'POST', body: 'List-Unsubscribe=One-Click' }), { DB: d1(db) });
  assert.equal((await post(row(db, 'a@example.com').unsubscribe_token)).status, 200);
  assert.equal((await post('0'.repeat(32))).status, 200);
  assert.equal((await post("x' OR 1=1")).status, 400);
  assert.notEqual(row(db, 'a@example.com').email_opt_out_at, '');
  assert.equal(row(db, 'b@example.com').email_opt_out_at, '');
  const get = await handleUnsubscribe(new Request('https://jobshell.dev/api/unsubscribe?token=' + 'a'.repeat(32)), { DB: d1(db) });
  assert.equal(get.status, 303);
  assert.equal(get.headers.get('location'), '/unsubscribe.html?token=' + 'a'.repeat(32));
});

test('campaigns skip people who unsubscribed and carry a one-click link', async () => {
  const db = await database();
  join(db, 'in@example.com');
  join(db, 'out@example.com');
  db.exec("UPDATE waitlist SET email_opt_out_at = '2026-12-20' WHERE email = 'out@example.com'");
  const sent = [];
  await run(['--template', 'invite', '--send'], { JOBSHELL_CONTACT_EMAIL: 'c@example.com', RESEND_API_KEY: 'k', RESEND_FROM_EMAIL: 'f@example.com' }, {
    query: query(db), log: () => {}, sleep: async () => {}, ledgerPath: '/dev/null',
    fetch: async (_url, init) => { sent.push(JSON.parse(init.body)); return new Response('{}', { status: 200 }); },
  });
  const token = row(db, 'in@example.com').unsubscribe_token;
  assert.deepEqual(sent.map((m) => m.to), [['in@example.com']]);
  assert.equal(sent[0].headers['List-Unsubscribe'].startsWith(`<https://jobshell.dev/api/unsubscribe?token=${token}>`), true);
  assert.equal(sent[0].headers['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click');
  assert.match(sent[0].text, new RegExp(`https://jobshell.dev/unsubscribe.html\\?token=${token}`));
});

test('rights requests: export, withdrawals and deletion touch only that person', async () => {
  const db = await database();
  for (const email of ['me@example.com', 'other@example.com']) { join(db, email, 1); answer(db, email); }
  const exec = query(db);
  const data = rights('export', 'ME@example.com', exec);
  assert.equal(data.waitlist[0].email, 'me@example.com');
  assert.equal(data.webinar.length, 1);
  assert.equal(data.waitlist[0].unsubscribe_token, undefined);
  rights('hide', 'me@example.com', exec);
  assert.equal(row(db, 'me@example.com').public_listing, 0);
  assert.notEqual(row(db, 'me@example.com').public_withdrawn_at, '');
  rights('withdraw-webinar', 'me@example.com', exec);
  assert.equal(count(db, 'webinar_availability'), 1);
  assert.notEqual(row(db, 'me@example.com').webinar_withdrawn_at, '');
  answer(db, 'me@example.com');
  assert.equal(row(db, 'me@example.com').webinar_withdrawn_at, '');
  rights('delete', 'me@example.com', exec);
  assert.equal(row(db, 'me@example.com'), undefined);
  assert.equal(count(db, 'waitlist'), 1);
  assert.equal(count(db, 'webinar_availability'), 1);
  assert.throws(() => rights('delete', "x@example.com' OR '1'='1", exec));
});

test('retention deletes before 24 months are reached, with no orphan webinar answer', async () => {
  const db = await database();
  const ago = (months) => { const d = new Date(); d.setUTCMonth(d.getUTCMonth() - months); d.setUTCDate(d.getUTCDate() - 1); return d.toISOString(); };
  join(db, 'expired@example.com', 0, ago(23));
  join(db, 'kept@example.com', 0, ago(22));
  answer(db, 'expired@example.com');
  answer(db, 'kept@example.com');
  db.exec(await readFile(new URL('scripts/sql/purge-waitlist.sql', root), 'utf8'));
  assert.deepEqual(query(db)('SELECT email FROM waitlist').map((r) => r.email), ['kept@example.com']);
  assert.deepEqual(query(db)('SELECT email FROM webinar_availability').map((r) => r.email), ['kept@example.com']);
});

const send = async (db, argv) => {
  const sent = [];
  await run(argv, { JOBSHELL_CONTACT_EMAIL: 'c@example.com', RESEND_API_KEY: 'k', RESEND_FROM_EMAIL: 'f@example.com' }, {
    query: query(db), log: () => {}, sleep: async () => {}, ledgerPath: '/dev/null',
    fetch: async (_url, init) => { sent.push(JSON.parse(init.body).to[0]); return new Response('{}', { status: 200 }); },
  });
  return sent;
};

test('campaigns never reach someone who withdrew webinar consent or unsubscribed, even with --to', async () => {
  const db = await database();
  for (const email of ['in@example.com', 'gone@example.com', 'off@example.com']) join(db, email);
  answer(db, 'gone@example.com');
  rights('withdraw-webinar', 'gone@example.com', query(db));
  rights('unsubscribe', 'off@example.com', query(db));
  assert.deepEqual(await send(db, ['--template', 'invite', '--send']), ['in@example.com']);
  assert.deepEqual(await send(db, ['--template', 'final', '--slot', '2027-01-12-19', '--send']), ['in@example.com']);
  for (const email of ['gone@example.com', 'OFF@example.com']) {
    assert.deepEqual(await send(db, ['--template', 'invite', '--to', email, '--send']), []);
  }
  assert.deepEqual(await send(db, ['--template', 'invite', '--to', 'me@example.org', '--send']), ['me@example.org']);
});

test('rights requests work for every address sign-up accepts, without reaching anyone else', async () => {
  const db = await database();
  for (const email of ["o'brien@example.com", 'josé@example.com', 'other@example.com']) join(db, email);
  assert.equal(rights('export', "O'Brien@example.com", query(db)).waitlist.length, 1);
  rights('delete', "o'brien@example.com", query(db));
  rights('delete', 'josé@example.com', query(db));
  assert.deepEqual(query(db)('SELECT email FROM waitlist').map((r) => r.email), ['other@example.com']);
  assert.deepEqual(rights('delete', "x'or'1'='1@example.com", query(db)), { action: 'delete', matched: 0 });
  assert.equal(count(db, 'waitlist'), 1);
  assert.throws(() => rights('delete', 'not-an-address', query(db)));
});

test('the unsubscribe page loads its translations before applying them and loads no analytics', async () => {
  const page = await readFile(new URL('website/unsubscribe.html', root), 'utf8');
  const scripts = [...page.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(scripts, ['/i18n-extra.js', '/i18n.js', '/unsubscribe.js']);
});

const mailEnv = { JOBSHELL_CONTACT_EMAIL: 'c@example.com', RESEND_API_KEY: 'k', RESEND_FROM_EMAIL: 'f@example.com' };
// Runs the mail script on a database; returns what Resend received and what the script printed.
async function mail(db, argv, status = 200) {
  const bodies = [];
  const out = [];
  let error = null;
  try {
    await run(argv, mailEnv, {
      query: query(db), log: (line) => out.push(line), sleep: async () => {}, ledgerPath: '/dev/null',
      fetch: async (_url, init) => { bodies.push(JSON.parse(init.body)); return new Response('{}', { status }); },
    });
  } catch (e) { error = e; }
  return { to: bodies.map((b) => b.to[0]), bodies, out, error };
}

test('the invite skips people who answered or were invited, and records each send in the database', async () => {
  const db = await database();
  for (const email of ['new@example.com', 'answered@example.com', 'invited@example.com', 'new2@example.com']) join(db, email);
  answer(db, 'answered@example.com');
  db.exec("UPDATE waitlist SET invite_sent_at = '2026-12-20T10:00:00.000Z' WHERE email = 'invited@example.com'");
  const first = await mail(db, ['--template', 'invite', '--send']);
  assert.deepEqual(first.to, ['new@example.com', 'new2@example.com']);
  assert.ok(first.out.includes('Adherents: 4. Answered: 1. Already invited: 1. To write to: 2.'));
  for (const email of ['new@example.com', 'new2@example.com']) assert.match(row(db, email).invite_sent_at, /^2\d{3}-/);
  assert.equal(row(db, 'answered@example.com').invite_sent_at, '');
  assert.equal(row(db, 'invited@example.com').invite_sent_at, '2026-12-20T10:00:00.000Z');
  assert.deepEqual((await mail(db, ['--template', 'invite', '--send'])).to, []);
});

test('the final announcement ignores the invite record and never writes it', async () => {
  const db = await database();
  for (const email of ['a@example.com', 'b@example.com']) join(db, email);
  answer(db, 'b@example.com');
  db.exec("UPDATE waitlist SET invite_sent_at = '2026-12-20T10:00:00.000Z' WHERE email = 'a@example.com'");
  assert.deepEqual((await mail(db, ['--template', 'final', '--slot', '2027-01-12-19', '--send'])).to, ['a@example.com', 'b@example.com']);
  assert.equal(row(db, 'b@example.com').invite_sent_at, '');
});

test('a failed send is not recorded, and a test message never is', async () => {
  const db = await database();
  join(db, 'a@example.com');
  assert.ok((await mail(db, ['--template', 'invite', '--send'], 500)).error);
  assert.equal(row(db, 'a@example.com').invite_sent_at, '');
  assert.deepEqual((await mail(db, ['--template', 'invite', '--to', 'a@example.com', '--send'])).to, ['a@example.com']);
  assert.equal(row(db, 'a@example.com').invite_sent_at, '');
});

test('--at hands the message to Resend to send later, and refuses a time in the past', async () => {
  const db = await database();
  join(db, 'a@example.com');
  const later = new Date(Date.now() + 86400_000).toISOString();
  assert.equal((await mail(db, ['--template', 'invite', '--at', later, '--send'])).bodies[0].scheduled_at, later);
  const db2 = await database();
  join(db2, 'a@example.com');
  assert.match((await mail(db2, ['--template', 'invite', '--at', '2020-01-01T00:00:00Z', '--send'])).error.message, /--at/);
  assert.equal((await mail(db2, ['--template', 'invite', '--send'])).bodies[0].scheduled_at, undefined);
});

test('the invitation job sends once, on its own date, and only through the guarded script', async () => {
  const job = await readFile(new URL('.github/workflows/webinar-invite.yml', root), 'utf8');
  assert.match(job, /cron: '20 7 21 12 \*'/);
  assert.match(job, /github\.event\.schedule == '20 7 21 12 \*'/);
  assert.match(job, /node scripts\/webinar-mail\.mjs --template invite \$at --send/);
  assert.match(job, /2026-12-21T08:00:00Z/);
  assert.doesNotMatch(job, /--template final/);
});

test('if the invitation cannot be recorded in the database, nothing is sent to that person', async () => {
  const db = await database();
  join(db, 'a@example.com');
  const bodies = [];
  const real = query(db);
  await assert.rejects(run(['--template', 'invite', '--send'], mailEnv, {
    query: (sql) => { if (sql.startsWith('UPDATE')) throw new Error('D1 down'); return real(sql); },
    log: () => {}, sleep: async () => {}, ledgerPath: '/dev/null',
    fetch: async (_url, init) => { bodies.push(init); return new Response('{}', { status: 200 }); },
  }), /D1 down|not sent/);
  assert.equal(bodies.length, 0);
  assert.equal(row(db, 'a@example.com').invite_sent_at, '');
});

test('when a send ends with an unknown outcome, the mark stays so nobody is written to twice', async () => {
  const db = await database();
  join(db, 'a@example.com');
  await assert.rejects(run(['--template', 'invite', '--send'], mailEnv, {
    query: query(db), log: () => {}, sleep: async () => {}, ledgerPath: '/dev/null',
    fetch: async () => { throw new Error('socket hang up'); },
  }));
  assert.match(row(db, 'a@example.com').invite_sent_at, /^2\d{3}-/);
  assert.deepEqual((await mail(db, ['--template', 'invite', '--send'])).to, []);
});
