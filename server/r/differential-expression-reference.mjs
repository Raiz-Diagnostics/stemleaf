// Holds the moderated statistics of op differential_expression against two references on the same design:
//   limma (lmFit, contrasts.fit, eBayes(trend = ...)), when requireNamespace("limma") succeeds in R, and
//   op differential_expression_base: the same published formulas written independently with lm.fit, digamma, trigamma, uniroot and splines::ns.
// Compared: the estimates, the moderated t and its p, the ordinary t, the omnibus F and its p, the posterior variance, the prior degrees of freedom.
// With missing values the features have unequal residual df; limma 3.5x and later then fit the prior by a likelihood (fitFDistUnequalDF1), which
// the op does not: that case is compared with eBayes(legacy = TRUE), which uses the formulas the op uses, and the default limma result is printed too.
//   node r/differential-expression-reference.mjs
import { runR } from '../lib/r.mjs';
import { loadEngine, normals, rng } from './compare-lib.mjs';
import { readFileSync } from 'node:fs';
import { parseTable } from '../lib/datasets.mjs';

const JS = loadEngine();
const rel = (a, b) => Math.abs(a - b) / Math.max(1e-12, Math.abs(a), Math.abs(b));
const arr = (v) => [].concat(v);
let MASK = null;
const worst = (xs, ys) => { let w = 0; arr(xs).forEach((x, i) => { const y = arr(ys)[i]; if ((!MASK || MASK[i]) && x != null && y != null) w = Math.max(w, Math.abs(x - y) <= 1e-12 ? 0 : rel(x, y)); }); return w; };
const pair = (a, b) => ({ name: `${b} - ${a}`, weights: { [b]: 1, [a]: -1 } });
const make = (cls, G, seed, extra = {}) => { const cols = { cls, ...extra }; for (let j = 0; j < G; j++) cols[`g${j}`] = normals(cls.length, seed * 1000 + j, 4 + (j % 9), 0.3 + 0.1 * (j % 8)).map((v, i) => v + (j < G / 10 && cls[i] === 'B' ? 1 : 0)); return cols; };
const lab = (sizes) => sizes.flatMap(([l, c]) => Array(c).fill(l));
const sc = [];
const c1 = make(lab([['A', 6], ['B', 10], ['C', 14]]), 800, 1); sc.push(['3 classes 6/10/14, 800 genes', c1, { contrasts: [pair('A', 'B'), pair('A', 'C'), pair('B', 'C')] }]);
const age = normals(36, 5, 50, 9), batch = Array.from({ length: 36 }, (_, i) => `b${i % 3}`);
const c2 = make(lab([['A', 12], ['B', 12], ['C', 12]]), 600, 2, { age, batch }); sc.push(['covariate + batch, 600 genes', c2, { covariates: ['age'], blocks: ['batch'], contrasts: [pair('A', 'B'), pair('A', 'C')] }]);
const ids = Array.from({ length: 12 }, (_, i) => `s${i}`); const c3 = make([...Array(12).fill('pre'), ...Array(12).fill('post')], 500, 3, { subject: [...ids, ...ids] }); sc.push(['paired (subject factor), 500 genes', c3, { subject: 'subject', contrasts: [pair('pre', 'post')] }]);
const demo = parseTable(readFileSync(new URL('../testdata/de_demo.csv', import.meta.url), 'utf8')); const dcols = Object.fromEntries(demo.names.map((n) => [n, demo.columns[n]]));
sc.push(['demo table 90 x 300, age + batch', dcols, { covariates: ['age'], blocks: ['batch'], class: 'class', contrasts: [pair('class_A', 'class_B'), pair('class_A', 'class_C')], featurePattern: /^gene_/, missing: true }]);
const rm = rng(9); const c4 = make(lab([['A', 8], ['B', 8], ['C', 8]]), 500, 4); for (const g of Object.keys(c4).filter((k) => /^g\d/.test(k))) c4[g] = c4[g].map((v) => (rm() < 0.05 ? null : v));
sc.push(['5 percent missing values (unequal df), 500 genes', c4, { contrasts: [pair('A', 'B'), pair('A', 'C')], missing: true }]);

