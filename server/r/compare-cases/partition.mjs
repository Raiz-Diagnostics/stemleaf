// Cases for op partition in ui/kit-r-partition.js against r/op_partition.R: continuous and nominal responses, continuous and
// nominal factors, missing values, ties, the tree grown by Split (grow 1), Go (grow large) and replayed from explicit splits.
// Cases with `ref` also run the first split through op partition_reference (r/op_partition_reference.R), an exhaustive
// search written separately (every cut, every subset of levels, lm and anova for the scores).
import { students, measures, col, normals, rng } from '../compare-lib.mjs';

export const cases = [];
const S = col(students, 'age', 'sex', 'height', 'weight'), M = col(measures, 'group', 'gene_a', 'gene_b', 'gene_c', 'gene_d', 'score', 'qc');
const C = (n) => ({ name: n, type: 'continuous' }), N = (n) => ({ name: n, type: 'nominal' });

// Compare the first split of R's op with the exhaustive search (same column, same cut or level set, gain, -log10(p)).
function check(r, b) {
  if (b.none) return r.splits.length ? 'the exhaustive search found no split but the op made one' : undefined;
  const s = r.splits[0]; if (!s) return 'the op made no split but the exhaustive search found one in ' + b.column;
  const close = (u, v) => Math.abs(u - v) <= 1e-8 * Math.max(1, Math.abs(u), Math.abs(v));
  if (s.column !== b.column) return `first split on ${s.column}, exhaustive search says ${b.column}`;
  if (!close(s.gain, b.gain)) return `gain ${s.gain} vs exhaustive ${b.gain}`;
  if (!close(s.logworth, b.logworth)) return `-log10(p) ${s.logworth} vs exhaustive ${b.logworth}`;
  if (s.type === 'continuous') {
    if (s.cut !== b.cut) return `cut ${s.cut} vs exhaustive ${b.cut}`;
    if ((s.missing_side ?? 'none') !== b.side) return `missing side ${s.missing_side} vs exhaustive ${b.side}`;
  } else {
    const L = [].concat(s.left_levels), R = [].concat(s.right_levels), B = [].concat(b.left);
    const A = L.slice().sort().join('|'), Bs = B.slice().sort().join('|');
    const Bc = [...L, ...R].filter((l) => !B.includes(l)).sort().join('|');
    if (A !== Bs && A !== Bc) return `level groups {${A}} vs exhaustive {${Bs}}`;
  }
}
const add = (label, columns, args, ref = false) => {
  const c = { label, op: 'partition', columns, args };
  if (ref) c.base = { op: 'partition_reference', check };
  cases.push(c);
};

// ---- synthetic tables (seeded) ----
const n1 = 120, x1 = normals(n1, 901, 50, 15), x2 = normals(n1, 902, 0, 1), x3 = normals(n1, 903, 10, 3);
const grp = Array.from({ length: n1 }, (_, i) => ['red', 'green', 'blue', 'amber'][(i * 7 + (i >> 2)) % 4]);
const eps = normals(n1, 904, 0, 4);
const step = { x1, x2, x3, grp, y: x1.map((v, i) => (v > 52 ? 40 : 20) + (grp[i] === 'blue' ? 6 : 0) + eps[i]) };
const xa = normals(160, 910, 0, 1), xb = normals(160, 911, 0, 1), noisy = normals(160, 912, 0, 0.3);
const xorT = { a: xa, b: xb, y: xa.map((v, i) => (v > 0 !== xb[i] > 0 ? 5 : 0) + noisy[i]) };
const rs = rng(920);
const bu = normals(150, 930, 0, 1);
const bin = { u: bu, v: normals(150, 931, 5, 2), site: Array.from({ length: 150 }, (_, i) => ['s1', 's2', 's3'][i % 3]), cls: bu.map((v) => (rs() < (v > 0.3 ? 0.85 : 0.2) ? 'case' : 'ctrl')) };
const tri = { p: normals(150, 940, 0, 1), q: normals(150, 941, 0, 1), site: Array.from({ length: 150 }, (_, i) => ['s1', 's2', 's3'][(i * 5) % 3]) };
tri.cls = tri.p.map((v, i) => (v < -0.4 ? 'low' : v < 0.5 ? (tri.q[i] > 0 ? 'mid' : 'low') : 'high'));
const MF = [N('group'), C('gene_a'), C('gene_b'), C('gene_c'), C('gene_d'), N('qc')];
const MG = [C('gene_a'), C('gene_b'), C('gene_c'), C('gene_d'), N('qc')];

