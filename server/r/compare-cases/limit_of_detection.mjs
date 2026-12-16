// Cases for op limit_of_detection in ui/kit-r-limit_of_detection.js against r/op_limit_of_detection.R: the classical LoB and
// LoD (nonparametric and parametric, with reagent lots), the probit hit-rate fit (IRLS, Wilson intervals, delta-method
// limits, goodness of fit) and the precision profile with the Limit of Quantitation.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseTable } from '../../lib/datasets.mjs';
import { normals, rng } from '../compare-lib.mjs';

export const cases = [];
const add = (label, columns, args) => cases.push({ label, op: 'limit_of_detection', columns, args });
const demo = parseTable(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'testdata', 'lod_demo.csv'), 'utf8'));
const block = (study) => {
  const keep = demo.columns.study.map((v, i) => (v === study ? i : -1)).filter((i) => i >= 0);
  return Object.fromEntries(demo.names.map((n) => [n, keep.map((i) => demo.columns[n][i])]));
};
const CL = block('classical'), PR = block('probit'), LQ = block('loq');
const rnd = (a, d = 3) => a.map((v) => Math.round(v * 10 ** d) / 10 ** d);

// ---- classical ----
add('classical demo, nonparametric LoB, sample and lot columns', CL, { mode: 'classical', y: 'result', type: 'type', blank_level: 'blank', sample: 'sample', lot: 'lot' });
add('classical demo, parametric LoB', CL, { mode: 'classical', y: 'result', type: 'type', blank_level: 'blank', sample: 'sample', lot: 'lot', lob_method: 'parametric' });
add('classical demo without a lot column', CL, { mode: 'classical', y: 'result', type: 'type', blank_level: 'blank', sample: 'sample' });
add('classical demo, whole table (other studies have empty results and types)', { ...demo.columns }, { mode: 'classical', y: 'result', type: 'type', blank_level: 'blank', sample: 'sample', lot: 'lot' });
const bl = rnd(normals(40, 901, 0.5, 0.2)), lo1 = rnd(normals(24, 902, 1.4, 0.3));
const ty1 = [...bl.map(() => 'blank'), ...lo1.map((_, i) => `S${(i % 4) + 1}`)];
add('classical without a sample column: each low type level is a sample', { y: [...bl, ...lo1], type: ty1 }, { mode: 'classical', y: 'y', type: 'type', blank_level: 'blank' });
add('classical one low sample with replicates', { y: [...bl, ...lo1], type: [...bl.map(() => 'neg'), ...lo1.map(() => 'low')] }, { mode: 'classical', y: 'y', type: 'type', blank_level: 'neg' });
add('classical few blanks (B = 3): rank 3.35 clamps to the largest', { y: [0.1, 0.3, 0.2, 1.1, 1.3, 1.2, 1.0, 1.4], type: ['b', 'b', 'b', 'l', 'l', 'l', 'l', 'l'] }, { mode: 'classical', y: 'y', type: 'type', blank_level: 'b' });
add('classical B = 4 interpolates between ranks 4 and 4 (rank 4.3)', { y: [0.1, 0.3, 0.2, 0.25, 1.1, 1.3, 1.2, 1.0, 1.4], type: ['b', 'b', 'b', 'b', 'l', 'l', 'l', 'l', 'l'] }, { mode: 'classical', y: 'y', type: 'type', blank_level: 'b' });
add('classical a single blank result (SD undefined, parametric LoB missing)', { y: [0.1, 1.1, 1.3, 1.2, 1.0], type: ['b', 'l', 'l', 'l', 'l'] }, { mode: 'classical', y: 'y', type: 'type', blank_level: 'b', lob_method: 'parametric' });
add('classical every low sample has one result: L - J = 0 becomes a message', { y: [0.1, 0.2, 0.15, 0.3, 1.1, 1.3, 1.2], type: ['b', 'b', 'b', 'b', 'l', 'l', 'l'], s: ['', '', '', '', 'a', 'b', 'c'] }, { mode: 'classical', y: 'y', type: 'type', blank_level: 'b', sample: 's' });
add('classical blank level not found', CL, { mode: 'classical', y: 'result', type: 'type', blank_level: 'nothing' });
add('classical no low-level results', { y: [1, 2, 3], type: ['b', 'b', 'b'] }, { mode: 'classical', y: 'y', type: 'type', blank_level: 'b' });
add('classical no blank results after dropping missing values', { y: [null, null, 3, 4], type: ['b', 'b', 'l', 'l'] }, { mode: 'classical', y: 'y', type: 'type', blank_level: 'b' });
const miss = CL.result.map((v, i) => (i % 9 === 4 ? null : v));
add('classical missing values in the result column', { ...CL, result: miss }, { mode: 'classical', y: 'result', type: 'type', blank_level: 'blank', sample: 'sample', lot: 'lot' });
add('classical constant blanks (zero SD) and tied values', { y: [0.2, 0.2, 0.2, 0.2, 0.2, 0.2, 0.9, 1.1, 1.0, 1.2], type: ['b', 'b', 'b', 'b', 'b', 'b', 'l', 'l', 'l', 'l'] }, { mode: 'classical', y: 'y', type: 'type', blank_level: 'b' });
const big = rnd(normals(200, 910, 3, 1), 2), bigLow = rnd(normals(150, 911, 8, 1.5), 2);
add('classical large n (200 blanks, 150 low results in 5 samples), parametric', { y: [...big, ...bigLow], type: [...big.map(() => 'blank'), ...bigLow.map(() => 'low')], s: [...big.map(() => 'blank'), ...bigLow.map((_, i) => `L${(i % 5) + 1}`)] }, { mode: 'classical', y: 'y', type: 'type', blank_level: 'blank', sample: 's', lob_method: 'parametric' });
add('classical lot with no low-level results gives that lot a message', { y: [0.1, 0.2, 0.15, 0.12, 0.3, 0.25, 1.1, 1.3, 1.2, 1.0, 1.4], type: ['b', 'b', 'b', 'b', 'b', 'b', 'l', 'l', 'l', 'l', 'l'], lot: ['A', 'A', 'A', 'B', 'B', 'B', 'A', 'A', 'A', 'A', 'A'] }, { mode: 'classical', y: 'y', type: 'type', blank_level: 'b', lot: 'lot' });
add('classical numeric type codes read as text', { y: [0.1, 0.3, 0.2, 0.25, 0.22, 1.1, 1.3, 1.2, 1.0, 1.4], type: [0, 0, 0, 0, 0, 1, 1, 1, 1, 1] }, { mode: 'classical', y: 'y', type: 'type', blank_level: '0' });
add('classical error: no type column named', CL, { mode: 'classical', y: 'result', blank_level: 'blank' });

