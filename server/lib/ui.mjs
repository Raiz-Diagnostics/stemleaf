// Assembles a tile's HTML: ui/<tile>.html with the ext-apps client, kit.css and kit.js inlined.
// The frame has no network access, so everything it needs must be in the document.
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from './build.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const UI_DIR = join(here, '..', 'ui');
const require = createRequire(import.meta.url);
const DEV = process.env.STEMLEAF_DEV === '1';

let bundleCache = null;
export function extAppsBundle() {
  if (bundleCache) return bundleCache;
  const bundlePath = require.resolve('@modelcontextprotocol/ext-apps/app-with-deps');
  const src = readFileSync(bundlePath, 'utf8');
  if (src.includes('</script')) throw new Error('ext-apps bundle contains "</script"; cannot inline safely');
  const m = src.match(/export\s*\{([^}]*)\}\s*;?\s*(\/\/# sourceMappingURL=\S*\s*)?$/);
  if (!m) throw new Error('could not find the trailing export statement in app-with-deps.js');
  const entries = m[1].split(',').map((s) => s.trim()).filter(Boolean).map((s) => {
    const [local, exported = local] = s.split(/\s+as\s+/).map((x) => x.trim());
    return `${JSON.stringify(exported)}: ${local}`;
  });
  const version = JSON.parse(readFileSync(join(dirname(bundlePath), '..', '..', 'package.json'), 'utf8')).version;
  bundleCache = { code: `${src.slice(0, m.index)}\nwindow.__mcpExtApps = { ${entries.join(', ')} };\n`, version };
  return bundleCache;
}

function read(name) {
  const p = join(UI_DIR, name);
  if (!existsSync(p)) return '';
  const s = readFileSync(p, 'utf8');
  if (s.includes('</script')) throw new Error(`${name} contains "</script"; cannot inline safely`);
  return s;
}

/**
 * The kit as one script: the core files, then every ui/kit-platforms-<name>.js (catalogue entries of add-on tiles) and
 * every ui/kit-x-<name>.js (kit extensions: figure export, glossary, ...), sorted by name. Extensions only use the
 * public window.StemleafKit / window.StemleafPlatforms surface, so adding one never edits a core file.
 */
export function kitJs() {
  const files = readdirSync(UI_DIR);
  const ext = [...files.filter((f) => /^kit-platforms-.*\.js$/.test(f)).sort(), ...files.filter((f) => /^kit-x-.*\.js$/.test(f)).sort()];
  // The build of this server goes first, so every frame can show which copy drew it (ui/kit-x-version.js).
  const b = build();
  const head = `window.__STEMLEAF_BUILD = ${JSON.stringify({ version: b.version, id: b.id, date: b.date, current: b.current, label: b.label })};`;
  return [head, ...['kit.js', 'kit-interact.js', 'kit-3d.js', 'kit-platforms.js', ...ext].map(read)].join('\n');
}

/**
 * Fills a template's placeholders in ONE pass over the template. Every occurrence of /*__NAME__*\/ is replaced by map[NAME]
 * (an unknown name is left as it is), and the inserted text is never scanned again, so a payload, table value or kit text
 * that happens to contain placeholder text cannot be mistaken for a placeholder or shift the real ones.
 */
const PLACEHOLDER = /\/\*__(EXT_APPS_BUNDLE|KIT_CSS|KIT_JS|ENGINE_JS|WB_BUNDLE)__\*\//g;
export function fillPlaceholders(template, map) {
  return template.replace(PLACEHOLDER, (m, k) => (Object.prototype.hasOwnProperty.call(map, k) && map[k] != null ? map[k] : m));
}

/** JSON that is safe inside a <script>: no character can end the script or break a JS string literal. */
function jsonForScript(o) { return JSON.stringify(o).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029'); }

const htmlCache = new Map();
/** Returns the full HTML document for a tile file name such as "distribution.html". */
export function tileHtml(file) {
  if (!DEV && htmlCache.has(file)) return htmlCache.get(file);
  const p = join(UI_DIR, file);
  if (!existsSync(p)) throw new Error(`ui file missing: ${file}`);
  const raw = readFileSync(p, 'utf8');
  for (const ph of ['/*__EXT_APPS_BUNDLE__*/', '/*__KIT_JS__*/']) if (raw.includes(ph) === false) throw new Error(`${file} lacks the ${ph} placeholder`);
  // The Workbench shell carries the JavaScript R layer (ENGINE_JS) and every report's tool source and frame template (WB_BUNDLE) in
  // its own document: hosts cap a tool result (Claude: 1 MB) and these parts are about 3 MB, so they cannot travel with the result.
  const shell = raw.includes('/*__WB_' + 'BUNDLE__*/');
  let wb = '';
  if (shell) { const b = workbenchBundle(); wb = jsonForScript({ tools: b.tools, templates: b.templates }); }
  const html = fillPlaceholders(raw, { EXT_APPS_BUNDLE: extAppsBundle().code, KIT_CSS: read('kit.css'), KIT_JS: kitJs(), ENGINE_JS: shell ? engineSource() : '', WB_BUNDLE: wb });
  htmlCache.set(file, html);
  return html;
}

/**
 * A self-contained document for hosts that do not render MCP Apps:
 * the tile's HTML with the kit inlined, no ext-apps client, and the tool result embedded. The frame's K.connect
 * sees `window.__STEMLEAF_STANDALONE` and renders from it instead of waiting for a host.
 * @param {string} file     ui/<tile>.html
 * @param {object} payload  { tool, title, arguments, result: { content, structuredContent }, served_at }
 */
const MAX_EMBED_BYTES = 3 * 1024 * 1024;
const TOOLS_DIR = join(here, '..', 'tools');
const toolSourceCache = new Map();
/**
 * The tile's tool module (tools/<name>.mjs) as a browser script that sets window.__STEMLEAF_TOOL, so a saved document
 * can rerun the tool itself with the JavaScript R layer (ui/kit-r.js). Modules that need Node (graph_builder reads
 * a file) are not embedded; those tiles filter in the frame and never call the server anyway.
 */
export function toolSource(name) {
  if (!DEV && toolSourceCache.has(name)) return toolSourceCache.get(name);
  const p = join(TOOLS_DIR, `${name}.mjs`);
  let out = null;
  if (existsSync(p)) {
    const src = readFileSync(p, 'utf8');
    if (!/^import .* from 'node:/m.test(src) && !src.includes('</script')) {
      const body = src
        .replace(/^import[^;]*;\s*$/gm, '')
        .replace(/^export default\s*\{/m, 'window.__STEMLEAF_TOOL = {')
        .replace(/^export default\s+([A-Za-z_$][\w$]*)\s*;?\s*$/m, 'window.__STEMLEAF_TOOL = $1;') // a module that declares const tile = {...} and exports it by name (graph_builder)
        .replace(/^export (async function|function|const|let)\b/gm, '$1');
      // zod is only used to declare schemas; any chain of calls on this stand-in returns itself.
      out = `(function () { const z = new Proxy(function () {}, { get: () => () => z, apply: () => z });\n${body}\n})();`;
    }
  }
  toolSourceCache.set(name, out);
  return out;
}

/** The JavaScript R layer: ui/kit-r.js plus every ui/kit-r-*.js (each registers more ops on StemleafR.ops). */
export function engineSource() {
  const extra = readdirSync(UI_DIR).filter((f) => /^kit-r-.*\.js$/.test(f)).sort();
  return [read('kit-r.js'), ...extra.map(read)].join('\n');
}

export function standaloneHtml(file, payload) {
  const p = join(UI_DIR, file);
  if (!existsSync(p)) throw new Error(`ui file missing: ${file}`);
  const raw = readFileSync(p, 'utf8');
  // The table travels with the document only when the tool can rerun in the frame and the table is not huge.
  const tool = payload.tool ? toolSource(payload.tool) : null;
  if (payload.data && (!tool || Buffer.byteLength(JSON.stringify(payload.data)) > MAX_EMBED_BYTES)) {
    payload = { ...payload, data: undefined, data_omitted: tool ? `table larger than ${MAX_EMBED_BYTES / 1024 / 1024} MB; options that need a recompute will ask Claude` : undefined };
  }
  // A template with an ENGINE_JS slot (the Workbench shell) holds the JavaScript R layer once, as its own script, and reads the
  // text back from that script for the frames it builds; the copy that travels in the result's bundle is dropped.
  const engineSlot = raw.includes('/*__ENGINE_JS__*/');
  const bundled = payload.result && payload.result.structuredContent && payload.result.structuredContent.bundle;
  if (engineSlot && bundled && typeof bundled.engine === 'string') payload = { ...payload, result: { ...payload.result, structuredContent: { ...payload.result.structuredContent, bundle: { ...bundled, engine: null, engine_in: 'wb-engine' } } } };
  // JSON inside a <script>: escape the characters that could end the script or break a JS string literal.
  const json = JSON.stringify(payload).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  const title = payload.title ? String(payload.title).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])) : null;
  const withEngine = !!(payload.data || (payload.engine && tool)); // payload.engine: a tile that needs no table
  const engine = withEngine ? engineSource() : '';
  if (!raw.includes('/*__KIT_JS__*/')) throw new Error(`${file} lacks the kit placeholder`);
  let html = fillPlaceholders(raw, {
    EXT_APPS_BUNDLE: `window.__STEMLEAF_STANDALONE = ${json};${withEngine ? `\n${engineSlot ? '' : engine}\n${tool}\n` : ''}`,
    KIT_CSS: read('kit.css'), KIT_JS: kitJs(), ENGINE_JS: engine, WB_BUNDLE: 'null', // a saved document keeps the bundle in its payload
  });
  // the template's own <title> comes first (the payload JSON escapes every '<'), so the first match is the right one
  if (title) html = html.replace(/<title>([^<]*)<\/title>/, (_m, t) => `<title>${title} · ${t}</title>`);
  return html;
}

