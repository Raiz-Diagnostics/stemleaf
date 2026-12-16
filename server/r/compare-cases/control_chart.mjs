// Cases for op control_chart (ui/kit-r-control_chart.js) against r/op_control_chart.R: Shewhart charts, Levey-Jennings
// with the Westgard rules, attribute charts, EWMA, CUSUM, capability, phases, missing values and errors.
import { normals, rng, round1 } from '../compare-lib.mjs';

export const cases = [];
const add = (label, columns, args) => cases.push({ label: `control_chart ${label}`, op: 'control_chart', columns, args });

/** n normals with a mean shift of `shift` from index `at` on. */
const shifted = (n, seed, m, s, at = n, shift = 0) => normals(n, seed, m, s).map((v, i) => (i >= at ? v + shift : v));
/** Subgroup ids g1..gm repeated sizes[i] times, and matching values. */
function grouped(sizes, seed, m, s, shiftFrom = Infinity, shift = 0) {
  const total = sizes.reduce((a, b) => a + b, 0); const v = normals(total, seed, m, s); const sg = [];
  sizes.forEach((sz, i) => { for (let j = 0; j < sz; j++) sg.push(`g${i + 1}`); });
  let p = 0; const y = v.map((x) => { const gi = Number(sg[p++].slice(1)) - 1; return gi >= shiftFrom ? x + shift : x; });
  return { y, sg };
}
const rep = (n, k) => Array.from({ length: n }, () => k);

// ---- individuals and moving range
const ind = shifted(60, 21, 100, 3, 40, 5);
add('imr defaults', { x: ind }, { y: 'x' });
add('imr all nelson tests', { x: ind }, { y: 'x', tests: [1, 2, 3, 4, 5, 6, 7, 8] });
add('imr trend and alternation', { x: Array.from({ length: 40 }, (_, i) => (i < 8 ? 10 + i * 0.4 : i < 24 ? 10 + (i % 2 ? 0.3 : -0.3) : 10 + normals(1, i)[0] * 0.2)) }, { y: 'x', tests: [1, 2, 3, 4, 5, 6, 7, 8] });
add('imr capability with target', { x: normals(80, 22, 50, 2) }, { y: 'x', capability: true, lsl: 43, usl: 57, target: 50 });
add('imr capability without target, usl only', { x: normals(50, 23, 50, 2) }, { y: 'x', capability: true, usl: 56 });
add('imr capability lsl only level 0.9', { x: normals(35, 24, 50, 2) }, { y: 'x', capability: true, lsl: 45, level: 0.9 });
add('imr capability no specs', { x: normals(30, 25, 50, 2) }, { y: 'x', capability: true });
add('imr given limits', { x: ind }, { y: 'x', limits: { center: 100, sigma: 3 }, tests: [1, 2, 5], capability: true, lsl: 88, usl: 112 });
add('imr sigma_mult 2.5 and time labels', { x: normals(30, 26, 20, 1), t: Array.from({ length: 30 }, (_, i) => `2026-01-${String(i + 1).padStart(2, '0')}`) }, { y: 'x', time: 't', sigma_mult: 2.5, tests: [1, 2] });
add('imr numeric time', { x: normals(25, 27, 20, 1), t: Array.from({ length: 25 }, (_, i) => 1000 + i * 0.5) }, { y: 'x', time: 't' });
add('imr exclude violations from limits', { x: ind }, { y: 'x', exclude_violations_from_limits: true, tests: [1] });
add('imr missing values', { x: ind.map((v, i) => (i % 9 === 4 ? null : v)) }, { y: 'x', tests: [1, 2] });
add('imr phases with capability', { x: [...normals(30, 28, 50, 2), ...normals(30, 29, 53, 1.5), ...normals(20, 30, 50, 2.5)], ph: [...rep(30, 'A'), ...rep(30, 'B'), ...rep(20, 'C')] },
  { y: 'x', phase: 'ph', tests: [1, 2], capability: true, lsl: 44, usl: 58, target: 51 });
