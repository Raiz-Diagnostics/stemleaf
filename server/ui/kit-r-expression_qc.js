/* Stemleaf: the Expression QC R op in JavaScript, for saved documents (html=true) with no server behind them. Matches
   server/r/op_expression_qc.R step by step (the rules, their wording and the methods are documented at the top of that
   file); server/r/compare.mjs expression_qc proves it against R (1e-9 relative, advice text exactly).
   Op: expression_qc. Uses R.dist (pf, pchisq), R.stats (mean, sd), R.algo.hclust (kit-r-cluster.js) and R.algo.fmtG
   (kit-r-fit.js), the last two read at call time. Own numerics: type 7 quantiles written out, a binned Gaussian density,
   and a symmetric eigen decomposition by Householder reduction and the implicit QL algorithm (tred2 and tql2 as in JAMA,
   O(n^3), so the dual-form principal components of 500 samples take a moment, not minutes). */
(function (R) {
  'use strict';
  const { mean, sd } = R.stats;
  const { pf, pchisq } = R.dist;
  const MAX_SAMPLES = 500, MAX_FEATURES = 5000, GRID = 128, MAX_PC = 10;

  /** C's %g with R's rounding of an exact tie (half to even on the binary value); toPrecision rounds a tie up. */
  const g = (v, d = 3) => {
    if (Number.isFinite(v) && v !== 0) {
      const dig = Math.abs(v).toExponential(80).split('e')[0].replace('.', '');
      if (dig[d] === '5' && /^0*$/.test(dig.slice(d + 1)) && Number(dig[d - 1]) % 2 === 0) { const t = Number(`${v < 0 ? '-' : ''}${dig.slice(0, 1)}.${dig.slice(1, d)}e${Math.abs(v).toExponential(80).split('e')[1]}`); if (Number.isFinite(t)) v = t; }
    }
    return R.algo.fmtG(v, d);
  };
  const ptxt = (p) => (p < 0.0001 ? 'p < .0001' : `p = ${p.toFixed(4)}`);
  const pl = (n, one, many) => (n === 1 ? one : many);
  const list = (v, k = 5) => { v = v.map(String); return v.length <= k ? v.join(', ') : `${v.slice(0, k).join(', ')} and ${v.length - k} more`; };
  const fin = (x) => (Number.isFinite(x) ? x : null);
  const toNum = (x) => (x == null ? NaN : typeof x === 'number' ? x : String(x).trim() !== '' && Number.isFinite(Number(x)) ? Number(x) : NaN);
  const chr = (v) => v.map((x) => (x == null ? null : String(x)));
  const sortedNum = (a) => Float64Array.from(a).sort();
  const sortedLevels = (vals) => [...new Set(vals)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  /** order() of a numeric vector with ties broken by position */
  const orderBy = (idx, key) => idx.slice().sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : a - b));

  function q7(xs, p) { // R quantile type 7 of an ascending vector, no fuzz
    const n = xs.length, h = (n - 1) * p, lo = Math.floor(h);
    if (lo >= n - 1) return xs[n - 1];
    return xs[lo] + (h - lo) * (xs[lo + 1] - xs[lo]);
  }
  const median = (x) => q7(sortedNum(x), 0.5);
  const mad = (x) => { const m = median(x); return 1.4826 * median(Array.from(x, (v) => Math.abs(v - m))); };
  function box(x) {
    const xs = sortedNum(x), q1 = q7(xs, 0.25), md = q7(xs, 0.5), q3 = q7(xs, 0.75), iqr = q3 - q1, lo = q1 - 1.5 * iqr, hi = q3 + 1.5 * iqr;
    let wl = Infinity, wh = -Infinity, nl = 0, nh = 0;
    for (let i = 0; i < xs.length; i++) { const v = xs[i]; if (v < lo) nl++; else if (v > hi) nh++; else { if (v < wl) wl = v; if (v > wh) wh = v; } }
    return { minimum: xs[0], q1, median: md, q3, maximum: xs[xs.length - 1], whisker_low: wl, whisker_high: wh, n_low: nl, n_high: nh };
  }

  /** Eigen decomposition of a symmetric matrix: { values (descending), vectors: V[i][j] = component i of eigenvector j }. */
  function eigenSym(S) {
    const n = S.length;
    const V = S.map((r) => Float64Array.from(r)); const d = new Float64Array(n), e = new Float64Array(n);
    // tred2: Householder reduction to tridiagonal form
    for (let j = 0; j < n; j++) d[j] = V[n - 1][j];
    for (let i = n - 1; i > 0; i--) {
      let scale = 0, h = 0;
      for (let k = 0; k < i; k++) scale += Math.abs(d[k]);
      if (scale === 0) {
        e[i] = d[i - 1];
        for (let j = 0; j < i; j++) { d[j] = V[i - 1][j]; V[i][j] = 0; V[j][i] = 0; }
      } else {
        for (let k = 0; k < i; k++) { d[k] /= scale; h += d[k] * d[k]; }
        let f = d[i - 1], gg = Math.sqrt(h);
        if (f > 0) gg = -gg;
        e[i] = scale * gg; h -= f * gg; d[i - 1] = f - gg;
        for (let j = 0; j < i; j++) e[j] = 0;
        for (let j = 0; j < i; j++) {
          f = d[j]; V[j][i] = f; gg = e[j] + V[j][j] * f;
          for (let k = j + 1; k <= i - 1; k++) { gg += V[k][j] * d[k]; e[k] += V[k][j] * f; }
          e[j] = gg;
        }
        f = 0;
        for (let j = 0; j < i; j++) { e[j] /= h; f += e[j] * d[j]; }
        const hh = f / (h + h);
        for (let j = 0; j < i; j++) e[j] -= hh * d[j];
        for (let j = 0; j < i; j++) {
          f = d[j]; gg = e[j];
          for (let k = j; k <= i - 1; k++) V[k][j] -= f * e[k] + gg * d[k];
          d[j] = V[i - 1][j]; V[i][j] = 0;
        }
      }
      d[i] = h;
    }
    for (let i = 0; i < n - 1; i++) {
      V[n - 1][i] = V[i][i]; V[i][i] = 1;
      const h = d[i + 1];
      if (h !== 0) {
        for (let k = 0; k <= i; k++) d[k] = V[k][i + 1] / h;
        for (let j = 0; j <= i; j++) {
          let gg = 0;
          for (let k = 0; k <= i; k++) gg += V[k][i + 1] * V[k][j];
          for (let k = 0; k <= i; k++) V[k][j] -= gg * d[k];
        }
      }
      for (let k = 0; k <= i; k++) V[k][i + 1] = 0;
    }
    for (let j = 0; j < n; j++) { d[j] = V[n - 1][j]; V[n - 1][j] = 0; }
    V[n - 1][n - 1] = 1; e[0] = 0;
    // tql2: implicit QL on the tridiagonal matrix
    for (let i = 1; i < n; i++) e[i - 1] = e[i];
    e[n - 1] = 0;
    let f = 0, tst1 = 0; const eps = Math.pow(2, -52);
    for (let l = 0; l < n; l++) {
      tst1 = Math.max(tst1, Math.abs(d[l]) + Math.abs(e[l]));
      let m = l; while (m < n) { if (Math.abs(e[m]) <= eps * tst1) break; m++; }
      if (m > l) {
        let iter = 0;
        do {
          iter++;
          let gg = d[l], p = (d[l + 1] - gg) / (2 * e[l]), r = Math.hypot(p, 1);
          if (p < 0) r = -r;
          d[l] = e[l] / (p + r); d[l + 1] = e[l] * (p + r);
          const dl1 = d[l + 1]; let h = gg - d[l];
          for (let i = l + 2; i < n; i++) d[i] -= h;
          f += h; p = d[m];
          let c = 1, c2 = c, c3 = c; const el1 = e[l + 1]; let s = 0, s2 = 0;
          for (let i = m - 1; i >= l; i--) {
            c3 = c2; c2 = c; s2 = s;
            gg = c * e[i]; h = c * p; r = Math.hypot(p, e[i]);
            e[i + 1] = s * r; s = e[i] / r; c = p / r;
            p = c * d[i] - s * gg; d[i + 1] = h + s * (c * gg + s * d[i]);
            for (let k = 0; k < n; k++) { const row = V[k]; h = row[i + 1]; row[i + 1] = s * row[i] + c * h; row[i] = c * row[i] - s * h; }
          }
          p = -s * s2 * c3 * el1 * e[l] / dl1; e[l] = s * p; d[l] = c * p;
        } while (Math.abs(e[l]) > eps * tst1 && iter < 200);
      }
      d[l] += f; e[l] = 0;
    }
    const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => d[b] - d[a] || a - b);
    return { values: order.map((i) => d[i]), vectors: V.map((row) => order.map((i) => row[i])) };
  }

  R.ops.expression_qc = (cols, args) => {
    const features = [].concat(args.features == null ? [] : args.features).map(String);
    if (features.length < 3) return { error: 'need at least 3 feature columns' };
    if (features.length > MAX_FEATURES) return { error: `at most ${MAX_FEATURES} features per call; got ${features.length}. Filter to the top-variance or expressed features with the matrix tools first.` };
    for (const nm of features) if (cols[nm] == null) return { error: `unknown column '${nm}'` };
    const detect = args.detect == null ? 0 : Number(args.detect);
    const corMethod = args.cor_method == null ? 'pearson' : String(args.cor_method);
    if (corMethod !== 'pearson' && corMethod !== 'spearman') return { error: `unknown correlation method '${corMethod}'` };
    const doScale = args.scale === true, doLog2 = args.log2 === true;
    const kmad = args.outlier_mads == null ? 3 : Number(args.outlier_mads);
    if (!Number.isFinite(kmad) || kmad <= 0) return { error: 'outlier_mads must be above 0' };
    let ncomp = args.n_components == null ? 5 : Math.trunc(Number(args.n_components));
    if (!Number.isFinite(ncomp) || ncomp < 2) ncomp = 2;
    if (ncomp > MAX_PC) ncomp = MAX_PC;

    const colsNum = features.map((nm) => Float64Array.from(cols[nm], toNum)); // p columns of n values, NaN = missing
    const p = features.length, n = colsNum[0].length;
    for (const c of colsNum) for (let i = 0; i < n; i++) if (!Number.isFinite(c[i])) c[i] = NaN;
    if (n < 4) return { error: `need at least 4 samples (rows); got ${n}` };
    if (n > MAX_SAMPLES) return { error: `at most ${MAX_SAMPLES} samples per call; got ${n}. Use the Data Filter or a subset.` };
    let nn = 0; for (const c of colsNum) for (let i = 0; i < n; i++) if (!Number.isNaN(c[i])) nn++;
    if (nn === 0) return { error: 'every feature value is missing' };

    const labCol = args.sample != null && cols[args.sample] != null ? chr(cols[args.sample]) : null;
    const lab = Array.from({ length: n }, (_, i) => (labCol && labCol[i] != null && labCol[i] !== '' ? labCol[i] : `row ${i + 1}`));

    // scale of the values as given
    let neg = 0, wholeN = 0, mx = -Infinity, mn = Infinity;
    for (const c of colsNum) for (let i = 0; i < n; i++) { const v = c[i]; if (Number.isNaN(v)) continue; if (v < 0) neg++; if (v >= 0 && v === Math.floor(v)) wholeN++; if (v > mx) mx = v; if (v < mn) mn = v; }
    const whole = wholeN / nn;
    const kind = neg === 0 && whole >= 0.95 && mx >= 100 ? 'counts' : neg === 0 && mx >= 100 ? 'linear' : 'log';
    let libRatio = null;
    if (kind !== 'log') {
      let tmin = Infinity, tmax = -Infinity;
      for (let i = 0; i < n; i++) { let t = 0; for (const c of colsNum) if (!Number.isNaN(c[i])) t += c[i]; if (t < tmin) tmin = t; if (t > tmax) tmax = t; }
      if (tmin > 0) libRatio = tmax / tmin;
    }
    const scaleInfo = { kind, whole_fraction: whole, minimum: mn, maximum: mx, n_negative: neg, library_ratio: libRatio };
    if (doLog2) {
      if (neg > 0) return { error: `log2(x + 1) needs non-negative values; found ${neg} negative` };
      for (const c of colsNum) for (let i = 0; i < n; i++) if (!Number.isNaN(c[i])) c[i] = Math.log2(c[i] + 1);
    }

    // per sample summaries and RLE
    const fmed = colsNum.map((c) => { const v = []; for (let i = 0; i < n; i++) if (!Number.isNaN(c[i])) v.push(c[i]); return v.length ? median(v) : NaN; });
    const per = [];
    for (let i = 0; i < n; i++) {
      const v = [], r = [];
      for (let j = 0; j < p; j++) { const x = colsNum[j][i]; if (!Number.isNaN(x)) { v.push(x); const d = x - fmed[j]; if (!Number.isNaN(d)) r.push(d); } }
      if (!v.length) return { error: `sample ${lab[i]} has no values` };
      const b = box(v), rb = box(r); let tot = 0, det = 0; for (const x of v) { tot += x; if (x > detect) det++; }
      per.push({ n_values: v.length, total: tot, mean: mean(v), detected: det, ...b, rle_q1: rb.q1, rle_median: rb.median, rle_q3: rb.q3, rle_whisker_low: rb.whisker_low, rle_whisker_high: rb.whisker_high, rle_n_low: rb.n_low, rle_n_high: rb.n_high });
    }
    const pcol = (key) => per.map((s) => s[key]);

    // density curves on a shared grid
    const allv = new Float64Array(nn); { let k = 0; for (const c of colsNum) for (let i = 0; i < n; i++) if (!Number.isNaN(c[i])) allv[k++] = c[i]; }
    const srt = allv.slice().sort(); const sdv = sd(allv), iq = q7(srt, 0.75) - q7(srt, 0.25);
    let bw = 0.9 * Math.min(sdv, iq / 1.34) * Math.pow(p, -0.2);
    if (!Number.isFinite(bw) || bw <= 0) bw = 0.9 * sdv * Math.pow(p, -0.2);
    if (!Number.isFinite(bw) || bw <= 0) bw = 1;
    const glo = srt[0] - 3 * bw, ghi = srt[srt.length - 1] + 3 * bw, dx = (ghi - glo) / (GRID - 1);
    const gx = Array.from({ length: GRID }, (_, i) => glo + i * dx);
    const kern = Array.from({ length: GRID }, (_, d) => Math.exp(-0.5 * Math.pow((d * dx) / bw, 2)) / (bw * Math.sqrt(2 * Math.PI)));
    const dens = [];
    for (let i = 0; i < n; i++) {
      const cnt = new Float64Array(GRID); let m = 0;
      for (let j = 0; j < p; j++) { const x = colsNum[j][i]; if (Number.isNaN(x)) continue; let idx = Math.floor((x - glo) / dx + 0.5); if (idx < 0) idx = 0; if (idx > GRID - 1) idx = GRID - 1; cnt[idx]++; m++; }
      const y = new Array(GRID);
      for (let a = 0; a < GRID; a++) { let s = 0; for (let b = 0; b < GRID; b++) if (cnt[b] !== 0) s += cnt[b] * kern[Math.abs(a - b)]; y[a] = s / m; }
      dens.push(y);
    }

    // features present in every sample and not constant
    const keep = [];
    for (let j = 0; j < p; j++) { const c = colsNum[j]; let lo = Infinity, hi = -Infinity, bad = false; for (let i = 0; i < n; i++) { const v = c[i]; if (Number.isNaN(v)) { bad = true; break; } if (v < lo) lo = v; if (v > hi) hi = v; } if (!bad && hi > lo) keep.push(j); }
    const q = keep.length;
    if (q < 3) return { error: `need at least 3 features with a value in every sample and some variation; found ${q}` };
    const fnames = keep.map((j) => features[j]);
    // rows (samples) x q
    const Wm = Array.from({ length: n }, (_, i) => { const r = new Float64Array(q); for (let a = 0; a < q; a++) r[a] = colsNum[keep[a]][i]; return r; });
    const Wr = corMethod === 'spearman' ? Wm.map((r) => Float64Array.from(R.stats.rankAverage(Array.from(r)))) : Wm;
    const Z = Wr.map((r) => { const m = mean(Array.from(r)); const z = new Float64Array(q); let s = 0; for (let a = 0; a < q; a++) { z[a] = r[a] - m; s += z[a] * z[a]; } s = Math.sqrt(s); if (s <= 0) return null; for (let a = 0; a < q; a++) z[a] /= s; return z; });
    const zbad = Z.findIndex((z) => z === null);
    if (zbad >= 0) return { error: `sample ${lab[zbad]} has the same value in every feature; correlations are undefined` };
    const Cm = Array.from({ length: n }, () => new Array(n));
    for (let i = 0; i < n; i++) { Cm[i][i] = 1; for (let j = i + 1; j < n; j++) { let s = 0; const a = Z[i], b = Z[j]; for (let t = 0; t < q; t++) s += a[t] * b[t]; s = Math.min(1, Math.max(-1, s)); Cm[i][j] = s; Cm[j][i] = s; } }
    const Dm = Cm.map((r, i) => r.map((v, j) => (i === j ? 0 : 1 - v)));
    const hc = R.algo.hclust(Dm, 'average');
    const medcor = Cm.map((r, i) => median(r.filter((_, j) => j !== i)));
    const mm = median(medcor), madc = mad(medcor), cutoff = mm - kmad * madc;
    const flagCor = madc > 0 ? medcor.map((v) => v < cutoff) : medcor.map(() => false);

    // principal components, dual form
    const X = Wm.map((r) => new Float64Array(q)); // centered (and scaled) copy, samples x features
    for (let a = 0; a < q; a++) {
      const col = new Array(n); for (let i = 0; i < n; i++) col[i] = Wm[i][a];
      const m = mean(col), s = doScale ? sd(col) : 1;
      for (let i = 0; i < n; i++) X[i][a] = (Wm[i][a] - m) / (doScale ? s : 1);
    }
    const Gm = Array.from({ length: n }, () => new Array(n));
    for (let i = 0; i < n; i++) for (let j = i; j < n; j++) { let s = 0; const a = X[i], b = X[j]; for (let t = 0; t < q; t++) s += a[t] * b[t]; s /= n - 1; Gm[i][j] = s; Gm[j][i] = s; }
    let totalVar = 0; for (let i = 0; i < n; i++) totalVar += Gm[i][i];
    const ev = eigenSym(Gm);
    let K = Math.min(ncomp, n - 1, q);
    while (K > 1 && !(ev.values[K - 1] > 1e-10 * ev.values[0])) K--;
    const lam = ev.values.slice(0, K); const scores = [], loadl = [];
    for (let j = 0; j < K; j++) {
      const u = ev.vectors.map((row) => row[j]); const s = Math.sqrt((n - 1) * lam[j]);
      const v = new Array(q).fill(0);
      for (let i = 0; i < n; i++) { const xi = X[i], ui = u[i]; for (let a = 0; a < q; a++) v[a] += xi[a] * ui; }
      for (let a = 0; a < q; a++) v[a] /= s;
      let amax = 0; for (let a = 0; a < q; a++) amax = Math.max(amax, Math.abs(v[a]));
      let i1 = 0; for (let a = 0; a < q; a++) if (Math.abs(v[a]) >= amax - 1e-9) { i1 = a; break; }
      let sg = 1; if (v[i1] < 0) sg = -1;
      scores.push(u.map((x) => sg * x * s)); loadl.push(v.map((x) => sg * x));
    }
    const pct = lam.map((l) => (100 * l) / totalVar);
    let cum = 0; const eig = lam.map((l, j) => { cum = 0; for (let t = 0; t <= j; t++) cum += pct[t]; return { number: j + 1, eigenvalue: l, percent: pct[j], cum_percent: cum }; });
    const topl = []; for (let j = 0; j < Math.min(K, 3); j++) { const v = loadl[j]; const o = orderBy(v.map((_, a) => a), (a) => -Math.abs(v[a])).slice(0, Math.min(5, v.length)); topl.push({ component: j + 1, features: o.map((a) => fnames[a]), loadings: o.map((a) => v[a]) }); }

    // association with metadata
    const mnames = [].concat(args.metadata == null ? [] : args.metadata).map(String), mtypes = [].concat(args.metadata_types == null ? [] : args.metadata_types).map(String);
    if (mnames.length !== mtypes.length) return { error: 'metadata and metadata_types must have the same length' };
    const meta = [], skipped = [];
    for (let a = 0; a < mnames.length; a++) {
      const nm = mnames[a], tp = mtypes[a];
      if (cols[nm] == null) return { error: `unknown column '${nm}'` };
      const r2 = new Array(K).fill(null), pv = new Array(K).fill(null), fv = new Array(K).fill(null);
      if (tp === 'nominal') {
        const x = chr(cols[nm]).map((v) => (v === '' ? null : v)); const okIdx = []; x.forEach((v, i) => { if (v != null) okIdx.push(i); });
        const nu = okIdx.length, lv = sortedLevels(okIdx.map((i) => x[i]));
        if (lv.length < 2) { skipped.push({ name: nm, reason: 'fewer than 2 levels' }); continue; }
        if (lv.length > 30 || lv.length > nu / 2) { skipped.push({ name: nm, reason: `${lv.length} levels for ${nu} samples` }); continue; }
        const gi = okIdx.map((i) => lv.indexOf(x[i])); const gn = lv.map((_, l) => gi.filter((v) => v === l).length);
        for (let j = 0; j < K; j++) {
          const y = okIdx.map((i) => scores[j][i]); const ym = mean(y); let sst = 0; for (const v of y) sst += (v - ym) * (v - ym);
          const gm = lv.map((_, l) => mean(y.filter((_, t) => gi[t] === l))); let ssb = 0; for (let l = 0; l < lv.length; l++) ssb += gn[l] * (gm[l] - ym) * (gm[l] - ym);
          let ssw = sst - ssb; if (ssw < 0) ssw = 0;
          if (sst > 0 && nu - lv.length >= 1) {
            r2[j] = ssb / sst;
            if (ssw > 0) { fv[j] = (ssb / (lv.length - 1)) / (ssw / (nu - lv.length)); pv[j] = pf(fv[j], lv.length - 1, nu - lv.length, false); } else pv[j] = 0;
          }
        }
        meta.push({ name: nm, type: 'nominal', n: nu, levels: lv, counts: gn, r2, f: fv, p: pv });
      } else {
        const x = Array.from(cols[nm], toNum); const okIdx = []; x.forEach((v, i) => { if (Number.isFinite(v)) okIdx.push(i); });
        const nu = okIdx.length; let lo = Infinity, hi = -Infinity; for (const i of okIdx) { if (x[i] < lo) lo = x[i]; if (x[i] > hi) hi = x[i]; }
        if (nu < 3 || !(hi > lo)) { skipped.push({ name: nm, reason: 'fewer than 3 values or constant' }); continue; }
        for (let j = 0; j < K; j++) {
          const y = okIdx.map((i) => scores[j][i]), xx = okIdx.map((i) => x[i]); const xm = mean(xx), ym = mean(y);
          let sxy = 0, sxx = 0, syy = 0; for (let t = 0; t < nu; t++) { sxy += (xx[t] - xm) * (y[t] - ym); sxx += (xx[t] - xm) * (xx[t] - xm); syy += (y[t] - ym) * (y[t] - ym); }
          if (syy > 0) { r2[j] = (sxy * sxy) / (sxx * syy); if (r2[j] < 1) { fv[j] = (r2[j] * (nu - 2)) / (1 - r2[j]); pv[j] = pf(fv[j], 1, nu - 2, false); } else pv[j] = 0; }
        }
        meta.push({ name: nm, type: 'continuous', n: nu, levels: [], counts: [], r2, f: fv, p: pv });
      }
    }
    const cls = args.class == null ? null : String(args.class), bat = args.batch == null ? null : String(args.batch);
    let conf = null;
    if (cls != null && bat != null && cls !== bat) {
      const xa = chr(cols[cls]), xb = chr(cols[bat]); const okIdx = []; for (let i = 0; i < n; i++) if (xa[i] != null && xb[i] != null && xa[i] !== '' && xb[i] !== '') okIdx.push(i);
      const la = sortedLevels(okIdx.map((i) => xa[i])), lb = sortedLevels(okIdx.map((i) => xb[i]));
      if (la.length >= 2 && lb.length >= 2 && okIdx.length >= 2) {
        const tb = la.map(() => lb.map(() => 0)); for (const i of okIdx) tb[la.indexOf(xa[i])][lb.indexOf(xb[i])]++;
        const nt = okIdx.length, rs = tb.map((r) => r.reduce((a, b) => a + b, 0)), cs = lb.map((_, c) => tb.reduce((a, r) => a + r[c], 0));
        let chi = 0; for (let a = 0; a < la.length; a++) for (let b = 0; b < lb.length; b++) { const ex = (rs[a] * cs[b]) / nt; chi += ((tb[a][b] - ex) * (tb[a][b] - ex)) / ex; }
        const dfc = (la.length - 1) * (lb.length - 1);
        conf = { class: cls, batch: bat, n: nt, chisq: chi, df: dfc, p: pchisq(chi, dfc, false), cramers_v: Math.sqrt(chi / (nt * (Math.min(la.length, lb.length) - 1))) };
      }
    }

    // advice
    const lines = [], okList = [];
    const push = (level, text, option) => { const it = { level, text }; if (option) it.option = option; lines.push(it); };
    const pass = (t) => okList.push(t);
    const ktxt = g(kmad, 3);
    if (kind === 'counts') {
      if (!doLog2) push('caution', `Values look like raw counts (${g(100 * whole, 3)}% whole numbers, none negative, maximum ${g(mx, 4)}). Correlations, distances and principal components on raw counts are dominated by the most highly expressed features and by sequencing depth. Normalize first, or look at the log2(x + 1) scale.`, 'log2');
      else push('note', `The values as given look like raw counts (maximum ${g(mx, 4)}); they are shown on the log2(x + 1) scale, which does not correct for sequencing depth. Normalize for library size before comparing samples if depth differs.`);
    } else if (kind === 'linear') {
      if (!doLog2) push('note', `Values are non-negative with a maximum of ${g(mx, 4)} and are not whole numbers, which is typical of unlogged TPM or FPKM values. Correlations and components on a linear scale are dominated by the largest values; the log2(x + 1) scale is usual.`, 'log2');
      else pass('values shown on the log2(x + 1) scale');
    } else pass(`values look log-scale (maximum ${g(mx, 4)})`);
    if (libRatio != null) {
      if (libRatio > 3) push('note', `Library sizes (sample totals of the values as given) differ by a factor of ${g(libRatio, 3)} between the smallest and the largest sample. Low-depth samples carry less information and need normalization before comparison.`);
      else pass(`library sizes within a factor of ${g(libRatio, 3)}`);
    }
    const idxAll = Array.from({ length: n }, (_, i) => i);
    const nf = flagCor.filter(Boolean).length;
    if (nf > 0) {
      const o = orderBy(idxAll.filter((i) => flagCor[i]), (i) => medcor[i]);
      push('caution', `${pl(nf, 'Sample', 'Samples')} ${list(o.map((i) => lab[i]))}${pl(nf, ' looks', ' look')} like ${pl(nf, 'an outlier', 'outliers')}: median correlation with the other samples ${list(o.map((i) => g(medcor[i], 3)))}, against ${g(mm, 3)} for the typical sample (cutoff ${g(cutoff, 3)}, ${ktxt} scaled MADs below the median of the medians; scaled MAD ${g(madc, 3)}). Check ${pl(nf, 'it', 'them')} for a failed assay, degradation or a swapped label, and exclude ${pl(nf, 'it', 'them')} in the Rows panel if it is bad.`);
    } else if (madc > 0) pass(`no sample stands out by median correlation (cutoff ${g(cutoff, 3)})`);
    const det = pcol('detected'), dmed = median(det), dmad = mad(det);
    const flagDet = dmad > 0 ? det.map((v) => v < dmed - kmad * dmad && v < 0.9 * dmed) : det.map(() => false);
    if (flagDet.some(Boolean)) {
      const o = orderBy(idxAll.filter((i) => flagDet[i]), (i) => det[i]);
      push('note', `${pl(o.length, 'Sample', 'Samples')} with few detected features (value above ${g(detect, 3)}): ${list(o.map((i) => `${lab[i]} (${det[i]})`))}; the typical sample has ${g(dmed, 4)} (cutoff ${g(dmed - kmad * dmad, 4)}). A low count can mean low input or a failed library.`);
    } else if (dmad > 0) pass('detected feature counts alike');
    const rmed = pcol('rle_median'), rm0 = median(rmed), rmad = mad(rmed);
    const flagRle = rmad > 0 ? rmed.map((v) => Math.abs(v - rm0) > kmad * rmad) : rmed.map(() => false);
    if (flagRle.some(Boolean)) {
      const o = orderBy(idxAll.filter((i) => flagRle[i]), (i) => -Math.abs(rmed[i] - rm0));
      push('note', `${pl(o.length, 'Sample', 'Samples')} with a median relative log expression (RLE, value minus the feature median) far from the others: ${list(o.map((i) => `${lab[i]} (${g(rmed[i], 3)})`))}; the typical median is ${g(rm0, 3)} (more than ${ktxt} scaled MADs, scaled MAD ${g(rmad, 3)}). A whole-sample shift of this kind often means a difference in depth or normalization.`);
    } else if (rmad > 0) pass('sample RLE medians alike');
    let lead = []; for (let j = 0; j < Math.min(K, 5); j++) if (pct[j] >= 3) lead.push(j); if (!lead.length) lead = [0];
    let cm = null; const others = []; for (const m of meta) { if (cls != null && m.name === cls) cm = m; else others.push(m); }
    const nl = lead.length;
    for (const m of others) {
      const okj = lead.filter((j) => m.r2[j] != null && m.r2[j] >= 0.25 && m.p[j] != null && m.p[j] < 0.01);
      if (okj.length) {
        const j = orderBy(okj, (t) => -m.r2[t])[0];
        if (cm && cm.r2[j] != null && m.r2[j] > cm.r2[j]) push('caution', `'${m.name}' explains ${g(100 * m.r2[j], 3)}% of the variation in PC${j + 1} (R2 ${g(m.r2[j], 3)}, ${ptxt(m.p[j])}; PC${j + 1} carries ${g(pct[j], 3)}% of all variance), more than '${cls}' does (R2 ${g(cm.r2[j], 3)}). A batch-like effect can look like a difference between classes; check the design and consider correcting for it before testing for class differences.`);
        else push('note', `'${m.name}' is associated with PC${j + 1} (R2 ${g(m.r2[j], 3)}, ${ptxt(m.p[j])})${cm && cm.r2[j] != null ? `, less than '${cls}' (R2 ${g(cm.r2[j], 3)})` : ''}.`);
      } else pass(`'${m.name}' not strongly associated with the leading components`);
    }
    if (cm) {
      const bestj = orderBy(lead, (j) => -(cm.r2[j] == null ? -1 : cm.r2[j]))[0];
      if (cm.r2[bestj] == null || cm.r2[bestj] < 0.25) push('note', `'${cls}' does not explain any of the ${nl} leading ${pl(nl, 'component', 'components')} (best: PC${bestj + 1}, R2 ${cm.r2[bestj] == null ? 'NA' : g(cm.r2[bestj], 3)}). The classes may not be the main structure in these features, or the features that separate them are few.`);
      else pass(`'${cls}' explains PC${bestj + 1} (R2 ${g(cm.r2[bestj], 3)})`);
    }
    if (conf) {
      if (conf.cramers_v >= 0.6) push('caution', `'${cls}' and '${bat}' are strongly associated (Cramer's V ${g(conf.cramers_v, 3)}, ${ptxt(conf.p)}). A batch effect cannot be separated from a class difference when they overlap this much.`);
      else pass(`'${cls}' and '${bat}' not confounded (Cramer's V ${g(conf.cramers_v, 3)})`);
    }
    if (okList.length) lines.push({ level: 'ok', text: `No problem found with: ${okList.join('; ')}.` });
    const RANK = { caution: 0, note: 1, ok: 2 };
    const sortedLines = lines.map((l, i) => [l, i]).sort((a, b) => RANK[a[0].level] - RANK[b[0].level] || a[1] - b[1]).map((x) => x[0]);

    const facts = [{ check: 'Value scale', statistic: `${kind} (${g(100 * whole, 3)}% whole numbers, minimum ${g(mn, 4)}, maximum ${g(mx, 4)}, ${neg} negative)` }];
    facts.push({ check: 'Median correlation cutoff', statistic: `median of medians ${g(mm, 3)}, scaled MAD ${g(madc, 3)}, cutoff ${g(cutoff, 3)} (${ktxt} scaled MADs)` });
    if (conf) facts.push({ check: `${cls} by ${bat}`, statistic: `chi-square ${g(conf.chisq, 4)} on ${conf.df} df, Cramer's V ${g(conf.cramers_v, 3)}`, p: conf.p });

    const nanNull = (a) => a.map(fin);
    const metaOut = meta.map((m) => ({ name: m.name, type: m.type, n: m.n, levels: m.levels, counts: m.counts, r2: nanNull(m.r2), f: nanNull(m.f), p: nanNull(m.p) }));
    return {
      kind: 'expression_qc', n, n_features: p, n_features_complete: q, n_features_pca: q, transform: doLog2 ? 'log2(x + 1)' : 'none',
      detect, scale_info: scaleInfo, labels: lab,
      per_sample: {
        n_values: pcol('n_values'), total: pcol('total'), mean: pcol('mean'), detected: det, minimum: pcol('minimum'), q1: pcol('q1'), median: pcol('median'), q3: pcol('q3'), maximum: pcol('maximum'),
        whisker_low: pcol('whisker_low'), whisker_high: pcol('whisker_high'), n_low: pcol('n_low'), n_high: pcol('n_high'), rle_q1: pcol('rle_q1'), rle_median: rmed, rle_q3: pcol('rle_q3'),
        rle_whisker_low: pcol('rle_whisker_low'), rle_whisker_high: pcol('rle_whisker_high'), rle_n_low: pcol('rle_n_low'), rle_n_high: pcol('rle_n_high'),
        median_correlation: medcor, flag_correlation: flagCor, flag_detected: flagDet, flag_rle: flagRle,
      },
      density: { x: gx, y: dens, bandwidth: bw },
      correlation: { method: corMethod, matrix: Cm, order: hc.order.map((o) => o - 1), merge: hc.merge, height: hc.height, median_of_medians: mm, mad: madc, cutoff, k: kmad, n_flagged: nf },
      pca: { scale: doScale, n_features: q, total_variance: totalVar, eigenvalues: eig, scores, top_loadings: topl },
      association: { components: K, metadata: metaOut, skipped, confounding: conf },
      advice: sortedLines, facts,
    };
  };
})(typeof StemleafR !== 'undefined' ? StemleafR : window.StemleafR);
