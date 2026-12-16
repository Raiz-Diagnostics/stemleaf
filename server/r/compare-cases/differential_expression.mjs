// Cases for the differential_expression op (ui/kit-r-differential_expression.js against r/op_differential_expression.R).
// Seeded synthetic tables (samples in rows, one column per gene): unbalanced classes, a covariate, a batch factor, paired samples
// through a subject column, missing values (scattered, a whole class missing for one gene, a gene with too few values), constant
// and all-zero genes, tiny gene sets, equal-variance genes (infinite prior degrees of freedom), nearly equal variances (very large
// prior degrees of freedom), integer-valued data with ties for the rank methods, count-like data, every method and FDR rule, the
// contrast kinds the tool builds (pair, rest, named) and the errors. Cases that are moderated or ordinary also carry `base`: the
// same statistics from op differential_expression_base (lm.fit, digamma, trigamma, uniroot, splines::ns), compared to 1e-6.
import { normals, rng } from '../compare-lib.mjs';

export const cases = [];

// ---- helpers --------------------------------------------------------------------------------------------------------
const pair = (a, b) => ({ name: `${b} - ${a}`, weights: { [b]: 1, [a]: -1 } });
const rest = (lv, all) => ({ name: `${lv} vs rest`, weights: Object.fromEntries(all.map((l) => [l, l === lv ? 1 : -1 / (all.length - 1)])) });
const allPairs = (lv) => { const o = []; for (let i = 0; i < lv.length; i++) for (let j = i + 1; j < lv.length; j++) o.push(pair(lv[i], lv[j])); return o; };

/** n samples with the class labels in `cls`, G genes of mean m0 (sd s0 varying by gene), the first `nde` genes shifted by `shift[class]`. */
function make({ cls, G, seed, nde = 12, shift = { B: 1.2, C: -0.8 }, m0 = 8, vary = true, extra = {}, gname = (j) => `g${String(j + 1).padStart(3, '0')}` }) {
  const n = cls.length; const cols = { cls: cls.slice(), ...extra };
  for (let j = 0; j < G; j++) {
    const sd = vary ? 0.35 + 0.12 * ((j * 7) % 11) : 1; const mu = m0 + (vary ? ((j * 5) % 9) * 0.6 : 0);
    cols[gname(j)] = normals(n, seed * 1000 + j, mu, sd).map((v, i) => v + (j < nde ? shift[cls[i]] || 0 : 0));
  }
  return cols;
}
const featuresOf = (cols) => Object.keys(cols).filter((k) => /^g\d/.test(k));
const labels = (sizes) => sizes.flatMap(([l, c]) => Array(c).fill(l));
const shuffled = (a, seed) => { const r = rng(seed); const o = a.slice(); for (let i = o.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [o[i], o[j]] = [o[j], o[i]]; } return o; };
const rel = (a, b) => Math.abs(a - b) / Math.max(1e-300, Math.abs(a), Math.abs(b));
const arr = (v) => [].concat(v);
const near = (a, b) => (typeof a === 'number' && typeof b === 'number' ? rel(a, b) <= 1e-6 || Math.abs(a - b) <= 1e-9 : true);

/** base check: statistics and p-values of every contrast and the omnibus F against op differential_expression_base. */
function baseCheck(method) {
  return {
    op: 'differential_expression_base',
    check(r, b) {
      const tk = method === 'moderated' ? 't_moderated' : 't_ordinary', pk = method === 'moderated' ? 'p_moderated' : 'p_ordinary';
      for (let c = 0; c < r.contrasts.length; c++) for (const [what, ours, theirs] of [['t', r.contrasts[c].stat, b[tk][c]], ['p', r.contrasts[c].p, b[pk][c]], ['estimate', r.contrasts[c].logfc, b.est[c]]]) {
        const o = arr(ours), t = arr(theirs); const bad = o.findIndex((v, i) => v != null && !near(v, t[i]));
        if (bad >= 0) return `contrast ${c} ${what} feature ${bad}: op ${o[bad]} vs lm.fit ${t[bad]}`;
      }
      if (r.omnibus) {
        const fk = method === 'moderated' ? 'f_moderated' : 'f_ordinary', fp = method === 'moderated' ? 'p_f_moderated' : 'p_f_ordinary';
        for (const [what, ours, theirs] of [['F', r.omnibus.stat, b[fk]], ['F p', r.omnibus.p, b[fp]]]) { const o = arr(ours), t = arr(theirs); const bad = o.findIndex((v, i) => v != null && !near(v, t[i])); if (bad >= 0) return `omnibus ${what} feature ${bad}: op ${o[bad]} vs lm.fit ${t[bad]}`; }
      }
      if (method === 'moderated' && r.hyper.d0 != null && !near(r.hyper.d0, b.d0)) return `prior df: op ${r.hyper.d0} vs uniroot ${b.d0}`;
      return null;
    },
  };
}
function add(label, cols, args, withBase = true) {
  const a = { features: featuresOf(cols), class: 'cls', method: 'moderated', trend: false, fdr_method: 'BH', alpha: 0.05, lfc_threshold: 1, omnibus: true, ...args };
  const c = { label, op: 'differential_expression', columns: cols, args: a };
  if (withBase && (a.method === 'moderated' || a.method === 'ordinary') && !args.error) c.base = baseCheck(a.method);
  cases.push(c);
}

