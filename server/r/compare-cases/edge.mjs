// Degenerate and hostile data: one case per defect fixed in the ops or the JavaScript port, so R and the
// JavaScript layer stay identical on the inputs that exposed it. Tool-level guards (plain messages before R is called) are
// covered by check-edge.mjs. Labels start with "edge" so `node r/compare.mjs edge` runs them alone.
import { rng, normals } from '../compare-lib.mjs';

export const cases = [];
const add = (label, op, columns, args) => cases.push({ label: `edge ${label}`, op, columns, args });
const x = Array.from({ length: 24 }, (_, i) => i + 1);
const y = x.map((v, i) => Math.round((Math.sin(i) * 3 + v * 0.2) * 1e4) / 1e4);
const f = x.map((_, i) => 'ABC'[i % 3]);

// A column that is a linear function of an earlier one is dropped while later columns are kept: the estimability test
// used a coefficient vector shorter than the inverse (R failed with non-conformable arguments, JavaScript read NaN).
add('fit_model aliased continuous column before a nominal factor, with LS means', 'fit_model',
  { x, xc: x.map((v) => 2 * v + 3), f, y },
  { ys: ['y'], personality: 'ls', terms: [['x'], ['xc'], ['f']], types: { y: 'continuous', x: 'continuous', xc: 'continuous', f: 'nominal' }, confidence: 0.95, center: true, details: true, leverage: true, vif: true });
add('fit_model aliased column after the factor', 'fit_model',
  { f, x, xc: x.map((v) => 2 * v + 3), y },
  { ys: ['y'], personality: 'ls', terms: [['f'], ['x'], ['xc']], types: { y: 'continuous', x: 'continuous', xc: 'continuous', f: 'nominal' }, confidence: 0.95, center: true, details: true, leverage: true, vif: true });

// Level order is by code point on both sides (R used the operating system's collation: a before A).
const mixedCase = x.map((_, i) => ['A', 'a', 'B', 'b'][i % 4]);
add('fit_oneway levels A, a, B, b sort by code point', 'fit_oneway', { g: mixedCase, y }, { x: 'g', y: 'y', log_y: false, options: [] });
add('fit_contingency levels sort by code point', 'fit_contingency', { g: mixedCase, h: x.map((_, i) => (i % 3 === 0 ? 'z' : 'Z')) }, { x: 'g', y: 'h', options: [] });

// A one-way fit with one observation per level has no error degrees of freedom: F and its p-value are missing, not 0 and 1.
add('fit_oneway saturated (one observation per level)', 'fit_oneway', { g: x.map((v) => 'L' + v), y }, { x: 'g', y: 'y', log_y: false, options: [] });
add('fit_oneway constant response', 'fit_oneway', { g: f, y: x.map(() => 5) }, { x: 'g', y: 'y', log_y: false, options: [] });

// Zero residual: F, RMSE and the standard errors are rounding noise (1e31 in one layer, 1e32 in the other), so both layers report them missing.
add("fit_oneway groups constant but different (zero residual)", "fit_oneway", { g: f, y: x.map((_, i) => [1, 2, 3][i % 3]) }, { x: "g", y: "y", log_y: false, options: [] });
add("fit_bivariate exact line (zero residual)", "fit_bivariate", { x, y: x.map((v) => 2 * v + 1) }, { x: "x", y: "y", log_x: false, log_y: false, degree: 1, options: [], fits: ["fit_line"], lambda: 1, ellipses: [], nonpar: false });
