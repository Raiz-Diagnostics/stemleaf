// Cases for op dose_response (the Fit Curve analysis) in ui/kit-r-dose_response.js against r/op_dose_response.R.
// Synthetic curves from a seeded generator, so a failure reproduces. Noiseless data are left out on purpose: the
// standard errors are rounding noise there and relative agreement means nothing.
import { normals, rng } from '../compare-lib.mjs';

export const cases = [];
const add = (label, columns, args) => cases.push({ label, op: 'dose_response', columns, args: { x: 'x', y: 'y', ...args } });

const SERIES = [0.01, 0.03, 0.1, 0.3, 1, 3, 10, 30, 100];
const reps = (xs, k) => xs.flatMap((v) => Array.from({ length: k }, () => v));
const lg = (p) => (u) => p[0] + (p[1] - p[0]) / (1 + Math.exp(-p[3] * (u - p[2])));
const curve = (xs, f, sd, seed, useLog = false) => { const e = normals(xs.length, seed, 0, sd); return xs.map((x, i) => f(useLog ? Math.log(x) / Math.LN10 : x) + e[i]); };
const round6 = (a) => a.map((v) => Math.round(v * 1e6) / 1e6);

const X1 = reps(SERIES, 3);
const EC = [10, 50, 90], INV = [0.5, 1, 1.5];

add('4PL on log x with EC values and inverse predictions', { x: X1, y: round6(curve(X1, lg([0.1, 2, 0.2, 1.8]), 0.04, 101, true)) }, { model: 'logistic4', log_x: true, ec: EC, inverse: INV });
add('4PL decreasing (inhibition) curve on log x', { x: X1, y: round6(curve(X1, lg([2, 0.1, 0.5, -1.4]), 0.05, 102, true)) }, { model: 'logistic4', log_x: true, ec: [20, 50, 80], inverse: [0.3, 1, 1.9] });
const lin = Array.from({ length: 24 }, (_, i) => 1 + i);
add('4PL on a linear x axis, band off', { x: lin, y: round6(curve(lin, lg([5, 95, 12, 0.5]), 2, 103)) }, { model: 'logistic4', log_x: false, ec: EC, ci_band: false, inverse: [20, 50, 80] });
const asym = (u) => 0.2 + 1.6 * Math.pow(1 / (1 + Math.exp(-2.2 * (u - 0.4))), 0.4);
add('5PL on asymmetric data with a model comparison', { x: X1, y: round6(curve(X1, asym, 0.025, 104, true)) }, { model: 'logistic5', models: ['logistic4', 'logistic3'], log_x: true, ec: EC, inverse: [0.5, 1.2] });
add('3PL (lower asymptote at zero)', { x: X1, y: round6(curve(X1, (u) => 1.9 / (1 + Math.exp(-1.3 * (u - 0.1))), 0.03, 105, true)) }, { model: 'logistic3', log_x: true, ec: EC, inverse: [0.4, 1.4] });
add('2PL (asymptotes 0 and 1)', { x: X1, y: round6(curve(X1, (u) => 1 / (1 + Math.exp(-1.6 * (u - 0.3))), 0.02, 106, true)) }, { model: 'logistic2', log_x: true, ec: EC, inverse: [0.25, 0.75] });
const ex = Array.from({ length: 20 }, (_, i) => i * 0.5);
add('exponential 2P growth', { x: ex, y: round6(curve(ex, (x) => 1.5 * Math.exp(0.4 * x), 0.3, 107).map((v) => Math.max(v, 0.05))) }, { model: 'exponential2', log_x: false, inverse: [5, 20] });
add('exponential 3P decay to a floor', { x: ex, y: round6(curve(ex, (x) => 2 + 8 * Math.exp(-0.7 * x), 0.08, 108)) }, { model: 'exponential3', log_x: false, inverse: [4, 6] });
const mmx = reps([0.5, 1, 2, 4, 8, 16, 32, 64], 3);
add('Michaelis Menten with EC values and inverse', { x: mmx, y: round6(curve(mmx, (x) => (120 * x) / (9 + x), 2, 109)) }, { model: 'michaelis_menten', log_x: false, ec: EC, inverse: [40, 80] });
const mlx = mmx.map((v) => v * 20);
add('Michaelis Menten on log x (location parameters on the log scale)', { x: mlx, y: round6(curve(mlx, (u) => (120 * u) / (1.5 + u), 2, 110, true)) }, { model: 'michaelis_menten', log_x: true, ec: [50], inverse: [60] });
const gx = Array.from({ length: 22 }, (_, i) => i);
add('Gompertz 3P', { x: gx, y: round6(curve(gx, (x) => 50 * Math.exp(-Math.exp(-0.35 * (x - 8))), 1.2, 111)) }, { model: 'gompertz3', log_x: false, ec: EC, inverse: [10, 30] });
const qx = reps([1e2, 1e3, 1e4, 1e5, 1e6, 1e7], 3);
add('qPCR standard curve (linear on log10 x) with efficiency', { x: qx, y: round6(curve(qx, (u) => 38.2 - 3.34 * u, 0.12, 112, true)) }, { model: 'linear_log', inverse: [25, 30, 33] });
const wts = X1.map((_, i) => 1 + (i % 3));
add('weights column', { x: X1, y: round6(curve(X1, lg([0.1, 2, 0.2, 1.8]), 0.04, 113, true)), w: wts }, { model: 'logistic4', log_x: true, weight: 'w', ec: [50], inverse: [1] });

