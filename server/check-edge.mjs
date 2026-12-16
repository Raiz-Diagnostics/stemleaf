// Degenerate and hostile data: every tile and every table tool against the inputs real laboratory files produce.
//   node check-edge.mjs [url]                      -> http://127.0.0.1:3030/mcp
//   node check-edge.mjs http://127.0.0.1:3202/mcp --only n1,const_y --tile distribution --no-browser --concurrency 4 --errors --json out.json
// For each scenario (one row, constant column, all missing, 300 levels, perfect separation, collinearity, ties, zeros and
// negatives under log options, 1e-300 and 1e300, text numbers, dates, Unicode and hostile names, duplicate names, empty
// strings, padded levels, 100,000 rows by 30 columns, 2,000 columns, ...) a table is loaded and every tile runs on it.
// The standard: a result, or an error message that names the problem. A case FAILS when it
//   crashes or hangs (transport error, Rscript failure, timeout), prints NaN or undefined, prints an R or JavaScript stack
//   trace or an internal message that names no problem, draws a frame with a page error or a render error, or when the
//   JavaScript engine in the saved document and the server disagree about error versus result.
// Exit code 1 on any FAIL. Prints a per-tile summary table and the timing table for the 100,000-row table.
// The saved-document half needs playwright (see check-standalone.mjs for how it is found); without it that half is skipped.
import { writeFileSync, appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import { loadTiles } from './server.mjs';
import { toolSource } from './lib/ui.mjs';

const argv = process.argv.slice(2);
const flag = (n) => argv.includes(`--${n}`);
const opt = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : d; };
const url = argv.find((a) => /^https?:\/\//.test(a)) ?? 'http://127.0.0.1:3030/mcp';
const ONLY = opt('only', '') ? opt('only', '').split(',') : null;
const TILE = opt('tile', '') ? opt('tile', '').split(',') : null;
const CONC = Number(opt('concurrency', '4'));
const JSON_OUT = opt('json', '');
const CALL_TIMEOUT = 150_000;
const SLOW_MS = 10_000;
let id = 0;

async function rpc(method, params = {}, timeout = CALL_TIMEOUT) {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }), signal: AbortSignal.timeout(timeout) });
  const body = await res.text();
  const line = body.split('\n').map((l) => l.replace(/^data: /, '').trim()).filter((l) => l.startsWith('{')).pop();
  if (!line) throw new Error(`no JSON in response (HTTP ${res.status}): ${body.slice(0, 200)}`);
  const msg = JSON.parse(line);
  if (msg.error) throw new Error(`${method} -> ${JSON.stringify(msg.error)}`);
  return msg.result;
}
const callTool = (name, args, timeout) => rpc('tools/call', { name, arguments: args }, timeout);

// ------------------------------------------------------------------------------------------------ data generation
function mulberry32(a) { return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const gauss = (r) => { let u = 0; while (u === 0) u = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r()); };
const r4 = (v) => Math.round(v * 1e4) / 1e4;
const LOGICAL = ['y', 'y2', 'y3', 'x', 'xc', 't', 'e', 'f', 'g', 'b', 's', 'pred', 'cnt', 'ns', 'id'];

/** A well-behaved table with every kind of column the tiles ask for (seeded). Scenarios then damage it. */
function baseColumns(n, seed = 7) {
  const r = mulberry32(seed), c = Object.fromEntries(LOGICAL.map((k) => [k, []]));
  for (let i = 0; i < n; i++) {
    const f = ['A', 'B', 'C'][i % 3], g = i % 4 < 2 ? 'u' : 'v', pos = r() < 0.5;
    const x = r4(10 ** (-2 + (4 * i) / Math.max(1, n - 1)));
    c.f.push(f); c.g.push(g); c.x.push(x);
    c.y.push(r4(1 + 9 / (1 + (x / 3) ** -1.2) + 0.3 * gauss(r) + ({ A: 0, B: 0.5, C: 1 }[f])));
    c.y2.push(r4(0.5 * c.y[i] + gauss(r) * 0.4 + 2)); c.y3.push(r4(gauss(r)));
    c.xc.push(r4(gauss(r) * 3 + 5));
    c.t.push(r4(-Math.log(1 - r()) * 20 + 1)); c.e.push(r() < 0.7 ? 1 : 0);
    c.b.push(pos ? 'pos' : 'neg'); c.s.push(r4(gauss(r) + (pos ? 1.2 : 0)));
    c.pred.push(r() < 0.85 ? (pos ? 'pos' : 'neg') : (pos ? 'neg' : 'pos'));
    c.cnt.push(Math.floor(r() * 6)); c.ns.push(20 + Math.floor(r() * 5));
    c.id.push('S' + String(1 + (i % Math.max(1, Math.ceil(n / 4)))).padStart(3, '0'));
  }
  return c;
}
const setAll = (c, keys, v) => { for (const k of keys) c[k] = c[k].map(() => (typeof v === 'function' ? v() : v)); };
const CONT = ['y', 'y2', 'y3', 'x', 'xc', 't', 's', 'cnt', 'ns'];
const NOMS = ['f', 'g', 'b', 'pred', 'id'];