// ---- probit ----
const PCONC = [1, 2, 5, 10, 20, 50, 100];
const expand = (conc, hits, n) => ({ conc: conc.flatMap((c, i) => Array(n[i]).fill(c)), d: conc.flatMap((c, i) => Array.from({ length: n[i] }, (_, k) => (k < hits[i] ? 'pos' : 'neg'))) });
const E1 = expand(PCONC, [0, 2, 4, 9, 16, 19, 20], Array(7).fill(20));
add('probit demo detected column, defaults (95 percent)', PR, { mode: 'probit', conc: 'conc', detected: 'detected', detected_level: 'detected' });
add('probit demo with 90 and 99 percent levels and alpha 0.1', PR, { mode: 'probit', conc: 'conc', detected: 'detected', detected_level: 'detected', hit_level: 0.99, alpha: 0.1 });
add('probit demo with level 0.9', PR, { mode: 'probit', conc: 'conc', detected: 'detected', detected_level: 'detected', hit_level: 0.9 });
add('probit hits and trials columns', { c: PCONC, h: [0, 2, 4, 9, 16, 19, 20], n: Array(7).fill(20) }, { mode: 'probit', conc: 'c', hits: 'h', trials: 'n' });
add('probit hit and trial columns match the detected column form', { c: E1.conc, d: E1.d }, { mode: 'probit', conc: 'c', detected: 'd', detected_level: 'pos' });
add('probit unequal trials per level', { c: [0, 3, 10, 30, 100, 300], h: [0, 1, 7, 18, 30, 16], n: [10, 12, 24, 30, 30, 16] }, { mode: 'probit', conc: 'c', hits: 'h', trials: 'n' });
add('probit concentration zero with a false positive is listed but kept out of the fit', { c: [0, 1, 3, 10, 30, 100], h: [1, 1, 4, 8, 10, 10], n: [10, 10, 10, 10, 10, 10] }, { mode: 'probit', conc: 'c', hits: 'h', trials: 'n' });
add('probit three positive levels (one degree of freedom)', { c: [1, 4, 16], h: [2, 6, 9], n: [10, 10, 10] }, { mode: 'probit', conc: 'c', hits: 'h', trials: 'n' });
add('probit two positive levels (no goodness of fit)', { c: [1, 10], h: [3, 8], n: [10, 10] }, { mode: 'probit', conc: 'c', hits: 'h', trials: 'n' });
add('probit hit rate falls with concentration (slope not positive)', { c: [1, 3, 10, 30, 100], h: [9, 8, 6, 5, 3], n: [10, 10, 10, 10, 10] }, { mode: 'probit', conc: 'c', hits: 'h', trials: 'n' });
add('probit poor fit (non-monotone hit rates)', { c: [1, 3, 10, 30, 100, 300], h: [3, 9, 2, 8, 3, 10], n: Array(6).fill(10) }, { mode: 'probit', conc: 'c', hits: 'h', trials: 'n' });
add('probit complete separation is an error', { c: [1, 2, 5, 10, 20, 50], h: [0, 0, 0, 10, 10, 10], n: Array(6).fill(10) }, { mode: 'probit', conc: 'c', hits: 'h', trials: 'n' });
add('probit quasi-complete separation (levels touch at one concentration) is an error', { c: [1, 2, 5, 10, 20, 50], h: [0, 0, 5, 10, 10, 10], n: Array(6).fill(10) }, { mode: 'probit', conc: 'c', hits: 'h', trials: 'n' });
add('probit nearly separated but one level in between converges', { c: [1, 2, 5, 10, 20, 50], h: [0, 0, 1, 9, 10, 10], n: Array(6).fill(10) }, { mode: 'probit', conc: 'c', hits: 'h', trials: 'n' });
add('probit everything detected is an error', { c: [1, 2, 5, 10], h: [10, 10, 10, 10], n: [10, 10, 10, 10] }, { mode: 'probit', conc: 'c', hits: 'h', trials: 'n' });
add('probit nothing detected is an error', { c: [1, 2, 5, 10], h: [0, 0, 0, 0], n: [10, 10, 10, 10] }, { mode: 'probit', conc: 'c', hits: 'h', trials: 'n' });
add('probit one positive concentration is an error', { c: [0, 5], h: [0, 5], n: [10, 10] }, { mode: 'probit', conc: 'c', hits: 'h', trials: 'n' });
add('probit hits above trials is an error', { c: [1, 2, 3], h: [1, 11, 2], n: [10, 10, 10] }, { mode: 'probit', conc: 'c', hits: 'h', trials: 'n' });
add('probit non-integer hits is an error', { c: [1, 2, 3], h: [1.5, 4, 8], n: [10, 10, 10] }, { mode: 'probit', conc: 'c', hits: 'h', trials: 'n' });
add('probit negative concentration is an error', { c: [-1, 2, 3, 10], h: [0, 3, 6, 9], n: Array(4).fill(10) }, { mode: 'probit', conc: 'c', hits: 'h', trials: 'n' });
add('probit detected level not in the column is an error', PR, { mode: 'probit', conc: 'conc', detected: 'detected', detected_level: 'yes' });
add('probit detected column with three values is an error', { c: [1, 2, 3, 4], d: ['a', 'b', 'c', 'a'] }, { mode: 'probit', conc: 'c', detected: 'd', detected_level: 'a' });
add('probit hit level out of range is an error', PR, { mode: 'probit', conc: 'conc', detected: 'detected', detected_level: 'detected', hit_level: 0.3 });
add('probit alpha out of range is an error', PR, { mode: 'probit', conc: 'conc', detected: 'detected', detected_level: 'detected', alpha: 2 });
add('probit missing values in concentration and detection', { ...PR, conc: PR.conc.map((v, i) => (i % 13 === 6 ? null : v)), detected: PR.detected.map((v, i) => (i % 17 === 3 ? null : v)) }, { mode: 'probit', conc: 'conc', detected: 'detected', detected_level: 'detected' });
add('probit tiny concentrations (1e-6 scale)', { c: [1e-6, 3e-6, 1e-5, 3e-5, 1e-4], h: [1, 3, 6, 9, 10], n: Array(5).fill(10) }, { mode: 'probit', conc: 'c', hits: 'h', trials: 'n' });
add('probit large counts (n = 1000 per level)', { c: [1, 2, 4, 8, 16, 32], h: [40, 160, 470, 810, 960, 995], n: Array(6).fill(1000) }, { mode: 'probit', conc: 'c', hits: 'h', trials: 'n' });
add('probit replicate rows of the same level aggregate', { c: [1, 1, 2, 2, 5, 5, 10, 10, 30, 30], h: [0, 1, 1, 2, 3, 4, 4, 5, 5, 5], n: Array(10).fill(5) }, { mode: 'probit', conc: 'c', hits: 'h', trials: 'n' });
const sr = rng(920), simC = Array.from({ length: 150 }, (_, i) => [0.5, 1, 2, 4, 8, 16][i % 6]);
add('probit simulated study with random detection', { c: simC, d: simC.map((c) => (sr() < 0.5 * (1 + Math.tanh((Math.log10(c) - 0.5) * 2)) ? 'y' : 'n')) }, { mode: 'probit', conc: 'c', detected: 'd', detected_level: 'y' });