/**
 * The pieces of a standalone document, unassembled, so one HTML file can hold several tiles and share the kit, the
 * style sheet and the engine (the journal). Returns the tile template with its three placeholders intact, the shared
 * texts, and the payload as standaloneHtml would embed it (the table is split out as `data`; null when it is too large
 * or the tool cannot rerun in a frame, with `data_omitted` saying why). Assembly is one pass over the template:
 *   KIT_CSS placeholder -> css, KIT_JS placeholder -> kit,
 *   EXT_APPS_BUNDLE placeholder -> 'window.__STEMLEAF_STANDALONE = <payload json>;' + engine + tool
 */
export function standaloneParts(file, payload) {
  const p = join(UI_DIR, file);
  if (!existsSync(p)) throw new Error(`ui file missing: ${file}`);
  const template = readFileSync(p, 'utf8');
  const tool = payload.tool ? toolSource(payload.tool) : null;
  let { data, ...rest } = payload;
  let omitted = null;
  if (data && (!tool || Buffer.byteLength(JSON.stringify(data)) > MAX_EMBED_BYTES)) {
    omitted = tool ? `table larger than ${MAX_EMBED_BYTES / 1024 / 1024} MB; options that need a recompute will ask Claude` : 'this tile cannot rerun inside a saved document';
    data = null;
  }
  return { template, css: read('kit.css'), kit: kitJs(), engine: data ? engineSource() : '', tool: data ? tool : null, payload: rest, data: data || null, data_omitted: omitted };
}

