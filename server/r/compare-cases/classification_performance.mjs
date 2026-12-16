// Cases for op classification_performance (agreement of calls with a reference, per-class rates with intervals,
// indeterminate calls, kappa, bootstrap intervals, multi-class AUC, reproducibility) in
// ui/kit-r-classification_performance.js against r/op_classification_performance.R.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseTable } from '../../lib/datasets.mjs';
import { rng } from '../compare-lib.mjs';

const here = dirname(fileURLToPath(import.meta.url));
export const demo = parseTable(readFileSync(join(here, '..', '..', 'testdata', 'classification_demo.csv'), 'utf8'));
const D = demo.columns;
const PROB = ['p_Subtype_A', 'p_Subtype_B', 'p_Subtype_C', 'p_Subtype_D'];

export const cases = [];
const add = (label, columns, args) => cases.push({ label, op: 'classification_performance', columns, args });
const sel = (cols, idx) => Object.fromEntries(Object.entries(cols).map(([k, v]) => [k, idx.map((i) => v[i])]));
const A = (extra) => ({ truth: 'truth', call: 'call', indeterminate: 'Indeterminate', n_boot: 100, seed: 11, ...extra });

// ---- the demo table (409 rows, 140 samples, three runs)
add('cp demo: truth and call with an indeterminate label', D, A({}));
add('cp demo: indeterminate label and probabilities by prefix', D, A({ prob: PROB, prob_prefix: 'p_' }));
add('cp demo: sample and run (reproducibility, by run, run pairs)', D, A({ sample: 'sample_id', run: 'run' }));
add('cp demo: everything together, 300 resamples', D, A({ sample: 'sample_id', run: 'run', prob: PROB, prob_prefix: 'p_', n_boot: 300, seed: 2026 }));
add('cp demo: reproducibility with indeterminate excluded', D, A({ sample: 'sample_id', run: 'run', repro_indeterminate: 'exclude' }));
add('cp demo: sample without run column', D, A({ sample: 'sample_id' }));
add('cp demo: run without sample column (no reproducibility)', D, A({ run: 'site' }));
add('cp demo: site as the run column (two levels)', D, A({ sample: 'sample_id', run: 'site' }));
add('cp demo: operator as the run column', D, A({ sample: 'sample_id', run: 'operator' }));
add('cp demo: no indeterminate label (indeterminate is an ordinary called level)', D, { truth: 'truth', call: 'call', n_boot: 100, seed: 3 });
add('cp demo: ordered classes, linear weights', D, A({ ordered: ['Subtype_D', 'Subtype_B', 'Subtype_A', 'Subtype_C'] }));
add('cp demo: ordered classes, quadratic weights', D, A({ ordered: ['Subtype_C', 'Subtype_A', 'Subtype_B', 'Subtype_D'], weights: 'quadratic' }));
add('cp demo: conf_level 0.90', D, A({ conf_level: 0.9, sample: 'sample_id', run: 'run' }));
add('cp demo: conf_level 0.99', D, A({ conf_level: 0.99, prob: PROB, prob_prefix: 'p_' }));
add('cp demo: n_boot 0 (no bootstrap)', D, A({ n_boot: 0, sample: 'sample_id', run: 'run' }));
add('cp demo: another seed', D, A({ seed: 987654321, sample: 'sample_id', run: 'run', n_boot: 200 }));
add('cp demo: seed 0', D, A({ seed: 0 }));
add('cp demo: seed 2147483647', D, A({ seed: 2147483647, sample: 'sample_id' }));
add('cp demo: probabilities named by full class names (no prefix)', { ...D, Subtype_A: D.p_Subtype_A, Subtype_B: D.p_Subtype_B, Subtype_C: D.p_Subtype_C, Subtype_D: D.p_Subtype_D }, A({ prob: ['Subtype_A', 'Subtype_B', 'Subtype_C', 'Subtype_D'] }));
add('cp demo: target half-width 0.1', D, A({ target_halfwidth: 0.1 }));
add('cp demo: target half-width 0.02', D, A({ target_halfwidth: 0.02 }));

