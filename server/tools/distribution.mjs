import { z } from 'zod';

// The shortest half: the densest 50% of the observations (Rousseeuw and Leroy 1987), drawn as a red bracket
// beside the outlier box plot. xs must be sorted ascending.
export function shortestHalf(xs) {
  const n = xs.length;
  if (n < 2) return null;
  const h = Math.floor(n / 2) + 1;
  let best = null;
  for (let i = 0; i + h - 1 < n; i++) {
    const w = xs[i + h - 1] - xs[i];
    if (best === null || w < best.width) best = { low: xs[i], high: xs[i + h - 1], width: w, count: h };
  }
  return best;
}

const MAX_NQ_POINTS = 2000;
// Per-row values travel with the result so bars and points can select the real rows (linked highlighting).
// Above this many rows they are left out and the frame leaves selection off.
const MAX_SELECT_ROWS = 5000;
/** Keeps at most max evenly spaced points of two parallel sorted arrays, always including the first and last. */
function thinPairs(x, z, max) {
  if (x.length <= max) return { x, z, idx: null };
  const keep = []; for (let i = 0; i < max; i++) keep.push(Math.round((i * (x.length - 1)) / (max - 1)));
  return { x: keep.map((i) => x[i]), z: keep.map((i) => z[i]), idx: keep };
}

function columnsFrom(spec) {
  if (Array.isArray(spec.columns) && spec.columns.length) return spec.columns.map((c) => String(c));
  if (typeof spec.columns === 'string' && spec.columns.trim()) return spec.columns.split(',').map((s) => s.trim()).filter(Boolean);
  if (typeof spec.column === 'string' && spec.column.trim()) return [spec.column.trim()];
  return [];
}

const best = (x) => (x == null || Number.isNaN(x) ? '' : +Number(x).toPrecision(5));
const asArray = (v) => (Array.isArray(v) ? v : v == null ? [] : [v]);
const pfmt = (p) => (p == null ? '' : p < 0.0001 ? '<.0001' : String(best(p)));

// Per-column options, the items of each column's options menu. "hide_*" ids switch off things that are on by default.
const OPTION_IDS = ['hide_quantiles', 'hide_summary', 'horizontal', 'count_axis', 'prob_axis', 'density_axis', 'show_percents', 'show_counts',
  'shadowgram', 'nqp', 'hide_outlier_box', 'quantile_box', 'stem', 'hide_stem', 'cdf', 'test_mean', 'test_sd', 'ci', 'fit_normal', 'fit_lognormal',
  'fit_exponential', 'test_probs', 'mosaic', 'order_count', 'hide_freq'];
