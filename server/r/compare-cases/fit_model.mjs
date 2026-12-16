// Cases for op fit_model (Fit Model: Standard Least Squares and Nominal Logistic) in ui/kit-r-fit_model.js
// against r/op_fit_model.R. Every case turns on the heavy reports (LS means with Tukey, leverage plots, VIF) so the
// parameter tables, effect tests, expanded estimates, diagnostics and plot data are compared term by term; the model
// matrix (column order, effect coding, centering, labels) is part of every result (`columns`, `parameter_estimates`).
import { students, measures, col, normals, rng, round1 } from '../compare-lib.mjs';

export const cases = [];
const S = col(students, 'age', 'height', 'weight', 'sex'), M = col(measures, 'group', 'gene_a', 'gene_b', 'gene_c', 'gene_d', 'score', 'qc');
const CONT = new Set(['age', 'height', 'weight', 'gene_a', 'gene_b', 'gene_c', 'gene_d', 'score', 'x1', 'x2', 'g2']); // x1, x2 and g2 are the collinear columns of the rank-deficiency cases: continuous
const add = (label, columns, ys, terms, extra = {}, nominal = []) => {
  const types = {};
  for (const n of Object.keys(columns)) types[n] = CONT.has(n) && !nominal.includes(n) ? 'continuous' : (n.length === 1 && n >= 'x' && n <= 'z' && !nominal.includes(n) ? 'continuous' : 'nominal');
  cases.push({ label: `fit_model ${label}`, op: 'fit_model', columns, args: { ys, personality: 'ls', terms, types, details: true, leverage: true, vif: true, ...extra } });
};
const T = (...t) => t.map((x) => x.split('*'));

add('main effects group and gene_a on score', M, ['score'], T('group', 'gene_a'));
add('interaction group by gene_a on score', M, ['score'], T('group', 'gene_a', 'group*gene_a'));
add('quadratic gene_a on score', M, ['score'], T('gene_a', 'gene_a*gene_a'));
add('response surface gene_a gene_b on score', M, ['score'], T('gene_a', 'gene_b', 'gene_a*gene_b', 'gene_a*gene_a', 'gene_b*gene_b'));
add('nominal by continuous interaction sex by height on weight', S, ['weight'], T('sex', 'height', 'sex*height'));
add('no centering of polynomial terms', M, ['score'], T('gene_a', 'gene_a*gene_a'), { center: false });
add('numeric nominal levels sort numerically (age as nominal)', S, ['weight'], T('age', 'sex'), {}, ['age']);

// two nominal factors, unbalanced cells (qc is mostly pass), with LS means for the interaction cells
add('two nominal factors unbalanced group by qc on score', M, ['score'], T('group', 'qc', 'group*qc'));
add('three nominal factors with a three-way interaction', { a: Array.from({ length: 48 }, (_, i) => ['p', 'q'][i % 2]), b: Array.from({ length: 48 }, (_, i) => ['u', 'v', 'w'][Math.floor(i / 2) % 3]), c: Array.from({ length: 48 }, (_, i) => ['k', 'l'][Math.floor(i / 6) % 2]), y: normals(48, 301, 10, 2) }, ['y'], T('a', 'b', 'c', 'a*b', 'a*c', 'b*c', 'a*b*c'));

// rank deficiency: a collinear column, and an empty cell that aliases an interaction column
const x1 = normals(30, 310, 5, 2);
add('rank-deficient: a column that is twice another', { x1, x2: x1.map((v) => 2 * v), g: Array.from({ length: 30 }, (_, i) => ['a', 'b', 'c'][i % 3]), y: normals(30, 311, 3, 1).map((v, i) => v + 0.5 * x1[i]) }, ['y'], T('g', 'x1', 'x2'));
const cellA = [], cellB = [];
for (const [a, b, k] of [['p', 'u', 6], ['p', 'v', 5], ['q', 'u', 4], ['q', 'v', 0], ['r', 'u', 3], ['r', 'v', 6]]) for (let i = 0; i < k; i++) { cellA.push(a); cellB.push(b); }
add('rank-deficient: an empty cell (A by B with no q,v rows)', { A: cellA, B: cellB, y: normals(cellA.length, 312, 8, 1.5) }, ['y'], T('A', 'B', 'A*B'));

