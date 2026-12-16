import { z } from 'zod';

const MAX_LOTS = 24;
const sig = (v, d = 5) => (v == null || Number.isNaN(v) ? 'NA' : Number(Number(v).toPrecision(d)).toString());
const pTxt = (p) => (p == null ? 'NA' : p < 0.0001 ? '<.0001' : p.toFixed(4));
const MODEL_NAME = { separate: 'separate lines per lot', common_slope: 'common slope with a separate intercept per lot', pooled: 'one pooled line for all lots' };

// One line's shelf-life sentence.
function shelfText(q, r) {
  const parts = [];
  for (const [side, c] of [['lower', q.lower], ['upper', q.upper]]) {
    if (!c) continue;
    if (c.status === 'none') parts.push(`${side} limit ${sig(c.limit, 5)}: the bound does not reach it within 4 spans of the observed times`);
    else if (c.status === 'at_start') parts.push(`${side} limit ${sig(c.limit, 5)}: the bound is already beyond it at the first time (${sig(c.time, 5)})`);
    else parts.push(`${side} limit ${sig(c.limit, 5)}: ${sig(c.time, 5)}${c.extrapolated ? ' (extrapolated beyond ' + sig(q.last_time, 5) + ')' : ''}`);
  }
  return `${q.lot}: ${parts.join('; ')}`;
}

function reportText(r) {
  const parts = [];
  const lot = r.lot ? ` by ${r.lot}` : '';
  parts.push(`Stability of ${r.y} against ${r.time}${lot}${r.log ? ' (analyzed on the natural log scale)' : ''}: ${r.n} rows in ${r.n_lots} lot${r.n_lots === 1 ? '' : 's'}.`);
  const bad = r.lots.filter((l) => l.message);
  for (const l of bad) parts.push(`Lot ${l.lot} left out: ${l.message}.`);
  const good = r.lots.filter((l) => !l.message);
  parts.push(`Per lot (separate fits, ${sig(100 * r.confidence, 3)}% two-sided interval on the slope, per ${r.time} unit${r.log ? ', slope on the log scale' : ''}): ${good.map((l) => `${l.lot} slope ${sig(l.slope, 4)} (${sig(l.slope_lower, 4)} to ${sig(l.slope_upper, 4)}), ${l.slope_pct == null ? '' : `${sig(l.slope_pct, 3)}% of baseline per unit, `}R2 ${sig(l.r2, 4)}, n ${l.n}`).join('; ')}.`);
  const p = r.poolability;
  if (p) parts.push(`Poolability of lots (analysis of covariance, level ${sig(p.alpha, 3)}): slopes F ${sig(p.slopes.f_ratio, 4)} (${p.slopes.df}, ${p.slopes.den_df} DF) Prob > F ${pTxt(p.slopes.prob_f)}${p.slopes.pooled ? `; intercepts F ${sig(p.intercepts.f_ratio, 4)} (${p.intercepts.df}, ${p.intercepts.den_df} DF) Prob > F ${pTxt(p.intercepts.prob_f)}` : ''}; the tests point to ${MODEL_NAME[r.decision]}.`);
  parts.push(`Model used: ${MODEL_NAME[r.model_used]}${r.model_requested !== 'auto' ? ' (chosen by the user)' : ''}.`);
  const mu = r.models[r.model_used];
  if (r.lower == null && r.upper == null) parts.push('No acceptance limit given, so no shelf life.');
  else {
    parts.push(`Shelf life (first ${r.time} at which the one-sided ${sig(100 * r.confidence, 3)}% confidence bound for the mean is beyond the limit): ${mu.lines.map((q) => shelfText(q, r)).join(' | ')}.`);
    if (mu.shelf_time != null) parts.push(`Shortest: ${sig(mu.shelf_time, 5)} (${mu.limiting}).`);
  }
  if (r.drift_pct != null) {
    const out = r.changes.filter((c) => c.outside === true);
    parts.push(out.length ? `Percent change from time zero outside +/-${sig(r.drift_pct, 3)}%: ${out.slice(0, 12).map((c) => `${c.lot} at ${sig(c.time, 4)} (${sig(c.change_pct, 3)}%)`).join(', ')}${out.length > 12 ? ', ...' : ''}.` : `Every mean stays within +/-${sig(r.drift_pct, 3)}% of its time-zero mean.`);
  }
  for (const n of r.notes || []) parts.push(`Note: ${n}.`);
  return parts.join(' ');
}

