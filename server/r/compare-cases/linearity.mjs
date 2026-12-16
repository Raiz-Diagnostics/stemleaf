// Cases for op linearity in ui/kit-r-linearity.js against r/op_linearity.R: weighted polynomial fits of degree 1 to 3,
// t tests of the nonlinear terms, deviation from linearity and the verdict, pooled repeatability, lack of fit,
// recovery and the linear range. The linearity_lm_reference cases compare the hand-written least squares (JavaScript,
// the same steps as the R op) with R's lm(y ~ poly(x, degree, raw = TRUE), weights = w).
import { normals, rng } from '../compare-lib.mjs';

export const cases = [];
const add = (label, columns, args, op = 'linearity') => cases.push({ label, op, columns, args });

// A study table: levels (assigned values) with reps replicates each; f(x) is the true response; noise sd is sd0 + cvp * x.
function study(levels, reps, f, seed, sd0, cvp) {
  const z = normals(levels.length * reps, seed, 0, 1); const x = [], y = [], g = [];
  levels.forEach((lv, i) => { for (let r = 0; r < reps; r++) { x.push(lv); y.push(f(lv) + z[i * reps + r] * (sd0 + cvp * lv)); g.push(lv < 0 ? 'neg' : 'pos'); } });
  return { x, y, g };
}
const L8 = [20, 40, 60, 80, 100, 120, 140, 160];
const lin = study(L8, 3, (v) => 1.5 + v, 901, 0.4, 0.015);
const bend = study(L8, 3, (v) => v - 0.004 * Math.max(0, v - 80) ** 2, 902, 0.4, 0.015);
const quad = study(L8, 4, (v) => 2 + 0.9 * v + 0.004 * v * v, 903, 0.5, 0.01);
const cub = study(L8, 3, (v) => 5 + 0.5 * v + 0.01 * v * v - 0.00005 * v ** 3, 904, 0.3, 0.01);
const A = { x: 'x', y: 'y' };

add('linear data, replicate triplets, defaults', { x: lin.x, y: lin.y }, { ...A });
add('linear data, 1/x^2 weights', { x: lin.x, y: lin.y }, { ...A, weighted: true });
add('bend at the top, defaults (allowable 5 percent)', { x: bend.x, y: bend.y }, { ...A });
add('bend at the top, weighted', { x: bend.x, y: bend.y }, { ...A, weighted: true });
add('bend at the top, tight allowable 1 percent and floor 0.5', { x: bend.x, y: bend.y }, { ...A, allowable_pct: 1, allowable_abs: 0.5 });
add('bend at the top, loose allowable 20 percent', { x: bend.x, y: bend.y }, { ...A, allowable_pct: 20 });
add('quadratic response, four replicates', { x: quad.x, y: quad.y }, { ...A });
add('cubic response, weighted, goal CV 2 percent', { x: cub.x, y: cub.y }, { ...A, weighted: true, goal_cv: 2 });
add('cubic response restricted to max_degree 2', { x: cub.x, y: cub.y }, { ...A, max_degree: 2 });
add('max_degree 1 reports only the line', { x: lin.x, y: lin.y }, { ...A, max_degree: 1 });
add('alpha 0.01', { x: quad.x, y: quad.y }, { ...A, alpha: 0.01 });
add('by a nominal column with two analytes', { x: [...lin.x, ...bend.x], y: [...lin.y, ...bend.y], g: [...lin.x.map(() => 'A linear'), ...bend.x.map(() => 'B bends')] }, { ...A, by: 'g' });
add('by a nominal column, weighted, goal CV', { x: [...lin.x, ...bend.x], y: [...lin.y, ...bend.y], g: [...lin.x.map(() => 'A'), ...bend.x.map(() => 'B')] }, { ...A, by: 'g', weighted: true, goal_cv: 3 });

