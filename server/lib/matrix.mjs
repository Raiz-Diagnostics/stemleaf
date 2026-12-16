// Matrix tools for omics tables (feature by sample): the numerics, the profile rules and the step chain.
// Pure functions, no server, no R; plain/matrix.mjs registers the tools and r/matrix-reference.mjs checks every method
// against R. A matrix here is { nrow, ncol, cols } with cols[j] a Float64Array of the feature values of sample j and
// NaN for a missing value.
//
// What was and was not checked: TMM, median-ratio size factors, upper-quartile scaling and quantile normalization follow the published
// definitions of the methods below. Quantile normalization was compared with limma::normalizeQuantiles. The TMM, median-ratio and log-CPM
// steps have NOT yet been compared with the edgeR and DESeq2 packages themselves: they were compared only with an independent base-R
// implementation of the definitions (r/matrix-reference.mjs). The default prior count of log_cpm is 0.5; the default of current edgeR is 2.
// Citations are listed in docs/citations.md (verified there).
//
// Methods and sources:
//   cpm, log_cpm       edgeR::cpm, R/cpm.R (read 2026-11-09, edgeR devel). The prior count scaled by library size, added to the
//                      counts, and the library size plus twice the scaled prior, is the formula of cpm.default in older edgeR
//                      releases; the current code is in C++ (not read), so the exact log formula is [UNVERIFIED].
//   tmm                Robinson MD, Oshlack A (2010) Genome Biology 11:R25; edgeR R/calcNormFactors.R (.calcFactorTMM,
//                      reference column rule, factors rescaled to multiply to one) read 2026-11-09.
//   upper_quartile     Bullard JH, Purdom E, Hansen KD, Dudoit S (2010) BMC Bioinformatics 11:94; edgeR .calcFactorQuantile (read).
//   median_ratio       Anders S, Huber W (2010) Genome Biology 11:R106; DESeq2 R/core.R estimateSizeFactorsForMatrix (read).
//   quantile           Bolstad BM, Irizarry RA, Astrand M, Speed TP (2003) Bioinformatics 19:185-193; limma::normalizeQuantiles (source printed
//                      from the installed limma 3.66.0), ties = TRUE.
//   zscore_rows, center_rows, impute, filter: ordinary definitions, stated in the tool descriptions.

export const MAX_CELLS = 5_000_000;
const MAX_ROWS = 200_000;

// ------------------------------------------------------------------------------------------------ small numerics
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
export function median(a) { // a: array of finite numbers (copied)
  const n = a.length; if (!n) return NaN;
  const s = Float64Array.from(a).sort(); const h = n >> 1;
  return n % 2 ? s[h] : (s[h - 1] + s[h]) / 2;
}
/** R quantile type 7 on an array (copied). */
export function quantile7(a, p) {
  const n = a.length; if (!n) return NaN;
  const s = Float64Array.from(a).sort(); const h = (n - 1) * p; const lo = Math.floor(h);
  return lo + 1 < n ? s[lo] + (h - lo) * (s[lo + 1] - s[lo]) : s[lo];
}
/** R rank(): average ranks for ties. */
export function rankAverage(a) {
  const n = a.length; const idx = Array.from({ length: n }, (_, i) => i).sort((i, j) => a[i] - a[j] || i - j); const r = new Float64Array(n);
  for (let i = 0; i < n;) { let j = i; while (j + 1 < n && a[idx[j + 1]] === a[idx[i]]) j++; const avg = (i + j) / 2 + 1; for (let k = i; k <= j; k++) r[idx[k]] = avg; i = j + 1; }
  return r;
}
export function colSums(M) { return Float64Array.from(M.cols, (c) => { let s = 0; for (let i = 0; i < M.nrow; i++) if (!Number.isNaN(c[i])) s += c[i]; return s; }); }
const cloneM = (M) => ({ nrow: M.nrow, ncol: M.ncol, cols: M.cols.map((c) => Float64Array.from(c)) });
const hasMissing = (M) => M.cols.some((c) => c.some(Number.isNaN));
const minOf = (M) => { let m = Infinity; for (const c of M.cols) for (const v of c) if (v < m) m = v; return m; };

// ------------------------------------------------------------------------------------------------ roles
const ID_NAME = /(^|[^a-z])(gene|feature|id|symbol|probe|transcript|ensembl|protein|name|peptide|metabolite|accession)([^a-z]|$)/i;
const ANNOT_NUM = /^(length|width|start|end|chr|chrom|pos|position|strand|gc|gc_?content|mean|average|avg|basemean|logfc|log2fc|log2foldchange|fold_?change|pval|p_?value|padj|fdr|qval|q_?value|score|rank|index|idx|row|no|number|entrez|id)$|_(length|width|start|end|mean|avg|padj|pvalue)$/i;

