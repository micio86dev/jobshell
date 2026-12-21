import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { SLOTS } from '../../functions/_lib/webinar-slots.js';

const read = (p) => readFile(new URL(`../../website/${p}`, import.meta.url), 'utf8');
const script = await read('webinar.js');

function element(id) {
  return {
    id, textContent: '', value: '', checked: false, hidden: false, className: '', type: '', focused: 0, scrolled: 0,
    attributes: {}, style: {}, children: [], listeners: {}, classes: new Set(),
    get classList() {
      return { add: (c) => this.classes.add(c), remove: (c) => this.classes.delete(c) };
    },
    set innerHTML(v) { this.children = []; },
    setAttribute(n, v) { this.attributes[n] = String(v); },
    removeAttribute(n) { delete this.attributes[n]; },
    appendChild(c) { this.children.push(c); },
    addEventListener(t, h) { (this.listeners[t] ??= []).push(h); },
    focus() { this.focused += 1; },
    scrollIntoView() { this.scrolled += 1; },
  };
}
const all = (node) => [node, ...node.children.flatMap(all)];
const text = (node) => all(node).map((n) => n.textContent).join(' ');
const settle = () => new Promise((resolve) => setImmediate(resolve));

const view = (counts = {}, responses = 0) => ({
  responses,
  slots: SLOTS.map((s) => ({ ...s, count: counts[s.id] ?? 0, pct: responses ? Math.round(((counts[s.id] ?? 0) / responses) * 100) : 0 }))
    .sort((a, b) => b.count - a.count || a.id.localeCompare(b.id)),
});

async function mount({ open = true, hash = '', post, firstTouch } = {}) {
  const nodes = new Map();
  const get = (id) => {
    if (!nodes.has(id)) nodes.set(id, element(id));
    return nodes.get(id);
  };
  // As in the page: hidden until the script reveals them.
  for (const id of ['disponibilita-webinar', 'webinar-cta', 'webinar-success']) get(id).hidden = true;
  const calls = [];
  const listeners = {};
  const documentListeners = {};
  const state = { open };
  const context = {
    window: {
      JobshellI18n: { t: (key) => key, lang: () => 'it' },
      location: { hash },
      JobshellFirstTouch: firstTouch,
      addEventListener(t, h) { listeners[t] = h; },
    },
    document: { getElementById: get, createElement: element, addEventListener(t, h) { documentListeners[t] = h; } },
    fetch: async (url, options) => {
      calls.push({ url, options });
      if (options?.method === 'POST') return post;
      return { ok: true, json: async () => (state.open ? { open: true, adherents: 100, ...view() } : { open: false, adherents: 99 }) };
    },
    setTimeout() {},
    Intl, Date, JSON, Number, String, Math,
  };
  vm.runInNewContext(script, context);
  await settle();
  const boxes = () => all(get('w-slots')).filter((n) => n.type === 'checkbox');
  const submit = async () => {
    await get('webinar-form').listeners.submit[0]({ preventDefault() {} });
    await settle();
  };
  const fill = () => {
    get('w-email').value = 'a@b.it';
    get('w-consent').checked = true;
    boxes()[0].checked = true;
  };
  const join = async (email) => {
    documentListeners['jobshell:joined']({ detail: { email } });
    await settle();
  };
  return { get, boxes, submit, fill, calls, context, listeners, state, join };
}

const posts = (page) => page.calls.filter((c) => c.options?.method === 'POST');

test('below the threshold the section and the call to action stay hidden', async () => {
  const page = await mount({ open: false, hash: '#disponibilita-webinar' });
  assert.equal(page.get('disponibilita-webinar').hidden, true);
  assert.equal(page.get('webinar-cta').hidden, true);
  assert.equal(page.get('w-email').focused, 0);
});

test('once open it shows the form with every slot and the aggregate', async () => {
  const page = await mount();
  assert.equal(page.get('disponibilita-webinar').hidden, false);
  assert.equal(page.get('webinar-cta').hidden, false);
  assert.equal(page.boxes().length, 12);
  assert.match(text(page.get('w-slots')), /venerdì 8 gennaio/i);
  assert.equal(page.get('w-results').children.length, 12);
  assert.equal(page.get('w-email').focused, 0);
});

test('arriving on the anchor scrolls to the form, highlights it and focuses the email', async () => {
  const page = await mount({ hash: '#disponibilita-webinar' });
  assert.equal(page.get('webinar-card').scrolled, 1);
  assert.ok(page.get('webinar-card').classes.has('flash'));
  assert.equal(page.get('w-email').focused, 1);
});

test('missing choices are marked before anything is sent', async () => {
  const page = await mount();
  await page.submit();
  assert.equal(posts(page).length, 0);
  assert.equal(page.get('w-err-email').textContent, 'err.required');
  assert.equal(page.get('w-err-slots').textContent, 'w.err.slots');
  assert.equal(page.get('w-err-consent').textContent, 'err.consent');
});

