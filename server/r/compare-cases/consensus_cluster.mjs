// Cases for op consensus_cluster (ui/kit-r-consensus_cluster.js) against r/op_consensus_cluster.R.
// Every number, including the subsampling draws, the clusters of each resample (through the co-membership counts), the consensus
// values, PAC, silhouettes and the comparison tables, must agree to 1e-9; error messages must be identical.
import { rng, normals } from '../compare-lib.mjs';

export const cases = [];
const add = (label, columns, args) => cases.push({ label: 'consensus ' + label, op: 'consensus_cluster', columns, args });

/** n samples in `g` groups (sizes cycle), p features of which `sig` separate the groups by `shift`; values rounded to 2 decimals. */
function mix(n, p, g, sig, shift, seed, { count = false } = {}) {
  const cols = {}, names = [], cls = [];
  for (let i = 0; i < n; i++) cls.push(String.fromCharCode(65 + (i * 7 + (i >> 2)) % g));
  for (let f = 0; f < p; f++) {
    const z = normals(n, seed * 1000 + f, 0, 1), nm = 'g' + String(f + 1).padStart(3, '0'); names.push(nm);
    cols[nm] = z.map((v, i) => { const lvl = cls[i].charCodeAt(0) - 65; const eff = f < sig ? shift * (((lvl + f) % g) - (g - 1) / 2) : 0; const x = 8 + v + eff; return count ? Math.round(Math.exp(x / 2)) : Math.round(x * 100) / 100; });
  }
  return { cols, names, cls };
}
const D1 = mix(40, 30, 3, 14, 2.4, 1), D2 = mix(60, 40, 2, 16, 1.8, 2), D3 = mix(36, 24, 4, 10, 1.8, 3), D4 = mix(30, 12, 3, 4, 1.5, 4);
const batch = (n) => Array.from({ length: n }, (_, i) => (i % 3 === 0 ? 'x' : 'y'));
const withCls = (D, extra = {}) => ({ ...D.cols, class: D.cls, batch: batch(D.cls.length), ...extra });
const base = (D, extra = {}) => ({ columns: D.names, compare: ['class', 'batch'], resamples: 20, k_max: 5, ...extra });

// hierarchical, every linkage and both distances
for (const linkage of ['average', 'complete', 'ward', 'single']) {
  add(`hc ${linkage} euclidean three groups`, withCls(D1), base(D1, { linkage }));
  add(`hc ${linkage} correlation two groups`, withCls(D2), base(D2, { linkage, distance: 'correlation', k_max: 4 }));
}
add('hc defaults (100 resamples, k_max 6)', withCls(D1), { columns: D1.names, compare: ['class'] });
add('hc four groups k_max 6 seed 7', withCls(D3), base(D3, { k_max: 6, seed: 7, resamples: 30 }));
add('hc item fraction 0.6', withCls(D1), base(D1, { item_fraction: 0.6 }));
add('hc item fraction 0.95', withCls(D1), base(D1, { item_fraction: 0.95 }));
add('hc feature fraction 0.5 (distances per resample)', withCls(D1), base(D1, { feature_fraction: 0.5 }));
add('hc feature fraction 0.3 correlation', withCls(D2), base(D2, { feature_fraction: 0.3, distance: 'correlation', linkage: 'complete' }));
add('hc scale center', withCls(D1), base(D1, { scale: 'center' }));
add('hc scale none', withCls(D1), base(D1, { scale: 'none' }));
add('hc top_features 10', withCls(D1), base(D1, { top_features: 10 }));
add('hc top_features larger than the features', withCls(D1), base(D1, { top_features: 500 }));
add('hc k_max 2 (one k only)', withCls(D1), base(D1, { k_max: 2 }));
add('hc k_max 12', withCls(D2), base(D2, { k_max: 12, resamples: 15 }));
add('hc pac window 0.2 to 0.8', withCls(D1), base(D1, { pac_low: 0.2, pac_high: 0.8 }));
add('hc seed 0', withCls(D1), base(D1, { seed: 0 }));
add('hc seed 2147483647', withCls(D1), base(D1, { seed: 2147483647 }));
add('hc no compare columns', withCls(D1), { columns: D1.names, resamples: 15, k_max: 4 });
add('hc labels', withCls(D4), { columns: D4.names, compare: ['class'], resamples: 15, k_max: 4, labels: D4.cls.map((c, i) => c + i) });
add('hc labels of the wrong length', withCls(D4), { columns: D4.names, compare: ['class'], resamples: 15, k_max: 4, labels: ['a', 'b'] });

// k-means
add('kmeans three groups', withCls(D1), base(D1, { algorithm: 'kmeans', starts: 2 }));
add('kmeans one start', withCls(D2), base(D2, { algorithm: 'kmeans', starts: 1, k_max: 4 }));
add('kmeans four groups five starts', withCls(D3), base(D3, { algorithm: 'kmeans', starts: 5, k_max: 6, resamples: 15 }));
add('kmeans feature fraction 0.5', withCls(D1), base(D1, { algorithm: 'kmeans', feature_fraction: 0.5, starts: 2 }));
add('kmeans scale none, top_features 8', withCls(D1), base(D1, { algorithm: 'kmeans', scale: 'none', top_features: 8, starts: 2 }));
add('kmeans item fraction 0.5', withCls(D4), { columns: D4.names, compare: ['class'], resamples: 20, k_max: 5, algorithm: 'kmeans', item_fraction: 0.5 });