// ---- limit of quantitation ----
add('loq demo with assigned values and CV target 20', LQ, { mode: 'loq', conc: 'conc', y: 'result', assigned: 'assigned' });
add('loq demo without assigned values', LQ, { mode: 'loq', conc: 'conc', y: 'result' });
add('loq demo CV target 10 and bias goal 15', LQ, { mode: 'loq', conc: 'conc', y: 'result', assigned: 'assigned', cv_target: 10, bias_goal: 15 });
add('loq demo with power fit off', LQ, { mode: 'loq', conc: 'conc', y: 'result', assigned: 'assigned', power_fit: false });
add('loq no level meets the CV target', LQ, { mode: 'loq', conc: 'conc', y: 'result', cv_target: 0.5 });
add('loq a higher level fails after a lower one meets (not all higher levels meet)', { c: [1, 1, 2, 2, 3, 3, 4, 4, 5, 5], y: [1, 1.02, 4, 2, 3, 3.02, 4, 4.05, 5, 5.04] }, { mode: 'loq', conc: 'c', y: 'y' });
add('loq single replicates give no CV', { c: [1, 2, 3, 4], y: [1.1, 2.2, 2.9, 4.1] }, { mode: 'loq', conc: 'c', y: 'y' });
add('loq negative means leave the CV undefined', { c: [0, 0, 1, 1, 2, 2, 3, 3], y: [-0.2, 0.1, 0.8, 1.2, 2.1, 1.9, 3.1, 2.9] }, { mode: 'loq', conc: 'c', y: 'y' });
add('loq two levels (no power fit)', { c: [1, 1, 1, 5, 5, 5], y: [1.2, 0.9, 1.1, 5.1, 4.9, 5.2] }, { mode: 'loq', conc: 'c', y: 'y' });
add('loq CV rising with concentration (positive power slope)', { c: [1, 1, 5, 5, 20, 20, 50, 50], y: [1, 1.05, 5, 5.6, 20, 24, 50, 70] }, { mode: 'loq', conc: 'c', y: 'y', cv_target: 40 });
add('loq missing values in a result and an assigned value', { ...LQ, result: LQ.result.map((v, i) => (i % 10 === 3 ? null : v)), assigned: LQ.assigned.map((v, i) => (i % 14 === 5 ? null : v)) }, { mode: 'loq', conc: 'conc', y: 'result', assigned: 'assigned' });
add('loq error: bias goal without assigned values', LQ, { mode: 'loq', conc: 'conc', y: 'result', bias_goal: 10 });
add('loq error: one concentration level', { c: [1, 1, 1], y: [1, 1.1, 0.9] }, { mode: 'loq', conc: 'c', y: 'y' });
add('loq error: CV target not positive', LQ, { mode: 'loq', conc: 'conc', y: 'result', cv_target: -3 });
add('error: unknown mode', LQ, { mode: 'nope' });

