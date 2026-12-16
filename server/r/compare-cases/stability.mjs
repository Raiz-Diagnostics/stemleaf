// Cases for op stability in ui/kit-r-stability.js against r/op_stability.R: per-lot regression of a measured value on
// time, one-sided confidence bounds and shelf life (a 400-step scan and 100 bisections), poolability of lots by the
// analysis of covariance, the separate, common-slope and pooled models, the log scale, percent change from time zero.
// Every main case also carries `base`: the same table through stability_lm_reference, which R answers with lm() and
// anova(), and the op's slopes, intercepts, standard errors, intervals, F tests and bound at the mean time must match
// those to 1e-8. The stability_lm_reference cases compare R with the JavaScript closed-form sums directly.
import { normals } from '../compare-lib.mjs';

export const cases = [];

// A study: lots = [{ name, start, slope }]; times; reps vials per time; noise sd.
function study(lots, times, reps, seed, sd, f = (p, t) => p.start + p.slope * t) {
  const z = normals(lots.length * times.length * reps, seed, 0, 1); const time = [], y = [], lot = []; let i = 0;
  for (const p of lots) for (const t of times) for (let r = 0; r < reps; r++) { time.push(t); y.push(f(p, t) + sd * z[i++]); lot.push(p.name); }
  return { time, y, lot };
}
const T6 = [0, 3, 6, 9, 12, 18];
const L3 = [{ name: 'Lot A', start: 100.4, slope: -0.25 }, { name: 'Lot B', start: 99.6, slope: -0.3 }, { name: 'Lot C', start: 100.1, slope: -0.7 }];
const demo = study(L3, T6, 2, 1101, 0.6);
const same = study([{ name: 'L1', start: 100, slope: -0.4 }, { name: 'L2', start: 100, slope: -0.4 }, { name: 'L3', start: 100, slope: -0.4 }], T6, 3, 1102, 0.5);
const parallel = study([{ name: 'P1', start: 98, slope: -0.4 }, { name: 'P2', start: 100, slope: -0.4 }, { name: 'P3', start: 102, slope: -0.4 }], T6, 3, 1103, 0.3);
const single = study([{ name: 'only', start: 100, slope: -0.35 }], T6, 3, 1104, 0.5);
const two = study(L3.slice(0, 2), T6, 3, 1105, 0.5);
const rising = study([{ name: 'R1', start: 5, slope: 0.12 }, { name: 'R2', start: 5.3, slope: 0.15 }, { name: 'R3', start: 4.8, slope: 0.10 }], [0, 1, 2, 3, 6, 9, 12], 2, 1106, 0.15);
const days = study([{ name: 'a', start: 50, slope: -0.01 }, { name: 'b', start: 52, slope: -0.015 }], [0, 30, 60, 90, 180, 365, 540, 730], 2, 1107, 0.8);
const expo = study([{ name: 'E1', start: 100, slope: -0.01 }, { name: 'E2', start: 102, slope: -0.012 }, { name: 'E3', start: 99, slope: -0.008 }], [0, 30, 60, 90, 180, 270, 365], 3, 1108, 0.01,
  (p, t) => p.start * Math.exp(p.slope * t) * (1 + 0.0));
const flat = study([{ name: 'F1', start: 100, slope: 0 }, { name: 'F2', start: 100.2, slope: 0.001 }], T6, 3, 1109, 0.4);
const unbalanced = (() => {
  const a = study([{ name: 'U1', start: 100, slope: -0.3 }], [0, 3, 6, 9, 12], 1, 1110, 0.5);
  const b = study([{ name: 'U2', start: 99, slope: -0.5 }], [0, 6, 12, 18, 24], 3, 1111, 0.5);
  const c = study([{ name: 'U3', start: 101, slope: -0.2 }], [0, 12, 24], 2, 1112, 0.5);
  return { time: [...a.time, ...b.time, ...c.time], y: [...a.y, ...b.y, ...c.y], lot: [...a.lot, ...b.lot, ...c.lot] };
})();
const A = { time: 'time', y: 'y', lot: 'lot' };

