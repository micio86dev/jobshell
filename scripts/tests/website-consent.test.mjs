import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('../../website/consent.js', import.meta.url), 'utf8');
const KEY = 'jobshell.analytics';

// Minimal DOM: just what consent.js touches.
function open(store = new Map()) {
  const nodes = [];
  const element = (tag) => ({
    tag, children: [], attributes: {}, listeners: {}, removed: false, textContent: '',
    setAttribute(name, value) { this.attributes[name] = value; },
    addEventListener(type, fn) { this.listeners[type] = fn; },
    append(...items) { this.children.push(...items); nodes.push(...items); },
    remove() { this.removed = true; },
  });
  const head = element('head');
  const body = element('body');
  let reloads = 0;
  let sends = 0;
  const navigator = { sendBeacon: () => { sends += 1; return true; } };
  vm.runInNewContext(source, {
    document: { documentElement: { lang: 'en' }, head, body, createElement: element, addEventListener() {} },
    localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) },
    navigator,
    location: { reload: () => { reloads += 1; navigator.sendBeacon('https://cloudflareinsights.com/cdn-cgi/rum'); } },
  });
  const click = (label) => nodes.findLast((n) => n.tag === 'button' && n.textContent === label).listeners.click();
  return {
    store, click,
    beacons: () => nodes.filter((n) => n.tag === 'script'),
    banner: () => nodes.filter((n) => n.attributes.role === 'dialog' && !n.removed).length,
    dialogText: () => nodes.findLast((n) => n.attributes.role === 'dialog').children[0].textContent,
    reloads: () => reloads,
    sends: () => sends,
    leave: () => navigator.sendBeacon('https://cloudflareinsights.com/cdn-cgi/rum'),
  };
}

test('a first visit loads the beacon once, shows no banner and stores nothing', () => {
  const page = open();
  assert.equal(page.beacons().length, 1);
  assert.equal(page.beacons()[0].src, 'https://static.cloudflareinsights.com/beacon.min.js');
  assert.equal(page.beacons()[0].type, 'module');
  assert.match(page.beacons()[0].attributes['data-cf-beacon'], /19ffb7b6e9ad4b5aa2614aa9f9a6798d/);
  assert.equal(page.banner(), 0);
  assert.equal(page.store.size, 0);
});

test('opting out stores only that preference, silences the running beacon and reloads', () => {
  const page = open();
  page.click('Statistics preferences');
  page.click('Turn off');
  assert.deepEqual([...page.store], [[KEY, 'off']]);
  assert.equal(page.reloads(), 1);
  assert.equal(page.sends(), 0);
  const next = open(page.store);
  assert.equal(next.beacons().length, 0);
  assert.equal(next.banner(), 0);
});

test('when a choice could not be remembered, statistics stay off until turned on for the page', () => {
  const unwritable = { get() {}, set() { throw new Error('blocked'); }, delete() {} };
  const unreadable = { get() { throw new Error('blocked'); }, set() {}, delete() {} };
  for (const store of [unwritable, unreadable]) {
    const page = open(store);
    assert.equal(page.beacons().length, 0);
    page.click('Statistics preferences');
    page.click('Turn on');
    assert.equal(page.beacons().length, 1);
    page.click('Statistics preferences');
    page.click('Turn off');
    page.leave();
    assert.equal(page.sends(), 0);
  }
});

test('opting back in loads the beacon again and removes the preference', () => {
  const page = open(new Map([[KEY, 'off']]));
  page.click('Statistics preferences');
  page.click('Turn on');
  assert.equal(page.store.size, 0);
  assert.equal(page.beacons().length, 1);
  assert.equal(page.reloads(), 0);
  assert.equal(open(page.store).beacons().length, 1);
});

test('a rejection stored by the earlier banner is still an opt-out, however old', () => {
  const old = JSON.stringify({ choice: 'reject', at: 0 });
  assert.equal(open(new Map([[KEY, old]])).beacons().length, 0);
});

test('an acceptance stored by the earlier banner keeps statistics on', () => {
  const old = JSON.stringify({ choice: 'accept', at: 0 });
  assert.equal(open(new Map([[KEY, old]])).beacons().length, 1);
});

test('every page loads consent.js and Pages may not inject the beacon on its own', async () => {
  for (const name of ['index.html', 'privacy.html', 'install-macos.html', 'app/index.html']) {
    const html = await readFile(new URL(`../../website/${name}`, import.meta.url), 'utf8');
    assert.match(html, /<script src="\/consent\.js"><\/script>/, name);
  }
  const headers = await readFile(new URL('../../website/_headers', import.meta.url), 'utf8');
  assert.match(headers, /Cache-Control: public, max-age=0, must-revalidate, no-transform/);
});

test('the banner classes do not collide with classes the pages already use', async () => {
  const own = [...source.matchAll(/className = "([^"]+)"/g)].map((m) => m[1]);
  assert.ok(own.length > 0);
  for (const name of ['index.html', 'privacy.html', 'install-macos.html', 'app/index.html', 'landing.css']) {
    const text = await readFile(new URL(`../../website/${name}`, import.meta.url), 'utf8');
    for (const cls of own) assert.doesNotMatch(text, new RegExp(`(class="[^"]*(?<![\\w-])|\\.)${cls}(?![\\w-])`), `${cls} in ${name}`);
  }
});

test('the dialog itself says that the choice can be changed at any time, whichever way it is set', () => {
  const on = open();
  on.click('Statistics preferences');
  assert.match(on.dialogText(), /any time/);
  const off = open(new Map([[KEY, 'off']]));
  off.click('Statistics preferences');
  assert.match(off.dialogText(), /any time/);
});
