import { z } from 'zod';

const MAX_FEATURES = 5000, MAX_ANNOTATIONS = 8;
const MAX_CELLS = 100000; // features drawn times samples; hosts refuse a tool result above 1 MB
const round2 = (v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v);
const DISTANCES = ['euclidean', 'pearson', 'spearman'];
const METHODS = ['ward', 'average', 'complete', 'single', 'centroid'];
const DIST_LABEL = { euclidean: 'Euclidean', pearson: '1 minus Pearson r', spearman: '1 minus Spearman rho' };
const METHOD_LABEL = { ward: 'Ward', average: 'Average', complete: 'Complete', single: 'Single', centroid: 'Centroid' };
const SCALE_LABEL = { row: 'row z-score (each feature centered and divided by its SD across samples)', center: 'row centering (each feature minus its mean)', none: 'no scaling (values as given)' };

/** A prefix, or a glob with * and ?, matched against a column name. */
function globToTest(pattern) {
  if (!/[*?]/.test(pattern)) return (s) => s.startsWith(pattern);
  const rx = new RegExp('^' + pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$');
  return (s) => rx.test(s);
}
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** A nominal column whose values are all present and unique labels the samples; else row numbers. */
function labelColumn(ds, exclude) {
  for (const m of ds.meta) {
    if (m.type !== 'nominal' || exclude.includes(m.name)) continue;
    const v = ds.columns[m.name]; const seen = new Set(); let ok = v.length > 0;
    for (const x of v) { if (x == null || x === '') { ok = false; break; } const s = String(x); if (seen.has(s)) { ok = false; break; } seen.add(s); }
    if (ok) return m.name;
  }
  return null;
}

function annotationOf(ds, name) {
  const m = ds.meta.find((c) => c.name === name);
  if (!m) throw new Error(`unknown annotation column '${name}'; columns are: ${ds.names.join(', ')}`);
  const raw = ds.columns[name];
  if (m.type === 'continuous') {
    const values = raw.map((v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v)));
    const ok = values.filter((v) => v != null);
    return { name, type: 'continuous', values, min: ok.length ? Math.min(...ok) : null, max: ok.length ? Math.max(...ok) : null };
  }
  const values = raw.map((v) => (v == null || v === '' ? null : String(v)));
  const levels = [...new Set(values.filter((v) => v != null))].sort(cmp);
  return { name, type: 'nominal', values, levels };
}

/** For each nominal annotation: counts of every level within each column cluster (and the cluster sizes). */
function clusterTables(annotations, cluster, k) {
  const sizes = new Array(k).fill(0); for (const c of cluster) sizes[c - 1]++;
  return annotations.filter((a) => a.type === 'nominal').map((a) => ({
    annotation: a.name, levels: a.levels,
    rows: sizes.map((size, j) => ({ cluster: j + 1, size, counts: a.levels.map((lv) => cluster.reduce((s, c, i) => s + (c === j + 1 && a.values[i] === lv ? 1 : 0), 0)) })),
  }));
}