// ---- 1. three classes, unbalanced (6, 10, 14 samples), no missing ---------------------------------------------------------------
const L3 = ['A', 'B', 'C'];
const U3 = make({ cls: shuffled(labels([['A', 6], ['B', 10], ['C', 14]]), 11), G: 120, seed: 1 });
for (const method of ['moderated', 'ordinary', 'welch', 'wilcoxon']) {
  add(`unbalanced 3 classes (6, 10, 14), ${method}, each pair`, U3, { method, contrasts: allPairs(L3) });
  add(`unbalanced 3 classes, ${method}, each class against the rest`, U3, { method, contrasts: L3.map((l) => rest(l, L3)) });
}
add('unbalanced 3 classes, moderated with trend, each pair', U3, { trend: true, contrasts: allPairs(L3) });
add('unbalanced 3 classes, named contrast (B + C) / 2 - A, moderated', U3, { contrasts: [{ name: '(B + C)/2 - A', weights: { B: 0.5, C: 0.5, A: -1 } }] });
add('unbalanced 3 classes, named contrast (B + C) / 2 - A, Welch pools the positive levels', U3, { method: 'welch', contrasts: [{ name: '(B + C)/2 - A', weights: { B: 0.5, C: 0.5, A: -1 } }] });
add('unbalanced 3 classes, named contrast C - B with level A at weight 0, Wilcoxon', U3, { method: 'wilcoxon', contrasts: [{ name: 'C - B', weights: { C: 1, B: -1, A: 0 } }] });
add('unbalanced 3 classes, moderated, omnibus switched off', U3, { omnibus: false, contrasts: [pair('A', 'B')] });
for (const m of ['BY', 'holm', 'bonferroni']) add(`unbalanced 3 classes, moderated, FDR ${m}`, U3, { fdr_method: m, alpha: 0.1, lfc_threshold: 0.5, contrasts: allPairs(L3) });
add('unbalanced 3 classes, ordinary, alpha 0.2 and no fold-change threshold', U3, { method: 'ordinary', alpha: 0.2, lfc_threshold: 0, contrasts: [pair('A', 'C')] });

// ---- 2. two classes ------------------------------------------------------------------------------------------------------------
const U2 = make({ cls: labels([['ctrl', 9], ['case', 21]]), G: 200, seed: 2, shift: { case: 1 } });
for (const method of ['moderated', 'ordinary', 'welch', 'wilcoxon']) add(`two classes (9, 21), ${method}`, U2, { method, contrasts: [pair('ctrl', 'case')] });
add('two classes, moderated with trend', U2, { trend: true, contrasts: [pair('ctrl', 'case')] });
add('two classes, ordinary with the trend flag (ignored)', U2, { method: 'ordinary', trend: true, contrasts: [pair('ctrl', 'case')] });

// ---- 3. covariate and batch factor ----------------------------------------------------------------------------------------------
const nC = 36; const clsC = shuffled(labels([['A', 12], ['B', 12], ['C', 12]]), 21);
const age = normals(nC, 77, 55, 9); const batch = clsC.map((_, i) => (i % 3 === 0 ? 'b2' : i % 3 === 1 ? 'b1' : 'b3'));
const withCov = make({ cls: clsC, G: 150, seed: 3, extra: { age } }); withCov.g001 = withCov.g001.map((v, i) => v + 0.05 * (age[i] - 55));
add('covariate (age), three classes, moderated', withCov, { covariates: ['age'], contrasts: allPairs(L3) });
add('covariate (age), three classes, ordinary', withCov, { method: 'ordinary', covariates: ['age'], contrasts: [pair('A', 'B')] });
const withBatch = make({ cls: clsC, G: 150, seed: 4, extra: { batch } });
withBatch.g002 = withBatch.g002.map((v, i) => v + (batch[i] === 'b3' ? 2 : 0));
add('batch factor (3 levels), three classes, moderated with trend', withBatch, { blocks: ['batch'], trend: true, contrasts: allPairs(L3) });
add('batch factor, Welch ignores the batch', withBatch, { blocks: ['batch'], method: 'welch', contrasts: [pair('A', 'C')] });
const both = make({ cls: clsC, G: 150, seed: 5, extra: { age, batch } });
add('covariate and batch together, each class against the rest', both, { covariates: ['age'], blocks: ['batch'], contrasts: L3.map((l) => rest(l, L3)) });
const batch2 = clsC.map((_, i) => (i % 2 ? 'x' : 'y')); const site = clsC.map((_, i) => (i % 5 < 2 ? 's1' : 's2'));
const twoBlocks = make({ cls: clsC, G: 100, seed: 6, extra: { batch: batch2, site } });
add('two blocking factors', twoBlocks, { blocks: ['batch', 'site'], contrasts: [pair('A', 'B')] });