// designs
const five = study([10, 30, 50, 70, 90], 2, (v) => 3 + 1.02 * v, 905, 0.3, 0.01);
add('five levels in duplicate (cubic fit has one residual df more than levels allow)', { x: five.x, y: five.y }, { ...A });
const four = study([5, 10, 20, 40], 3, (v) => 1 + v, 906, 0.2, 0.01);
add('four levels in triplicate: degree 3 allowed, fewer than five levels note', { x: four.x, y: four.y }, { ...A });
const three = study([10, 20, 30], 3, (v) => 2 * v, 907, 0.2, 0.01);
add('three levels: line and quadratic only', { x: three.x, y: three.y }, { ...A });
const single = study(L8, 1, (v) => 2 + v + 0.002 * v * v, 908, 0.3, 0.005);
add('no replicates: no repeatability and no lack of fit', { x: single.x, y: single.y }, { ...A });
const uneven = study(L8, 4, (v) => 0.5 + 0.98 * v, 909, 0.3, 0.02);
add('unequal replicates (missing measurements)', { x: uneven.x, y: uneven.y.map((v, i) => (i % 5 === 2 ? null : v)) }, { ...A });
add('missing assigned values are dropped', { x: lin.x.map((v, i) => (i % 9 === 4 ? null : v)), y: lin.y }, { ...A });
const wide = study([1, 2, 5, 10, 20, 50, 100, 200, 500, 1000], 3, (v) => 0.3 + 0.97 * v, 910, 0.05, 0.03);
add('wide range 1 to 1000 unweighted', { x: wide.x, y: wide.y }, { ...A });
add('wide range 1 to 1000 weighted by 1/x^2', { x: wide.x, y: wide.y }, { ...A, weighted: true });
const withZero = study([0, 25, 50, 75, 100, 125], 3, (v) => 1 + 0.99 * v, 911, 0.3, 0.01);
add('a zero level: recovery undefined there, percent deviation undefined where the line is 0', { x: withZero.x, y: withZero.y }, { ...A });
add('a zero level with weights becomes a message error', { x: withZero.x, y: withZero.y }, { ...A, weighted: true });
const negLv = study([-40, -20, 0, 20, 40, 60], 2, (v) => 2 + v, 912, 0.3, 0.0);
add('negative assigned values (recovery sign handled)', { x: negLv.x, y: negLv.y }, { ...A });
const noisy = study(L8, 3, (v) => 1 + v, 913, 6, 0.0);
add('very noisy data: nothing significant, line is best', { x: noisy.x, y: noisy.y }, { ...A, goal_cv: 1 });
const exact = { x: [1, 1, 2, 2, 3, 3, 4, 4, 5, 5], y: [2, 2, 4, 4, 6, 6, 8, 8, 10, 10] };
add('exact line with identical replicates (zero SD, no lack of fit F)', exact, { ...A });
const exactQ = { x: [1, 2, 3, 4, 5, 6], y: [1, 4, 9, 16, 25, 36] };
add('exact quadratic without replicates (zero residual for degree 2 and 3)', exactQ, { ...A });
const tied = { x: [10, 10, 10, 20, 20, 20, 30, 30, 30, 40, 40, 40, 50, 50, 50], y: [10.1, 9.9, 10, 20.2, 19.8, 20, 30.1, 29.9, 30.1, 41, 40.2, 40.4, 50.6, 50.1, 49.5] };
add('integer data with ties', tied, { ...A, allowable_pct: 2 });
const negCurve = study(L8, 3, (v) => v + 0.003 * (v - 80) ** 2, 914, 0.3, 0.01);
add('curve bends upward at both ends', { x: negCurve.x, y: negCurve.y }, { ...A, allowable_abs: 1 });
const big = study(Array.from({ length: 15 }, (_, i) => 10 + 10 * i), 5, (v) => 4 + 0.95 * v - 0.0006 * v * v, 915, 0.5, 0.012);
add('fifteen levels, five replicates', { x: big.x, y: big.y }, { ...A, goal_cv: 2.5 });
add('fifteen levels weighted', { x: big.x, y: big.y }, { ...A, weighted: true });
const s = rng(916); const junk = { x: Array.from({ length: 24 }, (_, i) => 10 * (1 + (i % 6))), y: Array.from({ length: 24 }, () => 50 + 5 * s()) };
add('measured values unrelated to the assigned levels', junk, { ...A });
add('a by level with too few levels becomes a message and the others stay', { x: [...lin.x, 1, 2], y: [...lin.y, 1, 2], g: [...lin.x.map(() => 'ok'), 'tiny', 'tiny'] }, { ...A, by: 'g' });
add('error: too few levels overall', { x: [1, 1, 2, 2], y: [1, 1.1, 2, 2.1] }, { ...A });
add('error: alpha out of range', { x: lin.x, y: lin.y }, { ...A, alpha: 2 });
add('error: allowable percent above 100', { x: lin.x, y: lin.y }, { ...A, allowable_pct: 120 });
add('error: max_degree 4', { x: lin.x, y: lin.y }, { ...A, max_degree: 4 });
add('error: goal CV not positive', { x: lin.x, y: lin.y }, { ...A, goal_cv: 0 });

// the hand-written least squares against lm(y ~ poly(x, d, raw = TRUE), weights = w)
const lm = (label, d, args) => add(`lm reference: ${label}`, d, { ...A, ...args }, 'linearity_lm_reference');
lm('linear data unweighted degrees 1 to 3', { x: lin.x, y: lin.y }, {});
lm('linear data weighted', { x: lin.x, y: lin.y }, { weighted: true });
lm('bend at the top unweighted', { x: bend.x, y: bend.y }, {});
lm('bend at the top weighted', { x: bend.x, y: bend.y }, { weighted: true });
lm('quadratic response four replicates', { x: quad.x, y: quad.y }, {});
lm('cubic response weighted', { x: cub.x, y: cub.y }, { weighted: true });
lm('wide range 1 to 1000 unweighted', { x: wide.x, y: wide.y }, {});
lm('wide range 1 to 1000 weighted (badly scaled columns)', { x: wide.x, y: wide.y }, { weighted: true });
lm('fifteen levels weighted', { x: big.x, y: big.y }, { weighted: true });
lm('five levels in duplicate', { x: five.x, y: five.y }, {});
lm('negative and zero assigned values unweighted', { x: negLv.x, y: negLv.y }, {});
lm('large offset assigned values 10000 to 10070, line only (higher degrees are collinear)', { x: [10000, 10010, 10020, 10030, 10040, 10050, 10060, 10070].flatMap((v) => [v, v]), y: [10000, 10010, 10020, 10030, 10040, 10050, 10060, 10070].flatMap((v, i) => [3 + v * 0.99 + 0.2 * Math.sin(i), 3 + v * 0.99 - 0.2 * Math.sin(i)]) }, { max_degree: 1 });
