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
function mount({ post } = {}) {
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

  const document = {
    getElementById: get,
    createElement: (tag) => element(tag),
    addEventListener() {},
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
    return { json: async () => ({ total: 0, byRole: {}, latest: [], demo: true }) };
  };
  const context = {
    window: { JobshellI18n: { t: (key) => DICT[key] ?? key } },
    document,
    navigator: {},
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
  return { get, submit, calls, fieldErrors };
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
  assert.equal(page.get('form-status').getAttribute('data-kind'), 'consent');
});

test('the client marks an invalid email before sending anything', async () => {
  const page = mount();
  await page.submit({ ...validValues, email: 'nope' });
  assert.equal(page.calls.filter((c) => c.options?.method === 'POST').length, 0);
  assert.equal(page.fieldErrors().email, DICT['err.email']);
  assert.equal(page.get('form-status').getAttribute('data-kind'), 'invalid');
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
  assert.equal(page.get('form-status').getAttribute('data-kind'), 'error');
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
