// Harvests the labels the tiles actually print: table headers, key-value labels and outline titles.
//   node scripts/harvest-labels.mjs [http://127.0.0.1:3030/mcp] [--out labels.json] [--json]
// Each tile is called with html=true on synthetic tables (testdata/*.csv plus two seeded tables made here) under a set of
// option combinations that turns on as many report nodes as one table allows; the saved document is rendered in headless
// Chromium and the text of every table header (thead th), key-value or row header (tbody th) and outline title is
// collected (plus the first-column text cells of statistical tables as row labels). Labels that are only a column name or a level of the loaded tables are dropped as data, numbers are dropped.
// Used by check-x-glossary.mjs (import { harvestLabels }) and as a command it prints the distinct labels per kind.
// Needs playwright (project install, PLAYWRIGHT_MODULE=<dir>, or npm's global root) and Chromium (playwright's own
// download, or PLAYWRIGHT_CHROMIUM=/path/to/chrome).
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import { loadTiles } from '../server.mjs';
import { loadPlaywright, launchBrowser } from '../browser-find.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');

export { loadPlaywright };

// ------------------------------------------------------------------ seeded synthetic tables
function mulberry32(a) { return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function normal(rnd) { return Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd()); }
/** A balanced gauge study: 10 parts, 3 operators, 3 replicates. */
export function gaugeCsv() {
  const rnd = mulberry32(20261109); const rows = ['part,operator,rep,value,ref'];
  const partEff = Array.from({ length: 10 }, () => 3 * normal(rnd)); const opEff = [0, 0.3, -0.2];
  for (let p = 0; p < 10; p++) for (let o = 0; o < 3; o++) for (let r = 1; r <= 3; r++) rows.push(`P${p + 1},Op${o + 1},${r},${(50 + partEff[p] + opEff[o] + 0.5 * normal(rnd)).toFixed(3)},${(50 + partEff[p]).toFixed(2)}`);
  return rows.join('\n');
}
/** Time to event with a treatment arm, an age covariate and about 30 percent censoring. */
export function survivalCsv() {
  const rnd = mulberry32(20261110); const rows = ['id,months,status,arm,age'];
  for (let i = 1; i <= 80; i++) {
    const arm = i % 2 ? 'control' : 'treated'; const age = Math.round(45 + 15 * rnd());
    const t = -Math.log(1 - rnd()) * (arm === 'control' ? 14 : 24) * Math.exp(-0.01 * (age - 55)); const c = 6 + 40 * rnd();
    rows.push(`${i},${Math.min(t, c).toFixed(2)},${t <= c ? 'event' : 'censored'},${arm},${age}`);
  }
  return rows.join('\n');
}
/** demo_assay.csv plus a `call` column (the classifier score cut at 0.5) for the predicted-column report. */
function assayCallCsv() {
  const lines = readCsv('demo_assay.csv').split(/\r?\n/).filter(Boolean); const k = lines[0].split(',').indexOf('classifier_score');
  return [lines[0] + ',call'].concat(lines.slice(1).map((l) => `${l},${Number(l.split(',')[k]) >= 0.5 ? 'positive' : 'negative'}`)).join('\n');
}
function readCsv(name) { return readFileSync(join(root, 'testdata', name), 'utf8'); }

