// Cases for Y by X (Bivariate, Oneway, Contingency, Logistic, assumption checks) and Matched Pairs.
import { students, measures, col, normals, rng, round1 } from '../../compare-lib.mjs';

export const cases = [];
const add = (platform, label, op, ref, columns, args, extra = {}) => cases.push({ platform, label, op, ref, columns, args, ...extra });
const S = col(students, 'age', 'height', 'weight', 'sex'), M = col(measures, 'group', 'gene_a', 'gene_b', 'gene_c', 'score', 'qc');
const lev = (n, names) => Array.from({ length: n }, (_, i) => names[i % names.length]);

// ---- Bivariate
const B = 'Y by X: Bivariate';
const BIV = (extra) => ({ x: 'height', y: 'weight', log_x: false, log_y: false, degree: 1, options: [], fits: ['fit_line'], lambda: 1, ellipses: [], nonpar: false, ...extra });
const r1 = rng(11); const hetero = { x: Array.from({ length: 80 }, (_, i) => 1 + i / 8), y: [] }; hetero.y = hetero.x.map((v) => 3 + 2 * v + (r1() - 0.5) * v * 2);
const curved = { x: round1(normals(70, 21, 5, 2)), y: [] }; curved.y = curved.x.map((v, i) => 2 + 0.5 * v + 0.3 * v * v + normals(70, 22)[i]);
for (const [lab, colm, a] of [
  ['height weight line', S, {}], ['degree 2', S, { degree: 2, fits: ['poly2'] }], ['degree 3, all polynomial fits and mean', S, { degree: 3, fits: ['fit_mean', 'fit_line', 'poly2', 'poly3'] }],
  ['log10 x', S, { log_x: true }], ['log10 y, degree 2', S, { log_y: true, degree: 2, fits: ['poly2', 'fit_line'] }],
  ['ellipses and nonparametric', S, { ellipses: [0.9, 0.95, 0.99], nonpar: true }], ['orthogonal fit', S, { fits: ['fit_line', 'orthogonal'] }],
  ['age (replicated x, lack of fit) degree 2', S, { x: 'age', y: 'weight', fits: ['fit_line', 'poly2'], degree: 2 }],
  ['measures gene_a gene_b', M, { x: 'gene_a', y: 'gene_b', nonpar: true, ellipses: [0.95], fits: ['fit_line', 'orthogonal'] }],
  ['score by gene_a degree 3', M, { x: 'gene_a', y: 'score', degree: 3, fits: ['poly3', 'fit_mean'] }],
  ['heteroscedastic seeded', hetero, { x: 'x', y: 'y', fits: ['fit_line', 'orthogonal'], nonpar: true }],
  ['curved seeded, degree 2 with replicated x', curved, { x: 'x', y: 'y', degree: 2, fits: ['fit_line', 'poly2', 'poly3'] }],
  ['missing values', { ...S, height: S.height.map((v, i) => (i % 9 === 4 ? null : v)) }, {}],
]) add(B, 'fits, intervals, lack of fit, orthogonal, ellipses, rank correlations: ' + lab, 'fit_bivariate', 'fit_bivariate', colm, BIV(a));
for (const [lab, colm, a] of [
  ['height weight', S, {}], ['degree 2', S, { degree: 2 }], ['age weight (replicated x)', S, { x: 'age', y: 'weight' }], ['heteroscedastic seeded', hetero, { x: 'x', y: 'y' }],
  ['curved seeded degree 1 (lack of fit)', curved, { x: 'x', y: 'y' }], ['measures gene_a gene_b', M, { x: 'gene_a', y: 'gene_b' }],
]) add(B, 'Shapiro-Wilk, Breusch-Pagan, Cook, lack of fit: ' + lab, 'bivariate_extras', 'bivariate_extras', colm, BIV(a));

