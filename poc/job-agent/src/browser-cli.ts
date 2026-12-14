#!/usr/bin/env node
/**
 * Print the path of the dedicated browser, downloading it first when it is missing.
 *
 * Usage: node src/browser-cli.ts --dir <folder>
 *
 * Exit 0: the path on stdout. Exit 2: the reason on stderr.
 */
import { ensureBrowser } from './browser.ts';

const index = process.argv.indexOf('--dir');
const dir = index === -1 ? undefined : process.argv[index + 1];
if (dir === undefined) {
  process.stderr.write('--dir <folder> is required\n');
  process.exit(2);
}

const result = await ensureBrowser(dir);
if (result.ok) {
  process.stdout.write(`${result.path}\n`);
} else {
  process.stderr.write(`${result.reason}\n`);
  process.exitCode = 2;
}
