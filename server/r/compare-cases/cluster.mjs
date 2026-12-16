// Cases for op hierarchical_cluster (ui/kit-r-cluster.js) against r/op_hierarchical_cluster.R.
import { students, measures, col, normals, round1 } from '../compare-lib.mjs';

export const cases = [];
const add = (label, columns, args) => cases.push({ label: 'cluster ' + label, op: 'hierarchical_cluster', columns, args });
const S = col(students, 'age', 'height', 'weight'), SC = ['age', 'height', 'weight'];
const G = col(measures, 'gene_a', 'gene_b', 'gene_c', 'gene_d', 'score'), GC = ['gene_a', 'gene_b', 'gene_c', 'gene_d', 'score'];

for (const method of ['ward', 'average', 'complete', 'single', 'centroid']) {
  for (const distance of ['euclidean', 'manhattan', 'correlation']) {
    add(`students ${method} ${distance}`, S, { columns: SC, method, distance, k: 3 });
    add(`measures ${method} ${distance} k=4`, G, { columns: GC, method, distance, k: 4 });
  }
  add(`students ${method} raw scale`, S, { columns: SC, method, standardize: false, k: 2 });
}
for (const k of [1, 2, 5, 10]) add(`students ward k=${k}`, S, { columns: SC, k });
add('students labels by name', { ...S, name: students.columns.name }, { columns: SC, k: 3, labels: students.columns.name });
add('students labels wrong length', S, { columns: SC, k: 3, labels: ['a', 'b'] });
const withNA = { age: S.age.map((v, i) => (i % 7 === 3 ? null : v)), height: S.height, weight: S.weight.map((v, i) => (i === 10 ? null : v)) };
add('students missing values', withNA, { columns: SC, method: 'average', k: 3 });
const tied = { a: round1(normals(30, 11, 10, 1)), b: round1(normals(30, 12, 5, 1)), c: round1(normals(30, 13, 0, 1)) };
for (const method of ['ward', 'average', 'complete', 'single', 'centroid']) add(`ties ${method}`, tied, { columns: ['a', 'b', 'c'], method, k: 3 });
add('ties manhattan complete', tied, { columns: ['a', 'b', 'c'], method: 'complete', distance: 'manhattan', k: 4 });
const dup = { a: [1, 1, 1, 2, 2, 2, 9, 9], b: [1, 1, 1, 2, 2, 2, 9, 9], c: [0, 0, 0, 1, 1, 1, 5, 5] };
add('duplicate rows (zero distances) average', dup, { columns: ['a', 'b', 'c'], method: 'average', k: 3, standardize: false });
add('duplicate rows single', dup, { columns: ['a', 'b', 'c'], method: 'single', k: 2, standardize: false });
add('n=3', { a: [1, 2, 4], b: [0, 1, 3] }, { columns: ['a', 'b'], k: 2 });
add('n=2 error', { a: [1, 2], b: [0, 1] }, { columns: ['a', 'b'], k: 2 });
add('one column error', S, { columns: ['age'], k: 2 });
add('nominal column error', { ...S, sex: students.columns.sex }, { columns: ['age', 'sex'], k: 2 });
add('correlation needs 3 columns', S, { columns: ['age', 'height'], distance: 'correlation', k: 2 });
add('constant column with standardize', { a: [1, 1, 1, 1, 1], b: [1, 2, 3, 4, 5] }, { columns: ['a', 'b'], k: 2 });
add('constant column raw', { a: [1, 1, 1, 1, 1], b: [1, 2, 3, 4, 5] }, { columns: ['a', 'b'], k: 2, standardize: false });
add('unknown method', S, { columns: SC, method: 'nope' });
add('unknown column', S, { columns: ['age', 'nope'] });
add('k=0 error', S, { columns: SC, k: 0 });
const big = {}; for (const [i, c] of ['x1', 'x2', 'x3', 'x4'].entries()) big[c] = normals(400, 20 + i, i, 1 + i);
add('n=400 ward euclidean k=6', big, { columns: ['x1', 'x2', 'x3', 'x4'], k: 6 });
add('n=400 average correlation', big, { columns: ['x1', 'x2', 'x3', 'x4'], method: 'average', distance: 'correlation', k: 3 });