let bad = 0, hasLimma = true; const summary = [];
for (const [name, cols, extra] of sc) {
  for (const trend of [false, true]) {
    const features = Object.keys(cols).filter((k) => (extra.featurePattern ? extra.featurePattern.test(k) : /^g\d/.test(k)));
    const args = { class: extra.class || 'cls', features, covariates: extra.covariates, blocks: extra.blocks, subject: extra.subject, method: 'moderated', trend, contrasts: extra.contrasts, omnibus: true, fdr_method: 'BH' };
    const r = await runR('differential_expression', cols, args), js = await JS.runR('differential_expression', cols, args);
    const b = await runR('differential_expression_base', cols, args);
    const refs = [['base R (lm.fit, uniroot, ns)', b, 'base']];
    const l = await runR('differential_expression_limma', cols, { ...args, legacy: extra.missing ? true : undefined });
    if (l.available) refs.push([`limma ${l.version}${extra.missing ? ' legacy=TRUE' : ''}`, l, 'limma']); else { hasLimma = false; console.log('limma op:', JSON.stringify(l).slice(0, 200)); }
    if (extra.missing && l.available) { const l2 = await runR('differential_expression_limma', cols, args); const d = worst(r.contrasts[0].stat, l2.t_moderated[0]); console.log(`INFO  ${name}, trend ${trend}: against limma's default (likelihood prior for unequal df) the moderated t differs by up to ${d.toExponential(2)} (prior df ${r.hyper.d0.toFixed(2)} here, ${l2.d0.toFixed(2)} limma)`); }
    if (r.error) { console.log('FAIL', name, r.error); bad++; continue; }
    const jsd = Math.max(worst(r.contrasts[0].stat, js.contrasts[0].stat), worst(r.omnibus.p, js.omnibus.p));
    for (const [rname, ref] of refs) {
      const full = r.feature.n.map((n) => n === r.n_rows); const nInc = full.filter((v) => !v).length;
      const dFinc = (() => { MASK = full.map((v) => !v); const w = nInc ? Math.max(worst(r.omnibus.stat, ref.f_moderated), worst(r.omnibus.p, ref.p_f_moderated)) : 0; MASK = null; return w; })();
      const wf = (a, b) => { MASK = extra.missing ? full : null; const v = worst(a, b); MASK = null; return v; };
      const tk = ref.t_moderated_exact || ref.t_moderated, pk = ref.p_moderated_exact || ref.p_moderated;
      const d = { 'estimate': worst(r.contrasts[0].logfc, ref.est[0]), 'moderated t': worst(r.contrasts[0].stat, tk[0]), 'moderated p': worst(r.contrasts[0].p, pk[0]), 'ordinary t': worst(r.contrasts[0].t_ordinary, (ref.t_ordinary_exact || ref.t_ordinary)[0]),
        'posterior variance': worst(r.feature.s2_post, ref.s2_post), 'omnibus F': wf(r.omnibus.stat, ref.f_moderated), 'omnibus F p': wf(r.omnibus.p, ref.p_f_moderated), 'prior df': r.hyper.d0 == null ? (ref.d0 == null ? 0 : 1) : rel(r.hyper.d0, ref.d0) };
      if (extra.missing && nInc && rname.startsWith('limma')) console.log(`INFO  ${name}: with missing values contrasts.fit differs from the per-feature standard errors by up to ${worst(r.contrasts[0].stat, ref.t_moderated[0]).toExponential(2)} in t (compared here against the reparametrized design instead); omnibus F on the ${nInc} features with missing values differs from limma by up to ${dFinc.toExponential(2)} (limma uses one covariance of the coefficients for the whole table, the op the one of each feature's own rows)`);
      MASK = null;
      const w = Object.entries(d).sort((p, q) => q[1] - p[1])[0]; const ok = w[1] < 1e-8 && jsd < 1e-9; if (!ok) bad++;
      summary.push([name, trend, rname, w[1], w[0]]);
      console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}, trend ${trend}, versus ${rname}: worst relative difference ${w[1].toExponential(2)} (${w[0]}); JavaScript port versus R ${jsd.toExponential(2)}; prior df ${r.hyper.d0 == null ? 'Inf' : r.hyper.d0.toFixed(3)}`);
    }
  }
}
if (!hasLimma) console.log('NOTE  limma is not installed: only the independent base-R implementation was compared');
console.log(`\nWorst difference over all comparisons: ${Math.max(...summary.map((s) => s[3])).toExponential(2)}`);
console.log(bad ? `${bad} reference comparison(s) failed.` : 'All reference comparisons passed (relative difference below 1e-8).');
process.exit(bad ? 1 : 0);