test('a saved answer shows the success panel, the choices, the top slots and a way to update', async () => {
  const chosen = SLOTS[0].id;
  const page = await mount({
    post: { status: 200, json: async () => ({ ok: true, updated: true, selected: [chosen], aggregate: view({ [chosen]: 1 }, 1) }) },
  });
  page.fill();
  await page.submit();
  const body = JSON.parse(posts(page)[0].options.body);
  assert.deepEqual([body.email, body.slots, body.consent, 'role' in body, 'name' in body], ['a@b.it', [chosen], true, false, false]);
  assert.equal(page.get('webinar-form').hidden, true);
  assert.equal(page.get('webinar-success').hidden, false);
  assert.equal(page.get('w-success-title').textContent, 'w.ok.updated');
  assert.match(text(page.get('w-success-selected')), /17:00/);
  assert.equal(page.get('w-success-top').children.length, 1);
  assert.equal(page.get('w-results').children[0].className, 'result top-slot');
  page.get('w-update').listeners.click[0]();
  assert.equal(page.get('webinar-form').hidden, false);
  assert.equal(page.get('webinar-success').hidden, true);
  assert.equal(page.boxes()[0].checked, true);
});

test('the section sits on the home page, links to the privacy page and keeps the waitlist form', async () => {
  const html = await read('index.html');
  assert.match(html, /<section[^>]*id="disponibilita-webinar"[^>]*hidden/);
  assert.match(html, /id="join-form"/);
  assert.match(html, /<script src="\/webinar\.js"><\/script>/);
  assert.match(html.slice(html.indexOf('id="webinar-form"')), /href="\/privacy\.html"/);
});

test('no webinar copy uses an em dash, in any language', async () => {
  const ctx = { window: {} };
  vm.runInNewContext(await read('i18n-extra.js'), ctx);
  for (const dict of Object.values(ctx.window.JOBSHELL_I18N_EXTRA)) {
    for (const [key, value] of Object.entries(dict)) if (key.startsWith('w.')) assert.doesNotMatch(value, /\u2014/, key);
  }
  assert.equal(ctx.window.JOBSHELL_I18N_EXTRA.it['w.cta'], 'Dai la tua disponibilità');
});

test('an email that has not joined is sent to the sign-up form', async () => {
  const page = await mount({ post: { status: 403, json: async () => ({ error: 'not_member' }) } });
  page.get('w-join-link').hidden = true;
  page.fill();
  await page.submit();
  assert.equal(page.get('w-status').textContent, 'w.err.member');
  assert.equal(page.get('w-join-link').hidden, false);
  assert.equal(page.get('webinar-success').hidden, true);
  const html = await read('index.html');
  assert.match(html, /id="w-join-link" href="#aderisci"[^>]*hidden/);
  assert.doesNotMatch(html, /id="w-(role|name)"/);
});

test('right after joining, the form opens with that email already set and locked', async () => {
  // This sign-up is the one that reaches the threshold.
  const page = await mount({ open: false });
  page.state.open = true;
  await page.join('a@b.it');
  assert.equal(page.get('disponibilita-webinar').hidden, false);
  assert.equal(page.get('webinar-cta').hidden, false);
  assert.equal(page.get('w-email').value, 'a@b.it');
  assert.equal(page.get('w-email').readOnly, true);
  assert.equal(page.get('w-welcome').hidden, false);
  assert.equal(page.get('w-email-join').hidden, true);
  assert.equal(page.get('webinar-card').scrolled, 1);
  assert.equal(page.boxes()[0].focused, 1);
  assert.equal(page.get('w-email').focused, 0);
});

test('joining below the threshold opens nothing', async () => {
  const page = await mount({ open: false });
  await page.join('a@b.it');
  assert.equal(page.get('disponibilita-webinar').hidden, true);
  assert.notEqual(page.get('w-email').readOnly, true);
});

test('the form says which email to use and links to the sign-up for the others', async () => {
  const html = await read('index.html');
  const field = html.slice(html.indexOf('id="webinar-form"'), html.indexOf('id="w-slots"'));
  assert.match(field, /stessa email con cui hai aderito/);
  assert.match(field, /href="#aderisci"/);
});

test('the webinar answer sends the first touch of this visit, and nothing when there is none', async () => {
  const ok = { status: 200, json: async () => ({ ok: true, updated: false, selected: [SLOTS[0].id], aggregate: view({ [SLOTS[0].id]: 1 }, 1) }) };
  const touch = { utmSource: 'linkedin', utmMedium: '', utmCampaign: '', utmContent: '', ref: '', referrerHost: 'www.linkedin.com', landingPath: '/', firstTouchAt: '2026-12-21T09:59:00.000Z' };
  const withTouch = await mount({ post: ok, firstTouch: touch });
  withTouch.fill();
  await withTouch.submit();
  const body = JSON.parse(posts(withTouch)[0].options.body);
  assert.deepEqual([body.utmSource, body.referrerHost, body.landingPath, body.firstTouchAt], ['linkedin', 'www.linkedin.com', '/', '2026-12-21T09:59:00.000Z']);
  const without = await mount({ post: ok });
  without.fill();
  await without.submit();
  const empty = JSON.parse(posts(without)[0].options.body);
  assert.deepEqual([empty.utmSource, empty.referrerHost, empty.firstTouchAt], [undefined, undefined, undefined]);
});