const CONT_OPT = ['fit_normal', 'fit_lognormal', 'fit_exponential', 'test_mean', 'test_sd', 'ci', 'cdf', 'stem', 'shadowgram', 'nqp', 'quantile_box', 'count_axis', 'prob_axis', 'density_axis', 'show_counts', 'show_percents'];
const NOM_OPT = ['test_probs', 'ci', 'mosaic', 'order_count', 'show_counts', 'show_percents'];
/** The demo gene sets (testdata/enrichment_demo_sets.gmt) as inline sets for the enrichment tool. */
export function gmtSets() {
  return readCsv('enrichment_demo_sets.gmt').split(/\r?\n/).filter(Boolean).map((l) => { const [name, description, ...members] = l.split('\t'); return { name, description, members }; });
}
export const LOADS = { precision: () => readCsv('precision_demo.csv'), refint: () => readCsv('reference_interval_demo.csv'), stability: () => readCsv('stability_demo.csv'),
  de: () => readCsv('de_demo.csv'), expqc: () => readCsv('expression_qc_demo.csv'), heat: () => readCsv('heatmap_demo.csv'), consensus: () => readCsv('consensus_demo.csv'),
  classifier: () => readCsv('classifier_demo.csv'), classperf: () => readCsv('classification_demo.csv'), enrich: () => readCsv('enrichment_demo.csv'),
  lod: () => readCsv('lod_demo.csv'), linearity: () => readCsv('linearity_demo.csv'), students: () => readCsv('class_demo.csv'), measures: () => readCsv('measures.csv'), assay: () => readCsv('demo_assay.csv'), assaycall: assayCallCsv, gauge: gaugeCsv, survival: survivalCsv };

