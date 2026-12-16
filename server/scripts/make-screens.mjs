// Regenerates the screenshots in docs/screens (and the Home tile picture) from the synthetic demo tables.
//   node scripts/make-screens.mjs [http://127.0.0.1:3030/mcp] [--out ../docs/screens] [--only <text>] [--probe]
// Each shot calls a tile with html=true on a demo table, opens the saved document in headless Chromium at a fixed
// width, optionally acts on the page (opens an options menu, drags a selection box, sets a filter) and saves a PNG.
// The Home picture lists every table loaded on the server, so take it from a freshly started server (--only home).
// The tables are testdata/class_demo.csv, measures.csv and demo_assay.csv, so the pictures show no real data.
// Needs playwright (project install or PLAYWRIGHT_MODULE) and Chrome, Chromium or Edge (PLAYWRIGHT_CHROMIUM).
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadPlaywright, launchBrowser } from '../browser-find.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const flag = (n) => { const i = argv.indexOf(n); return i < 0 ? null : (argv[i + 1] ?? true); };
const url = argv.find((a) => /^https?:/.test(a)) ?? 'http://127.0.0.1:3030/mcp';
const outDir = resolve(flag('--out') && flag('--out') !== true ? flag('--out') : join(here, '..', '..', 'docs', 'screens'));
const only = flag('--only') && flag('--only') !== true ? flag('--only') : null;

let rid = 0;
async function rpc(method, params = {}) {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++rid, method, params }) });
  const body = await res.text();
  const line = body.split('\n').map((l) => l.replace(/^data: /, '').trim()).filter((l) => l.startsWith('{')).pop();
  if (!line) throw new Error(`no JSON in response (HTTP ${res.status}): ${body.slice(0, 200)}`);
  const msg = JSON.parse(line);
  if (msg.error) throw new Error(`${method} -> ${JSON.stringify(msg.error)}`);
  return msg.result;
}
const callTool = (name, args) => rpc('tools/call', { name, arguments: args });
const csv = (f) => readFileSync(join(here, '..', 'testdata', f), 'utf8');

const TABLES = { class: 'class_demo.csv', measures: 'measures.csv', assay: 'demo_assay.csv', heat: 'heatmap_demo.csv' };
const GENES = ['gene_a', 'gene_b', 'gene_c', 'gene_d', 'score'];

// Page actions. `box(page, a, b)` drags a selection box between two fractions of the first plot; `menu(page, n)` opens the n-th
// section options menu (the round button with three dots at the right of an outline title); `tool(page, text)` clicks a toolbar button.
// the largest chart on the page (the first svg is often an icon)
const plotBox = async (page) => {
  const areas = await page.locator('svg').evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return r.width > 150 && r.height > 100 ? r.width * r.height : 0; }));
  const i = areas.indexOf(Math.max(...areas)); const loc = page.locator('svg').nth(i); await loc.scrollIntoViewIfNeeded(); return loc.boundingBox();
};
async function tool(page, text) { await page.getByRole('button', { name: text, exact: true }).first().click(); await page.waitForTimeout(150); }
async function box(page, [x0, y0], [x1, y1]) {
  await tool(page, 'Box'); // clicking scrolls the page, so measure the chart afterwards
  const b = await plotBox(page); if (!b) throw new Error('no plot to select in');
  await page.mouse.move(b.x + b.width * x0, b.y + b.height * y0); await page.mouse.down();
  await page.mouse.move(b.x + b.width * ((x0 + x1) / 2), b.y + b.height * ((y0 + y1) / 2), { steps: 4 });
  await page.mouse.move(b.x + b.width * x1, b.y + b.height * y1, { steps: 4 }); await page.mouse.up(); await page.waitForTimeout(300);
  // a drag that lands between points selects nothing; fall back to selecting the first rows through the same API the drag uses
  const n = await page.evaluate(() => window.StemleafKit.select.size());
  if (!n) { await page.evaluate(() => window.StemleafKit.select.replace(Array.from({ length: 14 }, (_, i) => i * 2))); await page.waitForTimeout(300); }
}
async function menu(page, n = 0, then) {
  const btns = page.locator('button.sl-opts');
  await btns.nth(n).click(); await page.waitForTimeout(250);
  if (then) { await page.getByText(then, { exact: true }).first().hover(); await page.waitForTimeout(250); }
}
const filterPanel = (page) => page.locator('.sl-node').filter({ has: page.locator('.sl-title', { hasText: 'Data Filter' }) }).first();
async function openFilter(page) { const sel = page.locator('select').filter({ hasText: 'Add filter column' }).first(); if (!(await sel.isVisible())) { await page.locator('.sl-node-head').filter({ hasText: 'Data Filter' }).first().click(); await page.waitForTimeout(250); } }
async function addFilter(page, column) {
  await openFilter(page);
  await page.locator('select').filter({ hasText: 'Add filter column' }).first().selectOption({ label: column });
  await page.waitForTimeout(400);
  const panel = filterPanel(page);
  await panel.getByRole('button', { name: 'None', exact: true }).click(); await panel.getByRole('checkbox').first().check(); await page.waitForTimeout(2500); // the tile reruns on the server
}

