/* Stemleaf: hierarchical clustering in JavaScript, for saved documents (html=true) with no server behind them.
   R.algo.hclust(D, method) is a port of R's hclust (Murtagh's Fortran HCLUST, Lance-Williams nearest-neighbor updates,
   and HCASS2 for the merge encoding and the leaf order), so merge, height and order equal R's exactly, ties included.
   R.algo.dist(rows, kind) is dist() for euclidean, manhattan and the correlation distance 1 - r between rows.
   R.ops.hierarchical_cluster matches server/r/op_hierarchical_cluster.R. server/r/compare.mjs cluster proves it against R.
   Signature kept for other ops (Multivariate's cluster_order): hclust(fullSymmetricMatrix, 'ward.D2'|'average'|'complete'|
   'single'|'centroid'|'median'|'mcquitty'|'ward.D') -> { merge: [[a, b], ...] (hclust encoding, 1-based, leaves negative),
   height: [...], order: [...] (1-based leaf numbers) }. */
(function (R) {
  'use strict';
  const { mean, sd } = R.stats;
  R.algo = R.algo || {};

  const IOPT = { 'ward.D': 1, single: 2, complete: 3, average: 4, mcquitty: 5, median: 6, centroid: 7, 'ward.D2': 8 };

  /** HCLUST + HCASS2. D is a full symmetric matrix (array of arrays, zero diagonal). */
  function hclust(D, method = 'complete', members = null) {
    const n = D.length; const iopt = IOPT[method];
    if (!iopt) throw new Error(`invalid clustering method '${method}'`);
    if (n < 2) throw new Error('must have n >= 2 objects to cluster');
    const diss = D.map((r) => r.slice());
    if (iopt === 8) for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) diss[i][j] = diss[i][j] * diss[i][j];
    const membr = members ? members.slice() : new Array(n).fill(1);
    const flag = new Array(n).fill(true), nn = new Array(n).fill(0), disnn = new Array(n).fill(0);
    const ia = [], ib = [], crit = [];
    const INF = 1e300;
    let im = 0, jj = 0, jm = 0; // persist across iterations as in the Fortran
    for (let i = 0; i < n - 1; i++) { let dmin = INF; for (let j = i + 1; j < n; j++) if (dmin > diss[i][j]) { dmin = diss[i][j]; jm = j; } nn[i] = jm; disnn[i] = dmin; }
    let ncl = n;
    while (ncl > 1) {
      let dmin = INF;
      for (let i = 0; i < n - 1; i++) if (flag[i] && disnn[i] < dmin) { dmin = disnn[i]; im = i; jm = nn[i]; }
      ncl -= 1;
      const i2 = Math.min(im, jm), j2 = Math.max(im, jm);
      ia.push(i2 + 1); ib.push(j2 + 1);
      crit.push(iopt === 8 ? Math.sqrt(dmin) : dmin);
      flag[j2] = false;
      dmin = INF;
      const xx = diss[i2][j2];
      for (let k = 0; k < n; k++) {
        if (!flag[k] || k === i2) continue;
        const d1 = diss[i2][k], d2 = diss[j2][k]; let nd;
        switch (iopt) {
          case 1: case 8: nd = ((membr[i2] + membr[k]) * d1 + (membr[j2] + membr[k]) * d2 - membr[k] * xx) / (membr[i2] + membr[j2] + membr[k]); break;
          case 2: nd = Math.min(d1, d2); break;
          case 3: nd = Math.max(d1, d2); break;
          case 4: nd = (membr[i2] * d1 + membr[j2] * d2) / (membr[i2] + membr[j2]); break;
          case 5: nd = (d1 + d2) / 2; break;
          case 6: nd = ((d1 + d2) - xx / 2) / 2; break;
          default: nd = (membr[i2] * d1 + membr[j2] * d2 - (membr[i2] * membr[j2] * xx) / (membr[i2] + membr[j2])) / (membr[i2] + membr[j2]);
        }
        diss[i2][k] = nd; diss[k][i2] = nd;
        if (i2 < k) { if (nd < dmin) { dmin = nd; jj = k; } }
        else if (nd < disnn[k]) { disnn[k] = nd; nn[k] = i2; } // nearest neighbour of i2 seen from the left (non-monotone methods)
      }
      membr[i2] += membr[j2]; disnn[i2] = dmin; nn[i2] = jj;
      for (let i = 0; i < n - 1; i++) {
        if (flag[i] && (nn[i] === i2 || nn[i] === j2)) {
          let dm = INF;
          for (let j = i + 1; j < n; j++) if (flag[j] && diss[i][j] < dm) { dm = diss[i][j]; jj = j; }
          nn[i] = jj; disnn[i] = dm;
        }
      }
    }
    return { ...hcass2(n, ia, ib), height: crit };
  }

  /** HCASS2: merges coded as hclust does (leaves negative, clusters by step) and the dendrogram leaf order (1-based). */
  function hcass2(n, ia, ib) {
    const iia = ia.slice(), iib = ib.slice();
    for (let i = 0; i < n - 2; i++) {
      const k = Math.min(ia[i], ib[i]);
      for (let j = i + 1; j < n - 1; j++) { if (ia[j] === k) iia[j] = -(i + 1); if (ib[j] === k) iib[j] = -(i + 1); }
    }
    for (let i = 0; i < n - 1; i++) { iia[i] = -iia[i]; iib[i] = -iib[i]; }
    for (let i = 0; i < n - 1; i++) {
      if (iia[i] > 0 && iib[i] < 0) { const k = iia[i]; iia[i] = iib[i]; iib[i] = k; }
      if (iia[i] > 0 && iib[i] > 0) { const k1 = Math.min(iia[i], iib[i]), k2 = Math.max(iia[i], iib[i]); iia[i] = k1; iib[i] = k2; }
    }
    const iorder = new Array(n).fill(0);
    iorder[0] = iia[n - 2]; iorder[1] = iib[n - 2]; let loc = 2;
    for (let i = n - 2; i >= 1; i--) {
      for (let j = 0; j < loc; j++) {
        if (iorder[j] === i) {
          iorder[j] = iia[i - 1];
          if (j === loc - 1) { loc += 1; iorder[loc - 1] = iib[i - 1]; }
          else { loc += 1; for (let k = loc - 1; k >= j + 2; k--) iorder[k] = iorder[k - 1]; iorder[j + 1] = iib[i - 1]; }
          break;
        }
      }
    }
    return { merge: iia.map((a, i) => [a, iib[i]]), order: iorder.map((v) => -v) };
  }

  /** dist(): full symmetric matrix between rows (arrays of numbers). kind: euclidean | manhattan | correlation (1 - Pearson r). */
  function dist(rows, kind = 'euclidean') {
    const n = rows.length, p = rows[0] ? rows[0].length : 0; const D = Array.from({ length: n }, () => new Array(n).fill(0));
    if (kind === 'correlation') {
      const m = rows.map((r) => { const mu = mean(r); const c = r.map((v) => v - mu); const ss = Math.sqrt(c.reduce((s, v) => s + v * v, 0)); return { c, ss }; });
      for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) { let s = 0; for (let k = 0; k < p; k++) s += m[i].c[k] * m[j].c[k]; const r = s / (m[i].ss * m[j].ss); D[i][j] = D[j][i] = 1 - r; }
      return D;
    }
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      let s = 0;
      if (kind === 'manhattan') for (let k = 0; k < p; k++) s += Math.abs(rows[i][k] - rows[j][k]);
      else { for (let k = 0; k < p; k++) { const d = rows[i][k] - rows[j][k]; s += d * d; } s = Math.sqrt(s); }
      D[i][j] = D[j][i] = s;
    }
    return D;
  }

  // R's round(x, d): nearest representable, exact ties to even
  function roundR(x, d) { const p = Math.pow(10, d); const m = x * p; if (Number.isInteger(m * 2) && !Number.isInteger(m)) { const f = Math.floor(m); return (f % 2 === 0 ? f : f + 1) / p; } return Number(x.toFixed(d)); }

  const HC_MAX_ROWS = 3000, HC_MAX_HEAT_ROWS = 2000, HC_MAX_COLUMNS = 60;
  function hcWalk(merge, n, k) { // apply the first n - k merges; group of every leaf, leader and joiner of every merge (1-based leaves)
    const cl = Array.from({ length: n }, (_, i) => i + 1); const members = new Array(n - 1); const leader = new Array(n - 1), joiner = new Array(n - 1);
    const get = (v) => (v < 0 ? [-v] : members[v - 1]);
    for (let s = 1; s <= n - 1; s++) {
      const ia = get(merge[s - 1][0]), ib = get(merge[s - 1][1]);
      const ra = Math.min(...ia), rb = Math.min(...ib);
      leader[s - 1] = Math.min(ra, rb); joiner[s - 1] = Math.max(ra, rb);
      members[s - 1] = ia.concat(ib);
      if (s <= n - k) { const g = cl[ia[0] - 1]; for (const leaf of ib) cl[leaf - 1] = g; }
    }
    return { cl, leader: leader.map((v) => v - 1), joiner: joiner.map((v) => v - 1) };
  }

  R.ops.hierarchical_cluster = (cols, args) => {
    const columns = (args.columns || []).map(String);
    if (columns.length < 2) throw new Error('need at least 2 continuous columns');
    if (columns.length > HC_MAX_COLUMNS) throw new Error(`at most ${HC_MAX_COLUMNS} columns; got ${columns.length}`);
    const method = args.method == null ? 'ward' : String(args.method);
    const distance = args.distance == null ? 'euclidean' : String(args.distance);
    const standardize = args.standardize == null ? true : args.standardize === true;
    let k = args.k == null ? 3 : Math.trunc(Number(args.k));
    if (!['ward', 'average', 'complete', 'single', 'centroid'].includes(method)) throw new Error(`unknown method '${method}'`);
    if (!['euclidean', 'manhattan', 'correlation'].includes(distance)) throw new Error(`unknown distance '${distance}'`);
    if (!Number.isFinite(k) || k < 1) throw new Error('k must be at least 1');
    for (const nm of columns) {
      if (!cols[nm]) throw new Error(`unknown column '${nm}'`);
      if (R.stats.colType(cols[nm]) !== 'continuous') throw new Error(`column '${nm}' is nominal; Hierarchical Clustering needs continuous columns`);
    }
    const numCols = columns.map((nm) => cols[nm].map((v) => (v == null ? null : typeof v === 'number' ? v : Number.isFinite(Number(v)) && String(v).trim() !== '' ? Number(v) : null)));
    const nRows = numCols[0].length;
    const pos = []; for (let i = 0; i < nRows; i++) if (numCols.every((c) => c[i] != null && Number.isFinite(c[i]))) pos.push(i + 1);
    const X = pos.map((r) => numCols.map((c) => c[r - 1]));
    const n = X.length, p = columns.length;
    if (n < 3) throw new Error(`need at least 3 rows with no missing values in the chosen columns; got ${n}`);
    if (n > HC_MAX_ROWS) throw new Error(`at most ${HC_MAX_ROWS} rows can be clustered; got ${n}. Use the Data Filter or a subset.`);
    k = Math.min(k, n);
    let labels = args.labels != null ? args.labels.map((v) => (v == null ? null : String(v))) : null;
    labels = labels && labels.length === nRows ? pos.map((r) => labels[r - 1]) : pos.map(String);
    const colv = (j) => X.map((row) => row[j]);
    const center = columns.map((_, j) => mean(colv(j)));
    const scaleRaw = columns.map((_, j) => sd(colv(j)));
    const isConst = scaleRaw.map((s) => !Number.isFinite(s) || s === 0);
    if (standardize) { const bad = isConst.indexOf(true); if (bad >= 0) throw new Error(`column '${columns[bad]}' is constant; remove it or turn off Standardize`); }
    const scale = scaleRaw.map((s, j) => (isConst[j] ? 1 : s));
    const Z = X.map((row) => row.map((v, j) => (v - center[j]) / scale[j]));
    const M = standardize ? Z : X;
    let D;
    if (distance === 'correlation') {
      if (p < 3) throw new Error('correlation distance needs at least 3 columns (with 2 columns every pair of rows correlates at 1 or -1)');
      D = dist(M, 'correlation');
      if (D.some((r) => r.some((v) => !Number.isFinite(v)))) throw new Error('a row has no variation across the chosen columns, so its correlation distance is undefined');
    } else D = dist(M, distance);
    let hc, heights;
    if (method === 'centroid') { hc = hclust(D.map((r) => r.map((v) => v * v)), 'centroid'); heights = hc.height.map((h) => Math.sqrt(Math.max(h, 0))); }
    else { hc = hclust(D, method === 'ward' ? 'ward.D2' : method); heights = hc.height; }
    const merge = hc.merge, ord = hc.order;
    const w = hcWalk(merge, n, k);
    const firstSeen = []; for (const o of ord) { const g = w.cl[o - 1]; if (!firstSeen.includes(g)) firstSeen.push(g); }
    const cluster = w.cl.map((g) => firstSeen.indexOf(g) + 1);
    const sizes = new Array(k).fill(0); for (const c of cluster) sizes[c - 1] += 1;
    const groupMeans = (Mx) => Array.from({ length: k }, (_, j) => { const rows = Mx.filter((_, i) => cluster[i] === j + 1); return columns.map((_, c) => (rows.length ? mean(rows.map((r) => r[c])) : NaN)); });
    const heatIdx = n <= HC_MAX_HEAT_ROWS ? Array.from({ length: n }, (_, i) => i + 1) : [...new Set(Array.from({ length: HC_MAX_HEAT_ROWS }, (_, i) => Math.round(1 + (n - 1) * i / (HC_MAX_HEAT_ROWS - 1))))];
    const mat = heatIdx.map((i) => Z[ord[i - 1] - 1].map((v) => roundR(v, 3)));
    return {
      n, n_rows: nRows, columns, method, distance, standardize, k,
      labels, row_index: pos.map((r) => r - 1),
      merge, heights, order: ord.map((o) => o - 1), cluster, sizes,
      means_z: groupMeans(Z), means_raw: groupMeans(X), center, scale,
      history: { clusters: Array.from({ length: n - 1 }, (_, i) => n - (i + 1)), distance: heights, leader: w.leader, joiner: w.joiner },
      matrix: mat, heat_rows: heatIdx.map((i) => i - 1), heat_thinned: n > HC_MAX_HEAT_ROWS,
      height_scale: method === 'centroid' ? 'distance (centroid is computed on squared distances)' : 'distance',
    };
  };

  R.algo.hclust = hclust;
  R.algo.hcass2 = hcass2;
  R.algo.dist = dist;
  R.algo.roundR = roundR;
})(typeof StemleafR !== 'undefined' ? StemleafR : window.StemleafR);
