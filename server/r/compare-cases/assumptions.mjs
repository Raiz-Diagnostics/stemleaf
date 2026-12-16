// Cases for ops oneway_extras, bivariate_extras and matched_pairs_extras in ui/kit-r-assumptions.js against
// r/op_assumptions.R: assumption checks, the advice lines (text and option exactly), effect sizes and TOST equivalence tests.
// The data are chosen so that every advice rule fires in at least one case and stays quiet in another.
import { students, measures, col, normals, rng, round1 } from '../compare-lib.mjs';

export const cases = [];
const add = (label, op, columns, args) => cases.push({ label, op, columns, args });
const S = col(students, 'age', 'height', 'weight', 'sex'), M = col(measures, 'group', 'gene_a', 'gene_b', 'gene_c', 'score', 'qc');
const lev = (n, names) => Array.from({ length: n }, (_, i) => names[i % names.length]);

// ---------------------------------------------------------------- oneway
const ONE = (extra) => ({ x: 'sex', y: 'height', log_y: false, ...extra });
add('oneway height by sex', 'oneway_extras', S, ONE({}));
add('oneway height by sex with a margin (pooled TOST)', 'oneway_extras', S, ONE({ equivalence_margin: 2 }));
add('oneway height by sex with a margin (Welch TOST)', 'oneway_extras', S, ONE({ equivalence_margin: 2, equivalence_unequal_var: true }));
add('oneway height by sex with a wide margin (equivalent)', 'oneway_extras', S, ONE({ equivalence_margin: 20 }));
add('oneway weight by sex log_y with a small margin', 'oneway_extras', S, ONE({ y: 'weight', log_y: true, equivalence_margin: 0.05 }));
add('oneway score by group (three levels) with a margin', 'oneway_extras', M, ONE({ x: 'group', y: 'score', equivalence_margin: 0.5 }));
add('oneway score by group (three levels) Welch margin', 'oneway_extras', M, ONE({ x: 'group', y: 'score', equivalence_margin: 0.5, equivalence_unequal_var: true }));
add('oneway gene_a by qc', 'oneway_extras', M, ONE({ x: 'qc', y: 'gene_a' }));
const tied = { g: lev(36, ['a', 'b', 'c', 'd']), y: round1(normals(36, 60, 10, 1)) };
add('oneway ties four levels (six pairs)', 'oneway_extras', tied, ONE({ x: 'g', y: 'y', equivalence_margin: 1 }));
const unbalanced = { g: Array.from({ length: 25 }, (_, i) => (i < 3 ? 'small' : i < 10 ? 'mid' : 'large')), y: normals(25, 61, 0, 1).map((v, i) => v + (i < 3 ? 2 : 0)) };
add('oneway unbalanced groups (small groups, ratio above 3)', 'oneway_extras', unbalanced, ONE({ x: 'g', y: 'y', equivalence_margin: 1, equivalence_unequal_var: true }));
const singleton = { g: ['one', 'two', 'two', 'two', 'two', 'three', 'three', 'three'], y: [5, 1, 2, 3, 2.5, 7, 8, 7.5] };
add('oneway a level with one observation', 'oneway_extras', singleton, ONE({ x: 'g', y: 'y', equivalence_margin: 2 }));
add('oneway a level with one observation, Welch margin (message for its pairs)', 'oneway_extras', singleton, ONE({ x: 'g', y: 'y', equivalence_margin: 2, equivalence_unequal_var: true }));
const constantGroup = { g: ['a', 'a', 'a', 'b', 'b', 'b', 'c', 'c', 'c'], y: [2, 2, 2, 1, 3, 2, 5, 4, 6] };
add('oneway a constant group (zero variance)', 'oneway_extras', constantGroup, ONE({ x: 'g', y: 'y', equivalence_margin: 1, equivalence_unequal_var: true }));
add('oneway all groups constant (zero pooled SD)', 'oneway_extras', { g: ['a', 'a', 'a', 'b', 'b', 'b'], y: [1, 1, 1, 2, 2, 2] }, ONE({ x: 'g', y: 'y', equivalence_margin: 1 }));
add('oneway one level error', 'oneway_extras', { g: ['a', 'a', 'a'], y: [1, 2, 3] }, ONE({ x: 'g', y: 'y' }));
add('oneway margin must be positive', 'oneway_extras', S, ONE({ equivalence_margin: -1 }));
add('oneway missing values', 'oneway_extras', { ...S, height: S.height.map((v, i) => (i % 5 === 0 ? null : v)) }, ONE({ equivalence_margin: 3 }));
// unequal variances: group spread grows by a factor of 6
const hv = { g: lev(60, ['lo', 'hi']), y: normals(60, 62, 0, 1).map((v, i) => 10 + v * (i % 2 === 0 ? 1 : 6)) };
add('oneway unequal variances (Brown-Forsythe caution suggests Welch)', 'oneway_extras', hv, ONE({ x: 'g', y: 'y' }));
// skewed, small n: exponential-like values
const sk = rng(63); const skew = { g: lev(20, ['a', 'b']), y: Array.from({ length: 20 }, () => -Math.log(1 - sk())) };
add('oneway skewed small sample (normality caution suggests the rank test)', 'oneway_extras', skew, ONE({ x: 'g', y: 'y' }));
const sk2 = rng(64); const skewBig = { g: lev(60, ['a', 'b', 'c']), y: Array.from({ length: 60 }, () => Math.exp(2 * (sk2() + sk2() + sk2() - 1.5))) };
add('oneway skewed large sample (normality note, n of 60)', 'oneway_extras', skewBig, ONE({ x: 'g', y: 'y', equivalence_margin: 1 }));
add('oneway same skewed sample on the log scale', 'oneway_extras', skewBig, ONE({ x: 'g', y: 'y', log_y: true }));
const out = { g: lev(30, ['a', 'b', 'c']), y: normals(30, 65, 50, 2) }; out.y[4] = 80; out.y[11] = 15;
add('oneway planted outliers', 'oneway_extras', out, ONE({ x: 'g', y: 'y' }));
const many = { g: Array.from({ length: 52 }, (_, i) => `L${String(i % 13).padStart(2, '0')}`), y: normals(52, 66, 0, 1) };
add('oneway thirteen levels (pairwise tables are left out above 12)', 'oneway_extras', many, ONE({ x: 'g', y: 'y', equivalence_margin: 1 }));
const twelve = { g: Array.from({ length: 48 }, (_, i) => `K${String(i % 12).padStart(2, '0')}`), y: normals(48, 67, 0, 1) };
add('oneway twelve levels (66 pairs)', 'oneway_extras', twelve, ONE({ x: 'g', y: 'y', equivalence_margin: 1 }));
add('oneway two observations per level, Welch', 'oneway_extras', { g: ['a', 'a', 'b', 'b'], y: [1, 2, 3.5, 2.5] }, ONE({ x: 'g', y: 'y', equivalence_margin: 1, equivalence_unequal_var: true }));
add('oneway n equals the number of levels (no error df)', 'oneway_extras', { g: ['a', 'b', 'c'], y: [1, 2, 4] }, ONE({ x: 'g', y: 'y', equivalence_margin: 1 }));

