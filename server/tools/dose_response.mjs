import { z } from 'zod';

const MODELS = ['logistic4', 'logistic5', 'logistic3', 'logistic2', 'exponential2', 'exponential3', 'michaelis_menten', 'gompertz3', 'linear_log'];
const SIGMOID = ['logistic4', 'logistic5', 'logistic3', 'logistic2', 'gompertz3'];
const sig = (v, d = 5) => (v == null || Number.isNaN(v) ? 'NA' : Number(Number(v).toPrecision(d)).toString());
const pTxt = (p) => (p == null ? 'NA' : p < 0.0001 ? '<.0001' : p.toFixed(4));
const ci = (lo, hi) => `${sig(lo, 4)} to ${sig(hi, 4)}`;

function fitText(f, r, label) {
  if (f.error) return `${label}${f.error}.`;
  const s = f.summary_of_fit;
  const par = f.parameters.map((p) => `${p.term} ${sig(p.estimate, 5)}${p.std_error == null ? '' : ` (${ci(p.lower_95, p.upper_95)})`}`).join(', ');
  let t = `${label}${r.model_label}${r.log_x ? ' on log10 x' : ''}: ${par}. R-Square ${sig(s.rsquare, 5)}, RMSE ${sig(s.rmse, 5)}, SSE ${sig(s.sse, 5)}, AICc ${sig(s.aicc, 6)}, n ${s.observations}. ` +
    (f.converged ? `Converged in ${f.iterations} iterations.` : `DID NOT CONVERGE (${f.warnings?.[0] ?? 'see warnings'}); these are the best estimates reached after ${f.iterations} iterations.`);
  if (r.log_x && r.model !== 'linear_log') t += ' Location parameters are on the log10 x scale.';
  if (f.ec?.length) t += ` ${f.ec.map((e) => (e.x == null ? `EC${e.percent} none` : `EC${e.percent} ${sig(e.x, 5)} (${ci(e.lower, e.upper)})`)).join('; ')}.`;
  if (f.efficiency) { const e = f.efficiency; t += ` qPCR efficiency 10^(-1/slope) - 1 = ${sig(e.efficiency, 4)} (${sig(e.efficiency_percent, 4)}%)${e.lower_95 == null ? '' : `, 95% CI ${ci(e.lower_95, e.upper_95)}`}; slope ${sig(e.slope, 5)}, intercept ${sig(e.intercept, 5)}.`; }
  if (f.inverse?.length) t += ` Inverse prediction: ${f.inverse.map((v) => (v.x == null ? `y ${sig(v.y, 5)} has no solution` : `y ${sig(v.y, 5)} gives x ${sig(v.x, 5)} (${ci(v.lower, v.upper)})${v.extrapolated ? ' [outside the data]' : ''}`)).join('; ')}.`;
  return t;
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
  name: 'dose_response',
  title: 'Fit Curve',
  description: 'Fit Curve for dose-response, standard-curve and assay data: nonlinear least squares ' +
    'of one response (Y) against a concentration or dose (X), optionally one curve per level of a group column and a weight column. Models: logistic4 ' +
    '(4PL: lower, upper, inflection EC50, slope; the default), logistic5 (5PL with asymmetry), logistic3, logistic2, exponential2, exponential3, michaelis_menten, ' +
    'gompertz3 and linear_log (response against log10 x, the qPCR standard curve, which reports amplification efficiency 10^(-1/slope) - 1). Gives parameter ' +
    'estimates with standard errors and 95% CIs, Summary of Fit (SSE, RMSE, R-Square, AICc, BIC), correlation of estimates, EC10/EC50/EC90 (or any percentages; IC50 is the EC50 of a ' +
    'falling curve) with delta-method CIs, a Model Comparison when several models are requested, and for grouped curves the tests of equal parameters and ' +
    'parallelism (F tests of pooled against separate fits). inverse_prediction takes response values and returns the concentration with a 95% CI: use it to read ' +
    'unknowns off a standard curve (calibration). log_x fits on log10 x (default when every x is positive for the sigmoid models). Non-convergence returns the ' +
    'best estimates with a warning. Call after load_table; x and y default to the first two continuous columns.',
  ext: '.sldr',
  mime: 'application/x-stemleaf-doseresponse',
  ui: 'dose_response.html',
  promptHint: 'Open a Fit Curve with the dose_response tool (dataset="ds_1", x="conc", y="signal", model="logistic4", inverse_prediction=[0.5], filename="standard_curve"); a 4PL by default.',
  contextNumbers: ['ec50', 'rsquare'],
  input: {
    x: z.string().max(80).optional().describe('X: concentration or dose (continuous). Default: the first continuous column'),
    y: z.string().max(80).optional().describe('Y: response (continuous). Default: the second continuous column'),
    group: z.string().max(80).optional().describe('One curve per level of this column, overlaid, with a parameter comparison (at most 12 levels)'),
    weight: z.string().max(80).optional().describe('Weight column (nonnegative; rows with weight 0 are left out)'),
    model: z.enum(MODELS).optional().describe('logistic4 (default), logistic5, logistic3 (lower asymptote 0), logistic2 (asymptotes 0 and 1), exponential2, exponential3, michaelis_menten, gompertz3, linear_log (y against log10 x)'),
    models: z.array(z.enum(MODELS)).max(9).optional().describe('Extra models to fit for the Model Comparison table (AICc, BIC, R-Square); the details are for `model`'),
    log_x: z.boolean().optional().describe('Fit and plot on log10 x. Default true for the sigmoid models when every x is positive, false otherwise; always on for linear_log'),
    ci_band: z.boolean().optional().describe('95% confidence band of the curve by the delta method (default true)'),
    inverse_prediction: z.array(z.number()).max(30).optional().describe('Response values to invert to x with 95% CIs by the delta method (read unknowns off the standard curve)'),
    ec_values: z.array(z.number().gt(0).lt(100)).max(12).optional().describe('Percentages of the way from the lower to the upper asymptote for EC values with CIs (default 10, 50, 90; not for exponential or linear_log)'),
    compare_parameters: z.boolean().optional().describe('Grouped fits: F tests of equal parameters (pooled against separate fits), of parallel curves (logistic models: common slope and asymptotes, free EC50) and per parameter (default true)'),
    residuals: z.boolean().optional().describe('Include the residuals and the residual plot (default true)'),
  },
  async run(spec, ctx) {
    const { ds } = ctx;
    const cont = ds.meta.filter((c) => c.type === 'continuous').map((c) => c.name);
    const meta = (n) => {
      const m = ds.meta.find((c) => c.name === n);
      if (!m) throw new Error(`unknown column '${n}'; columns are: ${ds.names.join(', ')}`);
      return m;
    };
    let x = spec.x, y = spec.y;
    if (!x || !y) {
      if (cont.length < 2) throw new Error('x (concentration) and y (response) are required: the table needs two continuous columns');
      x = x || cont.find((c) => c !== y); y = y || cont.find((c) => c !== x);
    }
    if (x === y) throw new Error('X and Y must be different columns');
    for (const [n, role] of [[x, 'X'], [y, 'Y'], [spec.weight, 'Weight']]) if (n && meta(n).type !== 'continuous') throw new Error(`${role} column '${n}' must be continuous`);
    if (spec.group) meta(spec.group);
    const model = spec.model ?? 'logistic4';
    const xs = ds.columns[x].map((v) => (v == null || v === '' ? null : Number(v))).filter((v) => v != null && Number.isFinite(v));
    const logx = model === 'linear_log' ? true : spec.log_x ?? (SIGMOID.includes(model) && xs.length > 0 && xs.every((v) => v > 0));
    const cols = ctx.columnsOf(ds, [...new Set([x, y, spec.group, spec.weight].filter(Boolean))]);
    const args = { x, y, group: spec.group ?? null, weight: spec.weight ?? null, model, models: spec.models ?? [], log_x: logx, ci_band: spec.ci_band !== false,
      inverse: spec.inverse_prediction ?? [], ec: spec.ec_values ?? [10, 50, 90], compare: spec.compare_parameters !== false, residuals: spec.residuals !== false };
    checkMagnitude(ds, [x, y]);
    const r = await ctx.runR('dose_response', cols, args);
    if (r.error) throw new Error(r.error);
    const lead = r.fits.find((f) => !f.error);
    const ec50 = lead?.ec?.find((e) => e.percent === 50)?.x ?? null;
    const head = `Fit Curve: ${y} by ${x}${r.group ? ` (one curve per ${r.group})` : ''}${r.weight ? `, weight ${r.weight}` : ''}`;
    const parts = r.fits.map((f) => fitText(f, r, r.group ? `[${f.group}] ` : ''));
    let text = `${head}. ${parts.join(' ')}`;
    const c = r.compare_parameters;
    if (c?.equal) text += ` Test of equal parameters across curves: F ${sig(c.equal.f_ratio, 4)}, DFNum ${c.equal.df_num}, DFDen ${c.equal.df_den}, Prob > F ${pTxt(c.equal.prob)}.`;
    if (c?.parallel) text += ` Parallelism (common slope and asymptotes, free ${c.parallel_free}): F ${sig(c.parallel.f_ratio, 4)}, DFNum ${c.parallel.df_num}, DFDen ${c.parallel.df_den}, Prob > F ${pTxt(c.parallel.prob)}.`;
    if (c?.by_parameter?.some((b) => b.prob != null)) text += ` Per parameter Prob > F: ${c.by_parameter.map((b) => `${b.term} ${pTxt(b.prob)}`).join(', ')}.`;
    if ((r.comparison ?? []).length > 1) text += ` Model Comparison (AICc): ${r.comparison.map((m) => (m.error ? `${m.label} failed` : `${m.label} ${sig(m.aicc, 6)}`)).join('; ')}.`;
    const warn = [...(r.warnings ?? []), ...(c?.warnings ?? [])];
    if (warn.length) text += ` Warnings: ${warn.join('; ')}.`;
    if (ds.filtered) text += ` Data Filter: ${ds.nrow} of ${ds.nrow_total} rows used.`;
    const rsq = lead?.summary_of_fit?.rsquare ?? null;
    const outSpec = { ...spec, x, y, model, log_x: logx };
    return { text, spec: outSpec, structuredContent: { ...r, ec50, rsquare: rsq, columns: ds.meta.map((m) => ({ name: m.name, type: m.type })) } };
  },
  async checks(call, ctx) {
    const out = [];
    // Synthetic tables go in through load_table (the checks run in check.mjs, which got the server URL as its argument).
    const url = process.argv.find((a) => /^https?:\/\//.test(a)) ?? 'http://127.0.0.1:3030/mcp';
    let rid = 9000;
    const loadCsv = async (cols, name) => {
      const names = Object.keys(cols), n = cols[names[0]].length;
      const csv = [names.join(','), ...Array.from({ length: n }, (_, i) => names.map((k) => (cols[k][i] == null ? '' : cols[k][i])).join(','))].join('\n');
      const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++rid, method: 'tools/call', params: { name: 'load_table', arguments: { content: csv, name } } }) });
      const body = await res.text();
      const line = body.split('\n').map((l) => l.replace(/^data: /, '').trim()).filter((l) => l.startsWith('{')).pop();
      return JSON.parse(line).result.structuredContent.id;
    };
    const rng = (seed) => () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const normal = (seed, sd) => { const r = rng(seed); return () => sd * Math.sqrt(-2 * Math.log(r() || 1e-12)) * Math.cos(2 * Math.PI * r()); };
    const L10 = (v) => Math.log(v) / Math.LN10;
    const SER = [0.01, 0.03, 0.1, 0.3, 1, 3, 10, 30, 100];
    const X = SER.flatMap((v) => [v, v, v]);
    const f4 = (x, p = [0.1, 2, 0.2, 1.8]) => p[0] + (p[1] - p[0]) / (1 + Math.exp(-p[3] * (L10(x) - p[2])));
    const rnd = (v) => Math.round(v * 1e6) / 1e6;
    const get = (r) => r.structuredContent ?? {};
    const par = (f, name) => f.parameters.find((p) => p.term === name);

    // 1 noiseless 4PL
    const clean = await loadCsv({ x: X, y: X.map((x) => f4(x)) }, 'dr_clean');
    const r1 = get(await call({ dataset: clean, filename: 'chk_dr', x: 'x', y: 'y', inverse_prediction: [f4(2.5)] }));
    const e1 = r1.fits?.[0];
    const truth = { lower: 0.1, upper: 2, ec50: 0.2, slope: 1.8 };
    const err1 = e1 ? Math.max(...Object.entries(truth).map(([k, v]) => Math.abs(par(e1, k).estimate - v))) : 1;
    out.push({ label: 'dose_response noiseless 4PL recovers lower, upper, ec50 and slope to 1e-6 and converges', ok: !!e1 && e1.converged && err1 < 1e-6 && r1.log_x === true, detail: `max error ${err1.toExponential(2)}, ${e1?.iterations} iterations` });
    out.push({ label: 'dose_response inverse prediction of a noiseless curve returns the known x', ok: Math.abs((e1?.inverse?.[0]?.x ?? 0) - 2.5) < 1e-6 * 2.5, detail: `x ${e1?.inverse?.[0]?.x}` });
    out.push({ label: 'dose_response EC50 equals 10^ec50 for a 4PL on log x and the EC50 lands in structuredContent', ok: Math.abs((r1.ec50 ?? 0) - Math.pow(10, 0.2)) < 1e-6 && e1?.ec?.length === 3, detail: `ec50 ${r1.ec50}` });

    // 2 noisy 4PL with models, band, residuals
    const nz = normal(11, 0.04);
    const noisy = await loadCsv({ x: X, y: X.map((x) => rnd(f4(x) + nz())) }, 'dr_noisy');
    const raw2 = await call({ dataset: noisy, filename: 'chk_dr', x: 'x', y: 'y', models: ['logistic5', 'logistic3', 'michaelis_menten'], inverse_prediction: [1], ec_values: [20, 50, 80] });
    const r2 = get(raw2), txt2 = raw2.content?.[0]?.text ?? '';
    const e2 = r2.fits?.[0];
    out.push({ label: 'dose_response noisy 4PL converges, R-Square above 0.98, the ec50 interval covers the truth and the band has 80 points', ok: !!e2 && e2.converged && e2.summary_of_fit.rsquare > 0.98 && par(e2, 'ec50').lower_95 < 0.2 && par(e2, 'ec50').upper_95 > 0.2 && e2.curve.lower?.length === 80 && e2.curve.x.length === 80, detail: `R2 ${e2?.summary_of_fit.rsquare.toFixed(4)}` });
    const cm = r2.comparison ?? [];
    out.push({ label: 'dose_response model comparison lists four models and prefers a logistic over Michaelis Menten', ok: cm.length === 4 && cm[0].model === 'logistic4' && cm.find((m) => m.model === 'michaelis_menten').aicc > cm[0].aicc, detail: cm.map((m) => `${m.model} ${m.aicc?.toFixed?.(1)}`).join(', ') });
    out.push({ label: 'dose_response gives 27 residuals aligned with the rows and the correlation of estimates is a 4 x 4 matrix with a unit diagonal', ok: r2.residuals?.residual?.length === 27 && r2.residuals.row[26] === 26 && e2.correlation?.length === 4 && Math.abs(e2.correlation[2][2] - 1) < 1e-12, detail: `n ${r2.n}` });
    out.push({ label: 'dose_response inverse CI brackets the estimate and the text carries the parameters, EC50, R-Square and the inverse prediction', ok: e2?.inverse?.[0]?.lower < e2?.inverse?.[0]?.x && e2.inverse[0].x < e2.inverse[0].upper && /R-Square/.test(txt2) && /EC50/.test(txt2) && /ec50/.test(txt2) && /Inverse prediction/.test(txt2) && /Model Comparison/.test(txt2), detail: txt2.slice(0, 90) });

    // 3 5PL on asymmetric data
    const az = normal(12, 0.02);
    const asym = await loadCsv({ x: X, y: X.map((x) => rnd(0.2 + 1.6 * Math.pow(1 / (1 + Math.exp(-2.2 * (L10(x) - 0.4))), 0.4) + az())) }, 'dr_asym');
    const r3 = get(await call({ dataset: asym, filename: 'chk_dr', x: 'x', y: 'y', model: 'logistic5' }));
    const e3 = r3.fits?.[0];
    out.push({ label: 'dose_response 5PL on asymmetric data converges and the asymmetry interval covers 0.4', ok: !!e3 && e3.converged && par(e3, 'asymmetry').lower_95 < 0.4 && par(e3, 'asymmetry').upper_95 > 0.4, detail: `asymmetry ${par(e3 ?? { parameters: [] }, 'asymmetry')?.estimate?.toFixed(3)}` });

    // 4 Michaelis Menten
    const MX = [0.5, 1, 2, 4, 8, 16, 32, 64].flatMap((v) => [v, v, v]); const mz = normal(13, 2);
    const mm = await loadCsv({ s: MX, v: MX.map((s) => rnd((120 * s) / (9 + s) + mz())) }, 'dr_mm');
    const r4 = get(await call({ dataset: mm, filename: 'chk_dr', x: 's', y: 'v', model: 'michaelis_menten' }));
    const e4 = r4.fits?.[0];
    out.push({ label: 'dose_response michaelis_menten fits on x itself (log_x off) and recovers vmax and km within 10%', ok: !!e4 && r4.log_x === false && Math.abs(par(e4, 'vmax').estimate / 120 - 1) < 0.1 && Math.abs(par(e4, 'km').estimate / 9 - 1) < 0.1 && e4.ec?.[1]?.percent === 50, detail: `vmax ${par(e4 ?? { parameters: [] }, 'vmax')?.estimate?.toFixed(1)}, km ${par(e4 ?? { parameters: [] }, 'km')?.estimate?.toFixed(2)}` });

    // 5 qPCR standard curve
    const QX = [1e2, 1e3, 1e4, 1e5, 1e6, 1e7].flatMap((v) => [v, v, v]); const qz = normal(14, 0.1);
    const q = await loadCsv({ copies: QX, cq: QX.map((c) => rnd(38.2 - 3.32 * L10(c) + qz())) }, 'dr_qpcr');
    const raw5 = await call({ dataset: q, filename: 'chk_dr', x: 'copies', y: 'cq', model: 'linear_log', inverse_prediction: [30] });
    const r5 = get(raw5);
    const e5 = r5.fits?.[0];
    out.push({ label: 'dose_response linear_log on a 10-fold dilution series reports slope near -3.32 and efficiency near 1 with a CI', ok: !!e5?.efficiency && Math.abs(e5.efficiency.slope + 3.32) < 0.1 && Math.abs(e5.efficiency.efficiency - 1) < 0.05 && e5.efficiency.lower_95 < e5.efficiency.efficiency && e5.efficiency.upper_95 > e5.efficiency.efficiency && /efficiency/.test(raw5.content?.[0]?.text ?? ''), detail: `slope ${e5?.efficiency?.slope?.toFixed(3)}, efficiency ${e5?.efficiency?.efficiency?.toFixed(4)}` });
    out.push({ label: 'dose_response qPCR unknown at Cq 30 reads back a copy number consistent with the fitted line', ok: Math.abs(L10(e5?.inverse?.[0]?.x ?? 1) - (30 - e5.efficiency.intercept) / e5.efficiency.slope) < 1e-9 && r5.log_x === true });

    // 6 grouped with comparison
    const gz = normal(15, 0.04); const G = [], GX = [], GY = [];
    [['A', 0.0], ['B', 0.6]].forEach(([nm, c]) => X.forEach((x) => { G.push(nm); GX.push(x); GY.push(rnd(f4(x, [0.1, 2, c, 1.8]) + gz())); }));
    const grp = await loadCsv({ x: GX, y: GY, cmp: G }, 'dr_group');
    const r6 = get(await call({ dataset: grp, filename: 'chk_dr', x: 'x', y: 'y', group: 'cmp' }));
    out.push({ label: 'dose_response grouped fit returns one curve per level and tests: equal parameters rejected, parallel curves not rejected', ok: r6.fits?.length === 2 && r6.fits.every((f) => f.converged) && r6.compare_parameters?.equal?.prob < 0.001 && r6.compare_parameters?.parallel?.prob > 0.01 && r6.compare_parameters.by_parameter.length === 4, detail: `equal p ${r6.compare_parameters?.equal?.prob?.toExponential(2)}, parallel p ${r6.compare_parameters?.parallel?.prob?.toFixed(3)}` });
    out.push({ label: 'dose_response grouped EC50 differs by about 0.6 log units between the curves', ok: Math.abs(L10(r6.fits?.[1]?.ec?.[1]?.x ?? 1) - L10(r6.fits?.[0]?.ec?.[1]?.x ?? 1) - 0.6) < 0.1 });
    const r6b = await call({ dataset: grp, filename: 'chk_dr', x: 'x', y: 'y', group: 'cmp', compare_parameters: false });
    out.push({ label: 'dose_response compare_parameters false leaves the tests out', ok: get(r6b).compare_parameters == null && get(r6b).fits?.length === 2 });

    // 7 weights, missing values, filter
    const wts = X.map((_, i) => (i % 3 === 0 ? 0 : 1 + (i % 2)));
    const wt = await loadCsv({ x: X, y: X.map((x) => rnd(f4(x) + nz())), w: wts }, 'dr_weight');
    const r7 = get(await call({ dataset: wt, filename: 'chk_dr', x: 'x', y: 'y', weight: 'w' }));
    out.push({ label: 'dose_response weight column: rows with weight 0 leave the fit and the weights enter the sums', ok: r7.n === wts.filter((w) => w > 0).length && r7.fits?.[0]?.converged && r7.fits[0].summary_of_fit.sum_weights === wts.reduce((s, w) => s + w, 0), detail: `n ${r7.n}` });
    const mv = await loadCsv({ x: X.map((v, i) => (i === 4 ? null : v)), y: X.map((x, i) => (i === 9 ? null : rnd(f4(x) + nz()))) }, 'dr_missing');
    const r8 = get(await call({ dataset: mv, filename: 'chk_dr', x: 'x', y: 'y' }));
    out.push({ label: 'dose_response missing x or y drops the rows and the row positions skip them', ok: r8.n === 25 && !r8.points.row.includes(4) && !r8.points.row.includes(9) && r8.points.row.length === 25 });
    const r9 = await call({ dataset: noisy, filename: 'chk_dr', x: 'x', y: 'y', filter: [{ column: 'x', min: 0.1 }] });
    out.push({ label: 'dose_response Data Filter keeps the rows with x of at least 0.1 and reports it', ok: get(r9).n === 21 && get(r9)._nrow === 21 && get(r9)._nrow_total === 27 && /21 of 27 rows/.test(r9.content?.[0]?.text ?? ''), detail: `n ${get(r9).n}` });

    // 8 errors and non-convergence
    const few = await loadCsv({ x: [1, 2, 3], y: [1, 2, 3.5] }, 'dr_few');
    const rf = await call({ dataset: few, filename: 'chk_dr', x: 'x', y: 'y' });
    out.push({ label: 'dose_response with fewer rows than parameters is an error that says so', ok: rf.isError === true && /more complete rows than parameters/.test(rf.content?.[0]?.text ?? ''), detail: rf.content?.[0]?.text?.slice(0, 80) });
    const neg = await loadCsv({ x: [-1, 0.5, 1, 2, 3, 4, 5, 6], y: [1, 2, 3, 4, 5, 6, 7, 8.5] }, 'dr_neg');
    const rn = await call({ dataset: neg, filename: 'chk_dr', x: 'x', y: 'y', log_x: true });
    out.push({ label: 'dose_response negative x with log_x on is an error that names log10 x', ok: rn.isError === true && /log10 x/.test(rn.content?.[0]?.text ?? ''), detail: rn.content?.[0]?.text?.slice(0, 80) });
    const rn2 = get(await call({ dataset: neg, filename: 'chk_dr', x: 'x', y: 'y', model: 'michaelis_menten' }));
    out.push({ label: 'dose_response negative x without log_x fits on x (the log default is off when x has non-positive values)', ok: rn2.log_x === false && rn2.fits?.length === 1 });
    const nzz = normal(16, 1);
    const junk = await loadCsv({ x: SER.flatMap((v) => [v, v]), y: SER.flatMap(() => [5 + nzz(), 5 + nzz()]) }, 'dr_junk');
    const rj = await call({ dataset: junk, filename: 'chk_dr', x: 'x', y: 'y' });
    out.push({ label: 'dose_response pure noise returns the best point with a clear converged flag and no error', ok: rj.isError !== true && typeof get(rj).fits?.[0]?.converged === 'boolean' && (get(rj).fits[0].converged || get(rj).warnings?.length > 0), detail: `converged ${get(rj).fits?.[0]?.converged}, ${get(rj).warnings?.[0] ?? ''}`.slice(0, 100) });
    return out;
  },
};