// acceptance criteria
const CR = (m, extra) => A({ criterion_measure: m, criterion_min: 0.85, ...extra });
add('cp criterion overall agreement, all samples', D, CR('overall_agreement', {}));
add('cp criterion overall agreement, called samples, exact interval', D, CR('overall_agreement', { criterion_mode: 'called', ci_method: 'clopper_pearson' }));
add('cp criterion PPA per class, one-sided', D, CR('ppa', { criterion_one_sided: true, criterion_min: 0.8 }));
add('cp criterion NPA per class', D, CR('npa', { criterion_min: 0.95 }));
add('cp criterion PPV per class, called samples', D, CR('ppv', { criterion_mode: 'called', criterion_min: 0.9 }));
add('cp criterion NPV per class, exact interval, one-sided', D, CR('npv', { ci_method: 'clopper_pearson', criterion_one_sided: true, criterion_min: 0.9 }));
add('cp criterion indeterminate rate (upper bound), 0.15', D, A({ criterion_measure: 'indeterminate_rate', criterion_min: 0.15 }));
add('cp criterion indeterminate rate with 90% confidence', D, A({ criterion_measure: 'indeterminate_rate', criterion_min: 0.2, conf_level: 0.9, criterion_one_sided: true }));
add('cp criterion invalid measure (error)', D, CR('speed', {}));
add('cp criterion minimum outside (0, 1) (error)', D, CR('ppa', { criterion_min: 1.2 }));

// ---- synthetic tables
const r = rng(4242);
const cls3 = ['a', 'b', 'c'];
const draw = (n, probs) => Array.from({ length: n }, () => { const u = r(); let c = 0, s = 0; for (let k = 0; k < probs.length; k++) { s += probs[k]; if (u < s) { c = k; break; } c = k; } return c; });
const truth3 = draw(90, [0.5, 0.3, 0.2]).map((k) => cls3[k]);
const call3 = truth3.map((t) => (r() < 0.82 ? t : cls3[Math.floor(r() * 3)]));
add('cp synthetic 3 classes, no indeterminate', { t: truth3, c: call3 }, { truth: 't', call: 'c', n_boot: 150, seed: 5 });
const call3i = call3.map((c) => (r() < 0.1 ? 'none' : c));
add('cp synthetic 3 classes with a "none" label', { t: truth3, c: call3i }, { truth: 't', call: 'c', indeterminate: 'none', n_boot: 150, seed: 5 });
add('cp synthetic ordered a < b < c, weighted kappa', { t: truth3, c: call3 }, { truth: 't', call: 'c', ordered: ['a', 'b', 'c'], n_boot: 50 });
add('cp synthetic ordered with indeterminate (weighted kappa on called)', { t: truth3, c: call3i }, { truth: 't', call: 'c', indeterminate: 'none', ordered: ['c', 'b', 'a'], weights: 'quadratic', n_boot: 50 });
add('cp perfect agreement (kappa 1, SE 0, every interval to 1)', { t: truth3, c: truth3 }, { truth: 't', call: 'c', n_boot: 50 });
add('cp perfect agreement with run and sample columns', { t: ['a', 'b', 'a', 'b', 'a', 'b'], c: ['a', 'b', 'a', 'b', 'a', 'b'], s: ['1', '1', '2', '2', '3', '3'], u: ['x', 'y', 'x', 'y', 'x', 'y'] }, { truth: 't', call: 'c', sample: 's', run: 'u', n_boot: 50 });
add('cp complete disagreement (two classes always swapped)', { t: ['a', 'b', 'a', 'b', 'a', 'b', 'a', 'b'], c: ['b', 'a', 'b', 'a', 'b', 'a', 'b', 'a'] }, { truth: 't', call: 'c', n_boot: 50 });
add('cp a class that is only ever called, never in the truth', { t: ['a', 'a', 'b', 'b', 'a', 'b', 'a', 'b'], c: ['a', 'z', 'b', 'b', 'a', 'z', 'a', 'b'] }, { truth: 't', call: 'c', n_boot: 60 });
add('cp a truth class that is never called', { t: ['a', 'a', 'b', 'b', 'c', 'c', 'a', 'b'], c: ['a', 'a', 'b', 'a', 'a', 'b', 'a', 'b'] }, { truth: 't', call: 'c', n_boot: 60 });
add('cp every call of one truth class is indeterminate', { t: ['a', 'a', 'a', 'b', 'b', 'b', 'b', 'a'], c: ['a', 'x', 'a', 'x', 'x', 'x', 'x', 'a'] }, { truth: 't', call: 'c', indeterminate: 'x', n_boot: 80 });
add('cp every call indeterminate (called view empty)', { t: ['a', 'b', 'a', 'b'], c: ['x', 'x', 'x', 'x'] }, { truth: 't', call: 'c', indeterminate: 'x', n_boot: 20 });
add('cp tiny table, 4 rows two classes', { t: ['a', 'b', 'a', 'b'], c: ['a', 'b', 'b', 'b'] }, { truth: 't', call: 'c', n_boot: 40 });

