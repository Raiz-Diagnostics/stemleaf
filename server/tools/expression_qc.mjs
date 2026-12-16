import { z } from 'zod';

const MAX_FEATURES = 5000; // documented limits: 5,000 features by 500 samples per call
const MAX_SAMPLES = 500;
const MAX_META = 8;
const MAX_LEVELS = 30;
const MAX_MATRIX_FULL = 150; // above this many samples the correlation matrix is shipped to 4 decimals (the frame only colors it)
const g = (v, d = 3) => (v == null || !Number.isFinite(v) ? 'NA' : Number(Number(v).toPrecision(d)).toString());
const pctTxt = (v) => (v == null ? 'NA' : `${Number(v).toFixed(1)}%`);

/** A simple glob (`*` and `?`) or, with no wildcard, a prefix. */
function matcher(pattern) {
  const pat = String(pattern);
  if (!/[*?]/.test(pat)) return (name) => name.startsWith(pat);
  const re = new RegExp('^' + pat.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$');
  return (name) => re.test(name);
}

function reportText(r, spec) {
  const parts = [];
  const sc = r.scale_info;
  parts.push(`Expression QC: ${r.n} samples, ${r.n_features} features (${r.n_features_pca} used for correlation and components: present in every sample and not constant); values ${r.transform === 'none' ? 'as given' : 'shown on the ' + r.transform + ' scale'} (look ${sc.kind === 'counts' ? 'like raw counts' : sc.kind === 'linear' ? 'linear-scale, TPM or FPKM like' : 'log-scale'}, range ${g(sc.minimum, 4)} to ${g(sc.maximum, 4)}).`);
  const ps = r.per_sample;
  const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
  parts.push(`Per sample: mean value ${g(mean(ps.mean), 4)} on average, ${g(Math.min(...ps.detected), 4)} to ${g(Math.max(...ps.detected), 4)} features detected (above ${g(r.detect, 3)}), median RLE ${g(Math.min(...ps.rle_median), 3)} to ${g(Math.max(...ps.rle_median), 3)}; median correlation with the other samples ${g(Math.min(...ps.median_correlation), 3)} to ${g(Math.max(...ps.median_correlation), 3)} (${r.correlation.method}).`);
  const e = r.pca.eigenvalues;
  parts.push(`Principal components (${r.pca.scale ? 'centered and scaled' : 'centered'} features, from the samples-by-samples cross-product): ${e.slice(0, 4).map((x) => `PC${x.number} ${pctTxt(x.percent)}`).join(', ')}; ${g(e[e.length - 1].cum_percent, 3)}% in the first ${e.length}.`);
  const a = r.association;
  if (a.metadata.length) {
    const top = [];
    for (const m of a.metadata) for (let j = 0; j < Math.min(3, a.components); j++) if (m.r2[j] != null && m.r2[j] >= 0.25 && m.p[j] != null && m.p[j] < 0.01) top.push(`${m.name} with PC${j + 1} (R2 ${g(m.r2[j], 3)})`);
    parts.push(`Association of the leading components with metadata: ${top.length ? top.join('; ') : 'no column has R2 of 0.25 or more on PC1 to PC3'}.`);
  }
  if (a.skipped.length) parts.push(`Not tested: ${a.skipped.map((s) => `${s.name} (${s.reason})`).join('; ')}.`);
  parts.push('Advice: ' + r.advice.map((l) => `[${l.level}] ${l.text}`).join(' '));
  return parts.join(' ');
}

export default {
  name: 'expression_qc',
  title: 'Expression QC',
  description: 'First look at an expression table before any testing: samples in rows (metadata columns such as class, batch, sample id, plus one continuous column per feature or gene). ' +
    'Pass `class` and `batch` (nominal) and optionally `sample` (a label column) and `metadata` (more columns to test against the components); `features` is a list of columns, `feature_pattern` a prefix or simple glob (* and ?), and with neither every continuous column not used in another role is a feature. ' +
    'Limits: up to 5,000 features by 500 samples per call; above that filter the table to the top-variance or expressed features with the matrix tools first. Values are taken as given: nothing is normalized, and `log2` only shows the analysis on log2(x + 1). ' +
    'Per sample: total, mean, number of features detected above `detect` (default 0), median, interquartile range, box plots and overlaid density curves, and relative log expression (RLE: each value minus the feature median over the samples, summarized per sample). ' +
    'Between samples: the correlation matrix (Pearson, or Spearman with `cor_method`) over the features present in every sample and not constant, drawn as a clustered heat map (distance 1 minus r, average linkage), each sample\'s median correlation with the others, and outlier flags by a stated rule (median correlation more than `outlier_mads` scaled MADs, default 3, below the median of the medians). ' +
    'Principal components of the centered features (`scale: true` for correlation-based), computed from the samples-by-samples cross-product so the cost depends on the number of samples; scores colored and shaped by any metadata column, scree plot, top loadings, and a table of R square and p of each of the first `n_components` (default 5, at most 10) against each metadata column (one-way analysis of variance for a nominal column, regression for a continuous one), which is how a batch effect shows itself. ' +
    'Advice lines with fixed documented rules, never an automatic change: raw-count-like values, library sizes, an outlier sample, few detected features, a sample-wide RLE shift, a metadata column that explains a leading component more than the class does, class not explaining the leading components, class and batch confounded. ' +
    'A sample selected in any plot is selected in all; Exclude in the Rows panel drops it and the report is recomputed. Per-feature results are not returned (use Differential Expression). ' +
    'Methods (the sources exist with these details, see docs/citations.md; the tile computes the quantities described here and does not claim to reproduce the papers): RLE plots, Gandolfo and Speed (2018), RLE plots: visualizing unwanted variation in high dimensional data, PLoS ONE 13(2): e0191629; the scaled MAD (1.4826 times the median absolute deviation), Rousseeuw and Croux (1993), J Am Stat Assoc 88: 1273-1283; the density bandwidth rule, Silverman (1986), Density Estimation for Statistics and Data Analysis, Chapman and Hall. ' +
    'This tool reports quantities and flags by documented rules; it does not claim compliance with any guideline, and a flag is a prompt to look, not a decision. Call after load_table.',
  ext: '.slexqc',
  mime: 'application/x-stemleaf-expression-qc',
  ui: 'expression_qc.html',
  promptHint: 'Check an expression table (samples in rows): the expression_qc tool (dataset="ds_1", class="class", batch="batch", sample="sample", filename="expression_qc"); add feature_pattern="G*", cor_method="spearman" or log2=true as needed.',
  contextNumbers: ['n', 'n_features', 'n_flagged', 'pc1_percent', 'n_selected'],
  // check-standalone.mjs: its own small table (16 samples, 12 features, a class and a batch) and the filter for the in-document rerun
  standalone: {
    args: { class: 'class', batch: 'batch', sample: 'sample', feature_pattern: 'g*' },
    csv: (() => {
      let s = 12345; const u = () => { s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff; return s / 0x7fffffff; };
      const head = ['sample', 'class', 'batch', ...Array.from({ length: 12 }, (_, j) => `g${j + 1}`)];
      const rows = Array.from({ length: 16 }, (_, i) => [`S${i + 1}`, i % 2 ? 'case' : 'control', i % 4 < 2 ? 'b1' : 'b2', ...Array.from({ length: 12 }, (_, j) => (6 + j * 0.3 + (j < 4 ? (i % 2 ? 1 : -1) : 0) + (u() - 0.5)).toFixed(3))]);
      return [head.join(','), ...rows.map((r) => r.join(','))].join('\n');
    })(),
    filter: [{ column: 'sample', in: ['S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7', 'S8', 'S9', 'S10', 'S11', 'S12'] }],
    n: (sc) => sc.n,
  },
  input: {
    features: z.array(z.string().max(80)).max(MAX_FEATURES).optional().describe('Feature columns (continuous); default: every continuous column not used in another role'),
    feature_pattern: z.string().max(80).optional().describe('Feature columns by prefix or simple glob (* and ?), for example "G*" or "ENSG"; added to features'),
    class: z.string().max(80).optional().describe('Class column (nominal): the groups you hope to see; the principal components are tested against it first'),
    batch: z.string().max(80).optional().describe('Batch column (nominal): run, plate, site or operator; a batch effect shows as a leading component it explains'),
    sample: z.string().max(80).optional().describe('Sample id column used to name samples in the advice and the plots'),
    metadata: z.array(z.string().max(80)).max(MAX_META).optional().describe('More metadata columns to test against the components (nominal with 2 to 30 levels, or continuous); class and batch are always included'),
    detect: z.number().optional().describe('A feature counts as detected in a sample when its value is above this (default 0)'),
    cor_method: z.enum(['pearson', 'spearman']).optional().describe('Correlation between samples (default pearson)'),
    n_components: z.number().int().min(2).max(10).optional().describe('Principal components kept and tested against the metadata (default 5)'),
    scale: z.boolean().optional().describe('Scale each feature to unit variance before the components (default false: centered only)'),
    log2: z.boolean().optional().describe('Analyze log2(x + 1) of the values (default false: values as given)'),
    outlier_mads: z.number().gt(0).max(20).optional().describe('Outlier rule: scaled MADs below the median of the median correlations (default 3)'),
    color_by: z.string().max(80).optional().describe('Nominal column that colors the samples in every plot (view setting)'),
    shape_by: z.string().max(80).optional().describe('Nominal column that sets the point shape in the component plots (view setting)'),
    plane: z.array(z.number().int().min(1).max(10)).max(2).optional().describe('Components of the score plot (default 1, 2)'),
  },
  async run(spec, ctx) {
    const { ds } = ctx;
    const meta = (n, role) => {
      const m = ds.meta.find((c) => c.name === n);
      if (!m) throw new Error(`unknown column '${n}'${role ? ` (${role})` : ''}; columns are: ${ds.names.slice(0, 40).join(', ')}${ds.names.length > 40 ? ', ...' : ''}`);
      return m;
    };
    const nominalLevels = (name) => new Set(ds.columns[name].filter((v) => v != null && v !== '').map(String)).size;
    for (const [role, name] of [['class', spec.class], ['batch', spec.batch], ['sample', spec.sample]]) if (name) meta(name, role);
    if (spec.class && spec.class === spec.batch) throw new Error('class and batch must be different columns');
    const roleCols = [spec.class, spec.batch, spec.sample, ...(spec.metadata ?? [])].filter(Boolean);
    for (const m of spec.metadata ?? []) meta(m, 'metadata');
    // features
    let features = [];
    const explicit = [...(spec.features ?? [])];
    if (explicit.length || spec.feature_pattern) {
      features = [...explicit];
      if (spec.feature_pattern) { const ok = matcher(spec.feature_pattern); for (const m of ds.meta) if (ok(m.name) && !roleCols.includes(m.name) && m.type === 'continuous' && !features.includes(m.name)) features.push(m.name); }
      features = [...new Set(features)];
      for (const f of features) {
        const m = meta(f, 'feature');
        if (m.type !== 'continuous') throw new Error(`feature '${f}' is nominal; Expression QC needs continuous feature columns`);
        if (roleCols.includes(f)) throw new Error(`'${f}' is used as a class, batch, sample or metadata column and cannot also be a feature`);
      }
    } else features = ds.meta.filter((m) => m.type === 'continuous' && !roleCols.includes(m.name)).map((m) => m.name);
    if (features.length < 3) throw new Error(`need at least 3 continuous feature columns; found ${features.length}${spec.feature_pattern ? ` for the pattern '${spec.feature_pattern}'` : ''}. Samples go in rows, one column per feature.`);
    if (features.length > MAX_FEATURES) throw new Error(`at most ${MAX_FEATURES} features per call; got ${features.length}. Filter the table to the top-variance or expressed features with the matrix tools first, or pass feature_pattern or features.`);
    if (ds.nrow < 4) throw new Error(`need at least 4 samples (rows); got ${ds.nrow}`);
    if (ds.nrow > MAX_SAMPLES) throw new Error(`at most ${MAX_SAMPLES} samples per call; got ${ds.nrow}. Use the Data Filter or a subset.`);
    // the sample column: given, or the first nominal column named like an id whose values are all different
    let sample = spec.sample ?? null;
    if (!sample) {
      const m = ds.meta.find((c) => c.type === 'nominal' && /^(sample|sample_id|sampleid|id|specimen|case|case_id|name)$/i.test(c.name) && !roleCols.includes(c.name) && nominalLevels(c.name) === ds.nrow);
      if (m) sample = m.name;
    }
    // metadata: class, batch, the named columns, then (when none are named) other nominal columns with 2 to 30 levels
    const names = [];
    for (const n of [spec.class, spec.batch, ...(spec.metadata ?? [])]) if (n && !names.includes(n)) names.push(n);
    if (!(spec.metadata ?? []).length) {
      for (const m of ds.meta) {
        if (names.length >= MAX_META) break;
        if (m.type !== 'nominal' || names.includes(m.name) || m.name === sample || features.includes(m.name)) continue;
        const lv = nominalLevels(m.name);
        if (lv >= 2 && lv <= MAX_LEVELS && lv <= ds.nrow / 2) names.push(m.name);
      }
    }
    const types = names.map((n) => (n === spec.class || n === spec.batch ? 'nominal' : meta(n).type === 'continuous' ? 'continuous' : 'nominal'));
    const args = { features, class: spec.class ?? null, batch: spec.batch ?? null, sample, metadata: names, metadata_types: types, detect: spec.detect, cor_method: spec.cor_method ?? 'pearson', n_components: spec.n_components ?? 5, scale: spec.scale === true, log2: spec.log2 === true, outlier_mads: spec.outlier_mads ?? 3 };
    for (const k of Object.keys(args)) if (args[k] === undefined || args[k] === null || args[k] === false) delete args[k];
    const need = [...new Set([...features, ...names, ...(sample ? [sample] : [])])];
    const r = await ctx.runR('expression_qc', ctx.columnsOf(ds, need), args);
    if (r.error) throw new Error(r.error);
    // columns that can color or shape the samples (nominal, 2 to 30 levels), aligned to the kept rows
    const groups = {};
    for (const m of ds.meta) {
      if (m.type !== 'nominal' || features.includes(m.name) || m.name === sample) continue;
      const vals = ds.columns[m.name].map((v) => (v == null || v === '' ? '(missing)' : String(v)));
      const lv = new Set(vals).size;
      if (lv >= 2 && lv <= MAX_LEVELS && lv < vals.length) groups[m.name] = vals;
    }
    for (const n of [spec.class, spec.batch]) if (n && !groups[n]) { // a numeric batch code still colors the samples
      const vals = ds.columns[n].map((v) => (v == null || v === '' ? '(missing)' : String(v)));
      if (new Set(vals).size >= 2 && new Set(vals).size <= MAX_LEVELS) groups[n] = vals;
    }
    // Many samples: the n by n correlation matrix and the per-sample density curves are the bulk of the result, and hosts refuse a
    // tool result above 1 MB. Both are only drawn, so the matrix travels as its lower triangle in integers (r times `scale`) and
    // the curves at 3 or 4 significant digits (on every second grid point above 320 samples). The frame unpacks the triangle.
    // The outliers, medians and every statistic in the text were computed from the full values.
    if (r.correlation && r.n > MAX_MATRIX_FULL) {
      const M = r.correlation.matrix, scale = r.n > 320 ? 100 : 1000, tri = [];
      for (let i = 0; i < M.length; i++) for (let j = 0; j <= i; j++) tri.push(M[i][j] == null ? null : Math.round(M[i][j] * scale));
      r.correlation.packed = { n: M.length, scale, tri }; r.correlation.matrix = null;
    }
    if (r.density && Array.isArray(r.density.y) && r.n > MAX_MATRIX_FULL) {
      const sig = r.n > 200 ? 3 : 4, step = r.n > 320 ? 2 : 1;
      const thin = (a) => (step === 1 ? a : a.filter((_, i) => i % step === 0));
      r.density.x = thin(r.density.x);
      r.density.y = r.density.y.map((row) => (Array.isArray(row) ? thin(row).map((v) => (typeof v === 'number' ? Number(v.toPrecision(sig)) : v)) : row));
    }
    const view = {};
    if (spec.color_by && groups[spec.color_by]) view.color_by = spec.color_by;
    if (spec.shape_by && groups[spec.shape_by]) view.shape_by = spec.shape_by;
    if (Array.isArray(spec.plane) && spec.plane.length === 2 && spec.plane[0] !== spec.plane[1] && spec.plane.every((c) => c <= r.association.components)) view.plane = spec.plane;
    const outSpec = {
      dataset: spec.dataset, ...(spec.features?.length ? { features: spec.features } : {}), ...(spec.feature_pattern ? { feature_pattern: spec.feature_pattern } : {}),
      ...(spec.class ? { class: spec.class } : {}), ...(spec.batch ? { batch: spec.batch } : {}), ...(spec.sample ? { sample: spec.sample } : {}), ...(spec.metadata?.length ? { metadata: spec.metadata } : {}),
      ...(spec.detect != null ? { detect: spec.detect } : {}), ...(spec.cor_method && spec.cor_method !== 'pearson' ? { cor_method: spec.cor_method } : {}), ...(spec.n_components ? { n_components: spec.n_components } : {}),
      ...(spec.scale ? { scale: true } : {}), ...(spec.log2 ? { log2: true } : {}), ...(spec.outlier_mads != null ? { outlier_mads: spec.outlier_mads } : {}),
      ...(spec.filter?.length ? { filter: spec.filter } : {}), ...(spec.axes && typeof spec.axes === 'object' ? { axes: spec.axes } : {}), ...view,
    };
    let text = reportText(r, spec);
    if (ds.filtered) text += ` Data Filter: ${ds.nrow} of ${ds.nrow_total} rows used.`;
    text += ' Research use: flags are prompts to look at the data, not decisions; nothing was normalized or removed.';
    return {
      text, spec: outSpec,
      structuredContent: { ...r, dataset: ds.id, name: ds.name, nrow_total: ds.nrow_total ?? ds.nrow, class: spec.class ?? null, batch: spec.batch ?? null, sample, feature_names_shown: features.length <= 50 ? features : null, non_feature_columns: ds.names.filter((n) => !features.includes(n)).slice(0, 300), available: ds.meta.filter((m) => !features.includes(m.name)).slice(0, 300).map((m) => ({ name: m.name, type: m.type })), groups, n_flagged: r.correlation.n_flagged },
    };
  },
  async checks(call, ctx) {
    const out = [];
    const txt = (r) => r.content?.[0]?.text ?? '';
    const close = (a, b, tol = 1e-9) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b));
    const ds = ctx.dataset2; // measures.csv: 120 rows, numeric gene_a to gene_d and score, nominal group (3 levels), qc, sample
    const FE = ['gene_a', 'gene_b', 'gene_c', 'gene_d'];
    const res = await call({ dataset: ds, filename: 'chk_eqc', features: FE, class: 'group', sample: 'sample' });
    const sc = res.structuredContent ?? {};
    const T = sc._table; // the rows as the server holds them: names and values, to recompute independently
    const ix = (n) => T?.names?.indexOf(n);
    const rows = T?.rows ?? [];
    const featIdx = FE.map(ix);
    out.push({ label: 'expression_qc measures: 120 samples, 4 features, per-sample arrays and a 120 by 120 correlation matrix', ok: !res.isError && sc.n === 120 && sc.n_features === 4 && sc.per_sample?.mean?.length === 120 && sc.correlation?.matrix?.length === 120 && sc.correlation.matrix[0].length === 120 && sc.density?.y?.length === 120, detail: txt(res).slice(0, 80) });
    const mean0 = rows.length ? featIdx.reduce((s, i) => s + rows[0][i], 0) / 4 : NaN;
    const sorted0 = rows.length ? featIdx.map((i) => rows[0][i]).sort((a, b) => a - b) : [];
    out.push({ label: 'expression_qc per-sample mean, total, median and detected count equal the values recomputed from the table rows', ok: close(sc.per_sample?.mean?.[0], mean0) && close(sc.per_sample?.total?.[0], mean0 * 4) && close(sc.per_sample?.median?.[0], (sorted0[1] + sorted0[2]) / 2) && sc.per_sample?.detected?.[0] === sorted0.filter((v) => v > 0).length, detail: `mean ${sc.per_sample?.mean?.[0]} vs ${mean0}` });
    const rowCor = (a, b) => { const x = featIdx.map((i) => rows[a][i]), y = featIdx.map((i) => rows[b][i]); const mx = x.reduce((s, v) => s + v, 0) / 4, my = y.reduce((s, v) => s + v, 0) / 4; let sxy = 0, sxx = 0, syy = 0; for (let i = 0; i < 4; i++) { sxy += (x[i] - mx) * (y[i] - my); sxx += (x[i] - mx) ** 2; syy += (y[i] - my) ** 2; } return sxy / Math.sqrt(sxx * syy); };
    const Cm = sc.correlation?.matrix ?? [];
    out.push({ label: 'expression_qc sample correlation is symmetric with a unit diagonal and equals the Pearson correlation of two sample rows', ok: Cm.length === 120 && Cm.every((r, i) => r[i] === 1) && close(Cm[3][17], Cm[17][3]) && close(Cm[0][1], rowCor(0, 1), 1e-9) && close(Cm[40][99], rowCor(40, 99), 1e-9) && sc.correlation.order.length === 120 && new Set(sc.correlation.order).size === 120 });
    const e = sc.pca?.eigenvalues ?? []; // total variance of the dual form is the trace of the covariance of the centered columns
    out.push({ label: 'expression_qc components: eigenvalues descend, the cumulative percent reaches 100 at the fourth of four features, scores have n values', ok: e.length === 4 && e.every((x, i) => i === 0 || x.eigenvalue <= e[i - 1].eigenvalue) && close(e[3].cum_percent, 100, 1e-9) && close(e.reduce((s, x) => s + x.eigenvalue, 0), sc.pca.total_variance, 1e-9) && sc.pca.scores.length === 4 && sc.pca.scores[0].length === 120 && sc.pca.total_variance > 0, detail: `pc1 ${e[0]?.percent}` });
    const sv = (j) => { const s = sc.pca.scores[j]; return s.reduce((a, v) => a + v * v, 0) / 119; };
    out.push({ label: 'expression_qc score variance of each component equals its eigenvalue and the first of the largest loadings is positive', ok: [0, 1, 2].every((j) => close(sv(j), e[j].eigenvalue, 1e-9)) && sc.pca.top_loadings?.every((tl) => { const a = tl.loadings.map(Math.abs); return tl.loadings[0] > 0 && a[0] >= Math.max(...a) - 1e-9; }) });
    const m = sc.association?.metadata?.find((x) => x.name === 'group');
    out.push({ label: 'expression_qc association table has one row per tested column with R2 in [0, 1] and a p per component', ok: !!m && m.type === 'nominal' && m.levels.length === 3 && m.r2.length === sc.association.components && m.r2.every((v) => v >= 0 && v <= 1) && m.p.every((v) => v >= 0 && v <= 1) });
    out.push({ label: 'expression_qc text names the samples, the features, the components and carries the advice', ok: /Expression QC: 120 samples, 4 features/.test(txt(res)) && /Principal components/.test(txt(res)) && /Advice:/.test(txt(res)) && /not decisions/.test(txt(res)), detail: txt(res).slice(0, 60) });
    // log2 and the scale rule
    const lg = await call({ dataset: ds, filename: 'chk_eqc', features: FE, class: 'group', log2: true });
    out.push({ label: 'expression_qc log2 shows the analysis on log2(x + 1) and keeps the setting in the spec', ok: !lg.isError && lg.structuredContent?.transform === 'log2(x + 1)' && lg.structuredContent._spec?.log2 === true && close(lg.structuredContent.per_sample.mean[0], featIdx.reduce((s, i) => s + Math.log2(rows[0][i] + 1), 0) / 4) });
    // roles
    const noCls = await call({ dataset: ds, filename: 'chk_eqc', features: FE });
    out.push({ label: 'expression_qc with no class and no batch still tests the nominal columns it finds (group, qc) against the components', ok: !noCls.isError && (noCls.structuredContent?.association?.metadata ?? []).some((x) => x.name === 'group'), detail: noCls.structuredContent?.association?.metadata?.map((x) => x.name).join() });
    const pat = await call({ dataset: ds, filename: 'chk_eqc', feature_pattern: 'gene_', class: 'group' });
    out.push({ label: 'expression_qc feature_pattern as a prefix picks gene_a to gene_d and nothing else', ok: pat.structuredContent?.n_features === 4 && !pat.isError, detail: `${pat.structuredContent?.n_features}` });
    const dflt = await call({ dataset: ds, filename: 'chk_eqc', class: 'group' });
    out.push({ label: 'expression_qc with no features uses every continuous column not used in another role (gene_a to gene_d and score, five on measures.csv)', ok: dflt.structuredContent?.n_features === 5, detail: `${dflt.structuredContent?.n_features}` });
    const sp = await call({ dataset: ds, filename: 'chk_eqc', features: FE, class: 'group', cor_method: 'spearman', scale: true, n_components: 3, color_by: 'group', shape_by: 'qc', plane: [2, 3] });
    const ss = sp.structuredContent ?? {};
    out.push({ label: 'expression_qc spearman, scale and n_components change the report and the view settings round-trip in the spec', ok: ss.correlation?.method === 'spearman' && ss.pca?.scale === true && ss.association?.components === 3 && ss._spec?.color_by === 'group' && ss._spec?.shape_by === 'qc' && JSON.stringify(ss._spec?.plane) === '[2,3]' && close(ss.pca.total_variance, 4, 1e-9), detail: JSON.stringify(ss._spec).slice(0, 100) });
    const flt = await call({ dataset: ds, filename: 'chk_eqc', features: FE, class: 'group', filter: [{ column: 'group', in: ['ctrl'] }] });
    out.push({ label: 'expression_qc honors a Data Filter (group ctrl gives 40 samples) and keeps the Rows linkage', ok: flt.structuredContent?.n === 40 && flt.structuredContent?._nrow === 40 && flt.structuredContent?._nrow_total === 120 && flt.structuredContent?.per_sample?.mean?.length === 40, detail: `n=${flt.structuredContent?.n}` });
    const hex = sp.structuredContent?._spec_hex;
    const again = await call({ content: hex, filename: 'chk_eqc' });
    out.push({ label: 'expression_qc re-opens from its saved hex spec with the same method and components', ok: !!hex && again.structuredContent?.correlation?.method === 'spearman' && again.structuredContent?.association?.components === 3 });
    // errors
    const nom = await call({ dataset: ds, filename: 'chk_eqc', features: ['gene_a', 'gene_b', 'group'] });
    out.push({ label: 'expression_qc errors on a nominal feature and says it needs continuous columns', ok: nom.isError === true && /nominal/.test(txt(nom)) && /continuous/.test(txt(nom)), detail: txt(nom).slice(0, 80) });
    const few = await call({ dataset: ds, filename: 'chk_eqc', features: ['gene_a', 'gene_b'] });
    out.push({ label: 'expression_qc errors with fewer than 3 features and says how the table should be laid out', ok: few.isError === true && /at least 3/.test(txt(few)) && /rows/.test(txt(few)), detail: txt(few).slice(0, 80) });
    const unk = await call({ dataset: ds, filename: 'chk_eqc', features: FE, class: 'nope' });
    out.push({ label: 'expression_qc errors on an unknown class column', ok: unk.isError === true && /unknown column 'nope'/.test(txt(unk)) });
    const dup = await call({ dataset: ds, filename: 'chk_eqc', features: FE, class: 'group', batch: 'group' });
    out.push({ label: 'expression_qc errors when class and batch are the same column', ok: dup.isError === true && /different columns/.test(txt(dup)) });
    const overlap = await call({ dataset: ds, filename: 'chk_eqc', features: [...FE, 'score'], class: 'group', metadata: ['score'] });
    out.push({ label: 'expression_qc errors when a feature is also a metadata column', ok: overlap.isError === true && /cannot also be a feature/.test(txt(overlap)), detail: txt(overlap).slice(0, 80) });
    const stu = await call({ dataset: ctx.dataset, filename: 'chk_eqc', features: ['age', 'height', 'weight'], class: 'sex' });
    out.push({ label: 'expression_qc runs on class_demo.csv (48 samples, 3 features) and reports the components', ok: !stu.isError && stu.structuredContent?.n === 48 && stu.structuredContent?.pca?.eigenvalues?.length === 3, detail: txt(stu).slice(0, 80) });
    return out;
  },
};