/** One entry per call: [tile, table, args]. A tile's own `standalone` export is added by harvestLabels. */
export const CONFIGS = [
  ['distribution', 'students', { columns: ['height', 'sex', 'age'], normal_quantile: true, options: { height: CONT_OPT, sex: NOM_OPT, age: ['fit_normal', 'test_mean', 'test_sd'] }, params: { height: { mu0: 150 } } }],
  ['distribution', 'assay', { columns: ['signal', 'truth'], log: true, stack: true }],
  ['fit_y_by_x', 'students', { y: 'weight', x: 'height', options: ['fit_mean', 'fit_line', 'poly2', 'poly3', 'spline', 'orthogonal', 'ellipse95', 'nonpar'] }],
  ['fit_y_by_x', 'students', { y: 'weight', x: 'height', degree: 2, log_x: true }],
  ['fit_y_by_x', 'students', { y: 'height', x: 'sex', options: ['means_sd', 'student', 'tukey', 'unequal_var', 'wilcoxon', 'densities'] }],
  ['fit_y_by_x', 'assay', { y: 'signal', x: 'operator', options: ['means_sd', 'tukey', 'unequal_var', 'wilcoxon', 'densities'] }],
  ['fit_y_by_x', 'assay', { y: 'truth', x: 'qc', options: ['fisher', 'relrisk', 'oddsratio', 'expected', 'deviation', 'cell_chisq'] }],
  ['fit_y_by_x', 'assay', { y: 'subtype', x: 'operator', options: ['expected', 'deviation', 'cell_chisq'] }],
  ['fit_y_by_x', 'assay', { y: 'truth', x: 'signal', y_nominal: true }],
  ['fit_model', 'assay', { y: 'signal', effects: ['operator', 'conc_copies', 'operator*conc_copies'], effect_details: true, vif: true, expanded_estimates: true }],
  ['fit_model', 'assay', { y: 'ct_method_a', macros: [{ type: 'response_surface', factors: ['conc_copies', 'signal'] }], effect_details: true }],
  ['fit_model', 'assay', { y: 'qc', effects: ['ct_method_a'] }],
  ['fit_model', 'students', { y: 'weight', effects: ['height', 'sex'], effect_details: true }],
  ['matched_pairs', 'assay', { y1: 'ct_method_a', y2: 'ct_method_b', options: ['bland_altman', 'ba_percent', 'passing_bablok', 'deming', 'scatter', 'pairs_plot'] }],
  ['variability', 'gauge', { y: 'value', x: ['part', 'operator'], standard: 'ref', options: ['connect_cell_means', 'show_group_means', 'show_grand_mean', 'std_dev_chart', 'points_jittered', 'box_plots', 'variance_components', 'gauge_rr', 'heterogeneity_of_variance'], model: 'crossed', lsl: 40, usl: 60 }],
  ['variability', 'assay', { y: 'signal', x: ['operator', 'day'], options: ['variance_components', 'heterogeneity_of_variance', 'std_dev_chart'] }],
  ['control_chart', 'assay', { y: 'signal', chart: 'imr', tests: [1, 2, 3, 4, 5, 6, 7, 8], capability: true, lsl: 0, usl: 3, target: 1 }],
  ['control_chart', 'assay', { y: 'ct_method_a', subgroup: 'day', chart: 'xbar_r', capability: true, usl: 40 }],
  ['control_chart', 'assay', { y: 'ct_method_a', chart: 'levey_jennings', baseline: 20 }],
  ['control_chart', 'assay', { y: 'ct_method_a', chart: 'ewma' }],
  ['control_chart', 'assay', { y: 'ct_method_a', chart: 'cusum' }],
  ['control_chart', 'assay', { y: 'conc_copies', subgroup: 'day', chart: 'c' }],
  ['diagnostic', 'assay', { truth: 'truth', positive: 'positive', score: ['classifier_score', 'signal'], by: 'operator', calibration: true, prevalence: 0.2 }],
  ['diagnostic', 'assaycall', { truth: 'truth', positive: 'positive', predicted: ['call'] }],
  ['response_screening', 'measures', { x: 'group', y_pattern: '^gene_', test: 'anova' }],
  ['response_screening', 'measures', { x: 'qc', y_pattern: '^gene_', test: 'welch' }],
  ['response_screening', 'measures', { x: 'score', y_pattern: '^gene_' }],
  ['dose_response', 'assay', { x: 'conc_copies', y: 'signal', models: ['logistic4', 'logistic5', 'logistic3', 'michaelis_menten', 'gompertz3'], inverse_prediction: [1.5], group: 'qc' }],
  ['dose_response', 'assay', { x: 'conc_copies', y: 'ct_method_a', model: 'linear_log' }],
  ['survival', 'survival', { time: 'months', event: 'status', event_value: 'event', group: 'arm', km_table: true, time_points: [6, 12, 24], hazard: true, cox: true, covariates: ['age'] }],
  ['multivariate', 'measures', { columns: ['gene_a', 'gene_b', 'gene_c', 'gene_d', 'score'], options: ['correlations', 'covariance', 'pairwise', 'nonparametric', 'inverse', 'partial', 'simple', 'scatterplot', 'colormap', 'outliers', 'jackknife', 'reliability'] }],
  ['principal_components', 'measures', { columns: ['gene_a', 'gene_b', 'gene_c', 'gene_d', 'score'], show: ['scree', 'vectors', 'biplot', 'outliers'], color_by: 'group' }],
  ['hierarchical_cluster', 'measures', { columns: ['gene_a', 'gene_b', 'gene_c', 'gene_d', 'score'], k: 3 }],
  ['graph_builder', 'students', { x: 'height', y: 'weight', overlay: 'sex', element: 'points+smoother+fit+caption' }],
  ['graph_builder', 'students', { x: 'sex', y: 'weight', element: 'bar+box' }],
  ['fit_y_by_x', 'students', { y: 'height', x: 'sex', equivalence_margin: 1, options: ['student', 'tukey'] }],
  ['fit_y_by_x', 'assay', { y: 'signal', x: 'operator', equivalence_margin: 0.3 }],
  ['fit_y_by_x', 'students', { y: 'weight', x: 'height', options: ['fit_line', 'poly2'] }],
  ['matched_pairs', 'assay', { y1: 'ct_method_a', y2: 'ct_method_b', equivalence_margin: 1 }],
  ['tabulate', 'students', { row_groups: ['sex'], analysis: ['height', 'weight'], statistics: ['n', 'mean', 'std_dev', 'std_err', 'min', 'max', 'median', 'sum', 'range', 'cv', 'q25', 'q75', 'geomean', 'n_missing'], all_rows: true }],
  ['tabulate', 'students', { row_groups: ['sex'], column_groups: ['age'], statistics: ['n', 'pct_total', 'col_pct', 'row_pct'], all_columns: true }],
  ['sample_size', 'students', { calc: 'mean2', solve: 'n', delta: 5, sd: 10 }],
  ['sample_size', 'students', { calc: 'anova', solve: 'power', n: 12, k: 4, delta: 3, sd: 5 }],
  ['sample_size', 'students', { calc: 'prop2', solve: 'n', p1: 0.5, p2: 0.3, ratio: 2 }],
  ['sample_size', 'students', { calc: 'tost', solve: 'n', margin: 2, sd: 5, delta: 0 }],
  ['sample_size', 'students', { calc: 'diag_ci', p: 0.9, halfwidth: 0.05, prevalence: 0.2 }],
  ['sample_size', 'students', { calc: 'diag_test', solve: 'n', p0: 0.8, p1: 0.9 }],
  ['sample_size', 'students', { calc: 'sd_ci', halfwidth: 0.2 }],
  ['sample_size', 'students', { calc: 'corr', solve: 'n', rho: 0.4 }],
  ['sample_size', 'students', { calc: 'paired', solve: 'n', delta: 2, sd: 4 }],
  ['limit_of_detection', 'lod', { mode: 'classical', y: 'result', type: 'type', blank_level: 'blank', sample: 'sample', lot: 'lot', filter: [{ column: 'study', in: ['classical'] }] }],
  ['limit_of_detection', 'lod', { mode: 'probit', conc: 'conc', detected: 'detected', detected_level: 'detected', filter: [{ column: 'study', in: ['probit'] }] }],
  ['limit_of_detection', 'lod', { mode: 'loq', conc: 'conc', y: 'result', assigned: 'assigned', bias_goal: 20, filter: [{ column: 'study', in: ['loq'] }] }],
  ['linearity', 'linearity', { x: 'assigned', y: 'measured', allowable_pct: 5, goal_cv: 3 }],
  ['linearity', 'linearity', { x: 'assigned', y: 'measured', by: 'analyte', weighted: true }],
  ['precision', 'precision', { y: 'result', sample: 'sample', day: 'day', run: 'run', claim_repeatability_cv: 5, claim_within_lab_cv: 8 }],
  ['reference_interval', 'refint', { y: 'creatinine_mg_dl', by: 'sex', transform: 'boxcox', boot: 50, verify_lower: 0.5, verify_upper: 1.2 }],
  ['reference_interval', 'refint', { y: 'alt_u_l', transform: 'log', boot: 50 }],
  ['stability', 'stability', { time: 'month', y: 'potency', lot: 'lot', lower: 90, drift_pct: 5 }],
  ['stability', 'stability', { time: 'month', y: 'potency', lot: 'lot', lower: 90, log: true, model: 'separate' }],
  ['partition', 'students', { y: 'weight', x: ['age', 'sex', 'height'], grow: 3, min_split: 4 }],
  ['partition', 'assay', { y: 'truth', x: ['signal', 'ct_method_a', 'operator'], grow: 3, min_split: 4 }],
  ['expression_qc', 'expqc', { class: 'class', batch: 'batch', sample: 'sample', feature_pattern: 'G*' }],
  ['differential_expression', 'de', { class: 'class', feature_pattern: 'gene_*', blocks: ['batch'], covariates: ['age'], contrasts: 'pairs', trend: true }],
  ['differential_expression', 'de', { class: 'class', feature_pattern: 'gene_*', contrasts: 'rest', method: 'ordinary' }],
  ['heatmap', 'heat', { feature_pattern: 'gene_', annotations: ['class', 'batch'], k_cols: 3, k_rows: 3 }],
  ['consensus_cluster', 'consensus', { feature_pattern: 'gene_', compare: ['class', 'batch'], k_max: 4, resamples: 30, seed: 5 }],
  ['classifier', 'classifier', { class: 'class', feature_pattern: 'G', method: 'centroids', folds: 3, select: 'f', n_select: 60 }],
  ['classifier', 'classifier', { class: 'class', feature_pattern: 'G', method: 'knn', folds: 3, select: 'variance', n_select: 40 }],
  ['classification_performance', 'classperf', { truth: 'truth', call: 'call', sample: 'sample_id', run: 'run', prob_prefix: 'p_', n_boot: 100, criterion_measure: 'ppa', criterion_min: 0.9 }],
  ['enrichment', 'enrich', { feature: 'feature', stat: 'stat', method: 'preranked', permutations: 100, seed: 3, min_size: 5, sets: 'GMT' }],
  ['enrichment', 'enrich', { feature: 'feature', method: 'ora', flag: 'significant', flag_values: ['yes'], min_size: 5, sets: 'GMT' }],
  ['data_table', 'students', {}],
  ['doe', 'assay', { mode: 'design', factors: [{ name: 'Temp', low: 55, high: 65 }, { name: 'pH', low: 6, high: 8 }, { name: 'Mg', low: 1, high: 3 }, { name: 'Time', low: 10, high: 40 }], responses: [{ name: 'Yield', goal: 'maximize' }], design: 'fractional', center_points: 2 }],
  ['doe', 'assay', { mode: 'evaluate', factors: [{ name: 'Temp', low: 55, high: 65 }, { name: 'pH', low: 6, high: 8 }, { name: 'Mg', low: 1, high: 3 }], design: 'd_optimal', runs: 12 }],
  ['stemleaf', 'assay', {}],
];