// missing values
const mt = truth3.map((v, i) => (i % 13 === 4 ? null : v)), mc = call3.map((v, i) => (i % 11 === 6 ? null : v));
add('cp missing truth and missing calls dropped', { t: mt, c: mc }, { truth: 't', call: 'c', n_boot: 60, seed: 8 });
add('cp blank calls counted as indeterminate', { t: mt, c: mc }, { truth: 't', call: 'c', missing_is_indeterminate: true, n_boot: 60, seed: 8 });
add('cp blank calls as indeterminate with a label as well', { t: mt, c: mc.map((v, i) => (i % 17 === 2 ? 'none' : v)) }, { truth: 't', call: 'c', indeterminate: 'none', missing_is_indeterminate: true, n_boot: 60, seed: 8 });
add('cp empty strings count as missing', { t: truth3.map((v, i) => (i % 9 === 0 ? '' : v)), c: call3.map((v, i) => (i % 7 === 0 ? '' : v)) }, { truth: 't', call: 'c', n_boot: 40 });

// larger class counts
const clsK = ['k1', 'k2', 'k3', 'k4', 'k5', 'k6'];
const truthK = draw(240, [0.25, 0.2, 0.2, 0.15, 0.1, 0.1]).map((k) => clsK[k]);
const callK = truthK.map((t) => (r() < 0.75 ? t : clsK[Math.floor(r() * 6)]));
add('cp six classes', { t: truthK, c: callK }, { truth: 't', call: 'c', n_boot: 100, seed: 17 });
add('cp six ordered classes, quadratic weights', { t: truthK, c: callK }, { truth: 't', call: 'c', ordered: clsK, weights: 'quadratic', n_boot: 50 });
add('cp numeric class labels (1, 2, 3)', { t: truth3.map((v) => ({ a: 1, b: 2, c: 3 })[v]), c: call3.map((v) => ({ a: 1, b: 2, c: 3 })[v]) }, { truth: 't', call: 'c', n_boot: 50 });

