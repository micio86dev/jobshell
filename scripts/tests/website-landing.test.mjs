import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const landing = await readFile(new URL('../../website/landing.js', import.meta.url), 'utf8');
const css = await readFile(new URL('../../website/landing.css', import.meta.url), 'utf8');

const DICT = {
  'err.required': 'Campo obbligatorio',
  'err.email': "Inserisci un'email valida",
  'err.consent': 'Serve il tuo consenso per continuare',
  'err.generic': 'Qualcosa è andato storto. Riprova tra poco.',
  'f.sending': 'Invio in corso…',
  'goal.progress': '{n} su {goal} aderenti',
  'goal.left': 'ne mancano {left}',
  'goal.reached': 'Obiettivo raggiunto',
  'goal.total': '{n} aderenti',
  'share.title': 'Jobshell',
  'share.text': 'Entra anche tu',
  'ok.copied': 'Link copiato',
};

function element(id) {
  const attributes = {};
  if (id.startsWith('err:')) attributes['data-err'] = id.slice(4);
  return {
    id,
    textContent: '',
    hidden: false,
    value: '',
    checked: false,
    attributes,
    style: {},
    children: [],
    listeners: {},
    setAttribute(name, value) { this.attributes[name] = String(value); },
    removeAttribute(name) { delete this.attributes[name]; },
    getAttribute(name) { return this.attributes[name] ?? null; },
    appendChild(child) { this.children.push(child); },
    addEventListener(type, handler) { (this.listeners[type] ??= []).push(handler); },
    querySelectorAll() { return []; },
    querySelector() { return null; },
  };
}

// Runs the real landing.js against a small DOM stub and returns the handles a test needs.
function mount({ post, search = '', stats, nav = {}, referrer = '', pathname = '/' } = {}) {
  const nodes = new Map();
  const get = (id) => {
    if (!nodes.has(id)) nodes.set(id, element(id));
    return nodes.get(id);
  };
  const interests = ['ai', 'webinar'].map((value) => ({ value, checked: value === 'ai' }));
  const errNodes = ['name', 'email', 'role', 'consent'].map((name) => element(`err:${name}`));
  const form = get('join-form');
  const website = element('f-website');
  form.querySelectorAll = (selector) => (selector === 'input[name="interests"]' ? interests : []);
  form.querySelector = (selector) => (selector === 'input[name="website"]' ? website : null);

  const events = [];
  const document = {
    referrer,
    getElementById: get,
    createElement: (tag) => element(tag),
    addEventListener() {},
    dispatchEvent(event) { events.push(event); },
    querySelectorAll(selector) {
      return selector === '[data-err]' ? errNodes : [];
    },
  };
  const calls = [];
  const fetch = async (url, options) => {
    calls.push({ url, options });
    if (options?.method === 'POST') {
      const postCalls = calls.filter((c) => c.options?.method === 'POST').length - 1;
      if (typeof post === 'function') return post(postCalls);
      return post ?? { status: 200, json: async () => ({ ok: true }) };
    }
    return { json: async () => stats ?? ({ total: 0, byRole: {}, latest: [], demo: true }) };
  };
  const context = {
    window: { JobshellI18n: { t: (key) => DICT[key] ?? key }, location: { search, pathname, href: `https://jobshell.dev${pathname}${search}`, origin: 'https://jobshell.dev', hostname: 'jobshell.dev' } },
    document,
    CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init.detail; } },
    navigator: nav,
    fetch,
    requestAnimationFrame() {},
    URL,
    JSON,
    Number,
    String,
    Math,
    Date,
    console,
  };
  vm.runInNewContext(landing, context);

  const submit = async (values = {}) => {
    for (const [key, value] of Object.entries(values)) get(`f-${key}`).value = value;
    if ('consent' in values) get('f-consent').checked = values.consent;
    get('f-public').checked = values.publicListing === true;
    await form.listeners.submit[0]({ preventDefault() {} });
    await new Promise((resolve) => setImmediate(resolve));
  };
  const fieldErrors = () =>
    Object.fromEntries(errNodes.map((el) => [el.getAttribute('data-err'), el.textContent]));
  return { get, submit, calls, fieldErrors, events, window: context.window };
}

const validValues = {
  name: 'Mario Rossi',
  email: 'mario@example.com',
  role: 'developer',
  city: 'Roma',
  consent: true,
};

test('the client marks the consent field before sending anything', async () => {
  const page = mount();
  await page.submit({ ...validValues, consent: false });
  assert.equal(page.calls.filter((c) => c.options?.method === 'POST').length, 0);
  assert.equal(page.fieldErrors().consent, DICT['err.consent']);
  assert.equal(page.get('form-status').textContent, '');
});

test('the client marks an invalid email before sending anything', async () => {
  const page = mount();
  await page.submit({ ...validValues, email: 'nope' });
  assert.equal(page.calls.filter((c) => c.options?.method === 'POST').length, 0);
  assert.equal(page.fieldErrors().email, DICT['err.email']);
  assert.equal(page.get('form-status').textContent, '');
});

test('the client marks a missing name and role before sending anything', async () => {
  const page = mount();
  await page.submit({ ...validValues, name: '', role: '' });
  assert.equal(page.calls.filter((c) => c.options?.method === 'POST').length, 0);
  assert.equal(page.fieldErrors().name, DICT['err.required']);
  assert.equal(page.fieldErrors().role, DICT['err.required']);
});

test('server field errors are shown next to the field that failed', async () => {
  const page = mount({
    post: { status: 400, json: async () => ({ error: 'invalid', fields: { name: 'required', email: 'invalid' } }) },
  });
  await page.submit(validValues);
  const errors = page.fieldErrors();
  assert.equal(errors.name, DICT['err.required']);
  assert.equal(errors.email, DICT['err.email']);
  assert.equal(errors.role, '');
  assert.equal(page.get('form-status').textContent, '');
});