// ---- 4. paired samples through a subject column ----------------------------------------------------------------------------------
const nS = 14; const ids = Array.from({ length: nS }, (_, i) => `p${i + 1}`);
const pairedCls = [...Array(nS).fill('pre'), ...Array(nS).fill('post')]; const subject = [...ids, ...ids];
const off = normals(nS, 31, 0, 2);
const paired = make({ cls: pairedCls, G: 100, seed: 7, shift: { post: 0.9 }, extra: { subject } });
for (const g of featuresOf(paired)) paired[g] = paired[g].map((v, i) => v + off[i % nS]);
add('paired samples (subject factor), moderated', paired, { subject: 'subject', contrasts: [pair('pre', 'post')] });
add('paired samples, ordinary equals the paired t test', paired, { method: 'ordinary', subject: 'subject', contrasts: [pair('pre', 'post')] });
add('paired samples with a covariate', { ...paired, dose: normals(2 * nS, 8, 0, 1) }, { subject: 'subject', covariates: ['dose'], contrasts: [pair('pre', 'post')] });
const pairedMiss = { ...paired }; pairedMiss.g003 = pairedMiss.g003.map((v, i) => (i === 2 || i === nS + 5 ? null : v));
add('paired samples with two missing values in one gene', pairedMiss, { subject: 'subject', contrasts: [pair('pre', 'post')] });

// ---- 5. missing values ---------------------------------------------------------------------------------------------------------
const rm = rng(55);
const miss = make({ cls: shuffled(labels([['A', 8], ['B', 8], ['C', 8]]), 41), G: 80, seed: 8 });
for (const g of featuresOf(miss)) miss[g] = miss[g].map((v) => (rm() < 0.06 ? null : v));
add('missing values scattered at 6 percent, moderated (unequal residual df)', miss, { contrasts: allPairs(L3) });
add('missing values scattered at 6 percent, moderated with trend', miss, { trend: true, contrasts: [pair('A', 'B')] });
add('missing values scattered, ordinary', miss, { method: 'ordinary', contrasts: [pair('A', 'C')] });
add('missing values scattered, Welch and Wilcoxon use what is there', miss, { method: 'welch', contrasts: allPairs(L3) });
add('missing values scattered, Wilcoxon with Kruskal-Wallis omnibus', miss, { method: 'wilcoxon', contrasts: [pair('A', 'B')] });
const hard = make({ cls: miss.cls, G: 40, seed: 9 });
hard.g001 = hard.g001.map((v, i) => (hard.cls[i] === 'C' ? null : v)); // class C absent: the design for this gene is rank deficient
hard.g002 = hard.g002.map((v, i) => (i < 20 ? null : v)); // only 4 values left for 3 coefficients
hard.g003 = hard.g003.map((v, i) => (i < 21 ? null : v)); // 3 values: no residual degree of freedom
hard.g004 = hard.g004.map(() => null); // empty
add('hard missingness: a class absent, few values left, an empty gene', hard, { contrasts: allPairs(L3) });
add('hard missingness, ordinary', hard, { method: 'ordinary', contrasts: [pair('A', 'B')] });
add('hard missingness, Welch and Wilcoxon', hard, { method: 'wilcoxon', contrasts: allPairs(L3) });
const missClass = make({ cls: [...labels([['A', 7], ['B', 7]]), null, ''], G: 30, seed: 10 });
add('rows with a missing or empty class are dropped and counted', missClass, { contrasts: [pair('A', 'B')] });
const missCov = make({ cls: labels([['A', 10], ['B', 10]]), G: 30, seed: 11, extra: { age: normals(20, 4, 40, 5).map((v, i) => (i === 3 ? null : v)) } });
add('a missing covariate value drops the row', missCov, { covariates: ['age'], contrasts: [pair('A', 'B')] });

