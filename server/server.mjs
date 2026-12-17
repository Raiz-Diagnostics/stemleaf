// Stemleaf: interactive statistics tiles for Claude (tiles in Claude Desktop and claude.ai; html=true
// documents for hosts that do not render MCP Apps). MCP App server, streamable HTTP or stdio.
//
//   node server.mjs                 listens on http://127.0.0.1:3030/mcp
//   PORT=4000 HOST=0.0.0.0          bind elsewhere (Docker uses 0.0.0.0)
//   ALLOWED_HOSTS=stats.example.com comma-separated Host header allowlist (default: localhost names only)
//   RSCRIPT=/path/to/Rscript        R executable (default: PATH, or the Windows R 4.5 install)
//   STEMLEAF_DEV=1                      re-read ui/*.html on every request
//
// Tiles live in tools/<name>.mjs (see tools/README.md). Each becomes one app tool plus one ui:// resource.
import { readdirSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import express from 'express';
import { hostHeaderValidation, localhostHostValidation } from '@modelcontextprotocol/sdk/server/middleware/hostHeaderValidation.js';
import { Platforms } from './lib/platforms.mjs';
import { registerAppTool, registerAppResource, RESOURCE_MIME_TYPE } from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';
import { runR, rVersion } from './lib/r.mjs';
import { briefColumns, COLUMNS_LISTED, createDataset, createDerived, getDataset, listDatasets, datasetCount, columnsOf, summaryText, storeStatus, takeNotice, configureStore, allDatasets, LIMITS } from './lib/datasets.mjs';
import { readLocalTable, LOCAL_TYPES } from './lib/import.mjs';
import * as Autosave from './lib/autosave.mjs';
import * as Share from './lib/local-share.mjs';
import { StemleafR } from './lib/engine.mjs';
import { homedir } from 'node:os';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync, statSync } from 'node:fs';
import { authConfig, authMiddleware, protectedResourceMetadata, publicOrigin, ownerOf } from './lib/auth.mjs';
import { SERVER_NAME, appToolMeta, encodeSpec, decodeSpec } from './lib/viewer.mjs';
import { tileHtml, standaloneHtml, extAppsBundle } from './lib/ui.mjs';
import { build } from './lib/build.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const STDIO = process.argv.includes('--stdio'); // Claude Desktop launches the server this way; stdout is then the protocol channel
const PORT = Number(process.env.PORT ?? 3030);
const HOST = process.env.HOST ?? '127.0.0.1';
const ALLOWED_HOSTS = process.env.ALLOWED_HOSTS?.split(',').map((s) => s.trim()).filter(Boolean);
const log = (...a) => (STDIO ? console.error : console.log)(new Date().toISOString(), ...a);
let calls = 0;
// The version number lives in version.json (node bump.mjs raises it whenever the code changes); every tile shows it.
const BUILD = build(); // { version, id (fingerprint of the code), date, current, label }
const VERSION = BUILD.version;
let R_VERSION = null; rVersion().then((v) => { R_VERSION = v; }).catch(() => {});

// ---------------------------------------------------------------------------
// Tile modules.
// ---------------------------------------------------------------------------
const REQUIRED = ['name', 'title', 'description', 'ext', 'mime', 'ui', 'input', 'run'];
export async function loadTiles() {
  const dir = join(here, 'tools');
  const files = readdirSync(dir).filter((f) => f.endsWith('.mjs') && !f.startsWith('_')).sort();
  const tiles = [];
  for (const f of files) {
    // A broken tile must never take the server down: other tiles (and other sessions' servers) keep working.
    try {
      const mod = (await import(pathToFileURL(join(dir, f)).href)).default;
      const missing = REQUIRED.filter((k) => !(k in (mod ?? {})));
      if (missing.length) { log(`tile ${f} skipped: missing ${missing.join(', ')}`); continue; }
      if (!/^[a-z][a-z0-9_]{1,40}$/.test(mod.name)) { log(`tile ${f} skipped: bad name ${mod.name}`); continue; }
      if (tiles.some((t) => t.name === mod.name)) { log(`tile ${f} skipped: duplicate name ${mod.name}`); continue; }
      tileHtml(mod.ui); // throws if the HTML or its placeholders are missing
      appToolMeta(mod, `ui://${SERVER_NAME}/${mod.name}`); // throws if ext / context fields are invalid
      tiles.push(mod);
    } catch (e) {
      log(`tile ${f} skipped: ${e.message}`);
    }
  }
  return tiles;
}
const TILES = await loadTiles();
const uiUri = (t) => `ui://${SERVER_NAME}/${t.name}`;

// ---------------------------------------------------------------------------
// Data Filter: `filter` is an array of { column, in: [levels] } or { column, min, max }.
// Returns a derived dataset (same shape) holding only the rows that pass; the original is untouched.
// ---------------------------------------------------------------------------
const FILTER_SCHEMA = z.array(z.object({
  column: z.string().max(80).optional(),
  in: z.array(z.string().max(200)).max(1000).optional(),
  min: z.number().optional(),
  max: z.number().optional(),
  rows: z.array(z.number().int().min(0)).max(100000).optional(),
  exclude: z.boolean().optional(),
  subset: z.string().max(80).optional(),
})).max(20).optional().describe('Data Filter: rows must match every item; {column, in:[levels]} for nominal, {column, min, max} for continuous, ' +
  '{rows:[row numbers from 0], exclude?} to keep (or with exclude true, drop) a set of rows, {subset: name} for a subset saved with row_states. Excluded rows (row_states) are always left out.');

// The data helpers (filters, row states, the linked rows table, export and import) live in ui/kit-r.js so that saved
// documents, the harness and this server run one implementation; lib/engine.mjs loads them.
const { applyFilter, filterColumns, filterColumnsFor, tableOf, rowStatesOf, updateStates, exportCsv, exportWorkspace, MARKERS, THEMES } = StemleafR.data;
export { applyFilter, filterColumns, tableOf };
const ROWS = z.array(z.number().int().min(0)).max(100000).describe('Row numbers, counting from 0 in the unfiltered table');
const ROWS_ON = z.object({ rows: ROWS, on: z.boolean().optional().describe('true (default) sets the state, false clears it') });
const EXPORT_DIR = join(homedir(), 'Documents', 'stemleaf');
const LOCAL_MAX_BYTES = 200 * 1024 * 1024; // load_table path, local mode only