test('a successful join clears the per-field errors', async () => {
  const page = mount({
    post: (index) =>
      index === 0
        ? { status: 400, json: async () => ({ error: 'invalid', fields: { name: 'required' } }) }
        : { status: 200, json: async () => ({ ok: true }) },
  });
  await page.submit(validValues);
  assert.notEqual(page.fieldErrors().name, '');
  await page.submit(validValues);
  assert.equal(page.fieldErrors().name, '');
});

test('the status kinds emitted by landing.js are styled by landing.css', () => {
  const kinds = [...new Set([...landing.matchAll(/showStatus\('([^']+)'/g)].map((m) => m[1]))];
  for (const kind of kinds) {
    assert.match(css, new RegExp(`\\.form-status\\[data-kind="${kind}"\\]`), `${kind} has no style`);
  }
});

const posted = (page) => JSON.parse(page.calls.find((c) => c.options?.method === 'POST').options.body);

test('appearing in the public counter is a separate choice, off unless ticked', async () => {
  const off = mount();
  await off.submit(validValues);
  assert.equal(posted(off).publicListing, false);
  const on = mount();
  await on.submit({ ...validValues, publicListing: true });
  assert.equal(posted(on).publicListing, true);
});

test('the campaign source in the link is sent with the sign-up, and nothing else from the query', async () => {
  const page = mount({ search: '?utm_source=reddit&utm_medium=post&utm_campaign=dic&ref=ana&token=secret' });
  await page.submit(validValues);
  const body = posted(page);
  assert.deepEqual([body.utmSource, body.utmMedium, body.utmCampaign, body.ref], ['reddit', 'post', 'dic', 'ana']);
  assert.ok(!JSON.stringify(body).includes('secret'));
  const none = mount();
  await none.submit(validValues);
  assert.deepEqual([posted(none).utmSource, posted(none).ref], ['', '']);
});

const stats = (total, latest = []) => ({ total, byRole: { developer: total }, latest, demo: false });
const settle = () => new Promise((resolve) => setImmediate(resolve));

test('the goal progress follows the real counter and never exceeds the bar', async () => {
  const page = mount({ stats: stats(37) });
  await settle();
  assert.equal(page.get('goal-count').textContent, '37 su 100 aderenti');
  assert.equal(page.get('goal-left').textContent, 'ne mancano 63');
  assert.equal(page.get('goal-bar').style.width, '37%');
  assert.equal(page.get('goal-track').getAttribute('aria-valuenow'), '37');
  const done = mount({ stats: stats(120) });
  await settle();
  assert.equal(done.get('goal-count').textContent, '120 aderenti');
  assert.equal(done.get('goal-bar').style.width, '100%');
  assert.equal(done.get('goal-left').textContent, DICT['goal.reached']);
});

test('the latest members block is hidden when nobody opted in to be listed', async () => {
  const empty = mount({ stats: stats(3, []) });
  await settle();
  assert.equal(empty.get('count-latest-block').hidden, true);
  const listed = mount({ stats: stats(3, [{ initials: 'MR', role: 'developer', city: '' }]) });
  await settle();
  assert.equal(listed.get('count-latest-block').hidden, false);
});

test('after joining, the visitor can copy the share link or use the native share sheet', async () => {
  const copied = [];
  const shared = [];
  const page = mount({ nav: { clipboard: { writeText: async (text) => { copied.push(text); } }, share: async (data) => { shared.push(data); } } });
  assert.equal(page.get('share-native').hidden, false);
  await page.get('copy-link').listeners.click[0]();
  assert.deepEqual(copied, ['https://jobshell.dev/?ref=share']);
  await page.get('share-native').listeners.click[0]();
  assert.equal(shared[0].url, 'https://jobshell.dev/?ref=share');
  const without = mount();
  assert.equal(without.get('share-native').hidden, true);
});

test('a member, new or already listed, is announced to the rest of the page', async () => {
  for (const status of [200, 409]) {
    const page = mount({ post: { status, json: async () => ({}) } });
    await page.submit({ ...validValues, email: 'Mario@Example.com' });
    assert.deepEqual(page.events.map((e) => [e.type, e.detail.email]), [['jobshell:joined', 'mario@example.com']]);
  }
  const refused = mount({ post: { status: 429, json: async () => ({}) } });
  await refused.submit(validValues);
  assert.equal(refused.events.length, 0);
});

test('the first touch of this visit is read once, as host only, and sent with the sign-up', async () => {
  const page = mount({
    search: '?utm_source=linkedin&utm_medium=organic_social&utm_campaign=c&utm_content=post1&ref=share&fbclid=secret',
    referrer: 'https://www.linkedin.com/feed/update?x=secret', pathname: '/',
  });
  await page.submit(validValues);
  const body = posted(page);
  assert.equal(body.utmContent, 'post1');
  assert.equal(body.referrerHost, 'www.linkedin.com');
  assert.equal(body.landingPath, '/');
  assert.match(body.firstTouchAt, /^\d{4}-\d\d-\d\dT/);
  assert.ok(!JSON.stringify(body).includes('secret'));
  assert.ok(!JSON.stringify(body).includes('/feed'));
  assert.equal(page.window.JobshellFirstTouch.referrerHost, 'www.linkedin.com');
});

test('our own site as referrer, or none, is sent as no referrer host', async () => {
  const own = mount({ referrer: 'https://jobshell.dev/privacy.html' });
  await own.submit(validValues);
  assert.equal(posted(own).referrerHost, '');
  const none = mount({ referrer: 'not a url' });
  await none.submit(validValues);
  assert.equal(posted(none).referrerHost, '');
});