// probabilities
const mkProb = (t, sharp) => t.map((v) => { const z = cls3.map((c) => (c === v ? sharp : 0) + (r() - 0.5)); const e = z.map(Math.exp), s = e.reduce((a, b) => a + b, 0); return e.map((x) => x / s); });
const pm = mkProb(truth3, 1.6);
const withP = { t: truth3, c: call3, pa: pm.map((q) => q[0]), pb: pm.map((q) => q[1]), pc: pm.map((q) => q[2]) };
add('cp three probability columns named pa, pb, pc by prefix p', { ...withP }, { truth: 't', call: 'c', prob: ['pa', 'pb', 'pc'], prob_prefix: 'p', n_boot: 0 });
add('cp probabilities with ties (rounded to one decimal)', { ...withP, pa: withP.pa.map((v) => Math.round(v * 10) / 10), pb: withP.pb.map((v) => Math.round(v * 10) / 10), pc: withP.pc.map((v) => Math.round(v * 10) / 10) }, { truth: 't', call: 'c', prob: ['pa', 'pb', 'pc'], prob_prefix: 'p', n_boot: 0 });
add('cp probabilities with missing values (rows dropped from the AUC only)', { ...withP, pa: withP.pa.map((v, i) => (i % 10 === 3 ? null : v)) }, { truth: 't', call: 'c', prob: ['pa', 'pb', 'pc'], prob_prefix: 'p', n_boot: 0 });
add('cp probabilities perfectly separating (AUC 1, zero variance)', { t: ['a', 'a', 'b', 'b', 'c', 'c'], c: ['a', 'a', 'b', 'b', 'c', 'c'], pa: [0.9, 0.8, 0.1, 0.2, 0.1, 0.1], pb: [0.05, 0.1, 0.8, 0.7, 0.1, 0.1], pc: [0.05, 0.1, 0.1, 0.1, 0.8, 0.8] }, { truth: 't', call: 'c', prob: ['pa', 'pb', 'pc'], prob_prefix: 'p', n_boot: 0 });
add('cp probabilities only for classes that occur in the truth', { t: ['a', 'a', 'b', 'b', 'a', 'b'], c: ['a', 'z', 'b', 'b', 'a', 'z'], pa: [0.9, 0.6, 0.2, 0.3, 0.7, 0.4], pb: [0.1, 0.4, 0.8, 0.7, 0.3, 0.6] }, { truth: 't', call: 'c', prob: ['pa', 'pb'], prob_prefix: 'p', n_boot: 0 });
add('cp probabilities missing a class column (error)', { ...withP }, { truth: 't', call: 'c', prob: ['pa', 'pb'], prob_prefix: 'p' });
add('cp probabilities outside [0, 1] (error)', { ...withP, pa: withP.pa.map((v, i) => (i === 3 ? 1.4 : v)) }, { truth: 't', call: 'c', prob: ['pa', 'pb', 'pc'], prob_prefix: 'p' });

