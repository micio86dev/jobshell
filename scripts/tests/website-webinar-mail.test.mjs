import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { run } from '../webinar-mail.mjs';
import { DatabaseSync } from 'node:sqlite';
import { toCsv, EXPORT_SQL } from '../webinar-export.mjs';

const SELECT_LIST = 'SELECT email, unsubscribe_token, email_opt_out_at, webinar_withdrawn_at, invite_sent_at, EXISTS(SELECT 1 FROM webinar_availability a WHERE a.email = waitlist.email) AS answered FROM waitlist ORDER BY id';
const env = {
  RESEND_API_KEY: 're_x', RESEND_FROM_EMAIL: 'Jobshell <webinar@jobshell.dev>',
  JOBSHELL_CONTACT_EMAIL: 'privacy@example.com', D1_DATABASE_NAME: 'db',
};

function harness(rows = [{ email: 'a@x.it' }, { email: 'b@x.it' }], status = 200) {
  const statusFor = typeof status === 'function' ? status : () => status;
  const sent = [];
  const queries = [];
  const out = [];
  const ledgerPath = join(mkdtempSync(join(tmpdir(), 'webinar-mail-')), 'sent.log');
  return {
    sent, queries, out, ledgerPath,
    deps: {
      ledgerPath,
      query: (sql) => { queries.push(sql); return rows; },
      fetch: async (url, init) => {
        sent.push({ headers: init.headers, body: JSON.parse(init.body) });
        return new Response('{}', { status: statusFor(sent.length) });
      },
      log: (line) => out.push(line),
      sleep: async () => {},
    },
  };
}

test('without --send nothing is sent: it only counts the adherents and previews', async () => {
  const h = harness();
  await run(['--template', 'invite'], env, h.deps);
  assert.equal(h.sent.length, 0);
  assert.deepEqual(h.queries, [SELECT_LIST]);
  assert.match(h.out.join('\n'), /DRY RUN.*2 recipient/);
  assert.match(h.out.join('\n'), /Scegli quando puoi partecipare/);
  assert.doesNotMatch(h.out.join('\n'), /a@x\.it/);
});

test('--send writes to each adherent separately, with unsubscribe and an idempotency key', async () => {
  const h = harness();
  await run(['--template', 'invite', '--send'], env, h.deps);
  assert.deepEqual(h.sent.map((m) => m.body.to), [['a@x.it'], ['b@x.it']]);
  assert.match(h.sent[0].body.headers['List-Unsubscribe'], /^<mailto:privacy@example\.com/);
  const keys = h.sent.map((m) => m.headers['idempotency-key']);
  assert.equal(new Set(keys).size, 2);
  assert.ok(keys.every((k) => k.startsWith('webinar-invite/') && !k.includes('@')));
});

test('--to sends only to the test address and looks up that address only', async () => {
  const h = harness();
  await run(['--template', 'invite', '--to', 'me@x.it', '--send'], env, h.deps);
  assert.deepEqual(h.sent.map((m) => m.body.to), [['me@x.it']]);
  assert.equal(h.queries.length, 1);
  assert.match(h.queries[0], / WHERE email = '[^']+' ORDER BY id$/);
});

test('the final announcement needs a known slot', async () => {
  const h = harness();
  await assert.rejects(run(['--template', 'final', '--send'], env, h.deps), /--slot/);
  assert.equal(h.sent.length, 0);
  await run(['--template', 'final', '--slot', '2027-01-12-19', '--send'], env, h.deps);
  assert.match(h.sent[0].body.text, /martedì 12 gennaio 2027, dalle 19:00/);
});

test('bad arguments and missing settings stop before anything is sent', async () => {
  const h = harness();
  await assert.rejects(run([], env, h.deps), /--template/);
  await assert.rejects(run(['--template', 'invite', '--sendd'], env, h.deps), /unknown/);
  await assert.rejects(run(['--template', 'invite', '--to', '--send'], env, h.deps), /--to/);
  await assert.rejects(run(['--template', 'invite', '--send'], { ...env, RESEND_API_KEY: '' }, h.deps), /RESEND_API_KEY/);
  assert.equal(h.sent.length, 0);
});

test('failed sends are reported', async () => {
  const h = harness(undefined, 500);
  await assert.rejects(run(['--template', 'invite', '--send'], env, h.deps), /2 of 2/);
});

test('the export is a CSV that a spreadsheet cannot execute', () => {
  const semi = toCsv([{ name: 'x;=1+1', slots: '[]', note: '' }]);
  assert.ok(!semi.includes(';'));
  const csv = toCsv([{ email: 'a@x.it', name: '=HYPERLINK("x")', role: 'other', slots: '["s1","s2"]', note: 'a "b", c', consent_at: 't', created_at: 't', updated_at: 't' }]);
  const [head, row] = csv.trim().split('\n');
  assert.equal(head, 'email,name,role,slots,note,consent_at,created_at,updated_at');
  assert.equal(row, 'a@x.it,"\'=HYPERLINK(""x"")",other,s1 s2,"a ""b"", c",t,t,t');
});

test('a later run writes only to those not reached yet, and the ledger holds no address', async () => {
  const h = harness(undefined, (n) => (n === 2 ? 500 : 200));
  await assert.rejects(run(['--template', 'invite', '--send'], env, h.deps), /1 of 2/);
  await run(['--template', 'invite', '--send'], env, h.deps);
  assert.deepEqual(h.sent.map((m) => m.body.to[0]), ['a@x.it', 'b@x.it', 'b@x.it']);
  assert.ok(!readFileSync(h.ledgerPath, 'utf8').includes('@'));
});

test('a quota or rate limit answer stops the run at once', async () => {
  const h = harness(undefined, 429);
  await assert.rejects(run(['--template', 'invite', '--send'], env, h.deps), /limit.*2 not sent/);
  assert.equal(h.sent.length, 1);
});

test('a test send is not recorded, and a corrected date is a new campaign', async () => {
  const h = harness();
  await run(['--template', 'invite', '--to', 'a@x.it', '--send'], env, h.deps);
  assert.equal(existsSync(h.ledgerPath), false);
  await run(['--template', 'final', '--slot', '2027-01-12-19', '--send'], env, h.deps);
  await run(['--template', 'final', '--slot', '2027-01-13-19', '--send'], env, h.deps);
  assert.equal(h.sent.length, 5);
  assert.equal(new Set(h.sent.slice(1).map((m) => m.headers['idempotency-key'])).size, 4);
});

test('the export takes name and role from the waitlist entry', () => {
  const db = new DatabaseSync(':memory:');
  for (const file of ['0001_waitlist', '0004_webinar']) {
    db.exec(readFileSync(new URL(`../../migrations/${file}.sql`, import.meta.url), 'utf8'));
  }
  db.exec("INSERT INTO waitlist (name, email, role, created_at) VALUES ('Ana', 'a@x.it', 'senior', 't')");
  db.exec("INSERT INTO webinar_availability (email, slots, consent_version, consent_at, created_at, updated_at) VALUES ('a@x.it', '[\"s1\"]', 'v', 't', 't', 't')");
  const [, row] = toCsv(db.prepare(EXPORT_SQL).all()).split('\n');
  assert.equal(row, 'a@x.it,Ana,senior,s1,,t,t,t');
});