// ---- 6. constant, zero-variance and tiny sets ------------------------------------------------------------------------------------
const zero = make({ cls: labels([['A', 8], ['B', 8]]), G: 60, seed: 12, shift: { B: 1 } });
zero.g001 = zero.g001.map(() => 5); zero.g002 = zero.g002.map(() => 0); zero.g003 = zero.g003.map((v, i) => (zero.cls[i] === 'A' ? 4 : v));
add('constant and zero genes among varying ones, moderated', zero, { contrasts: [pair('A', 'B')] });
add('constant and zero genes, ordinary gives no test for them', zero, { method: 'ordinary', contrasts: [pair('A', 'B')] });
add('constant and zero genes, Welch and Wilcoxon', zero, { method: 'welch', contrasts: [pair('A', 'B')] });
add('constant and zero genes, Wilcoxon', zero, { method: 'wilcoxon', contrasts: [pair('A', 'B')] });
const mostlyZero = make({ cls: labels([['A', 8], ['B', 8]]), G: 20, seed: 13, shift: {} });
for (const g of featuresOf(mostlyZero).slice(0, 12)) mostlyZero[g] = mostlyZero[g].map(() => 3);
add('more than half of the variances exactly zero (the prior is flagged unreliable)', mostlyZero, { contrasts: [pair('A', 'B')] }, false);
for (const G of [1, 2, 3, 6]) add(`${G} gene${G === 1 ? '' : 's'} only (moderation needs 3; trend needs 3 or more)`, make({ cls: labels([['A', 6], ['B', 6]]), G, seed: 14 + G, nde: 1, shift: { B: 1.5 } }), { trend: G >= 3, contrasts: [pair('A', 'B')] });
add('6 genes with the trend (spline df 3)', make({ cls: labels([['A', 6], ['B', 6]]), G: 6, seed: 40, nde: 1 }), { trend: true, contrasts: [pair('A', 'B')] });
add('40 genes with the trend (spline df 4)', make({ cls: labels([['A', 6], ['B', 6]]), G: 40, seed: 41, nde: 3 }), { trend: true, contrasts: [pair('A', 'B')] });
const sameVec = normals(12, 43, 6, 1); // ten copies of one gene: one distinct average expression, so the trend cannot be fitted
add('trend asked for on genes whose average expression is one distinct value', { cls: labels([['A', 6], ['B', 6]]), ...Object.fromEntries(Array.from({ length: 10 }, (_, j) => [`g${String(j + 1).padStart(3, '0')}`, sameVec.slice()])) }, { trend: true, contrasts: [pair('A', 'B')] }, false);

// ---- 7. prior degrees of freedom at the extremes -----------------------------------------------------------------------------------
const eq = make({ cls: labels([['A', 8], ['B', 8]]), G: 60, seed: 50, nde: 5, vary: false });
for (const g of featuresOf(eq)) { // every gene gets exactly the same residual variance: the prior degrees of freedom are infinite
  const v = eq[g]; const ma = v.slice(0, 8), mb = v.slice(8); const sd = (a) => { const m = a.reduce((x, y) => x + y, 0) / a.length; return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / (a.length - 1)); };
  const adj = (a, m0) => { const m = a.reduce((x, y) => x + y, 0) / a.length; const s = sd(a); return a.map((x) => m0 + (x - m) / s); };
  const ja = eq[g].slice(0, 8), jb = eq[g].slice(8); const mA = ja.reduce((x, y) => x + y, 0) / 8, mB = jb.reduce((x, y) => x + y, 0) / 8;
  eq[g] = [...adj(ja, mA), ...adj(jb, mB)]; void ma; void mb;
}
add('equal residual variances: infinite prior df, normal and chi-square tails', eq, { contrasts: [pair('A', 'B')] }, false);
add('equal residual variances, ordinary', eq, { method: 'ordinary', contrasts: [pair('A', 'B')] });
const near1 = make({ cls: labels([['A', 8], ['B', 8]]), G: 300, seed: 51, nde: 10, vary: false });
for (const g of featuresOf(near1)) { const j = +g.slice(1); const f = 1 + 0.01 * Math.sin(j * 1.7); near1[g] = near1[g].map((v) => 8 + (v - 8) * f); }
add('nearly equal variances: very large prior df, exact tails', near1, { contrasts: [pair('A', 'B')] });
const wide = make({ cls: labels([['A', 8], ['B', 8]]), G: 300, seed: 52, nde: 10, vary: true });
add('widely varying variances: small prior df', wide, { contrasts: [pair('A', 'B')] });