// ---------------------------------------------------------------------------
// One tile call: merge the saved spec, filter, run, decorate. Used by the MCP handler and by plain tools (plain/*.mjs)
// that compose tiles, such as the journal. opts.quiet leaves the table's analysis history alone.
// ---------------------------------------------------------------------------
/** SHA-256 of a table's column names and values (cached; api.touch(ds) drops the cache after an in-place edit). */
export function digestOf(full) {
  if (!full._digest) Object.defineProperty(full, '_digest', { value: createHash('sha256').update(JSON.stringify([full.names, full.names.map((n) => full.columns[n])])).digest('hex'), enumerable: false, writable: true, configurable: true });
  return full._digest;
}
export function touch(full) { if (full) full._digest = null; return full; }

const SPEC_SCHEMAS = new WeakMap();
/** Values a saved spec supplies for a tile's declared inputs must satisfy the tile's schema, as explicit arguments do. */
function checkSavedSpec(t, saved) {
  if (!saved || !Object.keys(saved).length) return;
  let schema = SPEC_SCHEMAS.get(t); if (!schema) { schema = z.object({ filter: FILTER_SCHEMA, ...t.input }).partial(); SPEC_SCHEMAS.set(t, schema); }
  const declared = Object.fromEntries(Object.entries(saved).filter(([k, v]) => v != null && (k === 'filter' || k in t.input)));
  const r = schema.safeParse(declared);
  if (!r.success) { const i = r.error.issues[0]; throw new Error(`the saved view has an invalid value for ${i.path.join('.') || 'an argument'}: ${i.message}`); }
}

export async function runTile(t, args, owner = 'local', opts = null) {
      calls += 1; const started = Date.now();
      const { content, filename, html, ...explicit } = args ?? {};
      const saved = decodeSpec(content) ?? {};
      const spec = { ...saved, ...Object.fromEntries(Object.entries(explicit).filter(([, v]) => v !== undefined)) };
      try {
        checkSavedSpec(t, saved);
        if (!spec.dataset && !t.noDataset) throw new Error('dataset is required (call load_table first and pass its ds_N id)');
        // A tile with noDataset (the Home tile, DOE design mode) runs without a table; ds is null then.
        const full = spec.dataset ? getDataset(spec.dataset, owner) : null;
        const ds = full ? applyFilter(full, spec.filter) : null;
        const res = await t.run(spec, { ds, runR, columnsOf, log, owner, datasets: () => listDatasets(owner), platforms: Platforms });
        const specOut = res.spec ?? spec;
        // A table of more than 200 columns does not ship a 5,000-entry filter list: only the columns the tile names in res.filter_columns
        // (or the nominal columns and the first 50 continuous ones), with the number left out in _filter_columns_truncated.
        const fcols = full ? filterColumnsFor(full, res.filter_columns) : null;
        const sc = { ...(res.structuredContent ?? {}), _tile: t.name, _spec: specOut, _spec_hex: encodeSpec(specOut), _filename: filename ?? null, _call: calls, _served_at: new Date().toISOString(),
          ...(full ? { _filter_columns: fcols.columns, ...(fcols.truncated ? { _filter_columns_truncated: fcols.truncated } : {}), _nrow_total: ds.nrow_total ?? ds.nrow, _nrow: ds.nrow,
            _row_ids: ds.rows ?? null, _table: tableOf(ds), _row_states: rowStatesOf(full, ds.rows ?? null) } : {}) }; // row numbers of the kept rows (null = all) and the rows themselves for the linked table
        sc._provenance = { tool: t.name, server: VERSION, build: { id: BUILD.id, version: BUILD.version, date: BUILD.date }, r: R_VERSION, at: sc._served_at, table: full ? { id: full.id, name: full.name, nrow: full.nrow, ncol: full.names.length, rows_used: ds.nrow, sha256: digestOf(full) } : null };
        if (full && !(opts && opts.quiet)) { (full.history ||= []).push({ tool: t.name, spec: specOut, at: sc._served_at }); if (full.history.length > 100) full.history.shift(); }
        log(`${t.name} #${calls} ds=${spec.dataset} ${Date.now() - started}ms${html ? ' html' : ''}`);
        if (html) {
          // Standalone document: the whole text result is the HTML, so a host can write it to a file as is.
          const doc = standaloneHtml(t.ui, { tool: t.name, title: filename ?? t.title, arguments: specOut, served_at: sc._served_at, ...(opts && opts.printAtOpen ? { print_at_open: true } : {}),
            result: { content: [{ type: 'text', text: res.text }], structuredContent: sc },
            // The unfiltered table, so the saved document can rerun the tool itself (Data Filter, options) with ui/kit-r.js.
            engine: !!t.noDataset && !full,
            data: full ? { id: full.id, name: full.name, names: full.names, columns: full.columns, meta: full.meta, nrow: full.nrow, states: full.states, subsets: full.subsets } : null });
          return { content: [{ type: 'text', text: doc }], structuredContent: { _tile: t.name, _spec: specOut, _spec_hex: sc._spec_hex, _filename: filename ?? null, _html: true, bytes: Buffer.byteLength(doc), summary: res.text } };
        }
        if (t.bundleInFrame && sc.bundle) { delete sc.bundle; sc.bundle_in = 'frame'; } // the tile's own document holds it (lib/ui.mjs)
        const tileNote = filename ? ` [Interactive tile "${filename}" is attached for hosts that render MCP Apps (Claude Desktop, claude.ai). Where no tile appears, the numbers above are the complete result; call again with html=true and save the returned document as <filename>.html for the interactive view.]` : '';
        // The model gets this text, never the drawing. Say so, so it does not describe a plot it has not seen.
        const seenNote = ' [You have not seen the plot or the tile: this text is all you know of the result. Report only what the numbers above state. Do not describe how the plot looks (shape, spread, fanning, clusters, outliers, which points sit where) and do not guess what a node of the report shows unless it is stated above. If the user wants your reading of the plot itself, ask them to click "Ask Claude about this view" on the tile, which sends you the current view with a picture of the plot where the host allows it.]';
        return { content: [{ type: 'text', text: `${res.text}${tileNote}${seenNote}` }], structuredContent: sc };
      } catch (e) {
        log(`${t.name} #${calls} error: ${e.message}`);
        return { isError: true, content: [{ type: 'text', text: `${t.name} failed: ${e.message}` }], structuredContent: { _tile: t.name, _spec: spec, error: e.message } };
      }
}