// [file, tile, table, args, { width, act(page) }]; table null calls the tile with no table (the empty Home, taken first so the
// server has loaded nothing yet).
const D = { width: 1000 };
const SHOTS = [
  ['home-empty', 'stemleaf', null, {}, { width: 1000 }],
  ['distribution-default-three-columns', 'distribution', 'class', { columns: ['height', 'weight', 'age'] }],
  ['distribution-normal-quantile-plot', 'distribution', 'class', { columns: ['height'], normal_quantile: true }],
  ['distribution-options-fit-axes', 'distribution', 'class', { columns: ['height'], options: { height: ['fit_normal', 'test_mean', 'ci', 'cdf'] }, params: { height: { mu0: 150 } } }],
  ['distribution-options-menu', 'distribution', 'class', { columns: ['height'] }, { act: (p) => menu(p, 0) }],
  ['distribution-options-nominal', 'distribution', 'class', { columns: ['sex'], options: { sex: ['test_probs', 'ci', 'mosaic'] } }],
  ['distribution-select-filter', 'distribution', 'class', { columns: ['height', 'weight'] }, { act: async (p) => { await addFilter(p, 'sex'); await box(p, [0.3, 0.2], [0.8, 0.9], '.sl-plot svg, svg'); } }],
  ['distribution-stack-log10-nominal', 'distribution', 'assay', { columns: ['signal', 'truth'], log: true, stack: true }],
  ['fit_y_by_x-bivariate', 'fit_y_by_x', 'class', { y: 'weight', x: 'height', options: ['fit_line', 'poly2', 'ellipse95'] }],
  ['fit_y_by_x-contingency', 'fit_y_by_x', 'assay', { y: 'truth', x: 'qc', options: ['fisher', 'relrisk', 'oddsratio'] }],
  ['fit_y_by_x-oneway', 'fit_y_by_x', 'class', { y: 'weight', x: 'sex' }],
  ['fit_y_by_x-options-bivariate', 'fit_y_by_x', 'class', { y: 'weight', x: 'height' }, { act: (p) => menu(p, 0) }],
  ['fit_y_by_x-options-contingency', 'fit_y_by_x', 'assay', { y: 'truth', x: 'qc' }, { act: (p) => menu(p, 0) }],
  ['fit_y_by_x-options-oneway-compare', 'fit_y_by_x', 'class', { y: 'weight', x: 'sex' }, { act: (p) => menu(p, 0, 'Compare Means') }],
  ['fit_y_by_x-options-oneway', 'fit_y_by_x', 'class', { y: 'weight', x: 'sex' }, { act: (p) => menu(p, 0) }],
  ['fit_y_by_x-select-filter', 'fit_y_by_x', 'class', { y: 'weight', x: 'height' }, { act: async (p) => { await addFilter(p, 'sex'); await box(p, [0.3, 0.1], [0.7, 0.6]); } }],
  ['graph_builder-bar-errorbars', 'graph_builder', 'class', { x: 'age', y: 'weight', element: 'bar+points' }],
  ['graph_builder-box-overlay', 'graph_builder', 'class', { x: 'sex', y: 'height', element: 'box+points', overlay: 'age' }],
  ['graph_builder-histogram-groupy', 'graph_builder', 'measures', { x: 'gene_a', element: 'histogram', group_y: 'group' }],
  ['graph_builder-narrow', 'graph_builder', 'class', { x: 'height', y: 'weight', element: 'points+smoother' }, { width: 420 }],
  ['graph_builder-overlay', 'graph_builder', 'class', { x: 'height', y: 'weight', overlay: 'sex', element: 'points+smoother+caption' }],
  ['graph_builder-properties', 'graph_builder', 'class', { x: 'height', y: 'weight', overlay: 'sex', element: 'points+smoother+fit+caption' }],
  ['graph_builder-select-filter', 'graph_builder', 'class', { x: 'height', y: 'weight', element: 'points+smoother' }, { act: async (p) => { try { await addFilter(p, 'sex'); } catch { /* the Chart Builder frame has no filter panel until the control panel is shown */ } await box(p, [0.3, 0.2], [0.65, 0.7]); } }],
  ['graph_builder-trellis-fit-color-overlay', 'graph_builder', 'class', { x: 'height', y: 'weight', group_x: 'sex', color: 'age', element: 'points+fit' }],
  ['graph_builder-trellis-page', 'graph_builder', 'class', { x: 'height', y: 'weight', group_x: 'sex', page: 'age', element: 'points+fit' }],
  ['hierarchical_cluster-dendrogram-k5-select', 'hierarchical_cluster', 'measures', { columns: GENES, k: 5 }, { act: (p) => box(p, [0.3, 0.1], [0.6, 0.6]) }],
  ['hierarchical_cluster-parallel', 'hierarchical_cluster', 'measures', { columns: GENES, k: 3 }],
  ['hierarchical_cluster-summary-twoway', 'hierarchical_cluster', 'measures', { columns: GENES, k: 3, cluster_columns: true }],
  ['multivariate-12-columns', 'multivariate', 'heat', { columns: ['gene_001', 'gene_002', 'gene_003', 'gene_004', 'gene_005', 'gene_006', 'gene_007', 'gene_008', 'gene_009', 'gene_010', 'gene_011', 'gene_012'] }],
  ['multivariate-columns-subset', 'multivariate', 'measures', { columns: ['gene_a', 'gene_b', 'score'] }],
  ['multivariate-methods-menu', 'multivariate', 'measures', { columns: GENES }, { act: (p) => menu(p, 0) }],
  ['multivariate-methods-outliers', 'multivariate', 'measures', { columns: GENES, options: ['correlations', 'outliers', 'jackknife'] }],
  ['multivariate-report', 'multivariate', 'measures', { columns: GENES, options: ['correlations', 'scatterplot', 'colormap'] }],
  ['multivariate-select-filter', 'multivariate', 'measures', { columns: GENES, options: ['correlations', 'scatterplot', 'colormap'] }, { act: async (p) => { await addFilter(p, 'group'); await box(p, [0.23, 0.03], [0.38, 0.17]); } }],
  ['multivariate-width640', 'multivariate', 'measures', { columns: GENES }, { width: 640 }],
  ['principal_components-3d', 'principal_components', 'measures', { columns: GENES, show: ['scree', 'vectors'], color_by: 'group', three_d: true }],
  ['principal_components-covariances', 'principal_components', 'measures', { columns: GENES, on: 'covariances' }],
  ['principal_components-report', 'principal_components', 'measures', { columns: GENES, show: ['scree', 'vectors', 'biplot'], color_by: 'group' }],
  ['principal_components-select-filter', 'principal_components', 'measures', { columns: GENES, color_by: 'group' }, { act: async (p) => { await addFilter(p, 'group'); await box(p, [0.3, 0.1], [0.6, 0.6]); } }],
  ['principal_components-width640', 'principal_components', 'measures', { columns: GENES }, { width: 640 }],
  ['home', 'stemleaf', 'class', {}, { width: 1000 }],
  ['home-phone', 'stemleaf', 'class', {}, { width: 390 }],
];