// ------------------------------------------------------------------ in-page collection
/** Runs in the browser: label texts by kind, each with whether it came from a header inside a table whose body is data. */
function collectInPage(resolveGlossary) {
  const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  const out = [];
  document.querySelectorAll('table th').forEach((th) => {
    const text = clean(th.textContent); if (!text) return;
    const inHead = !!th.closest('thead');
    const tbl = th.closest('table');
    out.push({ text, kind: inHead ? 'head' : (tbl.classList.contains('sl-kv') ? 'kv' : 'rowhead'), term: resolveGlossary && window.StemleafKit.glossary ? (window.StemleafKit.glossary.lookup(text) || {}).id || null : undefined });
  });
  // First-column text cells of statistical tables are row labels too (Sensitivity, Cpk, ...); data tables are skipped.
  document.querySelectorAll('table.sl-table:not(.sl-datatable) tbody tr > td:first-child:not(.num)').forEach((td) => {
    const text = clean(td.textContent); if (!text || text.length > 60) return;
    out.push({ text, kind: 'rowlabel', term: resolveGlossary && window.StemleafKit.glossary ? (window.StemleafKit.glossary.lookup(text) || {}).id || null : undefined });
  });
  document.querySelectorAll('.sl-title').forEach((el) => {
    const text = clean(el.textContent); if (!text) return;
    out.push({ text, kind: 'title', term: resolveGlossary && window.StemleafKit.glossary ? (window.StemleafKit.glossary.lookup(text) || {}).id || null : undefined });
  });
  return out;
}

