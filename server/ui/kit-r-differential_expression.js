/* Stemleaf: the differential_expression op in JavaScript, for saved documents (html=true) with no server behind them.
   Matches server/r/op_differential_expression.R step by step (the comment at the top of that file is the description of the
   method); server/r/compare.mjs differential_expression proves it against R. The pieces, in the order they run:
   design (class cell means, centered covariates, block and subject dummies), a Householder QR of the unit-length design columns
   applied to every feature, contrasts and the omnibus F, the empirical Bayes hyperparameters (fitFDist and squeezeVar of limma,
   Smyth 2004: digamma, trigamma and the Newton solve for trigammaInverse, the optional natural-spline trend of the log variances on
   the average expression), moderated and ordinary t and F, Welch, Wilcoxon and Kruskal-Wallis, and the FDR step.
   Special functions are the asymptotic series after shifting the argument to 15 or more; tails use an incomplete beta whose prefactor
   is formed from a Stirling difference so that tens of thousands of degrees of freedom keep full precision. */
(function (R) {
  'use strict';
  const { pnorm, pchisq, lgamma } = R.dist;
  const { rankAverage } = R.stats;

  // ---- special functions (the same series as the R op) ----
  function digamma(x) {
    let s = 0; while (x < 15) { s -= 1 / x; x += 1; }
    const x2 = 1 / (x * x);
    return s + Math.log(x) - 0.5 / x - x2 * (1 / 12 - x2 * (1 / 120 - x2 * (1 / 252 - x2 * (1 / 240 - x2 * (1 / 132 - x2 * (691 / 32760 - x2 / 12))))));
  }
  function logmdigamma(x) { // log(x) - digamma(x)
    if (x >= 15) { const x2 = 1 / (x * x); return 0.5 / x + x2 * (1 / 12 - x2 * (1 / 120 - x2 * (1 / 252 - x2 * (1 / 240 - x2 * (1 / 132 - x2 * (691 / 32760 - x2 / 12)))))); }
    return Math.log(x) - digamma(x);
  }
  function trigamma(x) {
    let s = 0; while (x < 15) { s += 1 / (x * x); x += 1; }
    const u = 1 / x, x2 = u * u;
    return s + u + x2 / 2 + u * x2 * (1 / 6 - x2 * (1 / 30 - x2 * (1 / 42 - x2 * (1 / 30 - x2 * (5 / 66 - x2 * (691 / 2730 - x2 * 7 / 6))))));
  }
  function tetragamma(x) {
    let s = 0; while (x < 15) { s -= 2 / (x * x * x); x += 1; }
    const u = 1 / x, x2 = u * u;
    return s - x2 * (1 + u + x2 * (1 / 2 - x2 * (1 / 6 - x2 * (1 / 6 - x2 * (3 / 10 - x2 * (5 / 6 - x2 * (691 / 210 - x2 * 35 / 2)))))));
  }
  function trigammaInverse(x) {
    if (x > 1e7) return 1 / Math.sqrt(x);
    if (x < 1e-6) return 1 / x;
    let y = 0.5 + 1 / x, iter = 0;
    for (;;) {
      iter++;
      const tri = trigamma(y), dif = tri * (1 - tri / x) / tetragamma(y);
      y += dif;
      if (-dif / y < 1e-8) break;
      if (iter > 50) break;
    }
    return y;
  }

  // ---- tails ----
  function betacf(a, b, x) { // Lentz continued fraction for the incomplete beta, with room for very large a or b
    const FPMIN = 1e-300, qab = a + b, qap = a + 1, qam = a - 1; let c = 1, d = 1 - qab * x / qap; if (Math.abs(d) < FPMIN) d = FPMIN; d = 1 / d; let h = d;
    for (let m = 1; m <= 400000; m++) {
      const m2 = 2 * m; let aa = m * (b - m) * x / ((qam + m2) * (a + m2)); d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN; c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN; d = 1 / d; h *= d * c;
      aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2)); d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN; c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN; d = 1 / d; const del = d * c; h *= del; if (Math.abs(del - 1) < 1e-16) break;
    }
    return h;
  }
  const stirling = (x) => { const x2 = 1 / (x * x); return (1 / 12 - x2 * (1 / 360 - x2 * (1 / 1260 - x2 / 1680))) / x; };
  function lbetaPre(a, b) { // lgamma(a + b) - lgamma(a) - lgamma(b)
    const big = Math.max(a, b), s = Math.min(a, b);
    if (big < 20) return lgamma(a + b) - lgamma(a) - lgamma(b);
    return (big - 0.5) * Math.log1p(s / big) + s * Math.log(big + s) - s + stirling(big + s) - stirling(big) - lgamma(s);
  }
  function ibetaW(a, b, x, w) { // I_x(a, b) with w = 1 - x given exactly
    if (!(x > 0)) return 0; if (!(w > 0)) return 1;
    const bt = Math.exp(lbetaPre(a, b) + a * Math.log1p(-w) + b * Math.log(w));
    return x < (a + 1) / (a + b + 2) ? (bt * betacf(a, b, x)) / a : 1 - (bt * betacf(b, a, w)) / b;
  }
  const pt2one = (t, df) => { if (t == null || df == null || Number.isNaN(t) || Number.isNaN(df)) return null; if (!Number.isFinite(t)) return 0; if (df > 1e8) return 2 * pnorm(-Math.abs(t)); const q = t * t; return ibetaW(df / 2, 0.5, df / (df + q), q / (df + q)); };
  const pfup = (F, d1, d2) => {
    if (F == null || d2 == null || Number.isNaN(F) || Number.isNaN(d2)) return null;
    if (F <= 0) return 1; if (!Number.isFinite(F)) return 0;
    if (d2 > 1e8) return pchisq(d1 * F, d1, false);
    const q = d1 * F; return ibetaW(d2 / 2, d1 / 2, d2 / (d2 + q), q / (d2 + q));
  };

  // ---- Householder QR of the unit-length design columns ----
  // Xc: array of p column arrays of length n. Returns { ok, dep (0-based), V, R (R[i][j], i <= j), D }.
  function qr(Xc, n) {
    const p = Xc.length; const D = new Array(p);
    for (let j = 0; j < p; j++) { let s = 0; const c = Xc[j]; for (let i = 0; i < n; i++) s += c[i] * c[i]; D[j] = Math.sqrt(s); if (!(D[j] > 0)) return { ok: false, dep: j }; }
    const A = Xc.map((c, j) => { const out = new Float64Array(n); for (let i = 0; i < n; i++) out[i] = c[i] / D[j]; return out; });
    const V = new Array(p);
    for (let k = 0; k < p; k++) {
      const m = n - k; const v = new Float64Array(m); let nx2 = 0; for (let i = 0; i < m; i++) { v[i] = A[k][k + i]; nx2 += v[i] * v[i]; }
      const nx = Math.sqrt(nx2); if (!(nx > 1e-7)) return { ok: false, dep: k };
      const alpha = v[0] > 0 ? -nx : nx; v[0] -= alpha;
      let vn2 = 0; for (let i = 0; i < m; i++) vn2 += v[i] * v[i]; const vn = Math.sqrt(vn2);
      if (vn > 0) for (let i = 0; i < m; i++) v[i] /= vn;
      V[k] = v;
      for (let j = k + 1; j < p; j++) { let dot = 0; for (let i = 0; i < m; i++) dot += v[i] * A[j][k + i]; dot *= 2; for (let i = 0; i < m; i++) A[j][k + i] -= dot * v[i]; }
      A[k][k] = alpha; for (let i = k + 1; i < n; i++) A[k][i] = 0;
    }
    const Rm = Array.from({ length: p }, (_, i) => Array.from({ length: p }, (_, j) => (j >= i ? A[j][i] : 0)));
    return { ok: true, V, R: Rm, D };
  }
  function backsolve(Rm, z, p) { const b = new Array(p); for (let i = p - 1; i >= 0; i--) { let s = z[i]; for (let j = i + 1; j < p; j++) s -= Rm[i][j] * b[j]; b[i] = s / Rm[i][i]; } return b; }
  /** Fit the features (columns ys, each a Float64Array over the rows `use`) with the design columns restricted to `use`. */
  function fitBlock(Xc, use, ys) {
    const n = use.length, p = Xc.length;
    if (n <= p) return null;
    const Xu = Xc.map((c) => { const o = new Float64Array(n); for (let i = 0; i < n; i++) o[i] = c[use[i]]; return o; });
    const q = qr(Xu, n); if (!q.ok) return null;
    const p_ = p; const beta = [], rss = [];
    for (const y of ys) {
      const z = Float64Array.from(y);
      for (let k = 0; k < p_; k++) { const v = q.V[k], m = n - k; let dot = 0; for (let i = 0; i < m; i++) dot += v[i] * z[k + i]; dot *= 2; for (let i = 0; i < m; i++) z[k + i] -= dot * v[i]; }
      const bt = backsolve(q.R, z, p_); beta.push(bt.map((b, j) => b / q.D[j]));
      let s = 0; for (let i = p_; i < n; i++) s += z[i] * z[i];
      // rounding noise of an exact fit is taken as zero (as in R: below 1e-22 of the feature's sum of squares)
      let yy = 0; for (let i = 0; i < n; i++) yy += y[i] * y[i]; if (s <= 1e-22 * yy) s = 0;
      rss.push(s);
    }
    // R^-1 column by column, V = R^-1 R^-T / (D D')
    const Ri = Array.from({ length: p }, () => new Array(p).fill(0));
    for (let c = 0; c < p; c++) { const e = new Array(p).fill(0); e[c] = 1; const col = backsolve(q.R, e, p); for (let i = 0; i < p; i++) Ri[i][c] = col[i]; }
    const Vm = Array.from({ length: p }, (_, i) => Array.from({ length: p }, (_, j) => { let s = 0; for (let m = 0; m < p; m++) s += Ri[i][m] * Ri[j][m]; return s / (q.D[i] * q.D[j]); }));
    return { beta, rss, V: Vm, df: n - p };
  }
  function cholQ(W, Es, r) { // e' W^-1 e for each e in Es (arrays of length r), by Cholesky; null when W is not positive definite
    const L = Array.from({ length: r }, () => new Array(r).fill(0));
    for (let i = 0; i < r; i++) for (let j = 0; j <= i; j++) {
      let s = W[i][j]; for (let m = 0; m < j; m++) s -= L[i][m] * L[j][m];
      if (i === j) { if (!(s > 0)) return null; L[i][i] = Math.sqrt(s); } else L[i][j] = s / L[j][j];
    }
    return Es.map((e) => { const z = new Array(r); let q = 0; for (let i = 0; i < r; i++) { let s = e[i]; for (let m = 0; m < i; m++) s -= L[i][m] * z[m]; z[i] = s / L[i][i]; q += z[i] * z[i]; } return q; });
  }

  // ---- natural cubic spline basis (the space of splines::ns(x, df, intercept = TRUE)) ----
  function quantile7(x, p) { const s = x.slice().sort((a, b) => a - b); const n = s.length, h = (n - 1) * p, lo = Math.floor(h), hi = Math.min(lo + 1, n - 1); return s[lo] + (h - lo) * (s[hi] - s[lo]); }
  function nsBasis(x, df) {
    let lo = Infinity, hi = -Infinity; for (const v of x) { if (v < lo) lo = v; if (v > hi) hi = v; }
    const u = x.map((v) => (v - lo) / (hi - lo)); const nk = df - 2; const kn = [0];
    for (let i = 1; i <= nk; i++) kn.push(quantile7(u, i / (nk + 1))); kn.push(1);
    const K = kn.length; const n = u.length; const cols = [new Float64Array(n).fill(1), Float64Array.from(u)];
    for (let j = 2; j < df; j++) cols.push(new Float64Array(n));
    if (K > 2) {
      const cube = (z) => (z > 0 ? z * z * z : 0);
      const dk = (k, i) => (cube(u[i] - kn[k]) - cube(u[i] - kn[K - 1])) / (kn[K - 1] - kn[k]);
      for (let k = 0; k < K - 2; k++) for (let i = 0; i < n; i++) cols[2 + k][i] = dk(k, i) - dk(K - 2, i);
    }
    return cols;
  }

  // ---- empirical Bayes hyperparameters ----
  const medianOf = (a) => { const s = a.slice().sort((x, y) => x - y); const n = s.length; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; };
  const meanOf = (a) => { let s = 0; for (const v of a) s += v; return s / a.length; };
  function hyperparameters(s2, d, amean, trend) {
    const m = s2.length; const out = { d0: 0, s0: null, note: null, trend: false, trend_df: 0, zero: 0 };
    if (m < 3) { out.s0 = s2.slice(); out.note = 'fewer than 3 features: no moderation (prior degrees of freedom 0)'; return out; }
    let x = s2.map((v) => Math.max(v, 0)); const med = medianOf(x);
    out.zero = x.filter((v) => v === 0).length; const mm = med === 0 ? 1 : med;
    x = x.map((v) => Math.max(v, 1e-5 * mm));
    if (med === 0) out.note = 'more than half of the residual variances are exactly zero: the prior is unreliable';
    const e = x.map((v, i) => Math.log(v) + logmdigamma(d[i] / 2));
    let sdf = 0;
    if (trend) { sdf = 1 + (m >= 3 ? 1 : 0) + (m >= 6 ? 1 : 0) + (m >= 30 ? 1 : 0); sdf = Math.min(sdf, new Set(amean).size); }
    let emean = null, evar = null;
    if (trend && sdf >= 2) {
      const B = nsBasis(amean, sdf); const q = qr(B, m);
      if (q.ok) {
        const z = Float64Array.from(e);
        for (let k = 0; k < sdf; k++) { const v = q.V[k], mk = m - k; let dot = 0; for (let i = 0; i < mk; i++) dot += v[i] * z[k + i]; dot *= 2; for (let i = 0; i < mk; i++) z[k + i] -= dot * v[i]; }
        const bt = backsolve(q.R, z, sdf);
        emean = new Array(m).fill(0); for (let j = 0; j < sdf; j++) for (let i = 0; i < m; i++) emean[i] += (B[j][i] / q.D[j]) * bt[j];
        let rss = 0; for (let i = sdf; i < m; i++) rss += z[i] * z[i];
        evar = rss / (m - sdf); out.trend = true; out.trend_df = sdf;
      } else out.note = 'the spline basis for the trend is singular (too few distinct average expression values): no trend was fitted';
    } else if (trend) out.note = 'too few distinct average expression values for a trend: no trend was fitted';
    if (emean == null) { const mu = meanOf(e); emean = mu; let s = 0; for (const v of e) s += (v - mu) * (v - mu); evar = s / (m - 1); }
    let tg = 0; for (let i = 0; i < m; i++) tg += trigamma(d[i] / 2); evar -= tg / m;
    let s0;
    if (evar > 0) {
      const d0 = 2 * trigammaInverse(evar); out.d0 = d0; const lm = logmdigamma(d0 / 2);
      s0 = Array.isArray(emean) ? emean.map((v) => Math.exp(v - lm)) : Math.exp(emean - lm);
    } else { out.d0 = Infinity; s0 = out.trend ? emean.map(Math.exp) : meanOf(x); }
    out.s0 = Array.isArray(s0) ? s0 : new Array(m).fill(s0);
    return out;
  }

  /** R's p.adjust on p values with no missing entries (see kit-r-response_screening.js). */
  function padjust(pv, method) {
    const out = new Array(pv.length).fill(null); const ix = []; for (let i = 0; i < pv.length; i++) if (pv[i] != null) ix.push(i);
    const n = ix.length; if (!n) return out; const p = ix.map((i) => pv[i]); const adj = new Array(n);
    if (method === 'bonferroni') { for (let i = 0; i < n; i++) adj[i] = Math.min(1, n * p[i]); }
    else {
      const idx = p.map((_, i) => i);
      if (method === 'holm') {
        idx.sort((a, b) => p[a] - p[b] || a - b); let run = -Infinity;
        for (let j = 0; j < n; j++) { run = Math.max(run, (n - j) * p[idx[j]]); adj[idx[j]] = Math.min(1, run); }
      } else {
        idx.sort((a, b) => p[b] - p[a] || a - b); let q = 1; if (method === 'BY') { q = 0; for (let i = 1; i <= n; i++) q += 1 / i; }
        let run = Infinity;
        for (let j = 0; j < n; j++) { const i = n - j; const val = method === 'BY' ? ((q * n) / i) * p[idx[j]] : (n / i) * p[idx[j]]; run = Math.min(run, val); adj[idx[j]] = Math.min(1, run); }
      }
    }
    ix.forEach((i, j) => { out[i] = adj[j]; });
    return out;
  }

  const toNum = (v) => v.map((x) => { if (x == null || x === '') return null; const n = typeof x === 'number' ? x : Number(x); return Number.isFinite(n) ? n : null; });
  const toChr = (v) => v.map((x) => (x == null ? null : String(x)));
  const sortedC = (a) => a.slice().sort((x, y) => (x < y ? -1 : x > y ? 1 : 0));
  const nl10 = (p) => (p == null ? null : -Math.log10(Math.max(p, 1e-300)));
  const okc = (c) => c === true;

  function design(cols, args) {
    const cn = args.class; const covs = [].concat(args.covariates || []).map(String), blocks = [].concat(args.blocks || []).map(String);
    let subj = args.subject; if (subj === '') subj = null; if (subj == null) subj = null;
    const nall = cols[cn].length;
    const g = toChr(cols[cn]); const keep = g.map((v) => v != null && v !== '');
    const covVals = covs.map((nm) => toNum(cols[nm])); for (const v of covVals) for (let i = 0; i < nall; i++) if (v[i] == null) keep[i] = false;
    const blkVals = blocks.map((nm) => toChr(cols[nm])); for (const v of blkVals) for (let i = 0; i < nall; i++) if (v[i] == null || v[i] === '') keep[i] = false;
    let subVals = null; if (subj != null) { subVals = toChr(cols[subj]); for (let i = 0; i < nall; i++) if (subVals[i] == null || subVals[i] === '') keep[i] = false; }
    const rows = []; for (let i = 0; i < nall; i++) if (keep[i]) rows.push(i); const nr = rows.length;
    const lev = sortedC([...new Set(rows.map((i) => g[i]))]); const k = lev.length;
    if (k < 2) return { error: `class '${cn}' needs 2 levels or more (it has ${k} among the rows with every design value)` };
    const gi = rows.map((i) => lev.indexOf(g[i]) + 1);
    const X = []; const dn = [];
    for (let j = 0; j < k; j++) X.push(Float64Array.from(gi, (v) => (v === j + 1 ? 1 : 0))), dn.push(`${cn}=${lev[j]}`);
    covs.forEach((nm, i) => { const v = rows.map((r) => covVals[i][r]); const mu = meanOf(v); X.push(Float64Array.from(v, (q) => q - mu)); dn.push(nm); });
    const facCols = (vals, nm) => {
      const v = rows.map((r) => vals[r]); const lv = sortedC([...new Set(v)]);
      if (lv.length < 2) return { error: `'${nm}' has only one level among the rows used` };
      const cs = [], names = []; for (let j = 1; j < lv.length; j++) { cs.push(Float64Array.from(v, (q) => (q === lv[j] ? 1 : 0))); names.push(`${nm}=${lv[j]}`); }
      return { cs, names };
    };
    for (let i = 0; i < blocks.length; i++) { const r = facCols(blkVals[i], blocks[i]); if (r.error) return r; X.push(...r.cs); dn.push(...r.names); }
    if (subj != null) { const r = facCols(subVals, subj); if (r.error) return r; X.push(...r.cs); dn.push(...r.names); }
    const p = X.length;
    if (nr <= p) return { error: `the model has ${p} columns but only ${nr} rows; it needs more rows than columns` };
    const q0 = qr(X, nr);
    if (!q0.ok) return { error: `the design is not full rank: column '${dn[q0.dep]}' cannot be separated from the columns before it (is it confounded with the class, constant or a copy of another column?)` };
    return { rows, nr, nall, n_dropped: nall - nr, lev, k, gi, X, dn, p, covs, blocks, subj };
  }

  R.ops.differential_expression = (cols, args) => {
    const cn = args.class;
    if (cn == null || !cols[cn]) return { error: 'class column is required' };
    const feats = [].concat(args.features || []).map(String);
    const method = args.method != null ? args.method : 'moderated';
    if (!['moderated', 'ordinary', 'welch', 'wilcoxon'].includes(method)) return { error: `unknown method '${method}'` };
    const trend = args.trend === true;
    const fdrMethod = args.fdr_method != null ? args.fdr_method : 'BH';
    if (!['BH', 'BY', 'holm', 'bonferroni'].includes(fdrMethod)) return { error: `unknown FDR method '${fdrMethod}'` };
    const alpha = args.alpha != null ? Number(args.alpha) : 0.05;
    const lfcThr = args.lfc_threshold != null ? Number(args.lfc_threshold) : 1;
    const omnibus = args.omnibus !== false;
    const G = feats.length; if (G < 1) return { error: 'no feature columns to test' };
    const d = design(cols, args); if (d.error) return { error: d.error };
    const { rows, nr, nall, lev, k, gi, X, dn, p } = d;

    // ---- contrasts ----
    const cl = args.contrasts; if (!cl || !cl.length) return { error: 'at least one contrast is required' };
    const cw = [], cnames = [];
    for (const ct of cl) {
      const w = new Array(k).fill(0); const wl = ct.weights || {};
      for (const nm of Object.keys(wl)) { const j = lev.indexOf(nm); if (j < 0) return { error: `contrast '${ct.name}' names '${nm}', which is not a level of ${cn} (levels: ${lev.join(', ')})` }; w[j] = Number(wl[nm]); }
      const sw = w.reduce((a, b) => a + b, 0);
      if (Math.abs(sw) > 1e-9) return { error: `contrast '${ct.name}' weights sum to ${Number(sw.toPrecision(6))}; a contrast must sum to zero` };
      if (!w.some((v) => v !== 0)) return { error: `contrast '${ct.name}' has no nonzero weight` };
      cw.push(w); cnames.push(String(ct.name));
    }
    const nC = cw.length;
    if (method === 'welch' || method === 'wilcoxon') for (const w of cw) if (!w.some((v) => v > 0) || !w.some((v) => v < 0)) return { error: 'Welch and Wilcoxon contrasts need levels with positive and with negative weights' };

    // ---- feature matrix ----
    const Y = feats.map((nm) => { const a = toNum(cols[nm]); const y = new Float64Array(nr); for (let i = 0; i < nr; i++) { const v = a[rows[i]]; y[i] = v == null ? NaN : v; } return y; });
    const nobs = new Array(G), amean = new Array(G);
    let vmin = Infinity, vmax = -Infinity, nv = 0, nwhole = 0;
    for (let j = 0; j < G; j++) {
      let c = 0, s = 0; const y = Y[j];
      for (let i = 0; i < nr; i++) { const v = y[i]; if (v === v) { c++; s += v; nv++; if (v < vmin) vmin = v; if (v > vmax) vmax = v; if (v === Math.round(v)) nwhole++; } }
      nobs[j] = c; amean[j] = c > 0 ? s / c : null;
    }
    let scaleKind = 'unknown';
    if (nv) scaleKind = vmin >= 0 && nwhole / nv >= 0.95 && vmax > 100 ? 'count-like' : vmax <= 40 ? 'log-like' : 'unknown';
    const scale = { kind: scaleKind, min: nv ? vmin : null, max: nv ? vmax : null };

    // ---- per-feature linear model ----
    const est = Array.from({ length: nC }, () => new Array(G).fill(null)), vv = Array.from({ length: nC }, () => new Array(G).fill(null));
    const fq = new Array(G).fill(null), s2 = new Array(G).fill(null), dres = new Array(G).fill(null);
    const rOm = k - 1;
    const Cm = []; if (omnibus) for (let j = 1; j < k; j++) { const row = new Array(p).fill(0); row[j] = 1; row[0] = -1; Cm.push(row); }
    const Cw = cw.map((w) => { const row = new Array(p).fill(0); for (let j = 0; j < k; j++) row[j] = w[j]; return row; });
    const quad = (V, a, b) => { let s = 0; for (let i = 0; i < a.length; i++) { if (a[i] === 0) continue; for (let j = 0; j < b.length; j++) s += a[i] * V[i][j] * b[j]; } return s; };
    if (method === 'moderated' || method === 'ordinary') {
      const groups = new Map(); const allUse = Array.from({ length: nr }, (_, i) => i);
      for (let j = 0; j < G; j++) {
        let key = 'all'; if (nobs[j] < nr) { const miss = []; for (let i = 0; i < nr; i++) if (Y[j][i] !== Y[j][i]) miss.push(i + 1); key = 'm' + miss.join(','); }
        if (!groups.has(key)) groups.set(key, { use: key === 'all' ? allUse : allUse.filter((i) => Y[j][i] === Y[j][i]), idx: [] }); groups.get(key).idx.push(j);
      }
      for (const grp of groups.values()) {
        const ys = grp.idx.map((j) => { const y = new Float64Array(grp.use.length); for (let i = 0; i < grp.use.length; i++) y[i] = Y[j][grp.use[i]]; return y; });
        const f = fitBlock(X, grp.use, ys); if (!f) continue;
        const vs = Cw.map((c) => quad(f.V, c, c));
        let Wm = null; if (omnibus) Wm = Cm.map((a) => Cm.map((b) => quad(f.V, a, b)));
        const Es = omnibus ? grp.idx.map((_, gidx) => Cm.map((a) => { let s = 0; for (let t = 0; t < p; t++) s += a[t] * f.beta[gidx][t]; return s; })) : null;
        const qq = omnibus ? cholQ(Wm, Es, rOm) : null;
        grp.idx.forEach((j, gidx) => {
          const yj = ys[gidx]; let flat = true; for (let i = 1; i < yj.length; i++) if (yj[i] !== yj[0]) { flat = false; break; } // one value on every row: contrasts and omnibus are exactly zero, as in R
          dres[j] = f.df; s2[j] = flat ? 0 : f.rss[gidx] / f.df;
          for (let ci = 0; ci < nC; ci++) { let s = 0; for (let t = 0; t < p; t++) s += Cw[ci][t] * f.beta[gidx][t]; est[ci][j] = flat ? 0 : s; vv[ci][j] = vs[ci]; }
          if (qq) fq[j] = flat ? 0 : qq[gidx];
        });
      }
    }
    const ok = dres.map((v) => v != null && v >= 1);

    // ---- moderation ----
    let hyper = { d0: NaN, trend: false, trend_df: 0, note: null, zero: 0, n_used: 0, df_pooled: NaN, prior_var: NaN };
    const s2post = new Array(G).fill(null), dtot = new Array(G).fill(null); let s0full = null;
    if (method === 'moderated') {
      const iu = []; for (let j = 0; j < G; j++) if (ok[j]) iu.push(j);
      if (iu.length < 1) return { error: 'no feature has a residual degree of freedom; the model leaves nothing to estimate the variance' };
      const h = hyperparameters(iu.map((j) => s2[j]), iu.map((j) => dres[j]), iu.map((j) => amean[j]), trend);
      let pooled = 0; for (const j of iu) pooled += dres[j];
      hyper = { d0: h.d0, trend: h.trend, trend_df: h.trend_df, note: h.note, zero: h.zero, n_used: iu.length, df_pooled: pooled, prior_var: medianOf(h.s0) };
      s0full = new Array(G).fill(null);
      iu.forEach((j, i) => {
        s0full[j] = h.s0[i];
        s2post[j] = Number.isFinite(h.d0) ? (dres[j] * s2[j] + h.d0 * h.s0[i]) / (dres[j] + h.d0) : h.s0[i];
        dtot[j] = Math.min(dres[j] + h.d0, pooled);
      });
    } else if (method === 'ordinary') hyper.n_used = ok.filter(Boolean).length;

    // ---- statistics per contrast ----
    const posIdx = cw.map((w) => { const o = []; for (let i = 0; i < nr; i++) if (w[gi[i] - 1] > 0) o.push(i); return o; });
    const negIdx = cw.map((w) => { const o = []; for (let i = 0; i < nr; i++) if (w[gi[i] - 1] < 0) o.push(i); return o; });
    const contrasts = [];
    for (let ci = 0; ci < nC; ci++) {
      const logfc = new Array(G).fill(null), stat = new Array(G).fill(null), pv = new Array(G).fill(null), dfs = new Array(G).fill(null);
      const tOrd = new Array(G).fill(null), pOrd = new Array(G).fill(null);
      if (method === 'moderated' || method === 'ordinary') {
        for (let j = 0; j < G; j++) {
          if (ok[j]) logfc[j] = est[ci][j];
          const sdo = Math.sqrt(vv[ci][j] * s2[j]);
          const to = ok[j] && sdo > 0 ? est[ci][j] / sdo : null;
          if (method === 'moderated') {
            tOrd[j] = to; pOrd[j] = pt2one(to, dres[j]);
            const sdm = Math.sqrt(vv[ci][j] * s2post[j]);
            stat[j] = ok[j] && sdm > 0 ? est[ci][j] / sdm : null; dfs[j] = dtot[j]; pv[j] = pt2one(stat[j], dfs[j]);
          } else { stat[j] = to; dfs[j] = dres[j]; pv[j] = pt2one(to, dres[j]); }
        }
      } else {
        for (let j = 0; j < G; j++) {
          const y = Y[j]; const yp = [], yn = [];
          for (const i of posIdx[ci]) if (y[i] === y[i]) yp.push(y[i]); for (const i of negIdx[ci]) if (y[i] === y[i]) yn.push(y[i]);
          const n1 = yp.length, n2 = yn.length;
          if (n1 > 0 && n2 > 0) logfc[j] = meanOf(yp) - meanOf(yn);
          if (method === 'welch') {
            if (n1 >= 2 && n2 >= 2) {
              const m1 = meanOf(yp), m2 = meanOf(yn); let a = 0, b = 0; for (const v of yp) a += (v - m1) * (v - m1); for (const v of yn) b += (v - m2) * (v - m2);
              const v1 = a / (n1 - 1) / n1, v2 = b / (n2 - 1) / n2, se2 = v1 + v2;
              if (se2 > 0) { const tt = (m1 - m2) / Math.sqrt(se2), df = (se2 * se2) / ((v1 * v1) / (n1 - 1) + (v2 * v2) / (n2 - 1)); stat[j] = tt; dfs[j] = df; pv[j] = pt2one(tt, df); }
            }
          } else if (n1 >= 1 && n2 >= 1) {
            const N = n1 + n2; const rr = rankAverage(yp.concat(yn)); let S = 0; for (let i = 0; i < n1; i++) S += rr[i]; const mr = (N + 1) / 2;
            let s2r = 0; for (const v of rr) s2r += (v - mr) * (v - mr); const sig2 = s2r / N; const e = (n1 * (N + 1)) / 2, vw = (n1 * sig2 * (N - n1)) / (N - 1);
            if (vw > 0) { const z = (S - e) / Math.sqrt(vw); stat[j] = z; pv[j] = 2 * pnorm(-Math.abs(z)); }
          }
        }
      }
      const fdr = padjust(pv, fdrMethod);
      const sig = fdr.map((v) => v != null && v < alpha);
      const cls = pv.map((v, j) => { if (v == null) return null; const both = sig[j] && logfc[j] != null && Math.abs(logfc[j]) >= lfcThr; return both && logfc[j] > 0 ? 2 : both && logfc[j] < 0 ? 3 : sig[j] ? 1 : 0; });
      const cnt = (a) => a.reduce((s, v) => s + (v ? 1 : 0), 0);
      contrasts.push({
        name: cnames[ci], weights: Object.fromEntries(lev.map((l, j) => [l, cw[ci][j]])), logfc, stat, p: pv, fdr, df: dfs, t_ordinary: tOrd, p_ordinary: pOrd,
        neglog10_p: pv.map(nl10), neglog10_fdr: fdr.map(nl10), class: cls,
        counts: { tested: cnt(pv.map((v) => v != null)), significant_raw: cnt(pv.map((v) => v != null && v < alpha)), significant_fdr: cnt(sig), up: cnt(cls.map((c) => c === 2)), down: cnt(cls.map((c) => c === 3)) },
      });
    }

    // ---- omnibus over the class ----
    let om = null;
    if (omnibus) {
      let fs = new Array(G).fill(null), pf_ = new Array(G).fill(null), df2 = new Array(G).fill(null), label;
      if (method === 'moderated' || method === 'ordinary') {
        for (let j = 0; j < G; j++) {
          if (method === 'moderated') { fs[j] = ok[j] && fq[j] != null ? fq[j] / (rOm * s2post[j]) : null; df2[j] = ok[j] ? dres[j] + hyper.d0 : null; if (!(s2post[j] > 0)) fs[j] = null; }
          else { fs[j] = ok[j] && s2[j] > 0 && fq[j] != null ? fq[j] / (rOm * s2[j]) : null; df2[j] = dres[j]; }
          pf_[j] = pfup(fs[j], rOm, df2[j]);
        }
        label = method === 'moderated' ? 'moderated F' : 'F (ordinary, from the model)';
      } else {
        for (let j = 0; j < G; j++) {
          const yv = [], gg = []; for (let i = 0; i < nr; i++) if (Y[j][i] === Y[j][i]) { yv.push(Y[j][i]); gg.push(gi[i] - 1); }
          const N = yv.length; const cnt = new Array(k).fill(0); for (const q of gg) cnt[q]++; let m = 0; for (const c of cnt) if (c > 0) m++;
          if (m < 2) continue;
          if (method === 'welch') {
            const sm = new Array(k).fill(0); yv.forEach((v, i) => { sm[gg[i]] += v; }); const mn = sm.map((s, i) => (cnt[i] > 0 ? s / cnt[i] : 0)); const mall = meanOf(yv);
            let ssb = 0; for (let i = 0; i < k; i++) if (cnt[i] > 0) ssb += cnt[i] * (mn[i] - mall) * (mn[i] - mall); let ssw = 0; yv.forEach((v, i) => { ssw += (v - mn[gg[i]]) * (v - mn[gg[i]]); });
            if (N - m >= 1 && ssw > 0) { const f = ssb / (m - 1) / (ssw / (N - m)); fs[j] = f; df2[j] = N - m; pf_[j] = pfup(f, m - 1, N - m); }
          } else {
            const rr = rankAverage(yv); const S = new Array(k).fill(0); rr.forEach((v, i) => { S[gg[i]] += v; }); const mr = (N + 1) / 2;
            let s2r = 0; for (const v of rr) s2r += (v - mr) * (v - mr); const sig2 = s2r / N, Cc = (sig2 * 12) / (N * N - 1);
            if (Cc > 0) { let st = 0; for (let i = 0; i < k; i++) if (cnt[i] > 0) st += (S[i] * S[i]) / cnt[i]; const H = ((12 * st) / (N * (N + 1)) - 3 * (N + 1)) / Cc; fs[j] = H; df2[j] = m - 1; pf_[j] = pchisq(H, m - 1, false); }
          }
        }
        label = method === 'welch' ? 'one-way F' : 'Kruskal-Wallis H';
      }
      const fdr = padjust(pf_, fdrMethod); const cnt = (a) => a.reduce((s, v) => s + (v ? 1 : 0), 0);
      om = { label, df1: rOm, stat: fs, df2, p: pf_, fdr, neglog10_p: pf_.map(nl10), neglog10_fdr: fdr.map(nl10),
        counts: { tested: cnt(pf_.map((v) => v != null)), significant_raw: cnt(pf_.map((v) => v != null && v < alpha)), significant_fdr: cnt(fdr.map((v) => v != null && v < alpha)) } };
    }

    const rg = new Array(nall).fill(null); rows.forEach((r, i) => { rg[r] = gi[i]; });
    const fin = (v) => (Number.isFinite(v) ? v : null);
    return {
      class: cn, levels: lev, n_rows: nr, n_dropped_rows: d.n_dropped, n_features: G, method, trend, fdr_method: fdrMethod, alpha, lfc_threshold: lfcThr,
      design: { columns: dn, p, df_residual: nr - p, covariates: d.covs, blocks: d.blocks, subject: d.subj },
      scale,
      hyper: { d0: fin(hyper.d0), d0_infinite: hyper.d0 === Infinity, prior_var: fin(hyper.prior_var), trend: hyper.trend, trend_df: hyper.trend_df, note: hyper.note, zero_variance: hyper.zero, n_used: hyper.n_used, df_pooled: fin(hyper.df_pooled) },
      feature: { n: nobs, ave_expr: amean, sigma: s2.map((v, j) => (ok[j] ? Math.sqrt(v) : null)), df_residual: dres, s2_post: s2post, df_total: dtot, prior_var: method === 'moderated' ? s0full : null },
      contrasts, omnibus: om, row_group: rg,
    };
  };
  R.algo = R.algo || {}; R.algo.de_padjust = padjust; R.algo.de_trigammaInverse = trigammaInverse; R.algo.de_digamma = digamma; R.algo.de_trigamma = trigamma;
})(typeof StemleafR !== 'undefined' ? StemleafR : window.StemleafR);