function quoteCell(v) {
  if (v === null || v === undefined) return '';
  const s = String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
function toCsv(headers, cols, n) {
  const lines = [headers.map(quoteCell).join(',')];
  for (let i = 0; i < n; i++) lines.push(cols.map((c) => quoteCell(c[i])).join(','));
  return lines.join('\n');
}

// Scenarios: { id, desc, n, mut(c, r, n) -> n?, names: {logical: header}, fill: extra columns } -- see run loop for the rest.
const S = [];
const sc = (idv, desc, o = {}) => S.push({ id: idv, desc, n: 24, ...o });
sc('base', 'control: a well-behaved table (every case here must return a result)');
sc('n1', 'one row', { n: 1 });
sc('n2', 'two rows', { n: 2 });
sc('n3', 'three rows', { n: 3 });
sc('const_y', 'constant response columns (y, y2, y3 all 5)', { mut: (c) => setAll(c, ['y', 'y2', 'y3'], 5) });
sc('const_x', 'constant predictor, score and time (x, xc, s, t)', { mut: (c) => setAll(c, ['x', 'xc', 's', 't'], 3) });
sc('missing_y', 'all values of y, y2, y3 missing', { mut: (c) => setAll(c, ['y', 'y2', 'y3'], null) });
sc('missing_x', 'all values of x and xc missing', { mut: (c) => setAll(c, ['x', 'xc'], null) });
sc('missing_f', 'factor f and g all missing', { mut: (c) => setAll(c, ['f', 'g'], null) });
sc('missing_all', 'every cell missing', { mut: (c) => setAll(c, LOGICAL, null) });
sc('missing_half', 'half of every column missing, at random rows', { n: 40, mut: (c, r) => { for (const k of LOGICAL) c[k] = c[k].map((v) => (r() < 0.5 ? null : v)); } });
sc('one_level', 'factors with a single level (f, g, b, pred all one value)', { mut: (c) => { setAll(c, ['f'], 'A'); setAll(c, ['g'], 'u'); setAll(c, ['b', 'pred'], 'pos'); } });
sc('f300', 'factor with 300 levels, two observations each', { n: 600, mut: (c, r, n) => { c.f = c.f.map((_, i) => 'L' + String(Math.floor(i / 2) + 1).padStart(3, '0')); } });
sc('f_singletons', 'factor with 300 levels of one observation each', { n: 300, mut: (c) => { c.f = c.f.map((_, i) => 'L' + String(i + 1).padStart(3, '0')); } });
sc('level_one_obs', 'one level of f has a single observation', { mut: (c) => { c.f = c.f.map((_, i) => (i === 0 ? 'C' : i % 2 ? 'A' : 'B')); } });
sc('separation', 'perfect separation: b and e follow s and x exactly', { n: 30, mut: (c) => { c.s = c.s.map((v, i) => (i % 2 ? 2 + i / 30 : -2 - i / 30)); c.b = c.b.map((_, i) => (i % 2 ? 'pos' : 'neg')); c.pred = c.b.slice(); c.e = c.e.map((_, i) => (i < 15 ? 0 : 1)); c.x = c.x.map((_, i) => i + 1); c.y = c.y.map((_, i) => (i < 15 ? 0 : 1)); } });
sc('collinear', 'perfect collinearity: y2 = 2y + 1, y3 = y + y2, xc = 2x + 3', { mut: (c) => { c.y2 = c.y.map((v) => 2 * v + 1); c.y3 = c.y.map((v, i) => v + c.y2[i]); c.xc = c.x.map((v) => 2 * v + 3); } });
sc('exact_fit', 'zero residual: y = 2x + 1 exactly, y2 = y', { mut: (c) => { c.x = c.x.map((_, i) => i + 1); c.y = c.x.map((v) => 2 * v + 1); c.y2 = c.y.slice(); } });
sc('ties', 'ties everywhere: every numeric column takes the values 1 and 2', { mut: (c, r) => { for (const k of ['y', 'y2', 'y3', 'x', 'xc', 's']) c[k] = c[k].map(() => 1 + (r() < 0.5 ? 1 : 0)); c.t = c.t.map(() => 1 + Math.floor(r() * 3)); } });
sc('group_const', 'every group constant but different (zero within-group variance)', { mut: (c) => { c.y = c.f.map((f) => ({ A: 1, B: 2, C: 3 }[f])); c.y2 = c.g.map((g) => (g === 'u' ? 5 : 6)); } });
sc('zero_neg', 'zeros and negatives in y, y2, x and t (log options must refuse or cope)', { mut: (c, r) => { c.y = c.y.map((v, i) => (i % 4 === 0 ? 0 : i % 4 === 1 ? -v : v)); c.y2 = c.y2.map((v, i) => (i % 3 === 0 ? 0 : -v)); c.x = c.x.map((v, i) => (i % 5 === 0 ? 0 : i % 5 === 1 ? -v : v)); c.t = c.t.map((v, i) => (i % 6 === 0 ? 0 : v)); } });
sc('tiny', 'values of order 1e-300', { mut: (c) => { for (const k of ['y', 'y2', 'y3', 'x', 'xc', 's']) c[k] = c[k].map((v) => (v === 0 ? 1e-300 : Number((v * 1e-300).toPrecision(6)))); c.t = c.t.map((v) => Number((v * 1e-300).toPrecision(6))); } });
sc('huge', 'values of order 1e300', { mut: (c) => { for (const k of ['y', 'y2', 'y3', 'x', 'xc', 's']) c[k] = c[k].map((v) => Number((v * 1e300).toPrecision(6))); c.t = c.t.map((v) => Number((v * 1e300).toPrecision(6))); } });
sc('infinite', 'text that parses to infinity or to no number (1e999, Inf, the word not-a-number) among numbers', { mut: (c) => { c.y[2] = '1e999'; c.y[5] = '-1e999'; c.y2[3] = 'Inf'; c.x[4] = '1e999'; c.y3[1] = 'NaN'; } });
sc('text_ints', 'integers stored as text: codes 1,2,3 for f, zero-padded ids, padded and thousands-separated numbers', { mut: (c) => { c.f = c.f.map((f) => ({ A: 1, B: 2, C: 3 }[f])); c.g = c.g.map((g) => (g === 'u' ? '007' : '008')); c.y = c.y.map((v, i) => (i % 2 ? ` ${v} ` : v >= 1000 ? v : String(v))); c.y2 = c.y2.map((v, i) => (i % 3 === 0 ? `"${(v * 1000).toFixed(1)}"` : v)); c.id = c.id.map((_, i) => String(i + 1).padStart(5, '0')); } });
sc('text_codes_big', 'numeric codes (1..4) used as the factor and as the grouping in every role', { mut: (c) => { c.f = c.f.map((_, i) => (i % 4) + 1); c.g = c.g.map((_, i) => (i % 2) + 1); c.b = c.b.map((v) => (v === 'pos' ? 1 : 0)); c.pred = c.b.slice(); } });
sc('mixed10', 'ten percent of y and y2 are text such as <LOD and n/a', { n: 40, mut: (c) => { for (const k of ['y', 'y2']) c[k] = c[k].map((v, i) => (i % 10 === 3 ? '<LOD' : i % 10 === 7 ? 'n/a' : v)); } });
sc('mixed50', 'half of y and x are text, so they read as nominal', { n: 40, mut: (c) => { for (const k of ['y', 'x']) c[k] = c[k].map((v, i) => (i % 2 ? 'high' : v)); } });
sc('dates', 'dates in t, x, f and id (ISO, US and with time)', { mut: (c) => { c.t = c.t.map((_, i) => `2024-01-${String(1 + (i % 28)).padStart(2, '0')}`); c.x = c.x.map((_, i) => `${1 + (i % 12)}/${1 + (i % 28)}/2024`); c.f = c.f.map((_, i) => `2024-0${1 + (i % 3)}-01 08:30:00`); c.id = c.id.map((_, i) => `2024-02-${String(1 + (i % 28)).padStart(2, '0')}`); } });
sc('unicode', 'Unicode column names and levels (accents, CJK, emoji, right to left)', { names: { y: 'résultat µg/mL', y2: '測定値', y3: 'значение', x: 'концентрация', xc: 'ΔΔCt', t: 'زمن', e: 'événement', f: 'groupe', g: 'Gruppe ß', b: '診断', s: 'score 🧪', pred: 'prédit', cnt: 'compte', ns: 'N total', id: 'ID' }, mut: (c) => { c.f = c.f.map((v) => ({ A: 'témoin', B: '処理', C: 'группа 🧬' }[v])); c.b = c.b.map((v) => (v === 'pos' ? 'positif ✔' : 'négatif')); c.pred = c.pred.map((v) => (v === 'pos' ? 'positif ✔' : 'négatif')); } });
sc('long_names', 'column names of 80 characters (the limit), and 200 characters (over it)', { names: { y: 'y'.repeat(80), y2: 'long_y2_' + 'a'.repeat(72), y3: 'long_y3_' + 'b'.repeat(192), x: 'x'.repeat(200), f: 'factor_' + 'f'.repeat(73) } });
sc('quote_names', 'names with quotes, commas, brackets, braces, backslashes and markup', { names: { y: 'y "quoted"', y2: "it's, y2", y3: 'a[b]c', x: '[x]', xc: 'f(x)', t: '{t}', e: 'ev\\ent', f: 'f,g', g: '<b>g</b>', b: 'b="1"', s: "s'", pred: 'pred; DROP', cnt: 'cnt\ttab', ns: 'ns]]', id: 'id' }, mut: (c) => { c.f = c.f.map((v) => ({ A: 'a,1', B: 'b"2"', C: "c'3" }[v])); } });
sc('dup_names', 'duplicate column names (every name y, f or x twice)', { names: { y: 'y', y2: 'y', y3: 'y', x: 'x', xc: 'x', f: 'f', g: 'f' } });
sc('empty_strings', 'empty strings: 30 percent of f empty, g all empty, id empty', { n: 30, mut: (c, r) => { c.f = c.f.map((v) => (r() < 0.3 ? '' : v)); setAll(c, ['g', 'id'], ''); } });
sc('padded_levels', 'leading and trailing spaces: A, "A ", " A", a are four levels; names with spaces', { names: { y: ' y ', f: ' f' }, mut: (c) => { c.f = c.f.map((_, i) => ['A', 'A ', ' A', 'a'][i % 4]); c.g = c.g.map((_, i) => (i % 2 ? ' u' : 'u ')); } });
sc('binary_y', 'binary response: y and y2 take only the values 0 and 1', { mut: (c, r) => { c.y = c.y.map(() => (r() < 0.5 ? 0 : 1)); c.y2 = c.y.map((v, i) => (i % 5 === 0 ? 1 - v : v)); } });
sc('counts_zero', 'counts all zero (attribute charts) and a sample size column equal to the counts', { mut: (c) => { c.cnt = c.cnt.map(() => 0); c.ns = c.ns.map(() => 20); } });
sc('counts_over', 'counts larger than the sample size (p chart) and negative counts', { mut: (c) => { c.cnt = c.cnt.map((v, i) => (i % 2 ? 30 + v : -v)); } });
sc('missing_pairs', 'y and y2 never present together (no complete pairs)', { n: 20, mut: (c) => { c.y = c.y.map((v, i) => (i % 2 ? null : v)); c.y2 = c.y2.map((v, i) => (i % 2 ? v : null)); } });
sc('sorted_blocks', 'rows sorted by group, last group has one row', { n: 25, mut: (c) => { c.f = c.f.map((_, i) => (i < 12 ? 'A' : i < 24 ? 'B' : 'C')); } });
sc('wide2000', '2,000 columns by 10 rows', { n: 10, wide: 2000 });
sc('big', '100,000 rows by 30 columns (built by concatenating ten copies of a 10,000-row table)', { n: 10000, big: true, filler: 15 });

// ------------------------------------------------------------------------------------------------ the calls
/** Every tile, run with arguments built from the scenario's column names. m(logical) is the loaded name of a logical column. */
function tileCalls(m, o) {
  const cont = o.allCont ?? [m('y'), m('y2'), m('y3'), m('x')];
  const Cs = [];
  const C = (tile, label, args) => Cs.push({ tile, label, args });
  C('data_table', 'default', {});
  C('data_table', 'sorted by y', { sort_by: m('y'), descending: true });
  C('data_table', 'sorted by f', { sort_by: m('f') });
  C('distribution', 'y and f', { columns: [m('y'), m('f')] });
  C('distribution', 'y log', { columns: [m('y')], log: true });
  C('distribution', 'x, t, b', { columns: [m('x'), m('t'), m('b')] });
  C('distribution', 'six mixed columns', { columns: ['y', 'x', 't', 'f', 'b', 'id'].map(m) });
  C('fit_y_by_x', 'y by x', { y: m('y'), x: m('x') });
  C('fit_y_by_x', 'y by x, polynomial, log x', { y: m('y'), x: m('x'), degree: 2, log_x: true, band: true });
  C('fit_y_by_x', 'y by x, log y', { y: m('y'), x: m('x'), log_y: true });
  C('fit_y_by_x', 'y by f (one-way)', { y: m('y'), x: m('f'), options: ['means_tukey', 'welch', 'kruskal', 'levene'].slice(0, 0) });
  C('fit_y_by_x', 'y by f with every option', { y: m('y'), x: m('f'), mean_diamonds: true, box_plots: true, assumptions: true, equivalence_margin: 1 });
  C('fit_y_by_x', 'f by g (contingency)', { y: m('f'), x: m('g') });
  C('fit_y_by_x', 'b by s (logistic)', { y: m('b'), x: m('s') });
  C('fit_y_by_x', 'b by f (contingency, two by three)', { y: m('b'), x: m('f') });
  C('fit_y_by_x', 'y by x as nominal', { y: m('y'), x: m('x'), x_nominal: true });
  C('fit_model', 'y on x and f', { y: m('y'), effects: [m('x'), m('f')] });
  C('fit_model', 'y on x, xc, f with all details', { y: m('y'), effects: [m('x'), m('xc'), m('f')], effect_details: true, vif: true, leverage_plots: true, residual_plots: true, prediction_profiler: true });
  C('fit_model', 'y on f * g', { y: m('y'), effects: [m('f'), m('g')], macros: [{ type: 'full_factorial', factors: [m('f'), m('g')] }] });
  C('fit_model', 'b on s (nominal logistic)', { y: m('b'), effects: [m('s'), m('x')] });
  C('fit_model', 'two responses', { y: [m('y'), m('y2')], effects: [m('f')] });
  C('matched_pairs', 'y and y2', { y1: m('y'), y2: m('y2'), options: ['bland_altman', 'passing_bablok', 'deming', 'scatter'] });
  C('matched_pairs', 'y and y2 by f', { y1: m('y'), y2: m('y2'), by: m('f'), assumptions: true, equivalence_margin: 0.5 });
  C('graph_builder', 'x and y by f', { x: m('x'), y: m('y'), overlay: m('f') });
  C('graph_builder', 'f only (bars)', { x: m('f') });
  C('graph_builder', 'y only (histogram)', { y: m('y') });
  C('graph_builder', 'f by y, box', { x: m('f'), y: m('y'), element: 'box' });
  C('graph_builder', 'x by y wrapped by g', { x: m('x'), y: m('y'), wrap: m('g'), fit_band: true });
  C('variability', 'y by f and g', { y: m('y'), x: [m('f'), m('g')] });
  C('variability', 'y by f with part and operator', { y: m('y'), x: [m('f')], part: m('id'), operator: m('g'), tolerance: 5 });
  C('control_chart', 'individuals', { y: m('y') });
  C('control_chart', 'xbar-r by f', { y: m('y'), subgroup: m('f'), chart: 'xbar_r', capability: true, lsl: 0, usl: 10 });
  C('control_chart', 'xbar-s by id with phases', { y: m('y'), subgroup: m('id'), phase: m('g'), chart: 'xbar_s' });
  C('control_chart', 'levey-jennings', { y: m('y'), chart: 'levey_jennings', baseline: 5 });
  C('control_chart', 'p chart', { y: m('cnt'), sample_size: m('ns'), chart: 'p' });
  C('control_chart', 'c chart', { y: m('cnt'), chart: 'c' });
  C('control_chart', 'u chart', { y: m('cnt'), sample_size: m('ns'), chart: 'u' });
  C('control_chart', 'ewma', { y: m('y'), chart: 'ewma' });
  C('control_chart', 'cusum', { y: m('y'), chart: 'cusum' });
  C('diagnostic', 'b by s', { truth: m('b'), score: m('s') });
  C('diagnostic', 'b by s and y, predicted', { truth: m('b'), score: [m('s'), m('y')], predicted: m('pred'), by: m('g'), compare_curves: true, calibration: true });
  C('diagnostic', 'e by t (numeric truth)', { truth: m('e'), score: m('t') });
  C('response_screening', 'y, y2, y3 by f', { y: [m('y'), m('y2'), m('y3')].slice(0, o.allCont ? 3 : 3).concat(o.allCont ? o.allCont.slice(0, 600) : []), x: m('f') });
  C('response_screening', 'responses by x (correlation), log2', { y: [m('y'), m('y2'), m('y3')], x: m('x'), log2_data: true });
  C('response_screening', 'responses by b (wilcoxon)', { y: [m('y'), m('y2')], x: m('b'), test: 'wilcoxon', robust: true });
  C('dose_response', 'y by x', { x: m('x'), y: m('y') });
  C('dose_response', 'y by x per f, five-parameter', { x: m('x'), y: m('y'), group: m('f'), model: 'logistic5', models: ['logistic4', 'exponential2'], log_x: true });
  C('dose_response', 'michaelis-menten and linear log', { x: m('x'), y: m('y'), model: 'michaelis_menten', models: ['linear_log', 'gompertz3'] });
  C('doe', 'analyze y on x and g', { mode: 'analyze', responses: [{ name: m('y'), goal: 'maximize' }], factors: [{ name: m('xc') }, { name: m('g') }] });
  C('survival', 't, e', { time: m('t'), event: m('e') });
  C('survival', 't, e by f with cox', { time: m('t'), event: m('e'), group: m('f'), covariates: [m('x')], cox: true });
  C('survival', 't, e by g', { time: m('t'), event: m('e'), group: m('g'), hazard: true, ci_type: 'plain' });
  C('multivariate', 'four columns', { columns: cont });
  C('multivariate', 'every option', { columns: cont, options: ['correlations', 'scatterplot', 'covariance', 'pairwise', 'nonparametric', 'inverse', 'partial', 'outliers', 'jackknife', 'reliability'], cluster: true });
  C('principal_components', 'four columns', { columns: cont });
  C('principal_components', 'covariances, all views', { columns: cont, on_covariances: true, show: ['scree', 'vectors', 'biplot', 'outliers'], color_by: m('f') });
  C('hierarchical_cluster', 'ward', { columns: cont, k: 3 });
  C('hierarchical_cluster', 'correlation distance, single linkage', { columns: cont, method: 'single', distance: 'correlation', standardize: false, k: 2 });
  C('limit_of_detection', 'classical', { mode: 'classical', y: m('y'), type: m('g'), blank_level: 'u', sample: m('f') });
  C('limit_of_detection', 'probit', { mode: 'probit', conc: m('x'), detected: m('b'), detected_level: 'pos' });
  C('limit_of_detection', 'loq', { mode: 'loq', y: m('y'), conc: m('x') });
  C('linearity', 'y by x', { x: m('x'), y: m('y') });
  C('linearity', 'y by x by f, weighted', { x: m('x'), y: m('y'), by: m('f'), weighted: true, allowable_pct: 5, max_degree: 3 });
  C('tabulate', 'f by g of y', { row_groups: [m('f')], column_groups: [m('g')], analysis: [m('y')] });
  C('tabulate', 'f, g by nothing, subtotals', { row_groups: [m('f'), m('g')], analysis: [m('y'), m('x')], statistics: ['n', 'mean', 'std_dev', 'median', 'min', 'max'], all_rows: true, subtotals: true, heatmap: 'all' });
  C('tabulate', 'id rows, no analysis column', { row_groups: [m('id')] });
  return Cs;
}
/** Tiles with no table: hostile numbers instead of hostile tables. Run once, not per scenario. */
const FREE_CALLS = [
  ['stemleaf', 'home', {}],
  ['sample_size', 'default', {}],
  ['sample_size', 'delta zero', { calc: 'mean2', delta: 0, sd: 1 }],
  ['sample_size', 'sd zero', { calc: 'mean2', delta: 1, sd: 0 }],
  ['sample_size', 'sd negative', { calc: 'mean2', delta: 1, sd: -2 }],
  ['sample_size', 'alpha one', { calc: 'mean2', delta: 1, sd: 1, alpha: 1 }],
  ['sample_size', 'power one', { calc: 'mean2', delta: 1, sd: 1, power: 1 }],
  ['sample_size', 'power zero', { calc: 'mean2', delta: 1, sd: 1, power: 0 }],
  ['sample_size', 'huge delta', { calc: 'mean2', delta: 1e300, sd: 1 }],
  ['sample_size', 'tiny delta', { calc: 'mean2', delta: 1e-300, sd: 1 }],
  ['sample_size', 'solve power n=1', { calc: 'mean2', solve: 'power', n: 1, delta: 1, sd: 1 }],
  ['sample_size', 'paired, tiny sd', { calc: 'paired', delta: 1, sd: 1e-300 }],
  ['sample_size', 'prop1 p0=p1', { calc: 'prop1', p0: 0.5, p1: 0.5 }],
  ['sample_size', 'prop1 p=0,1', { calc: 'prop1', p0: 0, p1: 1 }],
  ['sample_size', 'prop2 equal', { calc: 'prop2', p1: 0.3, p2: 0.3 }],
  ['sample_size', 'prop2 extremes', { calc: 'prop2', p1: 0, p2: 1, solve: 'power', n: 5 }],
  ['sample_size', 'anova k=1', { calc: 'anova', k: 1, delta: 1, sd: 1 }],
  ['sample_size', 'anova k=1000', { calc: 'anova', k: 1000, delta: 1, sd: 1 }],
  ['sample_size', 'tost margin zero', { calc: 'tost', margin: 0, delta: 0, sd: 1 }],
  ['sample_size', 'diag_ci prevalence 0', { calc: 'diag_ci', p: 0.9, halfwidth: 0.05, prevalence: 0 }],
  ['sample_size', 'diag_ci halfwidth 0', { calc: 'diag_ci', p: 0.9, halfwidth: 0 }],
  ['sample_size', 'diag_test p=1', { calc: 'diag_test', p0: 0.9, p1: 1, solve: 'n' }],
  ['sample_size', 'sd_ci n=1', { calc: 'sd_ci', solve: 'effect', n: 1 }],
  ['sample_size', 'corr rho=1', { calc: 'corr', rho0: 0, rho: 1 }],
  ['sample_size', 'corr rho=0', { calc: 'corr', rho0: 0, rho: 0 }],
  ['sample_size', 'ratio zero', { calc: 'mean2', delta: 1, sd: 1, ratio: 0 }],
  ['doe', 'default (design)', {}],
  ['doe', 'one factor', { mode: 'design', factors: [{ name: 'A', type: 'continuous', low: 0, high: 1 }] }],
  ['doe', 'low equals high', { mode: 'design', factors: [{ name: 'A', type: 'continuous', low: 1, high: 1 }, { name: 'B', type: 'continuous', low: 0, high: 1 }] }],
  ['doe', 'low above high', { mode: 'design', factors: [{ name: 'A', type: 'continuous', low: 5, high: 1 }, { name: 'B', type: 'continuous', low: 0, high: 1 }] }],
  ['doe', 'categorical one level', { mode: 'design', factors: [{ name: 'A', type: 'categorical', levels: ['x'] }, { name: 'B', type: 'continuous', low: 0, high: 1 }] }],
  ['doe', 'duplicate factor names', { mode: 'design', factors: [{ name: 'A', type: 'continuous', low: 0, high: 1 }, { name: 'A', type: 'continuous', low: 0, high: 1 }] }],
  ['doe', 'huge range', { mode: 'design', factors: [{ name: 'A', type: 'continuous', low: -1e300, high: 1e300 }, { name: 'B', type: 'continuous', low: 1e-300, high: 2e-300 }] }],
  ['doe', 'twelve factors full', { mode: 'design', design: 'full', factors: Array.from({ length: 12 }, (_, i) => ({ name: 'F' + i, type: 'continuous', low: 0, high: 1 })) }],
  ['doe', 'unicode and quoted factor names', { mode: 'design', factors: [{ name: 'température "A"', type: 'continuous', low: 0, high: 1 }, { name: 'B,<b>', type: 'continuous', low: 0, high: 1 }] }],
  ['doe', 'zero runs', { mode: 'design', design: 'd_optimal', runs: 0, factors: [{ name: 'A', type: 'continuous', low: 0, high: 1 }, { name: 'B', type: 'continuous', low: 0, high: 1 }] }],
];

// ------------------------------------------------------------------------------------------------ outcome classification
const BAD_TEXT = [
  [/\bNaN\b/, 'NaN printed'], [/(?<!\bis |\bare |\bbe |\bnot )\bundefined\b(?! and shows)/i, 'undefined printed'], [/\[object Object\]/, '[object Object] printed'],
  [/Traceback|Execution halted|Calls: |In addition: |<simpleError|\bat\s+\S+\.(?:mjs|js|R):\d+|\.R#\d+|^\s*at\s+\S+\s+\(/m, 'stack trace'],
  [/\b(TypeError|ReferenceError|RangeError|SyntaxError)\b|Cannot read propert|is not a function|is not iterable|Maximum call stack|Invalid array length|Invalid string length|JSON\.parse|Unexpected token/, 'JavaScript internal error'],
  [/Error in [\w.:`'(]+|Error: |unused argument|could not find function|\bobject '.*' not found|subscript out of bounds|argument of length 0|missing value where TRUE\/FALSE|non-numeric argument|non-conformable|arguments imply differing|replacement has \d+ rows?|invalid 'type'|invalid argument|'x' must be numeric|undefined columns selected|\$ operator is invalid|attempt to apply non-function|incorrect number of dimensions|NA\/NaN\/Inf in|infinite or missing values|invalid 'times'|invalid first argument|cannot allocate|vector memory|Lapack routine|system is computationally singular|system is exactly singular|contrasts can be applied only|0 \(non-NA\) cases|number of items to replace|longer object length|argument is not numeric or logical|\bnot enough 'y' observations|'by' must|need at least 2 data points|zero-length|invalid number of|'breaks' are not unique|nlminb|optim\(|solve\.default|chol2inv|qr\.default|svd\(|\bNULL\b value|Rscript failed|R returned non-JSON|spawn|ENOENT|EPIPE|maxBuffer|killed|SIGTERM|Command failed/, 'internal message that names no problem'],
];
const WARN_TEXT = [[/\bInfinity\b|(?<![\w-])-?Inf\b/, 'Inf printed'], [/(?<![\w.])NA(?![\w.])/, 'NA printed']];
function scanText(s, where) {
  const out = [], warn = [];
  if (typeof s !== 'string') return { out, warn };
  for (const [re, label] of BAD_TEXT) { const mt = s.match(re); if (mt) out.push(`${where}: ${label} ("${s.slice(Math.max(0, mt.index - 25), mt.index + 40).replace(/\s+/g, ' ')}")`); }
  for (const [re, label] of WARN_TEXT) { const mt = s.match(re); if (mt) warn.push(`${where}: ${label}`); }
  return { out, warn };
}
function scanStructured(v, path, acc, depth = 0) {
  if (depth > 12 || acc.out.length > 5) return;
  if (typeof v === 'string') { const r = scanText(v, path); acc.out.push(...r.out); acc.warn.push(...r.warn); }
  else if (Array.isArray(v)) { if (v.length > 400) v = v.slice(0, 400); v.forEach((x, i) => scanStructured(x, `${path}[${i}]`, acc, depth + 1)); }
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { if (k.startsWith('_')) continue; scanStructured(x, `${path}.${k}`, acc, depth + 1); }
}
const firstDiff = (a, b) => { let i = 0; while (i < a.length && a[i] === b[i]) i++; const j = Math.max(0, i - 30); return `at ${i}: server "${a.slice(j, i + 50).replace(/\s+/g, ' ')}" / engine "${b.slice(j, i + 50).replace(/\s+/g, ' ')}"`; };
const sameNumbers = (a, b) => {
  const na = a.match(/-?\d+\.?\d*(?:e[-+]?\d+)?/gi) ?? [], nb = b.match(/-?\d+\.?\d*(?:e[-+]?\d+)?/gi) ?? [];
  if (a.replace(/-?\d+\.?\d*(?:e[-+]?\d+)?/gi, '#') !== b.replace(/-?\d+\.?\d*(?:e[-+]?\d+)?/gi, '#')) return false;
  return na.every((x, i) => { const p = Number(x), q = Number(nb[i]); return p === q || Math.abs(p - q) <= 1e-2 * Math.max(1, Math.abs(p), Math.abs(q)) || (Math.abs(p) < 1e-9 && Math.abs(q) < 1e-9); });
};

// ------------------------------------------------------------------------------------------------ browser (saved documents)
let playwright = null;
if (!flag('no-browser')) {
  const bases = [import.meta.url, pathToFileURL(join(process.cwd(), 'x.mjs')).href];
  if (process.env.PLAYWRIGHT_MODULE) bases.push(pathToFileURL(join(process.env.PLAYWRIGHT_MODULE, 'x.mjs')).href);
  try { bases.push(pathToFileURL(join(execSync('npm root -g', { encoding: 'utf8' }).trim(), 'x.mjs')).href); } catch { /* no npm */ }
  for (const b of bases) { for (const pk of ['playwright', 'playwright-core']) { try { playwright = createRequire(b)(pk); break; } catch { /* next */ } } if (playwright) break; }
}
let browser = null;
const PAGE_WAIT = 45_000;
const HANG_MS = 60_000;
let restarting = null;
async function restartBrowser() {
  if (restarting) return restarting;
  restarting = (async () => {
    try { const pr = browser.process?.(); await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 4000))]); if (pr && !pr.killed) pr.kill('SIGKILL'); } catch { /* already gone */ }
    browser = await playwright.chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM || undefined });
  })();
  try { await restarting; } finally { restarting = null; }
}
/** Race a browser step against a watchdog: a frame that never returns is a hang, and the browser is restarted. */
async function guard(promise, ms = HANG_MS) {
  let timer;
  const hang = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('HANG')), ms); });
  try { return await Promise.race([promise, hang]); }
  catch (e) { if (e.message === 'HANG') { promise.catch(() => {}); await restartBrowser(); } throw e; }
  finally { clearTimeout(timer); }
}

/** Render a saved document: no page error, no render error, no NaN or undefined anywhere in the visible text. */
async function renderCheck(doc) {
  try { return await guard(renderCheckInner(doc)); }
  catch (e) { return { problems: [e.message === 'HANG' ? `saved document hangs the browser (no answer within ${HANG_MS / 1000} s while rendering)` : `browser: ${e.message.slice(0, 160)}`], warn: [] }; }
}
async function renderCheckInner(doc) {
  const problems = [], warn = [];
  const page = await browser.newPage({ viewport: { width: 1100, height: 800 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e.message || e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  try {
    await page.setContent(doc, { waitUntil: 'load', timeout: PAGE_WAIT });
    try { await page.waitForFunction(() => { const root = document.getElementById('root'); return !!root && root.children.length > 0 && !/Loading…$/.test(document.getElementById('status')?.textContent ?? ''); }, null, { timeout: PAGE_WAIT }); } catch { problems.push('frame did not render within 45 s'); }
    await page.waitForTimeout(150);
    const info = await page.evaluate(() => {
      const status = document.getElementById('status')?.textContent ?? '';
      const clone = document.body.cloneNode(true);
      clone.querySelectorAll('script,style,noscript').forEach((e) => e.remove());
      return { status, text: clone.textContent || '' };
    });
    if (/render error|input handler error/i.test(info.status)) problems.push(`frame status: ${info.status.slice(0, 160)}`);
    const t = scanText(info.text, 'page');
    problems.push(...t.out); warn.push(...t.warn);
    if (errors.length) problems.push(`page error: ${[...new Set(errors)].join(' | ').slice(0, 240)}`);
  } catch (e) { problems.push(`browser: ${e.message.slice(0, 160)}`); }
  await page.close();
  return { problems, warn };
}

/** The scenario's table sits in a saved document; run each tile's own module in that page with the embedded engine. */
class EnginePage {
  constructor(page, doc) { this.page = page; this.doc = doc; this.loaded = new Set(); }
  static async open(doc) {
    const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
    await page.setContent(doc, { waitUntil: 'load', timeout: PAGE_WAIT });
    await page.evaluate(() => { window.__edgeTools = {}; });
    return new EnginePage(page, doc);
  }
  async run(tile, args) {
    try { return await guard(this.runInner(tile, args)); }
    catch (e) {
      if (e.message !== 'HANG') throw e;
      try { const fresh = await EnginePage.open(this.doc); this.page = fresh.page; this.loaded = new Set(); } catch { this.page = null; }
      return { hang: true };
    }
  }
  async runInner(tile, args) {
    if (!this.page) return { unavailable: 'engine page lost after a hang' };
    if (!this.loaded.has(tile)) {
      let src; try { src = toolSource(tile); } catch { src = null; }
      if (!src) return { unavailable: 'tool module not embeddable' };
      await this.page.evaluate(({ tile, src }) => { const w = {}; new Function('window', src)(w); window.__edgeTools[tile] = w.__STEMLEAF_TOOL; }, { tile, src });
      this.loaded.add(tile);
    }
    return this.page.evaluate(async ({ tile, args }) => {
      const R = window.StemleafR, SA = window.__STEMLEAF_STANDALONE, T = window.__edgeTools[tile];
      if (!R || !T || !SA.data) return { unavailable: 'no engine or table in the document' };
      const spec = { ...args };
      try {
        const ds = R.data.applyFilter(SA.data, spec.filter);
        const res = await T.run(spec, { ds, runR: R.runR, columnsOf: R.data.columnsOf, log() {} });
        return { ok: true, text: res.text, summary: res.structuredContent?.summary };
      } catch (e) {
        if (/cannot run \w+ without the server/.test(e?.message || '')) return { unavailable: String(e.message) };
        return { error: String(e?.message || e) };
      }
    }, { tile, args });
  }
  async close() { await this.page.close(); }
}

// ------------------------------------------------------------------------------------------------ running
const results = [];
const logs = [];
function record(r) { results.push(r); logs.push(r); if (JSON_OUT) { try { appendFileSync(JSON_OUT + 'l', JSON.stringify(r) + '\n'); } catch { /* ignore */ } } }
const isValidation = (msg) => /Invalid arguments|Input validation|invalid_type|too_big|too_small|Invalid enum|Invalid input|must contain at most|Required/i.test(msg);

async function runCall(scn, loadedDs, call, enginePage) {
  const started = Date.now();
  const rec = { scenario: scn.id, tile: call.tile, label: call.label, status: 'ok', problems: [], warn: [], ms: 0, message: '' };
  let r;
  try { r = await callTool(call.tile, { dataset: loadedDs, filename: `edge_${scn.id}`, html: true, ...call.args }); }
  catch (e) { rec.status = 'FAIL'; rec.problems.push(`crash or hang: ${e.message.slice(0, 200)}`); rec.ms = Date.now() - started; return rec; }
  rec.ms = Date.now() - started;
  const text = r.content?.[0]?.text ?? '';
  if (r.isError) {
    rec.status = 'error'; rec.message = text.slice(0, 400);
    const t = scanText(text, 'error message'); if (t.out.length) { rec.status = 'FAIL'; rec.problems.push(...t.out); }
    if (!text.trim()) { rec.status = 'FAIL'; rec.problems.push('empty error message'); }
  } else {
    const doc = text;
    const summary = r.structuredContent?.summary ?? '';
    rec.message = summary.slice(0, 300);
    const acc = { out: [], warn: [] };
    scanText(summary, 'summary').out.forEach((x) => acc.out.push(x));
    scanText(summary, 'summary').warn.forEach((x) => acc.warn.push(x));
    scanStructured(r.structuredContent, 'result', acc);
    if (!doc.startsWith('<!DOCTYPE html>')) acc.out.push('html=true did not return a document');
    rec.problems.push(...acc.out); rec.warn.push(...acc.warn);
    if (browser && doc.startsWith('<!DOCTYPE html>') && doc.length < 12 * 1024 * 1024) {
      const rc = await renderCheck(doc);
      rec.problems.push(...rc.problems); rec.warn.push(...rc.warn);
    }
  }
  // The saved document's JavaScript engine must agree with the server about error versus result.
  if (enginePage && !(r.isError && isValidation(text))) {
    let js;
    try { js = await enginePage.run(call.tile, call.args); } catch (e) { js = { error: `page evaluate failed: ${e.message.slice(0, 120)}` }; rec.problems.push(`engine page crashed: ${e.message.slice(0, 120)}`); }
    if (js && js.hang) rec.problems.push(`saved document engine hangs (no answer within ${HANG_MS / 1000} s) while the server answered in ${rec.ms} ms`);
    else if (js && !js.unavailable) {
      const jsErr = js.error != null;
      const jsText = js.text ?? '';
      const stripFail = (s) => s.replace(/^\S+ failed: /, '');
      if (jsErr) { const t = scanText(js.error, 'engine error'); if (t.out.length) rec.problems.push(...t.out); }
      else { const t = scanText(jsText, 'engine summary'); if (t.out.length) rec.problems.push(...t.out); }
      if (jsErr !== !!r.isError) rec.problems.push(`server and saved-document engine disagree: server ${r.isError ? 'error' : 'result'} (${(r.isError ? text : rec.message).slice(0, 80)}), engine ${jsErr ? 'error' : 'result'} (${(jsErr ? js.error : jsText).slice(0, 80)})`);
      else if (jsErr && stripFail(text.replace(/^[^:]*: /, '')).slice(0, 40) !== js.error.replace(/^[^:]*: /, '').slice(0, 40)) rec.warn.push(`error wording differs: server "${text.slice(0, 70)}" / engine "${js.error.slice(0, 70)}"`);
      else if (!jsErr && !sameNumbers(r.structuredContent?.summary ?? '', jsText)) rec.problems.push(`server and engine summaries differ: ${firstDiff(r.structuredContent?.summary ?? '', jsText)}`);
    }
  }
  if (rec.problems.length) rec.status = 'FAIL';
  return rec;
}

async function pool(items, n, fn) {
  const out = new Array(items.length); let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { for (;;) { const i = next++; if (i >= items.length) return; out[i] = await fn(items[i], i); } }));
  return out;
}

async function buildScenarioTable(scn) {
  const rnd = mulberry32(1000 + S.indexOf(scn));
  let n = scn.n;
  const wide = scn.wide;
  const filler = scn.filler ?? 0;
  const c = baseColumns(n, 7 + S.indexOf(scn));
  const fillNames = Array.from({ length: filler }, (_, i) => 'v' + String(i + 1).padStart(2, '0'));
  fillNames.forEach((k) => { c[k] = Array.from({ length: n }, () => r4(gauss(rnd) * 2 + 10)); });
  if (scn.mut) { const m = scn.mut(c, rnd, n); if (typeof m === 'number') n = m; }
  if (scn.n === 1 || scn.n === 2 || scn.n === 3) for (const k of Object.keys(c)) c[k] = c[k].slice(0, scn.n);
  const keys = [...LOGICAL, ...fillNames];
  const headers = keys.map((k) => scn.names?.[k] ?? k);
  const cols = keys.map((k) => c[k]);
  if (wide) {
    for (let j = 0; j < wide - keys.length; j++) { headers.push(`w${j + 1}`); cols.push(Array.from({ length: n }, () => r4(gauss(rnd)))); }
  }
  const nrows = c.y.length;
  return { csv: toCsv(headers, cols, nrows), headers, keys, nrow: nrows };
}

async function loadScenario(scn) {
  const { csv, keys, headers } = await buildScenarioTable(scn);
  let res;
  try { res = await callTool('load_table', { content: csv, name: `edge ${scn.id}` }, 120_000); }
  catch (e) { return { failure: `load_table crashed: ${e.message.slice(0, 200)}` }; }
  if (res.isError) return { loadError: res.content?.[0]?.text ?? '' };
  const sc = res.structuredContent;
  const names = (sc.columns ?? []).map((c) => c.name);
  const m = {}; keys.forEach((k, i) => { m[k] = names[i] ?? headers[i]; });
  return { id: sc.id, nrow: sc.nrow, names, columns: sc.columns, m, summary: res.content?.[0]?.text ?? '' };
}

async function bigTable(scn) {
  const base = await loadScenario({ ...scn, id: 'big_part' });
  if (!base.id) return base;
  const ids = Array(10).fill(base.id);
  const cat = await callTool('concatenate', { datasets: ids, source_column: '', name: 'edge big 100k' }, 300_000);
  if (cat.isError) return { failure: `concatenate failed: ${cat.content?.[0]?.text}` };
  const sc2 = cat.structuredContent;
  return { id: sc2.id, nrow: sc2.nrow, names: base.names, columns: base.columns, m: base.m };
}

// Table tools on a hostile table.
async function tableToolCalls(loaded, scn) {
  const m = loaded.m, ds = loaded.id;
  const calls = [
    ['summary', { dataset: ds }], ['summary', { dataset: ds, columns: [m.y, m.x], by: [m.f], statistics: ['n', 'mean', 'sd', 'median', 'min', 'max'] }],
    ['column_info', { dataset: ds, column: m.f, type: 'nominal' }], ['column_info', { dataset: ds, column: m.x, type: 'nominal' }], ['column_info', { dataset: ds, column: m.y, type: 'continuous' }],
    ['column_info', { dataset: ds, column: m.f, type: 'continuous' }],
    ['add_column', { dataset: ds, name: 'calc', formula: `[${m.y.replace(/]/g, ']]')}] * 2` }], ['add_column', { dataset: ds, name: 'calc log', formula: `log([${m.y.replace(/]/g, ']]')}])` }],
    ['add_column', { dataset: ds, name: 'calc z', formula: `zscore([${m.x.replace(/]/g, ']]')}])` }], ['add_column', { dataset: ds, name: 'calc rank', formula: `rank([${m.y.replace(/]/g, ']]')}])` }],
    ['add_column', { dataset: ds, name: 'calc grp', formula: `group_mean([${m.y.replace(/]/g, ']]')}], [${m.f.replace(/]/g, ']]')}])` }],
    ['sort', { dataset: ds, by: [m.y, { column: m.f, descending: true }] }],
    ['stack', { dataset: ds, columns: [m.y, m.y2, m.y3] }], ['stack', { dataset: ds, columns: [m.y, m.y2], id_columns: [m.f], drop_missing: true }],
    ['split', { dataset: ds, split: m.y, by: m.f }], ['split', { dataset: ds, split: [m.y, m.y2], by: m.g, id_columns: [m.id] }],
    ['join', { dataset: ds, with: ds, by: m.f }], ['join', { dataset: ds, with: ds, by: m.id, type: 'full' }], ['join', { dataset: ds, with: ds, by: [m.f, m.g], type: 'left' }],
    ['concatenate', { datasets: [ds, ds] }],
    ['row_states', { dataset: ds, excluded: { rows: [0] } }], ['row_states', { dataset: ds, labeled: { rows: [0] }, subset: { name: 'first', rows: [0] } }],
    ['row_states', { dataset: ds, clear: ['all'] }],
    ['subset_table', { dataset: ds, rows: [0] }], ['subset_table', { dataset: ds, subset: 'first' }],
    ['export_table', { dataset: ds, format: 'both', save: false }],
    ['history', { dataset: ds }],
    ['journal', { title: `edge ${scn.id} "quoted" <b>`, sections: [{ heading: scn.desc.slice(0, 150), text: 'text', tool: 'distribution', dataset: ds, arguments: { columns: [m.y] } }] }],
    ['journal', { title: 'from history', from_history: ds, sections: [] }],
    ['column_info', { dataset: ds, column: m.y, rename: 'renamed y' }], ['column_info', { dataset: ds, column: m.f, delete: true }],
  ];
  return calls;
}
function joinArgFix(args) { if ('with' in args) { const { with: w, ...rest } = args; return { ...rest, right: w }; } return args; }

async function runTableTool(name, args0, scn) {
  const started = Date.now();
  let args = args0;
  // learn the join's second-table parameter name from the registered schema
  if (name === 'join') args = joinArgFix(args0);
  const rec = { scenario: scn.id, tile: `table:${name}`, label: JSON.stringify(args).slice(0, 80), status: 'ok', problems: [], warn: [], ms: 0, message: '' };
  let r;
  try { r = await callTool(name, args, name === 'journal' && args.from_history ? 360_000 : 120_000); } /* a journal from history reruns up to 12 analyses in one call */ catch (e) { rec.status = 'FAIL'; rec.problems.push(`crash or hang: ${e.message.slice(0, 200)}`); rec.ms = Date.now() - started; return rec; }
  rec.ms = Date.now() - started;
  const text = r.content?.[0]?.text ?? '';
  if (r.isError) { rec.status = 'error'; rec.message = text.slice(0, 400); const t = scanText(text, 'error message'); if (t.out.length) rec.problems.push(...t.out); }
  else {
    rec.message = text.slice(0, 200);
    const acc = { out: [], warn: [] };
    const visible = text.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, ''); const t = scanText(visible.length > 400_000 ? visible.slice(0, 400_000) : visible, 'text'); acc.out.push(...t.out); acc.warn.push(...t.warn);
    scanStructured(r.structuredContent, 'result', acc);
    rec.problems.push(...acc.out); rec.warn.push(...acc.warn);
  }
  if (rec.problems.length) rec.status = 'FAIL';
  return rec;
}

// ------------------------------------------------------------------------------------------------ main
const t0 = Date.now();
const tiles = await loadTiles();
const tileNames = new Set(tiles.map((t) => t.name));
const bigTimes = [];
let engineDocs = 0;
try {
  if (playwright) {
    browser = await playwright.chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM || undefined });
  } else if (!flag('no-browser')) console.log('NOTE  playwright not found: the saved-document checks (render, engine agreement) are skipped');
  const scenarios = S.filter((s) => !ONLY || ONLY.includes(s.id));
  for (const scn of scenarios) {
    const started = Date.now();
    const loaded = scn.big ? await bigTable(scn) : await loadScenario(scn);
    if (loaded.failure) { record({ scenario: scn.id, tile: 'load_table', label: scn.desc, status: 'FAIL', problems: [loaded.failure], warn: [], ms: 0, message: '' }); continue; }
    if (loaded.loadError) {
      const t = scanText(loaded.loadError, 'load_table error');
      record({ scenario: scn.id, tile: 'load_table', label: scn.desc, status: t.out.length || !loaded.loadError.trim() ? 'FAIL' : 'error', problems: t.out, warn: [], ms: 0, message: loaded.loadError.slice(0, 300) });
      console.log(`  ${scn.id}: load_table refused the table: ${loaded.loadError.slice(0, 150)}`);
      continue;
    }
    const o = {};
    if (scn.wide) o.allCont = loaded.columns.filter((c) => c.type === 'continuous').map((c) => c.name);
    let calls = tileCalls((k) => loaded.m[k], o).filter((c) => tileNames.has(c.tile) && (!TILE || TILE.includes(c.tile)));
    // the table tools use the same table; run them first in a fresh pass so row_states and column_info edits do not disturb the tiles
    let engine = null;
    if (browser && !scn.big) {
      try {
        const d = await callTool('data_table', { dataset: loaded.id, html: true, filename: 'edge_engine' }, 120_000);
        const doc = d.content?.[0]?.text ?? '';
        if (!d.isError && doc.startsWith('<!DOCTYPE html>') && doc.includes('"data":{"id"')) { engine = await EnginePage.open(doc); engineDocs++; }
      } catch (e) { console.log(`  ${scn.id}: no engine page (${e.message.slice(0, 80)})`); }
    }
    const conc = scn.big || scn.wide ? 1 : CONC;
    const recs = await pool(calls, conc, (c) => runCall(scn, loaded.id, c, engine));
    recs.forEach(record);
    if (scn.big) recs.forEach((r) => bigTimes.push(r));
    if (engine) await engine.close();
    if (!TILE) {
      // table tools on a copy-free table: each call uses a fresh derived table where it would mutate
      const tt = await tableToolCalls(loaded, scn);
      const trecs = await pool(tt, 1, ([name, args]) => runTableTool(name, args, scn));
      trecs.forEach(record);
    }
    const bad = recs.filter((r) => r.status === 'FAIL').length;
    console.log(`  ${scn.id.padEnd(15)} ${String(loaded.nrow).padStart(6)} rows  ${calls.length} tile calls, ${recs.filter((r) => r.status === 'error').length} clear errors, ${bad} FAIL  (${((Date.now() - started) / 1000).toFixed(1)} s)`);
  }
  if (!ONLY && !TILE) {
    const free = await pool(FREE_CALLS.filter(([t]) => tileNames.has(t)), CONC, async ([tile, label, args]) => {
      const rec = await runCall({ id: 'free' }, undefined, { tile, label, args }, null);
      return rec;
    });
    free.forEach(record);
    console.log(`  free tiles      ${free.length} calls (sample_size, doe design, home), ${free.filter((r) => r.status === 'FAIL').length} FAIL`);
  }
} catch (e) {
  console.error('edge check aborted:', e.stack);
  record({ scenario: '-', tile: 'check-edge', label: 'harness', status: 'FAIL', problems: [`harness error: ${e.message}`], warn: [], ms: 0, message: '' });
} finally {
  if (browser) await browser.close();
}

// ------------------------------------------------------------------------------------------------ report
const byTile = new Map();
for (const r of results) {
  const t = byTile.get(r.tile) ?? { cases: 0, ok: 0, error: 0, fail: 0, maxMs: 0, warn: 0 };
  t.cases++; t[r.status === 'FAIL' ? 'fail' : r.status === 'error' ? 'error' : 'ok']++; t.maxMs = Math.max(t.maxMs, r.ms); t.warn += r.warn.length ? 1 : 0;
  byTile.set(r.tile, t);
}
console.log('\nFAILURES');
const fails = results.filter((r) => r.status === 'FAIL');
for (const r of fails.slice(0, flag('all-failures') ? 5000 : 400)) console.log(`FAIL  [${r.scenario}] ${r.tile} / ${r.label}\n        ${r.problems.join('\n        ')}`);
if (fails.length > 400 && !flag('all-failures')) console.log(`... ${fails.length - 400} more (use --all-failures or --json)`);
if (flag('errors')) {
  console.log('\nERROR MESSAGES (distinct, by tile)');
  const seen = new Map();
  for (const r of results.filter((x) => x.status === 'error')) { const k = `${r.tile} :: ${r.message.replace(/\d+(\.\d+)?/g, '#').slice(0, 140)}`; if (!seen.has(k)) seen.set(k, { r, n: 0 }); seen.get(k).n++; }
  for (const [k, v] of [...seen.entries()].sort()) console.log(`${String(v.n).padStart(3)}x ${v.r.tile} [${v.r.scenario}] ${v.r.message.replace(/\s+/g, ' ').slice(0, 220)}`);
}
if (flag('warnings')) { console.log('\nWARNINGS'); for (const r of results.filter((x) => x.warn.length)) console.log(`WARN  [${r.scenario}] ${r.tile} / ${r.label}: ${r.warn.slice(0, 2).join('; ')}`); }
const pad = (s, n) => String(s).padEnd(n), padl = (s, n) => String(s).padStart(n);
console.log('\nPER-TILE SUMMARY');
console.log(`${pad('tile', 24)}${padl('cases', 7)}${padl('result', 8)}${padl('clear err', 11)}${padl('FAIL', 6)}${padl('warn', 6)}${padl('max ms', 9)}`);
for (const [tile, t] of [...byTile.entries()].sort()) console.log(`${pad(tile, 24)}${padl(t.cases, 7)}${padl(t.ok, 8)}${padl(t.error, 11)}${padl(t.fail, 6)}${padl(t.warn, 6)}${padl(t.maxMs, 9)}`);
const tot = [...byTile.values()].reduce((a, t) => ({ cases: a.cases + t.cases, ok: a.ok + t.ok, error: a.error + t.error, fail: a.fail + t.fail, warn: a.warn + t.warn }), { cases: 0, ok: 0, error: 0, fail: 0, warn: 0 });
console.log(`${pad('TOTAL', 24)}${padl(tot.cases, 7)}${padl(tot.ok, 8)}${padl(tot.error, 11)}${padl(tot.fail, 6)}${padl(tot.warn, 6)}`);
if (bigTimes.length) {
  console.log('\n100,000 ROWS BY 30 COLUMNS: SECONDS PER CALL (server, including R and the document build; flagged above 10 s)');
  for (const r of bigTimes) console.log(`${r.ms > SLOW_MS ? 'SLOW ' : '     '}${pad(r.tile, 22)}${pad(r.label.slice(0, 40), 42)}${padl((r.ms / 1000).toFixed(1), 7)} s  ${r.status}${r.status === 'error' ? ': ' + r.message.slice(0, 80) : ''}`);
  const slow = bigTimes.filter((r) => r.ms > SLOW_MS);
  console.log(`${slow.length} of ${bigTimes.length} calls over ${SLOW_MS / 1000} s`);
}
if (JSON_OUT) writeFileSync(JSON_OUT, JSON.stringify(results, null, 1));
console.log(`\n${fails.length === 0 ? 'All edge cases passed.' : `${fails.length} edge case(s) failed.`}  (${((Date.now() - t0) / 1000).toFixed(0)} s, ${results.length} cases, ${engineDocs} scenarios compared with the saved-document engine)`);
process.exitCode = fails.length === 0 ? 0 : 1;
process.exit(process.exitCode);