// ---------------------------------------------------------------- bivariate
const BIV = (extra) => ({ x: 'height', y: 'weight', log_x: false, log_y: false, degree: 1, ...extra });
add('bivariate height weight line', 'bivariate_extras', S, BIV({}));
add('bivariate degree 2', 'bivariate_extras', S, BIV({ degree: 2 }));
add('bivariate degree 3', 'bivariate_extras', S, BIV({ degree: 3 }));
add('bivariate log_x and log_y', 'bivariate_extras', S, BIV({ log_x: true, log_y: true }));
add('bivariate age (replicated x, lack of fit) weight', 'bivariate_extras', S, BIV({ x: 'age', y: 'weight' }));
add('bivariate age weight degree 2', 'bivariate_extras', S, BIV({ x: 'age', y: 'weight', degree: 2 }));
add('bivariate measures gene_a gene_b', 'bivariate_extras', M, BIV({ x: 'gene_a', y: 'gene_b' }));
add('bivariate measures gene_a score degree 3', 'bivariate_extras', M, BIV({ x: 'gene_a', y: 'score', degree: 3 }));
const xs = Array.from({ length: 60 }, (_, i) => 1 + i / 4); const nz = normals(60, 70, 0, 1);
add('bivariate spread grows with x (Breusch-Pagan caution)', 'bivariate_extras', { x: xs, y: xs.map((v, i) => 3 + 2 * v + nz[i] * v * 0.8) }, BIV({ x: 'x', y: 'y' }));
add('bivariate constant spread (all checks pass)', 'bivariate_extras', { x: xs, y: xs.map((v, i) => 3 + 2 * v + nz[i]) }, BIV({ x: 'x', y: 'y' }));
const inf = xs.map((v, i) => 3 + 2 * v + nz[i]); inf[59] += 25;
add('bivariate one influential point at the end', 'bivariate_extras', { x: xs, y: inf }, BIV({ x: 'x', y: 'y' }));
const lev1 = { x: [1, 2, 3, 4, 5, 6, 7, 8, 9, 50], y: [2.1, 3.9, 6.2, 7.8, 10.1, 12.2, 13.8, 16.1, 18.2, 20] };
add('bivariate a high-leverage point (Cook above 1 is a caution)', 'bivariate_extras', lev1, BIV({ x: 'x', y: 'y' }));
const curved = { x: Array.from({ length: 40 }, (_, i) => 1 + (i % 10)), y: Array.from({ length: 40 }, (_, i) => { const v = 1 + (i % 10); return 0.3 * v * v + normals(40, 71, 0, 0.4)[i]; }) };
add('bivariate curved relation fitted by a line with replicated x (lack of fit caution suggests poly2)', 'bivariate_extras', curved, BIV({ x: 'x', y: 'y' }));
add('bivariate curved relation fitted by degree 2', 'bivariate_extras', curved, BIV({ x: 'x', y: 'y', degree: 2 }));
add('bivariate curved relation fitted by degree 3', 'bivariate_extras', curved, BIV({ x: 'x', y: 'y', degree: 3 }));
const skewRes = rng(72); const ex = Array.from({ length: 14 }, () => -Math.log(1 - skewRes()));
add('bivariate skewed residuals, small n (normality caution suggests the nonparametric correlation)', 'bivariate_extras', { x: Array.from({ length: 14 }, (_, i) => i), y: ex.map((v, i) => 1 + 0.5 * i + v * 3) }, BIV({ x: 'x', y: 'y' }));
const skewBig2 = rng(73); const exb = Array.from({ length: 80 }, () => -Math.log(1 - skewBig2()));
add('bivariate skewed residuals, n of 80 (normality note)', 'bivariate_extras', { x: Array.from({ length: 80 }, (_, i) => i), y: exb.map((v, i) => 1 + 0.5 * i + v * 3) }, BIV({ x: 'x', y: 'y' }));
add('bivariate missing values', 'bivariate_extras', { ...S, height: S.height.map((v, i) => (i % 9 === 4 ? null : v)) }, BIV({}));
add('bivariate n = 3 line', 'bivariate_extras', { x: [1, 2, 4], y: [1.2, 2.5, 3.9] }, BIV({ x: 'x', y: 'y' }));
add('bivariate n = 3 degree 2 (no residual df)', 'bivariate_extras', { x: [1, 2, 4], y: [1.2, 2.1, 3.9] }, BIV({ x: 'x', y: 'y', degree: 2 }));
add('bivariate constant x', 'bivariate_extras', { x: [2, 2, 2, 2, 2], y: [1, 2, 3, 4, 5] }, BIV({ x: 'x', y: 'y' }));
add('bivariate exact fit', 'bivariate_extras', { x: [1, 2, 3, 4, 5, 6], y: [3, 5, 7, 9, 11, 13] }, BIV({ x: 'x', y: 'y' }));
add('bivariate too few pairs', 'bivariate_extras', { x: [1, 2], y: [3, 4] }, BIV({ x: 'x', y: 'y' }));
add('bivariate negative x with log_x (rows drop out)', 'bivariate_extras', { x: normals(40, 74, 0, 3), y: normals(40, 75, 5, 2) }, BIV({ x: 'x', y: 'y', log_x: true }));

