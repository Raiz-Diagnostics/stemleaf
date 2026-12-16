import { z } from 'zod';

const MAX_COLUMNS = 40;
const MAX_POINTS = 1500; // rows shipped to the frame for the scatterplot matrix; statistics always use every complete row

// The Multivariate options-menu items, in report order. The spec's `options` list is the source of truth for
// which report nodes are shown; the R blocks among them are computed on the server, the rest are drawn by the frame.
export const OPTION_KEYS = ['correlations', 'covariance', 'pairwise', 'nonparametric', 'inverse', 'partial', 'simple',
  'scatterplot', 'colormap', 'outliers', 'jackknife', 'reliability'];
const DEFAULT_OPTIONS = ['correlations', 'scatterplot'];
const R_BLOCKS = new Set(['covariance', 'pairwise', 'nonparametric', 'inverse', 'partial', 'simple', 'outliers', 'jackknife', 'reliability']);
const OPTION_LABELS = {
  correlations: 'Correlations', covariance: 'Covariance Matrix', pairwise: 'Pairwise Correlations',
  nonparametric: 'Nonparametric Correlations', inverse: 'Inverse Correlations', partial: 'Partial Correlations',
  simple: 'Simple Statistics', scatterplot: 'Scatterplot Matrix', colormap: 'Color Map on Correlations',
  outliers: 'Mahalanobis Distances', jackknife: 'Jackknife Distances', reliability: 'Item Reliability',
};

/** Requested columns (deduplicated) or every continuous column; all must be continuous. */
function pickColumns(ds, requested) {
  const continuous = ds.meta.filter((m) => m.type === 'continuous').map((m) => m.name);
  const cols = requested?.length ? [...new Set(requested)] : continuous;
  for (const c of cols) {
    const m = ds.meta.find((x) => x.name === c);
    if (!m) throw new Error(`unknown column '${c}'; columns are: ${ds.names.join(', ')}`);
    if (m.type !== 'continuous') throw new Error(`column '${c}' is nominal; the Multivariate analysis needs continuous columns`);
  }
  if (cols.length < 2) throw new Error('need at least 2 continuous columns (pass columns, or load a table with 2 or more numeric columns)');
  if (cols.length > MAX_COLUMNS) throw new Error(`at most ${MAX_COLUMNS} columns; got ${cols.length}`);
  return cols;
}

/** Options in canonical order; an absent list means the defaults, an explicit list (even empty) is honored. */
function normalizeOptions(list) {
  if (!Array.isArray(list)) return DEFAULT_OPTIONS.slice();
  const s = new Set(list);
  return OPTION_KEYS.filter((k) => s.has(k));
}

/** Evenly spaced row indices when there are more than MAX_POINTS complete rows, else null. */
function thinIndex(n) {
  if (n <= MAX_POINTS) return null;
  return Array.from({ length: MAX_POINTS }, (_, k) => Math.floor((k * n) / MAX_POINTS));
}

const f2 = (v) => (typeof v === 'number' ? v.toFixed(2) : '?');
const f3 = (v) => (typeof v === 'number' ? v.toFixed(3) : '?');
const pTxt = (p) => (typeof p !== 'number' ? 'p=?' : p < 0.0001 ? 'p<.0001' : `p=${p.toFixed(4)}`);

/** One clause per computed block for the text result the model reads. */
function blockSentences(blocks, options) {
  const out = [];
  const b = blocks || {};
  if (b.pairwise) {
    if (b.pairwise.error) out.push(`Pairwise: ${b.pairwise.error}`);
    else { const rows = b.pairwise.rows || []; const sig = rows.filter((r) => typeof r.prob === 'number' && r.prob < 0.05).length; out.push(`Pairwise correlations: ${rows.length} pairs, ${sig} significant at 0.05 (95% Fisher z limits)`); }
  }
  if (b.nonparametric) {
    const sp = [...(b.nonparametric.spearman || [])].filter((r) => typeof r.rho === 'number').sort((x, y) => Math.abs(y.rho) - Math.abs(x.rho))[0];
    const kd = (b.nonparametric.kendall || []).find((r) => sp && r.variable === sp.variable && r.by_variable === sp.by_variable);
    if (sp) out.push(`Nonparametric: strongest Spearman rho ${sp.variable} vs ${sp.by_variable} ${f2(sp.rho)} (${pTxt(sp.prob)})${kd ? `, Kendall tau-b ${f2(kd.tau)}` : ''}`);
  }
  if (b.outliers) out.push(b.outliers.error ? `Mahalanobis: ${b.outliers.error}` : `Mahalanobis distances: ${b.outliers.n_over} of ${b.outliers.n} rows above the UCL ${f2(b.outliers.ucl)}`);
  if (b.jackknife) out.push(b.jackknife.error ? `Jackknife: ${b.jackknife.error}` : `Jackknife distances: ${b.jackknife.n_over} of ${b.jackknife.n} rows above the UCL ${f2(b.jackknife.ucl)}`);
  if (b.reliability) out.push(`Cronbach's alpha ${f3(b.reliability.entire)} for ${b.reliability.k} items (standardized ${f3(b.reliability.entire_std)})`);
  for (const k of ['inverse', 'partial']) if (b[k]?.error) out.push(`${OPTION_LABELS[k]}: ${b[k].error}`);
  const quiet = options.filter((k) => ['covariance', 'inverse', 'partial', 'simple', 'colormap'].includes(k) && !b[k]?.error).map((k) => OPTION_LABELS[k]);
  if (quiet.length) out.push(`Also shown: ${quiet.join(', ')}`);
  return out;
}

