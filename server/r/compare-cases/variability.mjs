// Cases for op variability (the Variability / Attribute Gauge Chart) in ui/kit-r-variability.js against r/op_variability.R:
// cell statistics, the nested, crossed and mixed variance components by EMS, Gauge R&R, heterogeneity tests, the bias table
// against a standard and the error paths.
import { measures, col, normals } from '../compare-lib.mjs';

export const cases = [];
const add = (label, columns, args) => cases.push({ label, op: 'variability', columns, args });
const M = col(measures, 'group', 'qc', 'gene_a', 'gene_b', 'score');
const batch = measures.columns.group.map((_, i) => `b${i % 5}`);
const M3 = { ...M, batch };
const ALL = { variance_components: true, heterogeneity_of_variance: true, box_plots: true };

/** Balanced operator x day x replicate design with known components (sd 2, 1, 0.5 around 10). */
function nested(nOp, nDay, nRep, seed, sdOp = 2, sdDay = 1, sdE = 0.5) {
  const a = normals(nOp, seed, 0, sdOp), d = normals(nOp * nDay, seed + 1, 0, sdDay), e = normals(nOp * nDay * nRep, seed + 2, 0, sdE);
  const op = [], day = [], rep = [], y = [];
  for (let i = 0; i < nOp; i++) for (let j = 0; j < nDay; j++) for (let r = 0; r < nRep; r++) { op.push(`op${i + 1}`); day.push(`d${j + 1}`); rep.push(`r${r + 1}`); y.push(10 + a[i] + d[i * nDay + j] + e[(i * nDay + j) * nRep + r]); }
  return { y, op, day, rep };
}
const S = nested(3, 4, 6, 100);
const SC = { y: S.y, op: S.op, day: S.day, rep: S.rep };

// 1 to 3 factors on measures.csv
add('variability measures one factor all options', M, { y: 'gene_a', x: ['group'], ...ALL });
add('variability measures two factors nested (unbalanced cells) all options', M, { y: 'gene_a', x: ['group', 'qc'], ...ALL });
add('variability measures three factors nested', M3, { y: 'score', x: ['group', 'qc', 'batch'], ...ALL });
add('variability measures two factors reversed order', M, { y: 'gene_b', x: ['qc', 'group'], variance_components: true, heterogeneity_of_variance: true });

// synthetic nested design with known components
add('variability synthetic nested operator day replicate (replicate is the residual) nested model', SC, { y: 'y', x: ['op', 'day'], ...ALL });
add('variability synthetic nested three factors (replicate as a factor, one observation per cell)', SC, { y: 'y', x: ['op', 'day', 'rep'], variance_components: true });
add('variability synthetic nested model with a part role', SC, { y: 'y', x: ['op'], part: 'day', variance_components: true, heterogeneity_of_variance: true });
add('variability synthetic crossed model', SC, { y: 'y', x: ['op', 'day'], variance_components: true, model: 'crossed' });
add('variability synthetic crossed three factors with replicates', { y: S.y, a: S.op, b: S.day, c: S.rep.map((r, i) => (i % 2 ? 'x' : 'y')) }, { y: 'y', x: ['a', 'b', 'c'], variance_components: true, model: 'crossed' });
add('variability synthetic crossed_then_nested three factors', SC, { y: 'y', x: ['op', 'day', 'rep'], variance_components: true, model: 'crossed_then_nested' });
add('variability synthetic nested_then_crossed three factors', SC, { y: 'y', x: ['op', 'day', 'rep'], variance_components: true, model: 'nested_then_crossed' });
/** Balanced 2 x 3 x 2 x 2 factorial with 2 replicates (a, b, c, d crossed). */
const F4 = { y: [], a: [], b: [], c: [], d: [] };
{ const e = normals(48, 140, 0, 0.5); let q = 0; for (let a = 0; a < 2; a++) for (let b = 0; b < 3; b++) for (let c = 0; c < 2; c++) for (let d = 0; d < 2; d++) for (let r = 0; r < 2; r++) { F4.a.push(`a${a}`); F4.b.push(`b${b}`); F4.c.push(`c${c}`); F4.d.push(`d${d}`); F4.y.push(20 + 2 * a + b + 0.5 * c * d + e[q++]); } }
add('variability four factors crossed_then_nested', F4, { y: 'y', x: ['a', 'b', 'c', 'd'], variance_components: true, model: 'crossed_then_nested' });
add('variability four factors nested_then_crossed', F4, { y: 'y', x: ['a', 'b', 'c', 'd'], variance_components: true, model: 'nested_then_crossed' });
add('variability two factors crossed_then_nested falls back to crossed', SC, { y: 'y', x: ['op', 'day'], variance_components: true, model: 'crossed_then_nested' });
add('variability two factors nested_then_crossed falls back to nested', SC, { y: 'y', x: ['op', 'day'], variance_components: true, model: 'nested_then_crossed' });