// ---- 8. ties and integer data for the rank methods ---------------------------------------------------------------------------------
const tieCls = labels([['a', 6], ['b', 14], ['c', 14], ['d', 14]]);
const ties = { cls: tieCls };
for (let j = 0; j < 30; j++) ties[`g${String(j + 1).padStart(3, '0')}`] = normals(48, 600 + j, 6, 1.4).map((v, i) => Math.round(v + (j % 3 === 0 && tieCls[i] === 'd' ? 1.5 : 0)));
add('integer data with many ties, Wilcoxon and Kruskal-Wallis, four unequal classes', ties, { method: 'wilcoxon', contrasts: [pair('a', 'd'), rest('d', ['a', 'b', 'c', 'd'])] });
add('integer data with many ties, Welch and one-way F', ties, { method: 'welch', contrasts: [pair('a', 'd'), pair('b', 'c')] });
add('integer data, moderated', ties, { contrasts: [pair('a', 'd')] });
const counts = { cls: tieCls }; for (let j = 0; j < 20; j++) counts[`g${String(j + 1).padStart(3, '0')}`] = normals(48, 700 + j, 5, 1.5).map((v) => Math.max(0, Math.round(Math.exp(v))));
add('raw counts are flagged as count-like', counts, { contrasts: [pair('a', 'b')] }, false);
add('values between -3 and 3 (centered) are not count-like', { cls: tieCls, ...Object.fromEntries(Array.from({ length: 10 }, (_, j) => [`g${String(j + 1).padStart(3, '0')}`, normals(48, 800 + j, 0, 1)])) }, { contrasts: [pair('a', 'b')] });

// ---- 9. larger sets --------------------------------------------------------------------------------------------------------------
const big = make({ cls: shuffled(labels([['A', 15], ['B', 20], ['C', 25]]), 61), G: 2000, seed: 60, nde: 100 });
add('2000 genes by 60 samples, moderated with trend, each pair', big, { trend: true, contrasts: allPairs(L3) });
add('2000 genes by 60 samples, Wilcoxon', big, { method: 'wilcoxon', contrasts: [pair('A', 'B')] });
const wideMiss = make({ cls: shuffled(labels([['A', 15], ['B', 20], ['C', 25]]), 62), G: 1000, seed: 63, nde: 60 });
const rw = rng(64); for (const g of featuresOf(wideMiss)) wideMiss[g] = wideMiss[g].map((v) => (rw() < 0.02 ? null : v));
add('1000 genes with 2 percent missing (hundreds of missingness patterns), moderated', wideMiss, { trend: true, contrasts: [pair('A', 'C')] });

// ---- 10. errors --------------------------------------------------------------------------------------------------------------------
const small = make({ cls: labels([['A', 6], ['B', 6]]), G: 10, seed: 70, extra: { batch: [...Array(6).fill('x'), ...Array(6).fill('y')], lonely: Array(12).fill('q'), age: Array(12).fill(40) } });
add('error: a batch confounded with the class', small, { blocks: ['batch'], contrasts: [pair('A', 'B')], error: true });
add('error: a block factor with one level', small, { blocks: ['lonely'], contrasts: [pair('A', 'B')], error: true });
add('error: a constant covariate', small, { covariates: ['age'], contrasts: [pair('A', 'B')], error: true });
add('error: a contrast naming an unknown level', small, { contrasts: [{ name: 'Z - A', weights: { Z: 1, A: -1 } }], error: true });
add('error: contrast weights that do not sum to zero', small, { contrasts: [{ name: 'B', weights: { B: 1 } }], error: true });
add('error: a contrast with every weight zero', small, { contrasts: [{ name: 'none', weights: { A: 0, B: 0 } }], error: true });
add('error: Welch needs weights of both signs', small, { method: 'welch', contrasts: [{ name: 'zero', weights: { A: 0, B: 0 } }], error: true });
add('error: only one class level', make({ cls: Array(10).fill('A'), G: 5, seed: 71 }), { contrasts: [{ name: 'x', weights: { A: 1 } }], error: true });
add('error: more columns than rows', make({ cls: ['A', 'A', 'B', 'B'], G: 5, seed: 72, extra: { age: [1, 2, 3, 5], b: ['u', 'v', 'u', 'w'] } }), { covariates: ['age'], blocks: ['b'], contrasts: [pair('A', 'B')], error: true });
add('error: no contrast', small, { contrasts: [], error: true });
add('error: unknown method', small, { method: 'deseq', contrasts: [pair('A', 'B')], error: true });
add('error: unknown FDR rule', small, { fdr_method: 'storey', contrasts: [pair('A', 'B')], error: true });