// ---------------------------------------------------------------------------
// Plain tools: plain/<name>.mjs, default export { name, register(server, api), checks?(call, ctx) }. Tools with no tile
// of their own (table operations, the journal) live there so server.mjs stays small.
// ---------------------------------------------------------------------------
export async function loadPlain() {
  const dir = join(here, 'plain'); const out = [];
  if (!existsSync(dir)) return out;
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.mjs') && !x.startsWith('_')).sort()) {
    try {
      const mod = (await import(pathToFileURL(join(dir, f)).href)).default;
      if (!mod || typeof mod.register !== 'function' || !mod.name) { log(`plain ${f} skipped: needs { name, register }`); continue; }
      out.push(mod);
    } catch (e) { log(`plain ${f} skipped: ${e.message}`); }
  }
  return out;
}
const PLAIN = await loadPlain();
const API = {
  z, log, ownerOf, version: VERSION, getDataset, createDataset, createDerived, listDatasets, columnsOf, summaryText, applyFilter, filterColumns, tableOf,
  rowStatesOf, StemleafR, Platforms, FILTER_SCHEMA, autosave: Autosave, tiles: () => TILES, runTile, standaloneHtml, digestOf, touch, encodeSpec, decodeSpec, rVersion: () => R_VERSION,
};

// ---------------------------------------------------------------------------
// Server factory: one McpServer per request (stateless HTTP).
// ---------------------------------------------------------------------------
// What a host tells the model about this server before any tool is called. Without it "open Stemleaf" sends the model to a web
// search or to list_datasets first, which costs the user a minute or two.
const INSTRUCTIONS = 'Stemleaf is this connector: statistics tools that draw interactive tiles. Nothing about it needs a web search. ' +
  'When the user says "open Stemleaf", "start Stemleaf" or "Stemleaf" with no other request, call the tool named stemleaf (the Home tile) at once, with no arguments, ' +
  'before any other tool: it shows the loaded tables, lets the user load a table and suggests analyses. list_datasets is only for checking table ids. ' +
  'A message that begins "Stemleaf:" comes from a tile the user clicked: call the tool it names with the arguments it gives.';