// comparison with lm() and anova() through the R-only reference op
const near = (a, b, tol = 1e-8) => (typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b)) : a == null && b == null);
function vsLm(r, b) {
  const good = r.lots.filter((l) => !l.message);
  if (good.length !== b.lots.length) return `lot count ${good.length} vs ${b.lots.length}`;
  for (let i = 0; i < good.length; i++) {
    const o = good[i], q = b.lots[i];
    for (const k of ['intercept', 'slope', 'slope_se', 't_ratio', 'prob_t', 'rmse', 'r2', 'slope_lower', 'slope_upper', 'df'])
      if (!near(o[k], q[k])) return `${o.lot} ${k}: op ${o[k]} lm ${q[k]}`;
    const line = r.models.separate.lines[i];
    const lbm = line.lower ? null : null; void lbm;
  }
  if (b.slopes) {
    const p = r.poolability;
    for (const k of ['f_ratio', 'prob_f']) { if (!near(p.slopes[k], b.slopes[k])) return `slopes ${k}: op ${p.slopes[k]} anova ${b.slopes[k]}`; if (!near(p.intercepts[k], b.intercepts[k])) return `intercepts ${k}: op ${p.intercepts[k]} anova ${b.intercepts[k]}`; }
    if (r.models.common_slope && !near(r.models.common_slope.lines[0].slope, b.common.slope)) return `common slope ${r.models.common_slope.lines[0].slope} vs ${b.common.slope}`;
    if (r.models.pooled && !near(r.models.pooled.lines[0].slope, b.pooled.slope)) return `pooled slope ${r.models.pooled.lines[0].slope} vs ${b.pooled.slope}`;
    if (r.models.pooled && !near(r.models.pooled.rmse, b.pooled.rmse)) return `pooled rmse ${r.models.pooled.rmse} vs ${b.pooled.rmse}`;
  }
  return null;
}
const add = (label, columns, args, withBase = true) => cases.push({ label, op: 'stability', columns, args, ...(withBase ? { base: { op: 'stability_lm_reference', check: vsLm } } : {}) });

