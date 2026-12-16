import { z } from 'zod';

const MAX_LEVELS = 60;
const sig = (v, d = 6) => (v == null || Number.isNaN(v) ? 'NA' : Number(v.toPrecision(d)).toString());
const pTxt = (p) => (p == null ? 'NA' : p < 0.0001 ? '<.0001' : p.toFixed(4));

// Y by X chooses the report from the modeling types of Y and X.
function platformFor(spec, ds) {
  const meta = (n) => {
    const m = ds.meta.find((c) => c.name === n);
    if (!m) throw new Error(`unknown column '${n}'; columns are: ${ds.names.join(', ')}`);
    return m;
  };
  const yc = meta(spec.y).type === 'continuous' && !spec.y_nominal;
  const xc = meta(spec.x).type === 'continuous' && !spec.x_nominal;
  if (yc && xc) return 'bivariate';
  if (yc && !xc) return 'oneway';
  if (!yc && !xc) return 'contingency';
  return 'logistic';
}

// Degenerate inputs get a plain message here, before R or the JavaScript port can fail in their own words.
function checkData(spec, platform, cols) {
  const xv = cols[spec.x] ?? [], yv = cols[spec.y] ?? [];
  const num = (v) => typeof v === 'number' && Number.isFinite(v);
  const logX = platform === 'bivariate' && spec.log_x, logY = (platform === 'bivariate' || platform === 'oneway') && spec.log_y;
  const rows = [];
  for (let i = 0; i < xv.length; i++) {
    if (xv[i] == null || yv[i] == null) continue;
    if (logX && !(xv[i] > 0)) continue;
    if (logY && !(yv[i] > 0)) continue;
    rows.push(i);
  }
  const used = `rows with both '${spec.y}' and '${spec.x}'${logX || logY ? ' (log needs positive values)' : ''}`;
  if (!rows.length) throw new Error(`no ${used}; nothing to analyze`);
  if (platform === 'bivariate' || platform === 'oneway' || platform === 'logistic') {
    for (const [name, v] of [[platform === 'logistic' ? null : spec.y, yv], [platform === 'oneway' ? null : spec.x, xv]]) {
      if (!v) continue;
      let mx = 0, mn = Infinity;
      for (const i of rows) { const a = Math.abs(v[i]); if (a > mx) mx = a; if (a > 0 && a < mn) mn = a; }
      if (mx > 1e100 || mn < 1e-100) throw new Error(`'${name}' holds values beyond 1e100 or below 1e-100 in size; rescale the column (for example divide by a constant in a formula column) before fitting`);
    }
  }
  const distinct = (v) => new Set(rows.map((i) => String(v[i]))).size;
  if (platform === 'bivariate' || platform === 'oneway') {
    if (rows.length < 3) throw new Error(`Y by X needs at least 3 ${used}; found ${rows.length}`);
    if (distinct(yv) < 2) throw new Error(`'${spec.y}' has a single value (${yv[rows[0]]}) in the ${rows.length} ${used}; there is nothing to fit`);
  }
  if (platform === 'bivariate') {
    if (distinct(xv) < 2) throw new Error(`'${spec.x}' has a single value (${xv[rows[0]]}) in the ${rows.length} ${used}; a line needs X to vary`);
    const ids = Array.isArray(spec.options) ? spec.options : [];
    const deg = Math.max(spec.degree ?? 1, ids.includes('poly2') ? 2 : 1, ids.includes('poly3') ? 3 : 1);
    if (deg > 1 && distinct(xv) <= deg) throw new Error(`a polynomial of degree ${deg} needs more than ${deg} distinct values of '${spec.x}'; found ${distinct(xv)}`);
  } else if (platform === 'oneway') {
    const k = distinct(xv);
    if (k < 2) throw new Error(`'${spec.x}' has only one level (${xv[rows[0]]}); a one-way analysis needs at least 2 levels`);
    if (k === rows.length) throw new Error(`every level of '${spec.x}' has a single observation (${k} levels, ${rows.length} rows); there is no within-group variation to compare against`);
  } else {
    if (rows.length < 2) throw new Error(`Y by X needs at least 2 ${used}; found ${rows.length}`);
    if (distinct(xv) < 2) throw new Error(`'${spec.x}' has only one level (${xv[rows[0]]}); a table needs at least two levels in each of X and Y`);
    if (distinct(yv) < 2) throw new Error(`'${spec.y}' has only one level (${yv[rows[0]]}); a table needs at least two levels in each of X and Y`);
  }
}

const FIT_IDS = ['fit_mean', 'fit_line', 'poly2', 'poly3', 'spline', 'orthogonal'];
const ELLIPSES = { ellipse90: 0.9, ellipse95: 0.95, ellipse99: 0.99 };
const fitLabel = (f) => (f.id === 'fit_line' ? 'Linear fit' : f.name);

function bivariateText(r, spec, head) {
  const parts = [];
  for (const f of r.fits) {
    if (f.error) { parts.push(`${f.name}: ${f.error}.`); continue; }
    if (f.id === 'fit_mean') parts.push(`Fit Mean: mean ${sig(f.mean, 6)}, std dev ${sig(f.std_dev, 5)}, SSE ${sig(f.sse, 6)}.`);
    else if (f.id === 'spline') parts.push(`${f.name}: R-Square ${sig(f.rsquare, 4)}, Sum of Squares Error ${sig(f.sse, 6)}.`);
    else if (f.id === 'orthogonal') parts.push(`${f.name}: intercept ${sig(f.intercept, 6)}, slope ${sig(f.slope, 6)} (95% limits ${sig(f.slope_lower, 4)} to ${sig(f.slope_upper, 4)}).`);
    else {
      const s = f.summary_of_fit, a = f.anova[0];
      parts.push(`${fitLabel(f)}. ${f.equation}. RSquare ${sig(s.rsquare, 5)}, RSquare Adj ${sig(s.rsquare_adj, 5)}, RMSE ${sig(s.rmse, 5)}, n ${s.observations}, F Ratio ${sig(a.f_ratio, 5)}, Prob > F ${pTxt(a.prob_f)}.`);
    }
  }
  if (!r.fits.some((f) => f.anova)) parts.unshift(`No line or polynomial fit is on; n ${r.n}, correlation ${sig(r.correlation, 5)}.`);
  for (const e of r.ellipses ?? []) parts.push(`Density ellipse P=${e.p.toFixed(3)}: correlation ${sig(e.correlation, 5)}, Signif. Prob ${pTxt(e.signif_prob)}, n ${e.number}.`);
  if (r.nonpar) parts.push(`Nonparametric correlation: Spearman rho ${sig(r.nonpar.spearman.rho, 4)} (Prob>|rho| ${pTxt(r.nonpar.spearman.p)}), Kendall tau ${sig(r.nonpar.kendall.tau, 4)} (Prob>|tau| ${pTxt(r.nonpar.kendall.p)}).`);
  return `${head}. ${parts.join(' ')}${spec.log_x ? ' X is log10.' : ''}${spec.log_y ? ' Y is log10.' : ''}`;
}