add('imr unique subgroup labels', { x: normals(20, 31, 5, 1), s: Array.from({ length: 20 }, (_, i) => `run ${i + 1}`) }, { y: 'x', subgroup: 's', chart: 'imr' });
add('imr constant data', { x: rep(12, 4) }, { y: 'x', tests: [1, 2, 7] });

// ---- Xbar-R and Xbar-S
const g3 = grouped(rep(30, 3), 41, 50, 2, 20, 3), g5 = grouped(rep(24, 5), 42, 50, 2);
add('xbar_r n=3', { x: g3.y, g: g3.sg }, { y: 'x', subgroup: 'g', chart: 'xbar_r', tests: [1, 2, 5, 6], capability: true, lsl: 42, usl: 60 });
add('xbar_r n=5', { x: g5.y, g: g5.sg }, { y: 'x', subgroup: 'g', chart: 'xbar_r', tests: [1, 2, 3, 4, 5, 6, 7, 8], capability: true, lsl: 40, usl: 60, target: 50 });
add('xbar_s n=3', { x: g3.y, g: g3.sg }, { y: 'x', subgroup: 'g', chart: 'xbar_s', tests: [1, 5], capability: true, lsl: 42, usl: 60 });
add('xbar_s n=5', { x: g5.y, g: g5.sg }, { y: 'x', subgroup: 'g', chart: 'xbar_s', capability: true, lsl: 40, usl: 60 });
const un = grouped([2, 3, 5, 4, 1, 6, 3, 2, 5, 4, 3, 7, 2, 4, 5, 3, 6, 2, 4, 3], 43, 20, 1.5);
add('xbar_r unbalanced with a subgroup of one', { x: un.y, g: un.sg }, { y: 'x', subgroup: 'g', chart: 'xbar_r', tests: [1, 2], capability: true, lsl: 15, usl: 25 });
add('xbar_s unbalanced', { x: un.y, g: un.sg }, { y: 'x', subgroup: 'g', chart: 'xbar_s', tests: [1] });
add('xbar_r default chart from subgroup', { x: g3.y, g: g3.sg }, { y: 'x', subgroup: 'g' });
add('xbar_r phases', { x: g5.y, g: g5.sg, p: g5.sg.map((s) => (Number(s.slice(1)) <= 12 ? 'before' : 'after')) }, { y: 'x', subgroup: 'g', chart: 'xbar_r', phase: 'p', capability: true, lsl: 40, usl: 60 });
add('xbar_r with missing values', { x: g3.y.map((v, i) => (i % 11 === 3 ? null : v)), g: g3.sg.map((s, i) => (i % 17 === 5 ? null : s)) }, { y: 'x', subgroup: 'g', chart: 'xbar_r' });
add('xbar_r exclude violations', { x: g3.y, g: g3.sg }, { y: 'x', subgroup: 'g', chart: 'xbar_r', exclude_violations_from_limits: true });
add('xbar_s numeric subgroup column', { x: g3.y, g: g3.sg.map((s) => Number(s.slice(1))) }, { y: 'x', subgroup: 'g', chart: 'xbar_s' });
add('xbar_r n=25 and n=2', { x: [...normals(25, 44, 0, 1), ...normals(25, 45, 0, 1), ...normals(2, 46, 0, 1), ...normals(2, 47, 0, 1)], g: [...rep(25, 'a'), ...rep(25, 'b'), ...rep(2, 'c'), ...rep(2, 'd')] }, { y: 'x', subgroup: 'g', chart: 'xbar_r' });