// reproducibility
const ids = ['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8'];
const rep = (calls, runs) => ({ s: ids.flatMap((id, i) => calls[i].map(() => id)), c: calls.flat(), t: ids.flatMap((id, i) => calls[i].map(() => (i % 2 ? 'a' : 'b'))), u: runs ? ids.flatMap((id, i) => calls[i].map((_, j) => runs[i][j])) : ids.flatMap((id, i) => calls[i].map((_, j) => `r${j + 1}`)) });
add('cp reproducibility, every sample in three identical calls (Fleiss kappa undefined)', rep(ids.map((_, i) => (i % 2 ? ['a', 'a', 'a'] : ['a', 'a', 'a']))), { truth: 't', call: 'c', sample: 's', run: 'u', n_boot: 40 });
add('cp reproducibility, samples all identical but two categories (kappa 1)', rep(ids.map((_, i) => (i % 2 ? ['a', 'a', 'a'] : ['b', 'b', 'b']))), { truth: 't', call: 'c', sample: 's', run: 'u', n_boot: 40 });
add('cp reproducibility, a few discordant samples', rep([['a', 'a', 'a'], ['b', 'b', 'a'], ['a', 'a', 'a'], ['c', 'b', 'c'], ['b', 'b', 'b'], ['a', 'b', 'a'], ['c', 'c', 'c'], ['b', 'b', 'b']]), { truth: 't', call: 'c', sample: 's', run: 'u', n_boot: 100, seed: 7 });
add('cp reproducibility, unbalanced numbers of calls (modal count 3)', rep([['a', 'a'], ['b', 'b', 'a'], ['a', 'a', 'a'], ['c', 'b', 'c', 'c'], ['b', 'b', 'b'], ['a', 'b', 'a'], ['c'], ['b', 'b', 'b']]), { truth: 't', call: 'c', sample: 's', run: 'u', n_boot: 100, seed: 7 });
add('cp reproducibility, tie between modal counts (2 and 3: the larger wins)', rep([['a', 'a'], ['b', 'a'], ['a', 'a', 'a'], ['c', 'b', 'c'], ['b', 'b'], ['a', 'b'], ['c', 'c', 'c'], ['b', 'b', 'a']]), { truth: 't', call: 'c', sample: 's', run: 'u', n_boot: 60 });
add('cp reproducibility, no sample has two calls', rep(ids.map(() => ['a'])), { truth: 't', call: 'c', sample: 's', run: 'u', n_boot: 40 });
add('cp reproducibility, one replicated sample only', rep([['a', 'b'], ['a'], ['b'], ['a'], ['b'], ['a'], ['b'], ['a']]), { truth: 't', call: 'c', sample: 's', run: 'u', n_boot: 40 });
add('cp reproducibility, two samples only (Fleiss with N = 2)', { s: ['p', 'p', 'p', 'q', 'q', 'q'], c: ['a', 'a', 'b', 'a', 'a', 'a'], t: ['a', 'a', 'a', 'a', 'a', 'a'] }, { truth: 't', call: 'c', sample: 's', n_boot: 40 });
add('cp reproducibility with indeterminate calls as a category', rep([['a', 'x', 'a'], ['b', 'b', 'x'], ['a', 'a', 'a'], ['x', 'x', 'x'], ['b', 'b', 'b'], ['a', 'b', 'a'], ['c', 'c', 'x'], ['b', 'b', 'b']]), { truth: 't', call: 'c', indeterminate: 'x', sample: 's', run: 'u', n_boot: 60 });
add('cp reproducibility with indeterminate excluded', rep([['a', 'x', 'a'], ['b', 'b', 'x'], ['a', 'a', 'a'], ['x', 'x', 'x'], ['b', 'b', 'b'], ['a', 'b', 'a'], ['c', 'c', 'x'], ['b', 'b', 'b']]), { truth: 't', call: 'c', indeterminate: 'x', sample: 's', run: 'u', repro_indeterminate: 'exclude', n_boot: 60 });
add('cp run column with a missing run value', rep([['a', 'a', 'a'], ['b', 'b', 'a'], ['a', 'a', 'a'], ['c', 'b', 'c'], ['b', 'b', 'b'], ['a', 'b', 'a'], ['c', 'c', 'c'], ['b', 'b', 'b']], ids.map((_, i) => (i === 1 ? ['r1', null, 'r3'] : ['r1', 'r2', 'r3']))), { truth: 't', call: 'c', sample: 's', run: 'u', n_boot: 40 });
add('cp two rows of one sample in the same run (first row used for the run pairs)', rep([['a', 'a', 'b'], ['b', 'b', 'a'], ['a', 'a', 'a'], ['c', 'b', 'c'], ['b', 'b', 'b'], ['a', 'b', 'a'], ['c', 'c', 'c'], ['b', 'b', 'b']], ids.map(() => ['r1', 'r1', 'r2'])), { truth: 't', call: 'c', sample: 's', run: 'u', n_boot: 40 });
add('cp missing sample ids are their own bootstrap units', { t: truth3.slice(0, 30), c: call3.slice(0, 30), s: truth3.slice(0, 30).map((_, i) => (i % 4 === 0 ? null : `s${Math.floor(i / 3)}`)) }, { truth: 't', call: 'c', sample: 's', n_boot: 80, seed: 2 });
add('cp one sample id for every row (a single bootstrap unit)', { t: truth3.slice(0, 12), c: call3.slice(0, 12), s: truth3.slice(0, 12).map(() => 'only') }, { truth: 't', call: 'c', sample: 's', n_boot: 40 });