// ---- Oneway
const O = 'Y by X: Oneway';
const ONE = (extra) => ({ x: 'sex', y: 'height', log_y: false, options: [], ...extra });
const ALLONE = ['means_sd', 'student', 'tukey', 'unequal_var', 'wilcoxon'];
const unbalanced = { g: Array.from({ length: 25 }, (_, i) => (i < 3 ? 'small' : i < 10 ? 'mid' : 'large')), y: normals(25, 61, 0, 1).map((v, i) => v + (i < 3 ? 2 : 0)) };
const tied = { g: lev(36, ['a', 'b', 'c', 'd']), y: round1(normals(36, 60, 10, 1)) };
const hv = { g: lev(60, ['lo', 'hi']), y: normals(60, 62, 0, 1).map((v, i) => 10 + v * (i % 2 === 0 ? 1 : 6)) };
const five = { g: lev(75, ['A', 'B', 'C', 'D', 'E']), y: normals(75, 65, 20, 3).map((v, i) => v + (i % 5) * 0.8) };
for (const [lab, colm, a] of [
  ['height by sex', S, {}], ['weight by sex, log10', S, { y: 'weight', log_y: true }], ['score by group (3 levels)', M, { x: 'group', y: 'score' }], ['gene_a by qc', M, { x: 'qc', y: 'gene_a' }],
  ['ties, four levels', tied, { x: 'g', y: 'y' }], ['unbalanced groups', unbalanced, { x: 'g', y: 'y' }], ['unequal variances', hv, { x: 'g', y: 'y' }], ['five levels', five, { x: 'g', y: 'y' }],
]) add(O, 'ANOVA, means, Welch, Student and Tukey comparisons, variance tests, Kruskal-Wallis: ' + lab, 'fit_oneway', 'fit_oneway', colm, ONE({ options: ALLONE, ...a }));
// The raw op `oneway` of r/ops.R (the base of fit_oneway): its Welch t ratio has the sign of mean(level 1) - mean(level 2) while its
// difference is mean(level 2) - mean(level 1). op_fit_oneway (r/op_fit_extra.R) reverses the t ratio, so the tile never shows it.
for (const [lab, colm, a] of [['height by sex', S, {}], ['weight by sex, log10', S, { y: 'weight', log_y: true }], ['gene_a by qc', M, { x: 'qc', y: 'gene_a' }]])
  add(O, 'raw oneway op: ANOVA, means, Welch: ' + lab, 'oneway', 'fit_oneway', colm, ONE(a), {
    known: [{ path: /^welch_t\.t_ratio$/, kind: 'defect', note: 'the raw op oneway reports the Welch t ratio with the opposite sign of its own difference (difference = mean of level 2 minus level 1, t ratio from t.test = level 1 minus level 2). op_fit_oneway corrects it.' }] });
for (const [lab, colm, a] of [
  ['height by sex', S, { equivalence_margin: 2 }], ['height by sex, Welch', S, { equivalence_margin: 2, equivalence_unequal_var: true }], ['weight by sex log10', S, { y: 'weight', log_y: true, equivalence_margin: 0.05 }],
  ['score by group (3 levels)', M, { x: 'group', y: 'score', equivalence_margin: 0.5 }], ['score by group, Welch', M, { x: 'group', y: 'score', equivalence_margin: 0.5, equivalence_unequal_var: true }],
  ['ties, four levels', tied, { x: 'g', y: 'y', equivalence_margin: 1 }], ['unbalanced', unbalanced, { x: 'g', y: 'y', equivalence_margin: 1, equivalence_unequal_var: true }],
  ['unequal variances', hv, { x: 'g', y: 'y' }], ['five levels', five, { x: 'g', y: 'y', equivalence_margin: 2 }],
]) add(O, 'assumption checks, effect sizes (noncentral t), TOST: ' + lab, 'oneway_extras', 'oneway_extras', colm, ONE(a), {
  known: [{ path: /(d_lower|d_upper|g_lower|g_upper)$/, note: 'ours is the large-sample normal interval (Hedges and Olkin 1985), stated in the op as approximate; the reference inverts the noncentral t. The exact (noncentral t) interval is not implemented.' }] });