// weights and frequencies
const wt = normals(120, 320, 1, 0.2).map((v) => Math.abs(v) + 0.2), fq = Array.from({ length: 120 }, (_, i) => 1 + (i % 4));
add('weights', { ...M, wt }, ['score'], T('group', 'gene_a'), { weight: 'wt' });
add('frequencies', { ...M, fq }, ['score'], T('group', 'gene_a', 'group*gene_a'), { freq: 'fq' });
add('weights and frequencies together', { ...M, wt, fq }, ['score'], T('group', 'gene_a'), { weight: 'wt', freq: 'fq' });

// two Y columns, one report each
add('two Y columns', M, ['score', 'gene_b'], T('group', 'gene_a'));
// replicated points give a lack of fit test
const xr = round1(normals(60, 330, 10, 3));
add('lack of fit with replicated x', { x: xr, y: xr.map((v, i) => 2 + 0.5 * v + 0.03 * v * v + normals(60, 331, 0, 1)[i]) }, ['y'], T('x'));
// variance inflation: correlated predictors
add('VIF with correlated genes', M, ['score'], T('gene_a', 'gene_b', 'gene_c', 'gene_d'));
add('missing values in Y, a factor and a covariate', { ...M, score: M.score.map((v, i) => (i % 13 === 4 ? null : v)), group: M.group.map((v, i) => (i % 17 === 6 ? null : v)), gene_a: M.gene_a.map((v, i) => (i % 11 === 3 ? null : v)) }, ['score'], T('group', 'gene_a', 'group*gene_a'));
add('tiny and large magnitudes', { x: normals(40, 340, 0.00002, 0.00001), g: Array.from({ length: 40 }, (_, i) => ['a', 'b'][i % 2]), y: normals(40, 341, 3e6, 1e5) }, ['y'], T('x', 'g'));
add('a strong effect (very small p-values)', { x: normals(80, 342, 0, 1), g: Array.from({ length: 80 }, (_, i) => ['a', 'b', 'c', 'd'][i % 4]), y: normals(80, 343, 0, 0.05).map((v, i) => v + 3 * [0, 1, 2, 3][i % 4]) }, ['y'], T('g'));
add('90 percent confidence', M, ['score'], T('group', 'gene_a'), { confidence: 0.9 });

// logistic personality
const logi = (label, columns, ys, terms, extra = {}, nominal = []) => {
  add(label, columns, ys, terms, extra, nominal); const c = cases[cases.length - 1]; c.args.personality = 'logistic'; c.label = `fit_model logistic ${label}`;
};
logi('qc on group and gene_a', M, ['qc'], T('group', 'gene_a'));
logi('qc on group and gene_a with an interaction', M, ['qc'], T('group', 'gene_a', 'group*gene_a'));
logi('qc on a quadratic in score', M, ['qc'], T('score', 'score*score'));
logi('sex on height and weight (students)', S, ['sex'], T('height', 'weight'));
logi('qc with frequencies and weights', { ...M, wt, fq }, ['qc'], T('group', 'gene_a'), { weight: 'wt', freq: 'fq' });
logi('qc with a collinear covariate (aliased column)', { ...M, g2: M.gene_a.map((v) => 3 * v) }, ['qc'], T('gene_a', 'g2'));
logi('two Y reports (qc and a derived two-level column)', { ...M, hi: M.score.map((v) => (v > 60 ? 'high' : 'low')) }, ['qc', 'hi'], T('gene_a'));

