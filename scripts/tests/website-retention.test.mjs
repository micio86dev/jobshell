import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

const database = () => {
  const db = new DatabaseSync(':memory:');
  db.exec(read('migrations/0001_waitlist.sql'));
  return db;
};
const add = (db, email, createdAt) =>
  db.prepare("INSERT INTO waitlist (name, email, role, created_at) VALUES ('N', ?, 'other', ?)").run(email, createdAt);
const monthsAgo = (n) => new Date(Date.now() - n * 30.5 * 86400_000).toISOString();

test('the purge deletes sign-ups older than 24 months and keeps the others', () => {
  const db = database();
  add(db, 'old@example.com', monthsAgo(25));
  add(db, 'recent@example.com', monthsAgo(23));
  db.exec(read('scripts/sql/purge-waitlist.sql'));
  assert.deepEqual(db.prepare('SELECT email FROM waitlist').all().map((r) => r.email), ['recent@example.com']);
});

test('the consent migration applies to an existing table and keeps old entries unlisted', () => {
  const db = database();
  add(db, 'before@example.com', monthsAgo(1));
  db.exec(read('migrations/0002_consent.sql'));
  const row = db.prepare('SELECT public_listing AS l, consent_version AS v FROM waitlist').get();
  assert.deepEqual({ ...row }, { l: 0, v: 'legacy' });
});

test('the source migration adds empty columns to existing entries', () => {
  const db = database();
  add(db, 'before@example.com', monthsAgo(1));
  db.exec(read('migrations/0002_consent.sql'));
  db.exec(read('migrations/0003_source.sql'));
  const row = db.prepare('SELECT utm_source AS s, utm_medium AS m, utm_campaign AS c, ref AS r FROM waitlist').get();
  assert.deepEqual({ ...row }, { s: '', m: '', c: '', r: '' });
});
