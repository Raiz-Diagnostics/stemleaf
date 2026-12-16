// The platform catalogue (ui/kit-platforms.js) for the server: suggestions on load_table, the `platforms` tool, the
// Home tile. One source file serves the server, the tile frames and saved documents.
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(join(here, '..', 'ui', 'kit-platforms.js'), 'utf8');
const sandbox = { module: { exports: {} } };
new Function('module', 'exports', 'window', src)(sandbox.module, sandbox.module.exports, undefined);
export const Platforms = sandbox.module.exports;
// Extension files (ui/kit-platforms-<name>.js): plain scripts that call StemleafPlatforms.add(entry, { suggest }).
for (const f of readdirSync(join(here, '..', 'ui')).filter((x) => /^kit-platforms-.*\.js$/.test(x)).sort()) {
  try { new Function('StemleafPlatforms', readFileSync(join(here, '..', 'ui', f), 'utf8'))(Platforms); } catch (e) { console.error(`platform extension ${f} skipped: ${e.message}`); }
}
export const { PLATFORMS, GROUPS, suggest, request, catalogueText } = Platforms;