/** Which column identifies the feature, which are annotations, which hold values, and the reason for each decision. */
export function detectRoles(ds, ov = {}) {
  const names = ds.names; const type = (n) => ds.meta[names.indexOf(n)].type; const reasons = [];
  const need = (n, what) => { if (!names.includes(n)) throw new Error(`${what}: unknown column '${n}'; columns are: ${names.slice(0, 40).join(', ')}${names.length > 40 ? ', ...' : ''}`); };
  const declared = ds.meta.some((m) => m.role);
  let id = null;
  if (ov.id_column != null) { need(ov.id_column, 'id_column'); id = ov.id_column; reasons.push(`'${id}' is the identifier because you named it`); }
  else if (declared && !ov.value_columns && !ov.annotation_columns) { id = ds.meta.find((m) => m.role === 'id')?.name ?? null; if (id) reasons.push(`'${id}' is the identifier recorded by a previous matrix tool`); }
  if (id == null && !(declared && !ov.value_columns && !ov.annotation_columns)) {
    const uniq = names.filter((n) => { if (type(n) !== 'nominal') return false; const v = ds.columns[n]; const s = new Set(); for (const x of v) { if (x == null) return false; s.add(x); } return s.size === ds.nrow; });
    const pick = uniq.find((n) => ID_NAME.test(n)) ?? uniq[0];
    if (pick) { id = pick; reasons.push(`'${id}' is the identifier: text, every value present and unique${ID_NAME.test(id) ? ', and the name reads like an identifier' : ''}`); }
    else reasons.push('no column holds a unique text value in every row, so features are identified by row number');
  }
  let values, annotation;
  if (ov.value_columns) {
    values = ov.value_columns.slice(); for (const n of values) { need(n, 'value_columns'); if (type(n) !== 'continuous') throw new Error(`value_columns: '${n}' is nominal; value columns must be continuous (use column_info to change its type)`); if (n === id) throw new Error(`value_columns: '${n}' is the identifier column`); }
    if (new Set(values).size !== values.length) throw new Error('value_columns lists a column twice');
    annotation = ov.annotation_columns ? ov.annotation_columns.slice() : names.filter((n) => n !== id && !values.includes(n));
    reasons.push(`${values.length} value columns because you listed them`);
  } else if (declared && !ov.annotation_columns) {
    values = ds.meta.filter((m) => m.role === 'value').map((m) => m.name); annotation = ds.meta.filter((m) => m.role === 'annotation').map((m) => m.name);
    reasons.push('value and annotation columns recorded by a previous matrix tool');
  } else {
    annotation = []; values = [];
    for (const n of names) {
      if (n === id) continue;
      if (ov.annotation_columns?.includes(n)) { annotation.push(n); continue; }
      if (type(n) === 'nominal') { annotation.push(n); reasons.push(`'${n}' is an annotation: text that is not the identifier`); continue; }
      if (!ov.annotation_columns && ANNOT_NUM.test(n)) { annotation.push(n); reasons.push(`'${n}' is an annotation: its name reads like a feature attribute (length, position, score, mean ...)`); continue; }
      values.push(n);
    }
    if (values.length) reasons.push(`${values.length} continuous columns hold the values`);
  }
  if (ov.annotation_columns) for (const n of ov.annotation_columns) { need(n, 'annotation_columns'); if (values.includes(n) || n === id) throw new Error(`annotation_columns: '${n}' is also the identifier or a value column`); }
  if (!values.length) throw new Error('no continuous value columns found: a feature by sample matrix needs one numeric column per sample (name them with value_columns, or fix the types with column_info)');
  return { id_column: id, annotation_columns: annotation, value_columns: values, reasons };
}

/** The matrix of a table's value columns (NaN for missing). */
export function matrixOf(ds, roles) {
  const cells = ds.nrow * roles.value_columns.length;
  if (cells > MAX_CELLS) throw new Error(`the matrix has ${cells.toLocaleString('en-US')} cells, more than the limit of ${MAX_CELLS.toLocaleString('en-US')}`);
  const cols = roles.value_columns.map((n) => { const a = ds.columns[n]; const f = new Float64Array(ds.nrow); for (let i = 0; i < ds.nrow; i++) f[i] = typeof a[i] === 'number' ? a[i] : NaN; return f; });
  return { nrow: ds.nrow, ncol: cols.length, cols };
}

// ------------------------------------------------------------------------------------------------ profile
const skew = (vals) => { // moment skewness g1 = m3 / m2^1.5 (population moments), NaN below 3 values or with no spread
  const n = vals.length; if (n < 3) return NaN; let m = 0; for (const v of vals) m += v; m /= n; let m2 = 0, m3 = 0; for (const v of vals) { const d = v - m; m2 += d * d; m3 += d * d * d; }
  m2 /= n; m3 /= n; return m2 > 0 ? m3 / Math.pow(m2, 1.5) : NaN;
};

