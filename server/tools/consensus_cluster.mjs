import { z } from 'zod';

const MAX_SAMPLES = 300, MAX_FEATURES = 5000, MAX_RESAMPLES = 500, MAX_K = 12;
const TECHNICAL = /(batch|site|run|plate|lane|operator|center|centre|date|chip|slide|extraction|kit|lot)/i;
const sig = (v, d = 3) => (v == null || Number.isNaN(v) ? 'NA' : Number(Number(v).toPrecision(d)).toString());
const pTxt = (p) => (p == null ? 'NA' : p < 0.0001 ? '<.0001' : p.toFixed(4));
const LINKAGE_LABEL = { average: 'average', complete: 'complete', ward: 'Ward', single: 'single' };

/** A prefix ('gene_') or a simple glob ('gene_0*', 'x?_*') over column names. */
function patternTest(pat) {
  if (!/[*?]/.test(pat)) return (name) => name.startsWith(pat);
  const re = new RegExp('^' + pat.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$');
  return (name) => re.test(name);
}

function pickFeatures(ds, spec, exclude) {
  const cont = ds.meta.filter((m) => m.type === 'continuous' && !exclude.has(m.name)).map((m) => m.name);
  let cols;
  if (spec.features?.length && spec.feature_pattern) throw new Error('give features or feature_pattern, not both');
  if (spec.features?.length) {
    cols = [...new Set(spec.features)];
    for (const c of cols) {
      const m = ds.meta.find((x) => x.name === c);
      if (!m) throw new Error(`unknown column '${c}'; columns are: ${ds.names.slice(0, 40).join(', ')}${ds.names.length > 40 ? ', ...' : ''}`);
      if (m.type !== 'continuous') throw new Error(`column '${c}' is nominal; Consensus Clustering needs continuous feature columns`);
    }
  } else if (spec.feature_pattern) {
    const test = patternTest(spec.feature_pattern);
    cols = cont.filter(test);
    if (!cols.length) throw new Error(`feature_pattern '${spec.feature_pattern}' matches no continuous column`);
  } else cols = cont;
  if (cols.length < 3) throw new Error(`need at least 3 continuous feature columns; found ${cols.length}${cols.length ? ` (${cols.join(', ')})` : ''}. Samples go in rows and one continuous column per feature; transpose a features-by-samples table with the matrix tools first.`);
  if (cols.length > MAX_FEATURES) throw new Error(`at most ${MAX_FEATURES} feature columns; got ${cols.length}. Filter to the most variable or the expressed features with the matrix tools first, or set top_features.`);
  return cols;
}

/** A nominal column whose values are all present and unique labels the samples; else row numbers. */
function labelColumn(ds, exclude) {
  for (const m of ds.meta) {
    if (m.type !== 'nominal' || exclude.has(m.name)) continue;
    const v = ds.columns[m.name]; const seen = new Set(); let ok = v.length > 0;
    for (const x of v) { if (x == null || x === '') { ok = false; break; } const s = String(x); if (seen.has(s)) { ok = false; break; } seen.add(s); }
    if (ok) return m.name;
  }
  return null;
}

/** The advice lines: fixed, documented rules; they never change anything. Computed from the op's result. */
function adviceFor(r) {
  const lines = [];
  const ki = r.recommended_k - 2, pk = r.per_k[ki], K = r.recommended_k;
  const list = r.ks.map((k, i) => `k=${k}: ${sig(r.pac[i], 3)}`).join(', ');
  lines.push({ level: 'note', text: `Recommended k = ${K}: the smallest PAC (the share of sample pairs whose consensus lies strictly between ${sig(r.pac_low)} and ${sig(r.pac_high)}; ties go to the smaller k). PAC by k: ${list}. This is a suggestion; nothing was applied. The recommended k depends on the clustering method and on the ambiguity bounds, so it is not the right k in any absolute sense.` });
  if (pk.pac > 0.25) lines.push({ level: 'caution', text: `PAC at k = ${K} is ${sig(pk.pac, 3)}, above 0.25 (a convention of this tool, not a published cutoff). Many pairs of samples are together in only some resamples, so the groups are not stable; treat k = ${K} as tentative.` });
  else lines.push({ level: 'ok', text: `PAC at k = ${K} is ${sig(pk.pac, 3)}: most sample pairs are either almost always or almost never clustered together.` });
  if (K === 2) lines.push({ level: 'note', text: 'k = 2 is the smallest value tried. PAC can favor it when there is little structure, so look at the consensus map for k = 3 and the cluster consensus before reading two groups into the data.' });
  const minSize = Math.min(...pk.sizes);
  if (minSize < 3 || minSize < 0.05 * r.n) lines.push({ level: 'caution', text: `At k = ${K} the smallest cluster has ${minSize} sample${minSize === 1 ? '' : 's'}. A cluster that small is often a few outlying samples, not a group.` });
  const own = pk.cluster.map((c, i) => pk.item_consensus[i][c - 1]);
  const weak = own.filter((v) => v != null && v < 0.5).length;
  if (weak > 0) lines.push({ level: 'note', text: `${weak} of ${r.n} samples have an item consensus below 0.5 with their own cluster at k = ${K}; their assignment is unstable (select them from the item consensus table).` });
  if (r.never_drawn > 0) lines.push({ level: 'caution', text: `${r.never_drawn} of ${r.pairs} sample pairs were never drawn together, so their consensus is set to 0; raise resamples.` });
  if (r.count_like) lines.push({ level: 'caution', text: 'The values look like raw counts (nonnegative whole numbers with a maximum of 50 or more). Distances on raw counts are dominated by the highest-count features; normalize and log-transform with the matrix tools first.' });
  for (const c of r.compare || []) {
    const o = c.per_k[ki];
    if (o.p_chisq == null) { lines.push({ level: 'note', text: `${c.name} has fewer than 2 levels among the samples, so it cannot be compared.` }); continue; }
    const strong = o.p_chisq < 0.01;
    if (TECHNICAL.test(c.name) && strong) lines.push({ level: 'caution', text: `The clusters at k = ${K} are associated with ${c.name} (adjusted Rand index ${sig(o.ari, 3)}, chi-square p ${pTxt(o.p_chisq)}). If ${c.name} is a technical factor, the structure may reflect it more than biology; adjust or balance before reading the groups.` });
    else lines.push({ level: 'note', text: `Clusters at k = ${K} against ${c.name}: adjusted Rand index ${sig(o.ari, 3)}, chi-square p ${pTxt(o.p_chisq)}${o.small_expected > 0.2 ? ' (more than 20% of cells have an expected count below 5, so read the p value loosely)' : ''}.` });
  }
  if (r.dropped_constant?.length) lines.push({ level: 'note', text: `${r.dropped_constant.length} constant feature${r.dropped_constant.length === 1 ? ' was' : 's were'} dropped: ${r.dropped_constant.slice(0, 5).join(', ')}${r.dropped_constant.length > 5 ? ', ...' : ''}.` });
  if (r.n < r.n_rows) lines.push({ level: 'note', text: `${r.n_rows - r.n} of ${r.n_rows} rows were left out because of a missing value in a chosen feature.` });
  return lines;
}

function reportText(r, spec, ds) {
  const K = r.recommended_k, ki = K - 2, pk = r.per_k[ki];
  const algo = r.algorithm === 'hc' ? `hierarchical, ${LINKAGE_LABEL[r.linkage]} linkage, ${r.distance} distance` : `k-means (Lloyd, ${r.starts} start${r.starts === 1 ? '' : 's'}, 100 iterations at most)`;
  const parts = [];
  parts.push(`Consensus clustering of ${r.n} samples on ${r.p} features (${r.scale === 'zscore' ? 'z-scored' : r.scale === 'center' ? 'centered' : 'unscaled'}${r.top_applied ? `, the ${r.p} of highest variance` : ''}): ${r.resamples} resamples of ${r.subsample} samples (${Math.round(100 * r.item_fraction)}%)${r.features_per_resample < r.p ? ` and ${r.features_per_resample} features` : ''}, ${algo}, k = 2 to ${r.k_max}, seed ${r.seed}.`);
  parts.push(`PAC (consensus strictly between ${sig(r.pac_low)} and ${sig(r.pac_high)}) by k: ${r.ks.map((k, i) => `${k}: ${sig(r.pac[i], 3)}`).join(', ')}. Area under the consensus CDF: ${r.ks.map((k, i) => `${k}: ${sig(r.area[i], 3)}`).join(', ')}; relative change: ${r.ks.map((k, i) => `${k}: ${r.delta_area[i] == null ? 'NA' : sig(r.delta_area[i], 3)}`).join(', ')}.`);
  parts.push(`Recommended k = ${K} (smallest PAC; a suggestion, not applied; it depends on the clustering method and on the ambiguity bounds ${sig(r.pac_low)} and ${sig(r.pac_high)}, so it is not a single right answer). Cluster sizes at k = ${K}: ${pk.sizes.join('/')}; mean silhouette on 1 - consensus ${sig(pk.silhouette_mean, 3)}.`);
  for (const c of r.compare || []) {
    const o = c.per_k[ki];
    if (o.p_chisq == null) { parts.push(`${c.name}: fewer than 2 levels.`); continue; }
    parts.push(`Against ${c.name} (${c.levels.length} levels, n ${c.n}) at k = ${K}: adjusted Rand index ${sig(o.ari, 3)}, chi-square ${sig(o.chisq, 4)} on ${o.df} df, p ${pTxt(o.p_chisq)}${o.p_fisher != null ? `, Fisher exact p ${pTxt(o.p_fisher)}` : ''}.`);
  }
  for (const a of adviceFor(r).filter((l) => l.level === 'caution')) parts.push(`Caution: ${a.text}`);
  parts.push('Method: resampling consensus clustering (Monti et al. 2003, Machine Learning 52: 91-118); PAC (Senbabaoglu, Michailidis and Li 2014, Sci Rep 4: 6207). Research tool; the groups are descriptive, not a validated classification.');
  return parts.join(' ');
}

// check-standalone.mjs: its own table (40 samples in two groups, 12 features) and the filter for the in-document rerun
function standaloneCsv() {
  let s = 20261110; const u = () => { s |= 0; s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const nrm = () => { const a = u() || 1e-12, b = u(); return Math.sqrt(-2 * Math.log(a)) * Math.cos(2 * Math.PI * b); };
  const head = ['sample', 'class', 'batch'].concat(Array.from({ length: 12 }, (_, g) => `g${g + 1}`));
  const rows = [head.join(',')];
  for (let i = 0; i < 40; i++) {
    const cls = i % 5 < 2 ? 'A' : 'B';
    rows.push([`S${i + 1}`, cls, i % 2 ? 'b1' : 'b2', ...Array.from({ length: 12 }, (_, g) => (8 + nrm() + (g < 6 && cls === 'B' ? 2.2 : 0)).toFixed(2))].join(','));
  }
  return rows.join('\n');
}

export default {
  name: 'consensus_cluster',
  title: 'Consensus Clustering',
  description: 'Consensus clustering for class discovery: are there stable groups of samples without using the labels? The table has samples in rows and one continuous column per feature ' +
    '(features = a list, or feature_pattern = a prefix or simple glob such as "gene_*"; default every continuous column; at most 5,000 features and 300 samples; filter or take the top_features by variance first with the matrix tools for larger tables). ' +
    'For each of `resamples` runs (default 100, 10 to 500) a seeded generator draws item_fraction of the samples (default 0.8) and optionally feature_fraction of the features, clusters them (algorithm hc with linkage average, complete, ward or single and distance euclidean or correlation; or kmeans, Lloyd with `starts` seeded starts, 100 iterations at most, ties to the lowest cluster number), ' +
    'and the consensus matrix is the fraction of runs in which two samples were clustered together when both were drawn. k runs from 2 to k_max (default 6, at most 12). The final clusters at each k come from average-linkage hierarchical clustering of 1 - consensus. ' +
    'Output per k: the consensus heat map ordered by the final clustering, the empirical CDF of the consensus values, the area under it and its relative change, PAC (the share of pairs with consensus between pac_low and pac_high, default 0.1 and 0.9), cluster and item consensus and silhouette widths. ' +
    'The recommended k is the one with the smallest PAC (ties to the smaller k); it is advice only and the frame never applies it silently. The recommended k depends on the clustering method (algorithm, linkage, distance, scaling) and on the ambiguity bounds pac_low and pac_high, so it is not a property of the data alone and no k should be read as the right one; compare the choices, and the map and cluster consensus at neighboring k, before settling. `compare` lists nominal columns (known class, batch, site) to read the clusters against: contingency table, adjusted Rand index, chi-square test (Fisher exact for 2 by 2). ' +
    'Features are scaled once before resampling (scale zscore default, center or none), samples with a missing feature value are dropped, constant features are dropped, and values are taken as given (the report warns when they look like raw counts). Labels are never used by the clustering. ' +
    'Selecting samples (a block of the consensus map, a cluster) selects them in the Rows panel; the chosen k can be written back as row colors or as a new nominal column ("Add cluster column", through set_column; it needs the live tile, a saved document cannot change a table). Cost is bounded: the report states samples, features, resamples and k_max, and a run estimated above the cost limit is refused with a message. ' +
    'Methods: Monti, Tamayo, Mesirov and Golub 2003, Machine Learning 52: 91-118 (consensus clustering); Senbabaoglu, Michailidis and Li 2014, Sci Rep 4: 6207 (PAC). A research tool: groups are descriptive and are not a validated classification. Call after load_table on a samples-in-rows table.',
  ext: '.slcc',
  mime: 'application/x-stemleaf-consensus',
  ui: 'consensus_cluster.html',
  promptHint: 'Consensus clustering of samples: the consensus_cluster tool (dataset="ds_1", compare=["class","batch"], k_max=6, resamples=100, seed=1234, filename="consensus").',
  contextNumbers: ['n', 'recommended_k'],
  standalone: {
    args: { compare: ['class', 'batch'], k_max: 4, resamples: 20, seed: 5 },
    csv: standaloneCsv(),
    filter: [{ column: 'batch', in: ['b1'] }],
    n: (sc) => sc.n,
  },
  input: {
    features: z.array(z.string().max(80)).max(5000).optional().describe('Feature columns (continuous); default: every continuous column that is not a compare column'),
    feature_pattern: z.string().max(80).optional().describe('Feature columns by prefix ("gene_") or simple glob ("gene_0*", "ENSG*"); not together with features'),
    compare: z.array(z.string().max(80)).max(6).optional().describe('Nominal columns to read the clusters against (known class, batch, site)'),
    k_max: z.number().int().min(2).max(MAX_K).optional().describe('Largest number of clusters tried (default 6, at most 12)'),
    resamples: z.number().int().min(10).max(MAX_RESAMPLES).optional().describe('Number of resampled clusterings (default 100, 10 to 500)'),
    item_fraction: z.number().min(0.5).max(0.95).optional().describe('Fraction of samples drawn in each resample (default 0.8)'),
    feature_fraction: z.number().min(0.1).max(1).optional().describe('Fraction of features drawn in each resample (default 1, all)'),
    algorithm: z.enum(['hc', 'kmeans']).optional().describe('Clustering of each resample: hc (hierarchical, default) or kmeans (Lloyd, seeded starts, Euclidean)'),
    linkage: z.enum(['average', 'complete', 'ward', 'single']).optional().describe('Linkage for hc (default average)'),
    distance: z.enum(['euclidean', 'correlation']).optional().describe('Distance for hc: euclidean (default) or correlation (1 - Pearson r between samples)'),
    scale: z.enum(['zscore', 'center', 'none']).optional().describe('Scaling of each feature once, before resampling: zscore (default), center or none'),
    starts: z.number().int().min(1).max(10).optional().describe('Seeded starts per k-means run (default 3)'),
    seed: z.number().int().min(0).max(2147483647).optional().describe('Seed of the mulberry32 generator (default 1234); the same seed reproduces the numbers'),
    top_features: z.number().int().min(3).optional().describe('Keep only this many features of largest variance (chosen once, without the labels)'),
    pac_low: z.number().min(0).max(1).optional().describe('Lower edge of the ambiguous consensus zone for PAC (default 0.1)'),
    pac_high: z.number().min(0).max(1).optional().describe('Upper edge of the ambiguous consensus zone for PAC (default 0.9)'),
    k: z.number().int().min(2).max(MAX_K).optional().describe('The k the tile shows first (default: the recommended k); the report covers every k'),
  },
  async run(spec, { ds, runR, columnsOf }) {
    const compare = [...new Set(spec.compare ?? [])];
    for (const c of compare) {
      const m = ds.meta.find((x) => x.name === c);
      if (!m) throw new Error(`unknown column '${c}'; columns are: ${ds.names.slice(0, 40).join(', ')}${ds.names.length > 40 ? ', ...' : ''}`);
      if (m.type !== 'nominal') throw new Error(`column '${c}' is continuous; compare needs a nominal column (set its type to nominal with column_info)`);
    }
    const exclude = new Set(compare);
    const features = pickFeatures(ds, spec, exclude);
    if (compare.some((c) => features.includes(c))) throw new Error('a compare column cannot also be a feature');
    const labelCol = labelColumn(ds, exclude);
    const labels = labelCol ? ds.columns[labelCol].map((v) => String(v)) : ds.columns[features[0]].map((_, i) => String(i + 1));
    const opArgs = {
      columns: features, compare, labels, k_max: spec.k_max, resamples: spec.resamples, item_fraction: spec.item_fraction, feature_fraction: spec.feature_fraction,
      algorithm: spec.algorithm, linkage: spec.linkage, distance: spec.distance, scale: spec.scale, starts: spec.starts, seed: spec.seed,
      top_features: spec.top_features, pac_low: spec.pac_low, pac_high: spec.pac_high,
    };
    for (const k of Object.keys(opArgs)) if (opArgs[k] === undefined) delete opArgs[k];
    const r = await runR('consensus_cluster', columnsOf(ds, [...features, ...compare]), opArgs);
    if (r.error) throw new Error(r.error);
    const keep = (a) => [].concat(a);
    const sc = {
      dataset: ds.id, name: ds.name, nrow_total: ds.nrow_total ?? ds.nrow, n: r.n, n_rows: r.n_rows, p: r.p, p_given: r.p_given,
      dropped_constant: keep(r.dropped_constant), top_applied: r.top_applied, count_like: r.count_like,
      label_column: labelCol, labels: keep(r.labels), row_index: keep(r.row_index),
      algorithm: r.algorithm, linkage: r.linkage, distance: r.distance, scale: r.scale, resamples: r.resamples, item_fraction: r.item_fraction,
      feature_fraction: r.feature_fraction, k_max: r.k_max, starts: r.starts, seed: r.seed, subsample: r.subsample, features_per_resample: r.features_per_resample,
      pac_low: r.pac_low, pac_high: r.pac_high, ks: keep(r.ks), pairs: r.pairs, never_drawn: r.never_drawn, draws: keep(r.draws),
      per_k: r.per_k.map((o) => ({ ...o, co: keep(o.co), order: keep(o.order), cluster: keep(o.cluster), sizes: keep(o.sizes), cdf: keep(o.cdf), cluster_consensus: keep(o.cluster_consensus), silhouette: keep(o.silhouette), silhouette_cluster: keep(o.silhouette_cluster) })),
      recommended_k: r.recommended_k, pac: keep(r.pac), area: keep(r.area), delta_area: keep(r.delta_area),
      compare: r.compare.map((c) => ({ ...c, levels: keep(c.levels) })), work: r.work,
      available: ds.meta.map((m) => ({ name: m.name, type: m.type })), limits: { samples: MAX_SAMPLES, features: MAX_FEATURES, resamples: MAX_RESAMPLES, k_max: MAX_K },
    };
    sc.advice = adviceFor(sc);
    const specOut = {
      dataset: spec.dataset, compare, k_max: r.k_max, resamples: r.resamples, item_fraction: r.item_fraction, feature_fraction: r.feature_fraction, algorithm: r.algorithm,
      linkage: r.linkage, distance: r.distance, scale: r.scale, starts: r.starts, seed: r.seed, pac_low: r.pac_low, pac_high: r.pac_high, k: spec.k ?? r.recommended_k,
      ...(spec.top_features ? { top_features: spec.top_features } : {}), ...(spec.features?.length ? { features: spec.features } : {}),
      ...(spec.feature_pattern ? { feature_pattern: spec.feature_pattern } : {}), ...(spec.filter?.length ? { filter: spec.filter } : {}),
    };
    return { text: reportText(sc, spec, ds), spec: specOut, structuredContent: sc };
  },
  async checks(call, ctx) {
    const { readFileSync } = await import('node:fs');
    const { dirname, join } = await import('node:path');
    // check.mjs sits in server/; no import.meta here because the module is also embedded in saved documents
    const csv = readFileSync(join(dirname(process.argv[1] || 'check.mjs'), 'testdata', 'consensus_demo.csv'), 'utf8');
    const t = await ctx.loadTable(csv, 'consensus_demo');
    const id = t.id;
    const out = [];
    const r = await call({ dataset: id, compare: ['class', 'batch'], filename: 'chk_cc' });
    const sc = r.structuredContent ?? {}; const text = r.content?.[0]?.text ?? '';
    const k3 = sc.per_k?.[1];
    // the table's own consistency, recomputed here from the packed counts: consensus = co / draws on the upper triangle
    const n = sc.n ?? 0; const N = (n * (n - 1)) / 2;
    const vals = (k) => (sc.per_k?.[k - 2]?.co ?? []).map((c, i) => (sc.draws[i] > 0 ? c / sc.draws[i] : 0));
    const pacOf = (k) => vals(k).filter((v) => v > sc.pac_low && v < sc.pac_high).length / N;
    const areaOf = (k) => 1 - vals(k).reduce((s, v) => s + v, 0) / N;
    const ari = (tab) => { const c2 = (x) => (x * (x - 1)) / 2; let nn = 0, sij = 0; const rs = tab.map((rw) => rw.reduce((s, x) => s + x, 0)), cs = tab[0].map((_, j) => tab.reduce((s, rw) => s + rw[j], 0)); for (const rw of tab) for (const x of rw) { nn += x; sij += c2(x); } const sa = rs.reduce((s, x) => s + c2(x), 0), sb = cs.reduce((s, x) => s + c2(x), 0); const e = (sa * sb) / c2(nn); return (sij - e) / ((sa + sb) / 2 - e); };
    const cls = sc.compare?.[0], bat = sc.compare?.[1];
    out.push({ label: 'consensus demo: 80 samples, 120 features, 100 resamples of 64, k 2 to 6, and the recommended k is 3', ok: sc.n === 80 && sc.p === 120 && sc.resamples === 100 && sc.subsample === 64 && sc.ks?.length === 5 && sc.recommended_k === 3, detail: `n ${sc.n}, p ${sc.p}, k ${sc.recommended_k}` });
    out.push({ label: 'consensus demo: PAC is smallest at k = 3 (R: 0.0832 against 0.272 at k = 2)', ok: sc.pac?.[1] < 0.09 && sc.pac?.[1] > 0.08 && sc.pac?.[0] > 0.27 && sc.pac?.[1] === Math.min(...(sc.pac ?? [9])), detail: `pac ${sc.pac?.map((v) => v.toFixed(3)).join(' ')}` });
    out.push({ label: 'consensus demo: the three true groups (36, 28, 16) are recovered exactly, adjusted Rand index 1, class table has one nonzero cell per row', ok: JSON.stringify([...(k3?.sizes ?? [])].sort((a, b) => a - b)) === '[16,28,36]' && cls?.name === 'class' && cls.per_k[1].ari === 1 && cls.per_k[1].table.every((rw) => rw.filter((x) => x > 0).length === 1) && cls.per_k[1].p_chisq < 1e-20, detail: `sizes ${k3?.sizes?.join('/')}, ARI ${cls?.per_k?.[1]?.ari}` });
    out.push({ label: 'consensus demo: the batch column (random) is not associated with the clusters (ARI near 0, p above 0.05)', ok: Math.abs(bat?.per_k?.[1]?.ari) < 0.05 && bat.per_k[1].p_chisq > 0.05, detail: `ARI ${bat?.per_k?.[1]?.ari}, p ${bat?.per_k?.[1]?.p_chisq}` });
    out.push({ label: 'consensus PAC, area and the ARI recomputed from the packed counts and the table equal the reported ones', ok: [2, 3, 4, 5, 6].every((k) => Math.abs(pacOf(k) - sc.pac[k - 2]) < 1e-12 && Math.abs(areaOf(k) - sc.area[k - 2]) < 1e-12) && Math.abs(ari(cls.per_k[1].table) - cls.per_k[1].ari) < 1e-12 });
    out.push({ label: 'consensus CDF ends at 1, never decreases, and the item consensus of a sample with its own cluster is the average of its row', ok: k3?.cdf?.length === 101 && k3.cdf[100] === 1 && k3.cdf.every((v, i) => i === 0 || v >= k3.cdf[i - 1]) && k3.item_consensus.length === 80 && k3.cluster.every((c, i) => k3.item_consensus[i][c - 1] > 0.5) });
    out.push({ label: 'consensus each cluster is a block: samples never drawn together are counted, and every pair was drawn together at least once', ok: sc.never_drawn === 0 && sc.draws.length === N && sc.draws.every((d) => d >= 20 && d <= 100) && sc.draws.reduce((s, d) => s + d, 0) > 0 });
    out.push({ label: 'consensus silhouette at k = 3 is high (above 0.8) and the dendrogram order is a permutation of the samples', ok: k3?.silhouette_mean > 0.8 && [...(k3?.order ?? [])].sort((a, b) => a - b).every((v, i) => v === i) && k3.order.length === 80, detail: `silhouette ${k3?.silhouette_mean?.toFixed?.(3)}` });
    out.push({ label: 'consensus text names the method, the sizes, the recommended k and the adjusted Rand index', ok: /Consensus clustering of 80 samples on 120 features/.test(text) && /Recommended k = 3/.test(text) && /adjusted Rand index 1/.test(text) && /Monti/.test(text), detail: text.slice(0, 80) });
    out.push({ label: 'consensus advice: a note recommending k = 3 and an ok line on PAC; nothing applied', ok: sc.advice?.[0]?.level === 'note' && /Recommended k = 3/.test(sc.advice[0].text) && sc.advice.some((a) => a.level === 'ok') && !sc.advice.some((a) => a.level === 'caution') });
    const again = (await call({ dataset: id, compare: ['class'], filename: 'chk_cc' })).structuredContent ?? {};
    const other = (await call({ dataset: id, compare: ['class'], seed: 99, filename: 'chk_cc' })).structuredContent ?? {};
    out.push({ label: 'consensus the same seed reproduces every number; another seed changes the draws', ok: JSON.stringify(again.pac) === JSON.stringify(sc.pac) && JSON.stringify(again.draws) === JSON.stringify(sc.draws) && JSON.stringify(other.draws) !== JSON.stringify(sc.draws) && other.recommended_k === 3 });
    const km = (await call({ dataset: id, compare: ['class'], algorithm: 'kmeans', starts: 2, k_max: 4, resamples: 30, filename: 'chk_cc_km' })).structuredContent ?? {};
    out.push({ label: 'consensus k-means path runs, reports its starts and still places the class groups in the clusters at k = 3', ok: km.algorithm === 'kmeans' && km.starts === 2 && km.per_k?.length === 3 && km.compare?.[0]?.per_k?.[1]?.ari > 0.5, detail: `ARI ${km.compare?.[0]?.per_k?.[1]?.ari?.toFixed?.(3)}` });
    const flt = (await call({ dataset: id, compare: ['class'], filter: [{ column: 'class', in: ['A', 'B'] }], k_max: 4, resamples: 20, filename: 'chk_cc_f' })).structuredContent ?? {};
    out.push({ label: 'consensus filter class in [A, B] keeps 64 samples, the recommended k is 2, the filter stays in the spec', ok: flt.n === 64 && flt._nrow === 64 && flt._nrow_total === 80 && flt._spec?.filter?.[0]?.column === 'class' && flt.recommended_k === 2 && flt.row_index?.length === 64, detail: `n ${flt.n}, k ${flt.recommended_k}` });
    const pat = (await call({ dataset: id, feature_pattern: 'gene_0*', k_max: 3, resamples: 10, filename: 'chk_cc_p' })).structuredContent ?? {};
    const top = (await call({ dataset: id, top_features: 40, compare: ['class'], k_max: 4, resamples: 20, filename: 'chk_cc_t' })).structuredContent ?? {};
    out.push({ label: 'consensus feature_pattern gene_0* picks the 99 matching columns; top_features 40 keeps 40 of highest variance and says so', ok: pat.p === 99 && top.p === 40 && top.top_applied === true && /highest variance/.test(top._call !== undefined ? (await call({ dataset: id, top_features: 40, k_max: 3, resamples: 10, filename: 'chk_cc_t2' })).content?.[0]?.text ?? '' : ''), detail: `p ${pat.p}, ${top.p}` });
    const bad = async (args) => { const x = await call({ dataset: id, filename: 'chk_cc_bad', ...args }); return { err: x.isError === true, msg: x.content?.[0]?.text ?? '' }; };
    const e1 = await bad({ compare: ['gene_001'] }), e2 = await bad({ features: ['gene_001', 'class', 'gene_002'] }), e3 = await bad({ features: ['gene_001', 'gene_002'] }), e4 = await bad({ k_max: 40 }), e5 = await bad({ feature_pattern: 'zzz*' }), e6 = await bad({ features: ['gene_001', 'gene_002', 'gene_003'], feature_pattern: 'gene_*' });
    out.push({ label: 'consensus clean errors: continuous compare column, nominal feature, fewer than 3 features, k_max beyond the limit, empty pattern, features with pattern', ok: e1.err && /continuous; compare needs a nominal/.test(e1.msg) && e2.err && /nominal; Consensus Clustering needs continuous/.test(e2.msg) && e3.err && /at least 3/.test(e3.msg) && e4.err && e5.err && /matches no continuous column/.test(e5.msg) && e6.err && /not both/.test(e6.msg), detail: [e1, e2, e3, e4, e5, e6].map((e) => e.msg.slice(0, 40)).join(' | ') });
    const big = await bad({ algorithm: 'kmeans', resamples: 500, k_max: 12, starts: 10 });
    out.push({ label: 'consensus a run above the cost limit is refused with the sizes and what to lower', ok: big.err && /too large/.test(big.msg) && /80 samples, 120 features, 500 resamples, k_max 12, 10 starts/.test(big.msg) && /top_features/.test(big.msg), detail: big.msg.slice(0, 120) });
    const sml = await bad({ filter: [{ column: 'class', in: ['C'] }], k_max: 3, resamples: 10 });
    out.push({ label: 'consensus 16 samples is enough to run; fewer than 10 gives a clean error naming the count', ok: !sml.err, detail: sml.msg.slice(0, 60) });
    const tiny = await bad({ filter: [{ rows: [0, 1, 2, 3, 4, 5] }], k_max: 3, resamples: 10 });
    out.push({ label: 'consensus fewer than 10 samples is a clean error', ok: tiny.err && /at least 10 samples/.test(tiny.msg), detail: tiny.msg.slice(0, 80) });
    return out;
  },
};
