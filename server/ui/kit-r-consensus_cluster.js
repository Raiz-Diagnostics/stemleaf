/* Stemleaf: consensus clustering in JavaScript, for saved documents (html=true) with no server behind them.
   R.ops.consensus_cluster matches server/r/op_consensus_cluster.R step for step (header comment there); server/r/compare.mjs
   consensus_cluster proves it against R to 1e-9. One seeded stream (R.algo.mulberry32 from kit-r-doe.js, the generator R uses
   in op_doe.R) drives every draw, in the fixed order: per resample the samples, then the features (when feature_fraction < 1),
   then for k-means the initial centers for k = 2..k_max and each start. Clustering of the drawn samples is R's hclust
   (R.algo.hclust, a port of the Fortran) or Lloyd's k-means written out here; the final clusters come from hclust (average) on
   1 - consensus. Relies on R.algo.hclust and R.algo.dist (kit-r-cluster.js), R.algo.fisher2x2 (kit-r-fit.js), R.dist.pchisq. */
(function (R) {
  'use strict';
  const { mean, sd } = R.stats;
  const MAX_SAMPLES = 300, MAX_FEATURES = 5000, MAX_RESAMPLES = 500, MAX_K = 12, MAX_WORK = 1.5e9;

  function draw(rng, n, m) { // first m positions of a Fisher-Yates shuffle of 1..n (returned 0-based), one draw per position
    const p = Array.from({ length: n }, (_, i) => i);
    for (let i = 1; i <= m; i++) { const j = i + Math.floor(rng() * (n - i + 1)); const t = p[i - 1]; p[i - 1] = p[j - 1]; p[j - 1] = t; }
    return p.slice(0, m);
  }
  const sortNum = (a) => a.slice().sort((x, y) => x - y);

  /** Lloyd's algorithm on rows A (m rows of q values). Cluster numbers 1..k of the best start (ties: the earlier start). */
  function kmeans(A, k, starts, rng, iterMax = 100) {
    const m = A.length, q = A[0].length; let best = null, bestW = Infinity;
    for (let s = 0; s < starts; s++) {
      const init = draw(rng, m, k);
      const cen = init.map((i) => Float64Array.from(A[i]));
      let lab = new Int32Array(m);
      for (let it = 1; it <= iterMax; it++) {
        const nl = new Int32Array(m);
        for (let i = 0; i < m; i++) {
          const row = A[i]; let bd = Infinity, bl = 1;
          for (let c = 0; c < k; c++) { const ce = cen[c]; let d = 0; for (let j = 0; j < q; j++) { const t = row[j] - ce[j]; d += t * t; } if (d < bd) { bd = d; bl = c + 1; } }
          nl[i] = bl;
        }
        if (it > 1) { let same = true; for (let i = 0; i < m; i++) if (nl[i] !== lab[i]) { same = false; break; } if (same) break; }
        lab = nl;
        for (let c = 0; c < k; c++) {
          let cnt = 0; const acc = new Float64Array(q);
          for (let i = 0; i < m; i++) if (lab[i] === c + 1) { cnt++; const row = A[i]; for (let j = 0; j < q; j++) acc[j] += row[j]; }
          if (cnt > 0) { for (let j = 0; j < q; j++) cen[c][j] = acc[j] / cnt; }
        }
      }
      let w = 0;
      for (let i = 0; i < m; i++) { const row = A[i], ce = cen[lab[i] - 1]; for (let j = 0; j < q; j++) { const t = row[j] - ce[j]; w += t * t; } }
      if (w < bestW) { bestW = w; best = lab; }
    }
    return Array.from(best);
  }

  /** The merges of an hclust tree applied one at a time; group labels (first leaf of each group) once k clusters remain, for each k in ks. */
  function cutAll(merge, m, ks) {
    const lab = Array.from({ length: m }, (_, i) => i + 1), members = new Array(m - 1), out = {};
    const get = (v) => (v < 0 ? [-v] : members[v - 1]);
    for (let s = 1; s <= m - 1; s++) {
      const ia = get(merge[s - 1][0]), ib = get(merge[s - 1][1]);
      members[s - 1] = ia.concat(ib);
      const g = lab[ia[0] - 1]; for (const leaf of ib) lab[leaf - 1] = g;
      const left = m - s; if (ks.includes(left)) out[left] = lab.slice();
    }
    return out;
  }
  const choose2 = (x) => (x * (x - 1)) / 2;
  const numVal = (v) => (v == null ? null : typeof v === 'number' ? v : Number.isFinite(Number(v)) && String(v).trim() !== '' ? Number(v) : null);

  R.ops.consensus_cluster = (cols, args) => {
    const columns = (args.columns || []).map(String), compare = (args.compare || []).map(String);
    const na = (v, d) => (v == null ? d : Number(v));
    let kMax = na(args.k_max, 6), H = na(args.resamples, 100); const itemFraction = na(args.item_fraction, 0.8), featureFraction = na(args.feature_fraction, 1);
    let starts = na(args.starts, 3); const seed = na(args.seed, 1234), pacLow = na(args.pac_low, 0.1), pacHigh = na(args.pac_high, 0.9);
    const topFeatures = args.top_features == null ? null : Number(args.top_features);
    const algorithm = args.algorithm == null ? 'hc' : String(args.algorithm), linkage = args.linkage == null ? 'average' : String(args.linkage);
    const distance = args.distance == null ? 'euclidean' : String(args.distance), scaleMode = args.scale == null ? 'zscore' : String(args.scale);
    if (!['hc', 'kmeans'].includes(algorithm)) throw new Error(`unknown algorithm '${algorithm}'; use hc or kmeans`);
    if (!['average', 'complete', 'ward', 'single'].includes(linkage)) throw new Error(`unknown linkage '${linkage}'`);
    if (!['euclidean', 'correlation'].includes(distance)) throw new Error(`unknown distance '${distance}'; use euclidean or correlation`);
    if (!['zscore', 'center', 'none'].includes(scaleMode)) throw new Error(`unknown scale '${scaleMode}'; use zscore, center or none`);
    if (!Number.isFinite(kMax) || kMax !== Math.floor(kMax) || kMax < 2 || kMax > MAX_K) throw new Error(`k_max must be a whole number from 2 to ${MAX_K}`);
    if (!Number.isFinite(H) || H !== Math.floor(H) || H < 10 || H > MAX_RESAMPLES) throw new Error(`resamples must be a whole number from 10 to ${MAX_RESAMPLES}`);
    if (!Number.isFinite(itemFraction) || itemFraction < 0.5 || itemFraction > 0.95) throw new Error('item_fraction must be from 0.5 to 0.95');
    if (!Number.isFinite(featureFraction) || featureFraction < 0.1 || featureFraction > 1) throw new Error('feature_fraction must be from 0.1 to 1');
    if (!Number.isFinite(starts) || starts !== Math.floor(starts) || starts < 1 || starts > 10) throw new Error('starts must be a whole number from 1 to 10');
    if (!Number.isFinite(seed) || seed !== Math.floor(seed) || seed < 0 || seed > 2147483647) throw new Error('seed must be a whole number from 0 to 2147483647');
    if (!Number.isFinite(pacLow) || !Number.isFinite(pacHigh) || pacLow < 0 || pacHigh > 1 || pacLow >= pacHigh) throw new Error('pac_low and pac_high must satisfy 0 <= pac_low < pac_high <= 1');
    if (topFeatures != null && (topFeatures !== Math.floor(topFeatures) || topFeatures < 3)) throw new Error('top_features must be a whole number of at least 3');
    if (columns.length < 3) throw new Error('need at least 3 feature columns');
    if (columns.length > MAX_FEATURES) throw new Error(`at most ${MAX_FEATURES} feature columns; got ${columns.length}. Filter to the most variable or the expressed features with the matrix tools first, or set top_features.`);
    for (const nm of columns) {
      if (!cols[nm]) throw new Error(`unknown column '${nm}'`);
      if (R.stats.colType(cols[nm]) !== 'continuous') throw new Error(`column '${nm}' is nominal; Consensus Clustering needs continuous feature columns`);
    }
    const numCols = columns.map((nm) => cols[nm].map(numVal));
    const nRows = numCols[0].length;
    const pos = []; for (let i = 0; i < nRows; i++) if (numCols.every((c) => c[i] != null && Number.isFinite(c[i]))) pos.push(i);
    const n = pos.length;
    if (n < 10) throw new Error(`need at least 10 samples with no missing values in the chosen features; got ${n}`);
    if (n > MAX_SAMPLES) throw new Error(`at most ${MAX_SAMPLES} samples can be clustered; got ${n}. Use the Data Filter or a subset.`);
    let labels = args.labels != null ? args.labels.map((v) => (v == null ? null : String(v))) : null;
    labels = labels && labels.length === nRows ? pos.map((r) => labels[r]) : pos.map((r) => String(r + 1));
    const colv = (j) => pos.map((r) => numCols[j][r]);
    let countLike = true, allInt = 0, total = 0, maxv = -Infinity;
    for (let j = 0; j < columns.length; j++) for (const v of colv(j)) { if (v < 0) countLike = false; if (v === Math.round(v)) allInt++; total++; if (v > maxv) maxv = v; }
    countLike = countLike && allInt / total >= 0.99 && maxv >= 50;
    const sdv = columns.map((_, j) => sd(colv(j)));
    const isConst = sdv.map((s) => !Number.isFinite(s) || s === 0);
    const droppedConstant = columns.filter((_, j) => isConst[j]);
    let keep = []; isConst.forEach((c, j) => { if (!c) keep.push(j); });
    if (keep.length < 3) throw new Error('fewer than 3 features vary across the samples; nothing to cluster');
    let topApplied = false;
    if (topFeatures != null && topFeatures < keep.length) {
      const ranked = keep.map((j, idx) => ({ j, v: sdv[j] * sdv[j], idx })).sort((a, b) => (b.v - a.v) || (a.idx - b.idx));
      keep = ranked.slice(0, topFeatures).map((o) => o.j).sort((a, b) => a - b); topApplied = true;
    }
    const features = keep.map((j) => columns[j]); const p = keep.length;
    const centers = keep.map((j) => mean(colv(j))); const scl = keep.map((j) => sdv[j]);
    const Z = Array.from({ length: n }, () => new Float64Array(p));
    keep.forEach((j, f) => { const v = colv(j); for (let i = 0; i < n; i++) Z[i][f] = scaleMode === 'zscore' ? (v[i] - centers[f]) / scl[f] : scaleMode === 'center' ? v[i] - centers[f] : v[i]; });
    const m = Math.floor(itemFraction * n + 1e-9);
    const q = featureFraction < 1 ? Math.max(2, Math.floor(featureFraction * p + 1e-9)) : p;
    if (m <= kMax) throw new Error(`k_max (${kMax}) must be smaller than the subsample size (${m} samples of ${n}); lower k_max or raise item_fraction`);
    if (distance === 'correlation' && algorithm === 'hc' && q < 3) throw new Error('correlation distance needs at least 3 features per resample');
    const ks = []; for (let k = 2; k <= kMax; k++) ks.push(k); const nk = ks.length;
    const sumK = ks.reduce((s, k) => s + k, 0);
    const work0 = algorithm === 'hc' ? H * m * m * ((q < p ? q : 8) + (kMax - 1)) + n * n * p : H * m * q * starts * sumK * 8 + H * m * m * (8 + (kMax - 1));
    const work = work0 + 4000 * H * (m + (q < p ? q : 0) + (algorithm === 'kmeans' ? starts * sumK : 0));
    if (work > MAX_WORK) throw new Error(`this run is too large (estimated work ${(work / 1e6).toFixed(0)} million units, limit ${(MAX_WORK / 1e6).toFixed(0)} million): ${n} samples, ${p} features, ${H} resamples, k_max ${kMax}${algorithm === 'kmeans' ? `, ${starts} starts` : ''}. Lower the resamples, k_max or the number of features (top_features), or filter with the matrix tools first.`);

    let Dfull = null;
    if (algorithm === 'hc' && q === p) {
      Dfull = R.algo.dist(Z, distance);
      if (distance === 'correlation' && Dfull.some((r) => r.some((v) => !Number.isFinite(v)))) throw new Error('a sample has no variation across the chosen features, so its correlation distance is undefined');
    }
    const hmethod = linkage === 'ward' ? 'ward.D2' : linkage;
    const rng = R.algo.mulberry32(seed);
    const Mk = ks.map(() => new Int32Array(n * n)), I = new Int32Array(n * n);
    for (let h = 0; h < H; h++) {
      const sub = sortNum(draw(rng, n, m));
      const feat = q < p ? sortNum(draw(rng, p, q)) : null;
      let labs;
      if (algorithm === 'hc') {
        let D;
        if (Dfull) D = sub.map((a) => sub.map((b) => Dfull[a][b]));
        else {
          const Zs = sub.map((a) => feat.map((f) => Z[a][f]));
          D = R.algo.dist(Zs, distance);
          if (distance === 'correlation' && D.some((r) => r.some((v) => !Number.isFinite(v)))) throw new Error('a sample has no variation across the drawn features, so its correlation distance is undefined; raise feature_fraction');
        }
        const hc = R.algo.hclust(D, hmethod);
        const cuts = cutAll(hc.merge, m, ks);
        labs = ks.map((k) => cuts[k]);
      } else {
        const A = sub.map((a) => (feat ? Float64Array.from(feat.map((f) => Z[a][f])) : Z[a]));
        labs = ks.map((k) => kmeans(A, k, starts, rng));
      }
      for (let a = 0; a < m; a++) { const ra = sub[a] * n; for (let b = 0; b < m; b++) I[ra + sub[b]]++; }
      for (let ki = 0; ki < nk; ki++) { const lab = labs[ki], M = Mk[ki]; for (let a = 0; a < m; a++) { const ra = sub[a] * n, la = lab[a]; for (let b = 0; b < m; b++) if (lab[b] === la) M[ra + sub[b]]++; } }
    }
    const N = (n * (n - 1)) / 2;
    const upIdx = []; for (let j = 1; j < n; j++) for (let i = 0; i < j; i++) upIdx.push([i, j]); // column-major upper triangle, as R's upper.tri
    let never = 0; for (const [i, j] of upIdx) if (I[i * n + j] === 0) never++;
    const perK = [], pac = [], area = [];
    ks.forEach((k, ki) => {
      const M = Mk[ki];
      const C = Array.from({ length: n }, (_, i) => new Float64Array(n));
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) C[i][j] = i === j ? 1 : I[i * n + j] > 0 ? M[i * n + j] / I[i * n + j] : 0;
      const vals = upIdx.map(([i, j]) => C[i][j]);
      let sv = 0; for (const v of vals) sv += v;
      const ar = 1 - sv / N; area.push(ar);
      let amb = 0; for (const v of vals) if (v > pacLow && v < pacHigh) amb++;
      const pc = amb / N; pac.push(pc);
      const v100 = vals.map((v) => v * 100); const cdf = [];
      for (let g = 0; g <= 100; g++) { let c = 0; for (const v of v100) if (v <= g + 1e-9) c++; cdf.push(c / N); }
      const Dc = C.map((r) => Array.from(r, (v) => 1 - v));
      const hf = R.algo.hclust(Dc, 'average');
      const ord = hf.order;
      const grp = cutAll(hf.merge, n, [k])[k];
      const firstSeen = []; for (const o of ord) { const g = grp[o - 1]; if (!firstSeen.includes(g)) firstSeen.push(g); }
      const cl = grp.map((g) => firstSeen.indexOf(g) + 1);
      const sizes = new Array(k).fill(0); for (const c of cl) sizes[c - 1]++;
      const clc = [];
      for (let c = 1; c <= k; c++) {
        const idx = []; cl.forEach((v, i) => { if (v === c) idx.push(i); });
        if (idx.length < 2) { clc.push(null); continue; }
        const xs = []; for (let b = 1; b < idx.length; b++) for (let a = 0; a < b; a++) xs.push(C[idx[a]][idx[b]]);
        clc.push(mean(xs));
      }
      const ic = Array.from({ length: n }, () => new Array(k).fill(null));
      for (let c = 1; c <= k; c++) {
        const idx = []; cl.forEach((v, i) => { if (v === c) idx.push(i); });
        for (let i = 0; i < n; i++) { const other = idx.filter((x) => x !== i); if (other.length > 0) ic[i][c - 1] = mean(other.map((x) => C[i][x])); }
      }
      const sil = new Array(n).fill(0);
      for (let i = 0; i < n; i++) {
        if (sizes[cl[i] - 1] < 2) continue;
        const own = []; const byC = Array.from({ length: k }, () => []);
        for (let j = 0; j < n; j++) { byC[cl[j] - 1].push(Dc[i][j]); if (cl[j] === cl[i] && j !== i) own.push(Dc[i][j]); }
        const a = mean(own); let b = Infinity;
        for (let c = 1; c <= k; c++) if (c !== cl[i]) { const bc = mean(byC[c - 1]); if (bc < b) b = bc; }
        const mx = Math.max(a, b); sil[i] = mx === 0 ? 0 : (b - a) / mx;
      }
      const silc = []; for (let c = 1; c <= k; c++) silc.push(mean(sil.filter((_, i) => cl[i] === c)));
      perK.push({
        k, co: upIdx.map(([i, j]) => M[i * n + j]), order: ord.map((o) => o - 1), cluster: cl, sizes, pac: pc, area: ar, cdf,
        cluster_consensus: clc, item_consensus: ic, silhouette: sil, silhouette_cluster: silc, silhouette_mean: mean(sil),
      });
    });
    const delta = ks.map((_, i) => (i === 0 ? area[0] : area[i - 1] === 0 ? null : (area[i] - area[i - 1]) / area[i - 1]));
    perK.forEach((o, i) => { o.delta_area = delta[i]; });
    let best = 0; for (let i = 1; i < nk; i++) if (pac[i] < pac[best] - 1e-12) best = i;

    const cmp = compare.map((nm) => {
      if (!cols[nm]) throw new Error(`unknown column '${nm}'`);
      if (R.stats.colType(cols[nm]) === 'continuous') throw new Error(`column '${nm}' is continuous; compare needs a nominal column (set its type to nominal with column_info)`);
      const v = pos.map((r) => (cols[nm][r] == null ? null : String(cols[nm][r])));
      const have = v.map((x) => x != null && x !== '');
      const lev = [...new Set(v.filter((x, i) => have[i]))].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
      if (lev.length > 30) throw new Error(`column '${nm}' has ${lev.length} levels; compare at most 30`);
      const L = lev.length;
      const per = ks.map((k, ki) => {
        const cl = perK[ki].cluster; const tab = Array.from({ length: k }, () => new Array(L).fill(0));
        for (let i = 0; i < n; i++) if (have[i]) tab[cl[i] - 1][lev.indexOf(v[i])]++;
        let nn = 0; for (const r of tab) for (const x of r) nn += x;
        const rs = tab.map((r) => r.reduce((s, x) => s + x, 0)), cs = lev.map((_, j) => tab.reduce((s, r) => s + r[j], 0));
        let sij = 0; for (const r of tab) for (const x of r) sij += choose2(x);
        const sa = rs.reduce((s, x) => s + choose2(x), 0), sb = cs.reduce((s, x) => s + choose2(x), 0);
        const expc = (sa * sb) / choose2(nn), mxi = (sa + sb) / 2;
        const ari = nn < 2 ? null : mxi === expc ? 1 : (sij - expc) / (mxi - expc);
        const o = { k, table: tab, ari };
        if (L >= 2 && nn > 0) {
          let st = 0, small = 0; for (let i = 0; i < k; i++) for (let j = 0; j < L; j++) { const e = (rs[i] * cs[j]) / nn; st += ((tab[i][j] - e) ** 2) / e; if (e < 5) small++; }
          const df = (k - 1) * (L - 1);
          o.chisq = st; o.df = df; o.p_chisq = R.dist.pchisq(st, df, false); o.small_expected = small / (k * L);
          if (k === 2 && L === 2) o.p_fisher = R.algo.fisher2x2(tab).two;
        }
        return o;
      });
      return { name: nm, levels: lev, n: have.filter(Boolean).length, per_k: per };
    });
    return {
      n, n_rows: nRows, p, p_given: columns.length, dropped_constant: droppedConstant, top_applied: topApplied, count_like: countLike,
      labels, row_index: pos, algorithm, linkage, distance, scale: scaleMode, resamples: H, item_fraction: itemFraction,
      feature_fraction: featureFraction, k_max: kMax, starts, seed, subsample: m, features_per_resample: q, pac_low: pacLow, pac_high: pacHigh,
      ks, pairs: N, never_drawn: never, draws: upIdx.map(([i, j]) => I[i * n + j]),
      per_k: perK, recommended_k: ks[best], pac, area, delta_area: delta, compare: cmp, work,
    };
  };
})(typeof StemleafR !== 'undefined' ? StemleafR : window.StemleafR);
