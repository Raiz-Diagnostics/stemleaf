import { z } from 'zod';

const MAX_COLUMNS = 60;
const METHODS = ['ward', 'average', 'complete', 'single', 'centroid'];
const DISTANCES = ['euclidean', 'manhattan', 'correlation'];
const METHOD_LABEL = { ward: 'Ward', average: 'Average', complete: 'Complete', single: 'Single', centroid: 'Centroid' };

function pickColumns(ds, requested) {
  const continuous = ds.meta.filter((m) => m.type === 'continuous').map((m) => m.name);
  if (!requested?.length && continuous.length === 0) {
    throw new Error('this table has no continuous columns; Hierarchical Clustering needs at least 2 (columns are: ' + ds.names.join(', ') + ')');
  }
  const cols = requested?.length ? [...new Set(requested)] : continuous;
  for (const c of cols) {
    const m = ds.meta.find((x) => x.name === c);
    if (!m) throw new Error(`unknown column '${c}'; columns are: ${ds.names.join(', ')}`);
    if (m.type !== 'continuous') throw new Error(`column '${c}' is nominal; Hierarchical Clustering needs continuous columns`);
  }
  if (cols.length < 2) throw new Error('need at least 2 continuous columns (pass columns, or load a table with 2 or more numeric columns)');
  if (cols.length > MAX_COLUMNS) throw new Error(`at most ${MAX_COLUMNS} columns; got ${cols.length}`);
  return cols;
}

/** A nominal column whose values are all present and unique labels the leaves (the Label role); else row numbers. */
function labelColumn(ds, exclude) {
  for (const m of ds.meta) {
    if (m.type !== 'nominal' || exclude.includes(m.name)) continue;
    const v = ds.columns[m.name]; const seen = new Set(); let ok = v.length > 0;
    for (const x of v) { if (x == null || x === '') { ok = false; break; } const s = String(x); if (seen.has(s)) { ok = false; break; } seen.add(s); }
    if (ok) return m.name;
  }
  return null;
}