// ---- students and measures: Split once, Go, explicit splits ----
add('students height by age, sex, weight: one Split', S, { y: 'height', y_type: 'continuous', factors: [C('age'), N('sex'), C('weight')], grow: 1 }, true);
add('students height: three Splits', S, { y: 'height', y_type: 'continuous', factors: [C('age'), N('sex'), C('weight')], grow: 3 }, true);
add('students height: Go (min split 5)', S, { y: 'height', y_type: 'continuous', factors: [C('age'), N('sex'), C('weight')], grow: 100 });
add('students weight: Go with min split 2', S, { y: 'weight', y_type: 'continuous', factors: [C('age'), N('sex'), C('height')], grow: 100, min_split: 2 });
add('students weight: Go with min split 15', S, { y: 'weight', y_type: 'continuous', factors: [C('age'), N('sex'), C('height')], grow: 100, min_split: 15 });
add('students sex (nominal) by height, weight, age', S, { y: 'sex', y_type: 'nominal', factors: [C('height'), C('weight'), C('age')], grow: 1 }, true);
add('students sex: Go', S, { y: 'sex', y_type: 'nominal', factors: [C('height'), C('weight'), C('age')], grow: 100 });
add('students sex: target M', S, { y: 'sex', y_type: 'nominal', factors: [C('height'), C('weight')], grow: 4, target: 'M' });
add('measures score by group, genes: one Split', M, { y: 'score', y_type: 'continuous', factors: MF, grow: 1 }, true);
add('measures score: Go', M, { y: 'score', y_type: 'continuous', factors: MF, grow: 100 });
add('measures score: five Splits, adjustment off', M, { y: 'score', y_type: 'continuous', factors: MF, grow: 5, adjust: false }, true);
add('measures qc (two levels) by group and genes: Go', M, { y: 'qc', y_type: 'nominal', factors: [N('group'), C('gene_a'), C('gene_b'), C('gene_c'), C('gene_d'), C('score')], grow: 100 });
add('measures qc: one Split', M, { y: 'qc', y_type: 'nominal', factors: [N('group'), C('gene_a'), C('gene_b'), C('gene_c'), C('gene_d'), C('score')], grow: 1 }, true);
add('measures group (three levels) by genes and qc: Go', M, { y: 'group', y_type: 'nominal', factors: MG, grow: 100 });
add('measures group: one Split, three response levels', M, { y: 'group', y_type: 'nominal', factors: MG, grow: 1 }, true);
add('measures group: target low orders levels', M, { y: 'group', y_type: 'nominal', factors: [C('gene_a'), C('gene_b'), N('qc')], grow: 3, target: 'low' });

// ---- explicit splits (the saved tree) and Prune ----
add('explicit: root on age then left child on sex', S, { y: 'height', y_type: 'continuous', factors: [C('age'), N('sex'), C('weight')], splits: [{ node: 0, column: 'age' }, { node: 1, column: 'sex' }] });
add('explicit then Split continues the tree', S, { y: 'height', y_type: 'continuous', factors: [C('age'), N('sex'), C('weight')], splits: [{ node: 0, column: 'sex' }], grow: 2 });
add('explicit: split here on a column that is not the best', S, { y: 'height', y_type: 'continuous', factors: [C('age'), N('sex'), C('weight')], splits: [{ node: 0, column: 'weight' }, { node: 2, column: 'age' }, { node: 3, column: 'sex' }] });
add('explicit: no splits and no grow is the root alone', S, { y: 'height', y_type: 'continuous', factors: [C('age'), N('sex')] });
add('explicit nominal response, two splits', M, { y: 'qc', y_type: 'nominal', factors: [N('group'), C('gene_a'), C('score')], splits: [{ node: 0, column: 'score' }, { node: 2, column: 'gene_a' }] });

// ---- synthetic structure ----
add('step function: the first split finds the step', step, { y: 'y', y_type: 'continuous', factors: [C('x1'), C('x2'), C('x3'), N('grp')], grow: 1 }, true);
add('step function: Go', step, { y: 'y', y_type: 'continuous', factors: [C('x1'), C('x2'), C('x3'), N('grp')], grow: 100 });
add('step function: four-level nominal factor, exhaustive subsets', { grp: step.grp, y: step.y }, { y: 'y', y_type: 'continuous', factors: [N('grp')], grow: 1 }, true);
add('XOR interaction: no good first split, greedy splits peel off the tails', xorT, { y: 'y', y_type: 'continuous', factors: [C('a'), C('b')], grow: 3 }, true);
add('XOR interaction: Go', xorT, { y: 'y', y_type: 'continuous', factors: [C('a'), C('b')], grow: 100, min_split: 10 });
add('binary response with a continuous signal', bin, { y: 'cls', y_type: 'nominal', factors: [C('u'), C('v'), N('site')], grow: 1 }, true);
add('binary response: Go', bin, { y: 'cls', y_type: 'nominal', factors: [C('u'), C('v'), N('site')], grow: 100 });
add('three-level response by two continuous factors and a nominal one', tri, { y: 'cls', y_type: 'nominal', factors: [C('p'), C('q'), N('site')], grow: 1 }, true);
add('three-level response: Go', tri, { y: 'cls', y_type: 'nominal', factors: [C('p'), C('q'), N('site')], grow: 100 });