/** Shape, zeros, negatives, missing, integer-ness, per-sample totals and medians, skewness, a label and suggested chains. */
export function profileMatrix(M, sampleNames) {
  const { nrow, ncol } = M; const per = []; let nVals = 0, zeros = 0, neg = 0, miss = 0, ints = 0, max = -Infinity, min = Infinity; const pooled = [];
  for (let j = 0; j < ncol; j++) {
    const c = M.cols[j]; let sum = 0, n = 0, z = 0, ng = 0, ms = 0; const v = [];
    for (let i = 0; i < nrow; i++) { const x = c[i]; if (Number.isNaN(x)) { ms++; continue; } n++; sum += x; if (x === 0) z++; if (x < 0) ng++; if (Math.abs(x - Math.round(x)) < 1e-9) ints++; if (x > max) max = x; if (x < min) min = x; v.push(x); pooled.push(x); }
    per.push({ sample: sampleNames[j], n, total: sum, median: n ? median(v) : null, zeros: z, negatives: ng, missing: ms });
    nVals += n; zeros += z; neg += ng; miss += ms;
  }
  const featAllZero = (() => { let k = 0; for (let i = 0; i < nrow; i++) { let any = false, all0 = true; for (let j = 0; j < ncol; j++) { const x = M.cols[j][i]; if (!Number.isNaN(x)) { any = true; if (x !== 0) { all0 = false; break; } } } if (any && all0) k++; } return k; })();
  const featAnyMissing = (() => { let k = 0; for (let i = 0; i < nrow; i++) for (let j = 0; j < ncol; j++) if (Number.isNaN(M.cols[j][i])) { k++; break; } return k; })();
  const integerFraction = nVals ? ints / nVals : 0; const skewRaw = skew(pooled); const skewLog = neg === 0 ? skew(pooled.map((x) => Math.log2(x + 1))) : NaN;
  // Row-centered or z-scored: nearly every feature has mean 0 (and, for z-scores, standard deviation 1).
  let centered = 0, zs = 0, rowsCounted = 0;
  for (let i = 0; i < nrow; i++) { let n = 0, s = 0; for (let j = 0; j < ncol; j++) { const x = M.cols[j][i]; if (!Number.isNaN(x)) { n++; s += x; } } if (n < 2) continue; const m = s / n; let q = 0; for (let j = 0; j < ncol; j++) { const x = M.cols[j][i]; if (!Number.isNaN(x)) q += (x - m) * (x - m); } const sd = Math.sqrt(q / (n - 1)); rowsCounted++; if (Math.abs(m) <= 1e-6 * (1 + sd)) { centered++; if (Math.abs(sd - 1) <= 1e-6) zs++; } }
  const totals = per.map((p) => p.total).filter((t) => t > 0);
  const rules = [];
  let label, rule;
  if (!nVals) { label = 'empty'; rule = 'there are no values'; }
  else if (neg > 0 && rowsCounted && centered / rowsCounted >= 0.99) { label = 'normalized'; rule = `${(100 * centered / rowsCounted).toFixed(1)}% of features have mean 0 (to 1e-6)${zs / rowsCounted >= 0.99 ? ' and standard deviation 1: z-scored rows' : ': row-centered values'}`; }
  else if (neg === 0 && integerFraction >= 0.999 && max >= 20) { label = 'count-like'; rule = `every value is a non-negative integer (${(100 * integerFraction).toFixed(2)}% integers, no negatives) and the largest is ${max}, 20 or more`; }
  else if (integerFraction < 0.999 && max <= 50 && !(skewRaw > 1)) { label = 'log-like'; rule = `non-integer values with the largest at most 50 (${max.toPrecision(4)}) and skewness at most 1 (${Number.isNaN(skewRaw) ? 'n/a' : skewRaw.toFixed(2)})`; }
  else if (neg === 0 && integerFraction < 0.999 && max > 50) { label = 'intensity-like'; rule = `non-negative, non-integer values with the largest above 50 (${max.toPrecision(4)}); CPM, TPM, FPKM and raw intensities look like this (skewness ${Number.isNaN(skewRaw) ? 'n/a' : skewRaw.toFixed(2)})`; }
  else { label = 'unclear'; rule = 'none of the rules fit (count-like, log-like, intensity-like, normalized); check the values by hand'; }
  const chains = suggestChains(label, { nrow, ncol, miss, neg, featAllZero, totals, rule });
  rules.push(rule);
  return { shape: { features: nrow, samples: ncol, cells: nrow * ncol }, values: nVals, zeros, zero_fraction: nVals ? zeros / nVals : 0, negatives: neg, missing: miss, missing_fraction: nrow * ncol ? miss / (nrow * ncol) : 0, features_all_zero: featAllZero, features_with_missing: featAnyMissing,
    integer_fraction: integerFraction, min: nVals ? min : null, max: nVals ? max : null, skewness: Number.isNaN(skewRaw) ? null : skewRaw, skewness_log2_plus1: Number.isNaN(skewLog) ? null : skewLog,
    library_size_ratio: totals.length ? Math.max(...totals) / Math.min(...totals) : null, samples: per, label, label_rule: rule, chains };
}

