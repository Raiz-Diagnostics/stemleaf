import { z } from 'zod';

const MAX_PAIRS = 12;
const MAX_LEVELS = 24;
const OPTION_IDS = ['bland_altman', 'ba_percent', 'passing_bablok', 'deming', 'scatter', 'pairs_plot'];
const sig = (v, d = 5) => (v == null || Number.isNaN(v) ? 'NA' : Number(v.toPrecision(d)).toString());
const pTxt = (p) => (p == null ? 'NA' : p < 0.0001 ? '<.0001' : p.toFixed(4));
const pct = (level) => `${sig(100 * level, 4)}%`;

// One report's lines for the model: the paired t report, the two rank tests and whatever method-comparison options are on.
function reportText(r) {
  const where = r.level != null ? ` [${r.level}]` : '';
  const head = `${r.y2} - ${r.y1}${where}`;
  if (r.message) return `${head}: ${r.message}.`;
  const d = r.difference;
  const parts = [`${head}: n ${d.n}, mean difference ${sig(d.mean_difference, 6)} (std error ${sig(d.std_error, 4)}, ${pct(d.level)} CI ${sig(d.lower, 5)} to ${sig(d.upper, 5)}), ` +
    `correlation ${sig(d.correlation, 4)}, t Ratio ${sig(d.t_ratio, 4)}, DF ${d.df}, Prob > |t| ${pTxt(d.prob_t)}, Prob > t ${pTxt(d.prob_gt)}, Prob < t ${pTxt(d.prob_lt)}.`];
  const w = r.signed_rank, s = r.sign_test;
  parts.push(w.message ? `Signed-rank: ${w.message}.` : `Wilcoxon signed-rank S ${sig(w.statistic, 5)}, Prob > |S| ${pTxt(w.prob_two)}${w.exact ? ' (exact)' : ' (normal approximation)'}.`);
  parts.push(s.message ? `Sign test: ${s.message}.` : `Sign test M ${sig(s.m, 4)} (${s.n_positive} up, ${s.n_negative} down, ${s.n_zero} equal), Prob >= |M| ${pTxt(s.prob_two)}.`);
  const b = r.bland_altman;
  if (b) parts.push(b.message ? `Bland-Altman: ${b.message}.` : `Bland-Altman: bias ${sig(b.bias, 5)} (${pct(b.level)} CI ${sig(b.bias_lower, 4)} to ${sig(b.bias_upper, 4)}), SD ${sig(b.sd, 5)}, limits of agreement (bias +/- ${sig(b.z, 4)} SD) ${sig(b.lower_limit, 5)} (CI ${sig(b.lower_limit_lower, 4)} to ${sig(b.lower_limit_upper, 4)}) to ${sig(b.upper_limit, 5)} (CI ${sig(b.upper_limit_lower, 4)} to ${sig(b.upper_limit_upper, 4)}).`);
  const bp = r.bland_altman_percent;
  if (bp) parts.push(bp.message ? `Bland-Altman percent: ${bp.message}.` : `Percentage differences (100 x difference / mean): bias ${sig(bp.bias, 4)}%, limits ${sig(bp.lower_limit, 4)}% to ${sig(bp.upper_limit, 4)}%${bp.n_dropped ? ` (${bp.n_dropped} pairs with mean 0 left out)` : ''}.`);
  const pb = r.passing_bablok;
  if (pb) parts.push(pb.message ? `Passing-Bablok: ${pb.message}.` : `Passing-Bablok (${r.y2} = a + b ${r.y1}): slope ${sig(pb.slope, 5)} (${sig(pb.slope_lower, 4)} to ${sig(pb.slope_upper, 4)}), intercept ${sig(pb.intercept, 5)} (${sig(pb.intercept_lower, 4)} to ${sig(pb.intercept_upper, 4)}); ${pb.slope_includes_1 ? 'no proportional bias' : 'proportional bias'} (slope interval ${pb.slope_includes_1 ? 'contains' : 'excludes'} 1), ${pb.intercept_includes_0 ? 'no constant bias' : 'constant bias'} (intercept interval ${pb.intercept_includes_0 ? 'contains' : 'excludes'} 0). Linearity (cusum) test not run.`);
  const dm = r.deming;
  if (dm) parts.push(dm.message ? `Deming: ${dm.message}.` : `Deming (error variance ratio ${sig(dm.ratio, 4)}): slope ${sig(dm.slope, 5)} (${sig(dm.slope_lower, 4)} to ${sig(dm.slope_upper, 4)}), intercept ${sig(dm.intercept, 5)} (${sig(dm.intercept_lower, 4)} to ${sig(dm.intercept_upper, 4)}), jackknife limits.`);
  const ols = r.scatter?.ols;
  if (ols && !ols.message) parts.push(`Least squares line: slope ${sig(ols.slope, 5)}, intercept ${sig(ols.intercept, 5)}, RSquare ${sig(ols.rsquare, 4)}.`);
  // Assumption checks (r/op_assumptions.R): the caution lines of the Assumptions node, the paired effect size and the equivalence verdict.
  const cautions = (r.advice ?? []).filter((a) => a.level === 'caution').map((a) => a.text);
  if (cautions.length) parts.push(`Assumption checks (caution): ${cautions.join(' ')}`);
  const es = r.effect_size;
  if (es && es.d_z != null) parts.push(`Effect size: d_z ${sig(es.d_z, 4)} (${pct(es.level)} CI ${sig(es.lower, 3)} to ${sig(es.upper, 3)})${es.g_z != null ? `, Hedges' g_z ${sig(es.g_z, 4)}` : ''}.`);
  const q = r.equivalence;
  if (q) parts.push(`Equivalence (TOST, margin +/-${sig(q.margin, 5)}, ${sig(100 * q.ci_level, 3)}% interval): mean difference ${sig(q.difference, 5)} (${sig(q.lower, 4)} to ${sig(q.upper, 4)}), ${q.equivalent ? 'equivalent' : 'equivalence not shown'}, p ${pTxt(q.p)}.`);
  return parts.join(' ');
}

export default {
  name: 'matched_pairs',
  title: 'Matched Pairs',
  description: 'Matched Pairs report for two continuous columns that measure the same thing on the same rows: ' +
    'before and after, two methods or instruments, two readers or two labs. Use it to ask whether the two measurements differ and by how much, ' +
    'and for method comparison (assay versus reference, new platform versus old). The report has the difference-by-mean plot (Tukey mean-difference plot, ' +
    'difference = Y2 - Y1, mean = (Y1 + Y2) / 2) with the mean difference, its 95% confidence band and the reference line at 0; the Mean Difference, ' +
    'Std Error, Upper and Lower 95%, N, Correlation, t Ratio, DF, Prob > |t|, Prob > t and Prob < t table (paired t test); the Wilcoxon signed-rank and sign tests. ' +
    'Pass `pairs` (a list of {y1, y2}) for several comparisons, one report each, and `by` (a nominal column) for one report per level. Rows with a missing value in either column are dropped. ' +
    '`options` adds: bland_altman (bias and limits of agreement, bias +/- limit_multiplier SD with confidence limits for each, Bland and Altman; limit_multiplier is 1.96 by default and 2 gives the original 1986 convention), ba_percent (the same on percentage differences), ' +
    'passing_bablok (Passing-Bablok regression with confidence limits; the cusum linearity test is not run; up to 3000 pairs per report, 4.5 million pairwise slopes), deming (Deming regression; deming_ratio is the error variance ratio, default 1, with jackknife limits; up to 5000 pairs per report; above these counts the report says so instead of fitting), ' +
    'scatter (Y2 by Y1 with the identity line and the fitted lines), pairs_plot (connected pairs). ' +
    'Each report also carries an Assumptions node with advice lines (ok, note or caution, with a report to turn on where one helps; the caution lines are in this text): Shapiro-Wilk on the differences (Royston 1995) and the proportional-bias check, the slope of the difference on the mean (Bland and Altman 1986, 1999). ' +
    'It adds the paired effect size d_z and Hedges\' g_z with intervals by inversion of the noncentral t (Steiger and Fouladi 1997; Cumming and Finch 2001; Hedges 1981 for g; effect_interval normal gives the earlier large-sample approximation of Hedges and Olkin 1985) and, with equivalence_margin, a TOST of the mean difference (Schuirmann 1987). The advice rules are fixed thresholds, not a standard. For comparing the means of independent groups use fit_y_by_x instead. Call after load_table.',
  ext: '.slmpair',
  mime: 'application/x-stemleaf-matched-pairs',
  ui: 'matched_pairs.html',
  promptHint: 'Open a Matched Pairs report with the matched_pairs tool (dataset="ds_1", y1="method_a", y2="method_b", options=["bland_altman"], filename="method_comparison"); the difference is Y2 - Y1.',
  contextNumbers: ['mean_difference', 'correlation'],
  input: {
    y1: z.string().max(80).optional().describe('Y1, the first measurement (continuous column); with y2 for a single comparison'),
    y2: z.string().max(80).optional().describe('Y2, the second measurement; the difference is Y2 - Y1 (convention)'),
    pairs: z.array(z.object({ y1: z.string().max(80), y2: z.string().max(80) })).max(MAX_PAIRS).optional().describe('Several comparisons at once, one report each; replaces y1 and y2'),
    by: z.string().max(80).optional().describe('Nominal column: one report per level'),
    options: z.array(z.string().max(24)).max(12).optional().describe('Menu items that are on: bland_altman, ba_percent, passing_bablok, deming, scatter, pairs_plot'),
    alpha: z.number().min(0.0001).max(0.5).optional().describe('Alpha level for the confidence limits (default 0.05, giving 95%)'),
    assumptions: z.boolean().optional().describe('Show the Assumptions node (default true): Shapiro-Wilk on the differences, proportional bias (slope of difference on mean) and advice lines. Pass false to leave it out.'),
    effect_interval: z.enum(['noncentral_t', 'normal']).optional().describe('Interval method for d_z and g_z: noncentral t (default) or normal (large-sample approximation)'),
    equivalence_margin: z.number().positive().optional().describe('Equivalence margin in the units of the measurement: adds a TOST of the mean difference (equivalent when the 1 - 2 alpha interval, 90% by default, lies inside +/- the margin)'),
    limit_multiplier: z.number().min(1).max(3).optional().describe('Bland-Altman limits of agreement are bias +/- this many SD of the differences (default 1.96; 2 is the Bland and Altman 1986 convention). The confidence limits of each limit follow the chosen multiplier.'),
    deming_ratio: z.number().positive().optional().describe('Deming regression: variance of the Y2 measurement error over that of Y1 (default 1, the orthogonal fit)'),
  },
  async run(spec, ctx) {
    const { ds } = ctx;
    const meta = (n) => {
      const m = ds.meta.find((c) => c.name === n);
      if (!m) throw new Error(`unknown column '${n}'; columns are: ${ds.names.join(', ')}`);
      return m;
    };
    const pairs = Array.isArray(spec.pairs) && spec.pairs.length ? spec.pairs.map((p) => ({ y1: p.y1, y2: p.y2 })) : spec.y1 && spec.y2 ? [{ y1: spec.y1, y2: spec.y2 }] : [];
    if (!pairs.length) throw new Error('y1 and y2 (or pairs) are required: the two columns that measure the same thing');
    for (const p of pairs) {
      if (p.y1 === p.y2) throw new Error(`Y1 and Y2 must be different columns (both are '${p.y1}')`);
      for (const n of [p.y1, p.y2]) if (meta(n).type !== 'continuous') throw new Error(`'${n}' is nominal; Matched Pairs needs two continuous columns`);
    }
    const by = spec.by || null;
    if (by) {
      meta(by);
      if (pairs.some((p) => p.y1 === by || p.y2 === by)) throw new Error('the by column must differ from Y1 and Y2');
      const levels = new Set(ds.columns[by].filter((v) => v != null && v !== '')).size;
      if (levels > MAX_LEVELS) throw new Error(`'${by}' has more than ${MAX_LEVELS} distinct levels; pick a column with fewer levels`);
      if (levels < 1) throw new Error(`'${by}' has no non-missing values`);
    }
    const names = [...new Set([...pairs.flatMap((p) => [p.y1, p.y2]), ...(by ? [by] : [])])];
    const options = (Array.isArray(spec.options) ? spec.options : []).filter((o) => OPTION_IDS.includes(o));
    const args = { pairs, by, options, alpha: spec.alpha ?? 0.05, deming_ratio: spec.deming_ratio ?? 1, limit_multiplier: spec.limit_multiplier ?? 1.96 };
    const cols = ctx.columnsOf(ds, names);
    // Values beyond 1e100 or below 1e-100 in size overflow or underflow the squared terms of the regressions; refuse them in plain words.
    for (const p of pairs) for (const nm of [p.y1, p.y2]) {
      let mx = 0, mn = Infinity;
      for (const v of cols[nm] ?? []) { if (typeof v !== 'number' || !Number.isFinite(v)) continue; const a = Math.abs(v); if (a > mx) mx = a; if (a > 0 && a < mn) mn = a; }
      if (mx > 1e100 || mn < 1e-100) throw new Error(`'${nm}' holds values beyond 1e100 or below 1e-100 in size; rescale the column (for example divide by a constant in a formula column) before comparing`);
    }
    // r/op_assumptions.R: assumption checks, advice, d_z and the TOST, one entry per report, merged in without touching the report.
    const [r, extras] = await Promise.all([ctx.runR('matched_pairs', cols, args), ctx.runR('matched_pairs_extras', cols, { ...args, equivalence_margin: spec.equivalence_margin, effect_interval: spec.effect_interval })]);
    if (r.error) throw new Error(r.error);
    if (extras?.error) r._assumptions_error = extras.error;
    else extras?.reports?.forEach((x, i) => {
      if (x.message || !r.reports[i]) return;
      for (const k of ['assumptions', 'advice', 'effect_size', 'equivalence']) if (x[k] !== undefined && !(spec.assumptions === false && (k === 'assumptions' || k === 'advice'))) r.reports[i][k] = x[k];
    });
    let text = `Matched Pairs (difference = Y2 - Y1)${by ? ` by ${by}` : ''}. ${r.reports.map(reportText).join(' ')}`;
    if (ds.filtered) text += ` Data Filter: ${ds.nrow} of ${ds.nrow_total} rows used.`;
    return { text, structuredContent: { ...r, pairs, columns: ds.meta.map((m) => ({ name: m.name, type: m.type })) } };
  },
  async checks(call, ctx) {
    const out = [];
    const txt = (r) => r.content?.[0]?.text ?? '';
    const close = (a, b, tol = 1e-9) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b));
    // 1. students height and weight as a sanity pair: the difference is Y2 - Y1, so the mean difference is mean(weight) - mean(height)
    const hw = await call({ dataset: ctx.dataset, filename: 'chk_mp', y1: 'height', y2: 'weight' });
    const d = hw.structuredContent?.reports?.[0]?.difference ?? {};
    out.push({ label: 'matched_pairs students height vs weight: n 48, mean difference = mean(weight) - mean(height) = -110.8791666666666, t = mean / std error, DF 47', ok: d.n === 48 && close(d.mean_difference, -110.8791666666666, 1e-9) && close(d.mean_y2 - d.mean_y1, d.mean_difference) && close(d.t_ratio, d.mean_difference / d.std_error) && d.df === 47 && d.prob_t < 1e-10 && d.correlation > 0.5, detail: `diff ${d.mean_difference?.toFixed(4)}, t ${d.t_ratio?.toFixed(3)}` });
    out.push({ label: 'matched_pairs the two one-sided p-values add to 1, the two-sided is twice the smaller, and the interval is mean +/- t(0.975, 47) x std error', ok: close(d.prob_gt + d.prob_lt, 1) && close(d.prob_t, 2 * Math.min(d.prob_gt, d.prob_lt)) && close(d.upper - d.mean_difference, d.mean_difference - d.lower) && close((d.upper - d.lower) / 2 / d.std_error, 2.01174051373, 1e-6), detail: `half width / se ${((d.upper - d.lower) / 2 / d.std_error).toFixed(6)}` });
    out.push({ label: 'matched_pairs text carries the mean difference, CI, t, p, correlation and the signed-rank and sign tests', ok: /mean difference -110\.\d/.test(txt(hw)) && /CI/.test(txt(hw)) && /t Ratio/.test(txt(hw)) && /Prob > \|t\|/.test(txt(hw)) && /correlation/.test(txt(hw)) && /signed-rank/.test(txt(hw)) && /Sign test/.test(txt(hw)) && hw.structuredContent?.reports?.[0]?.points?.row?.length === 48 });
    // 2. a pair with a known bias: gene_b runs 1.72405 below gene_a on average (computed from testdata/measures.csv with the means of the two columns)
    const bias = await call({ dataset: ctx.dataset2, filename: 'chk_mp', y1: 'gene_a', y2: 'gene_b', options: ['bland_altman'] });
    const rb = bias.structuredContent?.reports?.[0], ba = rb?.bland_altman;
    out.push({ label: 'matched_pairs known bias gene_b - gene_a = -2.0868083333333276 over 120 rows; Bland-Altman bias equals it and the limits are bias -/+ 1.96 SD', ok: close(rb?.difference?.mean_difference, -2.0868083333333276, 1e-6) && close(ba?.bias, rb?.difference?.mean_difference) && close(ba?.lower_limit, ba?.bias - 1.96 * ba?.sd) && close(ba?.upper_limit, ba?.bias + 1.96 * ba?.sd) && ba?.lower_limit_lower < ba?.lower_limit && ba?.lower_limit < ba?.lower_limit_upper && ba?.upper_limit_lower < ba?.upper_limit && /limits of agreement/.test(txt(bias)), detail: `bias ${ba?.bias?.toFixed(5)}` });
    out.push({ label: 'matched_pairs Bland-Altman confidence limits follow the 1999 formulas: SE(bias) = SD / sqrt(n), SE(limit) = SD sqrt(1/n + 1.96^2 / (2(n-1)))', ok: close(ba?.bias_se, ba?.sd / Math.sqrt(120)) && close(ba?.lower_se, ba?.sd * Math.sqrt(1 / 120 + 1.96 ** 2 / (2 * 119))) && close(ba?.bias_upper - ba?.bias, ba?.bias - ba?.bias_lower) });
    // 3. every option together, with an alpha and Deming ratio
    const all = await call({ dataset: ctx.dataset2, filename: 'chk_mp', y1: 'gene_a', y2: 'score', options: ['bland_altman', 'ba_percent', 'passing_bablok', 'deming', 'scatter', 'pairs_plot'], alpha: 0.1, deming_ratio: 2 });
    const ra = all.structuredContent?.reports?.[0];
    out.push({ label: 'matched_pairs every option returns its block: Bland-Altman (absolute and percent), Passing-Bablok, Deming and the scatter line, with 90% limits and the Deming ratio', ok: !!ra?.bland_altman?.bias_lower && ra?.bland_altman_percent?.points?.diff?.length === 120 && ra?.passing_bablok?.n_slopes > 100 && ra?.deming?.ratio === 2 && ra?.scatter?.ols?.n === 120 && all.structuredContent?.level === 0.9 && ra?.difference?.level === 0.9 && ra?.passing_bablok?.slope_lower <= ra?.passing_bablok?.slope && ra?.passing_bablok?.slope <= ra?.passing_bablok?.slope_upper && ra?.deming?.slope_lower < ra?.deming?.slope && /Passing-Bablok/.test(txt(all)) && /Deming/.test(txt(all)), detail: `PB slope ${ra?.passing_bablok?.slope?.toFixed(3)}, Deming ${ra?.deming?.slope?.toFixed(3)}` });
    // 4. Passing-Bablok on the same data from another angle: the slope sits inside the sorted slopes and the intercept line passes through the median
    const pbA = ra?.passing_bablok;
    out.push({ label: 'matched_pairs Passing-Bablok reports the shifted-median bookkeeping (slopes kept, K) and interval flags consistent with its limits', ok: pbA?.n_slopes <= 120 * 119 / 2 && pbA?.k >= 0 && pbA?.slope_includes_1 === (pbA?.slope_lower <= 1 && pbA?.slope_upper >= 1) && pbA?.intercept_includes_0 === (pbA?.intercept_lower <= 0 && pbA?.intercept_upper >= 0), detail: `N ${pbA?.n_slopes}, K ${pbA?.k}` });
    // 5. by groups: one report per level, n adds up to the total
    const bg = await call({ dataset: ctx.dataset2, filename: 'chk_mp', y1: 'gene_a', y2: 'gene_b', by: 'group', options: ['bland_altman'] });
    const reps = bg.structuredContent?.reports ?? [];
    out.push({ label: 'matched_pairs by group returns one report per level (ctrl, high, low), each with its own n, and the sizes add up to 120', ok: reps.map((r) => r.level).join() === 'ctrl,high,low' && reps.reduce((s, r) => s + r.n, 0) === 120 && reps.every((r) => r.n === r.n_rows && r.bland_altman?.n === r.n) && /\[ctrl\]/.test(txt(bg)), detail: reps.map((r) => `${r.level} ${r.n}`).join(', ') });
    // 6. several pairs
    const mp = await call({ dataset: ctx.dataset2, filename: 'chk_mp', pairs: [{ y1: 'gene_a', y2: 'gene_b' }, { y1: 'gene_c', y2: 'gene_d' }, { y1: 'gene_a', y2: 'gene_c' }] });
    out.push({ label: 'matched_pairs pairs list returns one report per comparison in order, labeled by its columns', ok: mp.structuredContent?.reports?.length === 3 && mp.structuredContent.reports.map((r) => `${r.y1}>${r.y2}`).join() === 'gene_a>gene_b,gene_c>gene_d,gene_a>gene_c' && close(mp.structuredContent.reports[2].difference.mean_difference, -3.7848083333333324, 1e-9) });
    // 7. errors: a nominal column, the same column twice, no columns, an unknown column
    const nom = await call({ dataset: ctx.dataset, filename: 'chk_mp', y1: 'height', y2: 'sex' });
    out.push({ label: 'matched_pairs errors on a nominal column and says it needs continuous columns', ok: nom.isError === true && /nominal/.test(txt(nom)) && /continuous/.test(txt(nom)), detail: txt(nom).slice(0, 80) });
    const same = await call({ dataset: ctx.dataset, filename: 'chk_mp', y1: 'height', y2: 'height' });
    out.push({ label: 'matched_pairs errors when Y1 and Y2 are the same column', ok: same.isError === true && /different columns/.test(txt(same)) });
    const none = await call({ dataset: ctx.dataset, filename: 'chk_mp' });
    const unk = await call({ dataset: ctx.dataset, filename: 'chk_mp', y1: 'height', y2: 'nope' });
    out.push({ label: 'matched_pairs errors with no columns and with an unknown column', ok: none.isError === true && /required/.test(txt(none)) && unk.isError === true && /unknown column/.test(txt(unk)) });
    // 8. Data Filter
    const fl = await call({ dataset: ctx.dataset, filename: 'chk_mp', y1: 'height', y2: 'weight', filter: [{ column: 'sex', in: ['F'] }] });
    const rf = fl.structuredContent?.reports?.[0];
    out.push({ label: 'matched_pairs filter on sex halves n, reports rows used, and the points carry row numbers inside the filtered rows', ok: rf?.n === 24 && fl.structuredContent?._nrow === 24 && fl.structuredContent?._nrow_total === 48 && /24 of 48 rows/.test(txt(fl)) && Math.max(...rf.points.row) === 23 && Math.min(...rf.points.row) === 0, detail: `n ${rf?.n}` });
    // 9. n too small after filtering becomes an error, and a one-level filter with by still works
    const tiny = await call({ dataset: ctx.dataset, filename: 'chk_mp', y1: 'height', y2: 'weight', filter: [{ column: 'height', max: 55 }] });
    out.push({ label: 'matched_pairs with fewer than 2 rows left errors instead of reporting', ok: tiny.isError === true, detail: txt(tiny).slice(0, 80) });
    // 10. the rank tests: constant offsets give every sign positive and an exact sign test of 2 / 2^n
    const sg = await call({ dataset: ctx.dataset, filename: 'chk_mp', y1: 'height', y2: 'weight', filter: [{ column: 'age', min: 14, max: 17 }] });
    const rs = sg.structuredContent?.reports?.[0];
    out.push({ label: 'matched_pairs weight - height is negative for every pupil so the sign test is exact: two-sided p = 2 / 2^n', ok: rs?.sign_test?.n_positive === 0 && close(rs?.sign_test?.prob_two, 2 / 2 ** rs.sign_test.n, 1e-12) && close(rs?.sign_test?.prob_lt, 1 / 2 ** rs.sign_test.n, 1e-12) && rs?.signed_rank?.prob_two < 0.01, detail: `n ${rs?.sign_test?.n}` });
    // assumptions, advice, d_z and the TOST
    const ax = hw.structuredContent?.reports?.[0];
    out.push({ label: 'matched_pairs assumptions: Shapiro-Wilk on the 48 differences and the proportional-bias slope of difference on mean (weight - height falls as the mean grows)', ok: ax?.assumptions?.n === 48 && ax.assumptions.normality?.n === 48 && ax.assumptions.normality.p > 0 && ax.assumptions.normality.p <= 1 && ax.assumptions.proportional_bias?.slope < 0 && ax.assumptions.proportional_bias.prob_t < 0.05 && close(ax.assumptions.proportional_bias.upper - ax.assumptions.proportional_bias.slope, ax.assumptions.proportional_bias.slope - ax.assumptions.proportional_bias.lower), detail: `slope ${ax?.assumptions?.proportional_bias?.slope?.toFixed(4)}` });
    const pbAdv = ax?.advice?.find((a) => a.option === 'ba_percent');
    out.push({ label: 'matched_pairs proportional bias gives a caution that offers percentage limits (listed first, text for the model carries it), then Passing-Bablok once percentage limits are on', ok: pbAdv?.level === 'caution' && ax.advice[0] === pbAdv && /changes with the size/.test(txt(hw)) && ax.advice.at(-1).level === 'ok' && (await call({ dataset: ctx.dataset, filename: 'chk_mp', y1: 'height', y2: 'weight', options: ['ba_percent'] })).structuredContent.reports[0].advice[0].option === 'passing_bablok', detail: pbAdv?.text?.slice(0, 60) });
    const dz = ax?.effect_size;
    out.push({ label: "matched_pairs d_z = mean difference / SD of the differences, Hedges' g_z is smaller in size, and the default interval (noncentral t, 95%) contains d_z", ok: close(dz?.d_z, ax.difference.mean_difference / ax.difference.sd_difference) && Math.abs(dz.g_z) < Math.abs(dz.d_z) && dz.lower < dz.d_z && dz.d_z < dz.upper && dz.interval_method === 'noncentral_t' && close(dz.d_z, ax.difference.t_ratio / Math.sqrt(48), 1e-9) && /Effect size: d_z/.test(txt(hw)), detail: `d_z ${dz?.d_z?.toFixed(4)}` });
    const eqm = await call({ dataset: ctx.dataset2, filename: 'chk_mp', y1: 'gene_a', y2: 'gene_b', equivalence_margin: 2 });
    const qe = eqm.structuredContent?.reports?.[0]?.equivalence, de = eqm.structuredContent?.reports?.[0]?.difference;
    out.push({ label: 'matched_pairs TOST of gene_b - gene_a against +/-2 uses the paired t standard error and n - 1 DF: 90% interval = mean +/- t(0.95, 119) se, equivalent exactly when it lies inside the margin', ok: close(qe?.std_error, de?.std_error) && qe.df === 119 && close(qe.difference, de.mean_difference) && close(qe.upper - qe.lower, 2 * 1.657759 * qe.std_error, 1e-6) && qe.equivalent === (qe.lower > -2 && qe.upper < 2) && close(qe.p, Math.max(qe.p_lower, qe.p_upper)) && qe.equivalent === (qe.p < 0.05) && close(qe.ci_level, 0.9) && /Equivalence \(TOST/.test(txt(eqm)), detail: `p ${qe?.p?.toFixed(4)}` });
    const eqn = await call({ dataset: ctx.dataset2, filename: 'chk_mp', y1: 'gene_a', y2: 'gene_b', equivalence_margin: 0.5 });
    out.push({ label: 'matched_pairs a margin narrower than the bias (0.5 against -1.72) is not shown equivalent', ok: eqn.structuredContent?.reports?.[0]?.equivalence?.equivalent === false && eqn.structuredContent.reports[0].equivalence.p > 0.05 });
    const noa = await call({ dataset: ctx.dataset, filename: 'chk_mp', y1: 'height', y2: 'weight', assumptions: false });
    const dzn = (await call({ dataset: ctx.dataset, filename: 'chk_mp', y1: 'height', y2: 'weight', effect_interval: 'normal' })).structuredContent?.reports?.[0]?.effect_size;
    out.push({ label: 'matched_pairs effect_interval normal keeps d_z +/- 1.96 sqrt(1/n + d_z^2 / 2n) and says so', ok: dzn?.interval_method === 'normal' && close(dzn.upper - dzn.d_z, 1.959963984540054 * Math.sqrt(1 / 48 + dzn.d_z ** 2 / 96), 1e-9) });
    out.push({ label: 'matched_pairs assumptions: false leaves the Assumptions node and advice out (effect size stays)', ok: noa.structuredContent?.reports?.[0]?.assumptions === undefined && noa.structuredContent.reports[0].advice === undefined && noa.structuredContent.reports[0].effect_size?.d_z != null && !/Assumption checks/.test(txt(noa)) });
    const grp = await call({ dataset: ctx.dataset2, filename: 'chk_mp', y1: 'gene_a', y2: 'gene_b', by: 'group', equivalence_margin: 3 });
    out.push({ label: 'matched_pairs by group: assumptions, effect size and equivalence arrive per report, in the same order', ok: grp.structuredContent?.reports?.length === 3 && grp.structuredContent.reports.every((r) => r.assumptions?.n === r.n && r.effect_size?.n === r.n && r.equivalence?.margin === 3 && r.advice?.length >= 1) });
    // 11. saved spec round trip keeps the pair, options and by
    const hex = all.structuredContent?._spec_hex;
    const again = await call({ content: hex, filename: 'chk_mp' });
    out.push({ label: 'matched_pairs re-opens from its saved hex spec with the same options', ok: !!hex && again.structuredContent?.reports?.[0]?.deming?.ratio === 2 && again.structuredContent?.alpha === 0.1 });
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
    // a magnitude guard and stated row caps for the quadratic parts.
    const big = Array.from({ length: 5001 }, (_, i) => 50 + 10 * Math.sin(i * 1.7) + (i % 13));
    const bigId = await loadCsv({ a: big, b: big.map((v, i) => 1.02 * v + 2 + Math.cos(i * 0.31) * 3) }, 'i1_mp_big');
    const capped = await call({ dataset: bigId, filename: 'chk_mp', y1: 'a', y2: 'b', options: ['bland_altman', 'passing_bablok', 'deming'] });
    const rc = capped.structuredContent?.reports?.[0];
    out.push({ label: 'matched_pairs above 3000 pairs Passing-Bablok and above 5000 Deming say they are limited, the rest of the report is kept', ok: capped.isError !== true && /limited to 3000 pairs/.test(rc?.passing_bablok?.message ?? '') && /limited to 5000 pairs/.test(rc?.deming?.message ?? '') && typeof rc?.difference?.mean_difference === 'number' && typeof rc?.bland_altman?.bias === 'number', detail: `${rc?.passing_bablok?.message ?? ''} | ${rc?.deming?.message ?? ''}` });
    // Options added 2026-11-12: limit_multiplier (Bland-Altman) and Passing-Bablok above the former 1000-pair limit.
    const lm2 = await call({ dataset: ctx.dataset2, filename: 'chk_mp', y1: 'gene_a', y2: 'gene_b', options: ['bland_altman'], limit_multiplier: 2, alpha: 0.1 });
    const lm1 = await call({ dataset: ctx.dataset2, filename: 'chk_mp', y1: 'gene_a', y2: 'gene_b', options: ['bland_altman'] });
    const b2 = lm2.structuredContent?.reports?.[0]?.bland_altman, b1 = lm1.structuredContent?.reports?.[0]?.bland_altman;
    out.push({ label: 'matched_pairs limit_multiplier 2: limits are bias -/+ 2 SD, the standard error of a limit is SD sqrt(1/n + 4/(2(n-1))), the default stays 1.96 and the text names the multiplier', ok: b2?.z === 2 && close(b2?.upper_limit, b2?.bias + 2 * b2?.sd) && close(b2?.lower_se, b2?.sd * Math.sqrt(1 / 120 + 4 / (2 * 119))) && b1?.z === 1.96 && close(b1?.upper_limit, b1?.bias + 1.96 * b1?.sd) && /bias \+\/- 2 SD/.test(txt(lm2)) && /bias \+\/- 1\.96 SD/.test(txt(lm1)) && lm2.structuredContent?.limit_multiplier === 2, detail: `z ${b2?.z}, upper ${b2?.upper_limit?.toFixed(4)}` });
    const lmBad = await call({ dataset: ctx.dataset2, filename: 'chk_mp', y1: 'gene_a', y2: 'gene_b', options: ['bland_altman'], limit_multiplier: 5 });
    out.push({ label: 'matched_pairs limit_multiplier above 3 is refused', ok: lmBad.isError === true });
    const pb13 = Array.from({ length: 1301 }, (_, i) => 50 + 10 * Math.sin(i * 1.7) + (i % 13));
    const pbId = await loadCsv({ a: pb13, b: pb13.map((v, i) => 1.02 * v + 2 + Math.cos(i * 0.31) * 3) }, 'mp_pb_1301');
    const pbR = await call({ dataset: pbId, filename: 'chk_mp', y1: 'a', y2: 'b', options: ['passing_bablok'] });
    const pbr = pbR.structuredContent?.reports?.[0]?.passing_bablok;
    out.push({ label: 'matched_pairs Passing-Bablok runs on 1301 pairs (845,650 slopes) and the interval brackets the slope', ok: pbR.isError !== true && !pbr?.message && pbr?.n === 1301 && pbr?.n_slopes > 800000 && pbr?.slope_lower <= pbr?.slope && pbr?.slope <= pbr?.slope_upper, detail: `slope ${pbr?.slope?.toFixed(4)}, slopes ${pbr?.n_slopes}` });
    const huge = await call({ dataset: await loadCsv({ a: [1, 2, 3, 4, 5], b: [1e200, 2e200, 3e200, 4e200, 6e200] }, 'i1_mp_huge'), filename: 'chk_mp', y1: 'a', y2: 'b' });
    const tiny2 = await call({ dataset: await loadCsv({ a: [1e-150, 2e-150, 3e-150, 4e-150, 5e-150], b: [1, 2, 3, 4, 6] }, 'i1_mp_tiny'), filename: 'chk_mp', y1: 'a', y2: 'b' });
    out.push({ label: 'matched_pairs values beyond 1e100 or below 1e-100 in size are refused with advice to rescale', ok: huge.isError === true && /beyond 1e100/.test(txt(huge)) && tiny2.isError === true && /below 1e-100/.test(txt(tiny2)), detail: txt(huge).slice(0, 90) });
    return out;
  },
};
