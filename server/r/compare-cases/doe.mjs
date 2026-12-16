// Cases for op doe (DOE: design, evaluate, analyze) in ui/kit-r-doe.js against r/op_doe.R. Designs are compared run by run
// (coded and actual tables, run order from the seeded generator, alias structure), D-optimal designs with their start efficiencies,
// evaluations (correlations, noncentral t power, fraction of design space, efficiencies, alias matrix) and analyses (tests,
// Pareto, half-normal with Lenth's PSE, profiler curves, desirability and the coordinate-ascent optimum).
import { loadEngine, normals } from '../compare-lib.mjs';

export const cases = [];
const R = loadEngine();
const cont = (names, low = -1, high = 1) => names.map((n, i) => ({ name: n, type: 'continuous', low: Array.isArray(low) ? low[i] : low, high: Array.isArray(high) ? high[i] : high }));
const F3 = cont(['A', 'B', 'C'], [10, 0, 100], [20, 5, 200]);
const F5 = cont(['A', 'B', 'C', 'D', 'E']);
const F4 = cont(['T', 'pH', 'Mg', 'Time'], [55, 6, 1, 10], [65, 8, 3, 40]);
const CAT = { name: 'Buffer', type: 'categorical', levels: ['Tris', 'HEPES', 'MOPS'] };
const design = (label, args) => cases.push({ label: `doe design ${label}`, op: 'doe', columns: {}, args: { mode: 'design', ...args } });

design('2^3 full factorial in standard order with 2 center points and 2 replicates', { design: 'full', factors: F3, randomize: false, center_points: 2, replicates: 2 });
design('2^4 full factorial randomized with 2 blocks', { design: 'full', factors: F4, seed: 77, blocks: 2 });
design('mixed-level full factorial (3-level categorical by two continuous)', { design: 'full', factors: [CAT, ...cont(['X', 'Y'], 0, 10)], seed: 5 });
design('replicates as blocks', { design: 'full', factors: cont(['A', 'B']), replicates: 3, blocks: 3, seed: 9 });
design('2^(5-1) resolution V with alias structure', { design: 'fractional', factors: F5, fraction: 1, seed: 21 });
design('2^(7-3) randomized', { design: 'fractional', factors: cont(['A', 'B', 'C', 'D', 'E', 'F', 'G']), fraction: 3, seed: 3, center_points: 3 });
design('2^(11-7) resolution III defaults to the table', { design: 'fractional', factors: cont('ABCDEFGHJKL'.split('')), fraction: 7, randomize: false });
design('fractional by resolution (6 factors, resolution IV)', { design: 'fractional', factors: cont('ABCDEF'.split('')), resolution: 4, seed: 2, blocks: 2 });
design('Plackett-Burman 12 runs with 11 factors', { design: 'plackett_burman', factors: cont(Array.from({ length: 11 }, (_, i) => `X${i + 1}`)), seed: 4 });
design('Plackett-Burman 20 runs for 14 factors', { design: 'plackett_burman', factors: cont(Array.from({ length: 14 }, (_, i) => `X${i + 1}`)), randomize: false });
design('Plackett-Burman 24 runs with a two-level categorical factor', { design: 'plackett_burman', factors: [{ name: 'Kit', type: 'categorical', levels: ['old', 'new'] }, ...cont(['P', 'Q', 'R', 'S', 'T', 'U', 'V', 'W', 'X', 'Y', 'Z', 'AA', 'AB'])], runs: 24, seed: 8 });
design('Box-Behnken 3 factors with default center points', { design: 'box_behnken', factors: F3, randomize: false });
design('Box-Behnken 4 factors, 5 center points', { design: 'box_behnken', factors: F4, center_points: 5, seed: 12 });
design('Box-Behnken 6 factors', { design: 'box_behnken', factors: cont(['A', 'B', 'C', 'D', 'E', 'F']), seed: 1 });
design('Box-Behnken 7 factors', { design: 'box_behnken', factors: cont(['A', 'B', 'C', 'D', 'E', 'F', 'G']), randomize: false });
design('central composite face-centered, 3 factors', { design: 'ccd', factors: F3, seed: 31 });
design('central composite rotatable, 4 factors, 6 center points', { design: 'ccd', factors: F4, ccd_alpha: 'rotatable', center_points: 6, seed: 31 });
design('central composite rotatable, 5 factors (half fraction)', { design: 'ccd', factors: F5, ccd_alpha: 'rotatable', randomize: false });
design('definitive screening design, 6 factors', { design: 'dsd', factors: cont(['A', 'B', 'C', 'D', 'E', 'F']), seed: 6 });
design('definitive screening design, 9 factors (conference matrix over GF(9))', { design: 'dsd', factors: cont('ABCDEFGHJ'.split('')), randomize: false });
design('definitive screening design, 11 factors with 2 extra center points', { design: 'dsd', factors: cont('ABCDEFGHJKL'.split('')), center_points: 2, seed: 14 });
design('D-optimal quadratic model, 3 factors, 12 runs', { design: 'd_optimal', factors: F3, runs: 12, model_type: 'quadratic', seed: 11, starts: 4 });
design('D-optimal with a categorical factor and interactions, default run count', { design: 'd_optimal', factors: [CAT, ...cont(['X', 'Y'], 0, 10)], model_type: 'interactions', seed: 41, starts: 5 });
design('D-optimal with listed terms and randomization off', { design: 'd_optimal', factors: F4, terms: [['T'], ['pH'], ['Mg'], ['Time'], ['T', 'pH'], ['T', 'T']], runs: 11, seed: 3, starts: 3, randomize: false });