// ---- missing values ----
const stepMiss = { ...step, x1: step.x1.map((v, i) => (i % 9 === 4 ? null : v)), y: step.y.map((v, i) => (i % 13 === 6 ? null : v)) };
add('missing response values are dropped; missing x joins a side', stepMiss, { y: 'y', y_type: 'continuous', factors: [C('x1'), C('x2'), N('grp')], grow: 1 }, true);
add('missing values: Go', stepMiss, { y: 'y', y_type: 'continuous', factors: [C('x1'), C('x2'), N('grp')], grow: 100 });
const missPred = { x: Array.from({ length: 40 }, (_, i) => (i < 12 ? null : i)), y: Array.from({ length: 40 }, (_, i) => (i < 12 ? 100 : i < 26 ? 10 : 12) + (i % 3)) };
add('missing x carries the signal: it goes to the side that fits', missPred, { y: 'y', y_type: 'continuous', factors: [C('x')], grow: 1 }, true);
const gMiss = { g: step.grp.map((v, i) => (i % 8 === 3 ? '' : v)), y: step.y };
add('missing nominal values are their own level', gMiss, { y: 'y', y_type: 'continuous', factors: [N('g')], grow: 2 }, true);
const binMiss = { ...bin, u: bin.u.map((v, i) => (i % 10 === 2 ? null : v)), cls: bin.cls.map((v, i) => (i % 17 === 5 ? null : v)) };
add('nominal response with missing values', binMiss, { y: 'cls', y_type: 'nominal', factors: [C('u'), C('v'), N('site')], grow: 1 }, true);
add('nominal response with missing values: Go', binMiss, { y: 'cls', y_type: 'nominal', factors: [C('u'), C('v'), N('site')], grow: 100 });

// ---- ties, tiny tables, degenerate columns ----
const ti = { x: [1, 1, 1, 2, 2, 2, 3, 3, 3, 4, 4, 4, 5, 5, 5, 6, 6, 6], y: [1, 2, 1, 2, 1, 2, 5, 6, 5, 6, 5, 6, 1, 2, 1, 2, 1, 2] };
add('ties in x (integers), repeated y', ti, { y: 'y', y_type: 'continuous', factors: [C('x')], grow: 100, min_split: 2 }, true);
add('two identical factor columns: the earlier one wins', { a: step.x1, b: step.x1, y: step.y }, { y: 'y', y_type: 'continuous', factors: [C('a'), C('b')], grow: 1 }, true);
add('symmetric data: equal gains, the first cut wins', { x: [1, 2, 3, 4, 5, 6], y: [0, 1, 0, 0, 1, 0] }, { y: 'y', y_type: 'continuous', factors: [C('x')], grow: 100, min_split: 2 });
add('perfect separation by a cut (p = 0, -log10(p) at its cap)', { x: [1, 2, 3, 4, 5, 6, 7, 8], y: [3, 3, 3, 3, 9, 9, 9, 9] }, { y: 'y', y_type: 'continuous', factors: [C('x')], grow: 5, min_split: 2 });
add('perfect separation, nominal response', { x: [1, 2, 3, 4, 5, 6, 7, 8], y: ['a', 'a', 'a', 'a', 'b', 'b', 'b', 'b'] }, { y: 'y', y_type: 'nominal', factors: [C('x')], grow: 5, min_split: 2 });
add('n = 2', { x: [1, 2], y: [3, 5] }, { y: 'y', y_type: 'continuous', factors: [C('x')], grow: 1, min_split: 2 });
add('n = 3', { x: [1, 2, 3], y: [3, 5, 9] }, { y: 'y', y_type: 'continuous', factors: [C('x')], grow: 5, min_split: 2 });
add('a constant factor gives no candidate, the other one is used', { c: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1], x: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], y: [1, 2, 3, 2, 3, 20, 21, 20, 22, 21] }, { y: 'y', y_type: 'continuous', factors: [C('c'), C('x')], grow: 1 }, true);
add('only constant factors: nothing to split, root alone', { c: [1, 1, 1, 1, 1, 1], g: ['a', 'a', 'a', 'a', 'a', 'a'], y: [1, 2, 3, 4, 5, 6] }, { y: 'y', y_type: 'continuous', factors: [C('c'), N('g')], grow: 3, min_split: 2 });
add('min split larger than n: root alone', S, { y: 'height', y_type: 'continuous', factors: [C('age')], grow: 3, min_split: 100 });
add('nominal factor with level text ties (equal means)', { g: ['b', 'a', 'c', 'b', 'a', 'c', 'b', 'a', 'c', 'b', 'a', 'c'], y: [1, 1, 5, 1, 1, 5, 1, 1, 5, 1, 1, 5] }, { y: 'y', y_type: 'continuous', factors: [N('g')], grow: 1 });
add('a node whose rows are all one response level is not split', { x: [1, 2, 3, 4, 5, 6, 7, 8, 9], y: ['a', 'a', 'a', 'a', 'b', 'a', 'a', 'a', 'a'] }, { y: 'y', y_type: 'nominal', factors: [C('x')], grow: 10, min_split: 2 });
const g12 = Array.from({ length: 96 }, (_, i) => `L${String(i % 12).padStart(2, '0')}`), e12 = normals(96, 950, 0, 0.5);
add('many-level nominal factor (12 levels), exhaustive subsets', { g: g12, y: g12.map((_, i) => ((i % 12) * 37) % 11 + e12[i]) }, { y: 'y', y_type: 'continuous', factors: [N('g')], grow: 1 }, true);
add('unbalanced: one big node and a few outliers', { x: Array.from({ length: 60 }, (_, i) => (i < 55 ? i * 0.01 : 10 + i)), y: Array.from({ length: 60 }, (_, i) => (i < 55 ? 1 + (i % 5) * 0.1 : 30 + i)) }, { y: 'y', y_type: 'continuous', factors: [C('x')], grow: 4, min_split: 3 }, true);
const bx = normals(400, 960, 0, 1), bz = normals(400, 961, 0, 1), be = normals(400, 962, 0, 1);
add('large n (400), Go with min split 10', { x: bx, z: bz, g: Array.from({ length: 400 }, (_, i) => ['a', 'b', 'c'][(i * 11) % 3]), y: be.map((v, i) => v + (i % 7 === 0 ? 3 : 0) + (bx[i] > 0.5 ? 2 : 0)) }, { y: 'y', y_type: 'continuous', factors: [C('x'), C('z'), N('g')], grow: 100, min_split: 10 });

