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
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { finalEmail, inviteEmail, sendEmail, siteUrl } from '../functions/_lib/webinar-email.js';
import { d1Query } from './d1-query.mjs';

// Resend allows two requests per second by default.
const DELAY_MS = 600;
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
  const message = args.template === 'invite'
    ? inviteEmail({ site: siteUrl(env), contact })
    : finalEmail({ site: siteUrl(env), contact, slotId: args.slot });
  if (args.send) {
    for (const name of ['RESEND_API_KEY', 'RESEND_FROM_EMAIL']) if (!env[name]) throw new Error(`set ${name}`);
  }

  const recipients = args.to ? [args.to] : query('SELECT email FROM waitlist ORDER BY id').map((r) => r.email);
  log(`Subject: ${message.subject}\n\n${message.text}\n`);
  if (!args.send) {
    log(`DRY RUN: ${recipients.length} recipient(s), nothing sent. Add --send to send.`);
    return;
  }

  let failed = 0;
  for (const email of recipients) {
    // The key makes a repeated run within 24 hours skip anyone already written to.
    const hash = createHash('sha256').update(`${message.subject}\n${email}`).digest('hex').slice(0, 32);
    const ok = await sendEmail(
      env,
      { to: [email], ...message, headers: { 'List-Unsubscribe': `<mailto:${contact}?subject=unsubscribe>` } },
      { fetch: deps.fetch, log, idempotencyKey: `webinar-${args.template}/${hash}` },
    );
    if (!ok) failed += 1;
    await sleep(DELAY_MS);
  }
  if (failed > 0) throw new Error(`${failed} of ${recipients.length} emails failed`);
  log(`Sent ${recipients.length} email(s).`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  run(process.argv.slice(2), process.env).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