// data handling
const holes = withCls(D1); holes.g001 = holes.g001.map((v, i) => (i % 9 === 4 ? null : v)); holes.g002 = holes.g002.map((v, i) => (i === 3 ? null : v));
add('missing values drop samples', holes, base(D1));
const constant = withCls(D1); constant.g001 = constant.g001.map(() => 5); constant.g002 = constant.g002.map(() => 7);
add('constant features are dropped', constant, base(D1));
add('constant features with scale none', constant, base(D1, { scale: 'none', k_max: 4 }));
const dup = withCls(D4); for (const nm of D4.names) dup[nm] = dup[nm].map((v, i) => (i % 5 === 1 ? dup[nm][i - 1] : v));
add('duplicate samples (ties in the distances)', dup, { columns: D4.names, compare: ['class'], resamples: 20, k_max: 4 });
const cnt = mix(30, 15, 3, 6, 1.6, 5, { count: true }); add('count-like values are flagged', { ...cnt.cols, class: cnt.cls }, { columns: cnt.names, compare: ['class'], resamples: 15, k_max: 4 });
const missCls = withCls(D1); missCls.class = missCls.class.map((v, i) => (i % 8 === 0 ? null : v)); missCls.batch = missCls.batch.map((v, i) => (i % 6 === 0 ? '' : v));
add('missing class values are left out of the comparison', missCls, base(D1));
const one = withCls(D1); one.class = one.class.map(() => 'same');
add('compare column with one level', one, base(D1));
const many = withCls(D1); many.class = many.class.map((_, i) => 'lv' + (i % 20));
add('compare column with 20 levels', many, base(D1));
add('two-level class and k=2 (Fisher exact)', withCls(D2), base(D2, { k_max: 3 }));
add('numeric strings among the features', { ...withCls(D4), g001: D4.cols.g001.map(String) }, { columns: D4.names, compare: ['class'], resamples: 15, k_max: 3 });

// errors
add('error: unknown feature column', withCls(D1), base(D1, { columns: [...D1.names, 'nope'] }));
add('error: nominal feature column', withCls(D1), base(D1, { columns: [...D1.names, 'class'] }));
add('error: fewer than 3 features', withCls(D1), base(D1, { columns: D1.names.slice(0, 2) }));
add('error: continuous compare column', withCls(D1), base(D1, { compare: ['g001'] }));
add('error: unknown compare column', withCls(D1), base(D1, { compare: ['nope'] }));
add('error: too few samples', { a: [1, 2, 3, 4, 5, 6, 7, 8, 9], b: [2, 1, 4, 3, 6, 5, 8, 7, 9], c: [1, 3, 2, 5, 4, 7, 6, 9, 8] }, { columns: ['a', 'b', 'c'] });
add('error: all features constant', { a: Array(12).fill(1), b: Array(12).fill(2), c: Array(12).fill(3) }, { columns: ['a', 'b', 'c'] });
const big = {}; for (const nm of ['a', 'b', 'c']) big[nm] = normals(301, nm.charCodeAt(0), 0, 1);
add('error: more than 300 samples', big, { columns: ['a', 'b', 'c'], resamples: 10, k_max: 3 });
add('error: k_max out of range', withCls(D1), base(D1, { k_max: 13 }));
add('error: k_max 1', withCls(D1), base(D1, { k_max: 1 }));
const D5 = mix(14, 6, 2, 3, 1.5, 6);
add('error: k_max not smaller than the subsample', withCls(D5), { columns: D5.names, resamples: 10, k_max: 8, item_fraction: 0.5 });
add('error: resamples too few', withCls(D1), base(D1, { resamples: 5 }));
add('error: resamples too many', withCls(D1), base(D1, { resamples: 501 }));
add('error: item fraction', withCls(D1), base(D1, { item_fraction: 0.99 }));
add('error: feature fraction', withCls(D1), base(D1, { feature_fraction: 0.05 }));
add('error: unknown algorithm', withCls(D1), base(D1, { algorithm: 'pam' }));
add('error: unknown linkage', withCls(D1), base(D1, { linkage: 'median' }));
add('error: unknown distance', withCls(D1), base(D1, { distance: 'manhattan' }));
add('error: unknown scale', withCls(D1), base(D1, { scale: 'log' }));
add('error: starts', withCls(D1), base(D1, { algorithm: 'kmeans', starts: 11 }));
add('error: seed', withCls(D1), base(D1, { seed: -1 }));
add('error: pac window', withCls(D1), base(D1, { pac_low: 0.9, pac_high: 0.1 }));
add('error: top_features below 3', withCls(D1), base(D1, { top_features: 2 }));
add('error: correlation with too few drawn features', withCls(D1), base(D1, { distance: 'correlation', feature_fraction: 0.1, columns: D1.names.slice(0, 12) }));
add('error: work above the limit', withCls(D1), base(D1, { algorithm: 'kmeans', resamples: 500, k_max: 12, starts: 10, feature_fraction: 1 }));
