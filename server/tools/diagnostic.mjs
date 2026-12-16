import { z } from 'zod';

const sig = (v, d = 4) => (v == null || Number.isNaN(v) ? 'NA' : Number(v.toPrecision(d)).toString());
const pTxt = (p) => (p == null ? 'NA' : p < 0.0001 ? '<.0001' : p.toFixed(4));
const ci = (m, d = 3) => (m && m.lower != null && m.upper != null ? ` (${sig(m.lower, d)} to ${sig(m.upper, d)})` : '');
const est = (m, d = 3) => (m && m.estimate != null ? `${sig(m.estimate, d)}${ci(m, d)}` : 'NA');
const names = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);

function curveText(c, r, spec) {
  const dirTxt = r.direction === 'lower' ? '<=' : '>=';
  const m = c.at_cutoff;
  const how = c.cutoff_source === 'given' ? 'chosen cutoff' : c.cutoff_source === 'youden' ? 'Youden-optimal cutoff' : 'closest-to-(0,1) cutoff';
  let t = `${c.id}: AUC ${sig(c.auc, 4)}`;
  if (spec.ci_auc !== false && c.auc_lower != null) t += ` (95% CI ${sig(c.auc_lower, 4)} to ${sig(c.auc_upper, 4)}, DeLong)`;
  t += `, n ${c.n} (${c.n_pos} positive, ${c.n_neg} negative). At the ${how} ${sig(c.cutoff, 6)} (positive when ${c.score} ${dirTxt} cutoff): ` +
    `TP ${m.confusion.tp}, FP ${m.confusion.fp}, FN ${m.confusion.fn}, TN ${m.confusion.tn}; ` +
    `sensitivity ${est(m.sensitivity)}, specificity ${est(m.specificity)}, PPV ${est(m.ppv)}, NPV ${est(m.npv)}, accuracy ${sig(m.accuracy.estimate, 3)}`;
  t += `, balanced accuracy ${sig(m.balanced_accuracy.estimate, 3)}, F1 ${sig(m.f1.estimate, 3)}`;
  if (spec.likelihood_ratios !== false) t += `; LR+ ${est(m.plr)}, LR- ${est(m.nlr)}, diagnostic odds ratio ${est(m.dor)}`;
  if (m.ppv_prevalence) t += `; at prevalence ${sig(m.prevalence, 3)}: PPV ${est(m.ppv_prevalence)}, NPV ${est(m.npv_prevalence)}`;
  return t + '.';
}

function predictedText(p, r, spec) {
  let t = `Predicted ${p.name} vs ${r.truth}: TP ${p.confusion.tp}, FP ${p.confusion.fp}, FN ${p.confusion.fn}, TN ${p.confusion.tn}; sensitivity ${est(p.sensitivity)}, specificity ${est(p.specificity)}, PPV ${est(p.ppv)}, NPV ${est(p.npv)}, accuracy ${sig(p.accuracy.estimate, 3)}`;
  if (spec.likelihood_ratios !== false) t += `; LR+ ${est(p.plr)}, LR- ${est(p.nlr)}`;
  if (spec.kappa !== false && p.kappa) t += `; Cohen's kappa ${sig(p.kappa.kappa, 4)} (SE ${sig(p.kappa.se, 3)}, 95% CI ${sig(p.kappa.lower, 3)} to ${sig(p.kappa.upper, 3)}, Prob>|z| ${pTxt(p.kappa.prob)})`;
  return t + '.';
}

