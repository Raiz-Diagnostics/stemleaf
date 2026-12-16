import { z } from 'zod';

const MAX_LEVELS = 60;
const MAX_TERMS = 80;
const sig = (v, d = 6) => (v == null || Number.isNaN(v) ? 'NA' : Number(v.toPrecision(d)).toString());
const pTxt = (p) => (p == null ? 'NA' : p < 0.0001 ? '<.0001' : p.toFixed(4));
const NESTED = /\[|\]|&/;

// ---- effect notation: "A", "B", "A*B", "A*A" (quadratic); macros full_factorial and response_surface ----
const termKey = (t) => [...t].sort().join('\u0001');
function combos(items, k) {
  const out = [];
  const go = (start, cur) => { if (cur.length === k) { out.push(cur.slice()); return; } for (let i = start; i < items.length; i++) { cur.push(items[i]); go(i + 1, cur); cur.pop(); } };
  go(0, []);
  return out;
}
function macroTerms(m, isCont) {
  const kind = String(m.type ?? m.macro ?? '').toLowerCase().replace(/[\s-]+/g, '_');
  const f = (m.factors ?? []).map(String);
  if (f.length < 1) throw new Error(`macro ${kind || '?'} needs a list of factors`);
  if (kind === 'full_factorial') {
    const d = Math.min(Math.max(Math.round(m.degree ?? 2), 1), f.length);
    const out = [];
    for (let k = 1; k <= d; k++) for (const c of combos(f, k)) out.push(c);
    return out;
  }
  if (kind === 'response_surface') {
    const out = f.map((x) => [x]);
    for (const c of combos(f, 2)) out.push(c);
    for (const x of f) if (isCont(x)) out.push([x, x]);
    return out;
  }
  throw new Error(`unknown macro '${m.type ?? m.macro}'; use full_factorial or response_surface`);
}

function levelCount(ds, name) { return new Set(ds.columns[name].filter((v) => v != null)).size; }

/** Y columns, effect terms, column types and the personality for a spec; defaults when nothing is named. */
function resolveModel(spec, ds) {
  const meta = (n) => {
    const m = ds.meta.find((c) => c.name === n);
    if (!m) throw new Error(`unknown column '${n}'; columns are: ${ds.names.join(', ')}`);
    return m;
  };
  const nominalSet = new Set(spec.nominal ?? []);
  const isCont = (n) => meta(n).type === 'continuous' && !nominalSet.has(n);
  let ys = spec.y == null ? [] : [].concat(spec.y).map(String);
  let note = '';
  let effects = (spec.effects ?? []).map(String);
  const macros = spec.macros ?? [];
  if (!ys.length) {
    const c = ds.meta.filter((m) => m.type === 'continuous');
    if (!c.length) throw new Error('y (the response column) is required; this table has no continuous column');
    ys = [c[c.length - 1].name];
    note = `No y was given, so the last continuous column '${ys[0]}' is the response`;
  }
  const yset = new Set(ys);
  if (yset.size !== ys.length) throw new Error('a Y column is listed twice');
  for (const y of ys) meta(y);
  if (!effects.length && !macros.length) {
    const cand = ds.meta.filter((m) => !yset.has(m.name) && m.name !== spec.weight && m.name !== spec.freq && (nominalSet.has(m.name) || m.type === 'continuous' ? true : levelCount(ds, m.name) <= Math.min(MAX_LEVELS, 12)));
    effects = cand.slice(0, 6).map((m) => m.name);
    if (!effects.length) throw new Error('effects is required: name the model terms, for example ["A", "B", "A*B"]');
    note += `${note ? '; ' : 'No effects were given, so '}${note ? 'the other columns' : 'the columns'} ${effects.join(', ')} enter as main effects`;
  }
  const terms = []; const seen = new Set();
  const addTerm = (t) => { const k = termKey(t); if (!seen.has(k)) { seen.add(k); terms.push(t); } };
  for (const e of effects) {
    const s = e.trim();
    if (!s) continue;
    if (ds.names.includes(s)) { addTerm([s]); continue; }
    if (NESTED.test(s)) throw new Error(`The effect '${s}' uses nesting or a macro tag; nested effects such as A[B] and the &RS and &Random tags are out of scope. Use main effects, crossed terms like A*B and quadratics like A*A (or the macros argument)`);
    const parts = s.split('*').map((x) => x.trim());
    if (parts.some((x) => !x)) throw new Error(`cannot read the effect '${s}'; write terms like "A", "A*B" or "A*A"`);
    for (const p of parts) if (!ds.names.includes(p)) throw new Error(`unknown column '${p}' in the effect '${s}'; columns are: ${ds.names.join(', ')}`);
    addTerm(parts);
  }
  for (const m of macros) {
    for (const f of m.factors ?? []) if (!ds.names.includes(f)) throw new Error(`unknown column '${f}' in the macro; columns are: ${ds.names.join(', ')}`);
    for (const t of macroTerms(m, isCont)) addTerm(t);
  }
  if (!terms.length) throw new Error('effects is required: name the model terms, for example ["A", "B", "A*B"]');
  if (terms.length > MAX_TERMS) throw new Error(`more than ${MAX_TERMS} model terms; drop some effects`);
  const facs = []; for (const t of terms) for (const f of t) if (!facs.includes(f)) facs.push(f);
  for (const f of facs) {
    if (yset.has(f)) throw new Error(`'${f}' is both a response and an effect`);
    if (f === spec.weight || f === spec.freq) throw new Error(`'${f}' is the ${f === spec.weight ? 'weight' : 'freq'} column and cannot also be an effect`);
    if (!isCont(f) && levelCount(ds, f) > MAX_LEVELS) throw new Error(`'${f}' has more than ${MAX_LEVELS} distinct levels; pick a column with fewer levels`);
  }
  for (const [role, c] of [['weight', spec.weight], ['freq', spec.freq]]) if (c) { if (meta(c).type !== 'continuous') throw new Error(`the ${role} column '${c}' must be numeric`); if (yset.has(c)) throw new Error(`the ${role} column cannot be a Y`); }
  const contY = ys.filter(isCont); const nomY = ys.filter((y) => !isCont(y));
  if (contY.length && nomY.length) throw new Error(`Y columns of different types: ${contY.join(', ')} are continuous and ${nomY.join(', ')} nominal; run the continuous and the nominal Y columns in separate calls`);
  const types = {};
  for (const f of [...facs]) types[f] = isCont(f) ? 'continuous' : 'nominal';
  return { ys, terms, types, facs, personality: nomY.length ? 'logistic' : 'ls', note };
}