// Degenerate inputs get a plain message before R or the JavaScript port can fail in their own words.
function checkMulti(ds, cols, what, minRows, needVariation) {
  const keep = [];
  for (let i = 0; i < ds.nrow; i++) if (cols.every((c) => typeof ds.columns[c][i] === 'number' && Number.isFinite(ds.columns[c][i]))) keep.push(i);
  if (keep.length < minRows) throw new Error(`${what} needs at least ${minRows} rows with a value in every chosen column; found ${keep.length}`);
  if (!needVariation) return;
  for (const c of cols) {
    let mn = Infinity, mx = -Infinity, small = Infinity;
    for (const i of keep) { const v = ds.columns[c][i]; if (v < mn) mn = v; if (v > mx) mx = v; const a = Math.abs(v); if (a > 0 && a < small) small = a; }
    if (mn === mx) throw new Error(`'${c}' is constant (${mn}) among the ${keep.length} complete rows; ${what} needs every column to vary`);
    if (Math.max(Math.abs(mn), Math.abs(mx)) > 1e100 || small < 1e-100) throw new Error(`'${c}' holds values beyond 1e100 or below 1e-100 in size; rescale the column (for example divide by a constant in a formula column) before ${what}`);
  }
}

export default {
  name: 'multivariate',
  title: 'Multivariate',
  description: 'Multivariate report for a loaded dataset: correlation matrix and scatterplot matrix with density ' +
    'ellipses by default, plus the options-menu items covariance matrix, pairwise correlations with 95% limits and ' +
    'significance, nonparametric (Spearman rho, Kendall tau-b), inverse and partial correlations, simple statistics, color ' +
    'map on correlations (optionally clustered), outlier analysis (Mahalanobis and jackknife distances with a UCL) and item ' +
    'reliability (Cronbach alpha). Pass columns (default: all continuous columns) and options (default: correlations, ' +
    'scatterplot). The text result gives n, the columns, the three strongest correlations and one line per extra option. ' +
    'Call after load_table.',
  ext: '.slmv',
  mime: 'application/x-stemleaf-multivariate',
  ui: 'multivariate.html',
  promptHint: 'Correlations and scatterplot matrix: the multivariate tool (dataset="ds_1", columns=["a","b","c"], filename="my_multivariate"); add options=["correlations","scatterplot","pairwise","outliers"] for more reports.',
  contextNumbers: ['n_columns', 'max_abs_r'],
  input: {
    columns: z.array(z.string().max(80)).max(MAX_COLUMNS).optional().describe('Continuous columns to analyze (Y, Columns); default: all continuous columns'),
    options: z.array(z.enum(OPTION_KEYS)).max(OPTION_KEYS.length).optional().describe('Report nodes to show, options-menu items: correlations, scatterplot (defaults), covariance, pairwise, nonparametric, inverse, partial, simple, colormap, outliers (Mahalanobis), jackknife, reliability (Cronbach alpha)'),
    ellipses: z.boolean().optional().describe('Density ellipses on the scatterplot matrix (default true)'),
    alpha: z.number().min(0.5).max(0.999).optional().describe('Density ellipse coverage: 0.95 (default) or 0.99'),
    histograms: z.boolean().optional().describe('Histograms on the scatterplot matrix diagonal (default false)'),
    cluster: z.boolean().optional().describe('Cluster the Correlations: order the color map by hierarchical clustering of 1-|r| (default false)'),
  },
  async run(spec, { ds, runR, columnsOf }) {
    const cols = pickColumns(ds, spec.columns);
    checkMulti(ds, cols, 'Multivariate', 3, true);
    const options = normalizeOptions(spec.options);
    const blocks = options.filter((k) => R_BLOCKS.has(k));
    if (ds.nrow > 5000 && (options.includes('jackknife') || options.includes('outliers') || spec.cluster)) throw new Error(`the outlier distances, jackknife distances and cluster view are computed for at most 5000 rows (this table has ${ds.nrow}); use a Data Filter, a subset, or leave those options out`);
    const r = await runR('multivariate_methods', columnsOf(ds, cols), { columns: cols, blocks, alpha: 0.05 });
    if (r.error) throw new Error(r.error);
    const view = {
      ellipses: spec.ellipses !== false,
      alpha: typeof spec.alpha === 'number' ? spec.alpha : 0.95,
      histograms: !!spec.histograms,
      cluster: !!spec.cluster,
    };
    const idx = thinIndex(r.n);
    const data = idx ? r.data.map((c) => idx.map((i) => c[i])) : r.data;
    const pairs = [];
    for (let i = 0; i < r.columns.length; i++) for (let j = i + 1; j < r.columns.length; j++) {
      const v = r.matrix[i][j];
      if (typeof v === 'number') pairs.push({ a: r.columns[i], b: r.columns[j], r: v, i, j });
    }
    pairs.sort((x, y) => (Math.round(Math.abs(y.r) * 1e10) - Math.round(Math.abs(x.r) * 1e10)) || (x.i - y.i) || (x.j - y.j));
    const top = pairs.slice(0, 3);
    const rowsNote = ds.filtered ? `${ds.nrow} rows after the filter (of ${ds.nrow_total})` : `${ds.nrow}`;
    const text = `Multivariate (${r.method} method): n=${r.n} complete rows of ${rowsNote}, ${cols.length} columns (${cols.join(', ')}). ` +
      `Strongest correlations: ${top.map((p) => `${p.a} vs ${p.b} r=${p.r.toFixed(2)}`).join('; ')}.` +
      blockSentences(r.blocks, options).map((s) => ` ${s}.`).join('');
    return {
      text,
      spec: {
        dataset: spec.dataset, columns: cols, options,
        ...(view.ellipses ? {} : { ellipses: false }),
        ...(view.alpha !== 0.95 ? { alpha: view.alpha } : {}),
        ...(view.histograms ? { histograms: true } : {}),
        ...(view.cluster ? { cluster: true } : {}),
        ...(spec.filter?.length ? { filter: spec.filter } : {}),
      },
      structuredContent: {
        dataset: ds.id, name: ds.name, nrow_total: ds.nrow, n: r.n, columns: r.columns, method: r.method,
        matrix: r.matrix, means: r.means, std_devs: r.std_devs, data, points_shown: idx ? idx.length : r.n, row_index: idx,
        available: ds.meta.map((m) => ({ name: m.name, type: m.type })), top_pairs: top,
        options, view, blocks: r.blocks || {}, cluster_order: r.cluster_order, hists: r.hists, ci_alpha: r.alpha,
      },
    };
  },
  async checks(call, ctx) {
    const ds = ctx.dataset2; // testdata/measures.csv: 120 rows, gene_a..gene_d and score numeric
    const r = await call({ dataset: ds, filename: 'chk_mv' });
    const sc = r.structuredContent ?? {};
    const p = sc.columns?.length ?? 0;
    const m = sc.matrix ?? [];
    const square = p === 5 && m.length === p && m.every((row) => row.length === p);
    const unit = square && m.every((row, i) => Math.abs(row[i] - 1) < 1e-9);
    const sym = square && m.every((row, i) => row.every((v, j) => Math.abs(v - m[j][i]) < 1e-9 && Math.abs(v) <= 1 + 1e-9));
    const sub = await call({ dataset: ds, columns: ['gene_a', 'gene_c'], filename: 'chk_mv_sub' });
    const ss = sub.structuredContent ?? {};
    const bad = await call({ dataset: ds, columns: ['gene_a', 'group'], filename: 'chk_mv_bad' });
    const flt = await call({ dataset: ds, filter: [{ column: 'group', in: ['ctrl'] }], filename: 'chk_mv_filter' });
    const fs = flt.structuredContent ?? {};
    const text = r.content?.[0]?.text ?? '';
    const mentions = [...text.matchAll(/(\S+) vs (\S+) r=(-?\d\.\d\d)/g)];
    let best = 0; for (let i = 0; i < p; i++) for (let j = i + 1; j < p; j++) best = Math.max(best, Math.abs(m[i]?.[j] ?? 0));

    // Every options-menu item on.
    const full = await call({ dataset: ds, options: OPTION_KEYS, histograms: true, cluster: true, alpha: 0.99, filename: 'chk_mv_full' });
    const fc = full.structuredContent ?? {};
    const b = fc.blocks ?? {};
    const n = fc.n ?? 0;
    const pw = b.pairwise?.rows ?? [];
    const pairwiseOk = pw.length === (p * (p - 1)) / 2 && pw.every((row) => typeof row.correlation === 'number' && row.lower <= row.correlation + 1e-12 && row.correlation <= row.upper + 1e-12 && row.prob >= 0 && row.prob <= 1 && row.count === n);
    // Spearman's rho is invariant under monotone transforms: it equals the Pearson correlation of the ranks, which the
    // check recomputes in JS from the complete-row data for the first pair.
    const rank = (xs) => { const idx = xs.map((v, i) => [v, i]).sort((a, c) => a[0] - c[0]); const out = new Array(xs.length); for (let k = 0; k < idx.length;) { let e = k; while (e + 1 < idx.length && idx[e + 1][0] === idx[k][0]) e++; const rk = (k + e) / 2 + 1; for (let q = k; q <= e; q++) out[idx[q][1]] = rk; k = e + 1; } return out; };
    const pearson = (xs, ys) => { const mx = xs.reduce((s, v) => s + v, 0) / xs.length, my = ys.reduce((s, v) => s + v, 0) / ys.length; let sxy = 0, sxx = 0, syy = 0; for (let i = 0; i < xs.length; i++) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2; syy += (ys[i] - my) ** 2; } return sxy / Math.sqrt(sxx * syy); };
    const sp0 = b.nonparametric?.spearman?.[0], kd0 = b.nonparametric?.kendall?.[0];
    const rhoRanks = fc.data?.length >= 2 && fc.data[0].length === n ? pearson(rank(fc.data[0]), rank(fc.data[1])) : NaN;
    const spearmanOk = !!sp0 && sp0.variable === fc.columns?.[0] && sp0.by_variable === fc.columns?.[1] && Math.abs(sp0.rho - rhoRanks) < 1e-9 && sp0.prob >= 0 && sp0.prob <= 1
      && b.nonparametric.spearman.length === pw.length && b.nonparametric.kendall.length === pw.length && !!kd0 && Math.abs(kd0.tau) <= 1 && kd0.prob >= 0 && kd0.prob <= 1;
    const inv = b.inverse?.matrix ?? [];
    let invErr = inv.length === p ? 0 : Infinity;
    if (inv.length === p) for (let i = 0; i < p; i++) for (let j = 0; j < p; j++) { let s = 0; for (let k = 0; k < p; k++) s += inv[i][k] * fc.matrix[k][j]; invErr = Math.max(invErr, Math.abs(s - (i === j ? 1 : 0))); }
    const pc = b.partial?.matrix ?? [];
    const partialOk = pc.length === p && inv.length === p && pc.every((row, i) => row.every((v, j) => Math.abs(v - (i === j ? 1 : -inv[i][j] / Math.sqrt(inv[i][i] * inv[j][j]))) < 1e-9));
    const cov = b.covariance?.matrix ?? [];
    const covOk = cov.length === p && cov.every((row, i) => Math.abs(row[i] - fc.std_devs[i] ** 2) < 1e-9 * Math.max(1, row[i]));
    const md = b.outliers, jk = b.jackknife;
    const mahalOk = !!md && md.distances?.length === n && md.distances.every((v) => typeof v === 'number' && v >= 0) && md.ucl > 0 && md.n_over === md.distances.filter((v) => v > md.ucl).length && md.p === p;
    const jackOk = !!jk && jk.distances?.length === n && jk.distances.every((v) => typeof v === 'number' && v >= 0) && jk.ucl === md?.ucl;
    const rel = b.reliability;
    const alphaOk = !!rel && typeof rel.entire === 'number' && rel.entire >= 0 && rel.entire <= 1 && rel.k === p && rel.items?.length === p && rel.items.every((it) => typeof it.alpha === 'number');
    const simple = b.simple ?? [];
    const simpleOk = simple.length === p && simple.every((s) => s.n === n && s.min <= s.mean && s.mean <= s.max && s.std_dev > 0);
    const order = fc.cluster_order ?? [];
    const orderOk = order.length === p && [...order].sort((a, c) => a - c).every((v, i) => v === i);
    const histsOk = fc.hists?.length === p && fc.hists.every((hh) => hh.breaks.length === hh.counts.length + 1 && hh.counts.reduce((s, v) => s + v, 0) === n);
    const defaultsOk = sc.options?.join() === 'correlations,scatterplot' && sc._spec?.options?.join() === 'correlations,scatterplot' && Object.keys(sc.blocks ?? {}).length === 0 && sc.view?.ellipses === true && sc.view?.alpha === 0.95;
    const fullSpecOk = fc.options?.length === OPTION_KEYS.length && fc._spec?.options?.length === OPTION_KEYS.length && fc._spec?.histograms === true && fc._spec?.cluster === true && fc._spec?.alpha === 0.99 && fc.view?.alpha === 0.99;
    const fullText = full.content?.[0]?.text ?? '';
    const textOk = /Pairwise correlations: 10 pairs/.test(fullText) && /Mahalanobis distances: \d+ of 120 rows above the UCL/.test(fullText) && /Cronbach's alpha 0\.\d{3}/.test(fullText) && /Spearman rho/.test(fullText);
    const none = await call({ dataset: ds, options: ['correlations'], filename: 'chk_mv_none' });
    const nc = none.structuredContent ?? {};
    const singleOk = nc.options?.join() === 'correlations' && Object.keys(nc.blocks ?? {}).length === 0 && nc.data?.length === p;

    return [
      { label: 'multivariate matrix is square with unit diagonal', ok: unit, detail: `${p}x${m.length}` },
      { label: 'multivariate matrix is symmetric with |r| <= 1', ok: sym },
      { label: 'multivariate n equals the complete cases (120 rows, none missing)', ok: sc.n === 120 && sc.nrow_total === 120 && sc.data?.length === p && sc.data?.[0]?.length === 120, detail: `n=${sc.n}` },
      { label: 'multivariate honors the column subset', ok: ss.columns?.join() === 'gene_a,gene_c' && ss.matrix?.length === 2 && ss.data?.length === 2, detail: ss.columns?.join() },
      { label: 'multivariate text names three strongest pairs, strongest first', ok: mentions.length === 3 && Math.abs(Math.abs(Number(mentions[0][3])) - best) < 0.006, detail: mentions.map((x) => x[0]).join('; ') },
      { label: 'multivariate filter group in [ctrl] gives n=40 and keeps the filter in the spec', ok: fs.n === 40 && fs._nrow === 40 && fs._nrow_total === 120 && fs.data?.[0]?.length === 40 && fs._spec?.filter?.[0]?.column === 'group', detail: `n=${fs.n}` },
      { label: 'multivariate rejects a nominal column with an error', ok: bad.isError === true && /nominal/.test(bad.content?.[0]?.text ?? '') },
      { label: 'multivariate defaults to correlations + scatterplot with no R blocks; options echo in the spec', ok: defaultsOk && singleOk, detail: `${sc.options?.join()} / ${nc.options?.join()}` },
      { label: 'multivariate pairwise table has n(n-1)/2 rows, each CI containing r, count = n', ok: pairwiseOk, detail: `${pw.length} rows` },
      { label: 'multivariate Spearman rho equals the Pearson correlation of ranks (monotone-transform invariant); Kendall tau-b in range', ok: spearmanOk, detail: `rho=${sp0?.rho?.toFixed(6)} ranks=${rhoRanks.toFixed(6)}` },
      { label: 'multivariate inverse times correlation is the identity', ok: invErr < 1e-8, detail: `max err ${invErr.toExponential(1)}` },
      { label: 'multivariate partial correlations are -inv(i,j)/sqrt(inv(i,i)inv(j,j)) with unit diagonal; covariance diagonal = sd^2', ok: partialOk && covOk },
      { label: 'multivariate Mahalanobis distance count equals n, UCL > 0, n_over consistent; jackknife count equals n', ok: mahalOk && jackOk, detail: `n=${md?.distances?.length} over=${md?.n_over} ucl=${md?.ucl?.toFixed(3)}` },
      { label: 'multivariate Cronbach alpha between 0 and 1 with one row per item', ok: alphaOk, detail: `alpha=${rel?.entire?.toFixed(4)}` },
      { label: 'multivariate simple statistics: one row per column, N = n, min <= mean <= max', ok: simpleOk },
      { label: 'multivariate cluster order is a permutation of the columns; diagonal histograms sum to n', ok: orderOk && histsOk, detail: order.join() },
      { label: 'multivariate full option set echoes options, histograms, cluster and alpha 0.99 in the spec; text has one line per block', ok: fullSpecOk && textOk, detail: fullText.slice(0, 120) },
    ];
  },
};