// grouped curves: three compounds, same shape with different potency (parallel) and one with a different slope
const Xg = [], Yg = [], Gg = [];
[['A', 0.0, 1.8], ['B', 0.5, 1.8], ['C', 1.0, 1.8]].forEach(([nm, c, s], k) => { const yy = curve(X1, lg([0.1, 2, c, s]), 0.04, 120 + k, true); X1.forEach((x, i) => { Xg.push(x); Yg.push(Math.round(yy[i] * 1e6) / 1e6); Gg.push(nm); }); });
add('grouped 4PL, three curves, comparisons, EC and inverse', { x: Xg, y: Yg, g: Gg }, { model: 'logistic4', group: 'g', log_x: true, ec: EC, inverse: [1], compare: true });
const Xh = [], Yh = [], Gh = [];
[['ctrl', 0.2, 1.4], ['drug', 0.9, 0.7]].forEach(([nm, c, s], k) => { const yy = curve(X1, lg([0.1, 2, c, s]), 0.04, 130 + k, true); X1.forEach((x, i) => { if (!(nm === 'drug' && i % 5 === 0)) { Xh.push(x); Yh.push(Math.round(yy[i] * 1e6) / 1e6); Gh.push(nm); } }); });
add('grouped 4PL, two curves with different slopes (unequal n)', { x: Xh, y: Yh, g: Gh }, { model: 'logistic4', group: 'g', log_x: true, ec: [50], inverse: [1], compare: true });
add('grouped 3PL, comparisons off', { x: Xg, y: Yg.map((v) => v - 0.1), g: Gg }, { model: 'logistic3', group: 'g', log_x: true, ec: [50], compare: false });
add('grouped linear_log (equal slopes test through the parameter table)', { x: qx.concat(qx), y: round6(curve(qx, (u) => 38.2 - 3.34 * u, 0.12, 140, true).concat(curve(qx, (u) => 36.9 - 3.4 * u, 0.12, 141, true))), g: qx.map(() => 'lab1').concat(qx.map(() => 'lab2')) }, { model: 'linear_log', group: 'g', inverse: [30] });

// harder situations
const lowx = reps([0.01, 0.03, 0.1, 0.3, 1, 3], 3);
add('near-singular 4PL: only the lower half of the curve is observed', { x: lowx, y: round6(curve(lowx, lg([0.1, 3, 1.5, 1.1]), 0.03, 150, true)) }, { model: 'logistic4', log_x: true, ec: [50], inverse: [0.5] });
const noiseX = reps(SERIES, 2);
add('pure noise does not converge cleanly (warning, not an error)', { x: noiseX, y: round6(normals(noiseX.length, 151, 5, 1)) }, { model: 'logistic4', log_x: true, ec: [50] });
const miss = X1.map((v, i) => (i % 7 === 3 ? null : v));
const missY = round6(curve(X1, lg([0.1, 2, 0.2, 1.8]), 0.04, 152, true)).map((v, i) => (i % 11 === 5 ? null : v));
add('missing values in x and y are dropped', { x: miss, y: missY }, { model: 'logistic4', log_x: true, ec: [50], inverse: [1] });
add('responses outside the asymptotes have no inverse', { x: X1, y: round6(curve(X1, lg([0.1, 2, 0.2, 1.8]), 0.04, 153, true)) }, { model: 'logistic4', log_x: true, inverse: [-1, 5, 1] });

// errors
add('error: fewer rows than parameters', { x: [1, 2, 3], y: [1, 2, 3.5] }, { model: 'logistic4', log_x: true });
add('error: negative x with log_x', { x: [-1, 0.5, 1, 2, 3, 4, 5, 6], y: [1, 2, 3, 4, 5, 6, 7, 8.5] }, { model: 'logistic4', log_x: true });
add('error: no variation in the response', { x: [1, 2, 3, 4, 5, 6], y: [2, 2, 2, 2, 2, 2] }, { model: 'logistic4', log_x: false });
add('error: unknown model', { x: X1, y: round6(curve(X1, lg([0.1, 2, 0.2, 1.8]), 0.04, 154, true)) }, { model: 'weibull' });
add('error: negative weights', { x: X1, y: round6(curve(X1, lg([0.1, 2, 0.2, 1.8]), 0.04, 155, true)), w: X1.map((_, i) => (i === 4 ? -1 : 1)) }, { model: 'logistic4', log_x: true, weight: 'w' });
// rows tied at two x values cannot identify a five-parameter curve; both layers stop with the same plain error instead of different degenerate fits.
const tiedX = '111122222112222121122112'.split('').map(Number), tiedY = '222121222222122112212112'.split('').map(Number);
add('edge five-parameter on rows tied at two x values (error on both sides)', { x: tiedX, y: tiedY }, { x: 'x', y: 'y', model: 'logistic5', log_x: true });
add('edge five-parameter per group where one group has two x values', { x: tiedX, y: tiedY, f: tiedX.map((_, i) => 'ABC'[i % 3]) }, { x: 'x', y: 'y', group: 'f', model: 'logistic5', models: ['logistic4', 'exponential2'], log_x: true });
add('edge response with no variation (error on both sides)', { x: [1, 2, 3, 4, 5, 6, 7, 8], y: [3, 3, 3, 3, 3, 3, 3, 3] }, { x: 'x', y: 'y', model: 'logistic5' });