// ---- row positions (linked selection and row states): every point carries the position of its row among the rows passed in ----
// `expect` judges R's result through the harness' base hook (the R-only op "describe" is a harmless second call), so these fail when the
// positions are wrong even if both sides agree.
const addRows = (label, columns, args, expect) => cases.push({ label: `limit_of_detection rows: ${label}`, op: 'limit_of_detection', columns, args, base: { op: 'describe', check: (r) => (r.error ? `error ${r.error}` : expect(r) || null) } });
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const gy = [0.1, null, 0.3, 0.2, 1.1, 1.3, null, 1.2, 1.0, 1.4, 0.25, 1.5];
const gt = ['b', 'b', 'b', 'b', 'l', 'l', 'l', 'l', 'l', 'l', 'b', null];
addRows('classical: missing results and types leave gaps in the positions', { y: gy, type: gt }, { mode: 'classical', y: 'y', type: 'type', blank_level: 'b' },
  (r) => (same(r.blank.row, [0, 2, 3, 10]) && same(r.low.row, [4, 5, 7, 8, 9]) && r.blank.value.length === 4 ? null : `blank ${JSON.stringify(r.blank.row)}, low ${JSON.stringify(r.low.row)}`));
addRows('classical with sample and lot columns keeps the order of the table', { y: [1, 5, 2, 6, 3, 7, 4, 8], type: ['b', 'l', 'b', 'l', 'b', 'l', 'b', 'l'], sample: ['b', 's1', 'b', 's1', 'b', 's2', 'b', 's2'], lot: ['A', 'A', 'B', 'B', 'A', 'A', 'B', 'B'] },
  { mode: 'classical', y: 'y', type: 'type', blank_level: 'b', sample: 'sample', lot: 'lot' }, (r) => (same(r.blank.row, [0, 2, 4, 6]) && same(r.low.row, [1, 3, 5, 7]) ? null : JSON.stringify(r.low.row)));
