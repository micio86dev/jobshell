// Webinar emails, sent through Resend's REST API. The templates are pure; sending never throws and
// never logs a key, an address or a message: a saved answer must not depend on email working.
import { slotLabel } from './webinar-slots.js';

export const RESEND_URL = 'https://api.resend.com/emails';
export const ANCHOR = 'disponibilita-webinar';
const TIMEOUT_MS = 8000;

export const siteUrl = (env) => String(env?.PUBLIC_SITE_URL || 'https://jobshell.dev').replace(/\/+$/, '');
const webinarUrl = (site) => `${site}/#${ANCHOR}`;

const escapeHtml = (value) =>
  String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

// One layout for every message: paragraphs, an optional list, one button, an optional footer.
function compose(subject, { lines, items = [], after = [], button, url, footer = '', unsubscribe = '' }) {
  const paragraph = (line) => `<p>${escapeHtml(line)}</p>`;
  const list = items.length ? `<ul>${items.map((i) => `<li>${escapeHtml(i)}</li>`).join('')}</ul>` : '';
  const html = [
    '<div style="font-family:system-ui,sans-serif;font-size:16px;line-height:1.6;color:#1c1c1a">',
    ...lines.map(paragraph),
    list,
    ...after.map(paragraph),
    button
      ? `<p><a href="${escapeHtml(url)}" style="display:inline-block;background:#1f6f4a;color:#ffffff;padding:14px 22px;border-radius:10px;text-decoration:none;font-weight:600">${escapeHtml(button)}</a></p>`
      : '',
    footer ? `<p style="font-size:13px;color:#5c5c57">${escapeHtml(footer)}</p>` : '',
    unsubscribe ? `<p style="font-size:13px"><a href="${escapeHtml(unsubscribe)}">Disiscriviti</a></p>` : '',
    '</div>',
  ].join('');
  const text = [...lines, ...items.map((i) => `- ${i}`), ...after, button ? `${button}: ${url}` : '', footer, unsubscribe ? `Disiscriviti: ${unsubscribe}` : '']
    .filter(Boolean)
    .join('\n\n');
  return { subject, html, text };
}

/** Sent to the person who answered. It repeats none of their free text: anyone can type any address. */
export function confirmationEmail({ site, slots, updated }) {
  return compose(updated ? 'Jobshell: disponibilità aggiornata' : 'Jobshell: disponibilità salvata', {
    lines: [
      updated ? 'Grazie, abbiamo aggiornato la tua disponibilità per il primo webinar di Jobshell.' : 'Grazie, abbiamo salvato la tua disponibilità per il primo webinar di Jobshell.',
      'Le fasce che hai scelto (ora italiana):',
    ],
    items: slots.map(slotLabel),
    after: ['La data non è ancora decisa: Alessandro sceglierà la fascia più richiesta e annuncerà la data finale.'],
    button: 'Aggiorna la disponibilità',
    url: webinarUrl(site),
    footer: 'Se non hai compilato tu il modulo, ignora questa email o rispondi per farti cancellare.',
  });
}

/**
 * Tells the maintainer that an answer arrived, and nothing else: no address, choices, note or role,
 * so no personal data reaches the maintainer's mailbox. Read answers with scripts/webinar-export.mjs.
 */
export function adminEmail() {
  return compose('Jobshell: nuova risposta di disponibilità', {
    lines: ['È stata ricevuta una risposta di disponibilità per il webinar.'],
  });
}

const whyYouGetIt = (contact) =>
  `Ricevi questa email perché sei nella lista d'attesa di Jobshell. Se non vuoi più riceverne, scrivi a ${contact} e ti cancelliamo.`;

/** To adherents, once the threshold is reached. Sent only by scripts/webinar-mail.mjs. */
export function inviteEmail({ site, contact, unsubscribe }) {
  return compose('Siamo in 100: quando puoi partecipare al primo webinar di Jobshell?', {
    lines: [
      'Siamo arrivati a 100 aderenti: Alessandro, come MicioDev, terrà il primo webinar dopo il 7 gennaio 2027, di pomeriggio o sera, senza fare tardi.',
      'Torna su jobshell.dev e segna tutte le fasce in cui puoi esserci: Alessandro sceglierà quella più richiesta.',
    ],
    button: 'Scegli quando puoi partecipare',
    url: webinarUrl(site),
    footer: whyYouGetIt(contact),
    unsubscribe,
  });
}

/** The chosen date. Sent only by scripts/webinar-mail.mjs, never by a public request. */
export function finalEmail({ site, contact, slotId, unsubscribe }) {
  const label = slotLabel(slotId);
  if (!label) throw new Error(`unknown slot "${slotId}"`);
  return compose('La data del primo webinar di Jobshell', {
    lines: [`Il primo webinar di Jobshell è ${label} (ora italiana).`, 'Lo terrà Alessandro come MicioDev. Trovi i riferimenti su jobshell.dev.'],
    button: 'Vai a jobshell.dev',
    url: webinarUrl(site),
    footer: whyYouGetIt(contact),
    unsubscribe,
  });
}

/** Sends one message. Returns Resend's HTTP status, or 0 when it could not be reached. */
export async function sendEmail(env, message, { fetch = globalThis.fetch, log = console.error, idempotencyKey } = {}) {
  try {
    const res = await fetch(RESEND_URL, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${env.RESEND_API_KEY}`,
        'content-type': 'application/json',
        ...(idempotencyKey ? { 'idempotency-key': idempotencyKey } : {}),
      },
      body: JSON.stringify({ from: env.RESEND_FROM_EMAIL, ...message }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) log(`webinar email failed: Resend answered ${res.status}`);
    return res.status;
  } catch {
    log('webinar email failed: Resend could not be reached');
    return 0;
  }
}

/** Confirmation and admin notification for one saved answer. */
export async function notifyAnswer(env, { entry, updated }, options = {}) {
  const log = options.log ?? console.error;
  if (!env?.RESEND_API_KEY || !env.RESEND_FROM_EMAIL) {
    log('webinar email skipped: Resend is not configured');
    return;
  }
  const messages = [{ to: [entry.email], ...confirmationEmail({ site: siteUrl(env), slots: entry.slots, updated }) }];
  if (env.JOBSHELL_ADMIN_EMAIL) messages.push({ to: [env.JOBSHELL_ADMIN_EMAIL], ...adminEmail() });
  await Promise.all(messages.map((message) => sendEmail(env, message, options)));
}