function lsText(r, spec) {
  const s = r.summary_of_fit, a = r.anova[0];
  const parts = [`Fit Model (Standard Least Squares): ${r.y} by ${r.effects}. Observations ${sig(s.observations, 8)}. RSquare ${sig(s.rsquare, 5)}, RSquare Adj ${sig(s.rsquare_adj, 5)}, RMSE ${sig(s.rmse, 5)}, Mean of Response ${sig(s.mean_response, 6)}. Analysis of Variance: F Ratio ${sig(a.f_ratio, 5)}, DF ${a.df}, Prob > F ${pTxt(a.prob_f)}.`];
  if (r.exact_fit && r.note) parts.push(r.note);
  if (spec.effect_tests !== false) {
    parts.push('Effect Tests (term, DF, F Ratio, Prob > F): ' + r.effect_tests.map((e) => (e.df === 0 ? `${e.term} (not estimable, ${e.lost_dfs} lost DF)` : `${e.term} ${e.df}${e.lost_dfs ? ` (${e.lost_dfs} lost)` : ''}, ${sig(e.f_ratio, 4)}, ${pTxt(e.prob_f)}`)).join('; ') + '.');
  }
  if (spec.parameter_estimates !== false) {
    const sg = r.parameter_estimates.filter((p) => p.prob_t != null && p.prob_t < 0.05 && p.term !== 'Intercept');
    const intercept = r.parameter_estimates[0];
    parts.push(`Parameter Estimates (coded; nominal effects use sum-to-zero effect coding, continuous effects in crossed or quadratic terms are centered): Intercept ${sig(intercept.estimate, 5)} (SE ${sig(intercept.std_error, 4)}).` +
      (sg.length ? ` Significant at 0.05: ${sg.slice(0, 12).map((p) => `${p.term} ${sig(p.estimate, 5)} (SE ${sig(p.std_error, 4)}, t ${sig(p.t_ratio, 4)}, p ${pTxt(p.prob_t)})`).join('; ')}${sg.length > 12 ? `; and ${sg.length - 12} more` : ''}.` : ' No other estimate is significant at 0.05.'));
  }
  const alias = r.parameter_estimates.filter((p) => p.biased);
  if (alias.length) parts.push(`Singularity: ${alias.map((p) => p.term).join(', ')} ${alias.length > 1 ? 'are' : 'is'} linearly dependent on earlier columns (estimate 0, Biased); the lost degrees of freedom are listed in the Effect Tests.`);
  if (r.lack_of_fit) { const l = r.lack_of_fit.rows[0]; parts.push(`Lack Of Fit: DF ${l.df}, F Ratio ${sig(l.f_ratio, 4)}, Prob > F ${pTxt(l.prob_f)}, Max RSq ${sig(r.lack_of_fit.max_rsq, 4)}.`); }
  if (spec.vif) { const v = r.parameter_estimates.filter((p) => p.vif != null).map((p) => `${p.term} ${sig(p.vif, 4)}`); if (v.length) parts.push(`VIF: ${v.join('; ')}.`); }
  for (const d of r.effect_details ?? []) {
    const t = d.tukey;
    parts.push(`LS Means of ${d.term}: ${d.lsmeans.map((l) => (l.nonest ? `${l.level} Non-est` : `${l.level} ${sig(l.lsmean, 5)} (SE ${sig(l.std_error, 4)})`)).join('; ')}.` +
      (t ? ` Tukey HSD connecting letters (levels not sharing a letter differ): ${t.letters.map((q) => `${q.level} ${q.letters}`).join(', ')}.` : ''));
  }
  return parts.join(' ');
}
function logisticText(r, spec) {
  const w = r.whole_model;
  const parts = [`Fit Model (Nominal Logistic): ${r.y} by ${r.effects}, observations ${sig(r.observations, 8)}. Log odds of ${r.log_odds} (levels ${r.levels.map((l, i) => `${l} n=${r.counts[i]}`).join(', ')}). Whole Model Test: -LogLikelihood difference ${sig(w.neg_loglik_difference, 5)} (full ${sig(w.neg_loglik_full, 6)}, reduced ${sig(w.neg_loglik_reduced, 6)}), ChiSquare ${sig(w.chisq, 5)}, DF ${w.df}, Prob>ChiSq ${pTxt(w.prob)}, RSquare (U) ${sig(w.rsquare_u, 4)}, AICc ${sig(w.aicc, 6)}, BIC ${sig(w.bic, 6)}.`];
  if (spec.effect_tests !== false) parts.push('Effect Likelihood Ratio Tests (term, DF, ChiSquare, Prob>ChiSq): ' + r.effect_tests.map((e) => (e.chisq == null ? `${e.term} (${e.df === 0 ? 'not estimable' : 'not computed'})` : `${e.term} ${e.df}, ${sig(e.chisq, 4)}, ${pTxt(e.prob)}`)).join('; ') + '.');
  if (spec.parameter_estimates !== false) {
    const sg = r.parameter_estimates.filter((p) => p.prob != null && p.prob < 0.05 && p.term !== 'Intercept');
    parts.push(`Parameter Estimates (for log odds of ${r.log_odds}): Intercept ${sig(r.parameter_estimates[0].estimate, 5)}.` + (sg.length ? ` Significant at 0.05: ${sg.slice(0, 12).map((p) => `${p.term} ${sig(p.estimate, 5)} (SE ${sig(p.std_error, 4)}, p ${pTxt(p.prob)})`).join('; ')}.` : ' No other estimate is significant at 0.05.'));
  }
  const c = r.confusion; const wrong = c[0][1] + c[1][0]; const tot = wrong + c[0][0] + c[1][1];
  parts.push(`Classification at probability 0.5: ${wrong} of ${sig(tot, 8)} observations misclassified.`);
  const alias = r.parameter_estimates.filter((p) => p.biased);
  if (alias.length) parts.push(`Singularity: ${alias.map((p) => p.term).join(', ')} ${alias.length > 1 ? 'are' : 'is'} linearly dependent on earlier columns (estimate 0, Biased).`);
  return parts.join(' ');
}
function formulaText(r) {
  const terms = r.parameter_estimates.filter((p) => !p.biased);
  const body = terms.map((p, i) => (i === 0 ? sig(p.estimate, 6) : `${p.estimate < 0 ? '-' : '+'} ${sig(Math.abs(p.estimate), 6)}*${p.term === 'Intercept' ? '1' : p.term}`)).join(' ');
  return r.kind === 'logistic' ? `Probability(${r.y} = ${r.levels[0]}) = 1 / (1 + exp(-(${body})))` : `Predicted ${r.y} = ${body}`;
}

