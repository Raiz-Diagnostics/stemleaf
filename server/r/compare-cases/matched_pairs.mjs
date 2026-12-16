// Cases for op matched_pairs in ui/kit-r-matched_pairs.js against r/op_matched_pairs.R: the paired t report, the signed-rank
// and sign tests, Bland-Altman (absolute and percentage), Passing-Bablok, Deming and the scatter regression line.
import { students, measures, col, normals, rng, round1 } from '../compare-lib.mjs';

export const cases = [];
const add = (label, columns, args) => cases.push({ label, op: 'matched_pairs', columns, args });
const S = col(students, 'age', 'sex', 'height', 'weight'), M = col(measures, 'group', 'qc', 'gene_a', 'gene_b', 'gene_c', 'score');
const ALL = ['bland_altman', 'ba_percent', 'passing_bablok', 'deming', 'scatter', 'pairs_plot'];

// Two methods measuring the same 60 samples: bias +2, proportional error 5 percent, a little noise in each.
const truth = normals(60, 801, 50, 15).map((v) => Math.abs(v) + 5);
const noiseA = normals(60, 802, 0, 1.5), noiseB = normals(60, 803, 0, 2.5);
const methA = truth.map((v, i) => v + noiseA[i]);
const methB = truth.map((v, i) => 2 + 1.05 * v + noiseB[i]);
const methods = { a: methA, b: methB };