// filtered subsets of the demo (what a Data Filter would leave)
const ixRun1 = D.run.map((v, i) => (v === 'Run 1' ? i : -1)).filter((i) => i >= 0);
add('cp demo, Run 1 only (one row per sample)', sel(D, ixRun1), A({ sample: 'sample_id', run: 'run', n_boot: 150 }));
const ixNoMcl = D.truth.map((v, i) => (v !== 'Subtype_C' ? i : -1)).filter((i) => i >= 0);
add('cp demo, Subtype_C removed from the truth (Subtype_C still called)', sel(D, ixNoMcl), A({ prob: PROB, prob_prefix: 'p_' }));
const ixSmall = D.run.map((v, i) => (i % 5 === 0 ? i : -1)).filter((i) => i >= 0);
add('cp demo, every fifth row', sel(D, ixSmall), A({ sample: 'sample_id', run: 'run' }));

// errors
add('cp truth and call the same column (error)', D, { truth: 'truth', call: 'truth' });
add('cp truth missing (error)', D, { call: 'call' });
add('cp truth contains the indeterminate label (error)', { t: ['a', 'x', 'b', 'a'], c: ['a', 'x', 'b', 'a'] }, { truth: 't', call: 'c', indeterminate: 'x' });
add('cp only one class (error)', { t: ['a', 'a', 'a'], c: ['a', 'a', 'a'] }, { truth: 't', call: 'c' });
add('cp ordered list that does not match the classes (error)', D, A({ ordered: ['Subtype_A', 'Subtype_B'] }));
add('cp ordered list with an unknown class (error)', D, A({ ordered: ['Subtype_A', 'Subtype_B', 'Subtype_C', 'Subtype_D2'] }));
add('cp fewer than two usable rows (error)', { t: ['a', null], c: ['a', 'b'] }, { truth: 't', call: 'c' });
add('cp conf_level outside (0.5, 1) (error)', D, A({ conf_level: 0.3 }));
add('cp n_boot above 5000 (error)', D, A({ n_boot: 6000 }));
add('cp seed not an integer (error)', D, A({ seed: 1.5 }));
add('cp run column with more than 24 levels (error)', { t: truth3, c: call3, s: truth3.map((_, i) => `s${i % 30}`), u: truth3.map((_, i) => `r${i % 30}`) }, { truth: 't', call: 'c', sample: 's', run: 'u', n_boot: 10 });
add('cp target half-width out of range (error)', D, A({ target_halfwidth: 0.7 }));