// Values near the limits of double precision overflow or underflow in sums of squares: say so.
function checkMagnitude(ds, names) {
  for (const n of names) {
    const v = ds.columns[n]; if (!v || ds.meta.find((c) => c.name === n)?.type !== 'continuous') continue;
    let mx = 0, mn = Infinity;
    for (const x of v) { if (typeof x !== 'number' || !Number.isFinite(x) || x === 0) continue; const a = Math.abs(x); if (a > mx) mx = a; if (a < mn) mn = a; }
    if (mx > 1e100 || mn < 1e-100) throw new Error(`'${n}' holds values beyond 1e100 or below 1e-100 in size; rescale the column (for example divide by a constant in a formula column) before analyzing it`);
  }
}

export default {
  name: 'fit_model',
  title: 'Fit Model',
  description: 'Fit Model for multiple regression and ANOVA with several factors: Standard Least Squares with any mix of ' +
    'continuous and nominal effects (main effects, interactions such as A*B, quadratics such as A*A, covariates for an ANCOVA), ' +
    'one report per continuous Y; a two-level nominal Y runs the Nominal Logistic personality instead. Use it to ask which factors ' +
    'matter, to get adjusted means (LS means, with Tukey HSD letters for a single nominal effect), to fit a response surface, or to ' +
    'predict. Each report has the Actual by Predicted plot, Summary of Fit, Analysis of Variance, Lack Of Fit (with replicates), ' +
    'Parameter Estimates (coding: nominal effects sum to zero, the last level is minus the sum of the others; a toggle shows every ' +
    'level), Effect Tests (partial sums of squares; linearly dependent columns are Biased with lost degrees of freedom), Effect Details ' +
    '(LS means tables and plots), Residual by Predicted, normal quantile and by-row residual plots, Leverage Plots per effect, VIF, and an ' +
    'interactive Prediction Explorer with draggable settings and desirability (maximize, minimize, match target; two or more Y stack as rows). ' +
    'effects is a list of strings in formula notation ("A", "B", "A*B", "A*A"); macros adds {type: "full_factorial", factors, degree} (all ' +
    'main effects and interactions up to degree) or {type: "response_surface", factors} (main effects, two-way interactions, quadratics of ' +
    'the continuous factors). Nested effects A[B], stepwise selection, random effects and no-intercept models are out of scope. nominal lists ' +
    'numeric columns to treat as nominal (put a numeric Y there to run the logistic personality); weight and freq name numeric columns. ' +
    'Options: effect_tests (default on), parameter_estimates (default on), effect_details (LS means, Tukey), expanded_estimates, ' +
    'prediction_profiler, residual_plots, leverage_plots (default on), vif, save_prediction (the prediction formula in the text and ' +
    'per-row predicted and residual values in the result), confidence (default 0.95), center_polynomials (default on). Call after load_table.',
  ext: '.slmodel',
  mime: 'application/x-stemleaf-model',
  ui: 'fit_model.html',
  promptHint: 'Open a Fit Model report with the fit_model tool (dataset="ds_1", y="score", effects=["group", "gene_a", "group*gene_a"], filename="score_model"); a two-level nominal y runs Nominal Logistic.',
  contextNumbers: ['rsquare', 'rmse'],
  input: {
    y: z.union([z.string().max(80), z.array(z.string().max(80)).max(8)]).optional().describe('Y, Response: one column or a list (one report per Y). Continuous Y runs Standard Least Squares; a two-level nominal Y runs Nominal Logistic. Omitted: the last continuous column.'),
    effects: z.array(z.string().max(200)).max(MAX_TERMS).optional().describe('Model terms in formula notation: "A", "B", "A*B" (interaction), "A*A" (quadratic of a continuous column). Nested A[B] is not supported. Omitted with no macros: the other columns as main effects.'),
    macros: z.array(z.object({ type: z.enum(['full_factorial', 'response_surface']), factors: z.array(z.string().max(80)).min(1).max(12), degree: z.number().int().min(1).max(6).optional() })).max(4).optional()
      .describe('Effect macros: full_factorial (all main effects and interactions of the factors up to degree, default 2) or response_surface (main effects, two-way interactions and quadratics of the continuous factors).'),
    nominal: z.array(z.string().max(80)).max(40).optional().describe('Numeric columns to treat as nominal (also a numeric Y to run the logistic personality)'),
    weight: z.string().max(80).optional().describe('Weight column (weighted least squares; values above 0)'),
    freq: z.string().max(80).optional().describe('Frequency column (each row counts freq times; rounded to integers, 0 drops the row)'),
    effect_tests: z.boolean().optional().describe('Effect Tests (default true)'),
    effect_details: z.boolean().optional().describe('Effect Details: LS means tables and plots per nominal effect and interaction, with Tukey HSD for a single nominal effect (default false)'),
    parameter_estimates: z.boolean().optional().describe('Parameter Estimates (default true)'),
    expanded_estimates: z.boolean().optional().describe('Show the expanded estimates (every level of each nominal effect) instead of the coded ones'),
    prediction_profiler: z.boolean().optional().describe('Prediction Explorer (default true)'),
    residual_plots: z.boolean().optional().describe('Residual by Predicted, normal quantile and by-row plots (default true)'),
    leverage_plots: z.boolean().optional().describe('Leverage Plots for each effect (default true)'),
    vif: z.boolean().optional().describe('Variance inflation factors in Parameter Estimates'),
    save_prediction: z.boolean().optional().describe('Put the prediction formula in the text and per-row predicted and residual values in the result'),
    confidence: z.number().min(0.5).max(0.999).optional().describe('Confidence level for intervals, LS means differences and curves (default 0.95)'),
    center_polynomials: z.boolean().optional().describe('Center continuous effects that appear in crossed or quadratic terms on their mean (default true)'),
  },
  async run(spec, ctx) {
    const { ds } = ctx;
    const m = resolveModel(spec, ds);
    const ids = [...m.ys, ...m.facs, ...(spec.weight ? [spec.weight] : []), ...(spec.freq ? [spec.freq] : [])];
    const cols = ctx.columnsOf(ds, [...new Set(ids)]);
    checkMagnitude(ds, ids);
    const args = { ys: m.ys, personality: m.personality, terms: m.terms, types: { ...m.types }, confidence: spec.confidence ?? 0.95, center: spec.center_polynomials !== false,
      details: !!spec.effect_details, leverage: spec.leverage_plots !== false, vif: !!spec.vif };
    for (const y of m.ys) args.types[y] = m.personality === 'ls' ? 'continuous' : 'nominal';
    if (spec.weight) args.weight = spec.weight;
    if (spec.freq) args.freq = spec.freq;
    const r = await ctx.runR('fit_model', cols, args);
    if (r.error) throw new Error(r.error);
    const effects = m.terms.map((t) => t.join('*')).join(', ');
    const texts = [];
    for (const rep of r.reports) {
      rep.effects = effects;
      if (m.personality === 'ls' && spec.save_prediction) {
        const pred = new Array(ds.nrow).fill(null), res = new Array(ds.nrow).fill(null);
        rep.rows.forEach((row, i) => { pred[row] = rep.predicted[i]; res[row] = rep.residual[i]; });
        rep.saved = { predicted_name: `Pred Formula ${rep.y}`, residual_name: `Residual ${rep.y}`, predicted: pred, residual: res };
      }
      let t = m.personality === 'ls' ? lsText(rep, spec) : logisticText(rep, spec);
      if (spec.save_prediction) t += ` ${formulaText(rep)}.${rep.saved ? ' Per-row predicted and residual values are in structuredContent.reports[].saved (aligned with the table rows; null where the row was not used).' : ''}`;
      texts.push(t);
    }
    let text = texts.join('\n');
    if (m.note) text = `${m.note}. ${text}`;
    if (ds.filtered) text += ` Data Filter: ${ds.nrow} of ${ds.nrow_total} rows used.`;
    const first = r.reports[0];
    const nums = m.personality === 'ls' ? { rsquare: first.summary_of_fit.rsquare, rmse: first.summary_of_fit.rmse } : { rsquare: first.whole_model.rsquare_u };
    return {
      text,
      structuredContent: { personality: m.personality, y_names: m.ys, effects: m.terms.map((t) => t.join('*')), terms: m.terms, types: m.types, reports: r.reports, confidence: r.confidence,
        n: first.n, ...nums, columns: ds.meta.map((c) => ({ name: c.name, type: c.type })), center_polynomials: spec.center_polynomials !== false },
    };
  },
  async checks(call, ctx) {
    const out = [];
    const C = (label, ok, detail) => out.push({ label, ok: !!ok, detail });
    const close = (a, b, tol = 1e-6) => a != null && b != null && Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));
    // 1. ANCOVA on measures: score by group and gene_a
    const an = await call({ dataset: ctx.dataset2, filename: 'chk_fm', y: 'score', effects: ['group', 'gene_a'], effect_details: true, vif: true });
    const A = an.structuredContent ?? {}; const a = A.reports?.[0];
    C('fit_model ANCOVA of score by group and gene_a: one report, Standard Least Squares, 3 coded columns plus the intercept', A.personality === 'ls' && A.reports?.length === 1 && a?.parameter_estimates?.length === 4 && a?.terms?.length === 2, an.content?.[0]?.text?.slice(0, 90));
    C('fit_model ANCOVA: RSquare equals Model SS over C. Total SS and the Effect Tests df add up to the model df', a && close(a.summary_of_fit.rsquare, a.anova[0].ss / a.anova[2].ss, 1e-12) && a.effect_tests.reduce((s, e) => s + e.df, 0) === a.anova[0].df && a.anova[0].df + a.anova[1].df === a.anova[2].df, `R2 ${a?.summary_of_fit?.rsquare?.toFixed(4)}`);
    C('fit_model ANCOVA: group matters (Prob > F below 0.0001) and the text carries Summary of Fit, Effect Tests and the significant estimates', a?.effect_tests?.[0]?.prob_f < 0.0001 && /RSquare Adj/.test(an.content?.[0]?.text ?? '') && /Effect Tests/.test(an.content?.[0]?.text ?? '') && /Significant at 0\.05/.test(an.content?.[0]?.text ?? '') && typeof A.rsquare === 'number' && typeof A.rmse === 'number', `p ${a?.effect_tests?.[0]?.prob_f}`);
    C('fit_model ANCOVA: effect-coded estimates of group sum to zero in the expanded table, with one row per level', a && (() => { const e = a.expanded_estimates.filter((p) => /^group\[/.test(p.term)); return e.length === 3 && Math.abs(e.reduce((s, p) => s + p.estimate, 0)) < 1e-9; })(), a?.expanded_estimates?.map((p) => p.term).join(' | '));
    const tk = a?.effect_details?.[0]?.tukey;
    C('fit_model effect_details gives LS means with Tukey HSD for the single nominal effect (3 pairs, 3 letters)', a?.effect_details?.length === 1 && a.effect_details[0].lsmeans.length === 3 && tk?.pairs?.length === 3 && tk?.letters?.length === 3 && /Tukey HSD/.test(an.content?.[0]?.text ?? ''), tk ? tk.letters.map((q) => `${q.level} ${q.letters}`).join(', ') : 'no tukey');
    C('fit_model vif option returns VIF values of at least 1 for the non-intercept estimates', a?.parameter_estimates?.slice(1).every((p) => p.vif >= 1 - 1e-9), a?.parameter_estimates?.slice(1).map((p) => p.vif?.toFixed(2)).join(','));
    // 2. gene_a by group, qc and their interaction
    const ix = await call({ dataset: ctx.dataset2, filename: 'chk_fm', y: 'gene_a', effects: ['group', 'qc', 'group*qc'] });
    const I = ix.structuredContent?.reports?.[0];
    C('fit_model interactions: gene_a by group, qc and group*qc has Effect Tests with 2, 1 and 2 parameters', I?.effect_tests?.map((e) => e.nparm).join() === '2,1,2' && I.effect_tests.every((e) => e.lost_dfs === 0), I?.effect_tests?.map((e) => e.term).join(' | '));
    // 3. response surface macro
    const rs = await call({ dataset: ctx.dataset2, filename: 'chk_fm', y: 'score', macros: [{ type: 'response_surface', factors: ['gene_a', 'gene_b'] }], leverage_plots: true });
    const Rr = rs.structuredContent?.reports?.[0];
    C('fit_model response_surface macro gives 2 main effects, the interaction and 2 quadratics, centered, with 6 estimates and 5 leverage plots', rs.structuredContent?.effects?.join() === 'gene_a,gene_b,gene_a*gene_b,gene_a*gene_a,gene_b*gene_b' && Rr?.parameter_estimates?.length === 6 && Rr?.leverage?.length === 5 && /^\(gene_a-/.test(Rr?.parameter_estimates?.[1]?.term ?? ''), rs.structuredContent?.effects?.join(' '));
    const ff = await call({ dataset: ctx.dataset2, filename: 'chk_fm', y: 'score', macros: [{ type: 'full_factorial', factors: ['group', 'qc', 'gene_a'], degree: 2 }] });
    C('fit_model full_factorial macro of 3 factors up to degree 2 gives 3 mains and 3 two-way interactions', ff.structuredContent?.effects?.join() === 'group,qc,gene_a,group*qc,group*gene_a,qc*gene_a', ff.structuredContent?.effects?.join(' '));
    // 4. two Y columns
    const two = await call({ dataset: ctx.dataset2, filename: 'chk_fm', y: ['score', 'gene_b'], effects: ['group', 'gene_a'] });
    C('fit_model two Y columns give two reports, one text line each', two.structuredContent?.reports?.length === 2 && two.structuredContent.reports.map((q) => q.y).join() === 'score,gene_b' && (two.content?.[0]?.text.match(/Fit Model \(Standard Least Squares\)/g) ?? []).length === 2);
    // 5. logistic personality on qc
    const lg = await call({ dataset: ctx.dataset2, filename: 'chk_fm', y: 'qc', effects: ['group', 'gene_a'] });
    const L = lg.structuredContent?.reports?.[0];
    C('fit_model logistic personality on qc: two levels, Whole Model Test with df 3, Full + Difference = Reduced, probabilities in (0, 1)', lg.structuredContent?.personality === 'logistic' && L?.levels?.join() === 'fail,pass' && L.whole_model.df === 3 && close(L.whole_model.neg_loglik_full + L.whole_model.neg_loglik_difference, L.whole_model.neg_loglik_reduced, 1e-9) && L.prob.every((p) => p > 0 && p < 1) && /Whole Model Test/.test(lg.content?.[0]?.text ?? '') && /Likelihood Ratio/.test(lg.content?.[0]?.text ?? ''), lg.content?.[0]?.text?.slice(0, 80));
    C('fit_model logistic: Wald ChiSquare is (estimate / std error)^2 and the confusion counts add up to the observations', L && close(L.parameter_estimates[3].chisq, (L.parameter_estimates[3].estimate / L.parameter_estimates[3].std_error) ** 2, 1e-9) && L.confusion.flat().reduce((s, v) => s + v, 0) === L.observations);
    // 6. filter
    const fl = await call({ dataset: ctx.dataset2, filename: 'chk_fm', y: 'score', effects: ['group', 'gene_a'], filter: [{ column: 'group', in: ['ctrl', 'high'] }] });
    C('fit_model Data Filter keeps 80 rows and the group effect has 1 coded column', fl.structuredContent?._nrow === 80 && fl.structuredContent?.reports?.[0]?.n === 80 && fl.structuredContent?.reports?.[0]?.terms?.[0]?.nparm === 1 && /80 of 120 rows/.test(fl.content?.[0]?.text ?? ''), `n ${fl.structuredContent?.reports?.[0]?.n}`);
    // 7. errors through the server
    const e1 = await call({ dataset: ctx.dataset2, filename: 'chk_fm', y: 'score', effects: ['group', 'nosuch'] });
    C('fit_model a term naming a missing column is an error that names it', e1.isError === true && /nosuch/.test(e1.content?.[0]?.text ?? ''), e1.content?.[0]?.text?.slice(0, 90));
    const e2 = await call({ dataset: ctx.dataset2, filename: 'chk_fm', y: 'score', effects: ['group[qc]'] });
    C('fit_model a nested effect A[B] is refused as out of scope', e2.isError === true && /out of scope/.test(e2.content?.[0]?.text ?? ''), e2.content?.[0]?.text?.slice(0, 90));
    const e3 = await call({ dataset: ctx.dataset2, filename: 'chk_fm', y: 'score', effects: ['group'], filter: [{ column: 'group', in: ['ctrl'] }] });
    C('fit_model a filter that leaves one level of group is an error saying the column is constant', e3.isError === true && /constant/.test(e3.content?.[0]?.text ?? ''), e3.content?.[0]?.text?.slice(0, 90));
    const e4 = await call({ dataset: ctx.dataset2, filename: 'chk_fm', y: 'score', effects: ['group*group'] });
    C('fit_model a quadratic of a nominal column is an error', e4.isError === true && /continuous/.test(e4.content?.[0]?.text ?? ''), e4.content?.[0]?.text?.slice(0, 90));
    // 8. defaults and save_prediction on students
    const df = await call({ dataset: ctx.dataset, filename: 'chk_fm' });
    C('fit_model with no y and no effects uses the last continuous column and the other columns, and says so', df.structuredContent?.reports?.[0]?.y === 'weight' && /No y was given/.test(df.content?.[0]?.text ?? '') && df.structuredContent?.effects?.join() === 'age,sex,height', df.structuredContent?.effects?.join());
    const sp = await call({ dataset: ctx.dataset, filename: 'chk_fm', y: 'weight', effects: ['height', 'sex'], save_prediction: true });
    const P = sp.structuredContent?.reports?.[0];
    C('fit_model save_prediction gives the formula in the text and predicted plus residual per row that add back to the actual values', /Predicted weight =/.test(sp.content?.[0]?.text ?? '') && P?.saved?.predicted?.length === 48 && P.saved.predicted.every((v, i) => close(v + P.saved.residual[i], P.actual[i], 1e-9)), sp.content?.[0]?.text?.slice(-120));
    // 9. synthetic data with known coefficients, run through the module itself (no server round trip)
    const syn = async (columns, extra) => {
      const { runR } = await import('../lib/r.mjs');
      const names = Object.keys(columns); const n = columns[names[0]].length;
      const ds = { names, columns, nrow: n, meta: names.map((nm) => ({ name: nm, type: columns[nm].every((v) => v == null || typeof v === 'number') ? 'continuous' : 'nominal' })) };
      const columnsOf = (d, nm) => Object.fromEntries((nm?.length ? nm : d.names).map((k) => [k, d.columns[k]]));
      return this.run({ ...extra }, { ds, runR, columnsOf, log() {} });
    };
    const N = 36; const lv = ['k', 'l', 'm', 'n'];
    const ga = Array.from({ length: N }, (_, i) => ((i * 7919) % 100) / 10), gb = Array.from({ length: N }, (_, i) => ((i * 104729) % 90) / 9), gg = Array.from({ length: N }, (_, i) => lv[i % 4]);
    const eff = { k: 1.5, l: -0.5, m: -2, n: 1 }; // sums to zero, so these are the effect-coded coefficients
    const yy = ga.map((a, i) => 4 + 3 * a - 1.5 * gb[i] + eff[gg[i]]);
    const exact = await syn({ a: ga, b: gb, g: gg, y: yy }, { y: 'y', effects: ['a', 'b', 'g'], center_polynomials: false });
    const ep = exact.structuredContent.reports[0].parameter_estimates;
    C('fit_model recovers known coefficients without noise to 1e-6 (intercept 4, a 3, b -1.5, group effects 1.5, -0.5, -2)', close(ep[0].estimate, 4) && close(ep[1].estimate, 3) && close(ep[2].estimate, -1.5) && close(ep[3].estimate, 1.5) && close(ep[4].estimate, -0.5) && close(ep[5].estimate, -2), ep.map((p) => sig(p.estimate, 6)).join(' '));
    const ex = exact.structuredContent.reports[0].expanded_estimates.filter((p) => /^g\[/.test(p.term));
    C('fit_model expanded estimates of the nominal effect sum to zero and the last level is minus the sum of the others (1)', ex.length === 4 && Math.abs(ex.reduce((s, p) => s + p.estimate, 0)) < 1e-9 && close(ex[3].estimate, 1), ex.map((p) => sig(p.estimate, 4)).join(' '));
    const bal = await syn({ g: gg, y: normalish(N, 11).map((v, i) => 10 + eff[gg[i]] * 2 + v) }, { y: 'y', effects: ['g'], effect_details: true });
    const d0 = bal.structuredContent.reports[0].effect_details[0];
    C('fit_model LS means equal the group means in a balanced one-way design', d0.lsmeans.every((l) => close(l.lsmean, l.mean, 1e-9) && l.n === 9), d0.lsmeans.map((l) => `${l.level} ${sig(l.lsmean, 5)}`).join(' '));
    const far = gg.map((g, i) => 5 + normalish(N, 12)[i] * 0.3 + (g === 'n' ? 20 : 0));
    const tf = (await syn({ g: gg, y: far }, { y: 'y', effects: ['g'], effect_details: true })).structuredContent.reports[0].effect_details[0].tukey;
    const lt = Object.fromEntries(tf.letters.map((q) => [q.level, q.letters]));
    C('fit_model Tukey letters separate a far group from three close ones', lt.n !== lt.k && !lt.n.split(' ').some((c) => lt.k.split(' ').includes(c)) && lt.k === lt.l && lt.l === lt.m, JSON.stringify(lt));
    // weights and frequencies
    const base = (await syn({ a: ga, g: gg, y: yy.map((v, i) => v + normalish(N, 13)[i]) }, { y: 'y', effects: ['a', 'g'] })).structuredContent.reports[0];
    const fq2 = (await syn({ a: ga, g: gg, y: yy.map((v, i) => v + normalish(N, 13)[i]), f: new Array(N).fill(2) }, { y: 'y', effects: ['a', 'g'], freq: 'f' })).structuredContent.reports[0];
    C('fit_model freq of 2 on every row keeps the estimates, doubles the observations and error DF follows the sum of frequencies', base.parameter_estimates.every((p, i) => close(p.estimate, fq2.parameter_estimates[i].estimate, 1e-9)) && fq2.observations === 2 * N && fq2.dfe === 2 * N - base.rank, `dfe ${fq2.dfe}`);
    const w3 = (await syn({ a: ga, g: gg, y: yy.map((v, i) => v + normalish(N, 13)[i]), w: new Array(N).fill(3) }, { y: 'y', effects: ['a', 'g'], weight: 'w' })).structuredContent.reports[0];
    C('fit_model a constant weight of 3 keeps the estimates and multiplies the Root Mean Square Error by sqrt(3)', base.parameter_estimates.every((p, i) => close(p.estimate, w3.parameter_estimates[i].estimate, 1e-9)) && close(w3.summary_of_fit.rmse, Math.sqrt(3) * base.summary_of_fit.rmse, 1e-9));
    // missing values
    const yNa = yy.map((v, i) => (i % 9 === 4 ? null : v + normalish(N, 14)[i] * 0.1)); const aNa = ga.map((v, i) => (i % 11 === 3 ? null : v));
    const mv = (await syn({ a: aNa, g: gg, y: yNa }, { y: 'y', effects: ['a', 'g'] })).structuredContent.reports[0];
    const keep = yNa.map((v, i) => v != null && aNa[i] != null).filter(Boolean).length;
    C('fit_model rows with a missing Y or effect value are left out and the row numbers say which were used', mv.n === keep && mv.rows.length === keep && mv.rows.every((r) => yNa[r] != null && aNa[r] != null), `n ${mv.n} of ${N}`);
    // rank deficiency
    const rd = (await syn({ a: ga, a2: ga.map((v) => 2 * v), g: gg, y: yy.map((v, i) => v + normalish(N, 15)[i]) }, { y: 'y', effects: ['g', 'a', 'a2'] })).structuredContent.reports[0];
    C('fit_model a collinear column is Biased with estimate 0 and one lost degree of freedom in its Effect Test', rd.parameter_estimates.at(-1).biased === true && rd.parameter_estimates.at(-1).estimate === 0 && rd.effect_tests.at(-1).lost_dfs === 1 && rd.effect_tests.at(-1).df === 0 && rd.rank === 5, `rank ${rd.rank}`);
    // errors on synthetic data
    const tooMany = await syn({ x: [1, 2, 3, 4], z: [2, 1, 4, 3.5], w: [5, 2, 1, 9], y: [3, 4, 2, 8] }, { y: 'y', effects: ['x', 'z', 'w', 'x*z', 'x*w'] }).then(() => null, (e) => e.message);
    C('fit_model more terms than rows is an error about error degrees of freedom', /no error degrees of freedom/.test(tooMany ?? ''), tooMany?.slice(0, 90));
    const cst = await syn({ x: ga, k: ga.map(() => 3), y: yy }, { y: 'y', effects: ['x', 'k'] }).then(() => null, (e) => e.message);
    C('fit_model a constant column as an effect is an error that names it', /'k' is constant/.test(cst ?? ''), cst?.slice(0, 90));
    // pure error that is zero to rounding (identical replicates) gives no lack of fit F ratio; replicates that really differ still do.
    {
      const url = process.argv.find((a) => /^https?:\/\//.test(a)) ?? 'http://127.0.0.1:3030/mcp'; let rid = 9700;
      const loadCsv = async (cols, name) => {
        const names = Object.keys(cols), n = cols[names[0]].length;
        const csv = [names.join(','), ...Array.from({ length: n }, (_, i) => names.map((k) => cols[k][i]).join(','))].join('\n');
        const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++rid, method: 'tools/call', params: { name: 'load_table', arguments: { content: csv, name } } }) });
        const body = await res.text();
        return JSON.parse(body.split('\n').map((l) => l.replace(/^data: /, '').trim()).filter((l) => l.startsWith('{')).pop()).result.structuredContent.id;
      };
      const xz = Array.from({ length: 18 }, (_, i) => 1 + Math.floor(i / 3));
      const same = await call({ dataset: await loadCsv({ x: xz, y: xz.map((v) => 0.1 * v * v) }, 'i1_lof_same'), filename: 'chk_fm', y: 'y', effects: ['x'] });
      const noisy = await call({ dataset: await loadCsv({ x: xz, y: xz.map((v, i) => 0.1 * v * v + (i % 3) * 0.05) }, 'i1_lof_noisy'), filename: 'chk_fm', y: 'y', effects: ['x'] });
      C('fit_model identical replicates (pure error zero to rounding): no Lack Of Fit table and no F ratio in the text', same.structuredContent?.reports?.[0] && !same.structuredContent.reports[0].lack_of_fit && !/Lack Of Fit/.test(same.content?.[0]?.text ?? ''), same.content?.[0]?.text?.slice(0, 100));
      C('fit_model replicates that really differ keep the Lack Of Fit F ratio', typeof noisy.structuredContent?.reports?.[0]?.lack_of_fit?.rows?.[0]?.f_ratio === 'number', noisy.content?.[0]?.text?.slice(0, 100));
    }
    return out;
    function normalish(n, seed) { let s = seed * 2654435761 % 4294967296; const u = () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; }; return Array.from({ length: n }, () => (u() + u() + u() + u() - 2) * 1.7); }
  },
};
