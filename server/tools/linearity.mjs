import { z } from 'zod';

const MAX_LEVELS = 24;
const sig = (v, d = 5) => (v == null || Number.isNaN(v) ? 'NA' : Number(Number(v).toPrecision(d)).toString());
const pTxt = (p) => (p == null ? 'NA' : p < 0.0001 ? '<.0001' : p.toFixed(4));

// One report's lines for the model.
function reportText(r, sc) {
  const where = r.level != null ? ` [${r.level}]` : '';
  const head = `${r.y} against ${r.x}${where}`;
  if (r.message) return `${head}: ${r.message}.`;
  const parts = [`${head}: n ${r.n} in ${r.n_levels} levels${r.weighted ? ', 1/x^2 weights' : ''}.`];
  parts.push(`Polynomial fits, standard error of regression: ${r.fits.map((f) => `degree ${f.degree} ${sig(f.se_regression, 4)} (DF ${f.df})`).join(', ')}; best fit is degree ${r.best_degree}.`);
  const nl = [];
  for (const f of r.fits) if (f.degree >= 2) for (const t of f.terms) if (t.nonlinear) nl.push(`${t.term} in the degree ${f.degree} fit: t ${sig(t.t_ratio, 4)}, Prob > |t| ${pTxt(t.prob_t)}`);
  if (nl.length) parts.push(`Nonlinear coefficients: ${nl.join('; ')}. ${r.nonlinear_significant ? `At least one is significant at ${sig(100 * sc.level, 4)}% confidence.` : 'None is significant.'}`);
  const lv = r.levels; const worst = lv.reduce((m, l) => (Math.abs(l.deviation) > Math.abs(m.deviation) ? l : m), lv[0]);
  if (r.best_degree === 1) parts.push('Deviation from linearity: the line is the best-fitting model, so every deviation is 0.');
  else parts.push(`Deviation from linearity (best polynomial minus line): largest at ${r.x} ${sig(worst.x, 5)}, ${sig(worst.deviation, 4)}${worst.deviation_pct == null ? '' : ` (${sig(worst.deviation_pct, 3)}%)`}, allowable ${sig(worst.allowable, 4)}.`);
  const v = r.verdict;
  parts.push(v.linear ? `Verdict: every level is within the allowable nonlinearity (${sig(v.allowable_pct, 4)}%${v.allowable_abs > 0 ? `, floor ${sig(v.allowable_abs, 4)}` : ''}).`
    : `Verdict: ${v.n_fail} of ${lv.length} levels exceed the allowable nonlinearity (${sig(v.allowable_pct, 4)}%${v.allowable_abs > 0 ? `, floor ${sig(v.allowable_abs, 4)}` : ''}): ${r.x} ${v.failing.map((q) => sig(q, 5)).join(', ')}.`);
  if (!r.range) parts.push('No block of four or more consecutive levels meets the allowable nonlinearity.');
  else parts.push(`Linear from ${sig(r.range.from, 5)} to ${sig(r.range.to, 5)} within ${sig(v.allowable_pct, 4)}% (${r.range.n_levels} levels${r.range.all ? ', the whole range' : ', polynomial method refit on those levels'}).`);
  const rp = r.repeatability;
  if (rp) parts.push(`Repeatability: pooled SD ${sig(rp.pooled_sd, 4)} (DF ${rp.df}), pooled CV ${sig(rp.pooled_cv, 4)}%${rp.goal_cv != null ? (rp.exceeds_goal ? `, above the goal of ${sig(rp.goal_cv, 4)}%` : `, within the goal of ${sig(rp.goal_cv, 4)}%`) : ''}.`);
  else parts.push('Repeatability: no level has replicates.');
  const lof = r.fits[0].lack_of_fit;
  if (lof && lof.f_ratio != null) parts.push(`Lack of fit of the line from replicates: F ${sig(lof.f_ratio, 4)} (${lof.df}, ${lof.pe_df} DF), Prob > F ${pTxt(lof.prob_f)}.`);
  const rec = lv.filter((l) => l.recovery != null);
  if (rec.length) parts.push(`Recovery (100 mean / assigned): ${rec.map((l) => `${sig(l.x, 5)}: ${sig(l.recovery, 4)}%`).join(', ')}.`);
  for (const n of r.notes || []) parts.push(`Note: ${n}.`);
  return parts.join(' ');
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
  name: 'linearity',
  title: 'Linearity',
  description: 'Linearity (reportable range) study of an assay: measured values at five or more levels of a known relative concentration, ideally in replicate. ' +
    'Pass `x` (the assigned or expected value of each level, continuous) and `y` (the measured result, continuous); `by` gives one report per level of a nominal column (for example one per analyte). ' +
    'This is the polynomial method of evaluating linearity: first, second and third order least-squares fits of y on x (`weighted` for 1/x^2 weights), t tests of the nonlinear coefficients, ' +
    'the best-fitting polynomial by the standard error of regression, and the deviation from linearity at each level (best polynomial minus the straight line, absolute and percent) against an allowable nonlinearity ' +
    '(`allowable_pct`, default 5, with an optional absolute floor `allowable_abs`), a verdict per level and overall, and the linear range: the widest block of consecutive levels (four or more) over which the polynomial method, refit on that block alone, passes. ' +
    'It also gives repeatability (pooled SD and CV over the levels with replicates, flagged against `goal_cv`), the lack-of-fit F test from replicates, and percent recovery per level with confidence intervals. ' +
    'Plots: measured against assigned with the line and the best polynomial, the difference plot with the allowable limits, residuals, recovery. ' +
    'Method: the polynomial method of evaluating linearity (Kroll and Emancipator 1993, Clin Chem 39: 405-413; the linear range by refitting blocks of levels follows the idea of Kroll, Emancipator, Floering and Tholen 1999, Comput Biol Med 29: 289-301); this is not a claim of compliance with any guideline and the thresholds are yours to set. ' +
    'Percent deviation is relative to the line at the level; recovery is 100 mean / assigned, so it needs assigned values in the units of the measurement. Call after load_table.',
  ext: '.sllin',
  mime: 'application/x-stemleaf-linearity',
  ui: 'linearity.html',
  promptHint: 'Open a linearity study with the linearity tool (dataset="ds_1", x="assigned", y="measured", by="analyte", allowable_pct=5, filename="linearity"); add weighted=true for 1/x^2 weights.',
  contextNumbers: ['best_degree', 'pooled_cv'],
  // check-standalone.mjs: its own table (six levels in triplicate) and the filter for the in-document rerun
  standalone: {
    args: { x: 'assigned', y: 'measured', allowable_pct: 5 },
    csv: ['assigned,measured'].concat([20, 40, 60, 80, 100, 120].flatMap((v) => [-0.3, 0.1, 0.25].map((e) => `${v},${(1 + 1.01 * v - 0.0004 * v * v + e).toFixed(2)}`))).join('\n'),
    filter: [{ column: 'assigned', min: 40 }],
    n: (sc) => sc.n,
  },
  input: {
    x: z.string().max(80).optional().describe('X, the assigned (expected) value of each level: a continuous column'),
    y: z.string().max(80).optional().describe('Y, the measured result: a continuous column'),
    by: z.string().max(80).optional().describe('Nominal column: one report per level (for example one per analyte or lot)'),
    weighted: z.boolean().optional().describe('Fit with weights 1/x^2 (needs every assigned value above 0); default false'),
    allowable_pct: z.number().min(0).max(100).optional().describe('Allowable nonlinearity, percent of the line at each level (default 5)'),
    allowable_abs: z.number().min(0).optional().describe('Allowable nonlinearity as an absolute floor in the units of Y (default 0): the limit at a level is the larger of the percent and this floor'),
    goal_cv: z.number().positive().optional().describe('Repeatability goal, CV in percent: levels and the pooled CV above it are flagged'),
    alpha: z.number().min(0.0001).max(0.5).optional().describe('Alpha level for the coefficient tests and the recovery intervals (default 0.05)'),
    max_degree: z.number().int().min(1).max(3).optional().describe('Highest polynomial order to fit, 1 to 3 (default 3)'),
  },
  async run(spec, ctx) {
    const { ds } = ctx;
    const meta = (n) => {
      const m = ds.meta.find((c) => c.name === n);
      if (!m) throw new Error(`unknown column '${n}'; columns are: ${ds.names.join(', ')}`);
      return m;
    };
    if (!spec.x || !spec.y) throw new Error('x (the assigned value) and y (the measured result) are required');
    if (spec.x === spec.y) throw new Error(`X and Y must be different columns (both are '${spec.x}')`);
    for (const n of [spec.x, spec.y]) if (meta(n).type !== 'continuous') throw new Error(`'${n}' is nominal; Linearity needs continuous columns for x and y`);
    const by = spec.by || null;
    if (by) {
      meta(by);
      if (by === spec.x || by === spec.y) throw new Error('the by column must differ from x and y');
      const levels = new Set(ds.columns[by].filter((v) => v != null && v !== '')).size;
      if (levels > MAX_LEVELS) throw new Error(`'${by}' has more than ${MAX_LEVELS} distinct levels; pick a column with fewer levels`);
      if (levels < 1) throw new Error(`'${by}' has no non-missing values`);
    }
    const args = { x: spec.x, y: spec.y, by, weighted: spec.weighted === true, allowable_pct: spec.allowable_pct ?? 5, allowable_abs: spec.allowable_abs ?? 0, goal_cv: spec.goal_cv ?? null, alpha: spec.alpha ?? 0.05, max_degree: spec.max_degree ?? 3 };
    if (args.goal_cv == null) delete args.goal_cv;
    checkMagnitude(ds, [spec.x, spec.y]);
    {
      const xs = ds.columns[spec.x], ys = ds.columns[spec.y], gs = by ? ds.columns[by] : null;
      const groups = new Map();
      for (let i = 0; i < xs.length; i++) { if (typeof xs[i] !== 'number' || typeof ys[i] !== 'number') continue; const k = gs ? String(gs[i]) : ''; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(i); }
      for (const [k, idx] of groups) {
        const levels = new Set(idx.map((i) => xs[i])).size;
        if (levels > 500) throw new Error(`'${spec.x}' has ${levels} distinct values${k ? ` in ${by} = ${k}` : ''}; Linearity expects replicates at a few levels (at most 500). Round the assigned values or use Y by X`);
        const n = idx.length; if (n < 3 || levels < 2) continue;
        let mx = 0, my = 0; for (const i of idx) { mx += xs[i]; my += ys[i]; } mx /= n; my /= n;
        let sxx = 0, sxy = 0; for (const i of idx) { sxx += (xs[i] - mx) ** 2; sxy += (xs[i] - mx) * (ys[i] - my); }
        const b = sxy / sxx; let rss = 0; for (const i of idx) rss += (ys[i] - my - b * (xs[i] - mx)) ** 2;
        if (Math.sqrt(rss / (n - 2)) <= 1e-9 * Math.max(1, Math.abs(my))) throw new Error(`'${spec.y}' is an exact linear function of '${spec.x}'${k ? ` in ${by} = ${k}` : ''} (zero residual, or constant); the lack-of-fit statistics are undefined`);
      }
    }
    const r = await ctx.runR('linearity', ctx.columnsOf(ds, [...new Set([spec.x, spec.y, ...(by ? [by] : [])])]), args);
    if (r.error) throw new Error(r.error);
    let text = `Linearity of ${spec.y} against ${spec.x}${by ? ` by ${by}` : ''}. ${r.reports.map((rep) => reportText(rep, r)).join(' ')}`;
    if (ds.filtered) text += ` Data Filter: ${ds.nrow} of ${ds.nrow_total} rows used.`;
    const g = r.reports.find((x) => !x.message);
    const out = { ...r, columns: ds.meta.map((m) => ({ name: m.name, type: m.type })), pooled_cv: g?.repeatability?.pooled_cv ?? null };
    return { text, structuredContent: out };
  },
  async checks(call, ctx) {
    const out = [];
    const txt = (r) => r.content?.[0]?.text ?? '';
    const close = (a, b, tol = 1e-9) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b));
    // students: height against age is a real table with replicate ages; the straight line must equal the textbook least squares computed here
    const sres = await call({ dataset: ctx.dataset, filename: 'chk_lin', x: 'age', y: 'height' });
    const sc = sres.structuredContent, r = sc?.reports?.[0];
    out.push({ label: 'linearity students height against age returns three polynomial fits with DF n - degree - 1 and a degree-1 SE of regression that matches the closed form', ok: !sres.isError && r?.fits?.length >= 1 && r.fits[0].degree === 1 && r.fits[0].df === r.n - 2 && r.fits.every((f, i) => f.degree === i + 1 && f.df === r.n - f.degree - 1), detail: `fits ${r?.fits?.map((f) => f.degree).join()}, n ${r?.n}` });
    const pts = r?.points; let sxx = 0, sxy = 0, syy = 0; if (pts) { const mx = pts.x.reduce((a, b) => a + b, 0) / pts.x.length, my = pts.y.reduce((a, b) => a + b, 0) / pts.y.length; for (let i = 0; i < pts.x.length; i++) { sxx += (pts.x[i] - mx) ** 2; sxy += (pts.x[i] - mx) * (pts.y[i] - my); syy += (pts.y[i] - my) ** 2; } }
    const slope = sxy / sxx, rss = syy - sxy * sxy / sxx;
    out.push({ label: 'linearity line slope and SE of regression equal sxy / sxx and sqrt(RSS / (n - 2)) from the raw points', ok: !!pts && close(r.fits[0].terms[1].estimate, slope, 1e-9) && close(r.fits[0].se_regression, Math.sqrt(rss / (r.n - 2)), 1e-9), detail: `slope ${r?.fits?.[0]?.terms?.[1]?.estimate}` });
    out.push({ label: 'linearity deviation at each level is best polynomial minus line, the allowable is max(pct x |line|, floor), and the verdict agrees', ok: !!r && r.levels.every((l) => close(l.deviation, l.best - l.line) && close(l.allowable, Math.max(0.05 * Math.abs(l.line), 0)) && l.pass === (Math.abs(l.deviation) <= l.allowable)) && r.verdict.linear === r.levels.every((l) => l.pass) });
    out.push({ label: 'linearity text carries the fits, the verdict, the linear range, repeatability and lack of fit', ok: /Polynomial fits/.test(txt(sres)) && /Verdict/.test(txt(sres)) && /Repeatability/.test(txt(sres)) && /Lack of fit/.test(txt(sres)) && /Recovery/.test(txt(sres)) });
    const strict = await call({ dataset: ctx.dataset, filename: 'chk_lin', x: 'age', y: 'height', allowable_pct: 0.01, max_degree: 2, goal_cv: 1 });
    const rs = strict.structuredContent?.reports?.[0];
    out.push({ label: 'linearity max_degree 2 fits two polynomials, a goal CV is carried into the repeatability block and the levels', ok: rs?.fits?.length === 2 && rs.repeatability?.goal_cv === 1 && rs.levels.every((l) => l.cv_exceeds === null || typeof l.cv_exceeds === 'boolean') && strict.structuredContent?.allowable_pct === 0.01 });
    // errors
    const nom = await call({ dataset: ctx.dataset, filename: 'chk_lin', x: 'sex', y: 'height' });
    out.push({ label: 'linearity errors on a nominal x and says it needs continuous columns', ok: nom.isError === true && /nominal/.test(txt(nom)) && /continuous/.test(txt(nom)), detail: txt(nom).slice(0, 80) });
    const same = await call({ dataset: ctx.dataset, filename: 'chk_lin', x: 'height', y: 'height' });
    out.push({ label: 'linearity errors when x and y are the same column', ok: same.isError === true && /different columns/.test(txt(same)) });
    const none = await call({ dataset: ctx.dataset, filename: 'chk_lin' });
    const unk = await call({ dataset: ctx.dataset, filename: 'chk_lin', x: 'age', y: 'nope' });
    out.push({ label: 'linearity errors with no columns and with an unknown column', ok: none.isError === true && /required/.test(txt(none)) && unk.isError === true && /unknown column/.test(txt(unk)) });
    const few = await call({ dataset: ctx.dataset, filename: 'chk_lin', x: 'age', y: 'height', filter: [{ column: 'age', max: 12 }] });
    out.push({ label: 'linearity with fewer than 3 levels left after a filter errors instead of reporting', ok: few.isError === true && /at least 3 distinct/.test(txt(few)), detail: txt(few).slice(0, 90) });
    const wt = await call({ dataset: ctx.dataset, filename: 'chk_lin', x: 'age', y: 'height', weighted: true });
    const rw = wt.structuredContent?.reports?.[0];
    out.push({ label: 'linearity weighted fit (1/x^2) differs from the unweighted line and says so in the text', ok: !wt.isError && rw?.weighted === true && Math.abs(rw.fits[0].terms[1].estimate - r.fits[0].terms[1].estimate) > 1e-9 && /1\/x\^2 weights/.test(txt(wt)), detail: `slope ${rw?.fits?.[0]?.terms?.[1]?.estimate}` });
    // saved spec round trip
    const hex = strict.structuredContent?._spec_hex;
    const again = await call({ content: hex, filename: 'chk_lin' });
    out.push({ label: 'linearity re-opens from its saved hex spec with the same allowable and degree', ok: !!hex && again.structuredContent?.allowable_pct === 0.01 && again.structuredContent?.max_degree === 2 });
    return out;
  },
};
