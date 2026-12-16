// Cases for op heatmap (ui/kit-r-heatmap.js) against r/op_heatmap.R: scaling, feature choice, distances, linkages, cuts, orders, drops, errors.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseTable } from '../../lib/datasets.mjs';
import { normals, rng, round1 } from '../compare-lib.mjs';

export const cases = [];
const add = (label, columns, args) => cases.push({ label: 'heatmap ' + label, op: 'heatmap', columns, args });
const here = dirname(fileURLToPath(import.meta.url));
const demo = parseTable(readFileSync(join(here, '..', '..', 'testdata', 'heatmap_demo.csv'), 'utf8'));
const GENES = demo.names.filter((n) => n.startsWith('gene_'));
const demoCols = (names) => Object.fromEntries(names.map((n) => [n, demo.columns[n]]));

// a small synthetic table: 24 samples in two groups, 12 features, a few with group signal
function small(nSamp, nFeat, seed) {
  const cols = {}; const r = rng(seed + 99);
  const grp = Array.from({ length: nSamp }, (_, i) => (i % 2 === 0 ? 'a' : 'b'));
  for (let j = 0; j < nFeat; j++) { const z = normals(nSamp, seed * 100 + j, 5 + j, 1 + (j % 4) * 0.5); cols['f' + (j + 1)] = z.map((v, i) => (j % 3 === 0 && grp[i] === 'b' ? v + 2.5 : v)); }
  cols.grp = grp; cols.rin = Array.from({ length: nSamp }, () => Math.round(r() * 100) / 10); cols.id = Array.from({ length: nSamp }, (_, i) => 'x' + (i + 1));
  return cols;
}
const S = small(24, 12, 1), F = Array.from({ length: 12 }, (_, j) => 'f' + (j + 1));

for (const scale of ['row', 'center', 'none']) add(`small scale ${scale}`, S, { features: F, scale });
for (const method of ['ward', 'average', 'complete', 'single', 'centroid']) add(`small ${method} euclidean`, S, { features: F, method });
for (const distance of ['pearson', 'spearman']) for (const method of ['average', 'complete', 'ward']) add(`small ${method} ${distance}`, S, { features: F, method, distance });
add('small separate row and column settings', S, { features: F, distance: 'pearson', method: 'average', col_distance: 'euclidean', col_method: 'complete' });
add('small unscaled pearson', S, { features: F, scale: 'none', distance: 'pearson', method: 'average' });
add('small centered spearman centroid', S, { features: F, scale: 'center', distance: 'spearman', method: 'centroid' });
add('small k_rows and k_cols', S, { features: F, k_rows: 3, k_cols: 2 });
add('small k_rows=1 and k_cols above n', S, { features: F, k_rows: 1, k_cols: 99 });
add('small k per linkage complete', S, { features: F, method: 'complete', k_rows: 4, k_cols: 5 });
add('small k per linkage single', S, { features: F, method: 'single', k_rows: 4, k_cols: 5 });
add('small k per linkage centroid', S, { features: F, method: 'centroid', k_rows: 4, k_cols: 5 });
add('small no row clustering', S, { features: F, cluster_rows: false });
add('small no column clustering ordered by nominal', S, { features: F, cluster_cols: false, order_by: 'grp' });
add('small no column clustering ordered by number', S, { features: F, cluster_cols: false, order_by: 'rin' });
add('small no clustering at all', S, { features: F, cluster_rows: false, cluster_cols: false });
add('small ordered by a column with missing values', { ...S, rin: S.rin.map((v, i) => (i % 5 === 2 ? null : v)) }, { features: F, cluster_cols: false, order_by: 'rin' });
add('small ordered by a text column with missing values', { ...S, grp: S.grp.map((v, i) => (i % 7 === 3 ? null : v)) }, { features: F, cluster_cols: false, order_by: 'grp' });
add('small k_rows without row clustering is an error', S, { features: F, cluster_rows: false, k_rows: 3 });
add('small k_cols without column clustering is an error', S, { features: F, cluster_cols: false, k_cols: 3 });
add('small labels', S, { features: F, labels: S.id, k_cols: 3 });
add('small color limit', S, { features: F, limit: 1.5 });
add('small center default limit', S, { features: F, scale: 'center' });
add('small vmin and vmax', S, { features: F, scale: 'none', vmin: 4, vmax: 20 });
add('small bad color range', S, { features: F, scale: 'none', vmin: 9, vmax: 3 });
add('small bad limit', S, { features: F, limit: -1 });

