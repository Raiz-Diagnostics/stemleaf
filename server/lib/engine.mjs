// The JavaScript R layer (ui/kit-r.js plus every ui/kit-r-*.js), loaded once for the server's own use: the data helpers
// (applyFilter, row states, export and import) are written once there and run identically in saved documents, in Node
// for the harness (r/compare-lib.mjs) and here. R itself still computes every analysis on the server.
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const uiDir = join(here, '..', 'ui');

export function loadEngine() {
  const files = ['kit-r.js', ...readdirSync(uiDir).filter((f) => /^kit-r-.*\.js$/.test(f)).sort()];
  const sandbox = { module: { exports: {} } };
  for (const f of files) {
    const src = readFileSync(join(uiDir, f), 'utf8');
    if (f === 'kit-r.js') { new Function('module', 'exports', src)(sandbox.module, sandbox.module.exports); sandbox.StemleafR = sandbox.module.exports; }
    else new Function('StemleafR', 'window', 'globalThis', src)(sandbox.StemleafR, sandbox, sandbox);
  }
  return sandbox.StemleafR;
}

export const StemleafR = loadEngine();