// ---- the independent base-R reference (op classification_performance_base in r/op_classification_performance.R)
const close = (a, b, e = 1e-9) => (a == null && b == null) || (a != null && b != null && !Number.isNaN(a) && !Number.isNaN(b) && Math.abs(a - b) <= e * Math.max(1, Math.abs(a), Math.abs(b)));
const arr = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);
function baseCheck(r, b) {
  const bad = [];
  const eq = (what, a, c, e = 1e-9) => { if (!close(a, c, e)) bad.push(`${what}: op ${a} vs base ${c}`); };
  const prop = (what, p, q) => {
    eq(`${what} x`, p.x, q.x); eq(`${what} n`, p.n, q.n);
    const w = arr(q.wilson), x = arr(q.exact);
    eq(`${what} Wilson lower (prop.test)`, p.wilson_lower, w[0]); eq(`${what} Wilson upper (prop.test)`, p.wilson_upper, w[1]);
    eq(`${what} exact lower (binom.test)`, p.exact_lower, x[0]); eq(`${what} exact upper (binom.test)`, p.exact_upper, x[1]);
  };
  const cls = arr(r.classes);
  for (const vw of ['all', 'called']) {
    if (!r[vw] || !b[vw]) { if (!!r[vw] !== !!b[vw]) bad.push(`${vw} view present in one only`); continue; }
    prop(`${vw} overall`, r[vw].overall, b[vw].overall);
    cls.forEach((c, k) => { for (const m of ['ppa', 'npa', 'ppv', 'npv']) prop(`${vw} ${c} ${m}`, r[vw].classes[k][m], arr(b[vw].classes)[k][m]); });
  }
  const kap = (what, p, q) => { eq(`${what} kappa`, p.kappa, q.kappa); eq(`${what} SE (delta method)`, p.se, q.se, 2e-5); eq(`${what} lower`, p.lower, q.lower, 2e-5); eq(`${what} upper`, p.upper, q.upper, 2e-5); };
  kap('all', r.all.kappa, b.kappa_all);
  if (r.called) kap('called', r.called.kappa, b.kappa_called);
  const wk = (r.called ?? r.all).weighted_kappa; if (wk) kap('weighted', wk, b.wkappa);
  if (r.bootstrap && b.boot) {
    const bb = r.bootstrap;
    const iv = (what, o, q) => { const qq = arr(q); eq(`${what} lower`, o.lower, qq[0]); eq(`${what} upper`, o.upper, qq[1]); };
    iv('bootstrap BA all', bb.all.balanced_accuracy, b.boot.ba_all); iv('bootstrap F1 all', bb.all.macro_f1, b.boot.f1_all);
    if (bb.called) { iv('bootstrap BA called', bb.called.balanced_accuracy, b.boot.ba_called); iv('bootstrap F1 called', bb.called.macro_f1, b.boot.f1_called); }
  }
  if (r.auc && b.auc) {
    const o = arr(b.auc.ovr), lo = arr(b.auc.lower), up = arr(b.auc.upper);
    for (const q of r.auc.one_vs_rest) { const k = cls.indexOf(q.class); eq(`AUC ${q.class} (rank sum)`, q.auc, o[k]); eq(`AUC ${q.class} lower (DeLong pairs)`, q.lower, lo[k]); eq(`AUC ${q.class} upper`, q.upper, up[k]); }
    eq('Hand and Till (rank sums)', r.auc.hand_till, b.auc.hand_till);
  }
  const rp = r.reproducibility;
  if (rp && b.fleiss) {
    const f = b.fleiss;
    eq('Fleiss kappa (explicit pairs)', rp.fleiss?.kappa, f.kappa); eq('pairwise agreement', rp.pairwise_agreement, f.pairwise);
    eq('all identical', rp.all_identical.x, f.identical); eq('replicated samples', rp.n_replicated, f.n_rep);
    if (rp.fleiss) eq('Fleiss null SE', rp.fleiss.se_null, f.se_null);
    if (rp.bootstrap && f.boot_pairwise) {
      const bp = arr(f.boot_pairwise), bk = arr(f.boot_kappa);
      eq('bootstrap pairwise lower', rp.bootstrap.pairwise.lower, bp[0]); eq('bootstrap pairwise upper', rp.bootstrap.pairwise.upper, bp[1]);
      if (rp.bootstrap.fleiss) { eq('bootstrap Fleiss lower', rp.bootstrap.fleiss.lower, bk[0]); eq('bootstrap Fleiss upper', rp.bootstrap.fleiss.upper, bk[1]); }
    }
  }
  return bad.length ? bad.slice(0, 3).join('; ') : undefined;
}
// Every case that is not an error case and does not need the blank-call rule gets the base-R reference as well.
const NO_BASE = /\(error\)|blank calls|every call indeterminate|every call of one truth class|criterion|target half-width|no sample has two calls|empty strings/;
for (const c of cases) if (!NO_BASE.test(c.label) && c.args.missing_is_indeterminate !== true) c.base = { op: 'classification_performance_base', check: baseCheck };
