/**
 * The dedicated browser for the sources that need a login: Chrome for Testing, because a branded
 * Chrome ignores `--load-extension`. It is downloaded from Google the first time it is needed, at one
 * pinned version, so the installers stay small and every computer runs the same build.
 */
import { existsSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';

import { Browser, computeExecutablePath, detectBrowserPlatform, install } from '@puppeteer/browsers';

/** Raise it on purpose, after trying the sources with the new version. */
export const BROWSER_BUILD = '159.0.8154.59';

export type BrowserDeps = {
  pathIn: (cacheDir: string) => string;
  exists: (path: string) => boolean;
  /** Remove what is left of the pinned version, so a damaged install is not mistaken for a present one. */
  clean: (cacheDir: string) => Promise<void>;
  download: (cacheDir: string) => Promise<void>;
};

const platform = () => {
  const found = detectBrowserPlatform();
  if (found === undefined) throw new Error('unsupported system');
  return found;
};

export const defaultBrowserDeps: BrowserDeps = {
  pathIn: (cacheDir) => computeExecutablePath({ browser: Browser.CHROME, buildId: BROWSER_BUILD, cacheDir, platform: platform() }),
  exists: existsSync,
  clean: async (cacheDir) => {
    await rm(join(cacheDir, Browser.CHROME, `${platform()}-${BROWSER_BUILD}`), { recursive: true, force: true });
  },
  download: async (cacheDir) => {
    await install({ browser: Browser.CHROME, buildId: BROWSER_BUILD, cacheDir, platform: platform() });
  },
};

export type BrowserResult = { ok: true; path: string } | { ok: false; reason: string };

const FAILED = 'the browser could not be downloaded: check the connection and try again, or set JOBSHELL_CHROME to a Chrome for Testing you installed';

/** The path of the pinned browser in `cacheDir`, downloading it when it is not there. */
export const ensureBrowser = async (cacheDir: string, deps: BrowserDeps = defaultBrowserDeps): Promise<BrowserResult> => {
  try {
    const path = deps.pathIn(cacheDir);
    if (deps.exists(path)) return { ok: true, path };
    await deps.clean(cacheDir);
    await deps.download(cacheDir);
    return deps.exists(path) ? { ok: true, path } : { ok: false, reason: FAILED };
  } catch {
    return { ok: false, reason: FAILED };
  }
};
