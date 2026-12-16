import { z } from 'zod';

// Variability / Attribute Gauge Chart for
// reproducibility and gauge studies. The numbers come from r/op_variability.R (and its JavaScript port ui/kit-r-variability.js).
const MAX_FACTORS = 4;
const MAX_CELLS = 300;
const MAX_LEVELS = 200;
const MODELS = ['nested', 'crossed', 'crossed_then_nested', 'nested_then_crossed'];
const OPTION_IDS = ['connect_cell_means', 'show_group_means', 'show_grand_mean', 'std_dev_chart', 'points_jittered', 'box_plots', 'variance_components', 'gauge_rr', 'heterogeneity_of_variance'];
const DEFAULT_OPTIONS = ['show_group_means', 'show_grand_mean', 'variance_components'];
const sig = (v, d = 5) => (v == null || Number.isNaN(v) ? 'NA' : Number(Number(v).toPrecision(d)).toString());
const pTxt = (p) => (p == null ? 'NA' : p < 0.0001 ? '<.0001' : p.toFixed(4));
const pct = (v) => (v == null ? 'NA' : `${Number(v).toFixed(1)}%`);

function varianceText(vc, factors) {
  const rows = vc.rows.map((r) => `${r.component === 'Within' ? 'Within (repeatability)' : r.component} ${sig(r.variance, 5)} (${pct(r.percent_of_total)})`).join(', ');
  const model = vc.model_used === vc.model ? vc.model : `${vc.model} (${vc.model_used} for ${factors.length} factor${factors.length === 1 ? '' : 's'})`;
  let t = `Variance Components (${model} model, EMS${vc.balanced ? '' : ', unbalanced'}): ${rows}; total ${sig(vc.total.variance, 5)} (std dev ${sig(vc.total.std_dev, 5)}).`;
  const neg = vc.rows.filter((r) => r.raw < 0).map((r) => `${r.component} ${sig(r.raw, 4)}`);
  if (neg.length) t += ` Negative estimates reported as 0 (raw: ${neg.join(', ')}).`;
  for (const n of vc.notes) if (!/negative estimates/.test(n)) t += ` Note: ${n}.`;
  return t;
}

function gaugeText(g) {
  const c = (name) => g.components.find((x) => x.source === name);
  const one = (x) => `${x.source} std dev ${sig(x.std_dev, 4)} (${pct(x.percent_of_total)} of total variation${x.percent_tolerance == null ? '' : `, ${pct(x.percent_tolerance)} of tolerance`})`;
  let t = `Gauge R&R (part ${g.part}, operator ${g.operator}; ${g.parts} parts x ${g.operators} operators x ${g.replicates} replicates, K ${g.k_sigma}${g.interaction_pooled ? ', interaction pooled into repeatability' : ''}): ` +
    `${one(c('Repeatability'))}; ${one(c('Reproducibility'))}; ${one(c('Gauge R&R'))}; ${one(c('Part-to-Part'))}. `;
  t += `Number of distinct categories ${g.distinct_categories == null ? 'NA' : g.distinct_categories}, discrimination ratio ${sig(g.discrimination_ratio, 4)}.`;
  if (g.tolerance != null) t += ` Tolerance ${sig(g.tolerance, 5)}; precision to tolerance ${sig(g.precision_to_tolerance, 4)}.`;
  return t;
}

function hetText(het) {
  return 'Heterogeneity of variance: ' + het.map((h) => {
    if (!h.tests.length) return `${h.by}: ${h.note ?? 'not available'}`;
    const t = (n) => h.tests.find((x) => x.test === n);
    return `${h.by} (${h.groups} groups) Levene F ${sig(t('Levene')?.statistic, 4)} Prob > F ${pTxt(t('Levene')?.prob)}, Brown-Forsythe Prob > F ${pTxt(t('Brown-Forsythe')?.prob)}${t('Bartlett') ? `, Bartlett Prob > ChiSq ${pTxt(t('Bartlett').prob)}` : ''}`;
  }).join('; ') + '.';
}