const bad = (label, args) => cases.push({ label: `doe design error: ${label}`, op: 'doe', columns: {}, args: { mode: 'design', ...args } });
bad('high below low', { design: 'full', factors: [{ name: 'A', type: 'continuous', low: 5, high: 1 }] });
bad('categorical factor with one level', { design: 'full', factors: [{ name: 'A', type: 'categorical', levels: ['x'] }] });
bad('duplicate factor names', { design: 'full', factors: cont(['A', 'A']) });
bad('no standard fraction', { design: 'fractional', factors: cont(['A', 'B', 'C']), fraction: 2 });
bad('Box-Behnken with two factors', { design: 'box_behnken', factors: cont(['A', 'B']) });
bad('too many factors for definitive screening', { design: 'dsd', factors: cont('ABCDEFGHJKLMN'.split('')) });
bad('D-optimal with too few runs', { design: 'd_optimal', factors: F3, runs: 5, model_type: 'quadratic' });
bad('blocks that do not fit', { design: 'box_behnken', factors: F3, blocks: 2 });
bad('unknown model term', { design: 'd_optimal', factors: F3, terms: [['A'], ['Z']], runs: 6 });

// ---- evaluate ----
const ev = (label, columns, args) => cases.push({ label: `doe evaluate ${label}`, op: 'doe', columns, args: { mode: 'evaluate', ...args } });
ev('a built 2^(5-1) design, main effects', {}, { design: 'fractional', factors: F5, fraction: 1, seed: 1 });
ev('a built 2^(5-2) design (aliased main effects and two-factor interactions)', {}, { design: 'fractional', factors: F5, fraction: 2, seed: 1, model_type: 'main' });
ev('a built central composite design, quadratic model', {}, { design: 'ccd', factors: F3, seed: 5, model_type: 'quadratic' });
ev('a built D-optimal design with a categorical factor (multi-df power)', {}, { design: 'd_optimal', factors: [CAT, ...cont(['X', 'Y'], 0, 10)], model_type: 'interactions', seed: 41, starts: 3, runs: 18 });
ev('a built Plackett-Burman design with a different alpha and effect size', {}, { design: 'plackett_burman', factors: cont(Array.from({ length: 8 }, (_, i) => `X${i + 1}`)), seed: 2, alpha: 0.1, anticipated: 2, fds_samples: 400 });
const sd = R.ops.doe({}, { mode: 'design', design: 'box_behnken', factors: F4, seed: 9 });
const colsOf = (d, extra = {}) => Object.fromEntries([...d.columns.map((n, j) => [n, d.actual.map((r) => r[j])]), ...Object.entries(extra)]);
ev('a saved design given as a table (ranges taken from the factors)', colsOf(sd), { factors: F4, model_type: 'quadratic' });
ev('a saved design with ranges inferred from the data and missing rows dropped', (() => { const c = colsOf(sd); c.pH = c.pH.map((v, i) => (i === 3 ? null : v)); return c; })(), { factors: [{ name: 'T' }, { name: 'pH' }, { name: 'Mg' }, { name: 'Time' }], model_type: 'interactions' });
ev('singular model (too many terms for the runs)', colsOf(R.ops.doe({}, { mode: 'design', design: 'full', factors: F3, randomize: false })), { factors: F3, model_type: 'quadratic' });