function onewayExtras(r) {
  const out = [];
  const letters = (c) => c.letters.map((l) => `${l.level} ${l.letters}`).join(', ');
  if (r.tukey) out.push(`Tukey HSD connecting letters (levels not sharing a letter differ): ${letters(r.tukey)}.`);
  if (r.student) out.push(`Each pair Student's t connecting letters: ${letters(r.student)}.`);
  const vt = r.variance_tests;
  if (vt) {
    const t = (n) => vt.tests.find((x) => x.test === n);
    out.push(`Variance tests: Levene F ${sig(t('Levene')?.f_ratio, 4)}, Prob > F ${pTxt(t('Levene')?.prob)}; Brown-Forsythe Prob > F ${pTxt(t('Brown-Forsythe')?.prob)}; Bartlett Prob > F ${pTxt(t('Bartlett')?.prob)}.` +
      (vt.welch_anova ? ` Welch ANOVA F ${sig(vt.welch_anova.f_ratio, 4)}, DFNum ${sig(vt.welch_anova.df_num, 3)}, DFDen ${sig(vt.welch_anova.df_den, 4)}, Prob > F ${pTxt(vt.welch_anova.prob)}.` : ''));
  }
  const rs = r.rank_sums;
  if (rs) out.push(`${rs.kruskal ? `Kruskal-Wallis ChiSquare ${sig(rs.kruskal.chisq, 4)}, DF ${rs.kruskal.df}, Prob>ChiSq ${pTxt(rs.kruskal.prob)}.` : ''}${rs.two_sample ? ` Wilcoxon two-sample normal approximation Z ${sig(rs.two_sample.z, 4)}, Prob>|Z| ${pTxt(rs.two_sample.prob)}.` : ''}`.trim());
  return out.join(' ');
}

function contingencyExtras(r) {
  if (r.twobytwo === false) return 'Fisher, relative risk and odds ratio need a 2 x 2 table.';
  const out = [];
  if (r.fisher) out.push(`Fisher's exact test: Left ${pTxt(r.fisher.left)}, Right ${pTxt(r.fisher.right)}, 2-Tail ${pTxt(r.fisher.two_tail)}.`);
  if (r.odds_ratio) out.push(`Odds ratio ${sig(r.odds_ratio.estimate, 5)} (95% ${sig(r.odds_ratio.lower_95, 4)} to ${sig(r.odds_ratio.upper_95, 4)})${r.odds_ratio.corrected ? ', 0.5 added to each cell' : ''}.`);
  if (r.relative_risk) out.push(`Relative risk: ${r.relative_risk.map((q) => `${q.level} ${sig(q.relative_risk, 4)} (${sig(q.lower_95, 3)} to ${sig(q.upper_95, 3)})`).join('; ')}.`);
  return out.join(' ');
}

function logisticText(r, head) {
  const w = r.whole_model, [b0, b1] = r.parameter_estimates;
  let t = `${head}, n ${r.n}. Logistic fit for log odds of ${r.log_odds} (levels ${r.levels.map((l, i) => `${l} n=${r.counts[i]}`).join(', ')}). ` +
    `Whole Model Test: -LogLikelihood difference ${sig(w.neg_loglik_difference, 5)} (full ${sig(w.neg_loglik_full, 6)}, reduced ${sig(w.neg_loglik_reduced, 6)}), ChiSquare ${sig(w.chisq, 5)}, DF ${w.df}, Prob>ChiSq ${pTxt(w.prob)}, RSquare (U) ${sig(w.rsquare_u, 4)}, AICc ${sig(w.aicc, 6)}, BIC ${sig(w.bic, 6)}. ` +
    `Parameter estimates: Intercept ${sig(b0.estimate, 5)} (SE ${sig(b0.std_error, 4)}); ${b1.term} ${sig(b1.estimate, 5)} (SE ${sig(b1.std_error, 4)}, ChiSquare ${sig(b1.chisq, 4)}, Prob>ChiSq ${pTxt(b1.prob)}).`;
  const lf = r.lack_of_fit?.rows?.[0];
  if (lf) t += ` Lack of Fit: DF ${lf.df}, ChiSquare ${sig(lf.chisq, 5)}, Prob>ChiSq ${pTxt(lf.prob)}.`;
  return t;
}