// ---------------------------------------------------------------- matched pairs
const MP = (extra) => ({ y1: 'a', y2: 'b', options: [], ...extra });
const truth = normals(60, 801, 50, 15).map((v) => Math.abs(v) + 5);
const nA = normals(60, 802, 0, 1.5), nB = normals(60, 803, 0, 2.5);
const methA = truth.map((v, i) => v + nA[i]);
const methB = truth.map((v, i) => 2 + 1.05 * v + nB[i]);   // proportional error of 5 percent
const methods = { a: methA, b: methB };
add('matched pairs students height weight', 'matched_pairs_extras', S, { y1: 'height', y2: 'weight', options: [] });
add('matched pairs methods with proportional bias (suggests percentage limits)', 'matched_pairs_extras', methods, MP({}));
add('matched pairs proportional bias, percentage limits already on (suggests Passing-Bablok)', 'matched_pairs_extras', methods, MP({ options: ['ba_percent'] }));
add('matched pairs proportional bias, all three on (no option)', 'matched_pairs_extras', methods, MP({ options: ['ba_percent', 'passing_bablok', 'deming', 'bland_altman'] }));
add('matched pairs methods with a margin', 'matched_pairs_extras', methods, MP({ equivalence_margin: 3 }));
add('matched pairs methods with a wide margin and alpha 0.1', 'matched_pairs_extras', methods, MP({ equivalence_margin: 10, alpha: 0.1 }));
add('matched pairs by a grouping column', 'matched_pairs_extras', { ...methods, g: lev(60, ['lab1', 'lab2', 'lab3']) }, MP({ by: 'g', equivalence_margin: 4 }));
add('matched pairs several pairs with by qc', 'matched_pairs_extras', M, { pairs: [{ y1: 'gene_a', y2: 'gene_b' }, { y1: 'gene_c', y2: 'score' }], by: 'qc', options: ['bland_altman'], equivalence_margin: 1 });
const ind = rng(810); const unrel = { a: Array.from({ length: 30 }, () => ind() * 10), b: Array.from({ length: 30 }, () => ind() * 10) };
add('matched pairs unrelated columns (n of 30)', 'matched_pairs_extras', unrel, MP({}));
const sm = rng(811); const small = { a: Array.from({ length: 12 }, () => sm() * 10), b: Array.from({ length: 12 }, () => sm() * 10) };
add('matched pairs small n with skewed differences', 'matched_pairs_extras', { a: small.a, b: small.a.map((v, i) => v + -Math.log(1 - sm()) * 4) }, MP({}));
const bigSk = rng(812); const bigA = Array.from({ length: 80 }, () => 20 + bigSk() * 30);
add('matched pairs n of 80 with skewed differences (note)', 'matched_pairs_extras', { a: bigA, b: bigA.map((v) => v - Math.log(1 - bigSk()) * 3) }, MP({ options: ['bland_altman'] }));
add('matched pairs large n (200), no problems', 'matched_pairs_extras', { a: normals(200, 820, 100, 20), b: normals(200, 821, 103, 21) }, MP({ equivalence_margin: 5 }));
add('matched pairs missing values', 'matched_pairs_extras', { a: methA.map((v, i) => (i % 7 === 3 ? null : v)), b: methB.map((v, i) => (i % 11 === 5 ? null : v)) }, MP({ equivalence_margin: 5 }));
add('matched pairs n = 3', 'matched_pairs_extras', { a: [1, 2, 4], b: [1.2, 2.9, 4.1] }, MP({ equivalence_margin: 1 }));
add('matched pairs n = 2', 'matched_pairs_extras', { a: [1, 3], b: [2, 3.5] }, MP({ equivalence_margin: 1 }));
add('matched pairs perfect agreement (every difference zero)', 'matched_pairs_extras', { a: [1, 2, 3, 4, 5, 6], b: [1, 2, 3, 4, 5, 6] }, MP({ equivalence_margin: 1 }));
add('matched pairs constant bias (zero SD of the differences)', 'matched_pairs_extras', { a: [1, 2, 3, 4, 5, 6.5], b: [3, 4, 5, 6, 7, 8.5] }, MP({ equivalence_margin: 1 }));
add('matched pairs difference exactly proportional to the mean', 'matched_pairs_extras', { a: [1, 2, 3, 4, 5, 6, 7, 8], b: [1.1, 2.2, 3.3, 4.4, 5.5, 6.6, 7.7, 8.8] }, MP({}));
add('matched pairs a group with fewer than 2 pairs', 'matched_pairs_extras', { a: [1, 2, 3, 4, 5, 6, 7], b: [1.5, 2.4, 3.3, 4.1, 5.6, 6.2, 7.9], g: ['x', 'x', 'x', 'x', 'x', 'x', 'y'] }, MP({ by: 'g' }));
add('matched pairs error: alpha out of range', 'matched_pairs_extras', { a: [1, 2, 3], b: [2, 3, 5] }, MP({ alpha: 1.5 }));
add('matched pairs error: margin must be positive', 'matched_pairs_extras', { a: [1, 2, 3], b: [2, 3, 5] }, MP({ equivalence_margin: 0 }));

