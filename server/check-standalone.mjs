// Verifies the `html` option: every tile returns a self-contained document that renders with no MCP App host.
//   node check-standalone.mjs                    -> http://127.0.0.1:3030/mcp
//   node check-standalone.mjs https://host/mcp
// Needs playwright for the browser part (`npm i -g playwright` or a project install); without it only the
// document checks run. Chromium comes from playwright's own download or PLAYWRIGHT_CHROMIUM=/path/to/chromium.
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { loadPlaywright, launchBrowser } from './browser-find.mjs';
import { loadTiles } from './server.mjs';
import { toolSource } from './lib/ui.mjs';
import { loadEngine } from './r/compare-lib.mjs';

const url = process.argv[2] ?? 'http://127.0.0.1:3030/mcp';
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

// One sensible call per tile against testdata/class_demo.csv (48 rows: id, age, sex, height, weight).
const ARGS = {
  data_table: {},
  distribution: { columns: ['height', 'sex'] },
  fit_y_by_x: { y: 'weight', x: 'height' },
  graph_builder: { x: 'height', y: 'weight', overlay: 'sex' },
  multivariate: { columns: ['age', 'height', 'weight'] },
  principal_components: { columns: ['age', 'height', 'weight'] },
  hierarchical_cluster: { columns: ['age', 'height', 'weight'], k: 3 },
  matched_pairs: { y1: 'height', y2: 'weight', options: ['bland_altman', 'passing_bablok', 'deming', 'scatter'] },
};
// A tile whose default export carries `standalone: { args, csv?, filter?, n? }` supplies its own call instead: args for the
// call, an optional CSV of its own (when the students table has no suitable columns), the filter for the in-document
// rerun (default height >= 150 on the class_demo table) and a function n(sc) that reads the row count back out of the result.

// playwright: from this folder, the current folder, PLAYWRIGHT_MODULE=<dir>, or npm's global root.
const playwright = loadPlaywright();
const dir = mkdtempSync(join(tmpdir(), 'stemleaf-standalone-'));
let browser = null;
try {
  const tiles = await loadTiles();
  const csv = readFileSync(join(here, 'testdata', 'class_demo.csv'), 'utf8');
  const loaded = await callTool('load_table', { content: csv, name: 'class_demo' });
  const dataset = loaded.structuredContent?.id;
  check('load_table loads testdata/class_demo.csv', !!dataset);
  if (playwright) {
    const executablePath = process.env.PLAYWRIGHT_CHROMIUM || undefined;
    browser = await launchBrowser(playwright);
  } else console.log('NOTE  playwright not found: skipping the browser render checks');
  for (const t of tiles) {
    const sa = t.standalone ?? { args: ARGS[t.name] ?? {} };
    let tileDataset = dataset, total = 48;
    if (sa.csv) {
      const l = await callTool('load_table', { content: sa.csv, name: `sa_${t.name}` });
      tileDataset = l.structuredContent?.id; total = l.structuredContent?.nrow ?? total;
      check(`${t.name} loads its own standalone table`, !!tileDataset, `${total} rows`);
      if (!tileDataset) continue;
    }
    const args = sa.args ?? {};
    const r = await callTool(t.name, { dataset: tileDataset, filename: `sa_${t.name}`, html: true, ...args });
    const doc = r.content?.[0]?.text ?? '';
    const okDoc = !r.isError && doc.startsWith('<!DOCTYPE html>') && doc.includes('window.__STEMLEAF_STANDALONE') && !doc.includes('window.__mcpExtApps = {') && doc.includes('window.StemleafKit');
    check(`${t.name} html=true returns a standalone document without the ext-apps client`, okDoc, `${(doc.length / 1024).toFixed(0)} KB, structuredContent._html=${r.structuredContent?._html}`);
    check(`${t.name} html=true keeps the summary and the saved spec in structuredContent`, typeof r.structuredContent?.summary === 'string' && typeof r.structuredContent?._spec_hex === 'string');
    // The table and the tool travel with the document.
    const embeds = doc.includes('window.__STEMLEAF_TOOL = {') && doc.includes('const StemleafR') && /"data":\{"id":"ds_\d+"/.test(doc);
    check(`${t.name} html=true embeds the table and the tool for in-document reruns`, embeds);
    if (embeds) {
      // Rerun the tool the way the saved document does: JavaScript R layer, filtered table, no server. A tile whose
      // ops are not ported yet is a NOTE (the document shows the "ask Claude" notice instead), not a failure.
      const SA = JSON.parse(doc.match(/window\.__STEMLEAF_STANDALONE = (\{.*?\});\n/s)[1]);
      const R = loadEngine();
      const win = {}; new Function('window', toolSource(t.name))(win); const T = win.__STEMLEAF_TOOL;
      const filter = sa.filter ?? [{ column: 'height', min: 150 }];
      const ds = R.data.applyFilter(SA.data, filter);
      let local = null, err = null;
      try { local = await T.run({ ...args, filter }, { ds, runR: R.runR, columnsOf: R.data.columnsOf, log() {} }); } catch (e) { err = e; }
      if (err && /without the server/.test(err.message)) console.log(`NOTE  ${t.name}: in-document rerun not available yet (${err.message.replace(/^.*?: /, '')})`);
      else {
        const sc = local?.structuredContent ?? {};
        const n = sa.n ? sa.n(sc) : t.name === 'distribution' ? sc.reports?.[0]?.summary?.n : t.name === 'data_table' ? sc.nrow : (sc.n ?? sc.nrow ?? sc.observations);
        check(`${t.name} reruns inside the document with a Data Filter (JavaScript R layer)`, !err && ds.nrow > 0 && ds.nrow < total && (n == null || n === ds.nrow), err ? err.message : `${ds.nrow} of ${total} rows${n == null ? '' : `, n=${n}`}`);
      }
    }
    if (!browser || !okDoc) continue;
    const file = join(dir, `${t.name}.html`);
    writeFileSync(file, doc);
    const page = await browser.newPage({ viewport: { width: 1100, height: 800 } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e.message || e)));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto(pathToFileURL(file).href);
    let drawn = false;
    try { await page.waitForFunction(() => { const root = document.getElementById('root'); return !!root && root.children.length > 0 && !/Loading…$/.test(document.getElementById('status')?.textContent ?? ''); }, null, { timeout: 15000 }); drawn = true; } catch { drawn = false; }
    const status = await page.evaluate(() => document.getElementById('status')?.textContent ?? '');
    const svgs = await page.evaluate(() => document.querySelectorAll('svg').length);
    const tables = await page.evaluate(() => document.querySelectorAll('table').length);
    check(`${t.name} standalone document renders in a browser with no host`, drawn && errors.length === 0, `status="${status.slice(0, 70)}" svg=${svgs} tables=${tables}${errors.length ? ' errors: ' + errors.join(' | ').slice(0, 200) : ''}`);
    await page.close();
  }
} catch (e) {
  check(`request to ${url}`, false, e.message);
} finally {
  if (browser) await browser.close();
  rmSync(dir, { recursive: true, force: true });
}
console.log(failures === 0 ? '\nAll standalone checks passed.' : `\n${failures} standalone check(s) failed.`);
process.exitCode = failures === 0 ? 0 : 1;
