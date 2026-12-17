// Declared column types end to end: a numeric column declared nominal is a factor everywhere, with its plain
// values as levels. Covers the server (R side), the Data Filter, saved documents (the JavaScript R layer, in Node and in a
// browser when playwright is found) and a workspace export followed by a re-import.
//   node check-x-declared.mjs                  -> http://127.0.0.1:3030/mcp
//   node check-x-declared.mjs http://127.0.0.1:3211/mcp
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { execSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { loadTiles } from './server.mjs';
import { toolSource } from './lib/ui.mjs';
import { loadEngine } from './r/compare-lib.mjs';

const url = process.argv.find((a) => /^https?:\/\//.test(a)) ?? 'http://127.0.0.1:3030/mcp';
let failures = 0, id = 0, n = 0;
function check(label, ok, detail = '') { n++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? '  (' + detail + ')' : ''}`); if (!ok) failures++; }
async function rpc(method, params = {}) {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) });
  const body = await res.text();
  const line = body.split('\n').map((l) => l.replace(/^data: /, '').trim()).filter((l) => l.startsWith('{')).pop();
  if (!line) throw new Error(`no JSON in response (HTTP ${res.status}): ${body.slice(0, 200)}`);
  const msg = JSON.parse(line); if (msg.error) throw new Error(`${method} -> ${JSON.stringify(msg.error)}`); return msg.result;
}
const call = (name, args) => rpc('tools/call', { name, arguments: args });
const txt = (r) => r.content?.[0]?.text ?? '';
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Synthetic table: grp is 1, 2, 3, 10 (four levels; as text they sort 1, 10, 2, 3), val and w continuous, cat text, code has gaps.
const rows = Array.from({ length: 48 }, (_, i) => { const g = [1, 2, 3, 10][i % 4]; return { grp: g, val: Math.round((5 + g * 0.6 + ((i * 7919) % 13) / 4) * 100) / 100, w: Math.round((60 + ((i * 31) % 17) * 2.5) * 10) / 10, cat: (i * 5) % 7 < 3 ? 'a' : 'b', code: i % 11 === 3 ? '' : (i % 3) + 1 }; });
const csv = ['grp,val,w,cat,code', ...rows.map((r) => `${r.grp},${r.val},${r.w},${r.cat},${r.code}`)].join('\n');
const LEVELS = ['1', '10', '2', '3']; // text order: column lists and the filter panel
const NUMERIC = ['1', '2', '3', '10']; // Y by X orders a declared numeric column's levels numerically

const dir = mkdtempSync(join(tmpdir(), 'stemleaf-declared-'));
let browser = null;
try {
  // ---- before the declaration: numbers read as numbers
  const l0 = await call('load_table', { content: csv, name: 'declared' });
  const raw = l0.structuredContent.id;
  const d0 = await call('distribution', { dataset: raw, columns: ['grp'], filename: 'c' });
  check('a numeric column with no declaration is still continuous (Distribution shows moments)', /mean=/.test(txt(d0)) && !/nominal/.test(txt(d0)), txt(d0).slice(0, 90));

  // ---- declare it nominal with plain levels (level_prefix "") and check the table
  const l1 = await call('load_table', { content: csv, name: 'declared2' });
  const ds = l1.structuredContent.id;
  const ci = await call('column_info', { dataset: ds, column: 'grp', type: 'nominal', level_prefix: '' });
  const meta = (r) => r.structuredContent?.columns?.find((c) => c.name === 'grp') ?? {};
  check('column_info declares grp nominal and keeps the plain values', !ci.isError && meta(ci).type === 'nominal', txt(ci).slice(0, 100));
  const dt = await call('data_table', { dataset: ds, filename: 'c' });
  check('the stored values are plain text, no prefix ("1", "10", "2", "3")', same([...new Set(dt.structuredContent.rows.map((r) => r[0]))].sort(), LEVELS), JSON.stringify(dt.structuredContent.rows[0]));

  // ---- server tiles (R side)
  const leaks = [];
  const run = async (tool, args) => { const r = await call(tool, { dataset: ds, filename: 'c', ...args }); if (JSON.stringify(r).includes('__declared')) leaks.push(tool); return r; };
  const dist = await run('distribution', { columns: ['grp'] });
  const freq = JSON.stringify(dist.structuredContent);
  check('Distribution of the declared column is a frequency table with the plain levels', /nominal/.test(txt(dist)) && LEVELS.every((l) => freq.includes(`"level":"${l}"`)), txt(dist).slice(0, 100));
  const ow = await run('fit_y_by_x', { y: 'val', x: 'grp' });
  check('Y by X with the declared column as X is a oneway with four levels labeled by their plain values', ow.structuredContent?.platform === 'oneway' && same(ow.structuredContent.groups?.map((g) => g.level), NUMERIC), JSON.stringify(ow.structuredContent?.groups?.map((g) => g.level)));
  const ct = await run('fit_y_by_x', { y: 'cat', x: 'grp' });
  check('Y by X of a text column by the declared column is a contingency table with the plain levels', ct.structuredContent?.platform === 'contingency' && same(ct.structuredContent.x_levels, NUMERIC), JSON.stringify(ct.structuredContent?.x_levels));
  const ctr = await run('fit_y_by_x', { y: 'grp', x: 'cat' });
  check('the declared column as Y gives a contingency table too', ctr.structuredContent?.platform === 'contingency' && same(ctr.structuredContent.y_levels, NUMERIC), JSON.stringify(ctr.structuredContent?.y_levels));
  const tab = await run('tabulate', { row_groups: ['grp'], analysis: ['val'], statistics: ['n', 'mean'] });
  const trows = JSON.stringify(tab.structuredContent);
  check('Tabulate groups by the declared column, one row per level, numeric order', !tab.isError && ['1', '2', '3', '10'].every((l) => trows.includes(`"${l}"`)) && /grp=1/.test(txt(tab)), txt(tab).slice(0, 100));
  const rs = await run('response_screening', { y: ['val', 'w'], x: 'grp' });
  check('Response Screening reads the declared column as a nominal factor', rs.structuredContent?.x_type === 'nominal', String(rs.structuredContent?.x_type));
  const va = await run('variability', { y: 'grp', x: ['cat'] });
  check('a declared nominal column is refused as a numeric response (Variability)', va.isError === true && /numeric/.test(txt(va)), txt(va).slice(0, 90));
  const cc = await run('control_chart', { y: 'grp' });
  check('a declared nominal column is refused as a numeric response (Control Chart)', cc.isError === true && /numeric/i.test(txt(cc)), txt(cc).slice(0, 90));
  const fm = await run('fit_model', { y: 'val', effects: ['grp'] });
  check('Fit Model treats the declared column as a factor (3 df for 4 levels)', !fm.isError && /DF 3/.test(txt(fm)), txt(fm).slice(0, 120));

  // ---- Data Filter on the declared column: by level, not by range
  const fo = await run('fit_y_by_x', { y: 'val', x: 'grp', filter: [{ column: 'grp', in: ['1', '2'] }] });
  const fcol = fo.structuredContent?._filter_columns?.find((c) => c.name === 'grp');
  check('Data Filter by level on the declared column keeps those rows and the oneway has two levels', fo.structuredContent?._nrow === 24 && same(fo.structuredContent.groups?.map((g) => g.level), ['1', '2']), `n=${fo.structuredContent?._nrow}`);
  check('the filter panel lists the declared column as nominal with its levels', fcol?.type === 'nominal' && same(fcol.levels?.map((l) => l.value), LEVELS), JSON.stringify(fcol?.levels?.map((l) => l.value)));
  const fd = await run('distribution', { columns: ['grp'], filter: [{ column: 'grp', in: ['10', '3'] }] });
  check('Distribution under that filter is still a frequency table (two levels)', /nominal, 2 levels/.test(txt(fd)), txt(fd).slice(0, 100));
  check('no tile result carries the internal declaration wrapper', leaks.length === 0, leaks.join(','));

  // ---- workspace: export, re-import, same declaration and values
  const ex = await call('export_table', { dataset: ds, format: 'json', save: false });
  const wsText = ex.structuredContent?.files?.find((f) => f.name.endsWith('.json'))?.text ?? '';
  let ws = null; try { ws = JSON.parse(wsText); } catch { /* reported below */ }
  check('the workspace export carries the declared type and plain values', ws?.columns?.find((c) => c.name === 'grp')?.type === 'nominal' && ws.rows?.[0]?.[0] === '1', JSON.stringify(ws?.columns?.[0]));
  const re = await call('load_table', { content: wsText, name: 'reimported' });
  const rid = re.structuredContent?.id;
  check('re-importing the workspace keeps grp nominal', re.structuredContent?.columns?.find((c) => c.name === 'grp')?.type === 'nominal', re.structuredContent?.columns?.map((c) => `${c.name}:${c.type}`).join(' '));
  const rd = await call('distribution', { dataset: rid, columns: ['grp'], filename: 'c' });
  const ro = await call('fit_y_by_x', { dataset: rid, y: 'val', x: 'grp', filename: 'c' });
  check('and the re-imported table analyzes the same way (frequencies, oneway levels)', /nominal/.test(txt(rd)) && same(ro.structuredContent?.groups?.map((g) => g.level), NUMERIC) && ro.structuredContent.anova?.[0]?.f_ratio === ow.structuredContent.anova[0].f_ratio);
  // a workspace that declares a column nominal whose cells are written like numbers, with leading zeros and gaps
  const odd = { format: 'stemleaf/workspace', version: 1, name: 'odd', columns: [{ name: 'lot', type: 'nominal' }, { name: 'y', type: 'continuous' }], rows: [['007', 1.5], ['010', 2.5], ['007', 2], [null, 3], ['010', 4], ['007', 5]], states: {}, subsets: {}, views: [] };
  const lo = await call('load_table', { content: JSON.stringify(odd), name: 'odd' });
  const lod = await call('data_table', { dataset: lo.structuredContent.id, filename: 'c' });
  check('a declared nominal column keeps the cells as written ("007" stays "007") and its gap', lod.structuredContent?.columns?.[0]?.type === 'nominal' && same(lod.structuredContent.rows.map((r) => r[0]), ['007', '010', '007', null, '010', '007']), JSON.stringify(lod.structuredContent?.rows?.map((r) => r[0])));

  // ---- saved documents: the embedded table carries the declaration; the JavaScript R layer honors it
  const tiles = await loadTiles();
  const R = loadEngine();
  for (const [tool, args, test] of [
    ['distribution', { columns: ['grp'] }, (sc) => JSON.stringify(sc).includes('"level":"10"') && JSON.stringify(sc).includes('frequencies')],
    ['fit_y_by_x', { y: 'val', x: 'grp' }, (sc) => sc.platform === 'oneway' && same(sc.groups?.map((g) => g.level), NUMERIC)],
    ['fit_y_by_x', { y: 'cat', x: 'grp' }, (sc) => sc.platform === 'contingency' && same(sc.x_levels, NUMERIC)],
    ['tabulate', { row_groups: ['grp'], analysis: ['val'], statistics: ['n'] }, (sc) => JSON.stringify(sc).includes('"10"')],
  ]) {
    const r = await call(tool, { dataset: ds, filename: 'c', html: true, ...args });
    const doc = txt(r);
    const SA = JSON.parse(doc.match(/window\.__STEMLEAF_STANDALONE = (\{.*?\});\n/s)[1]);
    const m = SA.data.meta.find((c) => c.name === 'grp');
    const t = tiles.find((x) => x.name === tool);
    const win = {}; new Function('window', toolSource(tool))(win); const T = win.__STEMLEAF_TOOL;
    const dsx = R.data.applyFilter(SA.data, []);
    let sc = null, err = null; try { sc = (await T.run({ ...args }, { ds: dsx, runR: R.runR, columnsOf: R.data.columnsOf, log() {} })).structuredContent; } catch (e) { err = e; }
    check(`saved ${tool} document (${JSON.stringify(args).slice(0, 60)}): the table says nominal and the in-document run honors it`, m?.type === 'nominal' && !err && !!sc && test(sc), err ? err.message : '');
    void t;
    // with a Data Filter by level
    const dsf = R.data.applyFilter(SA.data, [{ column: 'grp', in: ['2', '3'] }]);
    check(`saved ${tool} document: a level filter on the declared column keeps ${dsf.nrow} of ${SA.data.nrow} rows`, dsf.nrow === 24 && dsf.meta.find((c) => c.name === 'grp').type === 'nominal');
    if (tool === 'fit_y_by_x' && args.y === 'val') {
      let sc2 = null; try { sc2 = (await T.run({ ...args, filter: [{ column: 'grp', in: ['2', '3'] }] }, { ds: dsf, runR: R.runR, columnsOf: R.data.columnsOf, log() {} })).structuredContent; } catch { /* reported below */ }
      check('saved Y by X under that filter has the two remaining levels', same(sc2?.groups?.map((g) => g.level), ['2', '3']));
    }
  }
  // the document exports its table as a workspace the same way
  const wsDoc = R.data.exportWorkspace(R.data.applyFilter((await (async () => { const r = await call('data_table', { dataset: ds, filename: 'c', html: true }); return JSON.parse(txt(r).match(/window\.__STEMLEAF_STANDALONE = (\{.*?\});\n/s)[1]); })()).data, []));
  check('a workspace exported from a saved document declares grp nominal', wsDoc.columns.find((c) => c.name === 'grp').type === 'nominal' && wsDoc.rows[0][0] === '1');

  // ---- the same in a real browser, when playwright is available
  let playwright = null;
  const bases = [import.meta.url, pathToFileURL(join(process.cwd(), 'x.mjs')).href];
  if (process.env.PLAYWRIGHT_MODULE) bases.push(pathToFileURL(join(process.env.PLAYWRIGHT_MODULE, 'x.mjs')).href);
  try { bases.push(pathToFileURL(join(execSync('npm root -g', { encoding: 'utf8' }).trim(), 'x.mjs')).href); } catch { /* no npm */ }
  for (const name of ['playwright', 'playwright-core']) { for (const b of bases) { try { playwright = createRequire(b)(name); break; } catch { /* next */ } } if (playwright) break; }
  if (!playwright) console.log('NOTE  playwright not found: skipping the browser checks');
  else {
    browser = await playwright.chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM || undefined });
    const r = await call('fit_y_by_x', { dataset: ds, filename: 'c', html: true, y: 'val', x: 'grp' });
    const file = join(dir, 'fit.html'); writeFileSync(file, txt(r));
    const page = await browser.newPage({ viewport: { width: 1100, height: 800 } });
    const errors = []; page.on('pageerror', (e) => errors.push(String(e.message || e)));
    await page.goto(pathToFileURL(file).href);
    await page.waitForFunction(() => { const root = document.getElementById('root'); return !!root && root.children.length > 0 && !/Loading…$/.test(document.getElementById('status')?.textContent ?? ''); }, null, { timeout: 20000 });
    const shown = await page.evaluate(() => document.getElementById('root').innerText);
    check('the saved Y by X document draws in a browser as a oneway with the plain levels and no errors', errors.length === 0 && /Oneway/i.test(shown) && /\b10\b/.test(shown) && !/grp=/.test(shown), errors.join(' | ').slice(0, 160));
    const inPage = await page.evaluate(async () => {
      const SA = window.__STEMLEAF_STANDALONE; const R = window.StemleafR;
      if (!R || !SA) return { missing: true };
      const dsf = R.data.applyFilter(SA.data, [{ column: 'grp', in: ['1', '10'] }]);
      const res = await window.__STEMLEAF_TOOL.run({ y: 'val', x: 'grp', filter: [{ column: 'grp', in: ['1', '10'] }] }, { ds: dsf, runR: R.runR, columnsOf: R.data.columnsOf, log() {} });
      return { nrow: dsf.nrow, levels: res.structuredContent.groups.map((g) => g.level), platform: res.structuredContent.platform };
    });
    check('in the browser the document reruns with a level filter on the declared column (two levels, 24 rows)', !inPage.missing && inPage.nrow === 24 && same(inPage.levels, ['1', '10']) && inPage.platform === 'oneway', JSON.stringify(inPage));
    await page.close();
  }
} catch (e) {
  check('declared-type run', false, e.stack || e.message);
} finally {
  if (browser) await browser.close();
  rmSync(dir, { recursive: true, force: true });
}
console.log(failures === 0 ? `\nAll ${n} declared-type checks passed.` : `\n${failures} of ${n} declared-type check(s) failed.`);
process.exitCode = failures === 0 ? 0 : 1;