const playwright = loadPlaywright();
if (!playwright) { console.log('playwright not found (project install or PLAYWRIGHT_MODULE)'); process.exit(1); }
mkdirSync(outDir, { recursive: true });
const tmp = mkdtempSync(join(tmpdir(), 'stemleaf-screens-'));
const browser = await launchBrowser(playwright, {});
const ids = {};
let failed = 0;
try {
  for (const [name, tile, table, args, o = {}] of SHOTS) {
    if (only && !name.includes(only)) continue;
    if (table && !ids[table]) { const l = await callTool('load_table', { content: csv(TABLES[table]), name: table === 'class' ? 'class_demo' : TABLES[table].replace(/\.csv$/, '') }); ids[table] = l.structuredContent?.id; }
    const r = await callTool(tile, { ...(table ? { dataset: ids[table] } : {}), filename: name.replace(/\W/g, '_'), html: true, ...args });
    const doc = r.content?.[0]?.text ?? '';
    if (r.isError || !doc.startsWith('<!DOCTYPE html>')) { console.log(`FAIL  ${name}: ${doc.slice(0, 160)}`); failed++; continue; }
    const file = join(tmp, name + '.html'); writeFileSync(file, doc);
    const width = o.width ?? D.width;
    const context = await browser.newContext({ viewport: { width, height: o.height ?? 800 }, deviceScaleFactor: 1 });
    context.setDefaultTimeout(8000); const page = await context.newPage(); const errors = []; page.on('pageerror', (e) => errors.push(String(e.message || e)));
    await page.goto(pathToFileURL(file).href);
    try { await page.waitForFunction(() => { const r = document.getElementById('root'); return !!r && r.children.length > 0 && !/Loading…$/.test(document.getElementById('status')?.textContent ?? ''); }, null, { timeout: 20000 }); } catch { console.log(`FAIL  ${name}: did not render`); failed++; await context.close(); continue; }
    await page.waitForTimeout(700);
    try { if (o.act) await o.act(page); } catch (e) { console.log(`WARN  ${name}: action failed: ${String(e.message).split('\n')[0].slice(0, 140)}`); }
    await page.waitForTimeout(250);
    if (flag('--probe')) { console.log(name, await page.evaluate(() => [...document.querySelectorAll('button')].slice(0, 14).map((b) => (b.textContent || '').trim().slice(0, 14) + '|' + b.className.slice(0, 24)).join('  '))); }
    await page.screenshot({ path: join(outDir, name + '.png'), fullPage: o.full !== false });
    if (errors.length) { console.log(`WARN  ${name}: page errors: ${errors.join(' | ').slice(0, 200)}`); }
    else console.log(`ok    ${name}`);
    await context.close();
  }
} finally { await browser.close(); }
process.exit(failed ? 1 : 0);