// What the model should see of the assumption-check additions: caution lines, effect sizes and the equivalence verdicts.
function extrasText(r, platform) {
  const out = [];
  const cautions = (r.advice ?? []).filter((a) => a.level === 'caution').map((a) => a.text);
  if (cautions.length) out.push(`Assumption checks (caution): ${cautions.join(' ')}`);
  const e = r.effect_sizes;
  if (platform === 'oneway' && e) {
    const parts = [];
    if (e.eta_squared != null) parts.push(`eta squared ${sig(e.eta_squared, 4)}`);
    if (e.omega_squared != null) parts.push(`omega squared ${sig(e.omega_squared, 4)}`);
    for (const p of (e.pairs ?? []).filter((q) => q.cohen_d != null).slice(0, 3)) {
      parts.push(`${p.level} - ${p.level2}: Cohen's d ${sig(p.cohen_d, 3)} (95% CI ${sig(p.d_lower, 3)} to ${sig(p.d_upper, 3)})${p.hedges_g != null ? `, Hedges' g ${sig(p.hedges_g, 3)}` : ''}`);
    }
    if (parts.length) out.push(`Effect sizes: ${parts.join('; ')}.`);
  }
  const q = r.equivalence;
  if (q) {
    if (q.message) out.push(`Equivalence: ${q.message}.`);
    else out.push(`Equivalence (TOST, margin +/-${sig(q.margin, 5)}, ${sig(100 * q.level, 3)}% interval, ${q.method} standard error): ${(q.pairs ?? []).slice(0, 6).map((p) => (p.message ? `${p.level} - ${p.level2}: ${p.message}` :
      `${p.level} - ${p.level2} difference ${sig(p.difference, 4)} (${sig(p.lower, 4)} to ${sig(p.upper, 4)}), ${p.equivalent ? 'equivalent' : 'equivalence not shown'}, p ${pTxt(p.p)}`)).join('; ')}.`);
  }
  return out.join(' ');
}

function levelCount(ds, name) { return new Set(ds.columns[name].filter((v) => v != null)).size; }

export default {
  name: 'fit_y_by_x',
  title: 'Y by X',
  description: 'Y by X report for one response (Y) and one factor (X); the report type follows the ' +
    'modeling types. Continuous Y with continuous X gives a Bivariate Fit (scatterplot, linear or polynomial fit with ' +
    'confidence band, Summary of Fit, Lack Of Fit, Analysis of Variance, Parameter Estimates). Continuous Y with ' +
    'nominal X gives a Oneway Analysis (points, box plots, mean diamonds, Anova, Means, t Test for two levels). ' +
    'Nominal Y with nominal X gives a Contingency Analysis (mosaic plot, contingency table, chi-square tests). ' +
    'Nominal Y with continuous X gives a Logistic fit (probability curve with the levels as stacked bands, Whole Model Test, ' +
    'Parameter Estimates, Lack of Fit when X has replicates; two levels of Y only; separation or non-convergence is an error). ' +
    'Set x_nominal or y_nominal to treat a ' +
    'numeric column as nominal. `options` turns on the options menu items: bivariate fit_mean, fit_line, poly2, poly3, ' +
    'spline, orthogonal, ellipse90, ellipse95, ellipse99, nonpar, hist_borders; oneway means_sd, student, tukey, unequal_var, ' +
    'wilcoxon, densities, brackets (significance brackets over the plot for the pairs that differ, from Tukey HSD, or from Student\'s t when only that is on), ' +
    'axis_table (n, mean and SD under each level on the plot); contingency fisher, relrisk, oddsratio (2 x 2 tables), expected, deviation, cell_chisq. ' +
    'Bivariate and Oneway reports also carry an Assumptions node and advice lines (level ok, note or caution, with a report to turn on where one helps; ' +
    'the caution lines are in this text): Shapiro-Wilk on the residuals (Royston 1995) and per level, Brown-Forsythe, Levene and Bartlett, outliers by externally studentized residual (beyond 3), small and unbalanced groups; ' +
    'bivariate adds the studentized Breusch-Pagan test (Koenker 1981), Cook\'s distance above 4/n and the lack of fit. Oneway also reports effect sizes: Cohen\'s d and Hedges\' g (Hedges 1981) per pair of levels ' +
    'with intervals by inversion of the noncentral t (Steiger and Fouladi 1997; Cumming and Finch 2001; g takes J times the limits for d; effect_interval normal gives the earlier large-sample normal approximation of Hedges and Olkin 1985), eta squared and omega squared (Hays 1963), and with equivalence_margin a TOST per pair (Schuirmann 1987). ' +
    'the advice rules are fixed thresholds, not a standard. Call after load_table.',
  ext: '.slfit',
  mime: 'application/x-stemleaf-fit',
  ui: 'fit_y_by_x.html',
  promptHint: 'Open a Y by X report with the fit_y_by_x tool (dataset="ds_1", y="weight", x="height", filename="weight_by_height"); the report type follows the column types.',
  contextNumbers: ['rsquare', 'f_ratio', 'prob'],
  input: {
    y: z.string().max(80).describe('Y, Response column'),
    x: z.string().max(80).describe('X, Factor column'),
    log_x: z.boolean().optional().describe('Bivariate only: fit against log10(X)'),
    log_y: z.boolean().optional().describe('Bivariate and Oneway: analyze log10(Y)'),
    degree: z.number().int().min(1).max(3).optional().describe('Bivariate only: 1 = Fit Line (default), 2 or 3 = Fit Polynomial'),
    band: z.boolean().optional().describe('Bivariate only: show the confidence curves for the fit (default true)'),
    box_plots: z.boolean().optional().describe('Oneway only: show outlier box plots (default true)'),
    mean_diamonds: z.boolean().optional().describe('Oneway only: show mean diamonds (default true)'),
    options: z.array(z.string().max(24)).max(30).optional().describe('Options menu items that are on (see the tool description); unknown ids are ignored. Without options a bivariate report shows the linear fit (or the polynomial from degree).'),
    spline_lambda: z.number().positive().optional().describe('Bivariate spline: smoothing parameter lambda on standardized X (default 1; larger is smoother)'),
    assumptions: z.boolean().optional().describe('Bivariate and Oneway: show the Assumptions node (default true): Shapiro-Wilk, variance tests, outliers or influence, plus advice lines. Pass false to leave it out.'),
    equivalence_margin: z.number().positive().optional().describe('Oneway: equivalence margin in the units of Y (log10 units when log_y is on); adds a TOST for every pair of levels, equivalent when the 90% interval of the difference lies inside +/- the margin'),
    equivalence_unequal_var: z.boolean().optional().describe('Oneway equivalence: use each pair\'s own variances (Welch) instead of the pooled error'),
    effect_interval: z.enum(['noncentral_t', 'normal']).optional().describe('Oneway effect sizes: interval method for Cohen d and Hedges g, noncentral t (default, Steiger and Fouladi 1997; Cumming and Finch 2001) or normal (large-sample approximation, Hedges and Olkin 1985)'),
    x_nominal: z.boolean().optional().describe('Treat X as nominal even if it is numeric'),
    y_nominal: z.boolean().optional().describe('Treat Y as nominal even if it is numeric'),
  },
  async run(spec, ctx) {
    const { ds } = ctx;
    if (!spec.y || !spec.x) throw new Error('y (response) and x (factor) are required');
    if (spec.y === spec.x) throw new Error('Y and X must be different columns');
    const platform = platformFor(spec, ds);
    for (const [name, nominal] of [[spec.x, platform === 'oneway' || platform === 'contingency'], [spec.y, platform === 'contingency']]) {
      if (nominal && levelCount(ds, name) > MAX_LEVELS) throw new Error(`'${name}' has more than ${MAX_LEVELS} distinct levels; pick a column with fewer levels`);
    }
    const cols = ctx.columnsOf(ds, [spec.x, spec.y]);
    checkData(spec, platform, cols);
    let ids = Array.isArray(spec.options) ? spec.options : null;
    // Significance brackets are drawn from a pairwise comparison: Tukey HSD unless Student's t was asked for.
    if (ids && ids.includes('brackets') && !ids.includes('tukey') && !ids.includes('student')) ids = [...ids, 'tukey'];
    const args = { x: spec.x, y: spec.y, log_x: !!spec.log_x, log_y: !!spec.log_y, degree: spec.degree ?? 1, options: ids ?? [] };
    if (platform === 'bivariate') {
      const on = ids ?? [(spec.degree ?? 1) > 1 ? `poly${spec.degree}` : 'fit_line'];
      args.fits = on.filter((i) => FIT_IDS.includes(i));
      args.degree = args.fits.includes('fit_line') ? 1 : args.fits.includes('poly2') ? 2 : args.fits.includes('poly3') ? 3 : (spec.degree ?? 1);
      args.lambda = spec.spline_lambda ?? 1;
      args.ellipses = on.filter((i) => i in ELLIPSES).map((i) => ELLIPSES[i]);
      args.nonpar = on.includes('nonpar');
    }
    const op = { bivariate: 'fit_bivariate', oneway: 'fit_oneway', contingency: 'fit_contingency', logistic: 'fit_logistic' }[platform]; // r/op_fit_extra.R, r/op_fit_logistic.R
    // Assumption checks (r/op_assumptions.R, ui/kit-r-assumptions.js): assumption checks and advice, effect sizes and the TOST for oneway,
    // assumption checks for bivariate. They run next to the report and never change it.
    const noChecks = spec.assumptions === false;   // the Assumptions node is on by default; oneway still computes effect sizes
    const extraOp = platform === 'oneway' ? 'oneway_extras' : platform === 'bivariate' && !noChecks ? 'bivariate_extras' : null;
    const extraArgs = { x: spec.x, y: spec.y, log_x: !!spec.log_x, log_y: !!spec.log_y, degree: args.degree, equivalence_margin: spec.equivalence_margin, equivalence_unequal_var: !!spec.equivalence_unequal_var, effect_interval: spec.effect_interval };
    const [r, extras] = await Promise.all([ctx.runR(op, cols, args), extraOp ? ctx.runR(extraOp, cols, extraArgs) : null]);
    if (r.error) throw new Error(r.error);
    if (extras?.error) r._assumptions_error = extras.error;
    else if (extras) for (const k of ['assumptions', 'advice', 'effect_sizes', 'equivalence']) if (extras[k] !== undefined && !(noChecks && (k === 'assumptions' || k === 'advice'))) r[k] = extras[k];
    const head = `Y by X: ${spec.y} by ${spec.x} (${platform})`;
    let text;
    if (platform === 'bivariate') {
      text = bivariateText(r, spec, head);
    } else if (platform === 'oneway') {
      const a = r.anova[0];
      const s = r.summary_of_fit;
      const means = r.groups.map((g) => `${g.level}: mean ${sig(g.mean, 5)} (n=${g.n})`).join('; ');
      text = `${head}, n ${r.n}. ${means}. RSquare ${sig(s.rsquare, 4)}, F Ratio ${sig(a.f_ratio, 5)}, Prob > F ${pTxt(a.prob_f)}.`;
      if (r.welch_t) text += ` Welch t test (${r.levels[1]} - ${r.levels[0]}): difference ${sig(r.welch_t.difference, 5)}, t ${sig(r.welch_t.t_ratio, 4)}, DF ${sig(r.welch_t.df, 4)}, Prob > |t| ${pTxt(r.welch_t.prob_t)}.`;
      const more = onewayExtras(r); if (more) text += ` ${more}`;
      if (spec.log_y) text += ' Y is log10.';
    } else if (platform === 'logistic') {
      text = logisticText(r, head);
    } else {
      const lr = r.tests[0], pe = r.tests[1];
      text = `${head}, n ${r.n}. Table ${r.x_levels.length} x ${r.y_levels.length} (${spec.x} levels by ${spec.y} levels). ` +
        `Likelihood Ratio ChiSquare ${sig(lr.chisq, 5)}, DF ${lr.df}, Prob>ChiSq ${pTxt(lr.prob)}; Pearson ChiSquare ${sig(pe.chisq, 5)}, Prob>ChiSq ${pTxt(pe.prob)}.`;
      const more = contingencyExtras(r); if (more) text += ` ${more}`;
    }
    const more = extrasText(r, platform); if (more) text += ` ${more}`;
    if (ds.filtered) text += ` Data Filter: ${ds.nrow} of ${ds.nrow_total} rows used.`;
    return { text, structuredContent: { platform, ...r, columns: ds.meta.map((m) => ({ name: m.name, type: m.type })) } };
  },
  async checks(call, ctx) {
    const out = [];
    const biv = await call({ dataset: ctx.dataset, filename: 'chk_fit', y: 'weight', x: 'height' });
    const b = biv.structuredContent ?? {};
    out.push({ label: 'fit_y_by_x bivariate returns summary_of_fit and a 60-point grid', ok: b.platform === 'bivariate' && !!b.fit?.summary_of_fit && b.fit?.grid?.length === 60 && b.fit?.fitted?.length === 60, detail: biv.content?.[0]?.text?.slice(0, 90) });
    out.push({ label: 'fit_y_by_x bivariate text carries RSquare, RMSE and Prob > F', ok: /RSquare/.test(biv.content?.[0]?.text ?? '') && /Prob > F/.test(biv.content?.[0]?.text ?? '') && /RMSE/.test(biv.content?.[0]?.text ?? '') });
    const ow = await call({ dataset: ctx.dataset, filename: 'chk_fit', y: 'height', x: 'sex' });
    const o = ow.structuredContent ?? {};
    out.push({ label: 'fit_y_by_x oneway on height by sex returns two groups and a Welch t', ok: o.platform === 'oneway' && o.groups?.length === 2 && typeof o.welch_t?.t_ratio === 'number', detail: `${o.groups?.length} groups` });
    out.push({ label: 'fit_y_by_x Welch difference and t ratio have the same sign', ok: Math.sign(o.welch_t?.difference) === Math.sign(o.welch_t?.t_ratio), detail: `diff ${o.welch_t?.difference?.toFixed(3)}, t ${o.welch_t?.t_ratio?.toFixed(3)}` });
    const ct = await call({ dataset: ctx.dataset2, filename: 'chk_fit', y: 'qc', x: 'group' });
    const c = ct.structuredContent ?? {};
    out.push({ label: 'fit_y_by_x contingency on qc by group returns tests', ok: c.platform === 'contingency' && c.tests?.length === 2 && c.counts?.length === c.x_levels?.length, detail: `${c.x_levels?.length} x ${c.y_levels?.length}` });
    const sa = await call({ dataset: ctx.dataset, filename: 'chk_fit', y: 'sex', x: 'age', x_nominal: true });
    out.push({ label: 'fit_y_by_x contingency on sex by age (age as nominal) returns tests', ok: sa.structuredContent?.platform === 'contingency' && sa.structuredContent?.tests?.length === 2 });
    const lg = await call({ dataset: ctx.dataset, filename: 'chk_fit', y: 'sex', x: 'height' });
    const L = lg.structuredContent ?? {};
    out.push({ label: 'fit_y_by_x logistic on sex by height returns the Whole Model Test, two parameter estimates and a 60-point curve', ok: L.platform === 'logistic' && L.levels?.join() === 'F,M' && L.whole_model?.df === 1 && L.whole_model?.neg_loglik_difference >= 0 && L.parameter_estimates?.length === 2 && L.curve?.grid?.length === 60 && L.curve?.cumulative?.length === 2 && L.points?.x?.length === 48, detail: lg.content?.[0]?.text?.slice(0, 90) });
    out.push({ label: 'fit_y_by_x logistic Full + Difference = Reduced and Wald ChiSquare = (estimate / std error)^2', ok: Math.abs(L.whole_model?.neg_loglik_full + L.whole_model?.neg_loglik_difference - L.whole_model?.neg_loglik_reduced) < 1e-9 && Math.abs(L.parameter_estimates?.[1]?.chisq - (L.parameter_estimates?.[1]?.estimate / L.parameter_estimates?.[1]?.std_error) ** 2) < 1e-9 * Math.max(1, L.parameter_estimates?.[1]?.chisq) });
    out.push({ label: 'fit_y_by_x logistic text carries the Whole Model Test and RSquare (U); height has replicates so Lack of Fit appears', ok: /Whole Model Test/.test(lg.content?.[0]?.text ?? '') && /RSquare \(U\)/.test(lg.content?.[0]?.text ?? '') && L.lack_of_fit?.rows?.length === 3 && L.lack_of_fit.rows[0].df + L.lack_of_fit.rows[1].df === L.lack_of_fit.rows[2].df && /Lack of Fit/.test(lg.content?.[0]?.text ?? ''), detail: L.lack_of_fit ? `${L.lack_of_fit.rows[0].df}+${L.lack_of_fit.rows[1].df}=${L.lack_of_fit.rows[2].df}` : 'none' });
    const lq = await call({ dataset: ctx.dataset2, filename: 'chk_fit', y: 'qc', x: 'gene_a' });
    out.push({ label: 'fit_y_by_x logistic on qc by gene_a (measures) is a logistic report', ok: lq.structuredContent?.platform === 'logistic' && lq.structuredContent?.levels?.length === 2 && lq.structuredContent?.parameter_estimates?.[1]?.term === 'gene_a' });
    const l3 = await call({ dataset: ctx.dataset2, filename: 'chk_fit', y: 'group', x: 'gene_a' });
    out.push({ label: 'fit_y_by_x logistic with three levels of Y errors saying two levels are supported', ok: l3.isError === true && /two levels/.test(l3.content?.[0]?.text ?? ''), detail: l3.content?.[0]?.text?.slice(0, 80) });
    const sepT = await ctx.loadTable('sex,height\nF,130\nF,131\nF,133\nM,135\nM,136\nM,139\n', 'separated');
    const ls = await call({ dataset: sepT.id, filename: 'chk_fit', y: 'sex', x: 'height' });
    out.push({ label: 'fit_y_by_x logistic on data where one level sits below the other (complete separation) errors instead of reporting huge coefficients', ok: ls.isError === true && /separated/.test(ls.content?.[0]?.text ?? ''), detail: ls.content?.[0]?.text?.slice(0, 90) });
    const d2 = await call({ dataset: ctx.dataset, filename: 'chk_fit', y: 'weight', x: 'height', degree: 2 });
    out.push({ label: 'fit_y_by_x degree 2 returns three coefficients', ok: d2.structuredContent?.fit?.coefficients?.length === 3 && d2.structuredContent?.fit?.parameter_estimates?.length === 3, detail: d2.structuredContent?.fit?.parameter_estimates?.map((p) => p.term).join(' | ') });
    const lf = await call({ dataset: ctx.dataset, filename: 'chk_fit', y: 'weight', x: 'age' });
    const rows = lf.structuredContent?.fit?.lack_of_fit?.rows;
    out.push({ label: 'fit_y_by_x lack of fit appears when X has replicates (weight by age)', ok: rows?.length === 3 && rows[0].df + rows[1].df === rows[2].df, detail: rows ? `${rows[0].df}+${rows[1].df}=${rows[2].df}` : 'none' });
    const lg2 = await call({ dataset: ctx.dataset2, filename: 'chk_fit', y: 'score', x: 'gene_a', log_x: true, log_y: true });
    out.push({ label: 'fit_y_by_x log_x and log_y label the equation with Log10', ok: /Log10\(score\)/.test(lg2.structuredContent?.fit?.equation ?? '') && /Log10\(gene_a\)/.test(lg2.structuredContent?.fit?.equation ?? ''), detail: lg2.structuredContent?.fit?.equation });
    // Data Filter (applied by the server before run): one level of X left gives the oneway error; a filtered bivariate fit uses fewer rows.
    const f1 = await call({ dataset: ctx.dataset, filename: 'chk_fit', y: 'height', x: 'sex', filter: [{ column: 'sex', in: ['F'] }] });
    out.push({ label: 'fit_y_by_x filter keeping one level of sex makes the oneway report fail with the needs-2-levels error', ok: f1.isError === true && /2 levels/.test(f1.content?.[0]?.text ?? ''), detail: f1.content?.[0]?.text?.slice(0, 80) });
    const f2 = await call({ dataset: ctx.dataset, filename: 'chk_fit', y: 'weight', x: 'height', filter: [{ column: 'sex', in: ['F'] }] });
    out.push({ label: 'fit_y_by_x filter on sex halves the bivariate n and reports rows used', ok: f2.structuredContent?.n === 24 && f2.structuredContent?._nrow === 24 && f2.structuredContent?._nrow_total === 48 && /24 of 48 rows/.test(f2.content?.[0]?.text ?? ''), detail: `n ${f2.structuredContent?.n}` });
    const f3 = await call({ dataset: ctx.dataset, filename: 'chk_fit', y: 'height', x: 'sex', filter: [{ column: 'age', min: 14, max: 17 }] });
    out.push({ label: 'fit_y_by_x continuous filter on age keeps both sexes and shrinks the oneway groups', ok: f3.structuredContent?.groups?.length === 2 && f3.structuredContent.n < 40 && f3.structuredContent._filter_columns?.length === 5, detail: `n ${f3.structuredContent?.n}` });
    // Options menu items
    const sp = await call({ dataset: ctx.dataset, filename: 'chk_fit', y: 'weight', x: 'height', options: ['fit_line', 'spline'], spline_lambda: 1 });
    const spl = sp.structuredContent?.fits?.find((f) => f.id === 'spline');
    out.push({ label: 'fit_y_by_x spline returns a 60-point curve with R-Square and sum of squares error', ok: spl?.grid?.length === 60 && spl?.fitted?.length === 60 && spl.rsquare > 0 && spl.sse > 0 && /Smoothing Spline Fit/.test(sp.content?.[0]?.text ?? ''), detail: spl ? `R2 ${spl.rsquare?.toFixed(3)}` : 'no spline' });
    const sm = await call({ dataset: ctx.dataset, filename: 'chk_fit', y: 'weight', x: 'height', options: ['fit_mean', 'fit_line', 'poly2', 'orthogonal', 'ellipse95', 'nonpar'] });
    const ids = sm.structuredContent?.fits?.map((f) => f.id).join(',');
    out.push({ label: 'fit_y_by_x several fits at once return one object each, plus ellipse and nonparametric correlation', ok: ids === 'fit_mean,fit_line,poly2,orthogonal' && sm.structuredContent?.ellipses?.length === 1 && sm.structuredContent?.nonpar?.spearman?.p < 0.05 && sm.structuredContent?.fits?.[3]?.slope > 0, detail: ids });
    const tk = await call({ dataset: ctx.dataset2, filename: 'chk_fit', y: 'score', x: 'group', options: ['tukey', 'student', 'means_sd', 'densities'] });
    const k = tk.structuredContent?.groups?.length;
    out.push({ label: 'fit_y_by_x Tukey table has k(k-1)/2 rows with connecting letters', ok: k === 3 && tk.structuredContent?.tukey?.pairs?.length === k * (k - 1) / 2 && tk.structuredContent?.tukey?.letters?.length === k && tk.structuredContent?.student?.pairs?.length === 3 && tk.structuredContent?.means_sd?.length === 3 && tk.structuredContent?.densities?.curves?.length === 3, detail: `k ${k}, pairs ${tk.structuredContent?.tukey?.pairs?.length}` });
    const uv = await call({ dataset: ctx.dataset2, filename: 'chk_fit', y: 'score', x: 'group', options: ['unequal_var', 'wilcoxon'] });
    const lev = uv.structuredContent?.variance_tests?.tests?.find((t) => t.test === 'Levene');
    out.push({ label: 'fit_y_by_x unequal variances returns Levene, Brown-Forsythe, Bartlett and Welch ANOVA p-values', ok: typeof lev?.prob === 'number' && uv.structuredContent.variance_tests.tests.length >= 3 && typeof uv.structuredContent.variance_tests.welch_anova?.prob === 'number' && typeof uv.structuredContent.rank_sums?.kruskal?.prob === 'number', detail: `Levene p ${lev?.prob?.toFixed(4)}` });
    const fx = await call({ dataset: ctx.dataset2, filename: 'chk_fit', y: 'qc', x: 'group', filter: [{ column: 'group', in: ['ctrl', 'high'] }], options: ['fisher', 'relrisk', 'oddsratio'] });
    out.push({ label: 'fit_y_by_x Fisher exact, relative risk and odds ratio work on a 2 x 2 table', ok: fx.structuredContent?.twobytwo === true && fx.structuredContent?.fisher?.two_tail >= 0 && fx.structuredContent?.odds_ratio?.estimate > 0 && fx.structuredContent?.relative_risk?.length === 2 && /Fisher/.test(fx.content?.[0]?.text ?? ''), detail: `2-tail ${fx.structuredContent?.fisher?.two_tail?.toFixed(4)}` });
    // assumptions, advice, effect sizes, equivalence
    const close = (a, b, tol = 1e-9) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b));
    const txt = (r) => r.content?.[0]?.text ?? '';
    const aw = await call({ dataset: ctx.dataset2, filename: 'chk_fit', y: 'gene_c', x: 'group', equivalence_margin: 1 });
    const A = aw.structuredContent ?? {};
    out.push({ label: 'fit_y_by_x oneway carries an Assumptions node: residual and per-level Shapiro-Wilk, three variance tests, outlier and balance summaries', ok: A.assumptions?.k === 3 && A.assumptions?.n === 120 && A.assumptions.normality?.groups?.length === 3 && A.assumptions.normality.residuals?.p > 0 && A.assumptions.normality.residuals.p <= 1 && typeof A.assumptions.variance?.brown_forsythe_p === 'number' && typeof A.assumptions.variance?.levene_p === 'number' && typeof A.assumptions.variance?.bartlett_p === 'number' && A.assumptions.balance?.min_n === 40 && A.assumptions.outliers?.threshold === 3, detail: `SW p ${A.assumptions?.normality?.residuals?.p?.toFixed(4)}` });
    const vt = (await call({ dataset: ctx.dataset2, filename: 'chk_fit', y: 'gene_c', x: 'group', options: ['unequal_var'] })).structuredContent?.variance_tests?.tests?.find((t) => t.test === 'Brown-Forsythe');
    out.push({ label: 'fit_y_by_x the Brown-Forsythe p in the Assumptions node is the one the Unequal Variances report shows', ok: close(A.assumptions?.variance?.brown_forsythe_p, vt?.prob), detail: `${A.assumptions?.variance?.brown_forsythe_p} vs ${vt?.prob}` });
    const cav = A.advice?.find((a) => a.level === 'caution' && a.option === 'unequal_var');
    out.push({ label: 'fit_y_by_x unequal variances (gene_c by group, Brown-Forsythe p below 0.05) give a caution that offers the unequal_var report, listed first, and the text for the model carries it', ok: !!cav && /Welch/.test(cav.text) && A.advice[0].level === 'caution' && A.assumptions.variance.brown_forsythe_p < 0.05 && txt(aw).includes('Assumption checks (caution)') && txt(aw).includes(cav.text), detail: cav?.text?.slice(0, 70) });
    out.push({ label: 'fit_y_by_x advice lines are { level, text, option? } with a known level and the ok line comes last', ok: Array.isArray(A.advice) && A.advice.every((a) => ['ok', 'note', 'caution'].includes(a.level) && typeof a.text === 'string') && A.advice.at(-1).level === 'ok' && A.advice.every((a, i) => i === 0 || ['caution', 'note', 'ok'].indexOf(A.advice[i - 1].level) <= ['caution', 'note', 'ok'].indexOf(a.level)) });
    const ok0 = await call({ dataset: ctx.dataset, filename: 'chk_fit', y: 'height', x: 'sex' });
    const O = ok0.structuredContent ?? {};
    out.push({ label: 'fit_y_by_x height by sex (nothing wrong) gets one ok line and no caution in the text', ok: O.advice?.length === 1 && O.advice[0].level === 'ok' && !txt(ok0).includes('Assumption checks') && O.assumptions?.outliers?.count === 0 });
    const sx = O.effect_sizes?.pairs?.[0], gF = O.groups?.[0], gM = O.groups?.[1];
    const nrm = (await call({ dataset: ctx.dataset, filename: 'chk_fit', y: 'height', x: 'sex', effect_interval: 'normal' })).structuredContent?.effect_sizes;
    const nx = nrm?.pairs?.[0];
    out.push({ label: 'fit_y_by_x effect_interval normal keeps the large-sample interval d +/- 1.96 sqrt((n1+n2)/(n1 n2) + d^2/(2(n1+n2))) and says so; the default says noncentral_t and is a little wider', ok: nrm?.interval_method === 'normal' && O.effect_sizes?.interval_method === 'noncentral_t' && close(nx.d_upper - nx.cohen_d, 1.959963984540054 * Math.sqrt((nx.n1 + nx.n2) / (nx.n1 * nx.n2) + nx.cohen_d ** 2 / (2 * (nx.n1 + nx.n2))), 1e-9) && (sx.d_upper - sx.d_lower) > (nx.d_upper - nx.d_lower) * 0.99, detail: `nct ${sx?.d_lower?.toFixed(3)} to ${sx?.d_upper?.toFixed(3)}, normal ${nx?.d_lower?.toFixed(3)} to ${nx?.d_upper?.toFixed(3)}` });
    const pooledSd = Math.sqrt(((gF.n - 1) * gF.std_dev ** 2 + (gM.n - 1) * gM.std_dev ** 2) / (gF.n + gM.n - 2));
    out.push({ label: "fit_y_by_x Cohen's d = (mean F - mean M) / pooled SD of the two levels, Hedges' g is d shrunk toward 0 by about 1 - 3/(4 df - 1), and the default interval (noncentral t) contains d", ok: sx?.level === 'F' && sx?.level2 === 'M' && close(sx.cohen_d, (gF.mean - gM.mean) / pooledSd) && Math.abs(sx.hedges_g) < Math.abs(sx.cohen_d) && close(sx.hedges_g / sx.cohen_d, 1 - 3 / (4 * 46 - 1), 2e-3) && sx.d_lower < sx.cohen_d && sx.cohen_d < sx.d_upper, detail: `d ${sx?.cohen_d?.toFixed(4)}, g ${sx?.hedges_g?.toFixed(4)}` });
    out.push({ label: 'fit_y_by_x eta squared equals the ANOVA RSquare, omega squared is smaller, and with two levels d^2 = F x (1/n1 + 1/n2) up to the pooled SD', ok: close(O.effect_sizes?.eta_squared, O.summary_of_fit?.rsquare) && O.effect_sizes.omega_squared <= O.effect_sizes.eta_squared && close(sx.cohen_d ** 2, O.anova[0].f_ratio * (1 / gF.n + 1 / gM.n), 1e-9), detail: `eta2 ${O.effect_sizes?.eta_squared?.toFixed(4)}, omega2 ${O.effect_sizes?.omega_squared?.toFixed(4)}` });
    out.push({ label: 'fit_y_by_x effect sizes appear in the text for the model', ok: /Effect sizes: eta squared/.test(txt(ok0)) && /Cohen's d/.test(txt(ok0)) });
    const eq = await call({ dataset: ctx.dataset, filename: 'chk_fit', y: 'height', x: 'sex', equivalence_margin: 3, equivalence_unequal_var: true });
    const E = eq.structuredContent?.equivalence, ep = E?.pairs?.[0], W = eq.structuredContent?.welch_t;
    out.push({ label: 'fit_y_by_x Welch TOST for two levels reproduces the Welch t test: same DF and std error, 90% interval = difference +/- t(0.95) se, equivalent exactly when it lies inside the margin', ok: E?.method === 'Welch' && close(ep?.df, W?.df) && close(ep?.std_error, Math.abs(W.difference / W.t_ratio)) && close(Math.abs(ep.difference), Math.abs(W.difference)) && close(ep.upper - ep.lower, 2 * ep.std_error * 1.67866962997, 1e-8) && ep.equivalent === (ep.lower > -3 && ep.upper < 3) && close(ep.p, Math.max(ep.p_lower, ep.p_upper)) && ep.equivalent === (ep.p < 0.05) && close(E.level, 0.9) && /Equivalence \(TOST/.test(txt(eq)), detail: `p ${ep?.p?.toFixed(4)}, ${ep?.equivalent ? 'equivalent' : 'not shown'}` });
    const eq2 = await call({ dataset: ctx.dataset, filename: 'chk_fit', y: 'height', x: 'sex', equivalence_margin: 0.5 });
    const ep2 = eq2.structuredContent?.equivalence?.pairs?.[0], mse = eq2.structuredContent?.anova?.[1]?.ms;
    out.push({ label: 'fit_y_by_x pooled TOST uses the ANOVA error: std error = sqrt(MSE (1/n1 + 1/n2)), DF = error DF, and a tight margin is not shown equivalent while a wide one is', ok: close(ep2?.std_error, Math.sqrt(mse * (1 / 24 + 1 / 24))) && ep2.df === 46 && ep2.equivalent === false && ep2.p > 0.05 && ep?.p_lower >= 0 && eq2.structuredContent.equivalence.method === 'pooled', detail: `p ${ep2?.p?.toFixed(4)}` });
    const noa = await call({ dataset: ctx.dataset, filename: 'chk_fit', y: 'height', x: 'sex', assumptions: false });
    out.push({ label: 'fit_y_by_x assumptions: false leaves the Assumptions node and advice out (effect sizes stay)', ok: noa.structuredContent?.assumptions === undefined && noa.structuredContent?.advice === undefined && noa.structuredContent?.effect_sizes?.pairs?.length === 1 });
    const bm = await call({ dataset: ctx.dataset2, filename: 'chk_fit', y: 'gene_a', x: 'score' });
    const B = bm.structuredContent ?? {};
    out.push({ label: 'fit_y_by_x bivariate gene_a by score carries residual Shapiro-Wilk, a studentized Breusch-Pagan test, Cook influence and a constant-variance caution', ok: B.assumptions?.n === 120 && B.assumptions?.degree === 1 && B.assumptions.breusch_pagan?.df === 1 && B.assumptions.breusch_pagan.p < 0.05 && close(B.assumptions.influence?.threshold, 4 / 120) && B.assumptions.influence.items.every((q) => q.cooks > 4 / 120) && B.advice?.some((a) => a.level === 'caution' && /Breusch-Pagan/.test(a.text)) && /Breusch-Pagan/.test(txt(bm)), detail: `BP p ${B.assumptions?.breusch_pagan?.p?.toFixed(4)}` });
    const b1 = await call({ dataset: ctx.dataset, filename: 'chk_fit', y: 'weight', x: 'age' });
    const lof = b1.structuredContent?.fit?.lack_of_fit?.rows?.[0], alof = b1.structuredContent?.assumptions?.lack_of_fit;
    out.push({ label: 'fit_y_by_x the lack-of-fit p in the Assumptions node is the Lack Of Fit table\'s (weight by age has replicated X)', ok: close(alof?.prob_f, lof?.prob_f) && close(alof?.f_ratio, lof?.f_ratio) && alof?.df === lof?.df, detail: `p ${alof?.prob_f?.toFixed(4)}` });
    const b2 = await call({ dataset: ctx.dataset, filename: 'chk_fit', y: 'weight', x: 'height', degree: 2 });
    out.push({ label: 'fit_y_by_x bivariate degree 2 checks the quadratic fit (degree 2 in the assumptions, Breusch-Pagan on two terms)', ok: b2.structuredContent?.assumptions?.degree === 2 && b2.structuredContent.assumptions.breusch_pagan?.df === 2 });
    const f32 = await call({ dataset: ctx.dataset2, filename: 'chk_fit', y: 'qc', x: 'group', options: ['fisher'] });
    out.push({ label: 'fit_y_by_x Fisher on a table that is not 2 x 2 says so instead of failing', ok: f32.isError !== true && f32.structuredContent?.twobytwo === false && /2 x 2/.test(f32.content?.[0]?.text ?? '') });
    const close2 = (a, b, tol = 1e-9) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b));
    const welchSe = (a, b) => { const v = (s) => { const m = s.reduce((p, q) => p + q, 0) / s.length; return s.reduce((p, q) => p + (q - m) ** 2, 0) / (s.length - 1) / s.length; }; return Math.sqrt(v(a) + v(b)); };
    // Synthetic tables go in through load_table (the checks run in check.mjs, which got the server URL as its argument).
    const url = process.argv.find((a) => /^https?:\/\//.test(a)) ?? 'http://127.0.0.1:3030/mcp';
    let rid = 9600;
    const loadCsv = async (cols, name) => {
      const names = Object.keys(cols), n = cols[names[0]].length;
      const csv = [names.join(','), ...Array.from({ length: n }, (_, i) => names.map((k) => (cols[k][i] == null ? '' : cols[k][i])).join(','))].join('\n');
      const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++rid, method: 'tools/call', params: { name: 'load_table', arguments: { content: csv, name } } }) });
      const body = await res.text();
      const line = body.split('\n').map((l) => l.replace(/^data: /, '').trim()).filter((l) => l.startsWith('{')).pop();
      return JSON.parse(line).result.structuredContent.id;
    };
    // degenerate inputs get a plain message; levels that look like numbers sort numerically; the Welch t ratio has the sign of its difference.
    const err = async (label, cols, args, re) => { const r = await call({ dataset: await loadCsv(cols, 'i1_fit'), filename: 'chk_fit', ...args }); out.push({ label: `fit_y_by_x ${label}`, ok: r.isError === true && re.test(r.content?.[0]?.text ?? ''), detail: (r.content?.[0]?.text ?? '').slice(0, 110) }); };
    await err('a constant X is an error that names it (a line needs X to vary)', { x: [3, 3, 3, 3, 3], y: [1, 2, 3, 4, 5] }, { y: 'y', x: 'x' }, /single value.*X to vary/);
    await err('a constant Y is an error that names it', { x: [1, 2, 3, 4, 5], y: [7, 7, 7, 7, 7] }, { y: 'y', x: 'x' }, /'y' has a single value/);
    await err('two rows is an error (needs at least 3)', { x: [1, 2], y: [3, 5] }, { y: 'y', x: 'x' }, /at least 3/);
    await err('a quadratic on two distinct X values is an error', { x: [1, 1, 2, 2, 1, 2], y: [1, 2, 3, 4, 2, 3] }, { y: 'y', x: 'x', degree: 2 }, /distinct values/);
    await err('one-way with every level a single observation is an error', { g: ['a', 'b', 'c', 'd', 'e'], y: [1, 2, 3, 4, 5] }, { y: 'y', x: 'g' }, /single observation/);
    await err('one-way with one level is an error', { g: ['a', 'a', 'a', 'a'], y: [1, 2, 3, 4] }, { y: 'y', x: 'g' }, /only one level/);
    await err('a contingency table with one level is an error', { a: ['u', 'u', 'u', 'u'], b: ['p', 'q', 'p', 'q'] }, { y: 'b', x: 'a' }, /only one level/);
    await err('values beyond 1e100 are refused with advice to rescale', { x: [1, 2, 3, 4, 5], y: [1e200, 2e200, 3e200, 5e200, 4e200] }, { y: 'y', x: 'x' }, /beyond 1e100/);
    const nl = await call({ dataset: await loadCsv({ g: [10, 2, 1, 10, 2, 1, 10, 2, 1], y: [5, 3, 1, 6, 4, 2, 7, 5, 3.5] }, 'i1_levels'), filename: 'chk_fit', y: 'y', x: 'g', x_nominal: true });
    out.push({ label: 'fit_y_by_x a numeric column declared nominal orders its levels numerically (1, 2, 10), not as text', ok: nl.structuredContent?.groups?.map((q) => q.level).join() === '1,2,10', detail: nl.structuredContent?.groups?.map((q) => q.level).join() });
    const wt = await call({ dataset: await loadCsv({ g: ['a', 'a', 'a', 'a', 'b', 'b', 'b', 'b'], y: [1, 2, 3, 2.5, 7, 8, 7.5, 9] }, 'i1_welch'), filename: 'chk_fit', y: 'y', x: 'g' });
    const WT = wt.structuredContent?.welch_t;
    out.push({ label: 'fit_y_by_x Welch t ratio equals difference (level 2 - level 1) over the Welch standard error, in both signs', ok: WT && WT.difference > 0 && close2(WT.t_ratio, WT.difference / welchSe([1, 2, 3, 2.5], [7, 8, 7.5, 9])) && (await (async () => { const r = await call({ dataset: await loadCsv({ g: ['b', 'b', 'b', 'b', 'a', 'a', 'a', 'a'], y: [1, 2, 3, 2.5, 7, 8, 7.5, 9] }, 'i1_welch2'), filename: 'chk_fit', y: 'y', x: 'g' }); const V = r.structuredContent?.welch_t; return V.difference < 0 && V.t_ratio < 0 && close2(V.t_ratio, V.difference / welchSe([7, 8, 7.5, 9], [1, 2, 3, 2.5])); })()), detail: `t ${WT?.t_ratio}, diff ${WT?.difference}` });
    return out;
  },
};