// The ones that need R (op_distribution_extra); every other option is drawn from data the base report already carries.
// Stem and Leaf is on by default for continuous columns with 2 to STEM_AUTO_MAX values (a row per stem grows a leaf per value and stops being a quick look beyond that);
// 'hide_stem' turns it off, and 'stem' asks for it on a larger column.
const STEM_AUTO_MAX = 1000;
const EXTRA_WANT = new Set(['fit_normal', 'fit_lognormal', 'fit_exponential', 'test_mean', 'test_sd', 'ci', 'cdf', 'stem', 'shadowgram', 'test_probs']);
const PARAMS_SCHEMA = z.object({
  mu0: z.number().optional().describe('Test Mean: hypothesized mean (default 0)'),
  sd0: z.number().positive().optional().describe('Test Std Dev: hypothesized standard deviation (default 1)'),
  level: z.number().gt(0).lt(1).optional().describe('Confidence Interval level (default 0.95)'),
  bins: z.number().int().min(2).max(200).optional().describe('Bin count for this column only'),
  probs: z.record(z.string().max(200), z.number().min(0)).optional().describe('Test Probabilities: hypothesized probability by level (rescaled to sum to 1; default equal)'),
});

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
  name: 'distribution',
  title: 'Distribution',
  description: 'Distribution report for one to six columns of a loaded dataset, one report per column side by side. ' +
    'Continuous columns get a histogram with the outlier box plot (quartiles, whiskers, mean confidence diamond, shortest half), ' +
    'the Quantiles table (the eleven standard rows, quantile type 6), Summary Statistics (Mean, Std Dev, Std Err Mean, Upper and Lower 95% Mean, N, N Missing), ' +
    'the Shapiro-Wilk Goodness-of-Fit test and an optional Normal Quantile Plot. Nominal columns get a bar chart and the Frequencies table. ' +
    'Options: log10 transform, histogram bin count, Stack (horizontal layout), and per-column options-menu choices: Continuous Fit (Normal, Lognormal, ' +
    'Exponential), Test Mean (t and signed-rank), Test Std Dev, Confidence Interval, CDF Plot, Stem and Leaf (shown by default for continuous columns of up to 1000 values), Shadowgram; for nominal columns Test ' +
    'Probabilities, score Confidence Intervals, Mosaic Plot, Order By count. Call after load_table.',
  ext: '.sldist',
  mime: 'application/x-stemleaf-dist',
  ui: 'distribution.html',
  promptHint: 'Show a Distribution report (histogram, outlier box plot, Quantiles, Summary Statistics, Shapiro-Wilk) with the distribution tool (dataset="ds_1", columns=["height"], filename="height_dist").',
  contextNumbers: ['mean', 'std_dev'],
  input: {
    columns: z.array(z.string().max(80)).max(6).optional().describe('One to six column names (Y, Columns); one report per column, side by side'),
    column: z.string().max(80).optional().describe('Alias for columns when there is a single column name'),
    log: z.boolean().optional().describe('log10-transform continuous columns (non-positive values become missing)'),
    bins: z.number().int().min(2).max(200).optional().describe('Approximate number of histogram bins (R pretty breaks); default lets R choose'),
    stack: z.boolean().optional().describe('Stack: horizontal layout with the histogram on its side, reports stacked vertically'),
    normal_quantile: z.boolean().optional().describe('Also show the Normal Quantile Plot node for continuous columns'),
    axes: z.record(z.string().max(80), z.object({ x: z.array(z.number()).length(2).optional() })).optional()
      .describe('Value-axis ranges by column name, {"height": {"x": [min, max]}}; set by zooming or Axis Settings in the tile'),
    options: z.record(z.string().max(80), z.array(z.enum(OPTION_IDS)).max(24)).optional()
      .describe('Options menu choices per column, e.g. {"height": ["fit_normal", "test_mean", "cdf"]}. Continuous: fit_normal, fit_lognormal, ' +
        'fit_exponential, test_mean, test_sd, ci, cdf, stem, shadowgram, nqp, quantile_box, count_axis, prob_axis, density_axis, show_counts, ' +
        'show_percents, horizontal, hide_quantiles, hide_summary, hide_outlier_box, hide_stem (Stem and Leaf is shown by default for continuous columns of up to 1000 values). Nominal: test_probs, ci, mosaic, order_count, show_counts, show_percents, hide_freq.'),
    params: z.record(z.string().max(80), PARAMS_SCHEMA).optional()
      .describe('Settings for those options by column, e.g. {"height": {"mu0": 65, "level": 0.9}}'),
  },
  async run(spec, { ds, runR, columnsOf }) {
    const columns = columnsFrom(spec);
    if (!columns.length) throw new Error('columns is required: one to six column names of the dataset (Y, Columns)');
    if (columns.length > 6) throw new Error(`at most six columns (got ${columns.length})`);
    const cols = columnsOf(ds, columns);
    if (!ds.nrow) throw new Error(ds.filtered ? 'no rows match the Data Filter; widen the filter' : 'the dataset has no rows');
    checkMagnitude(ds, columns);
    const log = !!spec.log;
    const bins = Number.isFinite(spec.bins) ? Math.round(spec.bins) : undefined;
    const optsOf = (c) => new Set(asArray(spec.options?.[c]));
    const parOf = (c) => spec.params?.[c] ?? {};
    const results = await Promise.all(columns.map(async (c) => {
      const par = parOf(c); const colBins = par.bins ?? bins;
      const want = [...optsOf(c)].filter((id) => EXTRA_WANT.has(id) && !(id === 'stem' && optsOf(c).has('hide_stem')));
      if (!want.includes('stem') && !optsOf(c).has('hide_stem') && ds.meta.find((m) => m.name === c)?.type === 'continuous' && !spec.as_nominal) {
        const nv = cols[c].filter((v) => typeof v === 'number' && Number.isFinite(v) && (!log || v > 0)).length;
        if (nv >= 2 && nv <= STEM_AUTO_MAX) want.push('stem');
      }
      const [base, more] = await Promise.all([
        runR('distribution', { [c]: cols[c] }, { column: c, log, ...(colBins ? { bins: colBins } : {}) }),
        want.length ? runR('distribution_extra', { [c]: cols[c] }, { column: c, log, want, mu0: par.mu0, sd0: par.sd0, level: par.level, probs: par.probs }) : null,
      ]);
      if (more?.error) throw new Error(`${c}: ${more.error}`);
      return { base, more };
    }));
    const reports = results.map(({ base: r, more }, i) => {
      const name = columns[i];
      if (r.error) throw new Error(`${name}: ${r.error}`);
      const data = cols[name];
      const blank = data.filter((v) => v == null || v === '').length;
      const nonpos = log && r.kind === 'continuous' ? data.filter((v) => typeof v === 'number' && !(v > 0)).length : 0;
      const { _ms, ...rest } = r;
      const extra = { n_missing: blank + nonpos, r_ms: _ms ?? null };
      if (more) { const { kind: _k, _ms: _m2, ...fits } = more; Object.assign(extra, fits); extra.r_extra_ms = _m2 ?? null; }
      if (r.kind === 'continuous') {
        extra.shortest_half = shortestHalf(asArray(r.normal_quantile?.x));
        extra.median = asArray(r.quantiles).find((q) => q.prob === 0.5)?.value ?? null;
        // The normal quantile arrays grow with n; ship them only when the plot is on, and thin big columns.
        const nq = (spec.normal_quantile || optsOf(name).has('nqp')) ? thinPairs(asArray(r.normal_quantile?.x), asArray(r.normal_quantile?.z), MAX_NQ_POINTS) : null;
        rest.normal_quantile = nq ? { x: nq.x, z: nq.z } : undefined;
        extra.nq_thinned = !!nq?.idx;
        if (nq?.idx) extra.nq_index = nq.idx; // positions of the kept points in the sorted data
        if (ds.nrow <= MAX_SELECT_ROWS) extra.values = data.map((v) => (typeof v === 'number' && (!log || v > 0) ? (log ? Math.log10(v) : v) : null));
      } else {
        extra.top_level = [...asArray(r.frequencies)].sort((a, b) => b.count - a.count)[0] ?? null;
        if (ds.nrow <= MAX_SELECT_ROWS) extra.values = data.map((v) => (v == null || v === '' ? null : String(v)));
      }
      return { ...rest, ...extra };
    });
    const specOut = { dataset: ds.id, columns };
    if (log) specOut.log = true;
    if (bins) specOut.bins = bins;
    if (spec.stack) specOut.stack = true;
    if (spec.normal_quantile) specOut.normal_quantile = true;
    if (Array.isArray(spec.filter) && spec.filter.length) specOut.filter = spec.filter; // applied by the server before run()
    if (spec.axes && Object.keys(spec.axes).length) specOut.axes = spec.axes;
    // Echo only options and params for columns in this report; drop empty ones so the saved spec stays small.
    const keepOpts = {}, keepPar = {};
    for (const c of columns) {
      const o = [...optsOf(c)]; if (o.length) keepOpts[c] = o;
      const p = Object.fromEntries(Object.entries(parOf(c)).filter(([, v]) => v !== undefined && v !== null && !(typeof v === 'object' && !Object.keys(v).length)));
      if (Object.keys(p).length) keepPar[c] = p;
    }
    if (Object.keys(keepOpts).length) specOut.options = keepOpts;
    if (Object.keys(keepPar).length) specOut.params = keepPar;
    const lines = reports.map((r) => {
      if (r.kind === 'continuous') {
        const s = r.summary;
        const sw = r.shapiro ? `, Shapiro-Wilk W=${best(r.shapiro.w)} Prob<W=${pfmt(r.shapiro.p)}` : '';
        const more = [];
        if (r.fit_normal?.mu != null) more.push(`Normal fit mu=${best(r.fit_normal.mu)} sigma=${best(r.fit_normal.sigma)}`);
        if (r.fit_lognormal?.mu != null) more.push(`Lognormal fit mu=${best(r.fit_lognormal.mu)} sigma=${best(r.fit_lognormal.sigma)}`);
        if (r.fit_exponential?.theta != null) more.push(`Exponential fit theta=${best(r.fit_exponential.theta)}`);
        if (r.test_mean?.t) more.push(`Test Mean=${r.test_mean.mu0}: t=${best(r.test_mean.t.statistic)} (df ${r.test_mean.df}) Prob>|t|=${pfmt(r.test_mean.t.prob_two)}${r.test_mean.signed_rank?.prob_two != null ? `, signed-rank S=${best(r.test_mean.signed_rank.statistic)} Prob>|S|=${pfmt(r.test_mean.signed_rank.prob_two)}` : ''}`);
        if (r.test_sd?.chisq != null) more.push(`Test Std Dev=${r.test_sd.sd0}: ChiSquare=${best(r.test_sd.chisq)} (df ${r.test_sd.df}) Min PValue=${pfmt(r.test_sd.prob_min)}`);
        if (r.ci?.mean) more.push(`${Math.round(r.ci.level * 1000) / 10}% CI mean ${best(r.ci.mean.lower)} to ${best(r.ci.mean.upper)}, std dev ${best(r.ci.std_dev.lower)} to ${best(r.ci.std_dev.upper)}`);
        return `${r.column}${log ? ' (log10)' : ''}: n=${s.n}, mean=${best(s.mean)}, std dev=${best(s.std_dev)}, median=${best(r.median)}${r.n_missing ? `, ${r.n_missing} missing` : ''}${sw}${more.length ? `; ${more.join('; ')}` : ''}`;
      }
      const t = r.top_level;
      const tp = r.test_probs?.tests ? `; Test Probabilities: Pearson ChiSquare=${best(r.test_probs.tests[1].chisq)} (df ${r.test_probs.df}) Prob>ChiSq=${pfmt(r.test_probs.tests[1].prob)}` : '';
      return `${r.column}: nominal, ${r.n_levels} level${r.n_levels === 1 ? '' : 's'}, n=${r.n}${t ? `, top level ${t.level} (${t.count}, ${(100 * t.prob).toFixed(1)}%)` : ''}${r.n_missing ? `, ${r.n_missing} missing` : ''}${tp}`;
    });
    const text = `Distribution of ${columns.length} column${columns.length > 1 ? 's' : ''} from ${ds.id} "${ds.name}" (${ds.filtered ? `${ds.nrow} of ${ds.nrow_total} rows after the Data Filter` : `${ds.nrow} rows`})${spec.stack ? ', stacked layout' : ''}:\n${lines.join('\n')}`;
    return {
      text,
      spec: specOut,
      structuredContent: {
        dataset: ds.id, name: ds.name, nrow: ds.nrow, dataset_columns: ds.meta,
        columns, log, bins: bins ?? null, stack: !!spec.stack, normal_quantile: !!spec.normal_quantile, reports,
      },
    };
  },
  async checks(call, ctx) {
    const sc = (r) => r.structuredContent ?? {};
    const h = await call({ dataset: ctx.dataset, columns: ['height'], normal_quantile: true, filename: 'chk_dist' });
    const hr = sc(h).reports?.[0];
    const plain = await call({ dataset: ctx.dataset, columns: ['height'], filename: 'chk_dist' });
    const s = await call({ dataset: ctx.dataset, columns: ['sex'], filename: 'chk_dist' });
    const fr = sc(s).reports?.[0];
    const w = await call({ dataset: ctx.dataset, columns: ['weight'], filename: 'chk_dist' });
    const wl = await call({ dataset: ctx.dataset, columns: ['weight'], log: true, filename: 'chk_dist' });
    const two = await call({ dataset: ctx.dataset, columns: ['age', 'height'], filename: 'chk_dist' });
    const b = await call({ dataset: ctx.dataset, columns: ['height'], bins: 24, filename: 'chk_dist' });
    const one = await call({ dataset: ctx.dataset, column: 'height', stack: true, filename: 'chk_dist' });
    const bad = await call({ dataset: ctx.dataset, columns: ['nope'], filename: 'chk_dist' });
    const fil = await call({ dataset: ctx.dataset, columns: ['height'], filter: [{ column: 'sex', in: ['F'] }], filename: 'chk_dist' });
    const rng = await call({ dataset: ctx.dataset, columns: ['age'], filter: [{ column: 'age', min: 13, max: 15 }], filename: 'chk_dist' });
    const axd = await call({ dataset: ctx.dataset, columns: ['height'], axes: { height: { x: [60, 70] } }, filename: 'chk_dist' });
    const none = await call({ dataset: ctx.dataset, columns: ['height'], filter: [{ column: 'sex', in: [] }], filename: 'chk_dist' });
    const sub = await call({ dataset: ctx.dataset, columns: ['height'], filter: [{ rows: [0, 1, 2], exclude: true }], filename: 'chk_dist' });
    const subK = await call({ dataset: ctx.dataset, columns: ['height'], filter: [{ rows: [5, 6, 7, 8] }, { column: 'sex', in: ['F', 'M'] }], filename: 'chk_dist' });
    const fit = await call({ dataset: ctx.dataset, columns: ['height'], options: { height: ['fit_normal', 'fit_lognormal', 'fit_exponential'] }, filename: 'chk_dist' });
    const tm = await call({ dataset: ctx.dataset, columns: ['height'], options: { height: ['test_mean', 'test_sd', 'ci'] }, params: { height: { mu0: 150, sd0: 9, level: 0.9 } }, filename: 'chk_dist' });
    const ci95 = await call({ dataset: ctx.dataset, columns: ['height'], options: { height: ['ci'] }, filename: 'chk_dist' });
    const cdf = await call({ dataset: ctx.dataset, columns: ['height'], options: { height: ['cdf', 'stem', 'shadowgram'] }, filename: 'chk_dist' });
    const tp = await call({ dataset: ctx.dataset, columns: ['sex'], options: { sex: ['test_probs', 'ci'] }, params: { sex: { probs: { F: 0.5, M: 0.5 } } }, filename: 'chk_dist' });
    const tp2 = await call({ dataset: ctx.dataset, columns: ['sex'], options: { sex: ['test_probs'] }, params: { sex: { probs: { F: 0.8, M: 0.2 } } }, filename: 'chk_dist' });
    const pb = await call({ dataset: ctx.dataset, columns: ['height', 'age'], params: { height: { bins: 20 } }, filename: 'chk_dist' });
    const fr0 = sc(fil).reports?.[0], rr0 = sc(rng).reports?.[0];
    const fitR = sc(fit).reports?.[0], tmR = sc(tm).reports?.[0], cdfR = sc(cdf).reports?.[0], tpR = sc(tp).reports?.[0], ci95R = sc(ci95).reports?.[0];
    const q = hr?.quantiles ?? [];
    const nonIncreasing = q.length === 11 && q.every((x, i) => i === 0 || x.value <= q[i - 1].value);
    const labelsOk = q[0]?.label === '100.0% maximum' && q[5]?.label === '50.0% median' && q[10]?.label === '0.0% minimum';
    const sumOk = hr?.summary && ['mean', 'std_dev', 'std_err_mean', 'upper_95_mean', 'lower_95_mean', 'n'].every((k) => typeof hr.summary[k] === 'number');
    const freqSum = (fr?.frequencies ?? []).reduce((a, x) => a + x.count, 0);
    const probSum = (fr?.frequencies ?? []).reduce((a, x) => a + x.prob, 0);
    const m0 = sc(w).reports?.[0]?.summary?.mean, m1 = sc(wl).reports?.[0]?.summary?.mean;
    // Stem and leaf: one stem per row. Rows must be strictly increasing and the leaves of every row sorted, on several shapes of data.
    const stemParse = (lines) => (lines ?? []).map((l) => /^\s*(-?)(\d+)([*tfs.]?)\s\|\s?(.*)$/.exec(l)).filter(Boolean).map((m) => ({ label: m[1] + m[2] + m[3], key: (m[1] ? -1 : 1) * (Number(m[2]) * 10 + Math.max(0, '*tfs.'.indexOf(m[3]))) - (m[1] ? 1 : 0), leaves: m[4].replace(/\+\d+$/, '') }));
    const stemSound = (rows) => rows.length >= 2 && rows.every((r, i) => (i === 0 || r.key > rows[i - 1].key) && [...r.leaves].every((c, j) => j === 0 || c >= r.leaves[j - 1]));
    const lcg = (seed) => () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
    const gauss = (rnd) => Math.sqrt(-2 * Math.log(rnd() || 1e-12)) * Math.cos(2 * Math.PI * rnd());
    const stemShapes = {
      'integers with ties': (rnd) => Math.round(50 + 8 * gauss(rnd)),
      'heights 62 to 75, one decimal': (rnd) => (68.5 + 2.4 * gauss(rnd)).toFixed(1),
      'negatives spanning zero': (rnd) => (3 * gauss(rnd)).toFixed(1),
      'n = 1000': (rnd) => (50 + 7 * gauss(rnd)).toFixed(2),
    };
    const stemOut = [];
    for (const [name, make] of Object.entries(stemShapes)) {
      const rnd = lcg(name.length * 7919), nrows = name === 'n = 1000' ? 1000 : 60;
      const t = await ctx.loadTable('v\n' + Array.from({ length: nrows }, () => make(rnd)).join('\n') + '\n', 'stem check');
      const rr = await call({ dataset: t.id, columns: ['v'], options: { v: ['stem'] }, filename: 'chk_dist' });
      const rows = stemParse(sc(rr).reports?.[0]?.stem);
      stemOut.push({ label: 'distribution: Stem and Leaf of ' + name + ' has one stem per row, rows strictly increasing and the leaves of every row sorted', ok: stemSound(rows), detail: rows.length + ' rows' });
    }
    const hs = stemParse(cdfR?.stem);
    stemOut.push({ label: 'distribution: Stem and Leaf of the demo heights has one stem per row, rows strictly increasing and the leaves of every row sorted', ok: stemSound(hs), detail: hs.length + ' rows' });
    stemOut.push({ label: 'distribution: Stem and Leaf names the decimal point and the leaf unit', ok: /decimal point is .*leaf unit/.test((cdfR?.stem ?? [])[0] ?? '') });
    return [
      ...stemOut,
      { label: 'distribution: continuous column returns eleven quantiles and summary statistics', ok: hr?.kind === 'continuous' && nonIncreasing && labelsOk && !!sumOk && hr.summary.n === 48, detail: `${q.length} quantiles, n=${hr?.summary?.n}` },
      { label: 'distribution: box plot, shortest half, Shapiro-Wilk and normal quantile data present', ok: !!hr?.box && typeof hr.box.q1 === 'number' && !!hr.shortest_half && typeof hr.shapiro?.w === 'number' && hr.normal_quantile?.x?.length === 48 && hr.normal_quantile.z.length === 48 && sc(plain).reports?.[0]?.normal_quantile === undefined, detail: 'normal quantile data only when requested' },
      { label: 'distribution: nominal column returns frequencies summing to n with a top level', ok: fr?.kind === 'nominal' && freqSum === fr.n && Math.abs(probSum - 1) < 1e-9 && !!fr.top_level, detail: `n=${fr?.n}, levels=${fr?.n_levels}` },
      { label: 'distribution: log option changes the mean', ok: typeof m0 === 'number' && typeof m1 === 'number' && m0 !== m1 && sc(wl).log === true && sc(wl)._spec?.log === true, detail: `${m0} vs ${m1}` },
      { label: 'distribution: two columns return two reports in order', ok: sc(two).reports?.length === 2 && sc(two).reports[0].column === 'age' && sc(two).reports[1].column === 'height' },
      { label: 'distribution: bins option changes the histogram', ok: (sc(b).reports?.[0]?.histogram?.counts?.length ?? 0) > (hr?.histogram?.counts?.length ?? 99), detail: `${hr?.histogram?.counts?.length} -> ${sc(b).reports?.[0]?.histogram?.counts?.length} bars` },
      { label: 'distribution: column alias and stack flag round-trip into the spec', ok: sc(one).reports?.length === 1 && sc(one)._spec?.columns?.[0] === 'height' && sc(one)._spec?.stack === true },
      { label: 'distribution: text has one line per column with n, mean, std dev, median', ok: /height: n=48, mean=[\d.]+, std dev=[\d.]+, median=[\d.]+/.test(h.content?.[0]?.text ?? '') && /sex: nominal, 2 levels, n=48, top level/.test(s.content?.[0]?.text ?? '') },
      { label: 'distribution: Data Filter on sex = F gives n=24 for height and reports the row counts', ok: fr0?.summary?.n === 24 && sc(fil)._nrow === 24 && sc(fil)._nrow_total === 48 && sc(fil)._spec?.filter?.[0]?.column === 'sex' && /24 of 48 rows/.test(fil.content?.[0]?.text ?? ''), detail: `n=${fr0?.summary?.n}, ${sc(fil)._nrow} of ${sc(fil)._nrow_total} rows` },
      { label: 'distribution: numeric range filter keeps only rows inside the range', ok: !!rr0 && rr0.summary.n === sc(rng)._nrow && rr0.quantiles[0].value <= 15 && rr0.quantiles[10].value >= 13 && sc(rng)._nrow < 40, detail: `n=${rr0?.summary?.n}, range ${rr0?.quantiles?.[10]?.value} to ${rr0?.quantiles?.[0]?.value}` },
      { label: 'distribution: per-row values ship for selection and match the column', ok: hr?.values?.length === 48 && fr?.values?.length === 48 && fr.values.filter((v) => v === 'F').length === 24 && fr0?.values?.length === 24, detail: `${hr?.values?.length} rows` },
      { label: 'distribution: Continuous Fit Normal returns mu and sigma equal to the mean and std dev', ok: Math.abs(fitR?.fit_normal?.mu - fitR?.summary?.mean) < 1e-9 && Math.abs(fitR.fit_normal.sigma - fitR.summary.std_dev) < 1e-9 && fitR.fit_normal.mu_lower < fitR.fit_normal.mu && fitR.fit_normal.mu < fitR.fit_normal.mu_upper && typeof fitR.fit_normal.aicc === 'number', detail: `mu=${best(fitR?.fit_normal?.mu)} sigma=${best(fitR?.fit_normal?.sigma)}` },
      { label: 'distribution: lognormal and exponential fits return parameters and AICc', ok: typeof fitR?.fit_lognormal?.sigma === 'number' && fitR.fit_lognormal.sigma > 0 && typeof fitR?.fit_exponential?.theta === 'number' && Math.abs(fitR.fit_exponential.theta - fitR.summary.mean) < 1e-9 && typeof fitR.fit_lognormal.aicc === 'number' },
      { label: 'distribution: Test Mean returns a t ratio and p value, and the signed-rank test', ok: tmR?.test_mean?.mu0 === 150 && tmR.test_mean.df === 47 && Math.abs(tmR.test_mean.t.statistic - (tmR.summary.mean - 150) / tmR.summary.std_err_mean) < 1e-9 && tmR.test_mean.t.prob_two >= 0 && tmR.test_mean.t.prob_two <= 1 && typeof tmR.test_mean.signed_rank?.statistic === 'number' && /Test Mean=150: t=/.test(tm.content?.[0]?.text ?? ''), detail: `t=${best(tmR?.test_mean?.t?.statistic)} p=${pfmt(tmR?.test_mean?.t?.prob_two)}` },
      { label: 'distribution: Test Std Dev returns a chi-square and Confidence Interval honors the level', ok: tmR?.test_sd?.df === 47 && Math.abs(tmR.test_sd.chisq - 47 * tmR.summary.std_dev ** 2 / 81) < 1e-6 && tmR.ci?.level === 0.9 && tmR.ci.mean.lower > ci95R?.ci?.mean?.lower && tmR.ci.mean.upper < ci95R.ci.mean.upper, detail: `90% mean CI ${best(tmR?.ci?.mean?.lower)} to ${best(tmR?.ci?.mean?.upper)}` },
      { label: 'distribution: CDF data is monotone and ends at 1; stem-and-leaf and shadowgram come back', ok: cdfR?.cdf?.x?.length > 5 && cdfR.cdf.p.every((v, i) => i === 0 || v >= cdfR.cdf.p[i - 1]) && cdfR.cdf.x.every((v, i) => i === 0 || v > cdfR.cdf.x[i - 1]) && Math.abs(cdfR.cdf.p.at(-1) - 1) < 1e-12 && cdfR.stem?.length > 2 && cdfR.shadow?.length > 5, detail: `${cdfR?.cdf?.x?.length} steps` },
      { label: 'distribution: nominal Test Probabilities returns chi-squares, zero for equal probabilities on 20 and 20', ok: tpR?.test_probs?.tests?.length === 2 && Math.abs(tpR.test_probs.tests[1].chisq) < 1e-9 && tpR.test_probs.df === 1 && sc(tp2).reports[0].test_probs.tests[1].chisq > 5 && sc(tp2).reports[0].test_probs.tests[1].prob < 0.05, detail: `Pearson at 0.8/0.2 = ${best(sc(tp2).reports?.[0]?.test_probs?.tests?.[1]?.chisq)}` },
      { label: 'distribution: nominal score intervals bracket each probability', ok: tpR?.ci?.rows?.length === 2 && tpR.ci.rows.every((q) => q.lower < 0.5 && q.upper > 0.5 && q.lower >= 0 && q.upper <= 1) },
      { label: 'distribution: options, params and per-column bins round-trip into the spec', ok: sc(tm)._spec?.options?.height?.includes('test_mean') && sc(tm)._spec?.params?.height?.mu0 === 150 && sc(pb).reports[0].histogram.counts.length > sc(pb).reports[1].histogram.counts.length && sc(pb)._spec?.params?.height?.bins === 20, detail: `height ${sc(pb).reports?.[0]?.histogram?.counts?.length} bars` },
      { label: 'distribution: a filter that matches no rows is a clean error', ok: none.isError === true && /no rows match/.test(none.content?.[0]?.text ?? '') },
      { label: 'distribution: row subsets (keep/exclude selected) filter by row number and ship the linked table', ok: sc(sub)._nrow === 45 && sc(sub)._row_ids?.length === 45 && sc(sub)._row_ids[0] === 3 && sc(sub)._table?.rows?.length === 45 && sc(sub)._table.names.includes('weight') && sc(subK)._nrow === 4 && sc(subK)._row_ids.join() === '5,6,7,8' && sc(h)._row_ids === null && sc(h)._table?.rows?.length === 48, detail: `${sc(sub)._nrow} rows after excluding 3, ${sc(subK)._nrow} after keeping 4` },
      { label: 'distribution: axes round-trip into the spec', ok: sc(axd)._spec?.axes?.height?.x?.[0] === 60 && sc(axd)._spec.axes.height.x[1] === 70 },
      { label: 'distribution: unknown column is a clean error', ok: bad.isError === true && /unknown column/.test(bad.content?.[0]?.text ?? '') },
    ];
  },
};