const pc = [0, 0, 1, 1, 2, null, 2, 5, 5, 5, 10, 10, 10, 20, 20, 20, 50, 50, 50, 100, 100, 100];
const pd = pc.map((c, i) => (c == null ? 'yes' : (i * 7) % 5 < Math.min(4, 1 + Math.log2(c + 1) * 0.9) ? 'yes' : 'no'));
pd[3] = null;
addRows('probit from a detected column: a missing concentration and a missing call are skipped', { conc: pc, d: pd }, { mode: 'probit', conc: 'conc', detected: 'd', detected_level: 'yes' },
  (r) => (r.points.row.length === pc.length - 2 && !r.points.row.includes(5) && !r.points.row.includes(3) && r.points.row.every((v, k, a) => k === 0 || v > a[k - 1]) && r.points.rate.every((v) => v === 0 || v === 1) && r.points.conc.length === r.points.row.length ? null : JSON.stringify(r.points)));
addRows('probit from hits and trials: one point per row with its own hit rate', { c: [1, 2, 5, 10, 20, 50, 100], h: [0, 2, null, 9, 16, 19, 20], n: [20, 20, 20, 20, 20, 20, 20] }, { mode: 'probit', conc: 'c', hits: 'h', trials: 'n' },
  (r) => (same(r.points.row, [0, 1, 3, 4, 5, 6]) && same(r.points.rate, [0, 0.1, 0.45, 0.8, 0.95, 1]) ? null : JSON.stringify(r.points)));
addRows('loq: rows with a missing result or assigned value are skipped', { c: [1, 1, 2, 2, 2, 5, 5, 5, 10, 10, 10], y: [0.9, 1.1, 2.2, null, 1.9, 5.1, 4.8, 5.2, 10.1, 9.9, 10.3], a: [1, 1, 2, 2, 2, 5, null, 5, 10, 10, 10] }, { mode: 'loq', conc: 'c', y: 'y', assigned: 'a' },
  (r) => (same(r.points.row, [0, 1, 2, 4, 5, 7, 8, 9, 10]) && r.points.y.length === 9 && r.points.conc[2] === 2 ? null : JSON.stringify(r.points.row)));
// a nearly flat hit-rate fit puts the 95 percent limit at about 10^388. Both layers say no limit can be placed (null limits, a finite curve).
add('probit nearly flat hit rates: the limit would overflow, so no limit is placed', { conc: [1, 2, 4, 8, 16, 32, 64, 128], hits: [500, 501, 500, 502, 501, 503, 502, 504], trials: [1000, 1000, 1000, 1000, 1000, 1000, 1000, 1000] }, { mode: 'probit', conc: 'conc', hits: 'hits', trials: 'trials' });
