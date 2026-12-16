// Cases for ops multivariate_methods, correlations, pca and pca_ext (ui/kit-r-multi.js) against r/ops.R,
// r/op_multivariate_methods.R and r/op_pca_extra.R.
import { students, measures, col, normals, round1 } from '../compare-lib.mjs';

export const cases = [];
const add = (label, op, columns, args) => cases.push({ label, op, columns, args });
const ALL = ['covariance', 'pairwise', 'nonparametric', 'inverse', 'partial', 'simple', 'outliers', 'jackknife', 'reliability'];
const S = col(students, 'age', 'height', 'weight'), SC = ['age', 'height', 'weight'];
const G = col(measures, 'gene_a', 'gene_b', 'gene_c', 'gene_d', 'score'), GC = ['gene_a', 'gene_b', 'gene_c', 'gene_d', 'score'];

add('multi students all blocks', 'multivariate_methods', S, { columns: SC, blocks: ALL, alpha: 0.05 });
add('multi measures all blocks', 'multivariate_methods', G, { columns: GC, blocks: ALL, alpha: 0.05 });
add('multi students no blocks', 'multivariate_methods', S, { columns: SC, blocks: [], alpha: 0.05 });
add('multi students alpha 0.1 pairwise', 'multivariate_methods', S, { columns: SC, blocks: ['pairwise'], alpha: 0.1 });
add('multi bad alpha falls back', 'multivariate_methods', S, { columns: SC, blocks: ['pairwise'], alpha: 1.5 });
add('multi default columns (all numeric)', 'multivariate_methods', { ...S, sex: students.columns.sex }, { blocks: ['covariance'] });
const withNA = { age: S.age.map((v, i) => (i % 7 === 3 ? null : v)), height: S.height.map((v, i) => (i % 11 === 5 ? null : v)), weight: S.weight.map((v, i) => (i === 10 ? null : v)) };
add('multi missing values pairwise/nonparametric/simple', 'multivariate_methods', withNA, { columns: SC, blocks: ['pairwise', 'nonparametric', 'simple', 'outliers'] });
const tied = { a: round1(normals(30, 31, 10, 1)), b: round1(normals(30, 32, 5, 1)), c: round1(normals(30, 33, 0, 1)).map((v, i) => v + (i % 3)) };
add('multi ties nonparametric', 'multivariate_methods', tied, { columns: ['a', 'b', 'c'], blocks: ['nonparametric', 'pairwise'] });
add('multi two columns (natural cluster order)', 'multivariate_methods', col(students, 'height', 'weight'), { columns: ['height', 'weight'], blocks: ['inverse', 'partial', 'reliability'] });
const dup = { a: S.height, b: S.height.map((v) => 2 * v + 1), c: S.weight };
add('multi singular (duplicate column) errors', 'multivariate_methods', dup, { columns: ['a', 'b', 'c'], blocks: ['inverse', 'partial', 'outliers', 'jackknife', 'reliability'] });
add('multi jackknife needs rows', 'multivariate_methods', { a: [1, 2, 3, 4, 5], b: [2, 1, 4, 3, 6], c: [5, 3, 4, 1, 2] }, { columns: ['a', 'b', 'c'], blocks: ['outliers', 'jackknife'] });
add('multi too few rows error', 'multivariate_methods', { a: [1, 2], b: [2, 1] }, { columns: ['a', 'b'], blocks: [] });
add('multi one column error', 'multivariate_methods', S, { columns: ['age'], blocks: [] });
const big = {}; for (const [i, c] of ['x1', 'x2', 'x3', 'x4', 'x5', 'x6', 'x7'].entries()) big[c] = normals(300, 40 + i, i, 1 + i / 2).map((v, r) => v + (i > 3 ? 0.4 * big.x1[r] : 0));
add('multi n=300 p=7 all blocks', 'multivariate_methods', big, { columns: Object.keys(big), blocks: ALL });

add('correlations students', 'correlations', S, { columns: SC });
add('pca students', 'pca', S, { columns: SC });
add('pca_ext students correlations', 'pca_ext', S, { columns: SC });
add('pca_ext students covariances', 'pca_ext', S, { columns: SC, on_covariances: true });
add('pca_ext measures', 'pca_ext', G, { columns: GC });
add('pca_ext measures covariances', 'pca_ext', G, { columns: GC, on_covariances: true });
add('pca_ext n=300 p=7 (k_max 6, DModX to k=6)', 'pca_ext', big, { columns: Object.keys(big) });
add('pca_ext singular duplicate column', 'pca_ext', dup, { columns: ['a', 'b', 'c'] });
add('pca_ext missing values', 'pca_ext', withNA, { columns: SC });
add('pca_ext small n=4 p=3', 'pca_ext', { a: [1, 2, 4, 7], b: [2, 1, 5, 6], c: [9, 3, 4, 1] }, { columns: ['a', 'b', 'c'] });
add('pca_ext too few rows error', 'pca_ext', { a: [1, 2], b: [2, 1] }, { columns: ['a', 'b'] });
add('pca default columns', 'pca', { ...S, sex: students.columns.sex }, {});
