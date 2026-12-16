// Cases for ops distribution and distribution_extra (ui/kit-r.js) against r/ops.R and r/op_distribution_extra.R.
import { students, measures, col, normals, round1 } from '../compare-lib.mjs';

const ALL_CONT = ['fit_normal', 'fit_lognormal', 'fit_exponential', 'test_mean', 'test_sd', 'ci', 'cdf', 'stem', 'shadowgram'];
export const cases = [];
const add = (label, op, columns, args) => cases.push({ label, op, columns, args });

for (const c of ['height', 'age', 'weight']) add(`distribution ${c}`, 'distribution', col(students, c), { column: c });
add('distribution sex (nominal)', 'distribution', col(students, 'sex'), { column: 'sex' });
add('distribution weight log', 'distribution', col(students, 'weight'), { column: 'weight', log: true });
add('distribution height bins 24', 'distribution', col(students, 'height'), { column: 'height', bins: 24 });
add('distribution height bins 5', 'distribution', col(students, 'height'), { column: 'height', bins: 5 });
add('distribution age bins 3', 'distribution', col(students, 'age'), { column: 'age', bins: 3 });
for (const c of measures.names.filter((n) => measures.meta.find((m) => m.name === n).type === 'continuous')) add(`distribution measures ${c}`, 'distribution', col(measures, c), { column: c });
for (const [n, seed] of [[7, 1], [12, 2], [60, 3], [300, 4], [2000, 5]]) add(`distribution normal n=${n}`, 'distribution', { x: normals(n, seed, 50, 7) }, { column: 'x' });
add('distribution ties n=40', 'distribution', { x: round1(normals(40, 6, 10, 1)) }, { column: 'x' });
add('distribution skewed n=120', 'distribution', { x: normals(120, 7).map((v) => Math.exp(v)) }, { column: 'x' });
add('distribution integers 0..9', 'distribution', { x: Array.from({ length: 200 }, (_, i) => (i * 7919) % 10) }, { column: 'x' });
add('distribution n=3', 'distribution', { x: [1.5, 2.25, 9] }, { column: 'x' });
add('distribution negatives', 'distribution', { x: normals(50, 8, -3, 2) }, { column: 'x' });

add('extra height all', 'distribution_extra', col(students, 'height'), { column: 'height', want: ALL_CONT, mu0: 65, sd0: 3, level: 0.9 });
add('extra height defaults', 'distribution_extra', col(students, 'height'), { column: 'height', want: ['test_mean', 'test_sd', 'ci'] });
add('extra weight log', 'distribution_extra', col(students, 'weight'), { column: 'weight', log: true, want: ALL_CONT });
add('extra ties (normal approx signed rank)', 'distribution_extra', { x: round1(normals(40, 6, 10, 1)) }, { column: 'x', want: ['test_mean', 'stem', 'cdf'], mu0: 10 });
add('extra n=60 signed rank normal approx', 'distribution_extra', { x: normals(60, 3, 50, 7) }, { column: 'x', want: ['test_mean', 'stem', 'shadowgram'], mu0: 49 });
add('extra skewed', 'distribution_extra', { x: normals(120, 7).map((v) => Math.exp(v)) }, { column: 'x', want: ALL_CONT });
add('extra negatives (lognormal/exponential messages)', 'distribution_extra', { x: normals(50, 8, -3, 2) }, { column: 'x', want: ALL_CONT });
add('extra stem n=1000 (the default display limit)', 'distribution_extra', { x: normals(1000, 9, 50, 7) }, { column: 'x', want: ['stem'] });
add('extra stem n=1000 skewed with ties', 'distribution_extra', { x: round1(normals(1000, 10, 3, 1).map((v) => Math.exp(v))) }, { column: 'x', want: ['stem'] });
// Stem and leaf (our own layout, not R's stem()): every row holds one stem, so leaves are sorted in each row.
const stemCase = (label, x) => add('extra stem ' + label, 'distribution_extra', { x }, { column: 'x', want: ['stem'] });
stemCase('integers with ties', normals(80, 3, 50, 8).map((v) => Math.round(v)));
stemCase('heights 62 to 75 with one decimal', round1(normals(40, 5, 68.5, 2.4)));
stemCase('negatives spanning zero', round1(normals(60, 4, 0, 3)));
stemCase('all negative', round1(normals(30, 6, -40, 5)));
stemCase('large range, lognormal', normals(150, 2, 5, 2).map((v) => Math.exp(v)));
stemCase('tiny range far from zero', normals(25, 9, 1000, 0.002));
stemCase('all values equal', [5, 5, 5, 5]);
stemCase('two values', [0.25, 0.75]);
stemCase('values with zero and small magnitudes', round1(normals(45, 12, 0.2, 0.9)));
stemCase('n=1000 integers', normals(1000, 8, 500, 120).map((v) => Math.round(v)));
add('extra sex test_probs equal', 'distribution_extra', col(students, 'sex'), { column: 'sex', want: ['test_probs', 'ci'] });
add('extra sex test_probs 0.8/0.2', 'distribution_extra', col(students, 'sex'), { column: 'sex', want: ['test_probs'], probs: { F: 0.8, M: 0.2 } });
add('extra bad level', 'distribution_extra', col(students, 'height'), { column: 'height', want: ['ci'], level: 1.5 });
