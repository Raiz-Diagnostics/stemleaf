// Cases for op fit_logistic (the Logistic analysis of Y by X) in ui/kit-r-logistic.js against r/op_fit_logistic.R.
// Separation is decided by the data (the X ranges of the two levels touch or do not overlap) before any fitting, so
// R and the port return the same error; R's glm alone would "converge" to huge coefficients with only a warning.
import { students, measures, col, normals, rng, round1 } from '../compare-lib.mjs';

export const cases = [];
const add = (label, columns, args) => cases.push({ label, op: 'fit_logistic', columns, args });
const S = col(students, 'age', 'height', 'weight', 'sex'), M = col(measures, 'group', 'gene_a', 'gene_b', 'score', 'qc');

add('logistic sex by height', S, { x: 'height', y: 'sex' });
add('logistic sex by weight', S, { x: 'weight', y: 'sex' });
add('logistic sex by age (replicated x, lack of fit)', S, { x: 'age', y: 'sex' });
add('logistic measures qc by gene_a', M, { x: 'gene_a', y: 'qc' });
add('logistic measures qc by score', M, { x: 'score', y: 'qc' });
add('logistic measures qc by gene_b', M, { x: 'gene_b', y: 'qc' });

const r = rng(81);
const strong = { x: normals(60, 82, 0, 1), y: [] };
strong.y = strong.x.map((v) => (v + 0.45 * (r() - 0.5) > 0 ? 'hit' : 'miss'));
add('logistic strong effect with overlap (large coefficients, more iterations)', strong, { x: 'x', y: 'y' });
const rounded = { x: round1(normals(80, 83, 10, 3)), y: normals(80, 84, 0, 1).map((v, i) => (v > 0.2 ? 'yes' : 'no')) };
add('logistic rounded x with many replicates', rounded, { x: 'x', y: 'y' });
add('logistic tiny magnitudes', { x: normals(50, 85, 0.00002, 0.00001), y: normals(50, 86, 0, 1).map((v) => (v > 0 ? 'b' : 'a')) }, { x: 'x', y: 'y' });
add('logistic large magnitudes', { x: normals(50, 87, 3e6, 1e5), y: normals(50, 88, 0, 1).map((v) => (v > 0 ? 'b' : 'a')) }, { x: 'x', y: 'y' });

add('logistic perfectly separated (error on both sides)', { x: [1, 2, 3, 4, 5, 6, 7, 8], y: ['a', 'a', 'a', 'a', 'b', 'b', 'b', 'b'] }, { x: 'x', y: 'y' });
add('logistic reversed perfect separation', { x: [1, 2, 3, 4, 5, 6, 7, 8], y: ['b', 'b', 'b', 'b', 'a', 'a', 'a', 'a'] }, { x: 'x', y: 'y' });
add('logistic quasi-complete separation (levels touch at one x)', { x: [1, 2, 3, 4, 4, 5, 6, 7], y: ['a', 'a', 'a', 'a', 'b', 'b', 'b', 'b'] }, { x: 'x', y: 'y' });
add('logistic nearly separated (one overlapping pair, converges)', { x: [1, 2, 3, 4, 5, 3.5, 6, 7, 8, 9], y: ['a', 'a', 'a', 'a', 'b', 'b', 'a', 'b', 'b', 'b'] }, { x: 'x', y: 'y' });

add('logistic missing values in x and y', { ...S, height: S.height.map((v, i) => (i % 9 === 4 ? null : v)), sex: S.sex.map((v, i) => (i % 11 === 3 ? null : v)) }, { x: 'height', y: 'sex' });
add('logistic three levels (error: two levels are supported)', M, { x: 'gene_a', y: 'group' });
add('logistic one level error', { x: [1, 2, 3, 4, 5], y: ['a', 'a', 'a', 'a', 'a'] }, { x: 'x', y: 'y' });
add('logistic constant x error', { x: [2, 2, 2, 2, 2, 2], y: ['a', 'b', 'a', 'b', 'a', 'b'] }, { x: 'x', y: 'y' });
add('logistic too few rows error', { x: [1, 2, 3], y: ['a', 'b', 'a'] }, { x: 'x', y: 'y' });
add('logistic every x replicated (no lack of fit test beyond two points)', { x: [1, 1, 2, 2, 3, 3, 4, 4], y: ['a', 'b', 'a', 'a', 'b', 'a', 'b', 'b'] }, { x: 'x', y: 'y' });
// Numeric-looking Y levels order numerically (2 before 10), so the log odds are for 2/10.
add('logistic numeric-looking Y levels 2 and 10', { x: normals(40, 72, 0, 1).map((v) => v), y: normals(40, 72, 0, 1).map((v, i) => (v + 0.8 * normals(40, 73, 0, 1)[i] > 0 ? '10' : '2')) }, { x: 'x', y: 'y' });