// A tiny seeded generator for the self-checks that need synthetic data.
function seeded(seed) { return () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function gauss(r) { const u = r() || 1e-12, v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }

// Values near the limits of double precision overflow or underflow in sums of squares and in axis arithmetic: say so.
function checkMagnitude(ds, names) {
  for (const n of names) {
    const v = ds.columns[n]; if (!v || ds.meta.find((c) => c.name === n)?.type !== 'continuous') continue;
    let mx = 0, mn = Infinity;
    for (const x of v) { if (typeof x !== 'number' || !Number.isFinite(x) || x === 0) continue; const a = Math.abs(x); if (a > mx) mx = a; if (a < mn) mn = a; }
    if (mx > 1e100 || mn < 1e-100) throw new Error(`'${n}' holds values beyond 1e100 or below 1e-100 in size; rescale the column (for example divide by a constant in a formula column) before analyzing it`);
  }
}

export default {
  name: 'diagnostic',
  title: 'Diagnostic Test',
  description: 'Diagnostic test performance and classifier evaluation, with the ROC Curve plus the clinical ' +
    'chemistry tables: for a two-level truth column and one or more continuous score columns it draws the ROC curve of each score ' +
    '(overlaid), the AUC with a DeLong 95% interval, DeLong\'s test for two correlated AUCs, the Youden-optimal cutoff (or the ' +
    'closest-to-(0,1) cutoff, or a cutoff you give), and at the cutoff the confusion matrix, sensitivity, specificity, PPV, NPV, ' +
    'accuracy, balanced accuracy, F1, positive and negative likelihood ratios and the diagnostic odds ratio with 95% intervals ' +
    '(Wilson or Clopper-Pearson for proportions), PPV and NPV at another prevalence, and the whole cutoff table. A nominal `predicted` ' +
    'column (a call already made, with no score) gives the confusion matrix, the same proportions, Cohen\'s kappa with its standard ' +
    'error and McNemar\'s test when two predicted columns are given. A score that is a probability can add a calibration plot by ' +
    'deciles with the Hosmer-Lemeshow test. `by` draws a curve per level of a nominal column. Use it for sensitivity, specificity, ' +
    'ROC, AUC, cutoff selection, agreement and kappa, and evaluating a classifier. Rows with a missing value in any used column ' +
    'are dropped together. Call after load_table.',
  ext: '.sldiag',
  mime: 'application/x-stemleaf-diagnostic',
  ui: 'diagnostic.html',
  promptHint: 'Open a diagnostic test report with the diagnostic tool (dataset="ds_1", truth="status", score=["score_a","score_b"], filename="roc"); the frame has the ROC plot with a draggable cutoff.',
  contextNumbers: ['auc', 'sensitivity', 'specificity'],
  input: {
    truth: z.string().max(80).optional().describe('Truth column: nominal, two levels (the true class). Left out, the first two-level column is used, with the first continuous column as the score.'),
    positive: z.string().max(80).optional().describe('The positive level of truth (default: the second level in sorted order)'),
    score: z.union([z.string().max(80), z.array(z.string().max(80)).max(8)]).optional().describe('One or more continuous score columns; one ROC curve each, overlaid'),
    predicted: z.union([z.string().max(80), z.array(z.string().max(80)).max(2)]).optional().describe('Nominal column(s) holding a prediction already made (levels must be levels of truth); gives a confusion matrix and kappa without a score; two columns are compared with McNemar'),
    direction: z.enum(['higher', 'lower']).optional().describe('higher (default): a higher score means positive; lower: a lower score means positive'),
    prevalence: z.number().gt(0).lt(1).optional().describe('Prevalence for PPV and NPV other than the sample\'s (0 to 1, exclusive)'),
    cutoff: z.number().optional().describe('A chosen threshold for the first score (positive when score >= cutoff, or <= when direction is lower); default the Youden-optimal'),
    by: z.string().max(80).optional().describe('Nominal column: one curve per level in addition to the overall one (at most 12 levels)'),
    youden: z.boolean().optional().describe('true (default): the default cutoff is the Youden-optimal one (sensitivity + specificity - 1); false: the point closest to (0, 1)'),
    ci_auc: z.boolean().optional().describe('Show the DeLong 95% interval of the AUC (default true)'),
    ci_binomial: z.enum(['wilson', 'clopper_pearson']).optional().describe('Interval for sensitivity, specificity, PPV, NPV and accuracy (default wilson)'),
    compare_curves: z.boolean().optional().describe('DeLong test between every two scores (default true when there are two or more scores)'),
    calibration: z.boolean().optional().describe('The score(s) are probabilities of the positive level: calibration by deciles with the Hosmer-Lemeshow test'),
    kappa: z.boolean().optional().describe('Cohen\'s kappa for a predicted column (default true)'),
    likelihood_ratios: z.boolean().optional().describe('Positive and negative likelihood ratios and the diagnostic odds ratio (default true)'),
  },
  async run(spec, ctx) {
    const { ds } = ctx;
    // Opened with no columns (the Select Columns launch): the first two-level column is the truth, the first
    // continuous column the score, so the tile always has something to show; the frame's launcher changes them.
    const levelsOf = (n) => new Set(ds.columns[n].filter((v) => v != null && v !== '')).size;
    if (!spec.truth) {
      const t = ds.meta.find((m) => m.type !== 'continuous' && levelsOf(m.name) === 2) ?? ds.meta.find((m) => levelsOf(m.name) === 2);
      if (!t) throw new Error('truth (the nominal column with the true class, two levels) is required, and no column here has exactly two levels');
      spec = { ...spec, truth: t.name };
    }
    const scores = names(spec.score), preds = names(spec.predicted);
    if (!scores.length && !preds.length) {
      const s = ds.meta.find((m) => m.type === 'continuous' && m.name !== spec.truth && m.name !== spec.by);
      if (!s) throw new Error('give at least one score column (continuous) or a predicted column (nominal)');
      scores.push(s.name); spec = { ...spec, score: scores.length === 1 ? s.name : scores };
    }
    const meta = (n) => {
      const m = ds.meta.find((c) => c.name === n);
      if (!m) throw new Error(`unknown column '${n}'; columns are: ${ds.names.join(', ')}`);
      return m;
    };
    meta(spec.truth); if (spec.by) meta(spec.by);
    for (const s of scores) {
      if (meta(s).type !== 'continuous') throw new Error(`score '${s}' is a nominal column; a score must be numeric (pass a nominal column as predicted instead)`);
      if (s === spec.truth) throw new Error('truth cannot also be a score');
    }
    for (const p of preds) meta(p);
    if (spec.by && (spec.by === spec.truth || scores.includes(spec.by))) throw new Error('by must be a different column from truth and the scores');
    const used = [...new Set([spec.truth, ...scores, ...preds, ...(spec.by ? [spec.by] : [])])];
    const args = {
      truth: spec.truth, positive: spec.positive, scores, predicted: preds, by: spec.by, direction: spec.direction ?? 'higher',
      prevalence: spec.prevalence, cutoff: spec.cutoff, youden: spec.youden !== false, ci_method: spec.ci_binomial ?? 'wilson',
      compare: spec.compare_curves !== false && scores.length >= 2, calibration: !!spec.calibration,
    };
    checkMagnitude(ds, used);
    const r = await ctx.runR('diagnostic', ctx.columnsOf(ds, used), args);
    if (r.error) throw new Error(r.error);
    const parts = [`Diagnostic test: truth ${r.truth} (positive ${r.positive}, negative ${r.negative}), n ${r.n} (${r.n_pos} positive, ${r.n_neg} negative; sample prevalence ${sig(r.sample_prevalence, 3)})` +
      `${r.n_dropped ? `, ${r.n_dropped} rows dropped for missing values` : ''}${r.by ? `, by ${r.by}` : ''}. Direction: ${r.direction === 'lower' ? 'a lower score is positive' : 'a higher score is positive'}; intervals ${r.ci_method === 'clopper_pearson' ? 'Clopper-Pearson' : 'Wilson'}.`];
    for (const c of r.curves) parts.push(curveText(c, r, spec));
    for (const s of r.skipped || []) parts.push(`Skipped ${s.id}: ${s.reason}.`);
    for (const k of r.comparisons || []) {
      parts.push(`DeLong test${k.group ? ` (${r.by} = ${k.group})` : ''}, ${k.a} vs ${k.b}: AUC ${sig(k.auc_a, 4)} vs ${sig(k.auc_b, 4)}, difference ${sig(k.difference, 4)} (95% CI ${sig(k.lower, 3)} to ${sig(k.upper, 3)}), z ${sig(k.z, 4)}, Prob>|z| ${pTxt(k.prob)}.`);
    }
    for (const p of r.predicted || []) parts.push(predictedText(p, r, spec));
    if (r.mcnemar) {
      const q = (x) => `b ${x.b}, c ${x.c}, ChiSquare ${sig(x.chisq, 4)}, Prob>ChiSq ${pTxt(x.prob)}`;
      parts.push(`McNemar (${r.mcnemar.a} vs ${r.mcnemar.b}): accuracy ${q(r.mcnemar.accuracy)}; among positives ${q(r.mcnemar.sensitivity)}; among negatives ${q(r.mcnemar.specificity)}.`);
    }
    for (const c of r.calibration || []) {
      parts.push(c.error ? `Calibration of ${c.score}: ${c.error}.` : `Calibration of ${c.score}: ${c.groups.length} groups, Hosmer-Lemeshow ChiSquare ${sig(c.hosmer_lemeshow.chisq, 4)}, DF ${c.hosmer_lemeshow.df}, Prob>ChiSq ${pTxt(c.hosmer_lemeshow.prob)}; Brier score ${sig(c.brier, 4)}.`);
    }
    if (ds.filtered) parts.push(`Data Filter: ${ds.nrow} of ${ds.nrow_total} rows used.`);
    return { text: parts.join(' '), spec, structuredContent: { ...r, columns: ds.meta.map((m) => ({ name: m.name, type: m.type })) } };
  },
  async checks(call, ctx) {
    const out = [];
    const ok = (label, cond, detail) => out.push({ label, ok: !!cond, detail });
    const T = (r) => r.content?.[0]?.text ?? '';
    const tol = (a, b, e = 1e-9) => Math.abs(a - b) <= e * Math.max(1, Math.abs(a), Math.abs(b));

    const a = await call({ dataset: ctx.dataset2, filename: 'chk_diag', truth: 'qc', score: 'gene_a' });
    const A = a.structuredContent ?? {}, c0 = A.curves?.[0];
    ok('diagnostic on measures (qc by gene_a) returns one curve, AUC with a DeLong interval and the cutoff table', A.curves?.length === 1 && c0?.auc > 0 && c0.auc < 1 && c0.auc_lower <= c0.auc && c0.auc <= c0.auc_upper && c0.roc?.thr?.length === c0.roc?.tpr?.length && c0.roc.tpr.length > 20, `AUC ${c0?.auc?.toFixed(4)}`);
    ok('diagnostic text carries AUC with its interval, the cutoff and sensitivity, specificity, PPV and NPV', /AUC/.test(T(a)) && /95% CI/.test(T(a)) && /sensitivity/.test(T(a)) && /specificity/.test(T(a)) && /PPV/.test(T(a)) && /NPV/.test(T(a)) && /cutoff/.test(T(a)), T(a).slice(0, 90));
    // AUC from the trapezoids equals the Mann-Whitney statistic computed from the per-row data
    const rows = A.rows ?? {}; const s = rows.scores?.gene_a ?? [], y = rows.truth ?? [];
    let u = 0, mm = 0, nn = 0; for (let i = 0; i < s.length; i++) if (y[i] === 1) { mm++; for (let j = 0; j < s.length; j++) if (y[j] === 0) u += s[i] > s[j] ? 1 : s[i] === s[j] ? 0.5 : 0; }
    for (let j = 0; j < y.length; j++) if (y[j] === 0) nn++;
    ok('diagnostic AUC by the trapezoidal rule equals the Mann-Whitney statistic', tol(c0?.auc, u / (mm * nn)), `${c0?.auc?.toFixed(6)} vs ${(u / (mm * nn)).toFixed(6)}`);
    const m0 = c0?.at_cutoff;
    ok('diagnostic default cutoff is the Youden-optimal one and the confusion matrix adds up to n', c0?.cutoff_source === 'youden' && c0.cutoff === c0.youden.threshold && m0.confusion.tp + m0.confusion.fp + m0.confusion.fn + m0.confusion.tn === A.n && tol(m0.sensitivity.estimate, m0.confusion.tp / (m0.confusion.tp + m0.confusion.fn)) && tol(c0.youden.youden, m0.sensitivity.estimate + m0.specificity.estimate - 1), `cutoff ${c0?.cutoff}`);

    const two = await call({ dataset: ctx.dataset2, filename: 'chk_diag', truth: 'qc', score: ['gene_a', 'score'] });
    const W = two.structuredContent ?? {}, k = W.comparisons?.[0];
    ok('diagnostic with two scores overlays two curves and runs DeLong\'s test (z has the sign of the AUC difference, p in [0, 1])', W.curves?.length === 2 && W.comparisons?.length === 1 && Math.sign(k.z) === Math.sign(k.difference) && k.prob >= 0 && k.prob <= 1 && tol(k.difference, k.auc_a - k.auc_b) && /DeLong test/.test(T(two)), k ? `z ${k.z?.toFixed(3)}, p ${k.prob?.toFixed(4)}` : 'no comparison');

    const g = await call({ dataset: ctx.dataset2, filename: 'chk_diag', truth: 'qc', score: 'gene_a', cutoff: 8.5 });
    const G = g.structuredContent?.curves?.[0], gr = g.structuredContent?.rows;
    const rec = { tp: 0, fp: 0, fn: 0, tn: 0 }; (gr?.scores?.gene_a ?? []).forEach((v, i) => { const pp = v >= 8.5; rec[pp ? (gr.truth[i] ? 'tp' : 'fp') : (gr.truth[i] ? 'fn' : 'tn')]++; });
    ok('diagnostic with a given cutoff (8.5) uses it and its confusion matrix matches a recount of the rows', G?.cutoff === 8.5 && G.cutoff_source === 'given' && G.at_cutoff.confusion.tp === rec.tp && G.at_cutoff.confusion.fp === rec.fp && G.at_cutoff.confusion.fn === rec.fn && G.at_cutoff.confusion.tn === rec.tn, JSON.stringify(rec));

    const lo = await call({ dataset: ctx.dataset2, filename: 'chk_diag', truth: 'qc', score: 'gene_a', cutoff: 8.5, prevalence: 0.02 });
    const hi = await call({ dataset: ctx.dataset2, filename: 'chk_diag', truth: 'qc', score: 'gene_a', cutoff: 8.5, prevalence: 0.6 });
    const pl = lo.structuredContent?.curves?.[0]?.at_cutoff, ph = hi.structuredContent?.curves?.[0]?.at_cutoff;
    ok('diagnostic prevalence changes PPV and NPV in the right direction and leaves sensitivity and specificity alone', pl?.ppv_prevalence?.estimate < ph?.ppv_prevalence?.estimate && pl?.npv_prevalence?.estimate > ph?.npv_prevalence?.estimate && tol(pl.sensitivity.estimate, ph.sensitivity.estimate) && /at prevalence 0.02/.test(T(lo)), `PPV ${pl?.ppv_prevalence?.estimate?.toFixed(3)} -> ${ph?.ppv_prevalence?.estimate?.toFixed(3)}`);

    const rev = await call({ dataset: ctx.dataset2, filename: 'chk_diag', truth: 'qc', score: 'gene_a', direction: 'lower' });
    ok('diagnostic with direction lower gives AUC = 1 - AUC (higher)', tol(rev.structuredContent?.curves?.[0]?.auc, 1 - c0.auc), `${rev.structuredContent?.curves?.[0]?.auc?.toFixed(4)} + ${c0.auc.toFixed(4)}`);

    const cp = await call({ dataset: ctx.dataset2, filename: 'chk_diag', truth: 'qc', score: 'gene_a', cutoff: 8.5, ci_binomial: 'clopper_pearson' });
    const cm = cp.structuredContent?.curves?.[0]?.at_cutoff?.sensitivity;
    ok('diagnostic Clopper-Pearson interval for sensitivity is at least as wide as the Wilson one and both contain the estimate', cm && cm.lower <= G.at_cutoff.sensitivity.lower + 1e-12 && cm.upper >= G.at_cutoff.sensitivity.upper - 1e-12 && cm.lower <= cm.estimate && cm.estimate <= cm.upper && /Clopper-Pearson/.test(T(cp)), `${cm?.lower?.toFixed(3)} to ${cm?.upper?.toFixed(3)}`);

    // perfect separation: a small table in which every F is shorter than every M
    const sepT = await ctx.loadTable('sex,height\nF,130\nF,131\nF,133\nM,135\nM,136\nM,139\n', 'separated');
    const pf = await call({ dataset: sepT.id, filename: 'chk_diag', truth: 'sex', score: 'height' });
    const P = pf.structuredContent?.curves?.[0];
    ok('diagnostic on perfectly separated data gives AUC 1 with a zero-width interval and perfect sensitivity and specificity', P?.auc === 1 && P.auc_lower === 1 && P.auc_upper === 1 && P.at_cutoff.sensitivity.estimate === 1 && P.at_cutoff.specificity.estimate === 1 && /AUC/.test(T(pf)), `n ${pf.structuredContent?.n}`);

    const rnd = await call({ dataset: ctx.dataset2, filename: 'chk_diag', truth: 'qc', score: 'gene_d' });
    const R0 = rnd.structuredContent?.curves?.[0];
    ok('diagnostic on an uninformative score (qc by gene_d) gives AUC near 0.5 with an interval that covers 0.5', R0 && Math.abs(R0.auc - 0.5) < 0.1 && R0.auc_lower < 0.5 && R0.auc_upper > 0.5, `AUC ${R0?.auc?.toFixed(3)}`);

    // synthetic data through the module's own run() and R, for what the two test tables cannot make: seeded normals, missing values, probabilities
    try {
      const { runR } = await import('../lib/r.mjs');
      const mk = (cols) => ({ names: Object.keys(cols), columns: cols, nrow: Object.values(cols)[0].length, meta: Object.entries(cols).map(([name, v]) => ({ name, type: v.every((x) => x == null || typeof x === 'number') ? 'continuous' : 'nominal' })) });
      const columnsOf = (d, ns) => Object.fromEntries(ns.map((n) => [n, d.columns[n]]));
      const go = (cols, spec) => this.run({ dataset: 'synthetic', ...spec }, { ds: mk(cols), runR, columnsOf });
      const rg = seeded(2026), N = 300;
      const truth = Array.from({ length: N }, (_, i) => (i < N / 2 ? 'neg' : 'pos'));
      const perfect = await go({ t: truth, s: truth.map((v) => (v === 'pos' ? 10 : 0) + rg()) }, { truth: 't', score: 's' });
      ok('diagnostic synthetic perfect separation gives AUC exactly 1 and a sensitivity and specificity of 1', perfect.structuredContent.curves[0].auc === 1 && perfect.structuredContent.curves[0].at_cutoff.sensitivity.estimate === 1);
      const random = await go({ t: truth, s: truth.map(() => gauss(rg)) }, { truth: 't', score: 's' });
      const rc = random.structuredContent.curves[0];
      ok('diagnostic synthetic random scores give AUC about 0.5 with an interval covering 0.5', Math.abs(rc.auc - 0.5) < 0.08 && rc.auc_lower < 0.5 && rc.auc_upper > 0.5, `AUC ${rc.auc.toFixed(3)}, CI ${rc.auc_lower.toFixed(3)} to ${rc.auc_upper.toFixed(3)}`);
      const shifted = await go({ t: truth, s: truth.map((v) => gauss(rg) + (v === 'pos' ? 1 : 0)) }, { truth: 't', score: 's' });
      ok('diagnostic synthetic binormal scores (shift 1) give AUC near the theoretical 0.76', Math.abs(shifted.structuredContent.curves[0].auc - 0.7602) < 0.06, `AUC ${shifted.structuredContent.curves[0].auc.toFixed(3)}`);
      const withNA = await go({ t: truth.map((v, i) => (i % 25 === 0 ? null : v)), a: truth.map((v) => gauss(rg) + (v === 'pos' ? 1 : 0)).map((v, i) => (i % 20 === 3 ? null : v)), b: truth.map((v) => gauss(rg) + (v === 'pos' ? 0.5 : 0)) }, { truth: 't', score: ['a', 'b'] });
      const nd = withNA.structuredContent;
      const expectDropped = Array.from({ length: N }, (_, i) => i).filter((i) => i % 25 === 0 || i % 20 === 3).length;
      ok('diagnostic drops rows with a missing truth or score together, reports how many, and keeps the row positions for linking', nd.n_dropped === expectDropped && nd.n === N - expectDropped && nd.rows.i.length === nd.n && nd.rows.i.every((v, i, arr) => i === 0 || v > arr[i - 1]) && /rows dropped for missing values/.test(withNA.text), `dropped ${nd.n_dropped}`);
      const probs = Array.from({ length: 400 }, () => rg());
      const cal = await go({ t: probs.map((p) => (rg() < p ? 'yes' : 'no')), p: probs }, { truth: 't', score: 'p', calibration: true });
      const hl = cal.structuredContent.calibration[0];
      ok('diagnostic calibration of a calibrated probability score has 10 groups, df 8 and a Hosmer-Lemeshow test that does not reject', hl.groups.length === 10 && hl.hosmer_lemeshow.df === 8 && hl.hosmer_lemeshow.prob > 0.01 && /Hosmer-Lemeshow/.test(cal.text), `ChiSquare ${hl.hosmer_lemeshow.chisq.toFixed(2)}, p ${hl.hosmer_lemeshow.prob.toFixed(3)}`);
      const pk = await go({ t: truth, p: truth.map((v, i) => (i % 10 === 0 ? (v === 'pos' ? 'neg' : 'pos') : v)) }, { truth: 't', predicted: 'p' });
      const kp = pk.structuredContent.predicted[0].kappa;
      ok('diagnostic synthetic prediction with 10% errors has kappa 0.8, a positive SE and an interval around it', tol(kp.kappa, 0.8, 1e-9) && kp.se > 0 && kp.lower < 0.8 && kp.upper > 0.8 && /Cohen's kappa/.test(pk.text), `kappa ${kp.kappa.toFixed(3)}, SE ${kp.se.toFixed(4)}`);
    } catch (e) { ok('diagnostic synthetic-data checks ran', false, e.message); }

    const pr = await call({ dataset: ctx.dataset2, filename: 'chk_diag', truth: 'qc', predicted: 'qc' });
    const Pk = pr.structuredContent?.predicted?.[0];
    ok('diagnostic predicted column (qc against itself) gives a perfect confusion matrix and kappa 1 with SE 0, and needs no score', Pk?.kappa?.kappa === 1 && Pk.kappa.se === 0 && Pk.accuracy.estimate === 1 && pr.structuredContent.curves.length === 0, T(pr).slice(0, 80));
    const bg = await call({ dataset: ctx.dataset2, filename: 'chk_diag', truth: 'qc', score: 'gene_a', by: 'group' });
    const B = bg.structuredContent;
    ok('diagnostic by group adds one curve per level (overall plus three) and the group sizes add up', B?.curves?.length === 4 && B.curves.slice(1).reduce((t, c) => t + c.n, 0) === B.n && B.group_levels?.length === 3 && B.rows?.group?.length === B.n, B?.curves?.map((c) => c.n).join(','));
    const f1 = await call({ dataset: ctx.dataset2, filename: 'chk_diag', truth: 'qc', score: 'gene_a', filter: [{ column: 'group', in: ['ctrl'] }] });
    ok('diagnostic filter on group keeps 40 of 120 rows and says so', f1.structuredContent?.n === 40 && f1.structuredContent?._nrow_total === 120 && /40 of 120 rows/.test(T(f1)), `n ${f1.structuredContent?.n}`);
    const e1 = await call({ dataset: ctx.dataset2, filename: 'chk_diag', truth: 'qc', score: 'gene_a', filter: [{ column: 'qc', in: ['pass'] }] });
    ok('diagnostic with only one truth level left errors saying a diagnostic evaluation needs two', e1.isError === true && /only one level/.test(T(e1)), T(e1).slice(0, 80));
    const e2 = await call({ dataset: ctx.dataset2, filename: 'chk_diag', truth: 'qc', score: 'group' });
    ok('diagnostic with a nominal score errors and points to the predicted column', e2.isError === true && /nominal/.test(T(e2)) && /predicted/.test(T(e2)), T(e2).slice(0, 90));
    const e3 = await call({ dataset: ctx.dataset2, filename: 'chk_diag', truth: 'group', score: 'gene_a' });
    ok('diagnostic with a three-level truth errors', e3.isError === true && /3 levels/.test(T(e3)), T(e3).slice(0, 80));
    const e4 = await call({ dataset: ctx.dataset, filename: 'chk_diag' });
    ok('diagnostic opened with no columns picks the first two-level column as truth and the first continuous column as score', e4.isError !== true && e4.structuredContent?.truth === 'sex' && e4.structuredContent?.scores?.[0] === 'age' && e4.structuredContent?._spec?.truth === 'sex', T(e4).slice(0, 80));
    return out;
  },
};