// ---- Levey-Jennings with Westgard
const lj = shifted(80, 51, 5.0, 0.2, 55, 0.5);
add('levey_jennings baseline first 30', { x: lj }, { y: 'x', chart: 'levey_jennings', baseline: 30 });
add('levey_jennings given mean and sd', { x: lj }, { y: 'x', chart: 'levey_jennings', mean: 5, sd: 0.2 });
add('levey_jennings given mean only (sd from data)', { x: lj }, { y: 'x', chart: 'levey_jennings', mean: 5 });
add('levey_jennings all data, a subset of rules', { x: lj }, { y: 'x', chart: 'levey_jennings', westgard: ['1-3s', '2-2s', 'R-4s'] });
add('levey_jennings rule patterns', { x: [0, 0.1, 2.3, 2.4, 0, -2.2, 2.5, 0.2, -0.1, 1.2, 1.3, 1.4, 1.1, 0, 0.5, 0.6, 0.4, 0.3, 0.2, 0.1, 0.7, 0.2, -3.5, 0, 0.1].map((v) => 10 + v * 0.5) }, { y: 'x', chart: 'levey_jennings', mean: 10, sd: 0.5 });
add('levey_jennings phases, baseline phase', { x: [...normals(30, 52, 5, 0.2), ...normals(30, 53, 5.3, 0.25)], p: [...rep(30, 'lot 1'), ...rep(30, 'lot 2')] }, { y: 'x', chart: 'levey_jennings', phase: 'p', baseline: 'lot 1' });
add('levey_jennings phases, own limits, with nelson tests', { x: [...normals(30, 54, 5, 0.2), ...normals(30, 55, 5.3, 0.25)], p: [...rep(30, 'lot 1'), ...rep(30, 'lot 2')] }, { y: 'x', chart: 'levey_jennings', phase: 'p', tests: [1, 2] });
add('levey_jennings exclude violations', { x: lj }, { y: 'x', chart: 'levey_jennings', exclude_violations_from_limits: true, baseline: 60 });
add('levey_jennings capability', { x: normals(50, 56, 5, 0.2) }, { y: 'x', chart: 'levey_jennings', capability: true, lsl: 4.3, usl: 5.7, target: 5 });
add('levey_jennings run labels and missing', { x: lj.map((v, i) => (i % 13 === 6 ? null : v)), s: lj.map((_, i) => `run ${i + 1}`) }, { y: 'x', chart: 'levey_jennings', subgroup: 's', baseline: 20 });

// ---- attribute charts
const nS = Array.from({ length: 25 }, (_, i) => 80 + ((i * 37) % 41));
const dP = nS.map((n, i) => Math.round(n * (0.06 + 0.04 * Math.sin(i)) + (i === 12 ? 9 : 0)));
add('p with varying sample size', { d: dP, n: nS }, { y: 'd', chart: 'p', sample_size: 'n', tests: [1, 2, 5] });
add('p from 0/1 rows and a subgroup', { d: Array.from({ length: 200 }, (_, i) => ((i * 7919) % 17 < 3 ? 1 : 0)), g: Array.from({ length: 200 }, (_, i) => `b${Math.floor(i / 20) + 1}`) }, { y: 'd', chart: 'p', subgroup: 'g' });
add('np constant sample size', { d: Array.from({ length: 30 }, (_, i) => 4 + ((i * 5) % 7)), n: rep(30, 100) }, { y: 'd', chart: 'np', sample_size: 'n', tests: [1, 2, 3] });
add('c chart', { d: [3, 5, 2, 4, 6, 1, 3, 12, 4, 3, 2, 5, 4, 3, 6, 2, 4, 3, 5, 4, 2, 3, 4, 5, 3] }, { y: 'd', chart: 'c', tests: [1, 2, 3, 4, 5, 6, 7, 8] });
add('u chart', { d: dP, n: nS.map((v) => v / 10) }, { y: 'd', chart: 'u', sample_size: 'n', tests: [1, 5] });
add('c chart given center and phases', { d: [3, 5, 2, 4, 6, 1, 3, 12, 4, 3, 2, 5, 4, 3, 6, 2, 4, 3, 5, 4], ph: [...rep(10, 'a'), ...rep(10, 'b')] }, { y: 'd', chart: 'c', phase: 'ph', tests: [1] });
add('c chart given center', { d: [3, 5, 2, 4, 6, 1, 3, 12, 4, 3] }, { y: 'd', chart: 'c', mean: 4 });
add('p exclude violations', { d: dP, n: nS }, { y: 'd', chart: 'p', sample_size: 'n', exclude_violations_from_limits: true });
add('p capability is declined', { d: dP, n: nS }, { y: 'd', chart: 'p', sample_size: 'n', capability: true, usl: 1 });