function levelCount(ds, name) { return new Set(ds.columns[name].filter((v) => v != null && v !== '')).size; }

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
  name: 'variability',
  title: 'Variability / Attribute Gauge Chart',
  description: 'Variability Chart for assay ' +
    'reproducibility, repeatability and gauge studies. One continuous Y and up to four nominal X columns in order, nested left ' +
    'to right (for example operator, day, run, replicate); an optional part column for gauge studies and an optional standard ' +
    '(reference value) column. Draws the chart (points, cell means, group means, grand mean, a second chart of cell standard ' +
    'deviations) and reports variance components by expected mean squares (EMS, no REML): nested (default), crossed, crossed_then_nested ' +
    'or nested_then_crossed, with negative estimates reported as 0, percent of total and square roots; Gauge R&R (AIAG, EMS: ' +
    'repeatability, reproducibility, part-to-part, percent of total variation and of tolerance when tolerance or lsl and usl are ' +
    'given, number of distinct categories); heterogeneity of variance (Levene, Brown-Forsythe, Bartlett across cells and each factor); ' +
    'and the bias against a standard column. Use it for operator, day or run effects, nested designs and gauge studies. ' +
    '`options` turns on the options-menu items: connect_cell_means, show_group_means, show_grand_mean, std_dev_chart, points_jittered, ' +
    'box_plots, variance_components, gauge_rr, heterogeneity_of_variance (default when options is omitted: show_group_means, ' +
    'show_grand_mean, variance_components). Crossed models and Gauge R&R need balanced cells. Call after load_table.',
  ext: '.slvar',
  mime: 'application/x-stemleaf-variability',
  ui: 'variability.html',
  promptHint: 'Open a Variability chart with the variability tool (dataset="ds_1", y="signal", x=["operator","day"], options=["variance_components","gauge_rr"], filename="repro"); nested variance components by EMS and Gauge R&R.',
  contextNumbers: ['total_variance', 'repeatability_variance', 'gauge_rr_percent'],
  input: {
    y: z.string().max(80).optional().describe('Y, Response: a continuous column (required unless reopening a saved spec)'),
    x: z.array(z.string().max(80)).min(1).max(MAX_FACTORS).optional().describe('X, Grouping columns in order, nested left to right (the first is outermost); up to four nominal columns (required unless reopening a saved spec)'),
    part: z.string().max(80).optional().describe('Part, Sample ID for a gauge study; added after X as the innermost grouping when it is not one of the X columns'),
    operator: z.string().max(80).optional().describe('Gauge R&R: the operator column (default: the first X column that is not the part)'),
    standard: z.string().max(80).optional().describe('Standard: a numeric column holding the reference value of each row; adds a bias table'),
    options: z.array(z.string().max(32)).max(20).optional().describe(`Options-menu items that are on: ${OPTION_IDS.join(', ')}. Omit for the defaults (${DEFAULT_OPTIONS.join(', ')}).`),
    model: z.enum(MODELS).optional().describe('Variance components model (default nested). Crossed models need balanced data; with two factors crossed_then_nested is crossed and nested_then_crossed is nested.'),
    tolerance: z.number().positive().optional().describe('Gauge R&R: tolerance width (USL - LSL) for the percent of tolerance column'),
    lsl: z.number().optional().describe('Gauge R&R: lower specification limit (with usl, gives the tolerance)'),
    usl: z.number().optional().describe('Gauge R&R: upper specification limit'),
    k_sigma: z.number().positive().optional().describe('Gauge R&R: number of standard deviations in the study variation (default 6; 5.15 is the older AIAG value)'),
    interaction_alpha: z.number().min(0).max(1).optional().describe('Gauge R&R: pool the part by operator interaction into repeatability when its p-value exceeds this (AIAG uses 0.25); default keeps the interaction'),
  },
  async run(spec, ctx) {
    const { ds } = ctx;
    // With no columns given (the tile opened bare) pick the first continuous column as Y and the nominal column with the fewest levels (2 to 12) as X, as a launch dialog would offer.
    if (!spec.y) { const yc = ds.meta.find((c) => c.type === 'continuous'); if (yc) spec = { ...spec, y: yc.name }; }
    if (![].concat(spec.x ?? []).length) {
      const nom = ds.meta.filter((c) => c.type !== 'continuous' && c.name !== spec.y).map((c) => ({ name: c.name, k: levelCount(ds, c.name) })).filter((c) => c.k >= 2 && c.k <= 12).sort((a, b) => a.k - b.k);
      if (nom.length) spec = { ...spec, x: [nom[0].name] };
    }
    const x = [].concat(spec.x ?? []).map(String).filter((s) => s.length);
    if (!spec.y) throw new Error('y (response) is required');
    if (!x.length) throw new Error('x needs at least one grouping column');
    if (x.length > MAX_FACTORS) throw new Error(`at most ${MAX_FACTORS} X columns are supported`);
    const meta = (n) => {
      const m = ds.meta.find((c) => c.name === n);
      if (!m) throw new Error(`unknown column '${n}'; columns are: ${ds.names.join(', ')}`);
      return m;
    };
    if (meta(spec.y).type !== 'continuous') throw new Error(`Y '${spec.y}' must be a continuous (numeric) column`);
    const roles = [...x, ...(spec.part ? [spec.part] : []), ...(spec.operator ? [spec.operator] : []), ...(spec.standard ? [spec.standard] : [])];
    roles.forEach(meta);
    if (spec.standard && meta(spec.standard).type !== 'continuous') throw new Error(`standard '${spec.standard}' must be a numeric column`);
    if (x.includes(spec.y) || (spec.part && spec.part === spec.y) || new Set(x).size !== x.length) throw new Error('Y and the X columns must be different columns');
    for (const n of new Set([...x, ...(spec.part ? [spec.part] : [])])) if (levelCount(ds, n) > MAX_LEVELS) throw new Error(`'${n}' has more than ${MAX_LEVELS} distinct levels; pick a column with fewer levels`);
    const opts = Array.isArray(spec.options) ? spec.options : DEFAULT_OPTIONS;
    const on = (id) => opts.includes(id);
    const args = { y: spec.y, x, part: spec.part ?? null, operator: spec.operator ?? null, standard: spec.standard ?? null,
      variance_components: on('variance_components'), gauge_rr: on('gauge_rr'), heterogeneity_of_variance: on('heterogeneity_of_variance'), box_plots: on('box_plots'),
      model: spec.model ?? 'nested', tolerance: spec.tolerance ?? null, lsl: spec.lsl ?? null, usl: spec.usl ?? null, k_sigma: spec.k_sigma ?? 6, interaction_alpha: spec.interaction_alpha ?? null };
    const names = [...new Set([spec.y, ...x, ...(spec.part ? [spec.part] : []), ...(spec.standard ? [spec.standard] : [])])];
    checkMagnitude(ds, [spec.y]);
    const r = await ctx.runR('variability', ctx.columnsOf(ds, names), args);
    if (r.error) throw new Error(r.error);
    if (r.n_cells > MAX_CELLS) throw new Error(`the X columns make ${r.n_cells} cells; the chart supports at most ${MAX_CELLS}. Use fewer or coarser grouping columns`);
    const dropped = r.n_rows - r.n;
    const head = `Variability chart: ${spec.y} by ${r.factors.join(' > ')}, n ${r.n} in ${r.n_cells} cells${dropped ? ` (${dropped} of ${r.n_rows} rows have a missing value and are left out)` : ''}; grand mean ${sig(r.grand_mean, 6)}, pooled within-cell std dev ${sig(r.pooled_sd, 5)}.`;
    const parts = [head];
    if (r.variance_components) parts.push(varianceText(r.variance_components, r.factors));
    else if (r.variance_components_note) parts.push('Variance components: ' + r.variance_components_note + '.');
    if (r.gauge_rr) parts.push(gaugeText(r.gauge_rr));
    if (r.heterogeneity) parts.push(hetText(r.heterogeneity));
    if (r.standard) { const o = r.standard.overall; parts.push(`Standard ${r.standard.column}: overall bias ${sig(o.bias, 4)} (n ${o.n}, t ${sig(o.t_ratio, 4)}, Prob>|t| ${pTxt(o.prob_t)}).`); }
    if (ds.filtered) parts.push(`Data Filter: ${ds.nrow} of ${ds.nrow_total} rows used.`);
    const rep = r.variance_components?.rows.find((q) => q.component === 'Within');
    const g = r.gauge_rr?.components;
    const numbers = {
      total_variance: r.variance_components?.total.variance ?? g?.find((c) => c.source === 'Total Variation')?.variance ?? null,
      repeatability_variance: rep?.variance ?? g?.find((c) => c.source === 'Repeatability')?.variance ?? null,
      gauge_rr_percent: g?.find((c) => c.source === 'Gauge R&R')?.percent_of_total ?? null,
    };
    return { text: parts.join(' '), spec: { ...spec, x, options: opts }, structuredContent: { ...r, options: opts, numbers, columns: ds.meta.map((m) => ({ name: m.name, type: m.type })) } };
  },
  async checks(call, ctx) {
    const tile = this;
    const out = [];
    const txt = (r) => r.content?.[0]?.text ?? '';
    const columnsOf = (ds, names) => Object.fromEntries(names.map((n) => [n, ds.columns[n]]));
    // A tile check cannot reach load_table: synthetic tables go straight to run() with the R runner.
    const { runR } = await import('../lib/r.mjs');
    const table = (columns, types = {}) => ({ id: 'ds_fake', name: 'fake', nrow: Object.values(columns)[0].length, names: Object.keys(columns), columns, meta: Object.keys(columns).map((n) => ({ name: n, type: types[n] ?? (typeof columns[n].find((v) => v != null) === 'number' ? 'continuous' : 'nominal'), missing: 0 })) });
    const runSyn = (ds, s) => tile.run(s, { ds, runR, columnsOf });
    const asNominal = { op: 'nominal', day: 'nominal', rep: 'nominal', part: 'nominal', operator: 'nominal' };

    // measures.csv: group (3 levels) nested qc (2 levels), Y = gene_a
    const m = await call({ dataset: ctx.dataset2, filename: 'chk_var', y: 'gene_a', x: ['group', 'qc'] });
    const M = m.structuredContent ?? {};
    const vcM = M.variance_components;
    out.push({ label: 'variability measures gene_a by group > qc: nested components group, qc[group], Within, percents sum to 100, total is their sum', ok: m.isError !== true && vcM?.rows?.map((r) => r.component).join() === 'group,qc[group],Within' && Math.abs(vcM.rows.reduce((s, r) => s + r.percent_of_total, 0) - 100) < 1e-9 && Math.abs(vcM.rows.reduce((s, r) => s + r.variance, 0) - vcM.total.variance) < 1e-9 && M.n === 120 && M.n_cells === 6, detail: txt(m).slice(0, 90) });
    const ss = vcM?.anova ?? [];
    const sumSS = ss.filter((a) => !['Total'].includes(a.source)).reduce((s, a) => s + a.ss, 0), sumDf = ss.filter((a) => a.source !== 'Total').reduce((s, a) => s + a.df, 0);
    out.push({ label: 'variability nested sums of squares and degrees of freedom add up to the total; cell counts add up to n', ok: Math.abs(sumSS - ss.find((a) => a.source === 'Total')?.ss) < 1e-8 * sumSS && sumDf === 119 && M.cells?.reduce((s, c) => s + c.n, 0) === 120 && M.points?.y?.length === 120 && M.points?.row?.length === 120, detail: `SS ${sig(sumSS, 8)}` });
    out.push({ label: 'variability text carries the variance components, the total and the grand mean', ok: /Variance Components \(nested model, EMS/.test(txt(m)) && /Within \(repeatability\)/.test(txt(m)) && /total /.test(txt(m)) && /grand mean/.test(txt(m)) && /group > qc/.test(txt(m)) });
    out.push({ label: 'variability result carries the numbers for the model context (total and repeatability variance)', ok: M.numbers?.total_variance === vcM?.total.variance && M.numbers?.repeatability_variance === vcM?.rows?.[2]?.variance });

    // synthetic balanced nested design operator (4) x day (3) x replicate (5) with known components (sd 3, 2, 1)
    const nOp = 4, nDay = 3, nRep = 5; const op = [], day = [], rep = [], y = [];
    const g = (i) => { const s = Math.sin(i * 12.9898 + 4.1414) * 43758.5453; return s - Math.floor(s); };
    const z = (i) => Math.sqrt(-2 * Math.log(g(i) || 1e-9)) * Math.cos(2 * Math.PI * g(i + 1000));
    let q = 0; const aOp = Array.from({ length: nOp }, (_, i) => 3 * z(i + 1)), dDay = Array.from({ length: nOp * nDay }, (_, i) => 2 * z(i + 50));
    for (let i = 0; i < nOp; i++) for (let j = 0; j < nDay; j++) for (let r = 0; r < nRep; r++) { op.push(`op${i + 1}`); day.push(`d${j + 1}`); rep.push(`r${r + 1}`); y.push(10 + aOp[i] + dDay[i * nDay + j] + z(200 + q++)); }
    const syn = table({ y, op, day, rep }, asNominal);
    const s1 = await runSyn(syn, { dataset: 'ds_fake', y: 'y', x: ['op', 'day'] });
    const vc1 = s1.structuredContent.variance_components; const [rOp, rDay, rWin] = vc1.rows; const aOv = vc1.anova;
    out.push({ label: 'variability synthetic nested design: the EMS formulas hold exactly (day = (MS_day - MSE) / 5, operator = (MS_op - MS_day) / 15) and the design is balanced', ok: vc1.balanced === true && Math.abs(rDay.raw - (rDay.ms - rWin.ms) / nRep) < 1e-9 && Math.abs(rOp.raw - (rOp.ms - rDay.ms) / (nDay * nRep)) < 1e-9 && rWin.df === nOp * nDay * (nRep - 1) && Math.abs(aOv[0].f_ratio - rOp.ms / rDay.ms) < 1e-9 && aOv[0].denominator === 'day[op]', detail: vc1.rows.map((r) => sig(r.raw, 3)).join(' / ') });
    out.push({ label: 'variability synthetic nested design: repeatability and day components land near the known variances (1 and 4), within a factor of 3', ok: rWin.variance > 1 / 3 && rWin.variance < 3 && rDay.variance > 4 / 3 && rDay.variance < 12, detail: `within ${sig(rWin.variance, 3)}, day ${sig(rDay.variance, 3)}, op ${sig(rOp.variance, 3)}` });
    // missing values and unbalanced cells
    const yNa = y.map((v, i) => (i % 9 === 4 ? null : v)), opNa = op.map((v, i) => (i % 17 === 3 ? null : v));
    const s2 = await runSyn(table({ y: yNa, op: opNa, day }, asNominal), { dataset: 'ds_fake', y: 'y', x: ['op', 'day'] });
    out.push({ label: 'variability drops rows with a missing Y or factor, reports the unbalanced design and keeps points by row position', ok: s2.structuredContent.n === yNa.filter((v, i) => v != null && opNa[i] != null).length && s2.structuredContent.variance_components.balanced === false && /unbalanced/.test(s2.text) && s2.structuredContent.points.row.every((r, i, a) => i === 0 || r > a[i - 1]) && s2.structuredContent.points.row.every((r) => yNa[r] != null && opNa[r] != null), detail: `n ${s2.structuredContent.n}` });
    // every option at once, including the other models (balanced operator x day x replicate)
    const s3 = await runSyn(syn, { dataset: 'ds_fake', y: 'y', x: ['op', 'day', 'rep'], options: ['connect_cell_means', 'show_group_means', 'show_grand_mean', 'std_dev_chart', 'points_jittered', 'box_plots', 'variance_components', 'heterogeneity_of_variance'], model: 'crossed' });
    const S3 = s3.structuredContent;
    out.push({ label: 'variability every option with the crossed model: seven crossed terms (replicate is the residual), box plots, heterogeneity and the options echo', ok: S3.variance_components.rows.length === 7 && S3.variance_components.notes.some((n) => /residual/.test(n)) && S3.options.length === 8 && S3.heterogeneity?.length === 4 && S3.cells.every((c) => c.n === 1 && !c.box), detail: S3.variance_components.rows.map((r) => r.component).join(' ') });
    const s4 = await runSyn(syn, { dataset: 'ds_fake', y: 'y', x: ['op', 'day', 'rep'], options: ['variance_components', 'box_plots'], model: 'crossed_then_nested' });
    const s5 = await runSyn(syn, { dataset: 'ds_fake', y: 'y', x: ['op', 'day', 'rep'], options: ['variance_components'], model: 'nested_then_crossed' });
    out.push({ label: 'variability crossed_then_nested (op, day, op*day) and nested_then_crossed (op, day[op], rep, op*rep) name their effects in the usual notation', ok: s4.structuredContent.variance_components.rows.map((r) => r.component).join() === 'op,day,op*day,Within' && s5.structuredContent.variance_components.rows.map((r) => r.component).join() === 'op,day[op],rep,op*rep,Within' && s4.structuredContent.variance_components.model_used === 'crossed_then_nested', detail: s5.structuredContent.variance_components.rows.map((r) => r.component).join(' ') });
    const bx = await runSyn(syn, { dataset: 'ds_fake', y: 'y', x: ['op', 'day'], options: ['box_plots', 'std_dev_chart', 'heterogeneity_of_variance'] });
    out.push({ label: 'variability box plots add quartiles to each cell and heterogeneity tests run across cells and each factor (Levene, Brown-Forsythe, Bartlett)', ok: bx.structuredContent.cells.every((c) => c.box && c.box.q1 <= c.box.median && c.box.median <= c.box.q3) && bx.structuredContent.heterogeneity.length === 3 && bx.structuredContent.heterogeneity[0].tests.map((t) => t.test).join() === 'Levene,Brown-Forsythe,Bartlett' && /Heterogeneity of variance/.test(bx.text) && bx.structuredContent.variance_components === undefined, detail: bx.text.slice(-120) });

    // Gauge R&R: 5 parts x 3 operators x 3 replicates
    const partV = [], opV = [], gy = [], ref = []; let w = 0;
    for (let p = 0; p < 5; p++) for (let o = 0; o < 3; o++) for (let r = 0; r < 3; r++) { partV.push(`P${p + 1}`); opV.push(`O${o + 1}`); ref.push(50 + 5 * p); gy.push(50 + 5 * p + 0.4 * o + 0.5 * z(400 + w++)); }
    const gd = table({ y: gy, part: partV, operator: opV, ref }, asNominal);
    const gr = await runSyn(gd, { dataset: 'ds_fake', y: 'y', x: ['operator'], part: 'part', standard: 'ref', options: ['gauge_rr', 'variance_components'], model: 'crossed', tolerance: 30 });
    const G = gr.structuredContent.gauge_rr; const comp = (s) => G.components.find((c) => c.source === s);
    out.push({ label: 'variability Gauge R&R: repeatability + reproducibility = Gauge R&R, + part-to-part = total, percent of total is on std devs and percent of tolerance uses K * sd / tolerance', ok: G.parts === 5 && G.operators === 3 && G.replicates === 3 && Math.abs(comp('Repeatability').variance + comp('Reproducibility').variance - comp('Gauge R&R').variance) < 1e-12 && Math.abs(comp('Gauge R&R').variance + comp('Part-to-Part').variance - comp('Total Variation').variance) < 1e-12 && Math.abs(comp('Total Variation').percent_of_total - 100) < 1e-9 && Math.abs(comp('Gauge R&R').percent_tolerance - 100 * 6 * comp('Gauge R&R').std_dev / 30) < 1e-9, detail: `GRR ${pct(comp('Gauge R&R').percent_of_total)}` });
    out.push({ label: 'variability Gauge R&R reports distinct categories, discrimination ratio and a text summary; the standard column adds a bias table by reference value', ok: G.distinct_categories === Math.floor(1.41 * comp('Part-to-Part').std_dev / comp('Gauge R&R').std_dev) && /Gauge R&R \(part part, operator operator/.test(gr.text) && /distinct categories/.test(gr.text) && gr.structuredContent.standard?.rows?.length === 5 && Math.abs(gr.structuredContent.standard.rows[0].bias - (gr.structuredContent.standard.rows[0].mean - 50)) < 1e-12 && gr.structuredContent.numbers.gauge_rr_percent === comp('Gauge R&R').percent_of_total, detail: gr.text.slice(0, 100) });
    const gl = await runSyn(gd, { dataset: 'ds_fake', y: 'y', x: ['operator', 'part'], options: ['gauge_rr'], lsl: 40, usl: 80 });
    out.push({ label: 'variability Gauge R&R takes the tolerance from lsl and usl', ok: gl.structuredContent.gauge_rr.tolerance === 40 && gl.structuredContent.gauge_rr.components[0].percent_tolerance != null });

    // Data Filter (applied by the server before run) and the saved-spec round trip
    const f1 = await call({ dataset: ctx.dataset2, filename: 'chk_var', y: 'gene_a', x: ['group'], filter: [{ column: 'group', in: ['ctrl', 'high'] }], options: ['variance_components', 'heterogeneity_of_variance'] });
    out.push({ label: 'variability filter keeping two groups uses 80 rows, says so, and the heterogeneity test has two groups', ok: f1.structuredContent?.n === 80 && f1.structuredContent?._nrow === 80 && f1.structuredContent?._nrow_total === 120 && /80 of 120 rows/.test(txt(f1)) && f1.structuredContent?.heterogeneity?.[0]?.groups === 2 && f1.structuredContent?._row_ids?.length === 80, detail: txt(f1).slice(-60) });
    const rt = await call({ content: f1.structuredContent?._spec_hex, filename: 'chk_var' });
    out.push({ label: 'variability reopens from a saved spec with its options, filter and X order', ok: rt.structuredContent?._spec?.x?.join() === 'group' && rt.structuredContent?._spec?.options?.join() === 'variance_components,heterogeneity_of_variance' && rt.structuredContent?.n === 80 });

    // errors
    const e1 = await call({ dataset: ctx.dataset2, filename: 'chk_var', y: 'gene_a', x: ['group', 'qc'], options: ['variance_components'], model: 'crossed' });
    out.push({ label: 'variability crossed model on the unbalanced measures table errors saying it needs balanced data', ok: e1.isError === true && /balanced/.test(txt(e1)), detail: txt(e1).slice(0, 80) });
    const e2 = await call({ dataset: ctx.dataset2, filename: 'chk_var', y: 'gene_a', x: ['nope'] });
    const e3 = await call({ dataset: ctx.dataset2, filename: 'chk_var', y: 'group', x: ['qc'] });
    const e4 = await call({ dataset: ctx.dataset2, filename: 'chk_var', y: 'gene_a', x: ['group', 'group'] });
    out.push({ label: 'variability errors: unknown column lists the real ones, a nominal Y is refused, the same column twice in X is refused', ok:e2.isError === true && /unknown column 'nope'/.test(txt(e2)) && /gene_a/.test(txt(e2)) && e3.isError === true && /continuous/.test(txt(e3)) && e4.isError === true, detail: txt(e3).slice(0, 70) });
    const e5 = await call({ dataset: ctx.dataset2, filename: 'chk_var', y: 'gene_a', x: ['group'], options: ['gauge_rr'] });
    out.push({ label: 'variability Gauge R&R with one X column and no part errors asking for a part and an operator', ok: e5.isError === true && /part column and an operator/.test(txt(e5)), detail: txt(e5).slice(0, 80) });
    return out;
  },
};