// ---------------------------------------------------------------- effect-size intervals (noncentral t by default, normal approximation by option)
import { loadEngine } from '../compare-lib.mjs';
const pnt = loadEngine().algo.pnt;
const addE = (label, op, columns, args, expect) => cases.push({ label: `effect interval: ${label}`, op, columns, args, ...(expect ? { base: { op: 'describe', check: (r) => (r.error ? `error ${r.error}` : expect(r) || null) } } : {}) });
const near = (a, b, tol = 1e-7) => Math.abs(a - b) <= tol;
// the limits must satisfy pt(t, df, ncp) = 1 - alpha/2 and alpha/2 at ncp = limit * h
const owCheck = (alpha = 0.05) => (r) => {
  for (const p of r.effect_sizes.pairs) {
    if (p.cohen_d == null) continue;
    const h = Math.sqrt(p.n1 * p.n2 / (p.n1 + p.n2)), df = p.n1 + p.n2 - 2, t = p.cohen_d * h;
    if (!near(pnt(t, df, p.d_lower * h, true), 1 - alpha / 2) || !near(pnt(t, df, p.d_upper * h, true), alpha / 2)) return `limits do not invert the noncentral t for ${p.level}-${p.level2}`;
    if (!(p.d_lower < p.cohen_d && p.cohen_d < p.d_upper)) return 'interval does not contain d';
  }
  return r.effect_sizes.interval_method === 'noncentral_t' ? null : 'method not reported';
};
addE('oneway height by sex, noncentral t inverts exactly', 'oneway_extras', S, ONE({}), owCheck());
addE('oneway three levels with small groups', 'oneway_extras', unbalanced, ONE({ x: 'g', y: 'y' }), owCheck());
addE('oneway large effect (d near 5)', 'oneway_extras', { g: ['a', 'a', 'a', 'b', 'b', 'b'], y: [1, 1.2, 0.9, 6, 6.3, 5.8] }, ONE({ x: 'g', y: 'y' }), owCheck());
addE('oneway two observations per group', 'oneway_extras', { g: ['a', 'a', 'b', 'b'], y: [1, 2, 3, 5] }, ONE({ x: 'g', y: 'y' }), owCheck());
addE('oneway the normal approximation kept as an option', 'oneway_extras', S, ONE({ effect_interval: 'normal' }), (r) => (r.effect_sizes.interval_method === 'normal' ? null : 'method not normal'));
addE('matched pairs noncentral t (d_z) inverts exactly', 'matched_pairs_extras', { a: [10, 12, 9, 11, 13, 10, 12, 11], b: [11, 13.5, 9.5, 12.5, 13.2, 11.4, 13.1, 12] }, MP({}), (r) => {
  const e = r.reports[0].effect_size, h = Math.sqrt(e.n), t = e.d_z * h;
  return near(pnt(t, e.n - 1, e.lower * h, true), 0.975) && near(pnt(t, e.n - 1, e.upper * h, true), 0.025) && e.interval_method === 'noncentral_t' ? null : 'limits do not invert';
});
addE('matched pairs alpha 0.1 (90% interval)', 'matched_pairs_extras', { a: [10, 12, 9, 11, 13, 10], b: [11, 13.5, 9.5, 12.5, 13.2, 11.4] }, MP({ alpha: 0.1 }), (r) => { const e = r.reports[0].effect_size, h = Math.sqrt(e.n); return near(pnt(e.d_z * h, e.n - 1, e.lower * h, true), 0.95) ? null : 'not 90%'; });
addE('matched pairs normal option', 'matched_pairs_extras', { a: [10, 12, 9, 11, 13, 10], b: [11, 13.5, 9.5, 12.5, 13.2, 11.4] }, MP({ effect_interval: 'normal' }), (r) => (r.reports[0].effect_size.interval_method === 'normal' ? null : 'method'));
addE('matched pairs negative d_z', 'matched_pairs_extras', { a: [11, 13.5, 9.5, 12.5, 13.2, 11.4], b: [10, 12, 9, 11, 13, 10] }, MP({}));
addE('matched pairs two pairs', 'matched_pairs_extras', { a: [1, 2], b: [2, 4.5] }, MP({}));