add('students height vs weight plain', S, { y1: 'height', y2: 'weight', options: [] });
add('students weight vs height all options', S, { y1: 'weight', y2: 'height', options: ALL });
add('synthetic methods with bias and proportional error, all options', methods, { y1: 'a', y2: 'b', options: ALL });
add('synthetic methods alpha 0.1 and Deming ratio 2', methods, { y1: 'a', y2: 'b', options: ['bland_altman', 'passing_bablok', 'deming', 'scatter'], alpha: 0.1, deming_ratio: 2 });
add('synthetic methods by a grouping column', { ...methods, g: Array.from({ length: 60 }, (_, i) => ['lab1', 'lab2', 'lab3'][i % 3]) }, { y1: 'a', y2: 'b', by: 'g', options: ['bland_altman', 'passing_bablok', 'deming', 'scatter'] });
add('measures several pairs with by qc', M, { pairs: [{ y1: 'gene_a', y2: 'gene_b' }, { y1: 'gene_c', y2: 'score' }], by: 'qc', options: ['bland_altman', 'ba_percent', 'passing_bablok', 'deming'] });
const tiedA = round1(normals(40, 810, 20, 5)).map((v) => Math.round(v)), tiedB = tiedA.map((v, i) => v + (i % 4 === 0 ? 0 : i % 3 === 0 ? 1 : -1));
add('ties in x and in the differences (zeros, normal approximation, repeated Y1)', { a: tiedA, b: tiedB }, { y1: 'a', y2: 'b', options: ALL });
add('missing values in both columns', { a: methA.map((v, i) => (i % 7 === 3 ? null : v)), b: methB.map((v, i) => (i % 11 === 5 ? null : v)) }, { y1: 'a', y2: 'b', options: ALL });
add('n = 3', { a: [1, 2, 4], b: [1.2, 2.9, 4.1] }, { y1: 'a', y2: 'b', options: ALL });
add('n = 2 has the t report but no limits or regressions', { a: [1, 3], b: [2, 3.5] }, { y1: 'a', y2: 'b', options: ALL });
add('perfect agreement (every difference zero)', { a: [1, 2, 3, 4, 5, 6], b: [1, 2, 3, 4, 5, 6] }, { y1: 'a', y2: 'b', options: ALL });
add('constant bias (zero standard deviation of the differences)', { a: [1, 2, 3, 4, 5, 6.5], b: [3, 4, 5, 6, 7, 8.5] }, { y1: 'a', y2: 'b', options: ALL });
add('negative association (slopes below -1, shifted median)', { a: [1, 2, 3, 4, 5, 6, 7, 8], b: [20, 17.5, 14, 12.1, 8.3, 6.2, 2.9, 1] }, { y1: 'a', y2: 'b', options: ['passing_bablok', 'deming', 'scatter', 'bland_altman'] });
add('zero means drop out of the percentage differences', { a: [-1, 0, 1, 2, 3, 4.5], b: [1, 0.2, -0.4, 2.3, 3.1, 4.4] }, { y1: 'a', y2: 'b', options: ['ba_percent'] });
add('large n (200) all options', { a: normals(200, 820, 100, 20), b: normals(200, 821, 103, 21) }, { y1: 'a', y2: 'b', options: ALL });
const sm = rng(830); const skewed = { a: Array.from({ length: 30 }, () => sm() * 10), b: Array.from({ length: 30 }, () => sm() * 10) };
add('unrelated columns, wide spread', skewed, { y1: 'a', y2: 'b', options: ALL });
add('a group with fewer than 2 complete pairs becomes a message', { a: [1, 2, 3, 4, 5, 6, 7], b: [1.5, 2.4, 3.3, 4.1, 5.6, 6.2, 7.9], g: ['x', 'x', 'x', 'x', 'x', 'x', 'y'] }, { y1: 'a', y2: 'b', by: 'g', options: ['bland_altman'] });
add('error: fewer than 2 complete pairs', { a: [1, null, null], b: [null, 2, 3] }, { y1: 'a', y2: 'b', options: [] });
add('error: alpha out of range', { a: [1, 2, 3], b: [2, 3, 5] }, { y1: 'a', y2: 'b', alpha: 1.5, options: [] });
// Above the stated row counts the quadratic parts are refused with a message, the same on both sides.
const bigPB = (n) => { const a = Array.from({ length: n }, (_, i) => 50 + 10 * Math.sin(i * 1.7) + (i % 13)); return { a, b: a.map((v, i) => 1.02 * v + 2 + Math.cos(i * 0.31) * 3) }; };
add('Passing-Bablok refused above 3000 pairs, the rest of the report is kept', bigPB(3001), { y1: 'a', y2: 'b', options: ['bland_altman', 'passing_bablok', 'scatter'] });
add('Passing-Bablok at 1301 pairs (845,650 slopes; was refused above 1000 before 2026-11-12)', bigPB(1301), { y1: 'a', y2: 'b', options: ['bland_altman', 'passing_bablok', 'scatter'] });
add('Passing-Bablok at 1001 pairs with tied Y1 values', (() => { const t = bigPB(1001); return { a: t.a.map((v) => Math.round(v)), b: t.b }; })(), { y1: 'a', y2: 'b', options: ['passing_bablok'] });
// Bland-Altman limits multiplier (limit_multiplier): 1.96 is the default, 2 is the 1986 convention; the confidence limits of each limit follow it.
add('limit_multiplier 2 (Bland and Altman 1986), absolute and percentage limits', methods, { y1: 'a', y2: 'b', options: ['bland_altman', 'ba_percent'], limit_multiplier: 2 });
add('limit_multiplier 2.5 with alpha 0.1 by a grouping column', { ...methods, g: Array.from({ length: 60 }, (_, i) => ['lab1', 'lab2'][i % 2]) }, { y1: 'a', y2: 'b', by: 'g', options: ['bland_altman', 'passing_bablok'], alpha: 0.1, limit_multiplier: 2.5 });
add('limit_multiplier 1.96 given explicitly equals the default', methods, { y1: 'a', y2: 'b', options: ['bland_altman', 'ba_percent'], limit_multiplier: 1.96 });
add('error: limit_multiplier out of range', { a: [1, 2, 3, 4], b: [2, 3, 5, 4.5] }, { y1: 'a', y2: 'b', options: ['bland_altman'], limit_multiplier: 5 });
const big5 = Array.from({ length: 5001 }, (_, i) => 50 + 10 * Math.sin(i * 1.7) + (i % 13));
add('Deming refused above 5000 pairs, the rest of the report is kept', { a: big5, b: big5.map((v, i) => 1.02 * v + 2 + Math.cos(i * 0.31) * 3) }, { y1: 'a', y2: 'b', options: ['bland_altman', 'passing_bablok', 'deming'] });
