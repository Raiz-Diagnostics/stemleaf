/* Stemleaf: Clustered Heatmap in JavaScript, for saved documents (html=true) with no server behind them.
   R.ops.heatmap matches server/r/op_heatmap.R (scaling, feature choice, distances, hclust on both axes, cuts, orders).
   It reuses R.algo.hclust and R.algo.dist from kit-r-cluster.js (loaded first: files load in name order).
   server/r/compare.mjs heatmap proves it against R (1e-9 relative). */
(function (R) {
  'use strict';
  const { mean, sd } = R.stats;
  const MAX_SAMPLES = 500, MAX_FEATURES = 5000, MAX_CLUSTER_FEATURES = 3000;

  const sorted = (a) => Float64Array.from(a).sort();
  function q7(x, p) { const s = sorted(x); const h = (s.length - 1) * p + 1, lo = Math.floor(h), hi = Math.ceil(h); return s[lo - 1] + (h - lo) * (s[hi - 1] - s[lo - 1]); }
  function median(x) { const s = sorted(x), n = s.length; return n % 2 === 1 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; }
  function avgRank(v) { // rank(ties.method = "average")
    const n = v.length, idx = Array.from({ length: n }, (_, i) => i).sort((a, b) => v[a] - v[b] || a - b), out = new Array(n);
    for (let i = 0; i < n;) { let j = i; while (j + 1 < n && v[idx[j + 1]] === v[idx[i]]) j++; const r = (i + j) / 2 + 1; for (let k = i; k <= j; k++) out[idx[k]] = r; i = j + 1; }
    return out;
  }
  /** Distance between the rows of M: euclidean, 1 - Pearson r or 1 - Spearman rho (clamped to 0..2). */
  function hmDist(M, kind, what, along) {
    if (kind === 'euclidean') return R.algo.dist(M, 'euclidean');
    if (M[0].length < 3) throw new Error(`the correlation distance of ${what} needs at least 3 ${along}`);
    const rows = kind === 'spearman' ? M.map(avgRank) : M;
    const D = R.algo.dist(rows, 'correlation');
    for (const r of D) for (const v of r) if (!Number.isFinite(v)) throw new Error(`a ${what.replace(/s$/, '')} has no variation across the ${along}, so its correlation distance is undefined`);
    return D.map((r) => r.map((v) => Math.min(2, Math.max(0, v))));
  }
  function hmHclust(D, method) {
    if (method === 'centroid') { const hc = R.algo.hclust(D.map((r) => r.map((v) => v * v)), 'centroid'); return { merge: hc.merge, height: hc.height.map((h) => Math.sqrt(Math.max(h, 0))), order: hc.order }; }
    return R.algo.hclust(D, method === 'ward' ? 'ward.D2' : method);
  }
  function hmCut(merge, n, k, ord) { // cluster of every leaf after n - k merges, numbered by first appearance down the leaf order
    const cl = Array.from({ length: n }, (_, i) => i + 1), members = new Array(n - 1);
    const get = (v) => (v < 0 ? [-v] : members[v - 1]);
    for (let s = 1; s <= n - 1; s++) {
      const ia = get(merge[s - 1][0]), ib = get(merge[s - 1][1]); members[s - 1] = ia.concat(ib);
      if (s <= n - k) { const g = cl[ia[0] - 1]; for (const leaf of ib) cl[leaf - 1] = g; }
    }
    const seen = []; for (const o of ord) { const g = cl[o - 1]; if (!seen.includes(g)) seen.push(g); }
    return cl.map((g) => seen.indexOf(g) + 1);
  }
  const num = (v) => (v == null ? null : typeof v === 'number' ? v : Number.isFinite(Number(v)) && String(v).trim() !== '' ? Number(v) : null);
  const optInt = (v) => (v == null ? null : Math.trunc(Number(v)));

  R.ops.heatmap = (cols, args) => {
    let features = [...new Set((args.features || []).map(String))];
    if (features.length < 2) throw new Error('need at least 2 features (continuous columns)');
    if (features.length > MAX_FEATURES) throw new Error(`at most ${MAX_FEATURES} features; got ${features.length}. Choose the top n by variance or median absolute deviation (top_n) or filter the features with the matrix tools first.`);
    const scale = args.scale == null ? 'row' : String(args.scale);
    if (!['row', 'center', 'none'].includes(scale)) throw new Error(`unknown scale '${scale}'; use row, center or none`);
    const topBy = args.top_by == null ? 'variance' : String(args.top_by);
    if (!['variance', 'mad'].includes(topBy)) throw new Error(`unknown top_by '${topBy}'; use variance or mad`);
    const clusterRows = args.cluster_rows == null ? true : args.cluster_rows === true;
    const clusterCols = args.cluster_cols == null ? true : args.cluster_cols === true;
    const distance = args.distance == null ? 'euclidean' : String(args.distance);
    const method = args.method == null ? 'ward' : String(args.method);
    const colDistance = args.col_distance == null ? distance : String(args.col_distance);
    const colMethod = args.col_method == null ? method : String(args.col_method);
    for (const d of [distance, colDistance]) if (!['euclidean', 'pearson', 'spearman'].includes(d)) throw new Error(`unknown distance '${d}'; use euclidean, pearson or spearman`);
    for (const m of [method, colMethod]) if (!['ward', 'average', 'complete', 'single', 'centroid'].includes(m)) throw new Error(`unknown method '${m}'`);
    const topN = optInt(args.top_n);
    if (topN != null && topN < 2) throw new Error('top_n must be at least 2');
    let kRows = optInt(args.k_rows), kCols = optInt(args.k_cols);
    if ((kRows != null && kRows < 1) || (kCols != null && kCols < 1)) throw new Error('k_rows and k_cols must be at least 1');
    for (const nm of features) {
      if (!cols[nm]) throw new Error(`unknown column '${nm}'`);
      if (R.stats.colType(cols[nm]) !== 'continuous') throw new Error(`column '${nm}' is nominal; features must be continuous columns`);
    }
    let X = features.map((nm) => cols[nm].map(num)); // one array per feature
    const n = X[0].length;
    if (n < 2) throw new Error(`need at least 2 samples (rows); got ${n}`);
    if (n > MAX_SAMPLES) throw new Error(`at most ${MAX_SAMPLES} samples; got ${n}. Use the Data Filter or a subset.`);
    const nRequested = features.length;

    const hasNA = X.map((v) => v.some((e) => e == null || !Number.isFinite(e)));
    const mu0 = X.map((v, j) => (hasNA[j] ? NaN : mean(v))), sd0 = X.map((v, j) => (hasNA[j] ? NaN : sd(v)));
    const isConst = X.map((_, j) => !hasNA[j] && (!Number.isFinite(sd0[j]) || sd0[j] === 0 || sd0[j] <= 1e-12 * Math.abs(mu0[j])));
    const droppedMissing = features.filter((_, j) => hasNA[j]), droppedConstant = features.filter((_, j) => isConst[j]);
    const keep = []; for (let j = 0; j < features.length; j++) if (!hasNA[j] && !isConst[j]) keep.push(j);
    if (keep.length < 2) throw new Error(`fewer than 2 usable features: ${keep.length} of ${nRequested} have a missing value (${hasNA.filter(Boolean).length}) or no variation (${isConst.filter(Boolean).length})`);
    X = keep.map((j) => X[j]); let mu = keep.map((j) => mu0[j]), sdv = keep.map((j) => sd0[j]); features = keep.map((j) => features[j]);
    const nAfterDrop = features.length;
    if (topN != null && topN < features.length) {
      const score = topBy === 'variance' ? sdv.map((s) => s * s) : X.map((v) => { const m = median(v); return 1.4826 * median(v.map((e) => Math.abs(e - m))); });
      const pick = score.map((s, i) => i).sort((a, b) => score[b] - score[a] || a - b).slice(0, topN).sort((a, b) => a - b);
      X = pick.map((j) => X[j]); mu = pick.map((j) => mu[j]); sdv = pick.map((j) => sdv[j]); features = pick.map((j) => features[j]);
    }
    const p = features.length;
    if (clusterRows && p > MAX_CLUSTER_FEATURES) throw new Error(`at most ${MAX_CLUSTER_FEATURES} features can be clustered; got ${p}. Use top_n (top by variance or median absolute deviation) or turn off row clustering.`);

    const Sf = X.map((v, j) => (scale === 'row' ? v.map((e) => (e - mu[j]) / sdv[j]) : scale === 'center' ? v.map((e) => e - mu[j]) : v.slice())); // features x samples
    const rowHc = clusterRows ? hmHclust(hmDist(Sf, distance, 'features', 'samples'), method) : null;
    let colHc = null;
    if (clusterCols) { const Ss = Array.from({ length: n }, (_, i) => Sf.map((f) => f[i])); colHc = hmHclust(hmDist(Ss, colDistance, 'samples', 'features'), colMethod); }
    const rowOrd = clusterRows ? rowHc.order : Array.from({ length: p }, (_, i) => i + 1);
    const orderBy = args.order_by == null || args.order_by === '' ? null : String(args.order_by);
    let colOrd;
    if (clusterCols) colOrd = colHc.order;
    else if (orderBy) {
      const v = cols[orderBy]; if (!v) throw new Error(`unknown column '${orderBy}'`);
      const idx = Array.from({ length: n }, (_, i) => i);
      if (R.stats.colType(v) === 'continuous') { const x = v.map(num); idx.sort((a, b) => (x[a] == null) - (x[b] == null) || (x[a] == null ? 0 : x[a] - x[b]) || a - b); }
      else { const s = v.map((e) => (e == null ? null : String(e))); idx.sort((a, b) => (s[a] == null) - (s[b] == null) || (s[a] == null ? 0 : s[a] < s[b] ? -1 : s[a] > s[b] ? 1 : 0) || a - b); }
      colOrd = idx.map((i) => i + 1);
    } else colOrd = Array.from({ length: n }, (_, i) => i + 1);

    let limit = null, vmin = null, vmax = null;
    if (scale === 'none') {
      const all = Float64Array.from(Sf.flat());
      vmin = args.vmin == null ? q7(all, 0.01) : Number(args.vmin); vmax = args.vmax == null ? q7(all, 0.99) : Number(args.vmax);
      if (!(vmax > vmin)) throw new Error('the color range is empty (vmax must be above vmin)');
    } else {
      limit = args.limit == null ? (scale === 'row' ? 2 : q7(Float64Array.from(Sf.flat(), Math.abs), 0.98)) : Number(args.limit);
      if (!(Number.isFinite(limit) && limit > 0)) throw new Error('the color limit must be above 0');
    }
    const roundR = R.algo.roundR;
    const matrix = rowOrd.map((r) => colOrd.map((c) => roundR(Sf[r - 1][c - 1], 4)));

    let rowCluster = null, colCluster = null;
    if (kRows != null) { if (!clusterRows) throw new Error('k_rows needs row clustering'); kRows = Math.min(kRows, p); rowCluster = hmCut(rowHc.merge, p, kRows, rowHc.order); }
    if (kCols != null) { if (!clusterCols) throw new Error('k_cols needs column clustering'); kCols = Math.min(kCols, n); colCluster = hmCut(colHc.merge, n, kCols, colHc.order); }
    let labels = args.labels != null ? args.labels.map((v) => (v == null ? null : String(v))) : null;
    labels = labels && labels.length === n ? labels : Array.from({ length: n }, (_, i) => String(i + 1));
    return {
      n, p, n_features_requested: nRequested, n_features_after_drop: nAfterDrop,
      dropped_missing: droppedMissing, dropped_constant: droppedConstant,
      features, labels,
      scale, top_n: topN, top_by: topBy,
      limit, vmin, vmax,
      cluster_rows: clusterRows, cluster_cols: clusterCols,
      distance, method, col_distance: colDistance, col_method: colMethod,
      row_merge: clusterRows ? rowHc.merge : null, row_heights: clusterRows ? rowHc.height : null,
      col_merge: clusterCols ? colHc.merge : null, col_heights: clusterCols ? colHc.height : null,
      row_order: rowOrd.map((o) => o - 1), col_order: colOrd.map((o) => o - 1),
      row_cluster: rowCluster, col_cluster: colCluster, k_rows: kRows, k_cols: kCols,
      feature_mean: mu, feature_sd: sdv,
      matrix,
    };
  };
})(typeof StemleafR !== 'undefined' ? StemleafR : window.StemleafR);