function suggestChains(label, p) {
  const out = []; const k = Math.max(2, Math.ceil(p.ncol / 4)); const med = median(p.totals.length ? p.totals : [1]);
  if (p.miss > 0) out.push({ name: 'Handle missing values', steps: [{ op: 'filter', max_missing: 0.2 }, { op: 'impute', method: 'median' }], rule: `${p.miss} values are missing; keep features missing in at most 20% of samples, then fill the rest with the feature median` });
  if (label === 'count-like') {
    const mincpm = Math.max(0.1, Math.round((10 / (med / 1e6)) * 100) / 100);
    out.push({ name: 'edgeR style: filter, TMM, log CPM', steps: [{ op: 'filter', min_cpm: mincpm, min_samples: k }, { op: 'tmm' }, { op: 'log_cpm', prior_count: 0.5 }],
      rule: `count-like; minimum CPM = 10 / (median library size ${Math.round(med).toLocaleString('en-US')} / 1e6) = ${mincpm} in at least ${k} samples (a quarter of the samples, at least 2, because the groups are not known)` });
    out.push({ name: 'DESeq2 style: filter, median of ratios, log2', steps: [{ op: 'filter', min_count: 10, min_samples: k }, { op: 'median_ratio' }, { op: 'log2', pseudocount: 1 }],
      rule: `count-like; at least 10 reads in at least ${k} samples, then size factors by the median of ratios (needs a feature with no zero; use type poscounts when every feature has one)` });
    if (p.nrow > 600) out.push({ name: 'Variable features for PCA and clustering', steps: [{ op: 'filter', min_cpm: mincpm, min_samples: k }, { op: 'tmm' }, { op: 'log_cpm', prior_count: 0.5 }, { op: 'filter', top_variance: 500 }], rule: `count-like with ${p.nrow} features: the 500 most variable log-CPM features give a table PCA and clustering can use after a transpose` });
  } else if (label === 'intensity-like') {
    out.push({ name: 'Log2 then quantile', steps: [{ op: 'log2', pseudocount: 1 }, { op: 'quantile' }], rule: 'intensity-like (non-negative, non-integer, wide range): log2(x + 1) makes the spread comparable, quantile normalization aligns the sample distributions' });
  } else if (label === 'log-like') {
    out.push({ name: 'Quantile normalize', steps: [{ op: 'quantile' }], rule: 'log-like values: align the sample distributions (needs no missing values; use the missing-value chain first)' });
    out.push({ name: 'Center features for heatmaps and clustering', steps: [{ op: 'center_rows', by: 'mean' }], rule: 'log-like values: subtract each feature mean so features are compared by pattern, not level' });
  } else if (label === 'normalized') out.push({ name: 'No further preprocessing', steps: [], rule: 'normalized values: nothing to transform; transpose the table to put samples in rows for PCA, clustering and Y by X' });
  return out;
}