// unbalanced, singletons, missing
const keep = SC.y.map((_, i) => i % 7 !== 3 && !(i > 20 && i < 30));
const pick = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v.filter((_, i) => keep[i])]));
add('variability unbalanced nested cells', pick(SC), { y: 'y', x: ['op', 'day'], ...ALL });
add('variability unbalanced three factors nested', pick(SC), { y: 'y', x: ['op', 'day', 'rep'], ...ALL });
const sOne = pick(SC); sOne.day = sOne.day.map((d, i) => (i === 0 ? 'only' : d));
add('variability a cell with one observation', sOne, { y: 'y', x: ['op', 'day'], ...ALL });
{ const r1 = SC.rep.map((r) => r === 'r1'); const sub = (v) => v.filter((_, i) => r1[i]); add('variability one observation per cell: the innermost factor is the residual', { y: sub(SC.y), op: sub(SC.op), day: sub(SC.day) }, { y: 'y', x: ['op', 'day'], variance_components: true, heterogeneity_of_variance: true }); }
const withNA = { y: SC.y.map((v, i) => (i % 11 === 5 ? null : v)), op: SC.op.map((v, i) => (i % 13 === 4 ? null : v)), day: SC.day, rep: SC.rep };
add('variability missing values in Y and a factor', withNA, { y: 'y', x: ['op', 'day'], ...ALL });
add('variability negative component bounded at zero', { y: normals(48, 5, 0, 1), g: Array.from({ length: 48 }, (_, i) => `g${i % 4}`), h: Array.from({ length: 48 }, (_, i) => `h${Math.floor(i / 4) % 2}`) }, { y: 'y', x: ['g', 'h'], variance_components: true, model: 'crossed' });
add('variability numeric-looking factor levels sort numerically', { y: normals(40, 6, 5, 1), day: Array.from({ length: 40 }, (_, i) => Math.floor(i / 4) + 1) }, { y: 'y', x: ['day'], variance_components: true, heterogeneity_of_variance: true });

// Gauge R&R: 5 parts x 3 operators x 3 replicates
function gauge(seed, partSd, opSd, interSd, eSd) {
  const parts = 5, ops = 3, reps = 3; const pv = normals(parts, seed, 0, partSd), ov = normals(ops, seed + 1, 0, opSd), iv = normals(parts * ops, seed + 2, 0, interSd), e = normals(parts * ops * reps, seed + 3, 0, eSd);
  const part = [], oper = [], y = [], std = [];
  for (let p = 0; p < parts; p++) for (let o = 0; o < ops; o++) for (let r = 0; r < reps; r++) { part.push(`P${p + 1}`); oper.push(`O${o + 1}`); std.push(50 + 5 * p); y.push(50 + 5 * p + 0.3 + pv[p] + ov[o] + iv[p * ops + o] + e[(p * ops + o) * reps + r]); }
  return { y, part, operator: oper, ref: std };
}
const G = gauge(200, 3, 0.8, 0.5, 0.6);
add('variability gauge R&R with tolerance', G, { y: 'y', x: ['operator'], part: 'part', gauge_rr: true, tolerance: 30 });
add('variability gauge R&R with specification limits and K = 5.15', G, { y: 'y', x: ['operator', 'part'], gauge_rr: true, lsl: 40, usl: 80, k_sigma: 5.15, variance_components: true, model: 'crossed' });
add('variability gauge R&R without a tolerance', G, { y: 'y', x: ['part', 'operator'], part: 'part', operator: 'operator', gauge_rr: true });
add('variability gauge R&R pooling a non-significant interaction', gauge(210, 3, 0.8, 0.01, 0.9), { y: 'y', x: ['operator'], part: 'part', gauge_rr: true, interaction_alpha: 0.25, tolerance: 20 });
add('variability gauge R&R with negative operator estimate bounded at zero', gauge(220, 3, 0, 0, 1.2), { y: 'y', x: ['operator'], part: 'part', gauge_rr: true });
add('variability standard column (bias per reference value)', G, { y: 'y', x: ['operator'], part: 'part', standard: 'ref', gauge_rr: true });
add('variability gauge R&R extra factor pooled into the replicates', { ...G, shift: G.y.map((_, i) => `s${i % 3}`) }, { y: 'y', x: ['operator', 'shift'], part: 'part', operator: 'operator', gauge_rr: true });

