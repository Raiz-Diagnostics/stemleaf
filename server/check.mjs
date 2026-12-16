// One-command verification against a running Stemleaf server.
//   node check.mjs                     -> http://127.0.0.1:3030/mcp
//   node check.mjs https://host/mcp
//   node check.mjs [url] distribution  -> only the tiles and plain tools whose name contains that text (the generic
//                                         and row-state checks are skipped); the URL may be left out.
// Tile and plain checks get `ctx`: { dataset, dataset2, url, loadTable(csv, name) }. loadTable loads a CSV through
// load_table on this same server and returns its structuredContent ({ id, nrow, columns, ... }), so a check no longer
// has to read the URL from process.argv and speak JSON-RPC itself.
// A TILE's checks(call, ctx) can reach exactly this much: call(args) runs that tile alone, and ctx.loadTable(csv, name) is the
// only function on ctx (the rest of ctx is data: dataset, dataset2, url). A tile check has no way to call another tool, row_states,
// subset_table or export_table; a check that needs those belongs in a plain tool's checks(call, ctx), where call(toolName, args)
// reaches any tool, or in a script of its own (check-x-*.mjs).
// Generic checks (tool list, viewer metadata, resources, load_table) plus each tile module's own `checks`.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { loadTiles, loadPlain } from './server.mjs';
import { standaloneHtml, toolSource } from './lib/ui.mjs';
import { StemleafR } from './lib/engine.mjs';