// ---- Contingency
const C = 'Y by X: Contingency';
const sexQc = { sex: students.columns.sex.concat(students.columns.sex, students.columns.sex).slice(0, 120), qc: measures.columns.qc };
const r2 = rng(70); const big2 = { a: Array.from({ length: 200 }, () => (r2() < 0.45 ? 'x' : 'y')), b: Array.from({ length: 200 }, () => (r2() < 0.6 ? 'yes' : 'no')) };
const strong = { a: Array.from({ length: 60 }, (_, i) => (i < 30 ? 'A' : 'B')), b: Array.from({ length: 60 }, (_, i) => (i < 27 || i >= 55 ? 'hit' : 'miss')) };
const zeroCell = { a: ['u', 'u', 'u', 'u', 'v', 'v', 'v', 'v', 'v'], b: ['p', 'p', 'p', 'p', 'p', 'q', 'q', 'q', 'q'] };
const CON = (extra) => ({ x: 'sex', y: 'qc', options: ['fisher', 'relrisk', 'oddsratio'], ...extra });
for (const [lab, colm, a] of [['sex by qc', sexQc, {}], ['group by qc (3 x 2)', M, { x: 'group', y: 'qc' }], ['200 rows, 2 x 2', big2, { x: 'a', y: 'b' }], ['strong association', strong, { x: 'a', y: 'b' }], ['students sex by height-band', { sex: S.sex, band: S.height.map((v) => (v > 69 ? 'tall' : 'short')) }, { x: 'sex', y: 'band' }]])
  add(C, 'chi-square, likelihood ratio, Fisher exact, odds ratio, relative risk: ' + lab, 'fit_contingency', 'fit_contingency', colm, CON(a), {
    known: [{ path: /(odds_ratio\.(lower|upper)_95|relative_risk\[\d\]\.(lower|upper)_95)$/, note: 'the op uses the rounded z = 1.96 for the Woolf and Katz intervals; the reference uses qnorm(0.975) = 1.959964.' }] });
add(C, 'zero cell: Fisher exact and conditional odds ratio (0.5 correction for the Woolf interval)', 'fit_contingency', 'fit_contingency', zeroCell, CON({ x: 'a', y: 'b', options: ['fisher'] }));