// feature choice
const B = small(30, 40, 2), BF = Array.from({ length: 40 }, (_, j) => 'f' + (j + 1));
add('top 10 by variance', B, { features: BF, top_n: 10 });
add('top 10 by mad', B, { features: BF, top_n: 10, top_by: 'mad' });
add('top_n above the number of features keeps all', B, { features: BF.slice(0, 8), top_n: 20 });
add('top_n 2 pearson', B, { features: BF, top_n: 2, distance: 'pearson' });
add('top_n below 2 is an error', B, { features: BF, top_n: 1 });
add('top 15 raw scale unclustered rows', B, { features: BF, top_n: 15, scale: 'none', cluster_rows: false });

// dropped features
const withNA = { ...S, f2: S.f2.map((v, i) => (i === 4 ? null : v)), f5: S.f5.map(() => 3.3), f7: S.f7.map(() => 0.1) };
add('missing value and constant features dropped', withNA, { features: F });
add('constant feature kept when it is not selected', withNA, { features: F.filter((f) => !['f2', 'f5', 'f7'].includes(f)) });
add('too few usable features', { a: [1, 2, 3, 4], b: [1, 1, 1, 1], c: [null, 2, 3, 4] }, { features: ['a', 'b', 'c'] });

// edge shapes and errors
add('two samples', { a: [1, 5], b: [2, 3], c: [7, 1] }, { features: ['a', 'b', 'c'] });
add('three samples pearson', { a: [1, 5, 2], b: [2, 3, 9], c: [7, 1, 4], d: [3, 3.5, 8] }, { features: ['a', 'b', 'c', 'd'], distance: 'pearson', method: 'average' });
add('two features', { a: [1, 5, 2, 8], b: [2, 3, 9, 4] }, { features: ['a', 'b'] });
add('two features pearson needs 3 samples per vector (features distance)', { a: [1, 5, 2, 8], b: [2, 3, 9, 4] }, { features: ['a', 'b'], distance: 'pearson' });
add('pearson of samples needs 3 features', { a: [1, 5, 2, 8], b: [2, 3, 9, 4] }, { features: ['a', 'b'], cluster_rows: false, col_distance: 'pearson' });
add('one feature is an error', { a: [1, 5, 2, 8] }, { features: ['a'] });
add('one sample is an error', { a: [1], b: [2], c: [3] }, { features: ['a', 'b', 'c'] });
add('nominal feature is an error', S, { features: ['f1', 'grp'] });
add('unknown feature is an error', S, { features: ['f1', 'nope'] });
add('unknown scale is an error', S, { features: F, scale: 'zscore' });
add('unknown distance is an error', S, { features: F, distance: 'cosine' });
add('unknown method is an error', S, { features: F, method: 'median' });
add('unknown top_by is an error', S, { features: F, top_n: 5, top_by: 'iqr' });
add('unknown order_by is an error', S, { features: F, cluster_cols: false, order_by: 'nope' });
add('sample with identical values has no correlation', { a: [1, 1, 3, 4], b: [1, 1, 5, 2], c: [1, 1, 2, 9], d: [1, 1, 8, 3] }, { features: ['a', 'b', 'c', 'd'], col_distance: 'pearson', cluster_rows: false });
add('ties in the values', { a: round1(normals(20, 5, 5, 1)), b: round1(normals(20, 6, 5, 1)), c: round1(normals(20, 7, 5, 1)), d: round1(normals(20, 8, 5, 1)) }, { features: ['a', 'b', 'c', 'd'], distance: 'spearman', method: 'average', k_rows: 2, k_cols: 3 });

// the committed demo table: 48 samples by 150 features
add('demo all features ward', demoCols(GENES), { features: GENES, k_rows: 4, k_cols: 3 });
add('demo top 60 by variance average pearson', demoCols(GENES), { features: GENES, top_n: 60, method: 'average', distance: 'pearson', k_cols: 3 });
add('demo top 40 by mad spearman complete', demoCols(GENES), { features: GENES, top_n: 40, top_by: 'mad', method: 'complete', distance: 'spearman', k_rows: 5 });
add('demo ordered by class without column clustering', { ...demoCols(GENES.slice(0, 30)), class: demo.columns.class }, { features: GENES.slice(0, 30), cluster_cols: false, order_by: 'class', labels: demo.columns.sample });
add('demo unscaled', demoCols(GENES.slice(0, 50)), { features: GENES.slice(0, 50), scale: 'none', method: 'average' });
