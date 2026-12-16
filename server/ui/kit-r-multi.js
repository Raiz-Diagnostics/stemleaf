/* Stemleaf: the Multivariate and Principal Components R ops in JavaScript, for saved documents (html=true) with no
   server behind them. Matches server/r/ops.R (op_correlations, op_pca), server/r/op_multivariate_methods.R and
   server/r/op_pca_extra.R item by item; server/r/compare.mjs multi and pca prove it against R.
   Numerics here: Pearson, Spearman and Kendall tau-b with R's cor.test p-values (exact = FALSE), Fisher z limits, a
   Gauss-Jordan inverse with solve()'s singularity rule (reciprocal condition number below machine epsilon), Mahalanobis
   and jackknife distances, Cronbach's alpha, a cyclic Jacobi eigen decomposition for the PCA (signs fixed so the largest
   loading of each component is positive, which r/ops.R op_pca does too), Hotelling T2 and DModX. */
(function (R) {
  'use strict';
  const { mean, sd, variance, rankAverage, histBins, colType } = R.stats;
  const { pt, pnorm, qchisq, qbeta, qf, qnorm } = R.dist;
  R.algo = R.algo || {};
  const EPS = 2.220446049250313e-16;

  const num = (v) => v.map((x) => (x == null ? null : typeof x === 'number' ? x : Number.isFinite(Number(x)) && String(x).trim() !== '' ? Number(x) : null));
  const fin = (x) => (Number.isFinite(x) ? x : null); // mv_finite
  const numericColumns = (cols, args) => (args.columns == null ? Object.keys(cols).filter((k) => colType(cols[k]) === 'continuous') : [].concat(args.columns).map(String));
  const numericFrame = (cols, names) => names.map((nm) => num(cols[nm] || []));
  function completeRows(frame) { const n = frame[0] ? frame[0].length : 0; const idx = []; for (let i = 0; i < n; i++) if (frame.every((c) => c[i] != null && Number.isFinite(c[i]))) idx.push(i); return idx; }

  // ---------- correlation and covariance ----------
  function cor(x, y) { const n = x.length, mx = mean(x), my = mean(y); let sxy = 0, sxx = 0, syy = 0; for (let i = 0; i < n; i++) { const a = x[i] - mx, b = y[i] - my; sxy += a * b; sxx += a * a; syy += b * b; } return sxy / Math.sqrt(sxx * syy); }
  function cov(x, y) { const n = x.length, mx = mean(x), my = mean(y); let s = 0; for (let i = 0; i < n; i++) s += (x[i] - mx) * (y[i] - my); return s / (n - 1); }
  const corMatrix = (cols) => cols.map((a, i) => cols.map((b, j) => (i === j ? 1 : cor(a, b))));
  const covMatrix = (cols) => cols.map((a) => cols.map((b) => cov(a, b)));
  function kendall(x, y) { // tau-b and cor.test(method = "kendall", exact = FALSE)
    const n = x.length; let s = 0; for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) s += Math.sign(x[i] - x[j]) * Math.sign(y[i] - y[j]);
    const ties = (v) => { const m = new Map(); for (const e of v) m.set(e, (m.get(e) || 0) + 1); return [...m.values()].filter((c) => c > 1); };
    const tx = ties(x), ty = ties(y); const T0 = (n * (n - 1)) / 2;
    const T1 = tx.reduce((a, t) => a + (t * (t - 1)) / 2, 0), T2 = ty.reduce((a, t) => a + (t * (t - 1)) / 2, 0);
    const tau = s / Math.sqrt((T0 - T1) * (T0 - T2));
    const v0 = n * (n - 1) * (2 * n + 5), vt = tx.reduce((a, t) => a + t * (t - 1) * (2 * t + 5), 0), vu = ty.reduce((a, t) => a + t * (t - 1) * (2 * t + 5), 0);
    const v1 = tx.reduce((a, t) => a + t * (t - 1), 0) * ty.reduce((a, t) => a + t * (t - 1), 0);
    const v2 = tx.reduce((a, t) => a + t * (t - 1) * (t - 2), 0) * ty.reduce((a, t) => a + t * (t - 1) * (t - 2), 0);
    const varS = (v0 - vt - vu) / 18 + v1 / (2 * n * (n - 1)) + v2 / (9 * n * (n - 1) * (n - 2));
    const z = (tau * Math.sqrt((T0 - T1) * (T0 - T2))) / Math.sqrt(varS);
    return { tau, p: 2 * Math.min(pnorm(z), pnorm(z, 0, 1, false)) };
  }
  function spearman(x, y) { // rho and cor.test(method = "spearman", exact = FALSE): the t approximation
    const r = cor(rankAverage(x), rankAverage(y)); const n = x.length;
    if (!Number.isFinite(r)) return { rho: r, p: NaN };
    const t = r / Math.sqrt((1 - r * r) / (n - 2));
    const tail = r < 0 ? pt(t, n - 2) : pt(t, n - 2, false); // R: pspearman through pt, the side chosen by the sign
    return { rho: r, p: Math.min(2 * tail, 1) };
  }

  // ---------- linear algebra ----------
  /** Gauss-Jordan inverse; null when solve() would fail (exact zero pivot or reciprocal 1-norm condition below eps). */
  function inverse(A) {
    const n = A.length; const M = A.map((r, i) => [...r, ...Array.from({ length: n }, (_, j) => (i === j ? 1 : 0))]);
    for (let c = 0; c < n; c++) {
      let piv = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
      if (Math.abs(M[piv][c]) === 0) return null;
      [M[c], M[piv]] = [M[piv], M[c]];
      const d = M[c][c]; for (let j = 0; j < 2 * n; j++) M[c][j] /= d;
      for (let r = 0; r < n; r++) if (r !== c) { const f = M[r][c]; if (f) for (let j = 0; j < 2 * n; j++) M[r][j] -= f * M[c][j]; }
    }
    const inv = M.map((r) => r.slice(n));
    const norm1 = (X) => Math.max(...X[0].map((_, j) => X.reduce((s, r) => s + Math.abs(r[j]), 0)));
    const rcond = 1 / (norm1(A) * norm1(inv));
    return rcond > EPS ? inv : null;
  }
  /** Eigen decomposition of a symmetric matrix (cyclic Jacobi): { values (descending), vectors (columns, as rows of the returned p x p array V[i][j]) }. */
  function eigenSym(S) {
    const n = S.length; const A = S.map((r) => r.slice()); const V = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)));
    for (let sweep = 0; sweep < 100; sweep++) {
      let off = 0; for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) off += A[i][j] * A[i][j];
      if (off < 1e-30) break;
      for (let p = 0; p < n - 1; p++) for (let q = p + 1; q < n; q++) {
        if (Math.abs(A[p][q]) < 1e-300) continue;
        const theta = (A[q][q] - A[p][p]) / (2 * A[p][q]); const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1)); const c = 1 / Math.sqrt(t * t + 1), s = t * c;
        for (let k = 0; k < n; k++) { const akp = A[k][p], akq = A[k][q]; A[k][p] = c * akp - s * akq; A[k][q] = s * akp + c * akq; }
        for (let k = 0; k < n; k++) { const apk = A[p][k], aqk = A[q][k]; A[p][k] = c * apk - s * aqk; A[q][k] = s * apk + c * aqk; }
        for (let k = 0; k < n; k++) { const vkp = V[k][p], vkq = V[k][q]; V[k][p] = c * vkp - s * vkq; V[k][q] = s * vkp + c * vkq; }
      }
    }
    const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => A[b][b] - A[a][a]);
    return { values: order.map((i) => A[i][i]), vectors: V.map((row) => order.map((i) => row[i])) };
  }
  const matVec = (M, v) => M.map((r) => r.reduce((s, a, j) => s + a * v[j], 0));

  // ---------- base ops (ops.R) ----------
  function correlations(cols, args) {
    const nms = numericColumns(cols, args); const frame = numericFrame(cols, nms); const idx = completeRows(frame);
    const d = frame.map((c) => idx.map((i) => c[i]));
    if (d.length < 2 || idx.length < 3) return { error: 'need at least 2 numeric columns and 3 complete rows' };
    return { kind: 'correlations', columns: nms, n: idx.length, method: 'Row-wise', matrix: corMatrix(d), means: d.map(mean), std_devs: d.map(sd), data: d, _d: d, _frame: frame };
  }
  function pcaCore(cols, args) {
    const nms = numericColumns(cols, args); const frame = numericFrame(cols, nms); const idx = completeRows(frame);
    const d = frame.map((c) => idx.map((i) => c[i]));
    if (d.length < 2 || idx.length < 3) return { error: 'need at least 2 numeric columns and 3 complete rows' };
    const onCov = args.on_covariances === true; const n = idx.length, p = d.length;
    const centers = d.map(mean), scales = onCov ? d.map(() => 1) : d.map(sd);
    const Xs = idx.map((_, i) => d.map((c, j) => (c[i] - centers[j]) / scales[j])); // n x p
    const S = Array.from({ length: p }, (_, a) => Array.from({ length: p }, (_, b) => { let s = 0; for (let i = 0; i < n; i++) s += Xs[i][a] * Xs[i][b]; return s / (n - 1); }));
    const e = eigenSym(S); const k = Math.min(n, p);
    const sdev = e.values.slice(0, k).map((v) => Math.sqrt(Math.max(v, 0)));
    const rot = e.vectors.map((row) => row.slice(0, k)); // p x k
    for (let j = 0; j < k; j++) { // sign rule shared with r/ops.R op_pca: the first of the (near) largest |loadings| is positive
      let mx = 0; for (let i = 0; i < p; i++) mx = Math.max(mx, Math.abs(rot[i][j]));
      let im = 0; for (let i = 0; i < p; i++) if (Math.abs(rot[i][j]) >= mx - 1e-9) { im = i; break; }
      if (rot[im][j] < 0) for (let i = 0; i < p; i++) rot[i][j] = -rot[i][j];
    }
    const scores = Xs.map((row) => Array.from({ length: k }, (_, j) => row.reduce((s, v, i) => s + v * rot[i][j], 0))); // n x k
    return { nms, n, p, k, onCov, Xs, sdev, rot, scores };
  }
  function pca(cols, args) {
    const c = pcaCore(cols, args); if (c.error) return c;
    const eig = c.sdev.map((s) => s * s); const tot = eig.reduce((a, b) => a + b, 0); const pct = eig.map((v) => (100 * v) / tot); let cum = 0;
    return {
      kind: 'pca', columns: c.nms, n: c.n, on: c.onCov ? 'Covariances' : 'Correlations',
      eigenvalues: eig.map((v, i) => { cum += pct[i]; return { number: i + 1, eigenvalue: v, percent: pct[i], cum_percent: cum }; }),
      eigenvectors: c.rot.map((row) => row.slice()),
      loadings: c.rot.map((row) => row.map((v, j) => v * c.sdev[j])),
      scores: Array.from({ length: Math.min(c.k, 6) }, (_, j) => c.scores.map((r) => r[j])),
      _core: c,
    };
  }

  // ---------- Multivariate blocks (op_multivariate_methods.R) ----------
  function pairwise(frame, nms, alpha) {
    const p = nms.length, z = qnorm(1 - alpha / 2), rows = [];
    for (let i = 0; i < p - 1; i++) for (let j = i + 1; j < p; j++) {
      const xs = [], ys = []; for (let r = 0; r < frame[i].length; r++) if (frame[i][r] != null && frame[j][r] != null) { xs.push(frame[i][r]); ys.push(frame[j][r]); }
      const n = xs.length; const r = n >= 3 ? cor(xs, ys) : NaN; let lo = NaN, hi = NaN, prob = NaN;
      if (Number.isFinite(r)) {
        if (Math.abs(r) >= 1 - 1e-12) { lo = hi = r; prob = 0; }
        else { if (n > 3) { const fz = Math.atanh(r), se = 1 / Math.sqrt(n - 3); lo = Math.tanh(fz - z * se); hi = Math.tanh(fz + z * se); } const tt = r * Math.sqrt((n - 2) / (1 - r * r)); prob = 2 * pt(-Math.abs(tt), n - 2); }
      }
      rows.push({ variable: nms[i], by_variable: nms[j], correlation: fin(r), count: n, lower: fin(lo), upper: fin(hi), prob: fin(prob) });
    }
    return { alpha, confidence: 1 - alpha, rows };
  }
  function nonparametric(frame, nms) {
    const p = nms.length, sp = [], kd = [];
    for (let i = 0; i < p - 1; i++) for (let j = i + 1; j < p; j++) {
      const xs = [], ys = []; for (let r = 0; r < frame[i].length; r++) if (frame[i][r] != null && frame[j][r] != null) { xs.push(frame[i][r]); ys.push(frame[j][r]); }
      const n = xs.length;
      let s = { rho: NaN, p: NaN }, k = { tau: NaN, p: NaN };
      if (n >= 3) { s = spearman(xs, ys); k = kendall(xs, ys); }
      sp.push({ variable: nms[i], by_variable: nms[j], rho: fin(s.rho), prob: fin(s.p), count: n });
      kd.push({ variable: nms[i], by_variable: nms[j], tau: fin(k.tau), prob: fin(k.p), count: n });
    }
    return { spearman: sp, kendall: kd };
  }
  function outliers(d, wantJackknife) {
    const n = d[0].length, p = d.length; const X = Array.from({ length: n }, (_, i) => d.map((c) => c[i]));
    const S = covMatrix(d); const Sinv = inverse(S);
    if (!Sinv) return { error: 'the covariance matrix is singular; no distances' };
    const mu = d.map(mean);
    const D2 = X.map((row) => { const c = row.map((v, j) => v - mu[j]); const w = matVec(Sinv, c); return c.reduce((s, v, j) => s + v * w[j], 0); });
    const ucl = Math.sqrt(qchisq(0.95, p)); const md = D2.map((v) => Math.sqrt(Math.max(v, 0)));
    const out = { mahalanobis: { distances: md.map(fin), ucl, n, p, n_over: md.filter((v) => v > ucl).length, note: 'Distances use the sample mean and covariance of the complete rows. UCL = sqrt of the 0.95 chi-square quantile with p df.' } };
    if (wantJackknife) {
      if (n <= p + 2) out.jackknife = { error: 'jackknife distances need more rows than columns plus two' };
      else {
        const jd = D2.map((v) => { const denom = (n - 1) * ((n - 1) * (n - 1) - n * v); const J2 = (n * n * (n - 2) * v) / denom; return !Number.isFinite(J2) || denom <= 0 ? NaN : Math.sqrt(Math.max(J2, 0)); });
        out.jackknife = { distances: jd.map(fin), ucl, n, p, n_over: jd.filter((v) => Number.isFinite(v) && v > ucl).length, note: 'Each row is measured against the mean and covariance of the other rows (leave-one-out). UCL as for Mahalanobis.' };
      }
    }
    return out;
  }
  function reliability(d, cm, nms) {
    const k = d.length; const n = d[0].length;
    const alphaOf = (colsIdx) => { const kk = colsIdx.length; if (kk < 2) return NaN; const tot = Array.from({ length: n }, (_, i) => colsIdx.reduce((s, j) => s + d[j][i], 0)); const vt = variance(tot); if (!Number.isFinite(vt) || vt <= 0) return NaN; return (kk / (kk - 1)) * (1 - colsIdx.reduce((s, j) => s + variance(d[j]), 0) / vt); };
    const stdOf = (idx) => { const kk = idx.length; if (kk < 2) return NaN; let s = 0, m = 0; for (let a = 0; a < kk; a++) for (let b = a + 1; b < kk; b++) { s += cm[idx[a]][idx[b]]; m++; } const rbar = s / m; return (kk * rbar) / (1 + (kk - 1) * rbar); };
    const all = d.map((_, j) => j);
    return { entire: fin(alphaOf(all)), entire_std: fin(stdOf(all)), k, items: all.map((j) => ({ column: nms[j], alpha: fin(alphaOf(all.filter((x) => x !== j))), alpha_std: fin(stdOf(all.filter((x) => x !== j))) })) };
  }
  R.ops.multivariate_methods = (cols, args) => {
    const base = correlations(cols, args); if (base.error) return base;
    const { _d: d, _frame: frame } = base; delete base._d; delete base._frame;
    const nms = base.columns, p = nms.length; const cm = base.matrix;
    const blocks = [].concat(args.blocks || []).map(String); let alpha = args.alpha == null ? 0.05 : Number(args.alpha); if (!(alpha > 0 && alpha < 1)) alpha = 0.05;
    const want = (b) => blocks.includes(b); const out = {}; let any = false;
    if (want('covariance')) { out.covariance = { matrix: covMatrix(d) }; any = true; }
    if (want('pairwise')) { out.pairwise = pairwise(frame, nms, alpha); any = true; }
    if (want('nonparametric')) { out.nonparametric = nonparametric(frame, nms); any = true; }
    if (want('inverse')) { const inv = inverse(cm); out.inverse = inv ? { matrix: inv } : { error: 'the correlation matrix is singular (a column is a linear combination of the others); no inverse' }; any = true; }
    if (want('partial')) { const inv = inverse(cm); if (!inv) out.partial = { error: 'the correlation matrix is singular; no partial correlations' }; else { const dg = inv.map((r, i) => Math.sqrt(r[i])); out.partial = { matrix: inv.map((r, i) => r.map((v, j) => (i === j ? 1 : -v / (dg[i] * dg[j])))) }; } any = true; }
    if (want('simple')) { out.simple = nms.map((nm, j) => { const x = frame[j].filter((v) => v != null); return { column: nm, mean: mean(x), std_dev: x.length > 1 ? sd(x) : null, n: x.length, min: Math.min(...x), max: Math.max(...x) }; }); any = true; }
    if (want('outliers') || want('jackknife')) {
      const o = outliers(d, want('jackknife'));
      if (o.error) { if (want('outliers')) out.outliers = o; if (want('jackknife')) out.jackknife = o; }
      else { if (want('outliers')) out.outliers = o.mahalanobis; if (want('jackknife')) out.jackknife = o.jackknife; }
      any = true;
    }
    if (want('reliability')) { out.reliability = reliability(d, cm, nms); any = true; }
    let order0;
    if (p >= 3 && R.algo.hclust) { const D = cm.map((r) => r.map((v) => 1 - Math.abs(v))); for (let i = 0; i < p; i++) D[i][i] = 0; order0 = R.algo.hclust(D, 'average').order.map((o) => o - 1); }
    else order0 = nms.map((_, i) => i); // kit-r-cluster.js provides hclust; without it the natural order stands
    return { ...base, blocks: any ? out : [], alpha, cluster_order: order0, hists: d.map((x) => histBins(x)) };
  };

  // ---------- PCA with the Outlier Analysis (op_pca_extra.R) ----------
  R.ops.pca_ext = (cols, args) => {
    const res = pca(cols, args); if (res.error) return res;
    const c = res._core; delete res._core;
    const n = c.n, pp = c.p, kmax = Math.min(pp, 6), alpha = 0.05;
    const t2 = [], t2Ucl = [], t2Over = [], dm = [], dmUcl = [], dmOver = [];
    for (let k = 1; k <= kmax; k++) {
      // a component with no variance beyond rounding (collinear columns) makes T2 missing from there on, as in R
      const t2k = c.scores.map((row) => { let s = 0; for (let j = 0; j < k; j++) { const sdj = c.sdev[j] < 1e-8 * c.sdev[0] ? NaN : c.sdev[j]; const z = row[j] / sdj; s += z * z; } return s; });
      const ucl = n - k - 1 > 0 ? (((n - 1) * (n - 1)) / n) * qbeta(1 - alpha, k / 2, (n - k - 1) / 2) : NaN;
      t2.push(t2k); t2Ucl.push(ucl); t2Over.push(Number.isFinite(ucl) && t2k.every(Number.isFinite) ? t2k.filter((v) => v > ucl).length : null);
      if (k < pp && n - k - 1 > 0 && c.sdev[k] >= 1e-8 * c.sdev[0]) { // with no variance left beyond k, DModX is rounding noise: undefined
        const ss = c.Xs.map((row, i) => { let s = 0; for (let a = 0; a < pp; a++) { let fit = 0; for (let j = 0; j < k; j++) fit += c.scores[i][j] * c.rot[a][j]; const e = row[a] - fit; s += e * e; } return s; });
        const s0 = Math.sqrt(ss.reduce((a, b) => a + b, 0) / ((n - k - 1) * (pp - k)));
        const di = ss.map((v) => Math.sqrt(v / (pp - k)) / s0);
        const crit = Math.sqrt(qf(1 - alpha, pp - k, (n - k - 1) * (pp - k)));
        dm.push(di); dmUcl.push(crit); dmOver.push(di.filter((v) => v > crit).length);
      } else { dm.push(null); dmUcl.push(null); dmOver.push(null); }
    }
    res.outliers = { alpha, k_max: kmax, t2, t2_ucl: t2Ucl, t2_over: t2Over, dmodx: dm, dmodx_ucl: dmUcl, dmodx_over: dmOver };
    return res;
  };

  R.ops.correlations = (cols, args) => { const b = correlations(cols, args); if (!b.error) { delete b._d; delete b._frame; } return b; };
  R.ops.pca = (cols, args) => { const r = pca(cols, args); if (!r.error) delete r._core; return r; };
  R.algo.inverse = inverse; R.algo.eigenSym = eigenSym; R.algo.cor = cor; R.algo.cov = cov; R.algo.kendall = kendall; R.algo.spearman = spearman;
})(typeof StemleafR !== 'undefined' ? StemleafR : window.StemleafR);