// ---- analyze ----
const an = (label, columns, args) => cases.push({ label: `doe analyze ${label}`, op: 'doe', columns, args: { mode: 'analyze', ...args } });
const full3 = R.ops.doe({}, { mode: 'design', design: 'full', factors: F3, randomize: false, replicates: 2 });
const cc = (a, lo, hi) => (a - (lo + hi) / 2) / ((hi - lo) / 2);
const eps = normals(16, 501, 0, 0.3);
const y3 = full3.actual.map((r, i) => 50 + 6 * cc(r[0], 10, 20) + 3 * cc(r[1], 0, 5) - 2 * cc(r[0], 10, 20) * cc(r[1], 0, 5) + 0.5 * cc(r[2], 100, 200) + eps[i]);
an('2^3 with replicates, interactions, desirability to maximize', colsOf(full3, { Yield: y3 }), { factors: F3, responses: [{ name: 'Yield', goal: 'maximize' }], model_type: 'interactions' });
an('2^3 with listed terms and a minimize goal with limits', colsOf(full3, { Cost: y3.map((v) => 100 - v) }), { factors: F3, responses: [{ name: 'Cost', goal: 'minimize', lower: 40, upper: 60 }], terms: [['A'], ['B'], ['A', 'B']], confidence: 0.9 });
const full3b = R.ops.doe({}, { mode: 'design', design: 'full', factors: F3, randomize: false });
an('saturated 2^3 (Lenth margin of error, no error degrees of freedom)', colsOf(full3b, { y: full3b.actual.map((r, i) => 10 + 4 * cc(r[0], 10, 20) - 2.5 * cc(r[1], 0, 5) + 0.8 * cc(r[0], 10, 20) * cc(r[2], 100, 200) + 0.1 * i) }), { factors: F3, responses: [{ name: 'y' }], model_type: 'full_factorial' });
const pb = R.ops.doe({}, { mode: 'design', design: 'plackett_burman', factors: cont(Array.from({ length: 9 }, (_, i) => `X${i + 1}`)), seed: 3 });
const pbe = normals(12, 502, 0, 0.2);
an('Plackett-Burman screening of 9 factors with an aliased-free main effects model', colsOf(pb, { y: pb.coded.map((r, i) => 20 + 3 * r[0] - 2 * r[4] + 1.2 * r[7] + pbe[i]) }), { factors: cont(Array.from({ length: 9 }, (_, i) => `X${i + 1}`)), responses: [{ name: 'y' }] });
const ccd = R.ops.doe({}, { mode: 'design', design: 'ccd', factors: F3, ccd_alpha: 'rotatable', seed: 8 });
const cce = normals(ccd.n, 503, 0, 0.25);
const yq = ccd.coded.map((r, i) => 70 + 4 * r[0] - 3 * r[1] + 1 * r[2] - 5 * r[0] * r[0] - 2 * r[1] * r[1] + 1.5 * r[0] * r[1] + cce[i]);
const ycost = ccd.coded.map((r, i) => 20 + 2 * r[0] + 1 * r[1] * r[1] + 0.5 * r[2] + cce[(i + 3) % ccd.n]);
an('central composite with a quadratic model and two responses (maximize and match target)', colsOf(ccd, { Yield: yq, Cost: ycost }), { factors: F3, responses: [{ name: 'Yield', goal: 'maximize' }, { name: 'Cost', goal: 'match', target: 21, lower: 18, upper: 26 }], model_type: 'quadratic' });
const mixed = R.ops.doe({}, { mode: 'design', design: 'full', factors: [CAT, ...cont(['X', 'Y'], 0, 10)], seed: 5, replicates: 2 });
const me = normals(mixed.n, 504, 0, 0.4);
const effect = { Tris: 0, HEPES: 2, MOPS: -1 };
const ym = mixed.actual.map((r, i) => 5 + effect[r[0]] + 0.3 * r[1] - 0.1 * r[2] + 0.02 * r[1] * r[2] + me[i]);
an('categorical factor (3 levels) with continuous factors and interactions', colsOf(mixed, { y: ym }), { factors: [{ name: 'Buffer', type: 'categorical', levels: ['Tris', 'HEPES', 'MOPS'] }, ...cont(['X', 'Y'], 0, 10)], responses: [{ name: 'y' }], model_type: 'interactions' });
an('categorical levels inferred from the data, missing response and factor values', (() => { const c = colsOf(mixed, { y: ym.map((v, i) => (i === 2 ? null : v)) }); c.X = c.X.map((v, i) => (i === 5 ? null : v)); return c; })(), { factors: [{ name: 'Buffer' }, { name: 'X' }, { name: 'Y' }], responses: [{ name: 'y' }], model_type: 'main' });
const ff = R.ops.doe({}, { mode: 'design', design: 'fractional', factors: F5, fraction: 2, randomize: false });
an('aliased columns in a 2^(5-2) design with all two-factor interactions (Biased terms)', colsOf(ff, { y: ff.coded.map((r, i) => 4 + 2 * r[0] + r[1] * 1.5 + 0.2 * i) }), { factors: F5, responses: [{ name: 'y' }], model_type: 'interactions' });
an('bad response goal', colsOf(full3, { Yield: y3 }), { factors: F3, responses: [{ name: 'Yield', goal: 'wish' }] });
an('too few complete runs', { A: [1, 2, null], B: [1, 2, 3], y: [1, 2, 3] }, { factors: [{ name: 'A' }, { name: 'B' }], responses: [{ name: 'y' }] });
an('unknown response column', colsOf(full3, {}), { factors: F3, responses: [{ name: 'nope' }] });