let saidAutosave = false; // the note about tables from an earlier session is given once
// Tool annotations (MCP): what a host may use to decide how often it asks the user before a call. Nothing here reaches outside the
// server (openWorldHint false). An analysis reads a table and returns a result; the tools below it change or create tables or write files.
const READ_ONLY_PLAIN = new Set(['fetch_result', 'view_picture', 'list_datasets', 'platforms', 'history', 'list_gene_sets', 'matrix_profile']);
const WRITING_TILES = new Set(['differential_expression', 'doe', 'response_screening']); // may add a table or columns
function annotationsFor(name) {
  const tile = TILES.some((t) => t.name === name);
  const readOnly = tile ? !WRITING_TILES.has(name) : READ_ONLY_PLAIN.has(name);
  return { readOnlyHint: readOnly, destructiveHint: name === 'discard_autosave', idempotentHint: readOnly, openWorldHint: false };
}
// Large results, kept so a tile can read its own result in parts when the host passed it on without the structured part
// (fetch_result below). In memory only, per owner, the last few; a result is the analysis output, the same thing the call returned.
const RESULT_PART = 300_000, RESULT_KEEP_OVER = 200_000, RESULT_KEEP = 6;
const pictures = []; let pictureSeq = 0; // plot pictures handed over by tiles (keep_picture below), newest last: { id, owner, at, images: [base64 PNG] }
const resultCache = []; // newest last: { owner, tool, args (as the tool received them, defaults filled in), text }
const stable = (v) => (v && typeof v === 'object' ? (Array.isArray(v) ? `[${v.map(stable).join(',')}]` : `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stable(v[k])}`).join(',')}}`) : JSON.stringify(v ?? null));
function keepResult(owner, tool, args, text) { resultCache.push({ owner, tool, args: args ?? {}, text }); while (resultCache.length > RESULT_KEEP) resultCache.shift(); }
// The newest held result of this tool whose arguments include the ones asked for (a tile knows the arguments it was opened with, not the defaults the tool added).
function heldResult(owner, tool, args) { const t = TILES.find((x) => x.name === tool); const known = new Set(['dataset', 'filename', 'content', 'filter', 'html', ...Object.keys((t && t.input) || {})]); const want = Object.entries(args ?? {}).filter(([k]) => known.has(k)); for (let i = resultCache.length - 1; i >= 0; i--) { const e = resultCache[i]; if (e.owner === owner && e.tool === tool && want.every(([k, v]) => stable(e.args[k]) === stable(v))) return e.text; } return null; }
const LOCAL_HANDLERS = new Map(); // tool name -> handler, for calls another local copy forwards here (lib/local-share.mjs)
export function buildServer() {
  const server = new McpServer({ name: SERVER_NAME, version: VERSION }, { instructions: INSTRUCTIONS });
  // Every tool result that made a table carries one note when older tables were dropped for it or the user's share is nearly full
  // (lib/datasets.mjs takeNotice), so Claude can tell the user before an earlier view stops recomputing.
  const register = server.registerTool.bind(server);
  server.registerTool = (name, config, handler) => { const wrapped = async (...a) => {
    // Local mode with more than one copy running: the copy that holds the tables runs every tool, so a table loaded from a tile
    // and the model's own calls meet in one store.
    if (Share.isSecondary()) {
      const fr = await Share.forward(name, a.length > 1 ? a[0] : {});
      // The copy that holds the tables is a different build (an old one left running): say so until the user restarts the app.
      const other = Share.primaryBuild();
      if (other !== BUILD.id && fr && Array.isArray(fr.content)) fr.content.push({ type: 'text', text: `Note: two versions of Stemleaf are running on this machine (this one is ${BUILD.label}; the one holding the tables is ${other ? 'a different one' : 'an older one'}).`.replace(/\.$/, '') + `. Tell the user to quit the app completely (File, then Exit) and open it again so that only the current version runs.` });
      return fr;
    }
    const r = await handler(...a);
    // A wide table: a result's column list holds the nominal columns and the first continuous ones, with the count of the rest.
    try { const c = r && r.structuredContent; if (c && Array.isArray(c.columns) && c.columns.length > COLUMNS_LISTED && c.columns[0] && typeof c.columns[0] === 'object' && 'name' in c.columns[0]) { c.columns_total = c.columns.length; c.columns_truncated = c.columns.length - COLUMNS_LISTED; c.columns = briefColumns(c.columns); } } catch { /* the list stays as it was */ }
    try { if (name !== 'fetch_result' && a.length > 1 && r && !r.isError && r.structuredContent) { const text = JSON.stringify(r.structuredContent); if (text.length > RESULT_KEEP_OVER) keepResult(ownerOf(a[a.length - 1]), name, a[0], text); } } catch (e) { log('result cache: ' + e.message); }
    try { const note = takeNotice(ownerOf(a[a.length - 1])); if (note && r && Array.isArray(r.content)) r.content.push({ type: 'text', text: note }); } catch { /* the note is optional */ }
    // Local mode: write changed tables a few seconds from now, and say once that tables from an earlier session are waiting.
    try {
      if (Autosave.enabled()) {
        Autosave.schedule();
        if (!saidAutosave && name !== 'restore_session') {
          saidAutosave = true; const old = Autosave.list().filter((x) => !x.this_session);
          if (old.length && r && Array.isArray(r.content)) r.content.push({ type: 'text', text: `Note: ${old.length} autosaved table(s) from an earlier session are on this machine (newest: "${old[0].name}"). If the user wants to continue earlier work, call restore_session to list and reload them; tell the user they are there.` });
        }
      }
    } catch { /* autosave never fails a tool call */ }
    return r;
  };
    LOCAL_HANDLERS.set(name, { handler: wrapped, hasInput: !!(config && config.inputSchema) });
    return register(name, { ...config, annotations: { ...annotationsFor(name), ...((config && config.annotations) || {}) } }, wrapped); };

  server.registerTool('load_table', {
    title: 'Load table',
    description: 'Load a dataset into Stemleaf from CSV/TSV text (header row required) or a JSON array of objects. ' +
      'Returns a dataset id (ds_N) and the column list with modeling types (continuous or nominal). Datasets live in ' +
      'server memory only. The result lists three to five suggested analyses for the columns (ready tool calls): show them to the user. ' +
      'Every analysis tool takes the dataset id; the platforms tool lists them with when to use each.',
    inputSchema: {
      content: z.string().min(1).max(5 * 1024 * 1024).optional().describe('CSV/TSV text with a header row, or a JSON array of objects'),
      path: z.string().max(1000).optional().describe(`Local mode only (Claude Desktop with the server on the user's own machine): the full path of a file to load instead of content, for tables too large to paste or in a format that is not text. Reads ${LOCAL_TYPES}. Up to 200 MB, 200,000 rows, ${LIMITS.MAX_COLUMNS.toLocaleString('en-US')} columns, 10 million cells. Not read: .jmp, .xls, .rds, .parquet. An HTTP server refuses path.`),
      sheet: z.string().max(120).optional().describe('With path to an Excel workbook: the sheet to read, by name or by number counting from 1 (default: the first sheet that has cells)'),
      name: z.string().max(80).optional().describe('A short name for the dataset'),
    },
  }, async ({ content, path, name, sheet }, extra) => {
    calls += 1;
    try {
      let big = null, importNotes = [];
      if (path) {
        if (!STDIO) throw new Error('path works only when Stemleaf runs on your own machine (Claude Desktop local mode); here, pass the table as content');
        if (content) throw new Error('pass either content or path, not both');
        const file = await readLocalTable(path, { sheet, maxBytes: LOCAL_MAX_BYTES, maxRows: LIMITS.MAX_ROWS, maxColumns: LIMITS.MAX_COLUMNS });
        content = file.content; importNotes = file.notes; big = { maxBytes: LOCAL_MAX_BYTES };
        if (!name) name = file.name;
      }
      if (sheet && !path) throw new Error('sheet applies to path (an Excel workbook on your own machine)');
      if (!content) throw new Error('content is required (or path in local mode)');
      const ds = createDataset(content, name, ownerOf(extra), big);
      if (path) Autosave.pristine(ds); // the file is the copy until the table changes
      const how = importNotes.length ? ` File: ${importNotes.join('; ')}.` : '';
      const big5 = Autosave.tooLarge(ds) ? ` This table is larger than ${Autosave.LIMITS.MAX_CELLS.toLocaleString('en-US')} cells, so it is not autosaved: use export_table to keep row states and computed columns.` : '';
      log(`load_table #${calls} -> ${ds.id} rows=${ds.nrow} cols=${ds.names.length} bytes=${Buffer.byteLength(content)}`);
      const rs = rowStatesOf(ds, null).counts; const views = (ds.views || []).map((v) => ({ tool: v.tool, spec_hex: encodeSpec(v.spec || {}) }));
      const restored = ds.imported === 'workspace' ? ` Workspace file: ${rs.excluded} excluded, ${rs.hidden} hidden, ${rs.colored} colored, ${rs.labeled} labeled, ${Object.keys(ds.subsets).length} subset(s)${views.length ? `, ${views.length} saved view(s): ${views.map((v) => v.tool).join(', ')} (reopen one by calling that tool with content=<its spec_hex>)` : ''}.`
        : ds.imported === 'csv-states' ? ` Row states restored from the CSV state columns: ${rs.excluded} excluded, ${rs.hidden} hidden, ${Object.keys(ds.subsets).length} subset(s).` : '';
      // Suggested next analyses from the column types and names (the platform catalogue, ui/kit-platforms.js).
      const suggestions = Platforms.suggest(filterColumns(ds), { max: 5, nrow: ds.nrow });
      const sugText = suggestions.length ? `\nSuggested next (show these to the user as choices; each is a tool call on ${ds.id}):\n` + suggestions.map((s, i) => `  ${i + 1}. ${s.say}: ${s.tool} ${JSON.stringify(s.args)}`).join('\n') + '\nThe Analyze menu in every tile and the platforms tool list all platforms.' : '';
      return { content: [{ type: 'text', text: `Loaded ${summaryText(ds)}${how}${restored}${big5}${sugText}` }], structuredContent: { id: ds.id, name: ds.name, nrow: ds.nrow, columns: ds.meta, states: rs, subsets: Object.fromEntries(Object.entries(ds.subsets).map(([k, v]) => [k, v.length])), views, suggestions: suggestions.map((s) => ({ tool: s.tool, label: s.label, args: s.args, why: s.why })) } };
    } catch (e) {
      return { isError: true, content: [{ type: 'text', text: `load_table failed: ${e.message}` }] };
    }
  });

  server.registerTool('platforms', {
    title: 'Analyses (what Stemleaf can do)',
    description: 'The catalogue of Stemleaf analyses (tiles) with when to use each and the roles it takes; with a dataset id, also ' +
      'the suggested analyses for that table. Call it when the user asks what Stemleaf can do, which analysis fits their data, or to open Stemleaf ' +
      'without a specific analysis in mind (then also call stemleaf for the Home tile).',
    inputSchema: { dataset: z.string().max(40).optional().describe('Dataset id (ds_N) to get suggestions for') },
  }, async ({ dataset }, extra) => {
    let cols = null, nrow = 0;
    if (dataset) { try { const ds = getDataset(dataset, ownerOf(extra)); cols = filterColumns(ds); nrow = ds.nrow; } catch (e) { return { isError: true, content: [{ type: 'text', text: `platforms: ${e.message}` }] }; } }
    const suggestions = cols ? Platforms.suggest(cols, { max: 5, nrow }) : [];
    return { content: [{ type: 'text', text: Platforms.catalogueText(cols, nrow) }], structuredContent: { platforms: Platforms.PLATFORMS.map((p) => ({ tool: p.tool, label: p.label, group: p.group, when: p.when, roles: p.roles })), suggestions } };
  });

  server.registerTool('list_datasets', {
    title: 'List datasets',
    description: 'List the datasets currently loaded in Stemleaf (ids, names, row counts, columns). To open Stemleaf for the user, call the stemleaf tool (the Home tile) instead: it shows the same tables with their columns and what to do next.',
    inputSchema: {},
  }, async (_args, extra) => {
    const list = listDatasets(ownerOf(extra));
    const st = storeStatus(ownerOf(extra));
    const room = `\n${st.tables} of ${st.max_tables} tables, about ${st.memory_mb} MB of the ${st.max_memory_mb} MB this server keeps for one user's tables (set from the memory available). When full, a new table drops the one unused the longest${st.next_to_drop ? ` (now ${st.next_to_drop.id} "${st.next_to_drop.name}")` : ''}.`;
    const text = list.length ? list.map((d) => `${d.id}: "${d.name}" ${d.nrow} rows, ${d.ncol ?? d.columns.length} columns (${d.columns.slice(0, 60).map((c) => c.name).join(', ')}${(d.ncol ?? d.columns.length) > 60 ? `, and ${(d.ncol ?? d.columns.length) - 60} more` : ''})`).join('\n') + room : 'No datasets loaded. Call load_table first.';
    return { content: [{ type: 'text', text }], structuredContent: { datasets: list, capacity: st } };
  });

  server.registerTool('row_states', {
    title: 'Row states',
    description: 'Row states on a loaded table: exclude rows from every analysis, hide rows from point plots, color, mark and label points, ' +
      'set the plot color theme of the table (default, classic, grayscale, pastel or bold; every tile on the table follows it), clear states, and keep named subsets (saved row selections) that filters and subset_table can use. Row numbers count from 0 in the ' +
      'unfiltered table. Pass only what changes; the result reports the counts and the subsets. The tiles call this themselves from their rows table.',
    inputSchema: {
      dataset: z.string().max(40).describe('Dataset id (ds_N)'),
      excluded: ROWS_ON.optional().describe('Exclude rows from every analysis (on false includes them again)'),
      hidden: ROWS_ON.optional().describe('Hide rows in point plots; they stay in the statistics'),
      labeled: ROWS_ON.optional().describe('Show a label next to these points'),
      color: z.object({ rows: ROWS, value: z.string().regex(/^#[0-9a-fA-F]{6}$/).nullable() }).optional().describe('Color these points (#rrggbb) or null to clear'),
      marker: z.object({ rows: ROWS, value: z.enum(MARKERS).nullable() }).optional().describe('Marker shape for these points or null to clear'),
      clear: z.array(z.enum(['excluded', 'hidden', 'labeled', 'colors', 'markers', 'all'])).optional().describe('States to clear for every row'),
      subset: z.union([z.object({ name: z.string().max(80), rows: ROWS }), z.object({ remove: z.string().max(80) }), z.object({ rename: z.string().max(80), to: z.string().max(80) })]).optional()
        .describe('Save a named subset of rows, remove one, or rename one'),
      theme: z.enum(THEMES).optional().describe('Plot color theme for this table: the colors of points, fit lines, confidence bands and groups in every tile'),
    },
  }, async (args, extra) => {
    calls += 1;
    try {
      const ds = getDataset(args.dataset, ownerOf(extra));
      const r = updateStates(ds, args); const c = r.counts;
      const subsets = Object.entries(r.subsets).map(([k, v]) => `${k} (${v.length})`).join(', ');
      log(`row_states #${calls} ds=${ds.id} excluded=${c.excluded} hidden=${c.hidden} subsets=${Object.keys(r.subsets).length}`);
      return { content: [{ type: 'text', text: `${ds.id}: ${c.excluded} of ${c.total} rows excluded, ${c.hidden} hidden, ${c.colored} colored, ${c.marked} marked, ${c.labeled} labeled${subsets ? '; subsets: ' + subsets : ''}${r.states.theme !== 'default' ? '; plot theme: ' + r.states.theme : ''}.` }], structuredContent: { id: ds.id, ...r } };
    } catch (e) {
      return { isError: true, content: [{ type: 'text', text: `row_states failed: ${e.message}` }], structuredContent: { error: e.message } };
    }
  });

  server.registerTool('subset_table', {
    title: 'Subset table',
    description: 'A new table from the rows of a loaded table: name a subset saved with row_states, or give a filter ' +
      '(column items, {rows}, {subset}); excluded rows are left out. Returns the new dataset id for every other tool. Hidden, color, marker and label states travel with the kept rows.',
    inputSchema: {
      dataset: z.string().max(40).describe('Source dataset id (ds_N)'),
      subset: z.string().max(80).optional().describe('A subset name saved with row_states'),
      filter: FILTER_SCHEMA,
      name: z.string().max(80).optional().describe('Name for the new table'),
    },
  }, async (args, extra) => {
    calls += 1;
    try {
      const owner = ownerOf(extra); const src = getDataset(args.dataset, owner);
      const items = [...(args.filter || [])]; if (args.subset) items.push({ subset: args.subset });
      const f = applyFilter(src, items); const keep = f.rows ?? Array.from({ length: src.nrow }, (_, i) => i);
      if (!keep.length) throw new Error('no rows match; nothing to subset');
      const ds = createDerived(src, keep, args.name ?? `${src.name} (${args.subset ?? 'subset'})`, owner);
      log(`subset_table #${calls} ${src.id} -> ${ds.id} rows=${ds.nrow}`);
      return { content: [{ type: 'text', text: `Created ${summaryText(ds)} From ${src.id} (${keep.length} of ${src.nrow} rows).` }], structuredContent: { id: ds.id, name: ds.name, nrow: ds.nrow, columns: ds.meta, from: src.id } };
    } catch (e) {
      return { isError: true, content: [{ type: 'text', text: `subset_table failed: ${e.message}` }], structuredContent: { error: e.message } };
    }
  });

  server.registerTool('fetch_result', {
    title: 'Fetch result (for tiles)',
    description: 'Used by a Stemleaf tile, not by the model: returns the structured result of one tile call in parts of text, for a host that showed the tile without it. ' +
      'Give the tool name and the same arguments; the analysis is run again if its result is no longer held. Do not call this yourself: call the analysis tool.',
    inputSchema: {
      tool: z.string().max(60).describe('The tile tool whose result is wanted'),
      args: z.record(z.any()).optional().describe('The arguments of that call'),
      part: z.number().int().min(0).max(200).optional().describe('Which part (default 0)'),
    },
    _meta: { ui: { visibility: ['app'] } },
  }, async ({ tool, args, part }, extra) => {
    try {
      if (tool === 'fetch_result' || !TILES.some((t) => t.name === tool)) throw new Error(`'${tool}' is not a tile`);
      const owner = ownerOf(extra); let text = heldResult(owner, tool, args);
      if (text == null) {
        const h = LOCAL_HANDLERS.get(tool); const r = await h.handler(args ?? {}, extra);
        if (r && r.isError) return r;
        if (!r || !r.structuredContent) throw new Error('the call gave no structured result');
        text = heldResult(owner, tool, args); if (text == null) { text = JSON.stringify(r.structuredContent); keepResult(owner, tool, args, text); }
      }
      const parts = Math.max(1, Math.ceil(text.length / RESULT_PART)); const i = part ?? 0;
      if (i >= parts) throw new Error(`part ${i} of ${parts}`);
      return { content: [{ type: 'text', text: `Part ${i + 1} of ${parts} of the ${tool} result, for the tile.` }], structuredContent: { tool, part: i, parts, chars: text.length, data: text.slice(i * RESULT_PART, (i + 1) * RESULT_PART) } };
    } catch (e) { return { isError: true, content: [{ type: 'text', text: `fetch_result failed: ${e.message}` }] }; }
  });

  // Pictures of a tile's plots, for a host that passes on a tile's message as text only. The tile hands the picture over (keep_picture,
  // tiles only), its message names the id, and the model reads it with view_picture. In memory only, per owner, a few, for a short time.
  const PICTURE_KEEP = 8, PICTURE_MINUTES = 20, PICTURE_CHARS = 700_000, PICTURES_EACH = 2;
  const livePictures = () => { const cut = Date.now() - PICTURE_MINUTES * 60000; for (let i = pictures.length - 1; i >= 0; i--) if (pictures[i].at < cut) pictures.splice(i, 1); return pictures; };
  server.registerTool('keep_picture', {
    title: 'Keep picture (for tiles)',
    description: 'Used by a Stemleaf tile, not by the model: holds a PNG of the plot the user is looking at for a few minutes, so that view_picture can show it. Do not call this yourself.',
    inputSchema: {
      image: z.string().min(100).max(PICTURE_CHARS).describe('The PNG as base64'),
      id: z.string().max(20).optional().describe('Add to this picture set instead of starting one'),
    },
    _meta: { ui: { visibility: ['app'] } },
  }, async ({ image, id }, extra) => {
    try {
      if (!image.startsWith('iVBORw0KGgo') || !/^[A-Za-z0-9+/]+=*$/.test(image)) throw new Error('not a PNG in base64');
      const owner = ownerOf(extra); let p = id ? livePictures().find((x) => x.id === id && x.owner === owner) : null;
      if (id && !p) throw new Error(`no picture '${id}'`);
      if (!p) { p = { id: 'p' + (++pictureSeq), owner, at: Date.now(), images: [] }; pictures.push(p); while (pictures.length > PICTURE_KEEP) pictures.shift(); }
      if (p.images.length >= PICTURES_EACH) throw new Error(`a picture set holds ${PICTURES_EACH} at most`);
      p.images.push(image);
      return { content: [{ type: 'text', text: `Held as ${p.id} for ${PICTURE_MINUTES} minutes.` }], structuredContent: { id: p.id, images: p.images.length, minutes: PICTURE_MINUTES } };
    } catch (e) { return { isError: true, content: [{ type: 'text', text: `keep_picture failed: ${e.message}` }] }; }
  });
  // Print from a live tile. A host shows a tile in a sandboxed frame that cannot open the print dialog, so the tile asks for a
  // printable copy instead: the saved HTML view of the same call, written to the export folder and opened in the default browser,
  // where it opens the print dialog itself. Local mode only: an HTTP server neither writes files nor has the user's screen.
  server.registerTool('print_view', {
    title: 'Print view (for tiles)',
    description: 'Used by a Stemleaf tile, not by the model: writes the saved HTML view of one tile call to ~/Documents/stemleaf/ and opens it in the default browser for printing. Local mode only. Do not call this yourself: call the analysis tool with html=true.',
    inputSchema: {
      tool: z.string().max(60).describe('The tile tool whose view is printed'),
      args: z.record(z.any()).optional().describe('The arguments of that call'),
    },
    _meta: { ui: { visibility: ['app'] } },
  }, async ({ tool, args }, extra) => {
    try {
      if (!STDIO) throw new Error('printing through the server works only when Stemleaf runs on your own machine');
      const t = TILES.find((x) => x.name === tool); if (!t) throw new Error(`'${tool}' is not a tile`);
      const r = await runTile(t, { ...(args ?? {}), html: true }, ownerOf(extra), { quiet: true, printAtOpen: true });
      if (r && r.isError) return r;
      const doc = r && r.content && r.content[0] && r.content[0].text; if (!doc || !/^<!doctype html/i.test(doc)) throw new Error('the call gave no document');
      const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, '').replace('T', '-');
      const stem = String((args && args.filename) || t.name).replace(/[^\w.-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60) || t.name;
      mkdirSync(EXPORT_DIR, { recursive: true }); const path = join(EXPORT_DIR, `${stem}-print-${stamp}.html`); writeFileSync(path, doc);
      let opened = false;
      if (process.env.STEMLEAF_NO_OPEN !== '1') {
        try {
          const [cmd, argv] = process.platform === 'win32' ? ['explorer.exe', [path]] : process.platform === 'darwin' ? ['open', [path]] : ['xdg-open', [path]];
          const child = spawn(cmd, argv, { detached: true, stdio: 'ignore' }); child.on('error', () => {}); child.unref(); opened = true;
        } catch (_) { /* the path is reported either way */ }
      }
      log(`print_view ${tool} -> ${path}`);
      return { content: [{ type: 'text', text: `Printable copy written to ${path}${opened ? ' and opened in the browser' : ''}.` }], structuredContent: { path, opened, bytes: Buffer.byteLength(doc) } };
    } catch (e) { return { isError: true, content: [{ type: 'text', text: `print_view failed: ${e.message}` }] }; }
  });
  server.registerTool('view_picture', {
    title: 'View picture of a tile',
    description: 'Shows the plot a Stemleaf tile had on screen when the user clicked "Ask Claude about this view", as an image (zoom, selection and colors as drawn). ' +
      'Call it when a message from a tile says to, with the id it gives. A picture is held for 20 minutes and is gone when the server restarts; ' +
      'if it is gone, answer from the numbers in the message and say the picture could not be read.',
    inputSchema: { id: z.string().max(20).describe('The id from the message of the tile, for example p3') },
  }, async ({ id }, extra) => {
    const p = livePictures().find((x) => x.id === id && x.owner === ownerOf(extra));
    if (!p) return { isError: true, content: [{ type: 'text', text: `view_picture: no picture '${String(id).slice(0, 20)}' is held (pictures are kept for ${PICTURE_MINUTES} minutes). Ask the user to click "Ask Claude about this view" again.` }] };
    return { content: [{ type: 'text', text: `${p.images.length} picture(s) of the plot as the user saw it.` }, ...p.images.map((data) => ({ type: 'image', data, mimeType: 'image/png' }))], structuredContent: { id: p.id, images: p.images.length } };
  });

  server.registerTool('export_table', {
    title: 'Export table',
    description: 'Export a loaded table with its row states and subsets as files the user keeps (no server storage): a CSV with reserved state ' +
      'columns (_excluded, _hidden, _color, _marker, _label, _subset:<name>) that opens in Excel, R and Python, and a Stemleaf workspace JSON ' +
      '(table, states, subsets, saved views). In Claude Desktop local mode the files are written to ~/Documents/stemleaf/; on an HTTP server the ' +
      'file contents come back in the result for you to save. load_table reads both formats back, states included.',
    inputSchema: {
      dataset: z.string().max(40).describe('Dataset id (ds_N)'),
      format: z.enum(['csv', 'json', 'both']).optional().describe('Which files (default both)'),
      filename: z.string().max(80).optional().describe('File name stem (default: the table name)'),
      views: z.array(z.object({ tool: z.string().max(40), spec: z.record(z.string(), z.any()) })).max(50).optional().describe('Tile specs to keep in the workspace file; the tiles pass their own'),
      save: z.boolean().optional().describe('Write to ~/Documents/stemleaf/ (default: yes in local Claude Desktop mode, no on an HTTP server)'),
      rows: z.object({ start: z.number().int().min(0), count: z.number().int().min(1).max(100000) }).optional().describe('For tiles: return only these rows of the workspace as data (no files), so a large table can be read in parts'),
    },
  }, async (args, extra) => {
    calls += 1;
    try {
      const ds = getDataset(args.dataset, ownerOf(extra));
      if (args.rows) {
        // One part of the table for a tile (the Workbench): hosts cap a tool result (Claude: 1 MB), so a large table is read in parts.
        const start = Math.min(args.rows.start, ds.nrow), end = Math.min(ds.nrow, start + args.rows.count);
        const rows = []; for (let i = start; i < end; i++) rows.push(ds.names.map((n) => ds.columns[n][i]));
        const head = start === 0 ? (() => { const w = exportWorkspace({ ...ds, nrow: 0 }, []); return { name: w.name, columns: w.columns, states: w.states, subsets: w.subsets }; })() : {};
        log(`export_table #${calls} ds=${ds.id} rows ${start}-${end} of ${ds.nrow}`);
        return { content: [{ type: 'text', text: `Rows ${start + 1} to ${end} of ${ds.nrow} of ${ds.id} for a tile.` }], structuredContent: { id: ds.id, part: { start, count: end - start, nrow: ds.nrow }, ...head, rows } };
      }
      const fmt = args.format ?? 'both'; const stem = String(args.filename ?? ds.name).replace(/[^\w.-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60) || ds.id;
      if (Array.isArray(args.views) && args.views.length) ds.views = [...(ds.views || []).filter((v) => !args.views.some((w) => w.tool === v.tool)), ...args.views].slice(-50);
      const files = [];
      if (fmt !== 'json') files.push({ name: `${stem}.csv`, type: 'text/csv', text: exportCsv(ds) });
      if (fmt !== 'csv') files.push({ name: `${stem}.stemleaf.json`, type: 'application/json', text: JSON.stringify(exportWorkspace(ds, ds.views || [])) });
      const saveLocal = STDIO && args.save !== false; let dir = null; // never on an HTTP server
      if (saveLocal) { dir = EXPORT_DIR; mkdirSync(dir, { recursive: true }); for (const fl of files) { fl.path = join(dir, fl.name); writeFileSync(fl.path, fl.text); } }
      const c = rowStatesOf(ds, null).counts;
      const head = saveLocal ? `Saved ${files.map((fl) => fl.path).join(' and ')} (${ds.nrow} rows, ${c.excluded} excluded, ${c.hidden} hidden, ${Object.keys(ds.subsets).length} subset(s), ${(ds.views || []).length} view(s)).`
        : `Export of ${ds.id} "${ds.name}" (${ds.nrow} rows, ${c.excluded} excluded, ${c.hidden} hidden, ${Object.keys(ds.subsets).length} subset(s), ${(ds.views || []).length} view(s)). Save each block below under its file name; load_table reads both back.`;
      log(`export_table #${calls} ds=${ds.id} ${files.map((fl) => fl.name).join(',')}${saveLocal ? ' saved' : ''}`);
      const content = [{ type: 'text', text: head }];
      if (!saveLocal) for (const fl of files) content.push({ type: 'text', text: `----- ${fl.name} -----\n${fl.text}` });
      return { content, structuredContent: { id: ds.id, saved_to: dir, files: files.map((fl) => ({ name: fl.name, type: fl.type, bytes: Buffer.byteLength(fl.text), path: fl.path ?? null, ...(saveLocal ? {} : { text: fl.text }) })) } };
    } catch (e) {
      return { isError: true, content: [{ type: 'text', text: `export_table failed: ${e.message}` }], structuredContent: { error: e.message } };
    }
  });

  for (const t of TILES) {
    const inputSchema = {
      dataset: z.string().max(40).optional().describe('Dataset id from load_table (ds_N)'),
      filename: z.string().max(80).optional().describe('Name for the tile and for a saved HTML view (no extension)'),
      content: z.string().max(200000).optional().describe('Internal: a saved tile spec (hex). Leave empty when calling with explicit arguments.'),
      filter: FILTER_SCHEMA,
      html: z.boolean().optional().describe('Return the tile as one self-contained HTML document (the text result) instead of the numbers, for hosts ' +
        'that do not render MCP Apps: save it as <filename>.html and open it in a browser. ' +
        'Leave unset where the tile renders by itself (Claude Desktop, claude.ai).'),
      ...t.input,
    };
    registerAppTool(server, t.name, {
      title: t.title,
      description: t.description,
      inputSchema,
      _meta: appToolMeta(t, uiUri(t)),
    }, async (args, extra) => runTile(t, args, ownerOf(extra)));

    registerAppResource(server, `${t.title} view`, uiUri(t), { description: `${t.title} tile for the ${t.name} tool` }, async () => ({
      contents: [{ uri: uiUri(t), mimeType: RESOURCE_MIME_TYPE, text: tileHtml(t.ui) }],
    }));
  }
  for (const p of PLAIN) { try { p.register(server, API); } catch (e) { log(`plain ${p.name} failed to register: ${e.message}`); } }
  return server;
}

// ---------------------------------------------------------------------------
// HTTP transport.
// ---------------------------------------------------------------------------
if (STDIO) {
  // Local mode for Claude Desktop (claude_desktop_config.json): one server over stdio, nothing on the network.
  const { StdioServerTransport } = await import('@modelcontextprotocol/sdk/server/stdio.js');
  const server = buildServer();
  const autosaveDir = process.env.STEMLEAF_AUTOSAVE_DIR || join(EXPORT_DIR, 'autosave');
  // Autosave (local mode only): closing Claude Desktop stops this process with no chance to ask, so work is written as it happens.
  const autosaveOn = () => Autosave.enabled() || Autosave.enable({ dir: autosaveDir, log, tables: () => allDatasets(), workspace: (ds) => exportWorkspace(ds, ds.views || []), digest: digestOf });
  // A host may start several copies of this server; the first holds the tables and the others forward their tool calls to it.
  const shareRole = await Share.start({ key: autosaveDir, log, onTakeover: autosaveOn, build: BUILD.id,
    run: async (name, args) => { const h = LOCAL_HANDLERS.get(name); if (!h) throw new Error(`no tool ${name} on the copy that holds the tables (it may be an older build: restart the app)`); return h.hasInput ? await h.handler(args ?? {}, {}) : await h.handler({}); } });
  if (shareRole !== 'secondary') autosaveOn(); // a forwarding copy holds no tables, so it has nothing to save
  let hostClosed = false;
  const stop = () => { try { Autosave.flush(); } catch { /* reported in the log */ } process.exit(0); };
  process.on('exit', () => { try { Autosave.flush(); } catch { /* too late to report */ } });
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(sig, () => process.exit(0));
  // The host closed the pipe: write what is pending and stop, unless other copies still use the tables held here.
  process.stdin.on('close', () => { hostClosed = true; if (Share.peerCount() > 0) { try { Autosave.flush(); } catch { /* reported in the log */ } log('host closed; staying up for the other local copies'); setInterval(() => {}, 60000); } else stop(); });
  Share.whenIdle(() => { if (hostClosed) stop(); });
  await server.connect(new StdioServerTransport());
  log(`${BUILD.label}`);
  log(`${SERVER_NAME} stdio transport connected tiles=[${TILES.map((t) => t.name).join(', ')}] R: ${await rVersion() ?? 'NOT FOUND'}`);
} else if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  // The SDK's createMcpExpressApp, with a JSON body limit that fits load_table's 5 MB content (the SDK default is 100 KB).
  const app = express();
  if (ALLOWED_HOSTS?.length) app.use(hostHeaderValidation(ALLOWED_HOSTS));
  else if (['127.0.0.1', 'localhost', '::1'].includes(HOST)) app.use(localhostHostValidation());
  app.use(express.json({ limit: '6mb' }));
  app.disable('x-powered-by'); // no framework banner on responses
  const AUTH = authConfig();
  { const lim = configureStore({ shared: !!AUTH }); log(`table store: ${lim.max_total_mb} MB for tables (half of the ${lim.memory_ceiling_mb} MB this process can use), ${lim.max_owner_mb} MB and ${lim.max_tables} tables per user`); }
  if (AUTH) {
    // RFC 9728: clients that get a 401 fetch this to learn where to sign in (claude.ai, Claude Desktop, Claude Code).
    const meta = (req, res) => res.json(protectedResourceMetadata(AUTH, publicOrigin(req)));
    app.get('/.well-known/oauth-protected-resource', meta);
    app.get('/.well-known/oauth-protected-resource/mcp', meta);
    app.use('/mcp', authMiddleware(AUTH));
  }
  app.post('/mcp', async (req, res) => {
    const server = buildServer();
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on('close', () => { transport.close(); server.close(); });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  });
  const notAllowed = (_req, res) => res.status(405).json({ jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed.' }, id: null });
  app.get('/mcp', notAllowed); app.delete('/mcp', notAllowed);
  app.get('/health', async (_req, res) => res.json({ ok: true, server: SERVER_NAME, version: VERSION, build: BUILD.id, build_date: BUILD.date, tiles: TILES.map((t) => t.name), plain: PLAIN.map((p) => p.name), r: await rVersion(), datasets: datasetCount(), auth: AUTH ? 'oauth' : 'none' }));
  app.get('/ui/:tile', (req, res) => {
    const t = TILES.find((x) => x.name === req.params.tile);
    if (!t) return res.status(404).type('text/plain').send(`no tile ${req.params.tile}; tiles: ${TILES.map((x) => x.name).join(', ')}`);
    res.type('text/html').send(tileHtml(t.ui));
  });
  app.get('/', (_req, res) => res.type('text/plain').send(`${SERVER_NAME}: POST MCP JSON-RPC to /mcp. Tiles: ${TILES.map((t) => t.name).join(', ')}. GET /ui/<tile> previews a frame standalone.\n`));
  app.listen(PORT, HOST, async (err) => {
    if (err) { log(`failed to listen: ${err.message}`); process.exit(1); }
    log(`${SERVER_NAME} listening on http://${HOST}:${PORT}/mcp tiles=[${TILES.map((t) => t.name).join(', ')}] auth=${AUTH ? `oauth issuer=${AUTH.issuer}` : 'none'} ext-apps ${extAppsBundle().version} R: ${await rVersion() ?? 'NOT FOUND'}`);
  });
}