// ---- EWMA and CUSUM
add('ewma individuals', { x: shifted(50, 61, 10, 1, 30, 1.2) }, { y: 'x', chart: 'ewma', lambda: 0.3 });
add('ewma default lambda and L 2.7', { x: shifted(40, 62, 10, 1, 25, 1) }, { y: 'x', chart: 'ewma', sigma_mult: 2.7 });
add('ewma subgroups', { x: g3.y, g: g3.sg }, { y: 'x', subgroup: 'g', chart: 'ewma', lambda: 0.25 });
add('ewma phases', { x: [...normals(25, 63, 10, 1), ...normals(25, 64, 11, 1)], ph: [...rep(25, 'a'), ...rep(25, 'b')] }, { y: 'x', chart: 'ewma', phase: 'ph' });
add('cusum individuals', { x: shifted(50, 65, 10, 1, 25, 1.5) }, { y: 'x', chart: 'cusum' });
add('cusum k and h given with target', { x: shifted(50, 66, 10, 1, 25, 1.5) }, { y: 'x', chart: 'cusum', k: 0.75, h: 4, mean: 10, sd: 1 });
add('cusum subgroups unbalanced', { x: un.y, g: un.sg }, { y: 'x', subgroup: 'g', chart: 'cusum' });
add('cusum capability', { x: normals(40, 67, 10, 1) }, { y: 'x', chart: 'cusum', capability: true, lsl: 6.5, usl: 13.5 });

// ---- errors
add('error unknown column', { x: ind }, { y: 'nope' });
add('error unknown subgroup column', { x: ind }, { y: 'x', subgroup: 'zz' });
add('error y not numeric', { x: ind.map((_, i) => (i % 2 ? 'a' : 'b')) }, { y: 'x' });
add('error xbar without subgroup', { x: ind }, { y: 'x', chart: 'xbar_r' });
add('error unknown chart', { x: ind }, { y: 'x', chart: 'pareto' });
add('error p count above sample size', { d: [5, 3, 9], n: [4, 10, 10] }, { y: 'd', chart: 'p', sample_size: 'n' });
add('error p needs sample size', { d: [1, 0, 1, 1] }, { y: 'd', chart: 'p' });
add('error u needs sample size', { d: [1, 2, 3] }, { y: 'd', chart: 'u' });
add('error too few rows', { x: [1, null, null] }, { y: 'x' });
add('error bad test number', { x: ind }, { y: 'x', tests: [9] });
add('error bad westgard rule', { x: ind }, { y: 'x', chart: 'levey_jennings', westgard: ['3-3s'] });
add('error baseline too long', { x: round1(normals(10, 68, 5, 1)) }, { y: 'x', chart: 'levey_jennings', baseline: 20 });
add('error baseline phase missing', { x: normals(10, 69, 5, 1), p: rep(10, 'a') }, { y: 'x', chart: 'levey_jennings', phase: 'p', baseline: 'b' });
add('error imr repeated subgroup', { x: normals(10, 70, 5, 1), g: rep(10, 'a') }, { y: 'x', subgroup: 'g', chart: 'imr' });
add('error xbar_r all subgroups of one', { x: normals(6, 71, 5, 1), g: ['a', 'b', 'c', 'd', 'e', 'f'] }, { y: 'x', subgroup: 'g', chart: 'xbar_r' });
add('error ewma lambda', { x: normals(10, 72, 5, 1) }, { y: 'x', chart: 'ewma', lambda: 1.5 });
add('error imr one point in a phase', { x: normals(11, 73, 5, 1), p: [...rep(10, 'a'), 'b'] }, { y: 'x', phase: 'p' });
// keep a reference to rng so the import is used by tooling that tree-shakes unused names
void rng;