// ------------------------------------------------------------------------------------------------ methods
/** edgeR calcNormFactors(method = "upperquartile") factors: quantile of each column over the non-all-zero features divided by the library size, rescaled to multiply to one. */
export function upperQuartileFactors(M, lib, p = 0.75) {
  const x = dropAllZero(M); const f = x.cols.map((c, j) => quantile7(c, p) / lib[j]);
  if (f.some((v) => !(v > 0))) throw new Error(`the ${Math.round(p * 100)}th percentile is zero in ${f.map((v, j) => (v > 0 ? null : j)).filter((j) => j != null).length} sample(s); filter out low-count features first, or use tmm or median_ratio`);
  const g = Math.exp(f.reduce((a, v) => a + Math.log(v), 0) / f.length); return Float64Array.from(f, (v) => v / g);
}
function dropAllZero(M) {
  const keep = []; for (let i = 0; i < M.nrow; i++) { let pos = false; for (let j = 0; j < M.ncol; j++) if (M.cols[j][i] > 0) { pos = true; break; } if (pos) keep.push(i); }
  return { nrow: keep.length, ncol: M.ncol, cols: M.cols.map((c) => Float64Array.from(keep, (i) => c[i])) };
}
/** One TMM factor of an observed column against a reference column (edgeR .calcFactorTMM). */
export function tmmFactor(obs, ref, nO, nR, { trim = 0.3, sumTrim = 0.05, weighting = true, aCutoff = -1e10 } = {}) {
  const logR = [], absE = [], v = [];
  for (let i = 0; i < obs.length; i++) {
    const o = obs[i], r = ref[i]; const lr = Math.log2(o / nO / (r / nR)); const ae = (Math.log2(o / nO) + Math.log2(r / nR)) / 2; const vv = (nO - o) / nO / o + (nR - r) / nR / r;
    if (Number.isFinite(lr) && Number.isFinite(ae) && ae > aCutoff) { logR.push(lr); absE.push(ae); v.push(vv); }
  }
  let mx = 0; for (const l of logR) mx = Math.max(mx, Math.abs(l));
  if (!logR.length || mx < 1e-6) return 1;
  const n = logR.length; const loL = Math.floor(n * trim) + 1, hiL = n + 1 - loL, loS = Math.floor(n * sumTrim) + 1, hiS = n + 1 - loS;
  const rL = rankAverage(logR), rS = rankAverage(absE); let num = 0, den = 0, sm = 0, cnt = 0;
  for (let i = 0; i < n; i++) if (rL[i] >= loL && rL[i] <= hiL && rS[i] >= loS && rS[i] <= hiS) { if (weighting) { num += logR[i] / v[i]; den += 1 / v[i]; } else { sm += logR[i]; cnt++; } }
  let f = weighting ? num / den : sm / cnt; if (!Number.isFinite(f)) f = 0;
  return Math.pow(2, f);
}
/** edgeR calcNormFactors(method = "TMM") factors. refSample: index of the reference column or null for edgeR's choice. */
export function tmmFactors(M, lib, opts = {}) {
  const x = dropAllZero(M); const n = M.ncol; if (n === 1 || x.nrow === 0) return { factors: new Float64Array(n).fill(1), ref: 0 };
  let ref = opts.refSample;
  if (ref == null) {
    const f75 = x.cols.map((c, j) => quantile7(c, 0.75) / lib[j]); const mf = median(f75);
    if (mf < 1e-20) { let best = -Infinity; ref = 0; x.cols.forEach((c, j) => { let s = 0; for (const v of c) s += Math.sqrt(v); if (s > best) { best = s; ref = j; } }); }
    else { const m = f75.reduce((a, b) => a + b, 0) / n; let best = Infinity; ref = 0; f75.forEach((v, j) => { const d = Math.abs(v - m); if (d < best) { best = d; ref = j; } }); }
  }
  const f = Float64Array.from(x.cols, (c, j) => tmmFactor(c, x.cols[ref], lib[j], lib[ref], opts));
  const g = Math.exp(f.reduce((a, v) => a + Math.log(v), 0) / n); return { factors: Float64Array.from(f, (v) => v / g), ref };
}
/** DESeq2 estimateSizeFactorsForMatrix (no geoMeans, no control genes), type "ratio" or "poscounts". */
export function medianRatioFactors(M, type = 'ratio') {
  const { nrow, ncol } = M; const lg = new Float64Array(nrow);
  for (let i = 0; i < nrow; i++) {
    let s = 0, all0 = true;
    for (let j = 0; j < ncol; j++) { const x = M.cols[j][i]; if (type === 'ratio') s += Math.log(x); else { const l = Math.log(x); s += Number.isFinite(l) ? l : 0; } if (x !== 0) all0 = false; }
    lg[i] = type === 'poscounts' && all0 ? -Infinity : s / ncol;
  }
  if (lg.every((v) => !Number.isFinite(v))) throw new Error(`every feature contains at least one zero, so the median of ratios has no geometric mean to use; filter out low-count features first or use type 'poscounts'`);
  const out = new Float64Array(ncol);
  for (let j = 0; j < ncol; j++) { const d = []; for (let i = 0; i < nrow; i++) if (Number.isFinite(lg[i]) && M.cols[j][i] > 0) d.push(Math.log(M.cols[j][i]) - lg[i]); if (!d.length) throw new Error(`sample ${j + 1} has no positive count among the features used`); out[j] = Math.exp(median(d)); }
  return out;
}
/** limma::normalizeQuantiles(ties = TRUE), with the same handling of missing values (linear interpolation of the reference quantiles). */
export function quantileNormalize(M) {
  const n = M.nrow, m = M.ncol; if (n < 2) throw new Error('quantile normalization needs at least 2 features'); if (m < 2) throw new Error('quantile normalization needs at least 2 samples');
  const grid = Float64Array.from({ length: n }, (_, i) => i / (n - 1)); const S = []; const nobs = [];
  for (let j = 0; j < m; j++) {
    const v = []; for (let i = 0; i < n; i++) if (!Number.isNaN(M.cols[j][i])) v.push(M.cols[j][i]); const s = Float64Array.from(v).sort(); nobs.push(s.length);
    if (s.length < 2) throw new Error(`sample ${j + 1} has ${s.length} value(s); quantile normalization needs at least 2 per sample`);
    if (s.length === n) S.push(s); else { const g = Float64Array.from({ length: s.length }, (_, i) => i / (s.length - 1)); S.push(Float64Array.from(grid, (t) => approx(g, s, t))); }
  }
  const ref = new Float64Array(n); for (let i = 0; i < n; i++) { let t = 0; for (let j = 0; j < m; j++) t += S[j][i]; ref[i] = t / m; }
  const out = cloneM(M);
  for (let j = 0; j < m; j++) {
    const idx = []; const vals = []; for (let i = 0; i < n; i++) if (!Number.isNaN(M.cols[j][i])) { idx.push(i); vals.push(M.cols[j][i]); }
    const r = rankAverage(vals); for (let k = 0; k < idx.length; k++) out.cols[j][idx[k]] = approx(grid, ref, (r[k] - 1) / (nobs[j] - 1));
  }
  return out;
}
/** Linear interpolation of y over the increasing grid x at t (R approx with rule 1, t inside the grid). */
function approx(x, y, t) {
  const n = x.length; let lo = 0, hi = n - 1; if (t <= x[0]) return y[0]; if (t >= x[hi]) return y[hi];
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (x[mid] <= t) lo = mid; else hi = mid; }
  return y[lo] + (y[hi] - y[lo]) * ((t - x[lo]) / (x[hi] - x[lo]));
}

// ------------------------------------------------------------------------------------------------ step chain
const STEP_SPEC = {
  filter: { one_of: ['min_count', 'min_cpm', 'top_variance', 'max_missing'], num: { min_count: [0, Infinity], min_cpm: [0, Infinity], min_samples: [1, Infinity, true], top_variance: [1, Infinity, true], max_missing: [0, 1] }, defaults: {} },
  cpm: { num: {}, defaults: {} },
  log2: { num: { pseudocount: [0, Infinity] }, defaults: { pseudocount: 1 } },
  log_cpm: { num: { prior_count: [0, Infinity] }, defaults: { prior_count: 0.5 } },
  tmm: { num: { log_ratio_trim: [0, 0.5], sum_trim: [0, 0.5], a_cutoff: [-Infinity, Infinity] }, text: { ref_sample: 1 }, bool: { weighting: 1 }, defaults: { log_ratio_trim: 0.3, sum_trim: 0.05, weighting: true, a_cutoff: -1e10 } },
  median_ratio: { enum: { type: ['ratio', 'poscounts'] }, defaults: { type: 'ratio' } },
  upper_quartile: { num: { p: [0, 1] }, defaults: { p: 0.75 } },
  quantile: { defaults: {} },
  zscore_rows: { defaults: {} },
  center_rows: { enum: { by: ['mean', 'median'] }, defaults: { by: 'mean' } },
  impute: { enum: { method: ['median', 'constant'] }, num: { value: [-Infinity, Infinity] }, defaults: { method: 'median' } },
};
export const STEP_OPS = Object.keys(STEP_SPEC);

