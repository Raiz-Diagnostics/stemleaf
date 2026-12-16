// Cases for the core platforms: Distribution, Multivariate, Principal Components, Hierarchical Cluster.
// Data: the bundled students and measures tables and seeded synthetic columns (compare-lib's mulberry32 generator).
import { students, measures, col, normals, rng, round1 } from '../../compare-lib.mjs';

export const cases = [];
const add = (platform, label, op, ref, columns, args, extra = {}) => cases.push({ platform, label, op, ref, columns, args, ...extra });
const S = col(students, 'age', 'height', 'weight', 'sex'), M = col(measures, 'group', 'gene_a', 'gene_b', 'gene_c', 'gene_d', 'score', 'qc');
const SC = ['age', 'height', 'weight'], GC = ['gene_a', 'gene_b', 'gene_c', 'gene_d', 'score'];

// ---- Distribution
const D = 'Distribution';
for (const [lab, colm, a] of [
  ['students height', S, { column: 'height' }], ['students weight log10', S, { column: 'weight', log: true }],
  ['students height 24 bins', S, { column: 'height', bins: 24 }], ['students age 3 bins', S, { column: 'age', bins: 3 }],
  ['measures score', M, { column: 'score' }], ['measures gene_a', M, { column: 'gene_a' }],
  ['ties n=40', { x: round1(normals(40, 6, 10, 1)) }, { column: 'x' }],
  ['skewed n=120', { x: normals(120, 7).map((v) => Math.exp(v)) }, { column: 'x' }],
  ['negatives n=50', { x: normals(50, 8, -3, 2) }, { column: 'x' }],
  ['n=3', { x: [1.5, 2.25, 9] }, { column: 'x' }],
  ['integers 0..9 n=200', { x: Array.from({ length: 200 }, (_, i) => (i * 7919) % 10) }, { column: 'x' }],
]) add(D, 'quantiles, moments, box, Shapiro-Wilk, histogram: ' + lab, 'distribution', 'distribution', colm, a);
add(D, 'nominal frequencies: students sex', 'distribution', 'distribution_nominal', S, { column: 'sex' });
add(D, 'nominal frequencies: measures group', 'distribution', 'distribution_nominal', M, { column: 'group' });
add(D, 'describe: students', 'describe', 'describe', S, {});
add(D, 'describe: measures', 'describe', 'describe', M, {});

const ALL = ['fit_normal', 'fit_lognormal', 'fit_exponential', 'test_mean', 'test_sd', 'ci', 'cdf'];
// ours reports the unbiased standard deviation as the normal sigma (the convention used here); fitdistr reports the maximum likelihood one.
const normKnown = [{ path: /^fit_normal\.sigma$/, note: 'Convention used here: the fitted normal sigma is the unbiased (n-1) standard deviation; MASS::fitdistr returns the maximum likelihood (n) value. The ratio is sqrt((n-1)/n) exactly.' }];
for (const [lab, colm, a] of [
  ['students height', S, { column: 'height', want: ALL, mu0: 65, sd0: 3, level: 0.9 }],
  ['students weight log10', S, { column: 'weight', log: true, want: ALL, mu0: 2, sd0: 0.1 }],
  ['measures score', M, { column: 'score', want: ALL, mu0: 60, sd0: 10 }],
  ['skewed n=120', { x: normals(120, 7).map((v) => Math.exp(v)) }, { column: 'x', want: ALL, mu0: 1, sd0: 1.5, level: 0.99 }],
  ['ties n=40 (normal-approximation signed rank)', { x: round1(normals(40, 6, 10, 1)) }, { column: 'x', want: ['test_mean', 'ci', 'cdf'], mu0: 10 }],
  ['n=60 normal, mean 49', { x: normals(60, 3, 50, 7) }, { column: 'x', want: ALL, mu0: 49, sd0: 7 }],
  ['small n=8 exact signed rank', { x: [4.1, 5.2, 3.3, 6.8, 5.9, 4.4, 7.1, 5.0] }, { column: 'x', want: ['test_mean', 'test_sd', 'ci'], mu0: 5, sd0: 1 }],
]) add(D, 'fits, tests, intervals: ' + lab, 'distribution_extra', 'distribution_extra', colm, a, { known: normKnown });
add(D, 'Wilson intervals and Test Probabilities: students sex (equal)', 'distribution_extra', 'distribution_extra', S, { column: 'sex', want: ['ci', 'test_probs'] }, { ref_args: { column: 'sex', want: ['ci', 'test_probs'], continuous: false } });
add(D, 'Wilson intervals and Test Probabilities: sex 0.8/0.2', 'distribution_extra', 'distribution_extra', S, { column: 'sex', want: ['test_probs'], probs: { F: 0.8, M: 0.2 } }, { ref_args: { column: 'sex', want: ['test_probs'], probs: { F: 0.8, M: 0.2 }, continuous: false } });
add(D, 'Wilson intervals and Test Probabilities: measures group (3 levels), level 0.9', 'distribution_extra', 'distribution_extra', M, { column: 'group', want: ['ci', 'test_probs'], level: 0.9 }, { ref_args: { column: 'group', want: ['ci', 'test_probs'], level: 0.9, continuous: false } });

