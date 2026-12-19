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
  vm.runInNewContext(source, {
    document: { documentElement: { lang: 'en' }, head, body, createElement: element, addEventListener() {} },
    localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) },
    location: { reload: () => { reloads += 1; } },
  });
  const click = (label) => nodes.findLast((n) => n.tag === 'button' && n.textContent === label).listeners.click();
  return {
    store, click,
    beacons: () => nodes.filter((n) => n.tag === 'script'),
    banner: () => nodes.filter((n) => n.attributes.role === 'dialog' && !n.removed).length,
    reloads: () => reloads,
  };
}

test('nothing is loaded or stored before the visitor chooses', () => {
  const page = open();
  assert.equal(page.beacons().length, 0);
  assert.equal(page.banner(), 1);
  assert.equal(page.store.size, 0);
});

test('accepting loads the beacon once and is remembered', () => {
  const page = open();
  page.click('Accept');
  assert.equal(page.banner(), 0);
  assert.equal(page.beacons()[0].src, 'https://static.cloudflareinsights.com/beacon.min.js');
  assert.equal(page.beacons()[0].type, 'module');
  assert.match(page.beacons()[0].attributes['data-cf-beacon'], /19ffb7b6e9ad4b5aa2614aa9f9a6798d/);
  const next = open(page.store);
  assert.equal(next.beacons().length, 1);
  assert.equal(next.banner(), 0);
});

test('rejecting loads nothing and is remembered', () => {
  const page = open();
  page.click('Reject');
  const next = open(page.store);
  assert.equal(next.beacons().length, 0);
  assert.equal(next.banner(), 0);
});

test('consent can be withdrawn, which reloads the page without the beacon', () => {
  const page = open();
  page.click('Accept');
  page.click('Statistics preferences');
  page.click('Reject');
  assert.equal(page.reloads(), 1);
  assert.equal(open(page.store).beacons().length, 0);
});

test('a choice older than six months is asked again', () => {
  const old = JSON.stringify({ choice: 'accept', at: Date.now() - 184 * 864e5 });
  const page = open(new Map([[KEY, old]]));
  assert.equal(page.beacons().length, 0);
  assert.equal(page.banner(), 1);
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