const isNumberish = (s) => /^[-+\d.,%:\s]+$/.test(s) || /^\d+(\.\d+)?(e[-+]?\d+)?$/i.test(s);
/** A label made only of data names: interaction terms (a*b), comparisons (a vs b), levels in brackets (a[b]). */
const isComposite = (s, words) => { const parts = s.split(/\s*(?:\*|\bvs\b|\\|:)\s*/i).map((x) => x.replace(/\[.*?\]/g, '').replace(/[()]/g, '').trim().toLowerCase()).filter(Boolean); return parts.length > 1 && parts.every((x) => words.has(x)); };

/**
 * Calls every configured tile through the server at `url`, renders its saved document and returns
 * { docs: [{ tile, table, label, ok, error?, items: [{ text, kind, term }] }], dataWords: Set<string> }.
 * Items whose text is a column name or level of the loaded tables, or a number, are marked data: true.
 */
export async function harvestLabels({ url = 'http://127.0.0.1:3030/mcp', resolve = false, log = () => {}, extraPage } = {}) {
  let id = 0;
  async function rpc(method, params = {}) {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) });
    const body = await res.text();
    const line = body.split('\n').map((l) => l.replace(/^data: /, '').trim()).filter((l) => l.startsWith('{')).pop();
    if (!line) throw new Error(`no JSON in response (HTTP ${res.status}): ${body.slice(0, 200)}`);
    const msg = JSON.parse(line); if (msg.error) throw new Error(`${method} -> ${JSON.stringify(msg.error)}`); return msg.result;
  }
  const callTool = (name, args) => rpc('tools/call', { name, arguments: args });
  const playwright = loadPlaywright();
  if (!playwright) throw new Error('playwright not found (project install, PLAYWRIGHT_MODULE=<dir>, or npm global root)');
  const tiles = await loadTiles();
  const browser = await launchBrowser(playwright);
  const dir = mkdtempSync(join(tmpdir(), 'stemleaf-labels-'));
  const dataWords = new Set(); const docs = [];
  const ids = {};
  try {
    const plan = CONFIGS.map(([tile, table, args]) => ({ tile, table, args, label: JSON.stringify(args).slice(0, 80) }));
    for (const t of tiles) if (t.standalone) plan.push({ tile: t.name, table: `own:${t.name}`, args: t.standalone.args ?? {}, csv: t.standalone.csv, label: 'standalone export' });
    for (const p of plan) {
      let csv = p.csv; if (!csv) csv = LOADS[p.table]?.() ?? (p.table.startsWith('own:') ? LOADS.students() : null);
      if (!csv) { docs.push({ tile: p.tile, table: p.table, label: p.label, ok: false, error: 'no table', items: [] }); continue; }
      const key = p.table;
      const strs = (v) => { if (typeof v === 'string') dataWords.add(v.toLowerCase()); else if (v && typeof v === 'object') Object.values(v).forEach(strs); };
      strs(p.args);
      if (!ids[key]) {
        const l = await callTool('load_table', { content: csv, name: `labels_${key}`.replace(/[^\w]/g, '_') });
        ids[key] = l.structuredContent?.id;
        const rows = csv.split(/\r?\n/).filter(Boolean).map((r) => r.split(','));
        rows[0].forEach((c) => dataWords.add(c.toLowerCase()));
        for (const r of rows.slice(1)) r.forEach((v) => { if (isNaN(Number(v))) dataWords.add(v.toLowerCase()); });
      }
      let doc = '', err = null;
      try {
        const args = p.args && p.args.sets === 'GMT' ? { ...p.args, sets: gmtSets() } : p.args;
        const r = await callTool(p.tile, { ...(p.tile === 'stemleaf' ? {} : { dataset: ids[key] }), filename: `labels_${p.tile}`, html: true, ...args });
        if (r.isError) err = r.content?.[0]?.text ?? 'error'; else doc = r.content?.[0]?.text ?? '';
        if (!err && !doc.startsWith('<!DOCTYPE html>')) err = 'not a document: ' + doc.slice(0, 120);
      } catch (e) { err = e.message; }
      if (err) { docs.push({ tile: p.tile, table: p.table, label: p.label, ok: false, error: err.slice(0, 200), items: [] }); log(`SKIP ${p.tile} ${p.label}: ${err.slice(0, 120)}`); continue; }
      const file = join(dir, `${p.tile}-${docs.length}.html`); writeFileSync(file, doc);
      const page = await browser.newPage({ viewport: { width: 1100, height: 800 } });
      const errors = []; page.on('pageerror', (e) => errors.push(String(e.message || e)));
      await page.goto(pathToFileURL(file).href);
      let drawn = true;
      try { await page.waitForFunction(() => { const r = document.getElementById('root'); return !!r && r.children.length > 0 && !/Loading…$/.test(document.getElementById('status')?.textContent ?? ''); }, null, { timeout: 15000 }); } catch { drawn = false; }
      await page.waitForTimeout(250);
      let items = drawn ? await page.evaluate(collectInPage, resolve) : [];
      if (drawn && page.frames().length > 1) {
        // A document that hosts reports in frames (Workbench): wait for them to draw, then collect inside each.
        const until = Date.now() + 25000;
        const frameReady = (f) => f.evaluate(() => { const r = document.getElementById('root'); return !!document.querySelector('.sl-report') || (!!r && r.children.length > 0 && !/Loading/.test(document.getElementById('status')?.textContent ?? '')); }).catch(() => false);
        while (Date.now() < until) { const fs = page.frames().slice(1); const ok = await Promise.all(fs.map(frameReady)); if (fs.length && ok.every(Boolean)) break; await page.waitForTimeout(500); }
        await page.waitForTimeout(600);
        for (const f of page.frames().slice(1)) { try { items = items.concat(await f.evaluate(collectInPage, resolve)); } catch { /* frame gone */ } }
      }
      const extra = drawn && extraPage ? await extraPage(page) : undefined;
      await page.close();
      docs.push({ tile: p.tile, table: p.table, label: p.label, ok: drawn && !errors.length, error: errors[0], items: items.map((i) => ({ ...i, data: isNumberish(i.text) || dataWords.has(i.text.toLowerCase()) || isComposite(i.text, dataWords) })), extra });
      log(`${drawn ? 'ok  ' : 'FAIL'} ${p.tile} ${p.label} -> ${items.length} labels${errors.length ? ' (page errors: ' + errors[0].slice(0, 80) + ')' : ''}`);
    }
  } finally { await browser.close(); rmSync(dir, { recursive: true, force: true }); }
  return { docs, dataWords };
}

