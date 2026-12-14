// The dedicated browser for the sources that need a login. Offline: the downloader is a fake.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { BROWSER_BUILD, ensureBrowser, type BrowserDeps } from '../src/browser.ts';

const fake = (present: boolean): { deps: BrowserDeps; downloads: string[] } => {
  const downloads: string[] = [];
  return {
    downloads,
    deps: {
      pathIn: (dir) => `${dir}/chrome/chrome`,
      exists: () => present || downloads.length > 0,
      clean: async () => undefined,
      download: async (dir) => {
        downloads.push(dir);
      },
    },
  };
};

test('the version is pinned, never "latest"', () => {
  assert.match(BROWSER_BUILD, /^\d+\.\d+\.\d+\.\d+$/);
});

test('a browser already there is used without any download', async () => {
  const { deps, downloads } = fake(true);
  assert.deepEqual(await ensureBrowser('/data/browser', deps), { ok: true, path: '/data/browser/chrome/chrome' });
  assert.deepEqual(downloads, []);
});

test('a missing browser is downloaded once into the folder asked for', async () => {
  const { deps, downloads } = fake(false);
  assert.deepEqual(await ensureBrowser('/data/browser', deps), { ok: true, path: '/data/browser/chrome/chrome' });
  assert.deepEqual(downloads, ['/data/browser']);
});

test('a failed or incomplete download is a sentence that says what to do', async () => {
  const reason = 'the browser could not be downloaded: check the connection and try again, or set JOBSHELL_CHROME to a Chrome for Testing you installed';
  const failing: BrowserDeps = { pathIn: () => '/x', exists: () => false, clean: async () => undefined, download: async () => Promise.reject(new Error('ENOTFOUND')) };
  assert.deepEqual(await ensureBrowser('/d', failing), { ok: false, reason });
  const empty: BrowserDeps = { pathIn: () => '/x', exists: () => false, clean: async () => undefined, download: async () => undefined };
  assert.deepEqual(await ensureBrowser('/d', empty), { ok: false, reason });
});

test('what is left of a damaged install is removed before downloading again', async () => {
  const steps: string[] = [];
  const deps: BrowserDeps = {
    pathIn: () => '/x',
    exists: () => steps.includes('download'),
    clean: async () => { steps.push('clean'); },
    download: async () => { steps.push('download'); },
  };
  assert.equal((await ensureBrowser('/d', deps)).ok, true);
  assert.deepEqual(steps, ['clean', 'download']);
});