// heterogeneity of variance
const het = { g: Array.from({ length: 40 }, (_, i) => ['a', 'b', 'c', 'd'][i % 4]), y: normals(40, 300, 0, 1).map((v, i) => v * (1 + (i % 4))) };
add('variability heterogeneity four groups unequal spread', het, { y: 'y', x: ['g'], heterogeneity_of_variance: true });
add('variability heterogeneity with a constant group (Bartlett skipped)', { g: ['a', 'a', 'a', 'b', 'b', 'b', 'c', 'c', 'c'], y: [2, 2, 2, 1, 3, 2, 5, 4, 6] }, { y: 'y', x: ['g'], heterogeneity_of_variance: true });
add('variability heterogeneity with a singleton group', { g: ['a', 'b', 'b', 'b', 'c', 'c', 'c', 'c'], y: [1, 2, 3, 2.5, 7, 8, 7.5, 9] }, { y: 'y', x: ['g'], heterogeneity_of_variance: true });
add('variability heterogeneity needs replicates (every cell has one observation)', { g: ['a', 'b', 'c', 'd'], y: [1, 2, 3, 4] }, { y: 'y', x: ['g'], heterogeneity_of_variance: true });

// errors
add('variability error crossed model on unbalanced data', pick(SC), { y: 'y', x: ['op', 'day'], variance_components: true, model: 'crossed' });
add('variability error unknown model', SC, { y: 'y', x: ['op'], variance_components: true, model: 'diagonal' });
add('variability error five factors', { y: SC.y, a: SC.op, b: SC.day, c: SC.rep, d: SC.op, e: SC.day }, { y: 'y', x: ['a', 'b', 'c', 'd', 'e'] });
add('variability error non-numeric Y', M, { y: 'group', x: ['qc'] });
add('variability error no X column', M, { y: 'gene_a', x: [] });
add('variability error Gauge R&R needs balanced cells', pick(G), { y: 'y', x: ['operator'], part: 'part', gauge_rr: true });
add('variability error Gauge R&R needs a second factor', G, { y: 'y', x: ['part'], gauge_rr: true });
add('variability error no replication at all (nested)', { g: ['a', 'b', 'c', 'd'], y: [1, 2, 3, 4] }, { y: 'y', x: ['g'], variance_components: true });
add('variability error fewer than two complete rows', { g: ['a', 'b'], y: [1, null] }, { y: 'y', x: ['g'] });

// A factor with a single level in the rows analyzed (a Data Filter that keeps one site): it is left out of the variance components
// with a note, and the chart, cells and heterogeneity tests are still returned.
{ const SITE = { ...SC, site: SC.y.map(() => 'S1') };
  add('variability single-level first factor is left out of the components (site > op > day)', SITE, { y: 'y', x: ['site', 'op', 'day'], ...ALL });
  add('variability single-level middle factor, crossed model', SITE, { y: 'y', x: ['op', 'site', 'day'], ...ALL, model: 'crossed' });
  add('variability every factor single-level: a note, no components', SITE, { y: 'y', x: ['site'], ...ALL }); }
