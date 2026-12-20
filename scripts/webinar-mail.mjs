#!/usr/bin/env node
// Sends the webinar invite or the final date to the waitlist. Run by hand only: nothing on the
// website can trigger it. Without --send it is a dry run.
//
//   node scripts/webinar-mail.mjs --template invite                       dry run: count + preview
//   node scripts/webinar-mail.mjs --template invite --to you@x.it --send  one test message
//   node scripts/webinar-mail.mjs --template invite --send                every adherent
//   node scripts/webinar-mail.mjs --template final --slot 2027-01-12-19 --send
//
// Needs RESEND_API_KEY, RESEND_FROM_EMAIL, JOBSHELL_CONTACT_EMAIL (unsubscribe requests),
// D1_DATABASE_NAME with a Cloudflare token, and optionally PUBLIC_SITE_URL.
//
// Each delivery is noted as a hash in .webinar-sent.log, so running the same command again (after a
// failure or a daily quota) writes only to the people not reached yet. Keep that file until done.
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { finalEmail, inviteEmail, sendEmail, siteUrl } from '../functions/_lib/webinar-email.js';
import { d1Query } from './d1-query.mjs';

// Resend allows two requests per second by default.
const DELAY_MS = 600;
const LEDGER = fileURLToPath(new URL('../.webinar-sent.log', import.meta.url));
const VALUE_FLAGS = ['--template', '--slot', '--to'];

function parse(argv) {
  const args = { send: false };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === '--send') args.send = true;
    else if (VALUE_FLAGS.includes(flag)) {
      const value = argv[++i];
      if (!value || value.startsWith('--')) throw new Error(`${flag} needs a value`);
      args[flag.slice(2)] = value;
    } else throw new Error(`unknown argument "${flag}"`);
  }
  if (args.template !== 'invite' && args.template !== 'final') throw new Error('--template must be invite or final');
  if (args.template === 'final' && !args.slot) throw new Error('--template final needs --slot <id>');
  return args;
}

export async function run(argv, env, deps = {}) {
  const args = parse(argv);
  const log = deps.log ?? console.log;
  const sleep = deps.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const query = deps.query ?? ((sql) => d1Query(env, sql));

  const contact = env.JOBSHELL_CONTACT_EMAIL;
  if (!contact) throw new Error('set JOBSHELL_CONTACT_EMAIL');
  const site = siteUrl(env);
  const build = (unsubscribe) => args.template === 'invite'
    ? inviteEmail({ site, contact, unsubscribe })
    : finalEmail({ site, contact, slotId: args.slot, unsubscribe });
  const message = build();
  if (args.send) {
    for (const name of ['RESEND_API_KEY', 'RESEND_FROM_EMAIL']) if (!env[name]) throw new Error(`set ${name}`);
  }

  // People who unsubscribed or withdrew webinar consent are never written to, --to included.
  // A test message looks up that one address only (quotes doubled: wrangler takes no parameters).
  const test = args.to?.trim().toLowerCase();
  const only = test ? ` WHERE email = '${test.replaceAll("'", "''")}'` : '';
  const listed = query(`SELECT email, unsubscribe_token, email_opt_out_at, webinar_withdrawn_at FROM waitlist${only} ORDER BY id`);
  const allowed = (p) => !p.email_opt_out_at && !p.webinar_withdrawn_at;
  const match = test && listed.find((p) => p.email === test);
  let people = listed.filter(allowed);
  if (args.to) people = match && !allowed(match) ? [] : [{ email: args.to, unsubscribe_token: match?.unsubscribe_token }];
  const tokens = new Map(people.map((p) => [p.email, p.unsubscribe_token]));
  const recipients = people.map((p) => p.email);
  log(`Subject: ${message.subject}\n\n${message.text}\n`);
  if (!args.send) {
    log(`DRY RUN: ${recipients.length} recipient(s), nothing sent. Add --send to send.`);
    return;
  }

  // One campaign per template and date: a corrected final date reaches everyone again. A test
  // message (--to) is never recorded.
  const campaign = args.template === 'final' ? `final-${args.slot}` : 'invite';
  const ledger = deps.ledgerPath ?? LEDGER;
  const done = new Set(!args.to && existsSync(ledger) ? readFileSync(ledger, 'utf8').split('\n') : []);
  const hashOf = (email) => createHash('sha256').update(`${campaign}\n${email}`).digest('hex').slice(0, 32);
  const pending = recipients.filter((email) => !done.has(hashOf(email)));
  if (pending.length < recipients.length) log(`Skipping ${recipients.length - pending.length} already sent.`);

  let failed = 0;
  for (const [index, email] of pending.entries()) {
    const token = tokens.get(email);
    const mailto = `<mailto:${contact}?subject=unsubscribe>`;
    const headers = token
      ? { 'List-Unsubscribe': `<${site}/api/unsubscribe?token=${token}>, ${mailto}`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' }
      : { 'List-Unsubscribe': mailto };
    const status = await sendEmail(
      env,
      { to: [email], ...build(token ? `${site}/unsubscribe.html?token=${token}` : ''), headers },
      { fetch: deps.fetch, log, idempotencyKey: `webinar-${campaign}/${hashOf(email)}` },
    );
    if (status === 429) {
      throw new Error(`Resend limit reached: ${failed + pending.length - index} not sent. Run the same command again later.`);
    }
    if (status < 200 || status >= 300) failed += 1;
    else if (!args.to) appendFileSync(ledger, `${hashOf(email)}\n`);
    await sleep(DELAY_MS);
  }
  if (failed > 0) throw new Error(`${failed} of ${pending.length} emails failed. Run the same command again to retry them.`);
  log(`Sent ${pending.length} email(s).`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  run(process.argv.slice(2), process.env).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
