// Finds playwright (or playwright-core) and a system Chrome or Edge for the browser checks, with no environment variables
// needed when they exist. Order for the module: this folder's node_modules, the current folder, PLAYWRIGHT_MODULE=<dir>, npm's
// global root. Order for the browser: PLAYWRIGHT_CHROMIUM, playwright's own download (when it is there), then well-known
// Chrome, Chromium and Edge locations on Windows, macOS and Linux.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';

export function loadPlaywright() {
  const bases = [import.meta.url, pathToFileURL(join(process.cwd(), 'x.mjs')).href];
  if (process.env.PLAYWRIGHT_MODULE) bases.push(pathToFileURL(join(process.env.PLAYWRIGHT_MODULE, 'x.mjs')).href);
  try { bases.push(pathToFileURL(join(execSync('npm root -g', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(), 'x.mjs')).href); } catch { /* no npm */ }
  for (const name of ['playwright', 'playwright-core']) for (const b of bases) { try { return createRequire(b)(name); } catch { /* next */ } }
  return null;
}

export function systemChrome() {
  if (process.env.PLAYWRIGHT_CHROMIUM) return process.env.PLAYWRIGHT_CHROMIUM;
  const env = process.env, c = [];
  if (process.platform === 'win32') {
    for (const base of [env.PROGRAMFILES, env['PROGRAMFILES(X86)'], env.LOCALAPPDATA]) if (base) {
      c.push(join(base, 'Google', 'Chrome', 'Application', 'chrome.exe'), join(base, 'Microsoft', 'Edge', 'Application', 'msedge.exe'), join(base, 'Chromium', 'Application', 'chrome.exe'));
    }
  } else if (process.platform === 'darwin') {
    c.push('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge');
  } else {
    c.push('/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium', '/usr/bin/microsoft-edge', '/usr/bin/microsoft-edge-stable');
  }
  return c.find((p) => existsSync(p)) ?? undefined;
}

/** Launches headless Chromium: playwright's own browser when it is installed, else the system Chrome or Edge. */
export async function launchBrowser(playwright, options = {}) {
  let own = null;
  try { own = playwright.chromium.executablePath(); } catch { /* no bundled browser path */ }
  const executablePath = process.env.PLAYWRIGHT_CHROMIUM || (own && existsSync(own) ? undefined : systemChrome());
  return playwright.chromium.launch({ headless: true, executablePath, ...options });
}