/** Validates one step and fills its defaults; throws an error naming the step and the parameter. */
export function normalizeStep(step, at) {
  const where = `step ${at + 1}`; if (!step || typeof step !== 'object' || Array.isArray(step)) throw new Error(`${where}: a step is an object like { "op": "log2" }`);
  const op = step.op; const spec = STEP_SPEC[op];
  if (!spec) throw new Error(`${where}: unknown op '${op}'; the ops are: ${STEP_OPS.join(', ')}`);
  const out = { op }; const allowed = new Set(['op', ...Object.keys(spec.num ?? {}), ...Object.keys(spec.enum ?? {}), ...Object.keys(spec.text ?? {}), ...Object.keys(spec.bool ?? {})]);
  for (const k of Object.keys(step)) if (!allowed.has(k)) throw new Error(`${where} (${op}): unknown parameter '${k}'; ${op} takes ${[...allowed].filter((a) => a !== 'op').join(', ') || 'no parameters'}`);
  for (const [k, [lo, hi, int]] of Object.entries(spec.num ?? {})) {
    if (step[k] === undefined) continue; const v = step[k];
    if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`${where} (${op}): ${k} must be a number`);
    if (v < lo || v > hi) throw new Error(`${where} (${op}): ${k} must be between ${lo} and ${hi}`); if (int && !Number.isInteger(v)) throw new Error(`${where} (${op}): ${k} must be a whole number`);
    out[k] = v;
  }
  for (const [k, vals] of Object.entries(spec.enum ?? {})) if (step[k] !== undefined) { if (!vals.includes(step[k])) throw new Error(`${where} (${op}): ${k} must be one of ${vals.join(', ')}`); out[k] = step[k]; }
  for (const k of Object.keys(spec.text ?? {})) if (step[k] !== undefined) { if (typeof step[k] !== 'string' || !step[k]) throw new Error(`${where} (${op}): ${k} must be text`); out[k] = step[k]; }
  for (const k of Object.keys(spec.bool ?? {})) if (step[k] !== undefined) { if (typeof step[k] !== 'boolean') throw new Error(`${where} (${op}): ${k} must be true or false`); out[k] = step[k]; }
  if (op === 'filter') {
    const given = spec.one_of.filter((k) => step[k] !== undefined); if (given.length !== 1) throw new Error(`${where} (filter): give exactly one of ${spec.one_of.join(', ')}${given.length ? ` (got ${given.join(' and ')})` : ''}`);
    if ((given[0] === 'min_count' || given[0] === 'min_cpm') && out.min_samples === undefined) out.min_samples = 1;
    if ((given[0] === 'top_variance' || given[0] === 'max_missing') && out.min_samples !== undefined) throw new Error(`${where} (filter): min_samples goes with min_count and min_cpm`);
  }
  if (op === 'impute' && out.method === 'constant' && out.value === undefined) throw new Error(`${where} (impute): method constant needs value`);
  if (op === 'impute' && out.method === 'median' && out.value !== undefined) throw new Error(`${where} (impute): value goes with method constant`);
  for (const [k, v] of Object.entries(spec.defaults ?? {})) if (out[k] === undefined && !(op === 'impute' && k === 'value')) out[k] = v;
  if (op === 'filter' && out.min_samples === undefined && (step.min_count !== undefined || step.min_cpm !== undefined)) out.min_samples = 1;
  return out;
}

const needCounts = (st, M, op, ctx) => {
  if (ctx.kind !== 'counts') throw new Error(`step ${st.at + 1} (${op}) needs count-scale values, but an earlier step already turned them into ${ctx.kind === 'cpm' ? 'CPM' : ctx.kind === 'log' ? 'log values' : 'values that are no longer on the count scale'}; put ${op} before that step`);
  if (hasMissing(M)) throw new Error(`step ${st.at + 1} (${op}): missing values are not allowed; add an impute step or a filter with max_missing before it`);
  const mn = minOf(M); if (mn < 0) throw new Error(`step ${st.at + 1} (${op}): negative values (${mn}); this step needs counts`);
};
const scaleCols = (M, f) => { for (let j = 0; j < M.ncol; j++) { const c = M.cols[j], d = f[j]; for (let i = 0; i < M.nrow; i++) c[i] /= d; } };
const fmtF = (f) => Array.from(f, (v) => Number(v.toPrecision(5))).slice(0, 12).join(', ') + (f.length > 12 ? ', ...' : '');