const sgn = (v) => (v >= 0 ? '+' : '-') + Math.abs(v).toFixed(1);
/** Columns where a cluster's standardized mean is far from the overall mean (|z| >= 0.5), strongest first. */
function standouts(meansZ, columns, j, max = 3) {
  const items = columns.map((c, i) => ({ c, z: meansZ[j][i] })).map((o, k) => ({ ...o, k })).filter((o) => Math.abs(o.z) >= 0.5).sort((a, b) => (Math.round(Math.abs(b.z) * 1e10) - Math.round(Math.abs(a.z) * 1e10)) || (a.k - b.k)).slice(0, max);
  return items.length ? items.map((o) => `${o.c} ${sgn(o.z)}`).join(', ') : 'no column more than 0.5 SD from the overall mean';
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
  name: 'hierarchical_cluster',
  title: 'Hierarchical Clustering',
  description: 'Hierarchical Clustering report for a loaded dataset: a dendrogram with a draggable cut line (the number of ' +
    'clusters changes live), distance graph, clustering history, cluster summary with means per column, a two-way clustering heat ' +
    'map and parallel coordinate plots. Pass columns (default: all continuous), method (ward default, average, complete, single, ' +
    'centroid), distance (euclidean default, manhattan, correlation = 1 - r), standardize (default true) and k (default 3). ' +
    'Rows are labeled by a nominal column with unique values when one exists, else row numbers. The text result gives method, ' +
    'distance, n, k, cluster sizes and the standout columns of each cluster. Call after load_table.',
  ext: '.slhc',
  mime: 'application/x-stemleaf-hc',
  ui: 'hierarchical_cluster.html',
  promptHint: 'Hierarchical clustering with a dendrogram you can cut: the hierarchical_cluster tool (dataset="ds_1", columns=["a","b","c"], k=3, filename="my_clusters").',
  contextNumbers: ['n', 'k'],
  input: {
    columns: z.array(z.string().max(80)).max(MAX_COLUMNS).optional().describe('Continuous columns to cluster on (Y, Columns); default: all continuous columns'),
    method: z.enum(METHODS).optional().describe('Linkage: ward (default, R ward.D2), average, complete, single or centroid'),
    distance: z.enum(DISTANCES).optional().describe('Distance between rows: euclidean (default), manhattan or correlation (1 - r)'),
    standardize: z.boolean().optional().describe('Standardize each column to mean 0, SD 1 before clustering (default true)'),
    k: z.number().int().min(1).max(50).optional().describe('Number of clusters to cut the tree into (default 3)'),
  },
  async run(spec, { ds, runR, columnsOf }) {
    const cols = pickColumns(ds, spec.columns);
    checkMulti(ds, cols, 'Clustering', 3, false);
    const method = spec.method ?? 'ward', distance = spec.distance ?? 'euclidean';
    const standardize = spec.standardize !== false;
    const kReq = spec.k ?? 3;
    const labelCol = labelColumn(ds, cols);
    const first = ds.columns[cols[0]];
    const labels = labelCol ? ds.columns[labelCol].map((v) => String(v)) : first.map((_, i) => String(i + 1));
    const r = await runR('hierarchical_cluster', columnsOf(ds, cols), { columns: cols, method, distance, standardize, k: kReq, labels });
    if (r.error) throw new Error(r.error);
    const sizes = [].concat(r.sizes);
    const k = r.k;
    const sizeText = sizes.join('/');
    const lines = sizes.map((s, j) => `Cluster ${j + 1} (n=${s}): ${standouts(r.means_z, r.columns, j)}.`);
    const rowsNote = ds.filtered ? `${ds.nrow} rows after the filter (of ${ds.nrow_total})` : `${ds.nrow}`;
    const text = `Hierarchical clustering (${METHOD_LABEL[method]} linkage, ${distance} distance, ${standardize ? 'standardized' : 'not standardized'}): n=${r.n} complete rows of ${rowsNote}, ` +
      `${cols.length} columns (${cols.join(', ')}). k=${k}, cluster sizes ${sizeText}. Standout columns are standardized cluster means (SD units).\n${lines.join('\n')}`;
    return {
      text,
      spec: { dataset: spec.dataset, columns: cols, method, distance, standardize, k, ...(spec.filter?.length ? { filter: spec.filter } : {}) },
      structuredContent: {
        dataset: ds.id, name: ds.name, nrow_total: ds.nrow, n: r.n, columns: [].concat(r.columns), method, distance, standardize, k,
        label_column: labelCol, labels: [].concat(r.labels), row_index: [].concat(r.row_index),
        merge: r.merge, heights: [].concat(r.heights), order: [].concat(r.order), cluster: [].concat(r.cluster), sizes,
        means_z: r.means_z, means_raw: r.means_raw, center: [].concat(r.center), scale: [].concat(r.scale),
        history: { clusters: [].concat(r.history.clusters), distance: [].concat(r.history.distance), leader: [].concat(r.history.leader), joiner: [].concat(r.history.joiner) },
        matrix: r.matrix, heat_rows: [].concat(r.heat_rows), heat_thinned: r.heat_thinned === true, height_scale: r.height_scale,
        available: ds.meta.map((m) => ({ name: m.name, type: m.type })),
      },
    };
  },
  async checks(call, ctx) {
    const ds = ctx.dataset2; // measures.csv: 120 rows, sample id, group, five numeric columns after gene_a..gene_d and score
    const r = await call({ dataset: ds, filename: 'chk_hc' });
    const sc = r.structuredContent ?? {};
    const sum = (a) => (a ?? []).reduce((s, x) => s + x, 0);
    const k5 = (await call({ dataset: ds, k: 5, filename: 'chk_hc_k5' })).structuredContent ?? {};
    const avg = (await call({ dataset: ds, method: 'average', filename: 'chk_hc_avg' })).structuredContent ?? {};
    const flt = (await call({ dataset: ds, filter: [{ column: 'group', in: ['ctrl'] }], filename: 'chk_hc_filter' })).structuredContent ?? {};
    const cor = (await call({ dataset: ds, method: 'average', distance: 'correlation', filename: 'chk_hc_cor' })).structuredContent ?? {};
    const raw = (await call({ dataset: ds, standardize: false, filename: 'chk_hc_raw' })).structuredContent ?? {};
    const bad = await call({ dataset: ds, columns: ['group', 'qc'], filename: 'chk_hc_bad' });
    const one = await call({ dataset: ds, columns: ['gene_a'], filename: 'chk_hc_one' });
    const text = r.content?.[0]?.text ?? '';
    // independent cut of the merge tree (hclust encoding) must reproduce R's cluster partition for k
    const cutPartition = (s, k) => {
      const n = s.n; const parent = Array.from({ length: n }, (_, i) => i); const find = (x) => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
      const rep = []; // a leaf of each formed cluster
      const leaf = (v) => (v < 0 ? -v - 1 : rep[v - 1]);
      for (let st = 0; st < n - 1; st++) { const a = leaf(s.merge[st][0]), b = leaf(s.merge[st][1]); rep[st] = a; if (st < n - k) parent[find(b)] = find(a); }
      return Array.from({ length: n }, (_, i) => find(i));
    };
    const samePartition = (s, k) => { const g = cutPartition(s, k); const map = new Map(); for (let i = 0; i < s.n; i++) { const key = g[i]; if (map.has(key) && map.get(key) !== s.cluster[i]) return false; map.set(key, s.cluster[i]); } return new Set(map.values()).size === new Set(map.keys()).size; };
    const orderSorted = [...(sc.order ?? [])].sort((a, b) => a - b);
    return [
      { label: 'hc default k=3: sizes sum to n and cover every row', ok: sc.n === 120 && sc.k === 3 && sc.sizes?.length === 3 && sum(sc.sizes) === 120 && sc.cluster?.length === 120, detail: `sizes ${sc.sizes?.join('/')}` },
      { label: 'hc k=5 is honored (five clusters, numbered 1 to 5, sizes sum to n)', ok: k5.k === 5 && k5.sizes?.length === 5 && sum(k5.sizes) === 120 && Math.max(...(k5.cluster ?? [0])) === 5 && Math.min(...(k5.cluster ?? [0])) === 1, detail: `sizes ${k5.sizes?.join('/')}` },
      { label: 'hc average linkage changes the heights (and says so in the result)', ok: avg.method === 'average' && Math.abs((avg.heights?.at(-1) ?? 0) - (sc.heights?.at(-1) ?? 0)) > 1e-6, detail: `${avg.heights?.at(-1)?.toFixed?.(3)} vs ${sc.heights?.at(-1)?.toFixed?.(3)}` },
      { label: 'hc filter group in [ctrl] gives n=40 and keeps the filter in the spec', ok: flt.n === 40 && flt._nrow === 40 && flt._nrow_total === 120 && flt.merge?.length === 39 && flt._spec?.filter?.[0]?.column === 'group', detail: `n=${flt.n}` },
      { label: 'hc correlation distance works (average linkage heights stay within 1 - r range 0 to 2)', ok: cor.distance === 'correlation' && Math.max(...(cor.heights ?? [9])) <= 2 + 1e-9 && Math.min(...(cor.heights ?? [-1])) >= -1e-9, detail: `max ${Math.max(...(cor.heights ?? [0])).toFixed(3)}` },
      { label: 'hc nominal-only columns return a clean error', ok: bad.isError === true && /nominal/.test(bad.content?.[0]?.text ?? ''), detail: (bad.content?.[0]?.text ?? '').slice(0, 70) },
      { label: 'hc a single column returns a clean error', ok: one.isError === true && /at least 2/.test(one.content?.[0]?.text ?? ''), detail: (one.content?.[0]?.text ?? '').slice(0, 70) },
      { label: 'hc standardize=false is reported and changes the heights', ok: raw.standardize === false && Math.abs((raw.heights?.at(-1) ?? 0) - (sc.heights?.at(-1) ?? 0)) > 1e-6 },
      { label: 'hc labels use the unique nominal column and the merge tree reproduces R clusters', ok: sc.label_column === 'sample' && sc.labels?.[0] === 'S001' && samePartition(sc, 3) && samePartition(k5, 5), detail: `label ${sc.label_column}` },
      { label: 'hc dendrogram order is a permutation and the matrix is one z-score row per leaf', ok: orderSorted.length === 120 && orderSorted.every((v, i) => v === i) && sc.matrix?.length === 120 && sc.matrix?.[0]?.length === sc.columns?.length && sc.means_z?.length === 3, detail: `cols ${sc.columns?.length}` },
      { label: 'hc history has n-1 merges, the last at k=1, and distances do not decrease for Ward', ok: sc.history?.distance?.length === 119 && sc.history?.clusters?.at(-1) === 1 && sc.history?.clusters?.[0] === 119 && sc.heights.every((h, i) => i === 0 || h >= sc.heights[i - 1] - 1e-9) },
      { label: 'hc text names method, distance, n, k, sizes and one line per cluster', ok: /Ward linkage, euclidean distance/.test(text) && /n=120/.test(text) && /k=3/.test(text) && (text.match(/Cluster \d \(n=\d+\)/g) ?? []).length === 3, detail: text.slice(0, 70) },
    ];
  },
};