const args = process.argv.slice(2);
const url = args.find((a) => /^https?:\/\//.test(a)) ?? 'http://127.0.0.1:3030/mcp';
const filter = (args.find((a) => !/^https?:\/\//.test(a)) ?? '').toLowerCase();
const wanted = (name) => !filter || name.toLowerCase().includes(filter);
const here = dirname(fileURLToPath(import.meta.url));
let failures = 0, id = 0;
function check(label, ok, detail = '') { console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? '  (' + detail + ')' : ''}`); if (!ok) failures++; }

async function rpc(method, params = {}) {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) });
  const body = await res.text();
  const line = body.split('\n').map((l) => l.replace(/^data: /, '').trim()).filter((l) => l.startsWith('{')).pop();
  if (!line) throw new Error(`no JSON in response (HTTP ${res.status}): ${body.slice(0, 200)}`);
  const msg = JSON.parse(line);
  if (msg.error) throw new Error(`${method} -> ${JSON.stringify(msg.error)}`);
  return msg.result;
}
const callTool = (name, args) => rpc('tools/call', { name, arguments: args });

try {
  const tiles = await loadTiles();
  { const { build } = await import('./lib/build.mjs'); const b = build(); if (!filter) check('the version number matches the code (run node bump.mjs after a change, before a commit)', b.current, b.label); }
  const { tools } = await rpc('tools/list');
  const names = tools.map((t) => t.name);
  if (!filter) check('tools/list has load_table and list_datasets', names.includes('load_table') && names.includes('list_datasets'));
  if (!filter) { const hint = (n) => tools.find((x) => x.name === n)?.annotations?.destructiveHint; const marked = tools.filter((x) => x.annotations?.destructiveHint).map((x) => x.name);
    check('only discard_autosave is marked destructive, so restoring autosaved tables can be always allowed', hint('restore_session') === false && hint('discard_autosave') === true && marked.length === 1, marked.join()); }
  for (const t of tiles.filter((x) => wanted(x.name))) {
    const tool = tools.find((x) => x.name === t.name);
    check(`tool ${t.name} listed with _meta.ui.resourceUri`, tool?._meta?.ui?.resourceUri === `ui://stemleaf/${t.name}`);
    const v = tool?._meta?.['operon.dev/viewer'];
    check(`tool ${t.name} has a complete operon.dev/viewer block`, !!v && v.contentParam === 'content' && v.nameParam === 'filename' && !!v.save && !!v.contextSchema && v.opensExtensions?.[0] === t.ext, v ? '' : 'missing');
    const read = await rpc('resources/read', { uri: `ui://stemleaf/${t.name}` });
    const html = read.contents?.[0]?.text ?? '';
    check(`tool ${t.name} declares its annotations (read-only or not, nothing outside the server)`, typeof tool?.annotations?.readOnlyHint === 'boolean' && tool.annotations.openWorldHint === false && tool.annotations.destructiveHint === false, JSON.stringify(tool?.annotations));
    check(`resource ${t.name} is an mcp-app HTML document with the kit inlined`, read.contents?.[0]?.mimeType === 'text/html;profile=mcp-app' && html.includes('window.StemleafKit') && html.includes('window.__mcpExtApps') && !html.replace(/<script type="application\/json" id="wb-bundle">[\s\S]*?<\/script>/, '').includes('/*__KIT_JS__*/'), `${(html.length / 1024).toFixed(0)} KB`);
  }
  const csv = readFileSync(join(here, 'testdata', 'class_demo.csv'), 'utf8');
  const loaded = await callTool('load_table', { content: csv, name: 'class_demo' });
  const dataset = loaded.structuredContent?.id;
  if (!filter) check('load_table loads testdata/class_demo.csv', !!dataset && loaded.structuredContent.nrow === 48 && loaded.structuredContent.columns.length === 5, loaded.content?.[0]?.text?.slice(0, 80));
  const types = Object.fromEntries((loaded.structuredContent?.columns ?? []).map((c) => [c.name, c.type]));
  if (!filter) check('load_table infers types (sex nominal, height continuous)', types.sex === 'nominal' && types.height === 'continuous', JSON.stringify(types));
  const csv2 = readFileSync(join(here, 'testdata', 'measures.csv'), 'utf8');
  const loaded2 = await callTool('load_table', { content: csv2, name: 'measures' });
  const dataset2 = loaded2.structuredContent?.id;
  if (!filter) check('load_table loads testdata/measures.csv', !!dataset2 && loaded2.structuredContent.nrow === 120);
  const missing = await callTool('data_table', { dataset: 'ds_999', filename: 'x' });
  if (!filter) check('unknown dataset returns isError with a helpful message', missing.isError === true && /not loaded/.test(missing.content?.[0]?.text ?? ''));
  const ctx = { dataset, dataset2, url, loadTable: async (content, name = 'table') => { const r = await callTool('load_table', { content, name }); if (r.isError) throw new Error(r.content?.[0]?.text ?? 'load_table failed'); return r.structuredContent; } };
  for (const t of tiles.filter((x) => wanted(x.name))) {
    if (typeof t.checks !== 'function') { check(`tile ${t.name} defines checks`, false, 'no checks() export'); continue; }
    try {
      const results = await t.checks((args) => callTool(t.name, args), ctx);
      for (const r of results) check(r.label, !!r.ok, r.detail ?? '');
    } catch (e) { check(`tile ${t.name} checks ran`, false, e.message); }
  }
  // Plain tools (plain/*.mjs): each module's checks(call, ctx), where call(toolName, args) reaches any tool.
  for (const p of (await loadPlain()).filter((x) => wanted(x.name))) {
    if (typeof p.checks !== 'function') { check(`plain ${p.name} defines checks`, false, 'no checks() export'); continue; }
    try {
      const results = await p.checks((name, args) => callTool(name, args), ctx);
      for (const r of results) check(r.label, !!r.ok, r.detail ?? '');
    } catch (e) { check(`plain ${p.name} checks ran`, false, e.message); }
  }
  if (!filter) {
  // Saved-spec round trip: call with content=<hex spec> only.
  const first = await callTool('data_table', { dataset, filename: 'rt' });
  const hex = first.structuredContent?._spec_hex;
  const again = await callTool('data_table', { content: hex, filename: 'rt' });
  check('tile re-opens from its saved hex spec', !!hex && again.structuredContent?.nrow === 48);

  // Row states, subsets, export and re-import (data-table behavior; lib/datasets.mjs, ui/kit-r.js data helpers, the three tools).
  const st1 = await callTool('row_states', { dataset, excluded: { rows: [0, 1, 2] }, hidden: { rows: [3, 4] }, color: { rows: [5], value: '#c0392b' }, marker: { rows: [5, 6], value: 'square' }, labeled: { rows: [7] }, subset: { name: 'tall', rows: [8, 9, 10, 11] } });
  const c1 = st1.structuredContent?.counts;
  check('row_states sets exclude, hide, color, marker, label and a subset', c1?.excluded === 3 && c1?.hidden === 2 && c1?.colored === 1 && c1?.marked === 2 && c1?.labeled === 1 && st1.structuredContent?.subsets?.tall?.length === 4, JSON.stringify(c1));
  const afterEx = await callTool('distribution', { dataset, columns: ['height'], filename: 'chk_states' });
  const rsA = afterEx.structuredContent?._row_states;
  check('excluded rows leave the analysis and the result maps the other states to positions', afterEx.structuredContent?._nrow === 45 && afterEx.structuredContent?._row_ids?.[0] === 3 && rsA?.hidden?.join() === '0,1' && rsA?.colors?.['2'] === '#c0392b' && rsA?.markers?.['3'] === 'square' && rsA?.labeled?.join() === '4' && rsA?.counts?.excluded === 3, `nrow=${afterEx.structuredContent?._nrow} hidden=${rsA?.hidden} colors=${JSON.stringify(rsA?.colors)}`);
  const bySubset = await callTool('distribution', { dataset, columns: ['height'], filter: [{ subset: 'tall' }], filename: 'chk_states' });
  check('a filter item {subset} keeps the subset rows', bySubset.structuredContent?._nrow === 4 && bySubset.structuredContent?._row_ids?.join() === '8,9,10,11');
  const sub = await callTool('subset_table', { dataset, subset: 'tall', name: 'tall rows' });
  const subId = sub.structuredContent?.id;
  const subDist = subId ? await callTool('distribution', { dataset: subId, columns: ['height'], filename: 'chk_states' }) : null;
  check('subset_table makes a new table from a subset, usable by the tiles', !!subId && sub.structuredContent?.nrow === 4 && subDist?.structuredContent?.nrow === 4 && subDist?.structuredContent?._row_states?.counts?.excluded === 0, `${subId} nrow=${sub.structuredContent?.nrow}`);
  const exp = await callTool('export_table', { dataset, format: 'both', save: false, views: [{ tool: 'distribution', spec: { columns: ['height'] } }] });
  const files = exp.structuredContent?.files ?? [];
  const csvF = files.find((f) => f.type === 'text/csv'), jsonF = files.find((f) => f.type === 'application/json');
  check('export_table returns a CSV with state columns and a workspace JSON', !!csvF?.text && /_excluded/.test(csvF.text.split('\n')[0]) && /_subset:tall/.test(csvF.text.split('\n')[0]) && !!jsonF?.text && JSON.parse(jsonF.text).format === 'stemleaf/workspace' && JSON.parse(jsonF.text).views.length === 1, files.map((f) => `${f.name} ${f.bytes}B`).join(', '));
  const re1 = csvF ? await callTool('load_table', { content: csvF.text, name: 'reimport csv' }) : null;
  const re2 = jsonF ? await callTool('load_table', { content: jsonF.text, name: 'reimport workspace' }) : null;
  check('load_table restores the states from the CSV state columns and from the workspace file', re1?.structuredContent?.states?.excluded === 3 && re1?.structuredContent?.subsets?.tall === 4 && re1?.structuredContent?.columns?.length === 5 && re2?.structuredContent?.states?.hidden === 2 && re2?.structuredContent?.views?.[0]?.tool === 'distribution' && /Workspace file/.test(re2?.content?.[0]?.text ?? ''), `csv: ${JSON.stringify(re1?.structuredContent?.states)}; workspace views: ${re2?.structuredContent?.views?.length}`);
  // A workspace file written before the rename (format "raiz-stats/workspace") still loads, with its states and views.
  const legacyWs = jsonF ? JSON.stringify({ ...JSON.parse(jsonF.text), format: 'raiz-stats/workspace' }) : null;
  const re3 = legacyWs ? await callTool('load_table', { content: legacyWs, name: 'reimport legacy workspace' }) : null;
  check('a workspace file with the old format name raiz-stats/workspace still loads, with its row states and views', re3?.isError !== true && re3?.structuredContent?.states?.hidden === 2 && re3?.structuredContent?.states?.excluded === 3 && re3?.structuredContent?.views?.length === 1, JSON.stringify(re3?.structuredContent?.states));
  const cleared = await callTool('row_states', { dataset, clear: ['all'], subset: { remove: 'tall' } });
  const afterClear = await callTool('distribution', { dataset, columns: ['height'], filename: 'chk_states' });
  check('row_states clear and subset remove restore the full table', cleared.structuredContent?.counts?.excluded === 0 && Object.keys(cleared.structuredContent?.subsets ?? { x: 1 }).length === 0 && afterClear.structuredContent?._nrow === 48 && afterClear.structuredContent?._row_ids === null);
  const badRow = await callTool('row_states', { dataset, excluded: { rows: [999] } });
  check('row_states rejects a row outside the table', badRow.isError === true && /outside the table/.test(badRow.content?.[0]?.text ?? ''));

  // ---- Core and kit regressions: each of these failed before it was fixed.
  // niceTicks: a range far below 1e-9 used to loop for ever (absolute tolerance); run it in a vm with a time limit.
  {
    const win = {}; const vctx = vm.createContext({ window: win, document: { addEventListener() {}, createElementNS() {}, createElement() {} }, console, setTimeout, clearTimeout });
    vm.runInContext(readFileSync(join(here, 'ui', 'kit.js'), 'utf8'), vctx, { timeout: 5000 });
    const ticks = (a, b) => { try { return vm.runInContext(`window.StemleafKit.svg.niceTicks(${a}, ${b}, 6)`, vctx, { timeout: 2000 }); } catch { return null; } };
    const t1 = ticks('0', '1e-300'), t2 = ticks('-1e-320', '1e-320'), t3 = ticks('0', '10'), t4 = ticks('3e-300', '9e-300');
    check('niceTicks ends on a 1e-300 range and on a zero-residual range, and still gives the usual ticks', Array.isArray(t1) && t1.length >= 2 && t1.length <= 20 && Array.isArray(t2) && t2.length >= 2 && Array.isArray(t4) && t4.length >= 2 && t4.length <= 20 && t3?.join() === '0,2,4,6,8,10', `${t1?.length} / ${t2?.length} / ${t4?.length} ticks`);
  }
  // --sl-sig: the significance orange reaches 4.5:1 on the table, row-label and selected-row backgrounds and keeps its hue.
  {
    const css = readFileSync(join(here, 'ui', 'kit.css'), 'utf8'); const sig = (css.match(/--sl-sig:\s*(#[0-9a-fA-F]{6})/) || [])[1];
    const lin = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
    const lum = (h) => { const [r, g, b] = rgb(h); return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b); };
    const cr = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
    const worst = sig ? Math.min(...['#ffffff', '#f2f2f3', '#eaf6fd', '#cdebfa'].map((b) => cr(sig, b))) : 0;
    const [r, g, b] = sig ? rgb(sig) : [0, 0, 0]; const mx = Math.max(r, g, b), mn = Math.min(r, g, b); const hue = mx === mn ? -1 : mx === r ? (60 * ((g - b) / (mx - mn)) + 360) % 360 : -1;
    check('--sl-sig is at least 4.5:1 on the table backgrounds and still orange', !!sig && worst >= 4.5 && hue >= 20 && hue <= 40, `${sig} worst ${worst.toFixed(2)}:1, hue ${hue.toFixed(0)}`);
    check('the responsive add-on no longer carries a narrow-screen override for the significance color', !/#a84b00/i.test(readFileSync(join(here, 'ui', 'kit-x-responsive.js'), 'utf8')));
  }
  // S-01: the export_table CSV guards text a spreadsheet would run as a formula, and the import side gives the values back unchanged.
  {
    const src = "t,n\n'=1+1,1\n'@SUM(A1),2\n'+cmd|x,3\n'-x,4\nplain,5\n-5.5,6\n";
    const l0 = await callTool('load_table', { content: src, name: 'csv guard' }); const id0 = l0.structuredContent?.id;
    const e0 = await callTool('export_table', { dataset: id0, format: 'csv', save: false });
    const csv0 = e0.structuredContent?.files?.[0]?.text ?? '';
    check('export_table CSV puts an apostrophe in front of text that starts with = @ + or - (plain numbers stay as they are)', /^'=1\+1,1/m.test(csv0) && /^'@SUM\(A1\),2/m.test(csv0) && /^'\+cmd\|x,3/m.test(csv0) && /^'-x,4/m.test(csv0) && /^plain,5/m.test(csv0) && /^-5\.5,6/m.test(csv0), csv0.split('\n').slice(1, 4).join(' | '));
    const l1 = await callTool('load_table', { content: csv0, name: 'csv guard again' }); const id1 = l1.structuredContent?.id;
    const t0 = (await callTool('data_table', { dataset: id0 })).structuredContent?._table?.rows, t1 = (await callTool('data_table', { dataset: id1 })).structuredContent?._table?.rows;
    const e1 = await callTool('export_table', { dataset: id1, format: 'csv', save: false });
    check('export then re-import leaves the values unchanged (and a second export is identical)', JSON.stringify(t0) === JSON.stringify(t1) && t0?.[0]?.[0] === '=1+1' && e1.structuredContent?.files?.[0]?.text === csv0, JSON.stringify(t1?.slice(0, 2)));
  }
  // S-07: a column or subset named like an Object.prototype member is not found by inheritance.
  {
    const l = await callTool('load_table', { content: 'constructor,grp,v\nA,x,1\nB,y,2\nC,x,3\nD,y,4\n', name: 'proto names' }); const id = l.structuredContent?.id;
    const byCol = await callTool('data_table', { dataset: id, filter: [{ column: 'constructor', in: ['A', 'C'] }] });
    const unk = await callTool('data_table', { dataset: id, filter: [{ column: 'toString', in: ['x'] }] });
    check('a column called constructor filters normally; toString is an unknown column, not an inherited function', byCol.structuredContent?.nrow === 2 && unk.isError === true && /unknown column 'toString'/.test(unk.content?.[0]?.text ?? ''), (unk.content?.[0]?.text ?? '').slice(0, 80));
    await callTool('row_states', { dataset: id, subset: { name: 'constructor', rows: [0, 1] } });
    const bySub = await callTool('data_table', { dataset: id, filter: [{ subset: 'constructor' }] });
    const badSub = await callTool('data_table', { dataset: id, filter: [{ subset: 'toString' }] });
    const badRen = await callTool('row_states', { dataset: id, subset: { rename: 'toString', to: 'other' } });
    check('a subset called constructor works; toString is an unknown subset in a filter and in a rename', bySub.structuredContent?.nrow === 2 && badSub.isError === true && /unknown subset 'toString'/.test(badSub.content?.[0]?.text ?? '') && badRen.isError === true && /unknown subset 'toString'/.test(badRen.content?.[0]?.text ?? ''), (badSub.content?.[0]?.text ?? '').slice(0, 80));
    const prot = await callTool('row_states', { dataset: id, subset: { name: '__proto__', rows: [2] } });
    const proto2 = await callTool('data_table', { dataset: id, filter: [{ subset: '__proto__' }] });
    check('a subset called __proto__ is kept as a subset (not turned into a prototype)', !prot.isError && Object.prototype.hasOwnProperty.call(prot.structuredContent?.subsets ?? {}, '__proto__') && proto2.structuredContent?.nrow === 1, JSON.stringify(Object.keys(prot.structuredContent?.subsets ?? {})));
  }
  // exportWorkspace writes each column's role and the table's derived_from; load_table reads them back.
  {
    const mat = readFileSync(join(here, 'testdata', 'matrix_demo.csv'), 'utf8');
    const m0 = await callTool('load_table', { content: mat, name: 'matrix for roles' }); const mt = await callTool('matrix_transform', { dataset: m0.structuredContent?.id, steps: [{ op: 'log2', pseudocount: 1 }] });
    const mid = mt.structuredContent?.id;
    const ex = await callTool('export_table', { dataset: mid, format: 'json', save: false }); const ws = JSON.parse(ex.structuredContent?.files?.[0]?.text ?? '{}');
    const roles = (ws.columns ?? []).map((c) => c.role).filter(Boolean);
    check('the workspace file carries each column role and the matrix steps in derived_from', roles.includes('id') && roles.includes('value') && roles.includes('annotation') && ws.derived_from?.tool === 'matrix_transform' && Array.isArray(ws.derived_from?.steps), `${roles.length} roles, derived_from.tool=${ws.derived_from?.tool}`);
    const back = await callTool('load_table', { content: ex.structuredContent.files[0].text, name: 'matrix workspace back' });
    const ex2 = await callTool('export_table', { dataset: back.structuredContent?.id, format: 'json', save: false }); const ws2 = JSON.parse(ex2.structuredContent?.files?.[0]?.text ?? '{}');
    const prof = await callTool('matrix_profile', { dataset: back.structuredContent?.id });
    check('load_table reads roles and derived_from back (a second export has them, matrix_profile names the recorded steps)', JSON.stringify((ws2.columns ?? []).map((c) => c.role)) === JSON.stringify((ws.columns ?? []).map((c) => c.role)) && JSON.stringify(ws2.derived_from) === JSON.stringify(ws.derived_from) && /made by matrix_transform/.test(prof.content?.[0]?.text ?? ''));
  }
  // standaloneHtml fills its placeholders in one pass: a payload that carries the placeholder text cannot corrupt the document.
  {
    const note = '/*__KIT_JS__*/ /*__EXT_APPS_BUNDLE__*/ /*__KIT_CSS__*/ <title>t</title> </script>';
    let doc = '', err = null;
    try { doc = standaloneHtml('distribution.html', { tool: 'distribution', title: 'x', arguments: {}, served_at: 'now', result: { content: [{ type: 'text', text: note }], structuredContent: { note } } }); } catch (e) { err = e; }
    const m = doc.match(/window\.__STEMLEAF_STANDALONE = (\{.*?\});\r?\n/s); let back = null; try { back = JSON.parse(m[1]); } catch { /* reported below */ }
    check('standaloneHtml with placeholder text in the payload: the kit is inlined once and the payload comes back unchanged', !err && (doc.match(/window\.StemleafKit = \{/g) || []).length === 1 && back?.result?.structuredContent?.note === note && back.result.content[0].text === note, err ? err.message : `${(doc.length / 1024).toFixed(0)} KB`);
    check('a Chart Builder module can be embedded in saved documents (no Node import at module level)', typeof toolSource('graph_builder') === 'string' && toolSource('graph_builder').includes('window.__STEMLEAF_TOOL = {'));
  }
  // Wide tables: a 2,000-column table does not ship a 2,000-entry filter list, and the filter still works on the metadata columns.
  {
    const cols = ['id', 'grp', 'batch', ...Array.from({ length: 2000 }, (_, i) => `g${String(i + 1).padStart(4, '0')}`)]; let seed = 7; const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    const rows = Array.from({ length: 60 }, (_, r) => [`S${r + 1}`, r % 2 ? 'a' : 'b', ['x', 'y', 'z'][r % 3], ...Array.from({ length: 2000 }, () => (rnd() * 10).toFixed(3))].join(','));
    const wl = await callTool('load_table', { content: [cols.join(','), ...rows].join('\n'), name: 'wide 2000' }); const wid = wl.structuredContent?.id;
    const wr = await callTool('data_table', { dataset: wid, filter: [{ column: 'grp', in: ['a'] }] }); const wsx = wr.structuredContent ?? {};
    const fc = wsx._filter_columns ?? [];
    check('a 2,000-column table sends a short filter list (nominal columns and the first 50 continuous) with the number left out', !wr.isError && fc.length > 0 && fc.length <= 60 && fc.some((c) => c.name === 'grp') && wsx._filter_columns_truncated === cols.length - fc.length && JSON.stringify(fc).length < 40000, `${fc.length} entries, ${wsx._filter_columns_truncated} left out, ${JSON.stringify(fc).length} bytes`);
    check('the Data Filter still works on the metadata columns of the wide table', wsx.nrow === 30 && wsx._nrow === 30 && wsx._nrow_total === 60, `nrow ${wsx.nrow}`);
    const named = StemleafR.data.filterColumnsFor({ meta: cols.map((n, i) => ({ name: n, type: i < 3 ? 'nominal' : 'continuous' })), columns: Object.fromEntries(cols.map((n) => [n, []])) }, ['grp', 'g0007', 'nope']);
    check('filterColumnsFor sends only the columns a tile names in filter_columns, and everything for a table of up to 200 columns', named.columns.map((c) => c.name).join() === 'grp,g0007' && named.truncated === cols.length - 2 && StemleafR.data.filterColumnsFor({ meta: cols.slice(0, 200).map((n) => ({ name: n, type: 'continuous' })), columns: Object.fromEntries(cols.slice(0, 200).map((n) => [n, [1]])) }).truncated === 0);
  }
  }
} catch (e) {
  check(`request to ${url}`, false, e.message);
}
console.log(failures === 0 ? '\nAll checks passed.' : `\n${failures} check(s) failed.`);
process.exitCode = failures === 0 ? 0 : 1;