// errors
const E = (label, columns, ys, terms, extra = {}, nominal = [], logistic = false) => { add(label, columns, ys, terms, extra, nominal); const c = cases[cases.length - 1]; if (logistic) c.args.personality = 'logistic'; c.label = `fit_model error ${label}`; };
E('a term naming a missing column', M, ['score'], T('group', 'nosuch'));
E('a constant column as an effect', { ...M, k: M.score.map(() => 4) }, ['score'], T('group', 'k'));
E('more terms than rows', { x: [1, 2, 3, 4], z: [2, 1, 4, 3.5], w: [5, 2, 1, 9], y: [3, 4, 2, 8] }, ['y'], T('x', 'z', 'w', 'x*z', 'x*w'));
E('a constant response', { x: normals(10, 350), y: new Array(10).fill(7) }, ['y'], T('x'));
E('a quadratic of a nominal column', M, ['score'], T('group*group'));
E('fewer than three rows', { x: [1, 2], y: [3, 4] }, ['y'], T('x'));
E('logistic with three levels of Y', M, ['group'], T('gene_a'), {}, ['group'], true);
E('logistic perfectly separated', { x: [1, 2, 3, 4, 5, 6, 7, 8], y: ['a', 'a', 'a', 'a', 'b', 'b', 'b', 'b'] }, ['y'], T('x'), {}, [], true);
E('logistic with a single level of Y', { x: normals(8, 351), y: new Array(8).fill('a') }, ['y'], T('x'), {}, [], true);
// Pure error that is zero to rounding: identical replicates (0.1 summed three times is not exactly three times 0.1) give no lack of fit F.
const xz = Array.from({ length: 18 }, (_, i) => 1 + Math.floor(i / 3));
add('lack of fit with identical replicates: pure error zero to rounding gives no F ratio', { x: xz, y: xz.map((v) => 0.1 * v * v) }, ['y'], T('x'));

// Exact fits (round seven): a residual sum of squares that is zero to rounding relative to the total gives RMSE 0, R square 1, and missing
// (null) standard errors, t and F ratios and p values, with a note, identically in R and JavaScript. check() asserts that on the R result.
const exactCheck = (r) => {
  const q = r.reports?.[0]; if (!q) return `no report: ${JSON.stringify(r).slice(0, 80)}`;
  const nulls = [...q.parameter_estimates.filter((p) => !p.biased).flatMap((p) => [p.std_error, p.t_ratio, p.prob_t]), q.anova[0].f_ratio, q.anova[0].prob_f, ...q.effect_tests.flatMap((e) => [e.f_ratio, e.prob_f])];
  const lsm = (q.effect_details ?? []).flatMap((d) => d.lsmeans.map((l) => l.std_error));
  const bad = [q.summary_of_fit.rmse !== 0 && 'rmse ' + q.summary_of_fit.rmse, q.summary_of_fit.rsquare !== 1 && 'rsquare ' + q.summary_of_fit.rsquare, nulls.some((v) => v != null) && 'a statistic is not null', lsm.some((v) => v != null) && 'an LS mean standard error is not null', !(q.exact_fit === true && /exact/.test(q.note || '')) && 'no note', q.residual.some((v) => v !== 0) && 'a residual is not 0', q.lack_of_fit && 'lack of fit'].filter(Boolean);
  return bad.length ? bad.join('; ') : null;
};
const addExact = (label, columns, ys, terms, extra = {}) => { add(label, columns, ys, terms, extra); cases[cases.length - 1].base = { op: 'describe', check: exactCheck }; };
const ex = Array.from({ length: 24 }, (_, i) => i + 1), ef = ex.map((_, i) => 'ABC'[i % 3]);
addExact('exact fit: y = 2x + 1 with a nominal factor gives RMSE 0 and no standard errors or F', { x: ex, f: ef, y: ex.map((v) => 2 * v + 1) }, ['y'], T('x', 'f'));
addExact('exact fit with weights and frequencies', { x: ex, f: ef, y: ex.map((v) => 0.1 * v + 3), wt: ex.map((_, i) => 1 + (i % 4)), fq: ex.map((_, i) => 1 + (i % 2)) }, ['y'], T('x', 'f'), { weight: 'wt', freq: 'fq' });
addExact('exact fit: every group constant but different (zero within-group variance)', { f: ef, y: ef.map((f) => ({ A: 1, B: 2, C: 3 })[f]) }, ['y'], T('f'));
addExact('exact fit with an interaction and a quadratic (all details)', { x: ex, f: ef, y: ex.map((v, i) => 1 + 0.5 * v + 0.01 * v * v + (i % 3)) }, ['y'], T('x', 'f', 'x*x', 'x*f'));
// a near miss stays a fit: a tiny residual that is not zero to rounding keeps its standard errors
add('almost exact fit: residuals of one part in 1e4 of the scale keep their standard errors', { x: ex, y: ex.map((v, i) => 2 * v + 1 + 1e-3 * ((i * 7) % 5 - 2)) }, ['y'], T('x'));