/**
 * Runs a chain on a matrix. M is not modified. Returns { M, rows, ctx, notes } where rows[i] = the row of the input that row i
 * of the result came from, and notes holds one line per step. names: the sample names (for tmm's ref_sample and messages).
 * Library size rule: the column sums at the first step that needs them (a CPM filter, cpm, log_cpm or a normalization step); a
 * filter recomputes them when no normalization has run yet; a normalization step divides each sample by its factor and records
 * the factor, so cpm and log_cpm afterwards use the effective library size (library size times factor) as edgeR does.
 */
export function runChain(M0, steps, names, kind0 = 'counts') {
  let M = cloneM(M0); let rows = Int32Array.from({ length: M.nrow }, (_, i) => i);
  const ctx = { lib: null, factor: new Float64Array(M.ncol).fill(1), kind: kind0, factors_log: [] }; const notes = []; const used = [];
  const ensureLib = () => { if (!ctx.lib) ctx.lib = colSums(M); };
  steps.forEach((raw, at) => {
    const st = normalizeStep(raw, at); st.at = at; const op = st.op; used.push((({ at: _a, ...r }) => r)(st)); const n0 = M.nrow;
    if (op === 'filter') {
      let keep;
      if (st.min_count !== undefined) { keep = []; for (let i = 0; i < M.nrow; i++) { let c = 0; for (let j = 0; j < M.ncol; j++) if (M.cols[j][i] >= st.min_count) c++; if (c >= st.min_samples) keep.push(i); } notes.push(`filter min_count ${st.min_count} in at least ${st.min_samples} sample(s)`); }
      else if (st.min_cpm !== undefined) {
        if (ctx.kind !== 'counts') throw new Error(`step ${at + 1} (filter min_cpm) needs count-scale values; the values are already ${ctx.kind === 'cpm' ? 'CPM' : 'transformed'}`);
        if (hasMissing(M)) throw new Error(`step ${at + 1} (filter min_cpm): missing values are not allowed; impute first`);
        ensureLib(); keep = []; for (let i = 0; i < M.nrow; i++) { let c = 0; for (let j = 0; j < M.ncol; j++) if (M.cols[j][i] / ctx.lib[j] * 1e6 >= st.min_cpm) c++; if (c >= st.min_samples) keep.push(i); }
        notes.push(`filter min_cpm ${st.min_cpm} in at least ${st.min_samples} sample(s), library sizes ${fmtF(ctx.lib)}`);
      } else if (st.top_variance !== undefined) {
        const v = new Float64Array(M.nrow).fill(-1); // features with fewer than 2 values rank last
        for (let i = 0; i < M.nrow; i++) { let k = 0, s = 0; for (let j = 0; j < M.ncol; j++) { const x = M.cols[j][i]; if (!Number.isNaN(x)) { k++; s += x; } } if (k < 2) continue; const m = s / k; let q = 0; for (let j = 0; j < M.ncol; j++) { const x = M.cols[j][i]; if (!Number.isNaN(x)) q += (x - m) * (x - m); } v[i] = q / (k - 1); }
        const order = Array.from({ length: M.nrow }, (_, i) => i).sort((a, b) => v[b] - v[a] || a - b).slice(0, st.top_variance); keep = order.sort((a, b) => a - b);
        notes.push(`filter top_variance ${st.top_variance} (sample variance on the current scale; ties keep the earlier row)`);
      } else { keep = []; for (let i = 0; i < M.nrow; i++) { let c = 0; for (let j = 0; j < M.ncol; j++) if (Number.isNaN(M.cols[j][i])) c++; if (c / M.ncol <= st.max_missing + 1e-12) keep.push(i); } notes.push(`filter max_missing ${st.max_missing}`); }
      if (!keep.length) throw new Error(`step ${at + 1} (filter) would remove every feature (${n0} before); loosen the threshold`);
      M = { nrow: keep.length, ncol: M.ncol, cols: M.cols.map((c) => Float64Array.from(keep, (i) => c[i])) }; rows = Int32Array.from(keep, (i) => rows[i]);
      if (ctx.factor.every((f) => f === 1)) ctx.lib = null;
      notes[notes.length - 1] += `: kept ${M.nrow.toLocaleString('en-US')} of ${n0.toLocaleString('en-US')} features`;
    } else if (op === 'cpm') {
      needCounts(st, M, op, ctx); ensureLib(); for (let j = 0; j < M.ncol; j++) { const c = M.cols[j]; for (let i = 0; i < M.nrow; i++) c[i] = c[i] / ctx.lib[j] * 1e6; }
      ctx.kind = 'cpm'; notes.push(`cpm: counts per million by the library sizes ${fmtF(ctx.lib)}`);
    } else if (op === 'log2') {
      for (let j = 0; j < M.ncol; j++) { const c = M.cols[j]; for (let i = 0; i < M.nrow; i++) { const x = c[i]; if (Number.isNaN(x)) continue; if (!(x + st.pseudocount > 0)) throw new Error(`step ${at + 1} (log2): value ${x} in '${names[j]}' (feature row ${rows[i] + 1}) plus pseudocount ${st.pseudocount} is not positive; raise the pseudocount or filter first`); c[i] = Math.log2(x + st.pseudocount); } }
      ctx.kind = 'log'; notes.push(`log2(x + ${st.pseudocount})`);
    } else if (op === 'log_cpm') {
      needCounts(st, M, op, ctx); ensureLib();
      const eff = Float64Array.from(ctx.lib, (l, j) => l * ctx.factor[j]); const meanEff = eff.reduce((a, b) => a + b, 0) / eff.length;
      for (let j = 0; j < M.ncol; j++) { const p = st.prior_count * eff[j] / meanEff; const c = M.cols[j], f = ctx.factor[j]; for (let i = 0; i < M.nrow; i++) c[i] = Math.log2((c[i] * f + p) / ((eff[j] + 2 * p) * 1e-6)); }
      ctx.kind = 'log'; notes.push(`log_cpm: prior count ${st.prior_count} scaled by library size, effective library sizes ${fmtF(eff)}`);
    } else if (op === 'tmm') {
      needCounts(st, M, op, ctx); const lib = colSums(M); ensureLib(); let ref = null;
      if (st.ref_sample) { ref = names.indexOf(st.ref_sample); if (ref < 0) throw new Error(`step ${at + 1} (tmm): ref_sample '${st.ref_sample}' is not a sample; samples are ${names.slice(0, 20).join(', ')}`); }
      const r = tmmFactors(M, lib, { refSample: ref, trim: st.log_ratio_trim, sumTrim: st.sum_trim, weighting: st.weighting, aCutoff: st.a_cutoff });
      const f = r.factors; scaleCols(M, f); ctx.factor = Float64Array.from(ctx.factor, (v, j) => v * f[j]);
      notes.push(`tmm: reference sample ${names[r.ref]}, factors ${fmtF(f)} (multiply to 1); values divided by the factor`);
    } else if (op === 'upper_quartile') {
      needCounts(st, M, op, ctx); const lib = colSums(M); ensureLib(); const f = upperQuartileFactors(M, lib, st.p); scaleCols(M, f); ctx.factor = Float64Array.from(ctx.factor, (v, j) => v * f[j]);
      notes.push(`upper_quartile (p ${st.p}): factors ${fmtF(f)}; values divided by the factor`);
    } else if (op === 'median_ratio') {
      needCounts(st, M, op, ctx); ensureLib(); const f = medianRatioFactors(M, st.type); scaleCols(M, f); ctx.factor = Float64Array.from(ctx.factor, (v, j) => v * f[j]);
      notes.push(`median_ratio (${st.type}): size factors ${fmtF(f)}; values divided by the size factor`);
    } else if (op === 'quantile') {
      M = quantileNormalize(M); if (ctx.kind === 'counts') ctx.kind = 'other'; notes.push('quantile: limma normalizeQuantiles, ties averaged');
    } else if (op === 'zscore_rows' || op === 'center_rows') {
      let flat = 0;
      for (let i = 0; i < M.nrow; i++) {
        const v = []; for (let j = 0; j < M.ncol; j++) { const x = M.cols[j][i]; if (!Number.isNaN(x)) v.push(x); }
        if (!v.length) continue; const m = op === 'center_rows' && st.by === 'median' ? median(v) : v.reduce((a, b) => a + b, 0) / v.length;
        let sd = 1; if (op === 'zscore_rows') { if (v.length < 2) sd = NaN; else { let q = 0; for (const x of v) q += (x - m) * (x - m); sd = Math.sqrt(q / (v.length - 1)); } if (!(sd > 0)) { flat++; sd = NaN; } }
        for (let j = 0; j < M.ncol; j++) { const x = M.cols[j][i]; if (!Number.isNaN(x)) M.cols[j][i] = (x - m) / sd; }
      }
      ctx.kind = 'other'; notes.push(op === 'zscore_rows' ? `zscore_rows: (x - mean) / sd with n - 1; ${flat} feature(s) with no spread became missing` : `center_rows: minus the feature ${st.by}`);
    } else if (op === 'impute') {
      let filled = 0, stuck = 0;
      for (let i = 0; i < M.nrow; i++) {
        let fill = st.value; if (st.method === 'median') { const v = []; for (let j = 0; j < M.ncol; j++) { const x = M.cols[j][i]; if (!Number.isNaN(x)) v.push(x); } fill = v.length ? median(v) : NaN; }
        for (let j = 0; j < M.ncol; j++) if (Number.isNaN(M.cols[j][i])) { if (Number.isNaN(fill)) stuck++; else { M.cols[j][i] = fill; filled++; } }
      }
      notes.push(`impute ${st.method === 'median' ? 'feature median' : `constant ${st.value}`}: ${filled} value(s) filled${stuck ? `, ${stuck} left missing (features with no value at all)` : ''}`);
    }
  });
  return { M, rows, ctx, notes, steps: used };
}

/** Every column of a matrix result as plain arrays with null for missing, ready for createFromColumns. */
export const toColumn = (f) => Array.from(f, (x) => (Number.isNaN(x) ? null : x));

// ------------------------------------------------------------------------------------------------ transpose, long form
export function checkCells(n, what) { if (n > MAX_CELLS) throw new Error(`${what} would have ${n.toLocaleString('en-US')} cells, more than the limit of ${MAX_CELLS.toLocaleString('en-US')}`); }
export const LONG_ROW_LIMIT = MAX_ROWS;
export const TRANSPOSE_COLUMN_LIMIT = 29_900; // the table limit of 30,000 columns, less room for the sample and metadata columns
export { isNum };