// ---- Logistic
const L = 'Y by X: Logistic';
const sr = rng(81); const strongL = { x: normals(60, 82, 0, 1), y: [] }; strongL.y = strongL.x.map((v) => (v + (sr() - 0.5) * 3 > 0 ? 'pos' : 'neg'));
const rounded = { x: round1(normals(80, 83, 10, 3)), y: normals(80, 84, 0, 1).map((v) => (v > 0.2 ? 'yes' : 'no')) };
const big = { x: normals(400, 91, 0, 1), y: [] }; { const q = rng(92); big.y = big.x.map((v) => (q() < 1 / (1 + Math.exp(-(0.4 + 1.1 * v))) ? 'case' : 'ctrl')); }
for (const [lab, colm, a] of [['sex by height', S, { x: 'height', y: 'sex' }], ['sex by weight', S, { x: 'weight', y: 'sex' }], ['sex by age (replicated x)', S, { x: 'age', y: 'sex' }], ['qc by gene_a', M, { x: 'gene_a', y: 'qc' }],
  ['qc by score', M, { x: 'score', y: 'qc' }], ['strong effect, overlap', strongL, { x: 'x', y: 'y' }], ['rounded x, many replicates', rounded, { x: 'x', y: 'y' }], ['n=400 seeded, true slope 1.1', big, { x: 'x', y: 'y' }]])
  add(L, 'glm() at its default stopping rule: ' + lab, 'fit_logistic', 'fit_logistic_glm', colm, a),
  add(L, 'maximum likelihood fit run to convergence, standard errors, deviance, lack of fit: ' + lab, 'fit_logistic', 'fit_logistic', colm, a, {
    known: [{ path: /^parameter_estimates\[/, note: 'stopping rule: the op stops glm when the relative deviance change is below 1e-8 (glm default); the reference iterates Newton-Raphson to 1e-13. glm run with epsilon 1e-14 reproduces the reference, glm run with its default reproduces the op.' }] });

// ---- Matched Pairs
const P = 'Matched Pairs';
const truth = normals(60, 801, 50, 15).map((v) => Math.abs(v) + 5), nA = normals(60, 802, 0, 1.5), nB = normals(60, 803, 0, 2.5);
const methods = { a: truth.map((v, i) => v + nA[i]), b: truth.map((v, i) => 2 + 1.05 * v + nB[i]) };
const ALL = ['bland_altman', 'ba_percent', 'passing_bablok', 'deming', 'scatter'];
const tiedA = round1(normals(40, 810, 20, 5)).map((v) => Math.round(v)), tiedB = tiedA.map((v, i) => v + (i % 4 === 0 ? 0 : i % 3 === 0 ? 1 : -1));
const neg = { a: [1, 2, 3, 4, 5, 6, 7, 8], b: [20, 17.5, 14, 12.1, 8.3, 6.2, 2.9, 1] };
const mpCases = [
  ['students height weight', S, { y1: 'height', y2: 'weight', options: ALL }], ['synthetic methods with bias and proportional error', methods, { y1: 'a', y2: 'b', options: ALL }],
  ['alpha 0.1, Deming ratio 2', methods, { y1: 'a', y2: 'b', options: ALL, alpha: 0.1, deming_ratio: 2 }],
  ['by grouping column', { ...methods, g: lev(60, ['lab1', 'lab2', 'lab3']) }, { y1: 'a', y2: 'b', by: 'g', options: ALL }],
  ['measures pairs by qc', M, { pairs: [{ y1: 'gene_a', y2: 'gene_b' }, { y1: 'gene_c', y2: 'score' }], by: 'qc', options: ['bland_altman', 'ba_percent', 'passing_bablok', 'deming'] }],
  ['ties and zero differences', { a: tiedA, b: tiedB }, { y1: 'a', y2: 'b', options: ALL }],
  ['missing values', { a: methods.a.map((v, i) => (i % 7 === 3 ? null : v)), b: methods.b.map((v, i) => (i % 11 === 5 ? null : v)) }, { y1: 'a', y2: 'b', options: ALL }],
  ['n = 3', { a: [1, 2, 4], b: [1.2, 2.9, 4.1] }, { y1: 'a', y2: 'b', options: ALL }], ['negative association (slopes below -1)', neg, { y1: 'a', y2: 'b', options: ['passing_bablok', 'deming', 'scatter', 'bland_altman'] }],
  ['n = 200', { a: normals(200, 820, 100, 20), b: normals(200, 821, 103, 21) }, { y1: 'a', y2: 'b', options: ALL }],
  ['limit_multiplier 2 (Bland and Altman 1986), alpha 0.1', methods, { y1: 'a', y2: 'b', options: ['bland_altman', 'ba_percent'], alpha: 0.1, limit_multiplier: 2 }],
  ['limit_multiplier 2.5 by grouping column', { ...methods, g: lev(60, ['lab1', 'lab2']) }, { y1: 'a', y2: 'b', by: 'g', options: ['bland_altman', 'ba_percent'], limit_multiplier: 2.5 }],
  ['Passing-Bablok at 1301 pairs (above the former 1000 limit)', (() => { const a = Array.from({ length: 1301 }, (_, i) => 50 + 10 * Math.sin(i * 1.7) + (i % 13)); return { a, b: a.map((v, i) => 1.02 * v + 2 + Math.cos(i * 0.31) * 3) }; })(), { y1: 'a', y2: 'b', options: ['passing_bablok', 'bland_altman'] }],
];
for (const [lab, colm, a] of mpCases) add(P, 'paired t, signed rank, sign test, Bland-Altman, Passing-Bablok, Deming, OLS: ' + lab, 'matched_pairs', 'matched_pairs', colm, a);
for (const [lab, colm, a] of [['synthetic methods', methods, { y1: 'a', y2: 'b', options: [], equivalence_margin: 6 }], ['students height weight', S, { y1: 'height', y2: 'weight', options: [] }], ['by grouping column', { ...methods, g: lev(60, ['lab1', 'lab2', 'lab3']) }, { y1: 'a', y2: 'b', by: 'g', options: [], equivalence_margin: 6 }],
  ['small n', { a: [1, 2, 4, 5.5, 6, 8], b: [1.2, 2.9, 4.1, 5.0, 7.7, 8.2] }, { y1: 'a', y2: 'b', options: [], equivalence_margin: 1, alpha: 0.1 }]])
  add(P, 'normality, proportional bias, d_z (noncentral t), TOST: ' + lab, 'matched_pairs_extras', 'matched_pairs_extras', colm, a, {
    known: [{ path: /(effect_size\.(lower|upper|g_lower|g_upper))$/, note: 'ours is the large-sample normal interval for d_z (Hedges and Olkin 1985), documented as approximate; the reference inverts the noncentral t.' }] });