/** Distinct labels: Map text -> { kinds:Set, tiles:Set, count, data } over the harvested documents. */
export function distinctLabels(docs) {
  const m = new Map();
  for (const d of docs) for (const i of d.items) {
    const e = m.get(i.text) ?? { text: i.text, kinds: new Set(), tiles: new Set(), count: 0, data: true, term: null };
    e.kinds.add(i.kind); e.tiles.add(d.tile); e.count++; if (!i.data) e.data = false; if (i.term) e.term = i.term; m.set(i.text, e);
  }
  return m;
}

// ------------------------------------------------------------------ command line
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2);
  const url = args.find((a) => /^https?:/.test(a)) ?? 'http://127.0.0.1:3030/mcp';
  const outAt = args.indexOf('--out');
  const { docs } = await harvestLabels({ url, log: (m) => console.error(m) });
  const labels = [...distinctLabels(docs).values()].filter((e) => !e.data).sort((a, b) => a.text.localeCompare(b.text));
  const rows = labels.map((e) => ({ label: e.text, kinds: [...e.kinds].sort(), tiles: [...e.tiles].sort(), count: e.count }));
  if (outAt > 0) { writeFileSync(args[outAt + 1], JSON.stringify({ harvested_from: url, documents: docs.length, skipped: docs.filter((d) => !d.ok).map((d) => `${d.tile} ${d.label}: ${d.error}`), labels: rows }, null, 1)); console.error(`wrote ${args[outAt + 1]}`); }
  if (args.includes('--json')) console.log(JSON.stringify(rows, null, 1));
  else for (const r of rows) console.log(`${r.label}\t${r.kinds.join(',')}\t${r.tiles.join(',')}`);
  console.error(`${docs.length} documents (${docs.filter((d) => !d.ok).length} not ok), ${rows.length} distinct non-data labels`);
}