export default {
  name: 'stability',
  title: 'Stability',
  description: 'Shelf-life and stability study of a reagent or sample: a measured value (continuous) followed over time (continuous: days, weeks, months) in one or more lots. ' +
    'Pass `time`, `y` and optionally `lot` (one line per lot). The tool regresses the value (or its natural log, `log`) on time per lot by least squares and reports the slope with its t test and a two-sided confidence interval at `confidence` (default 0.95). ' +
    'With an acceptance limit (`lower`, `upper`, or both, in the units of y) it finds the shelf life: the first time at which the one-sided confidence bound for the mean response (confidence level `confidence`) is beyond the limit, found by a scan to four observed spans past the first time and bisection; a shelf life beyond the longest observed time is flagged as an extrapolation. ' +
    'With two or more lots it tests poolability by the analysis of covariance: first equal slopes (separate lines against a common slope), then, if the slopes pool, equal intercepts (common slope against one line), each at `pool_alpha` (default 0.25), and uses the model that follows (separate lines, a common slope with separate intercepts, or one pooled line; `model` overrides); with several lines the overall shelf life is the shortest. ' +
    'It also gives percent change from time zero per lot and time (each lot\'s mean at its first time is the baseline) against an optional allowable drift `drift_pct`. ' +
    'Plots: data with the fitted lines, the confidence bounds, the acceptance limits and the shelf life marked; percent change from time zero with the drift band. ' +
    'Methods (the sources exist with these details, see docs/citations.md; the tile computes what is described here and does not claim to reproduce the sources or to comply with ICH Q1E): simple linear regression and confidence intervals for the mean response, as in Draper and Smith, Applied Regression Analysis (3rd ed., Wiley, 1998); ' +
    'regression of the attribute on time with a one-sided confidence bound and an analysis-of-covariance poolability test at the 0.25 level, the approach described in ICH Q1E, Evaluation for Stability Data (Step 4, 6 February 2003); ' +
    'Ruberg and Stegeman (1991), Pooling data for stability studies: testing the equality of batch degradation slopes, Biometrics 47: 1059-1069. ' +
    'This tool computes the quantities above; it does not claim compliance with any guideline, and the limits, confidence level and pooling level are yours to set. Call after load_table.',
  ext: '.slstab',
  mime: 'application/x-stemleaf-stability',
  ui: 'stability.html',
  promptHint: 'Open a stability study with the stability tool (dataset="ds_1", time="month", y="potency", lot="lot", lower=90, filename="stability"); add log=true, drift_pct=5 or upper=110 as needed.',
  contextNumbers: ['n_lots', 'shelf_time'],
  // check-standalone.mjs: its own table (three lots at five times in duplicate) and the filter for the in-document rerun
  standalone: {
    args: { time: 'month', y: 'potency', lot: 'lot', lower: 90, drift_pct: 5 },
    csv: ['lot,month,potency'].concat([['A', -0.25], ['B', -0.35], ['C', -0.6]].flatMap(([lot, s]) => [0, 3, 6, 9, 12].flatMap((m) => [-0.2, 0.25].map((e) => `${lot},${m},${(100 + s * m + e).toFixed(2)}`)))).join('\n'),
    filter: [{ column: 'month', min: 3 }],
    n: (sc) => sc.n,
  },
  input: {
    time: z.string().max(80).optional().describe('Time: a continuous column (days, weeks, months, or storage time)'),
    y: z.string().max(80).optional().describe('Y, the measured value: a continuous column'),
    lot: z.string().max(80).optional().describe('Lot (batch): one line per level; omit for a single series'),
    lower: z.number().optional().describe('Lower acceptance limit, in the units of Y'),
    upper: z.number().optional().describe('Upper acceptance limit, in the units of Y'),
    log: z.boolean().optional().describe('Analyze the natural log of Y (every value and limit must be above 0); default false'),
    confidence: z.number().gt(0.5).lt(1).optional().describe('Confidence level: the one-sided bound for the shelf life and the two-sided slope interval (default 0.95)'),
    pool_alpha: z.number().gt(0).lt(1).optional().describe('Level of the poolability tests (default 0.25)'),
    drift_pct: z.number().positive().optional().describe('Allowable drift from time zero, in percent: means outside plus or minus this are flagged'),
    model: z.enum(['auto', 'separate', 'common_slope', 'pooled']).optional().describe('Model for the shelf life: auto follows the poolability tests (default), or force one'),
  },
  async run(spec, ctx) {
    const { ds } = ctx;
    const meta = (n) => {
      const m = ds.meta.find((c) => c.name === n);
      if (!m) throw new Error(`unknown column '${n}'; columns are: ${ds.names.join(', ')}`);
      return m;
    };
    if (!spec.time || !spec.y) throw new Error('time (the storage time) and y (the measured value) are required');
    if (spec.time === spec.y) throw new Error(`time and y must be different columns (both are '${spec.time}')`);
    for (const [role, n] of [['time', spec.time], ['y', spec.y]]) if (meta(n).type !== 'continuous') throw new Error(`'${n}' is nominal; Stability needs a continuous column for ${role}`);
    const lot = spec.lot || null;
    if (lot) {
      meta(lot);
      if (lot === spec.time || lot === spec.y) throw new Error('the lot column must differ from time and y');
      const levels = new Set(ds.columns[lot].filter((v) => v != null && v !== '')).size;
      if (levels > MAX_LOTS) throw new Error(`'${lot}' has more than ${MAX_LOTS} distinct levels; pick a column with fewer levels`);
      if (levels < 1) throw new Error(`'${lot}' has no non-missing values`);
    }
    const args = { time: spec.time, y: spec.y, lot, log: spec.log === true, lower: spec.lower, upper: spec.upper, confidence: spec.confidence ?? 0.95, pool_alpha: spec.pool_alpha ?? 0.25, drift_pct: spec.drift_pct, model: spec.model ?? 'auto' };
    for (const k of Object.keys(args)) if (args[k] === undefined || args[k] === null || args[k] === false) delete args[k];
    const r = await ctx.runR('stability', ctx.columnsOf(ds, [...new Set([spec.time, spec.y, ...(lot ? [lot] : [])])]), args);
    if (r.error) throw new Error(r.error);
    let text = reportText(r);
    if (ds.filtered) text += ` Data Filter: ${ds.nrow} of ${ds.nrow_total} rows used.`;
    return { text, structuredContent: { ...r, columns: ds.meta.map((m) => ({ name: m.name, type: m.type })) } };
  },
  async checks(call, ctx) {
    const out = [];
    const txt = (r) => r.content?.[0]?.text ?? '';
    const close = (a, b, tol = 1e-9) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b));
    // students: height against age by sex is a real table with two groups; each line must equal the textbook least squares computed here
    const res = await call({ dataset: ctx.dataset, filename: 'chk_stab', time: 'age', y: 'height', lot: 'sex', upper: 80 });
    const sc = res.structuredContent, P = sc?.points;
    const per = {};
    if (P) P.lot.forEach((l, i) => { (per[l] ||= { t: [], y: [] }); per[l].t.push(P.time[i]); per[l].y.push(P.y[i]); });
    const fitOf = (d) => { const n = d.t.length, mt = d.t.reduce((a, b) => a + b, 0) / n, my = d.y.reduce((a, b) => a + b, 0) / n; let sxx = 0, sxy = 0, syy = 0; for (let i = 0; i < n; i++) { sxx += (d.t[i] - mt) ** 2; sxy += (d.t[i] - mt) * (d.y[i] - my); syy += (d.y[i] - my) ** 2; } const b = sxy / sxx; return { n, b, a: my - b * mt, rmse: Math.sqrt((syy - b * sxy) / (n - 2)), r2: 1 - (syy - b * sxy) / syy }; };
    const lotsOk = !!sc && sc.lots.filter((l) => !l.message).every((l) => { const f = per[l.lot] && fitOf(per[l.lot]); return f && close(l.slope, f.b) && close(l.intercept, f.a, 1e-8) && close(l.rmse, f.rmse, 1e-8) && close(l.r2, f.r2, 1e-8) && l.df === f.n - 2; });
    out.push({ label: 'stability students height against age by sex: each lot slope, intercept, RMSE and R2 equal the closed-form least squares from the raw points', ok: !res.isError && sc?.n_lots === 2 && lotsOk, detail: `lots ${sc?.lots?.map((l) => l.lot).join()}` });
    out.push({ label: 'stability poolability reports slope and intercept F tests with DF (k-1, N-2k) and (k-1, N-k-1) and a decision that follows the 0.25 rule', ok: !!sc?.poolability && sc.poolability.slopes.df === 1 && sc.poolability.slopes.den_df === sc.n - 4 && sc.poolability.intercepts.den_df === sc.n - 3 && (sc.poolability.slopes.prob_f < 0.25 ? sc.decision === 'separate' : sc.poolability.intercepts.prob_f < 0.25 ? sc.decision === 'common_slope' : sc.decision === 'pooled') && sc.model_used === sc.decision });
    const line = sc?.models?.[sc.model_used]?.lines?.[0];
    out.push({ label: 'stability reports a shelf life for an upper limit the bound reaches, with the time between the first and horizon times and the extrapolation flag', ok: !!line && line.shelf_time != null && line.shelf_time >= line.first_time && typeof line.shelf_extrapolated === 'boolean' && line.upper.status !== 'none', detail: `shelf ${line?.shelf_time}` });
    out.push({ label: 'stability text carries the per-lot slopes, the poolability line, the model and the shelf life', ok: /Per lot/.test(txt(res)) && /Poolability/.test(txt(res)) && /Model used/.test(txt(res)) && /Shelf life/.test(txt(res)) });
    // percent change and the drift band
    const dr = await call({ dataset: ctx.dataset, filename: 'chk_stab', time: 'age', y: 'height', lot: 'sex', drift_pct: 2 });
    const d = dr.structuredContent;
    out.push({ label: 'stability percent change from the first time is 100 (mean - baseline) / baseline and is flagged outside the drift band; no limit means no shelf life', ok: !!d?.changes?.length && d.changes.every((c) => { const l = d.lots.find((q) => q.lot === c.lot); return close(c.change_pct, 100 * (c.mean - l.baseline) / Math.abs(l.baseline), 1e-9) && c.outside === (Math.abs(c.change_pct) > 2); }) && d.shelf_time == null && /no acceptance limit/i.test(txt(dr)) });
    // model override and the log scale
    const forced = await call({ dataset: ctx.dataset, filename: 'chk_stab', time: 'age', y: 'height', lot: 'sex', model: 'pooled', upper: 80, log: true });
    out.push({ label: 'stability model pooled gives one line for all lots on the log scale, with the limit shown on the original scale', ok: !forced.isError && forced.structuredContent?.models?.pooled?.lines?.length === 1 && forced.structuredContent.log === true && forced.structuredContent.models.pooled.lines[0].upper?.limit === 80 });
    const single = await call({ dataset: ctx.dataset, filename: 'chk_stab', time: 'age', y: 'height', lower: 60 });
    out.push({ label: 'stability with no lot column fits one series (no poolability block, only the separate model) and reports the lower limit status', ok: !single.isError && single.structuredContent?.n_lots === 1 && single.structuredContent.poolability == null && Object.keys(single.structuredContent.models).join() === 'separate' && ['none', 'crossed', 'at_start'].includes(single.structuredContent.models.separate.lines[0].lower?.status), detail: single.structuredContent?.models?.separate?.lines?.[0]?.lower?.status });
    // errors
    const nom = await call({ dataset: ctx.dataset, filename: 'chk_stab', time: 'sex', y: 'height' });
    out.push({ label: 'stability errors on a nominal time and says it needs a continuous column', ok: nom.isError === true && /nominal/.test(txt(nom)) && /continuous/.test(txt(nom)), detail: txt(nom).slice(0, 80) });
    const same = await call({ dataset: ctx.dataset, filename: 'chk_stab', time: 'height', y: 'height' });
    out.push({ label: 'stability errors when time and y are the same column', ok: same.isError === true && /different columns/.test(txt(same)) });
    const none = await call({ dataset: ctx.dataset, filename: 'chk_stab' });
    const unk = await call({ dataset: ctx.dataset, filename: 'chk_stab', time: 'age', y: 'nope' });
    out.push({ label: 'stability errors with no columns and with an unknown column', ok: none.isError === true && /required/.test(txt(none)) && unk.isError === true && /unknown column/.test(txt(unk)) });
    const bothLim = await call({ dataset: ctx.dataset, filename: 'chk_stab', time: 'age', y: 'height', lower: 90, upper: 80 });
    out.push({ label: 'stability errors when the lower limit is not below the upper limit', ok: bothLim.isError === true && /lower must be below upper/.test(txt(bothLim)), detail: txt(bothLim).slice(0, 80) });
    const wrongModel = await call({ dataset: ctx.dataset, filename: 'chk_stab', time: 'age', y: 'height', model: 'common_slope' });
    out.push({ label: 'stability errors when a multi-lot model is asked of a single series', ok: wrongModel.isError === true && /at least 2 usable lots/.test(txt(wrongModel)), detail: txt(wrongModel).slice(0, 80) });
    // saved spec round trip
    const hex = dr.structuredContent?._spec_hex;
    const again = await call({ content: hex, filename: 'chk_stab' });
    out.push({ label: 'stability re-opens from its saved hex spec with the same drift band and lot column', ok: !!hex && again.structuredContent?.drift_pct === 2 && again.structuredContent?.lot === 'sex' });
    return out;
  },
};