// ---- errors (the messages must agree) ----
const E = { x: [1, 2, 3, 4, 5, 6], y: [1, 3, 2, 5, 4, 7] };
add('error: no factors', E, { y: 'y', y_type: 'continuous', factors: [] });
add('error: unknown column', E, { y: 'y', y_type: 'continuous', factors: [C('nope')] });
add('error: response is also a factor', E, { y: 'y', y_type: 'continuous', factors: [C('y')] });
add('error: constant response', { x: [1, 2, 3], y: [4, 4, 4] }, { y: 'y', y_type: 'continuous', factors: [C('x')] });
add('error: nominal response with one level', { x: [1, 2, 3], y: ['a', 'a', 'a'] }, { y: 'y', y_type: 'nominal', factors: [C('x')] });
add('error: fewer than 2 rows with a response', { x: [1, 2, 3], y: [4, null, null] }, { y: 'y', y_type: 'continuous', factors: [C('x')] });
add('error: split names a node that does not exist', E, { y: 'y', y_type: 'continuous', factors: [C('x')], splits: [{ node: 7, column: 'x' }] });
add('error: split names a node already split', E, { y: 'y', y_type: 'continuous', factors: [C('x')], splits: [{ node: 0, column: 'x' }, { node: 0, column: 'x' }] });
add('error: split names a column that is not a factor', E, { y: 'y', y_type: 'continuous', factors: [C('x')], splits: [{ node: 0, column: 'y' }] });
add('error: no valid split in that node', { x: [1, 1, 1, 1, 2, 3], y: [1, 2, 3, 4, 5, 9] }, { y: 'y', y_type: 'continuous', factors: [C('x')], splits: [{ node: 0, column: 'x' }, { node: 1, column: 'x' }] });
add('error: target is not a level', { x: [1, 2, 3, 4], y: ['a', 'b', 'a', 'b'] }, { y: 'y', y_type: 'nominal', factors: [C('x')], target: 'zzz' });
add('error: min split below 2', E, { y: 'y', y_type: 'continuous', factors: [C('x')], min_split: 1 });
add('error: nominal factor with more than 100 levels', { g: Array.from({ length: 120 }, (_, i) => `k${i}`), y: normals(120, 970, 0, 1) }, { y: 'y', y_type: 'continuous', factors: [N('g')] });