// ---- Multivariate
const MV = 'Multivariate';
const big = {}; for (const [i, c] of ['x1', 'x2', 'x3', 'x4', 'x5', 'x6', 'x7'].entries()) big[c] = normals(300, 40 + i, i, 1 + i / 2).map((v, r) => v + (i > 3 ? 0.4 * big.x1[r] : 0));
const withNA = { age: S.age.map((v, i) => (i % 7 === 3 ? null : v)), height: S.height.map((v, i) => (i % 11 === 5 ? null : v)), weight: S.weight.map((v, i) => (i === 10 ? null : v)) };
const tied = { a: round1(normals(30, 31, 10, 1)), b: round1(normals(30, 32, 5, 1)), c: round1(normals(30, 33, 0, 1)).map((v, i) => v + (i % 3)) };
const BL = ['covariance', 'pairwise', 'nonparametric', 'inverse', 'partial', 'simple', 'outliers', 'jackknife', 'reliability'];
for (const [lab, colm, cs] of [['students', S, SC], ['measures', M, GC], ['n=300 p=7 seeded', big, Object.keys(big)], ['missing values', withNA, SC], ['ties', tied, ['a', 'b', 'c']]])
  add(MV, 'correlation matrix, means, SDs: ' + lab, 'correlations', 'correlations', colm, { columns: cs });
for (const [lab, colm, cs, a] of [['students', S, SC, {}], ['measures', M, GC, {}], ['students alpha 0.1', S, SC, { alpha: 0.1 }], ['n=300 p=7', big, Object.keys(big), {}], ['missing values (pairwise deletion)', withNA, SC, {}], ['ties', tied, ['a', 'b', 'c'], {}]]) {
  const bl = lab.startsWith('missing') ? ['pairwise', 'nonparametric', 'simple'] : BL;
  add(MV, 'Fisher z intervals, rank correlations, covariance, inverse, partial, Mahalanobis, jackknife, Cronbach: ' + lab, 'multivariate_methods', 'multivariate_methods', colm, { columns: cs, blocks: bl, ...a });
}

// ---- Principal Components
const PC = 'Principal Components';
for (const [lab, colm, cs] of [['students', S, SC], ['measures', M, GC], ['n=300 p=7', big, Object.keys(big)]]) {
  add(PC, 'eigenvalues, eigenvectors, loadings, scores (correlations): ' + lab, 'pca', 'pca', colm, { columns: cs });
  add(PC, 'eigenvalues, eigenvectors, loadings, scores (covariances): ' + lab, 'pca', 'pca', colm, { columns: cs, on_covariances: true });
  add(PC, 'Hotelling T2 and DModX with limits: ' + lab, 'pca_ext', 'pca_ext', colm, { columns: cs });
  add(PC, 'Hotelling T2 and DModX with limits (covariances): ' + lab, 'pca_ext', 'pca_ext', colm, { columns: cs, on_covariances: true });
}

// ---- Hierarchical Cluster
const HC = 'Hierarchical Cluster';
const blobs = { a: [], b: [], c: [] };
{ const r = rng(77); const ctr = [[0, 0, 0], [5, 5, 1], [-4, 6, 8]]; for (let i = 0; i < 45; i++) { const g = ctr[i % 3]; for (const [j, k] of ['a', 'b', 'c'].entries()) blobs[k].push(g[j] + (r() - 0.5) * 2 + r() * 0.01 * i); } }
for (const method of ['ward', 'average', 'complete', 'single', 'centroid'])
  for (const [lab, colm, cs, k] of [['students', S, SC, 3], ['three blobs n=45', blobs, ['a', 'b', 'c'], 3], ['measures', M, GC, 4]])
    add(HC, `merge heights and cluster sizes: ${method}, euclidean, ${lab}`, 'hierarchical_cluster', 'hierarchical_cluster', colm, { columns: cs, method, k },
      { map: (o) => ({ ...o, sizes: [...[].concat(o.sizes)].sort((a, b) => b - a) }) });
for (const distance of ['manhattan', 'correlation'])
  add(HC, `merge heights and cluster sizes: average, ${distance}, measures`, 'hierarchical_cluster', 'hierarchical_cluster', M, { columns: GC, method: 'average', distance, k: 3 },
    { map: (o) => ({ ...o, sizes: [...[].concat(o.sizes)].sort((a, b) => b - a) }) });
add(HC, 'merge heights, raw (not standardized) scale: complete, blobs', 'hierarchical_cluster', 'hierarchical_cluster', blobs, { columns: ['a', 'b', 'c'], method: 'complete', standardize: false, k: 3 },
  { map: (o) => ({ ...o, sizes: [...[].concat(o.sizes)].sort((a, b) => b - a) }) });