/**
 * The parts the Workbench (tools/workbench.mjs, ui/workbench.html) needs to assemble reports as frames in the page:
 * the JavaScript R layer, and for every tile whose tool module can run in a browser (toolSource is not null) its source
 * and its frame template (ui/<name>.html, placeholders intact). The shell fills each template in one pass with the shared
 * style sheet, the shared kit and a small script, exactly as the journal does. Cached; STEMLEAF_DEV=1 reads again.
 */
let workbenchCache = null;
export function workbenchBundle() {
  if (!DEV && workbenchCache) return workbenchCache;
  const tools = {}, templates = {};
  for (const f of readdirSync(TOOLS_DIR).filter((x) => x.endsWith('.mjs') && !x.startsWith('_')).sort()) {
    const name = f.slice(0, -4);
    if (name === 'workbench' || name === 'stemleaf') continue; // the window itself and the Home tile are not reports
    const src = toolSource(name); const ui = join(UI_DIR, `${name}.html`);
    if (!src || !existsSync(ui)) continue; // e.g. graph_builder needs Node and cannot run in a page
    tools[name] = src; templates[name] = readFileSync(ui, 'utf8'); // placeholders intact: standaloneHtml fills in one pass, so payload text is never rescanned
  }
  workbenchCache = { engine: engineSource(), tools, templates };
  return workbenchCache;
}