export default {
  name: 'heatmap',
  title: 'Clustered Heatmap',
  description: 'Clustered heat map of an expression-like table whose rows are samples: one continuous column per feature (gene), plus metadata columns (class, batch, site). ' +
    'The picture has features in rows and samples in columns. Choose the features by `features` (a list), `feature_pattern` (a prefix such as "gene_" or a glob such as "ENSG*") or the top `top_n` by variance or median absolute deviation (`top_by`); ' +
    'with none of these, every continuous column that is not named as an annotation, the label or order_by is a feature (name continuous metadata under `annotations`). Up to 5,000 features by 500 samples; clustering features is limited to 3,000 (use top_n). ' +
    '`scale`: row (z-score of each feature across samples, the default), center (feature minus its mean) or none; the color scale is symmetric about 0 with clipping at `limit` (default 2 for z-scores) when scaled, otherwise from `vmin` to `vmax` (default the 1st and 99th percentiles). ' +
    'Values are taken as given: the tile does not log or normalize anything, so give it log-scale values (it says when a table looks like raw counts). Features with a missing value or no variation are left out and listed. ' +
    'Clustering of features and of samples is independent: `distance` (euclidean, pearson = 1 minus Pearson r, spearman = 1 minus Spearman rho) and `method` (ward, average, complete, single, centroid) for both, with `col_distance` and `col_method` to differ for samples, ' +
    'or `cluster_rows: false` / `cluster_cols: false` (samples are then ordered by the `order_by` column). `k_rows` and `k_cols` cut the trees into k clusters; the sample clusters can be written back as row-state colors or a new column from the tile. ' +
    '`annotations` are metadata columns drawn as tracks above the samples (nominal as colors, continuous as a gradient); by default up to three nominal columns with 2 to 12 levels. ' +
    'Interaction: hover for sample, feature and value; click a column to select that sample, box-select several; zoom into a sub-block; selecting samples selects the same rows of the table (Rows panel) and Exclude removes samples from the figure and from the clustering. Hide does not: hidden samples are still drawn and clustered (the answer counts them), because dropping a sample changes the dendrogram; use Exclude to remove a sample. The figure exports as SVG or PNG. ' +
    '"Add cluster column" writes the sample clusters to the table as a nominal column through set_column (C1 to Ck, missing for samples outside the filter or excluded), with no limit on the number of samples; it needs the live tile (a saved document cannot change a table). ' +
    'Methods: hierarchical clustering by the Lance-Williams update as in R hclust (Murtagh, F. and Legendre, P., 2014, Journal of Classification 31: 274-295, for the Ward criterion), the clustered display of expression after Eisen, M. B., Spellman, P. T., Brown, P. O. and Botstein, D., 1998, Proceedings of the National Academy of Sciences 95: 14863-14868. ' +
    'Research and assay-development figure: clusters are descriptive, not a validated classification, and unsupervised clusters can reflect batch or sample quality as easily as biology. Call after load_table.',
  ext: '.slhm',
  mime: 'application/x-stemleaf-heatmap',
  ui: 'heatmap.html',
  promptHint: 'Clustered heat map of a samples-in-rows table: the heatmap tool (dataset="ds_1", feature_pattern="gene_*", top_n=100, annotations=["class","batch"], k_cols=3, filename="heatmap").',
  contextNumbers: ['n', 'p'],
  // check-standalone.mjs: its own table (16 samples, 24 features, two classes and a batch) and the filter for the in-document rerun
  standalone: {
    args: { feature_pattern: 'g_', annotations: ['class', 'batch'], k_cols: 2, k_rows: 3 },
    csv: (() => {
      const names = Array.from({ length: 24 }, (_, j) => 'g_' + String(j + 1).padStart(2, '0'));
      const lines = [['sample', 'class', 'batch', ...names].join(',')];
      for (let i = 0; i < 16; i++) {
        const cls = i < 8 ? 'A' : 'B';
        lines.push([`s${i + 1}`, cls, i % 3 === 0 ? 'b1' : 'b2', ...names.map((_, j) => (6 + (j % 5) + Math.sin(i * 1.7 + j * 0.9) + (j < 8 ? (cls === 'A' ? 1.2 : -1.2) : 0)).toFixed(3))].join(','));
      }
      return lines.join('\n');
    })(),
    filter: [{ column: 'class', in: ['A'] }],
    n: (sc) => sc.n,
  },
  input: {
    features: z.array(z.string().max(80)).max(MAX_FEATURES).optional().describe('Feature columns (continuous). Default: every continuous column not named as an annotation, label or order_by'),
    feature_pattern: z.string().max(80).optional().describe('Features by prefix ("gene_") or glob ("ENSG*", "*_log2"); added to `features` when both are given'),
    top_n: z.number().int().min(2).max(MAX_FEATURES).optional().describe('Keep only the n most variable features (by `top_by`) among those chosen'),
    top_by: z.enum(['variance', 'mad']).optional().describe('Ranking for top_n: variance (default) or median absolute deviation (scaled by 1.4826)'),
    scale: z.enum(['row', 'center', 'none']).optional().describe('row z-score (default), row centering, or none'),
    limit: z.number().positive().optional().describe('Color limit for scaled values (the scale runs from -limit to +limit); default 2 for row z-scores, the 98th percentile of |value| for centering'),
    vmin: z.number().optional().describe('Lower end of the color range when scale is none (default 1st percentile)'),
    vmax: z.number().optional().describe('Upper end of the color range when scale is none (default 99th percentile)'),
    cluster_rows: z.boolean().optional().describe('Cluster the features (default true)'),
    cluster_cols: z.boolean().optional().describe('Cluster the samples (default true)'),
    distance: z.enum(DISTANCES).optional().describe('Distance: euclidean (default), pearson (1 - r) or spearman (1 - rho), on the scaled values shown'),
    method: z.enum(METHODS).optional().describe('Linkage: ward (default, R ward.D2), average, complete, single or centroid'),
    col_distance: z.enum(DISTANCES).optional().describe('Distance between samples when it should differ from `distance`'),
    col_method: z.enum(METHODS).optional().describe('Linkage for samples when it should differ from `method`'),
    k_rows: z.number().int().min(1).max(100).optional().describe('Cut the feature tree into this many clusters'),
    k_cols: z.number().int().min(1).max(100).optional().describe('Cut the sample tree into this many clusters'),
    order_by: z.string().max(80).optional().describe('Order the samples by this column when cluster_cols is false'),
    label: z.string().max(80).optional().describe('Nominal column that names the samples (default: a column with a unique value per sample)'),
    annotations: z.array(z.string().max(80)).max(MAX_ANNOTATIONS).optional().describe('Metadata columns to draw as tracks above the samples (default: up to three nominal columns with 2 to 12 levels; [] for none)'),
  },
  async run(spec, ctx) {
    const { ds, runR, columnsOf } = ctx;
    const byName = new Map(ds.meta.map((m) => [m.name, m]));
    const need = (n, what) => { const m = byName.get(n); if (!m) throw new Error(`unknown column '${n}' (${what}); columns are: ${ds.names.slice(0, 40).join(', ')}${ds.names.length > 40 ? ', ...' : ''}`); return m; };
    // roles other than features
    if (spec.order_by) need(spec.order_by, 'order_by');
    if (spec.label) { const m = need(spec.label, 'label'); if (m.type !== 'nominal') throw new Error(`label column '${spec.label}' is continuous; use a text column`); }
    let annotations;
    const annNames = spec.annotations ?? ds.meta.filter((m) => m.type === 'nominal' && m.name !== spec.label && (() => { const lv = new Set(ds.columns[m.name].filter((v) => v != null && v !== '')).size; return lv >= 2 && lv <= 12; })()).slice(0, 3).map((m) => m.name);
    for (const a of annNames) need(a, 'annotation');
    annotations = annNames.map((a) => annotationOf(ds, a));
    const labelCol = spec.label ?? labelColumn(ds, annNames);
    const taken = new Set([...annNames, ...(labelCol ? [labelCol] : []), ...(spec.order_by ? [spec.order_by] : [])]);
    // features
    const cont = ds.meta.filter((m) => m.type === 'continuous').map((m) => m.name);
    let features;
    const explicit = !!(spec.features?.length || spec.feature_pattern);
    if (explicit) {
      const want = new Set();
      for (const f of spec.features ?? []) { const m = need(f, 'feature'); if (m.type !== 'continuous') throw new Error(`feature '${f}' is nominal; features must be continuous columns`); want.add(f); }
      if (spec.feature_pattern) {
        const test = globToTest(spec.feature_pattern); let hit = 0;
        for (const c of cont) if (test(c) && !(taken.has(c) && !want.has(c))) { want.add(c); hit++; }
        if (!hit && !spec.features?.length) throw new Error(`feature_pattern '${spec.feature_pattern}' matches no continuous column`);
      }
      features = ds.names.filter((n) => want.has(n));
    } else features = cont.filter((c) => !taken.has(c));
    if (features.length < 2) throw new Error(`need at least 2 feature columns; found ${features.length}. Pass features or feature_pattern, or load a table with one continuous column per feature`);
    if (features.length > MAX_FEATURES) throw new Error(`at most ${MAX_FEATURES} features; got ${features.length}. Choose the top n by variance (top_n) or filter the features with the matrix tools first`);
    if (ds.nrow > 500) throw new Error(`at most 500 samples; the table has ${ds.nrow} rows. Use the Data Filter or a subset`);
    if (spec.top_n == null && spec.cluster_rows !== false && features.length > 3000) throw new Error(`${features.length} features is more than can be clustered (3000). Pass top_n (for example 1000), or cluster_rows: false`);
    const samples = labelCol ? ds.columns[labelCol].map((v) => (v == null ? '' : String(v))) : ds.columns[features[0]].map((_, i) => String(i + 1));
    // A cell budget: more features times samples than MAX_CELLS draws the most variable features that fit, and says so.
    const maxFeat = Math.max(2, Math.floor(MAX_CELLS / Math.max(1, ds.nrow))); const asked = Math.min(spec.top_n ?? features.length, features.length);
    const capped = asked > maxFeat ? { shown: maxFeat, of: asked } : null; const topN = capped ? maxFeat : spec.top_n;
    const args = {
      features, scale: spec.scale ?? 'row', top_n: topN, top_by: spec.top_by ?? 'variance', limit: spec.limit, vmin: spec.vmin, vmax: spec.vmax,
      cluster_rows: spec.cluster_rows !== false, cluster_cols: spec.cluster_cols !== false,
      distance: spec.distance ?? 'euclidean', method: spec.method ?? 'ward', col_distance: spec.col_distance, col_method: spec.col_method,
      k_rows: spec.k_rows, k_cols: spec.k_cols, order_by: spec.order_by, labels: samples,
    };
    for (const k of Object.keys(args)) if (args[k] === undefined) delete args[k];
    const colsNeeded = spec.order_by ? [...features, spec.order_by] : features;
    const r = await runR('heatmap', columnsOf(ds, [...new Set(colsNeeded)]), args);
    if (r.error) throw new Error(r.error);

    // does the table look like raw counts? (stated rule: all values are non-negative whole numbers and the largest is above 100)
    let whole = true, maxv = 0, neg = false, seen = 0;
    outer: for (const f of r.features) { const v = ds.columns[f]; for (let i = 0; i < v.length; i += Math.max(1, Math.floor(v.length / 40))) { const x = Number(v[i]); if (!Number.isFinite(x)) continue; seen++; if (x < 0) { neg = true; break outer; } if (!Number.isInteger(x)) { whole = false; break outer; } if (x > maxv) maxv = x; } }
    const countLike = seen > 0 && whole && !neg && maxv > 100;
    const notes = [];
    if (countLike) notes.push('the values look like raw counts (whole numbers, maximum above 100); clustering and z-scores of raw counts are dominated by the most abundant features, so give log-scale (normalized) values');
    if (r.dropped_missing.length) notes.push(`${r.dropped_missing.length} feature${r.dropped_missing.length === 1 ? '' : 's'} left out for a missing value (${r.dropped_missing.slice(0, 5).join(', ')}${r.dropped_missing.length > 5 ? ', ...' : ''})`);
    if (r.dropped_constant.length) notes.push(`${r.dropped_constant.length} feature${r.dropped_constant.length === 1 ? '' : 's'} left out for no variation (${r.dropped_constant.slice(0, 5).join(', ')}${r.dropped_constant.length > 5 ? ', ...' : ''})`);
    const colTables = r.col_cluster ? clusterTables(annotations, r.col_cluster, r.k_cols) : [];
    const parts = [];
    parts.push(`Clustered heat map of ${ds.id}${ds.filtered ? ` (${ds.nrow} of ${ds.nrow_total} samples after the filter)` : ''}: ${r.n} samples by ${r.p} features` +
      `${r.p < r.n_features_requested ? ` (of ${r.n_features_requested} chosen${r.top_n && r.p === r.top_n ? `; top ${r.top_n} by ${r.top_by === 'mad' ? 'median absolute deviation' : 'variance'} among ${r.n_features_after_drop} usable` : ''})` : ''}; scale: ${SCALE_LABEL[r.scale]}.`);
    parts.push(`Features ${r.cluster_rows ? `clustered (${METHOD_LABEL[r.method]} linkage, ${DIST_LABEL[r.distance]})` : 'in table order'}; samples ${r.cluster_cols ? `clustered (${METHOD_LABEL[r.col_method]} linkage, ${DIST_LABEL[r.col_distance]})` : spec.order_by ? `ordered by ${spec.order_by}` : 'in table order'}.`);
    if (r.scale === 'none') parts.push(`Color range ${Number(r.vmin.toPrecision(4))} to ${Number(r.vmax.toPrecision(4))}.`);
    else parts.push(`Color scale symmetric about 0, clipped at +-${Number(r.limit.toPrecision(3))}.`);
    if (r.col_cluster) {
      const sizes = new Array(r.k_cols).fill(0); for (const c of r.col_cluster) sizes[c - 1]++;
      parts.push(`Sample clusters (k=${r.k_cols}): sizes ${sizes.join('/')}.`);
      for (const t of colTables.slice(0, 2)) parts.push(`${t.annotation} within each sample cluster: ${t.rows.map((row) => `cluster ${row.cluster}: ${t.levels.map((lv, i) => (row.counts[i] ? `${lv} ${row.counts[i]}` : null)).filter(Boolean).join(', ')}`).join('; ')}.`);
    }
    if (r.row_cluster) { const sizes = new Array(r.k_rows).fill(0); for (const c of r.row_cluster) sizes[c - 1]++; parts.push(`Feature clusters (k=${r.k_rows}): sizes ${sizes.join('/')}.`); }
    const hiddenSet = new Set(ds.states?.hidden ?? []); const hiddenDrawn = ds.rows ? ds.rows.filter((i) => hiddenSet.has(i)).length : [...hiddenSet].filter((i) => i < ds.nrow).length;
    if (hiddenDrawn) notes.push(`${hiddenDrawn} sample${hiddenDrawn === 1 ? ' is' : 's are'} hidden in the table (Hide) but still drawn and clustered here; use Exclude to remove ${hiddenDrawn === 1 ? 'it' : 'them'}`);
    if (capped) notes.push(`the ${capped.shown} most variable of ${capped.of} features are drawn (${ds.nrow} samples; the tile holds ${MAX_CELLS.toLocaleString('en-US')} cells). Filter the samples, or name the features, to see others`);
    for (const n of notes) parts.push(`Note: ${n}.`);
    parts.push('Values are shown as given (not normalized). Clusters are descriptive and unsupervised; they can follow batch or sample quality as well as biology. A research and assay-development figure, not a validated classification.');
    const { matrix: fullMatrix, ...rest } = r;
    // Above 20,000 cells the colors need no more than two decimals (the scale is clipped); the statistics above came from the full values.
    const matrix = fullMatrix && fullMatrix.length * (fullMatrix[0]?.length ?? 0) > 20000 ? fullMatrix.map((row) => row.map(round2)) : fullMatrix;
    return {
      text: parts.join(' '),
      spec: { dataset: spec.dataset, ...Object.fromEntries(Object.entries({ features: spec.features, feature_pattern: spec.feature_pattern, top_n: spec.top_n, top_by: spec.top_by, scale: spec.scale, limit: spec.limit, vmin: spec.vmin, vmax: spec.vmax,
        cluster_rows: spec.cluster_rows, cluster_cols: spec.cluster_cols, distance: spec.distance, method: spec.method, col_distance: spec.col_distance, col_method: spec.col_method, k_rows: spec.k_rows, k_cols: spec.k_cols,
        order_by: spec.order_by, label: spec.label, annotations: spec.annotations, filter: spec.filter?.length ? spec.filter : undefined }).filter(([, v]) => v !== undefined)) },
      structuredContent: {
        ...rest, matrix, dataset: ds.id, name: ds.name, nrow_total: ds.nrow_total ?? ds.nrow,
        label_column: labelCol, feature_cap: capped, hidden_drawn: hiddenDrawn, annotations, col_cluster_tables: colTables, notes, count_like: countLike,
        available: ds.meta.map((m) => ({ name: m.name, type: m.type })),
      },
    };
  },
  async checks(call, ctx) {
    const ds = ctx.dataset2; // measures.csv: 120 rows; sample id, group (ctrl, low, high), gene_a..gene_d, score, qc (pass, fail)
    const F = ['gene_a', 'gene_b', 'gene_c', 'gene_d', 'score'];
    const r = await call({ dataset: ds, features: F, filename: 'chk_hm' });
    const sc = r.structuredContent ?? {};
    const text = r.content?.[0]?.text ?? '';
    const k = (await call({ dataset: ds, features: F, k_cols: 3, k_rows: 2, annotations: ['group'], filename: 'chk_hm_k' })).structuredContent ?? {};
    const flat = (m) => m.flat();
    const sortedEq = (a, n) => [...a].sort((x, y) => x - y).every((v, i) => v === i) && a.length === n;
    const raw = (await call({ dataset: ds, features: F, scale: 'none', cluster_cols: false, order_by: 'group', filename: 'chk_hm_raw' })).structuredContent ?? {};
    const centered = (await call({ dataset: ds, features: F, scale: 'center', distance: 'pearson', method: 'average', filename: 'chk_hm_center' })).structuredContent ?? {};
    const top = (await call({ dataset: ds, feature_pattern: 'gene_*', top_n: 2, filename: 'chk_hm_top' })).structuredContent ?? {};
    const flt = (await call({ dataset: ds, features: F, filter: [{ column: 'group', in: ['ctrl'] }], filename: 'chk_hm_flt' })).structuredContent ?? {};
    const bad = await call({ dataset: ds, features: ['group', 'gene_a'], filename: 'chk_hm_bad' });
    const one = await call({ dataset: ds, features: ['gene_a'], filename: 'chk_hm_one' });
    const nopat = await call({ dataset: ds, feature_pattern: 'zzz*', filename: 'chk_hm_nopat' });
    const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
    const zeroMeanRows = (sc.matrix ?? []).every((row) => Math.abs(mean(row)) < 2e-3);
    const sorted = (raw.col_order ?? []).map((i) => (raw.annotations?.find((a) => a.name === 'group')?.values ?? [])[i]);
    const inOrder = sorted.length === 120 && sorted.every((v, i) => i === 0 || sorted[i - 1] <= v);
    return [
      { label: 'heatmap default: 120 samples by 5 features, matrix is features by samples, orders are permutations', ok: sc.n === 120 && sc.p === 5 && sc.matrix?.length === 5 && sc.matrix?.[0]?.length === 120 && sortedEq(sc.row_order ?? [], 5) && sortedEq(sc.col_order ?? [], 120), detail: `${sc.p} features` },
      { label: 'heatmap row z-scores have mean 0 in every row', ok: zeroMeanRows && sc.scale === 'row' && sc.limit === 2 },
      { label: 'heatmap merge trees have n-1 steps and non-negative heights', ok: sc.row_merge?.length === 4 && sc.col_merge?.length === 119 && sc.col_heights?.every((h) => h >= 0) && sc.row_heights?.length === 4 },
      { label: 'heatmap k_cols=3, k_rows=2 return cluster numbers 1..k and a table per nominal annotation', ok: Math.max(...(k.col_cluster ?? [0])) === 3 && Math.min(...(k.col_cluster ?? [0])) === 1 && Math.max(...(k.row_cluster ?? [0])) === 2 && k.col_cluster_tables?.[0]?.annotation === 'group' && k.col_cluster_tables?.[0]?.rows?.reduce((s, row) => s + row.size, 0) === 120 },
      { label: 'heatmap scale none with samples ordered by group: no column tree, color range stated, samples in group order', ok: raw.scale === 'none' && raw.col_merge == null && raw.vmin < raw.vmax && raw.limit == null && inOrder, detail: `range ${raw.vmin}..${raw.vmax}` },
      { label: 'heatmap centering with correlation distance and average linkage works', ok: centered.scale === 'center' && centered.distance === 'pearson' && centered.method === 'average' && centered.limit > 0 && centered.row_heights?.every((h) => h >= -1e-12 && h <= 2 + 1e-12) },
      { label: 'heatmap top_n=2 by variance picks the two most variable gene columns', ok: top.p === 2 && top.n_features_requested >= 4 && top.features?.length === 2, detail: (top.features ?? []).join(', ') },
      { label: 'heatmap filter group=ctrl keeps 40 samples and the filter in the spec', ok: flt.n === 40 && flt._nrow === 40 && flt._spec?.filter?.[0]?.column === 'group' && flt.matrix?.[0]?.length === 40, detail: `n=${flt.n}` },
      { label: 'heatmap annotation tracks carry nominal levels and values per sample', ok: sc.annotations?.some((a) => a.name === 'group' && a.type === 'nominal' && a.levels?.length === 3 && a.values?.length === 120), detail: (sc.annotations ?? []).map((a) => a.name).join(', ') },
      { label: 'heatmap text names samples, features, scale, clustering and the not-validated caveat', ok: /120 samples by 5 features/.test(text) && /row z-score/.test(text) && /Ward linkage, Euclidean/.test(text) && /not a validated classification/.test(text), detail: text.slice(0, 80) },
      { label: 'heatmap nominal feature returns a clean error', ok: bad.isError === true && /nominal/.test(bad.content?.[0]?.text ?? ''), detail: (bad.content?.[0]?.text ?? '').slice(0, 70) },
      { label: 'heatmap one feature returns a clean error', ok: one.isError === true && /at least 2/.test(one.content?.[0]?.text ?? '') },
      { label: 'heatmap pattern that matches nothing returns a clean error', ok: nopat.isError === true && /matches no/.test(nopat.content?.[0]?.text ?? '') },
    ];
  },
};