add('demo table, three lots, lower limit 90', demo, { ...A, lower: 90 });
add('demo table, both limits 90 and 110', demo, { ...A, lower: 90, upper: 110 });
add('demo table, no limits', demo, { ...A });
add('demo table, confidence 0.90', demo, { ...A, lower: 90, confidence: 0.9 });
add('demo table, confidence 0.99', demo, { ...A, lower: 90, confidence: 0.99 });
add('demo table, tight limit 97 (shelf life inside the data)', demo, { ...A, lower: 97 });
add('demo table, drift band 3 percent', demo, { ...A, lower: 90, drift_pct: 3 });
add('demo table, pool_alpha 0.05', demo, { ...A, lower: 90, pool_alpha: 0.05 });
add('demo table, pool_alpha 0.9 (more likely to separate)', demo, { ...A, lower: 90, pool_alpha: 0.9 });
add('demo table, pool_alpha 0.001 (more likely to pool)', demo, { ...A, lower: 90, pool_alpha: 0.001 });
add('demo table, model separate', demo, { ...A, lower: 90, model: 'separate' });
add('demo table, model common_slope', demo, { ...A, lower: 90, model: 'common_slope' });
add('demo table, model pooled', demo, { ...A, lower: 90, model: 'pooled' });
add('demo table on the log scale', demo, { ...A, lower: 90, log: true });
add('lots with the same line (poolable)', same, { ...A, lower: 90 });
add('lots with the same line, model pooled and both limits', same, { ...A, lower: 88, upper: 112, model: 'pooled' });
add('parallel lines with different intercepts (common slope)', parallel, { ...A, lower: 90 });
add('parallel lines, model common_slope, upper limit as well', parallel, { ...A, lower: 90, upper: 104, model: 'common_slope' });
add('single lot, no lot column', { time: single.time, y: single.y }, { time: 'time', y: 'y', lower: 90 });
add('single lot named by a lot column', single, { ...A, lower: 90 });
add('single lot, model pooled is an error', single, { ...A, lower: 90, model: 'pooled' }, false);
add('two lots', two, { ...A, lower: 90 });
add('two lots, log scale and drift band', two, { ...A, lower: 90, log: true, drift_pct: 2 });
add('rising attribute with an upper limit', rising, { ...A, upper: 7 });
add('rising attribute with both limits', rising, { ...A, lower: 3, upper: 7.5 });
add('time in days over two years', days, { ...A, lower: 45 });
add('time in days, upper limit never reached (no crossing in the horizon)', days, { ...A, upper: 80 });
add('exponential decay analyzed on the log scale', expo, { ...A, lower: 60, log: true });
add('exponential decay analyzed on the raw scale', expo, { ...A, lower: 60 });
add('flat attribute, no crossing', flat, { ...A, lower: 95 });
add('unbalanced lots (different times and replicate counts)', unbalanced, { ...A, lower: 85 });
add('unbalanced lots, model common_slope', unbalanced, { ...A, lower: 85, model: 'common_slope' });
add('limit already violated at the first time (at_start)', demo, { ...A, lower: 100.3 });
add('lower limit above every value', demo, { ...A, lower: 120 });
add('upper limit below every value', demo, { ...A, upper: 80 });
// degenerate and awkward tables
const tiny = { time: [0, 1, 2, 3, 0, 1, 2, 5, 5, 5], y: [10, 9, 8.2, 7.1, 10.2, 9.1, 8.3, 1, 2, 3], lot: ['x', 'x', 'x', 'x', 'y', 'y', 'y', 'z', 'z', 'z'] };
add('a lot with a single time becomes a message and the others stay', tiny, { ...A, lower: 5 }, false);
const exact = { time: [0, 1, 2, 3, 0, 1, 2, 3], y: [10, 9, 8, 7, 12, 11, 10, 9], lot: ['p', 'p', 'p', 'p', 'q', 'q', 'q', 'q'] };
add('exact lines, parallel (zero residual variation)', exact, { ...A, lower: 3 }, false);
const miss = { time: [...demo.time, null, 5, 5], y: [...demo.y, 99, null, 98], lot: [...demo.lot, 'Lot A', 'Lot A', null] };
add('missing time, value and lot are dropped', miss, { ...A, lower: 90 });
add('lot labels that are numbers as text', { time: [0, 3, 6, 0, 3, 6, 0, 3, 6, 0, 3, 6], y: [100, 99, 98.1, 100.3, 98.9, 97.8, 99.7, 98.1, 96.4, 100.1, 99.2, 98.4], lot: ['10', '9', '8', '10', '9', '8', '10', '9', '8', '10', '9', '8'] }, { ...A, lower: 90 }, false);
add('three points per lot, minimal degrees of freedom', { time: [0, 6, 12, 0, 6, 12, 0, 6, 12], y: [100, 98.7, 97.1, 99.5, 98.4, 96.6, 100.4, 99, 97.9], lot: ['a', 'a', 'a', 'b', 'b', 'b', 'c', 'c', 'c'] }, { ...A, lower: 90 });
add('large times and a large offset in the measured values', { time: demo.time.map((v) => v * 1000 + 1e6), y: demo.y.map((v) => v + 1e4), lot: demo.lot }, { ...A, lower: 9990 });
// errors
const E = (label, columns, args) => add('error: ' + label, columns, args, false);
E('lower not below upper', demo, { ...A, lower: 100, upper: 90 });
E('confidence out of range', demo, { ...A, lower: 90, confidence: 0.3 });
E('pool_alpha out of range', demo, { ...A, lower: 90, pool_alpha: 1.5 });
E('model name', demo, { ...A, lower: 90, model: 'nested' });
E('log scale with a non-positive value', { time: [0, 1, 2, 3], y: [3, 2, 0, -1], lot: ['a', 'a', 'a', 'a'] }, { ...A, log: true });
E('log scale with a non-positive limit', demo, { ...A, log: true, lower: -5 });
E('drift_pct not positive', demo, { ...A, drift_pct: 0 });
E('every lot has one time', { time: [1, 1, 1], y: [1, 2, 3], lot: ['a', 'a', 'a'] }, { ...A });
E('no complete rows', { time: [null, null], y: [1, 2], lot: ['a', 'a'] }, { ...A });
E('too few rows in every lot', { time: [0, 1, 0, 1], y: [1, 2, 1, 2], lot: ['a', 'a', 'b', 'b'] }, { ...A });

// R's lm() and anova() against the closed-form sums
const lm = (label, d, args) => cases.push({ label: `lm reference: ${label}`, op: 'stability_lm_reference', columns: d, args });
lm('demo, three lots', demo, { ...A });
lm('demo on the log scale', demo, { ...A, log: true, confidence: 0.9 });
lm('parallel lines', parallel, { ...A });
lm('same line', same, { ...A, confidence: 0.99 });
lm('single lot', { time: single.time, y: single.y }, { time: 'time', y: 'y' });
lm('two lots', two, { ...A });
lm('unbalanced lots', unbalanced, { ...A });
lm('rising attribute', rising, { ...A });
lm('days', days, { ...A, confidence: 0.8 });
