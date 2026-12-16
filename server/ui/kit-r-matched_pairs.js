/* Stemleaf: the Matched Pairs op in JavaScript, for saved documents (html=true) with no server behind them.
   Matches server/r/op_matched_pairs.R item by item; server/r/compare.mjs matched_pairs proves it against R.
   Ported: the paired t report, the signed-rank test (R.tests.wilcoxSigned, as R's wilcox.test), the exact sign test
   (binom.test with p = 1/2: two-sided sums the probabilities not exceeding the observed one, with R's relErr
   1 + 1e-7), Bland-Altman limits with their confidence limits (1986, 1999), Passing-Bablok (1983: all pairwise
   slopes with x_i != x_j, slopes of exactly -1 left out, K = slopes below -1, the median shifted by K, limits from the
   ranked slopes with R's half-to-even rounding; the cusum linearity test is not implemented), Deming regression with a
   jackknife and ordinary least squares of Y2 on Y1. */
(function (R) {
  'use strict';
  const { mean, sd, variance, rankAverage } = R.stats;
  const { pt, qt, qnorm } = R.dist;
  const ZLIMIT = 1.96;
  const PB_MAX = 3000;   // Passing-Bablok pairs; same limit as r/op_matched_pairs.R (mp_pb_max)

  const num = (v) => v.map((x) => (x == null ? null : typeof x === 'number' ? x : Number.isFinite(Number(x)) && String(x).trim() !== '' ? Number(x) : null));
  const chr = (v) => v.map((x) => (x == null ? null : String(x)));
  const sortedUnique = (a) => [...new Set(a)].sort((p, q) => (p < q ? -1 : p > q ? 1 : 0));
  const sortNum = (a) => a.slice().sort((x, y) => x - y);
  const sum = (a) => { let s = 0; for (const v of a) s += v; return s; };
  function median(a) { const s = sortNum(a); const n = s.length; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; }
  /** R's round(): half to even. */
  function roundEven(v) { const f = Math.floor(v), r = v - f; if (r < 0.5) return f; if (r > 0.5) return f + 1; return f % 2 === 0 ? f : f + 1; }
  function cov(x, y) { const mx = mean(x), my = mean(y); let s = 0; for (let i = 0; i < x.length; i++) s += (x[i] - mx) * (y[i] - my); return s / (x.length - 1); }
  function cor(x, y) {
    const n = x.length, mx = mean(x), my = mean(y); let sxy = 0, sxx = 0, syy = 0;
    for (let i = 0; i < n; i++) { const a = x[i] - mx, b = y[i] - my; sxy += a * b; sxx += a * a; syy += b * b; }
    const r = (sxy / (n - 1)) / (Math.sqrt(sxx / (n - 1)) * Math.sqrt(syy / (n - 1)));
    return r > 1 ? 1 : r < -1 ? -1 : r;
  }

  // ---------- binomial with p = 1/2 ----------
  /** dbinom(0..n, n, 1/2) from log-binomial coefficients built term by term. */
  function dbinomHalf(n) {
    const out = new Array(n + 1); let lc = 0; const ln2n = n * Math.LN2; out[0] = Math.exp(-ln2n);
    for (let k = 1; k <= n; k++) { lc += Math.log((n - k + 1) / k); out[k] = Math.exp(lc - ln2n); }
    return out;
  }
  function binomTest(x, n, alt) {
    const d = dbinomHalf(n);
    const pLower = (q) => { if (q < 0) return 0; if (q >= n) return 1; let s = 0; if (q <= n / 2) { for (let i = 0; i <= q; i++) s += d[i]; return s; } for (let i = q + 1; i <= n; i++) s += d[i]; return 1 - s; };
    const pUpper = (q) => { if (q < 0) return 1; if (q >= n) return 0; let s = 0; if (q >= n / 2) { for (let i = q + 1; i <= n; i++) s += d[i]; return s; } for (let i = 0; i <= q; i++) s += d[i]; return 1 - s; };
    if (alt === 'less') return pLower(x);
    if (alt === 'greater') return pUpper(x - 1);
    const relErr = 1 + 1e-7, dx = d[x], m = n * 0.5;
    if (x === m) return 1;
    if (x < m) { let y = 0; for (let i = Math.ceil(m); i <= n; i++) if (d[i] <= dx * relErr) y++; return pLower(x) + pUpper(n - y); }
    let y = 0; for (let i = 0; i <= Math.floor(m); i++) if (d[i] <= dx * relErr) y++;
    return pLower(y - 1) + pUpper(x - 1);
  }

  function signTest(d) {
    let npos = 0, nneg = 0, nzero = 0; for (const v of d) { if (v > 0) npos++; else if (v < 0) nneg++; else nzero++; }
    const n = npos + nneg;
    if (n < 1) return { message: 'every difference is zero; the sign test is not defined', n_zero: nzero };
    return { n_positive: npos, n_negative: nneg, n_zero: nzero, n, m: (npos - nneg) / 2,
      prob_two: binomTest(npos, n, 'two.sided'), prob_gt: binomTest(npos, n, 'greater'), prob_lt: binomTest(npos, n, 'less') };
  }
  function signedRank(dIn) {
    const d = dIn.filter((v) => v !== 0); const nz = d.length;
    if (nz < 1) return { message: 'every difference is zero; the signed-rank test is not defined' };
    const r = rankAverage(d.map(Math.abs)); let tplus = 0; for (let i = 0; i < nz; i++) if (d[i] > 0) tplus += r[i];
    const exact = nz < 50 && new Set(d.map(Math.abs)).size === nz; const w = R.tests.wilcoxSigned(d, exact);
    return { statistic: tplus - (nz * (nz + 1)) / 4, prob_two: w.two, prob_gt: w.greater, prob_lt: w.less, exact, n: nz };
  }

  function blandAltman(d, alpha, zl = ZLIMIT) {
    const n = d.length; const b = mean(d), s = sd(d);
    if (n < 3) return { message: 'Bland-Altman limits need at least 3 pairs' };
    const tq = qt(1 - alpha / 2, n - 1);
    const seBias = s / Math.sqrt(n), seLim = s * Math.sqrt(1 / n + (zl * zl) / (2 * (n - 1)));
    const lo = b - zl * s, hi = b + zl * s;
    return { n, bias: b, sd: s, z: zl, level: 1 - alpha, bias_se: seBias, bias_lower: b - tq * seBias, bias_upper: b + tq * seBias,
      lower_limit: lo, lower_se: seLim, lower_limit_lower: lo - tq * seLim, lower_limit_upper: lo + tq * seLim,
      upper_limit: hi, upper_se: seLim, upper_limit_lower: hi - tq * seLim, upper_limit_upper: hi + tq * seLim };
  }

  function passingBablok(x, y, alpha) {
    const n = x.length;
    if (n > PB_MAX) return { message: `Passing-Bablok is limited to ${PB_MAX} pairs (it ranks all n(n-1)/2 pairwise slopes, ${(PB_MAX * (PB_MAX - 1) / 2e6).toFixed(1)} million at the limit); use a subset or turn it off` };
    let s = new Float64Array((n * (n - 1)) / 2), N = 0;   // typed array: 4.5 million slopes at the limit, sorted numerically in place
    for (let i = 0; i < n - 1; i++) for (let j = i + 1; j < n; j++) { const dx = x[j] - x[i]; if (dx !== 0) { const q = (y[j] - y[i]) / dx; if (q !== -1) s[N++] = q; } }
    if (N < 1) return { message: 'Passing-Bablok needs at least one pair with different Y1 values' };
    s = s.subarray(0, N); s.sort(); let K = 0; for (let t = 0; t < N; t++) if (s[t] < -1) K++; else break;
    const at = (k) => (k >= 1 && k <= N ? s[k - 1] : NaN);
    const b = N % 2 === 1 ? at((N + 1) / 2 + K) : (at(N / 2 + K) + at(N / 2 + K + 1)) / 2;
    if (Number.isNaN(b)) return { message: 'the shifted median is undefined (more than half of the slopes are below -1)', n_slopes: N, k: K };
    const a = median(y.map((v, i) => v - b * x[i]));
    const C = qnorm(1 - alpha / 2) * Math.sqrt((n * (n - 1) * (2 * n + 5)) / 18);
    const M1 = roundEven((N - C) / 2), M2 = N - M1 + 1;
    let iLo = M1 + K, iHi = M2 + K; const clamped = iLo < 1 || iHi > N;
    iLo = Math.min(Math.max(iLo, 1), N); iHi = Math.min(Math.max(iHi, 1), N);
    const bl = s[iLo - 1], bu = s[iHi - 1];
    const al = median(y.map((v, i) => v - bu * x[i])), au = median(y.map((v, i) => v - bl * x[i]));
    return { n, n_slopes: N, k: K, level: 1 - alpha, slope: b, slope_lower: bl, slope_upper: bu, intercept: a, intercept_lower: al, intercept_upper: au,
      ci_clamped: clamped, slope_includes_1: bl <= 1 && bu >= 1, intercept_includes_0: al <= 0 && au >= 0 };
  }

  function demingSlope(x, y, delta) {
    const sxx = variance(x), syy = variance(y), sxy = cov(x, y);
    return (syy - delta * sxx + Math.sqrt((syy - delta * sxx) ** 2 + 4 * delta * sxy * sxy)) / (2 * sxy);
  }
  const without = (a, i) => a.filter((_, j) => j !== i);
  function deming(x, y, delta, alpha) {
    const n = x.length;
    if (n < 3) return { message: 'Deming regression needs at least 3 pairs' };
    if (n > 5000) return { message: 'Deming regression with jackknife limits is limited to 5000 pairs (it refits the line once per pair); use a subset or turn it off' };
    if (variance(x) === 0 || variance(y) === 0 || cov(x, y) === 0) return { message: 'Deming regression needs variation in both columns and a nonzero covariance' };
    const b = demingSlope(x, y, delta), a = mean(y) - b * mean(x); const jb = [], ja = [];
    for (let i = 0; i < n; i++) { const xi = without(x, i), yi = without(y, i); const bi = demingSlope(xi, yi, delta); jb.push(bi); ja.push(mean(yi) - bi * mean(xi)); }
    const seB = sd(jb.map((v) => n * b - (n - 1) * v)) / Math.sqrt(n), seA = sd(ja.map((v) => n * a - (n - 1) * v)) / Math.sqrt(n);
    const tq = qt(1 - alpha / 2, n - 2);
    const bl = b - tq * seB, bu = b + tq * seB, al = a - tq * seA, au = a + tq * seA;
    return { n, ratio: delta, level: 1 - alpha, slope: b, slope_se: seB, slope_lower: bl, slope_upper: bu, intercept: a, intercept_se: seA, intercept_lower: al, intercept_upper: au,
      slope_includes_1: bl <= 1 && bu >= 1, intercept_includes_0: al <= 0 && au >= 0 };
  }

  function ols(x, y, alpha) {
    const n = x.length;
    if (n < 3) return { message: 'the regression line needs at least 3 pairs' };
    const mx = mean(x), my = mean(y); let sxx = 0, sxy = 0, syy = 0;
    for (let i = 0; i < n; i++) { sxx += (x[i] - mx) ** 2; sxy += (x[i] - mx) * (y[i] - my); syy += (y[i] - my) ** 2; }
    if (sxx === 0) return { message: 'Y1 is constant; no regression line' };
    const b = sxy / sxx, a = my - b * mx; let rss = 0; for (let i = 0; i < n; i++) rss += (y[i] - a - b * x[i]) ** 2;
    const sigma = Math.sqrt(rss / (n - 2)), seB = sigma / Math.sqrt(sxx), seA = sigma * Math.sqrt(1 / n + (mx * mx) / sxx), tq = qt(1 - alpha / 2, n - 2);
    return { n, intercept: a, slope: b, intercept_se: seA, slope_se: seB, slope_lower: b - tq * seB, slope_upper: b + tq * seB,
      intercept_lower: a - tq * seA, intercept_upper: a + tq * seA, rsquare: syy > 0 ? 1 - rss / syy : null, rmse: sigma };
  }

  function report(y1In, y2In, rowIn, n1, n2, level, nRows, opts, alpha, delta, zl = ZLIMIT) {
    const keep = y1In.map((v, i) => v != null && y2In[i] != null && !Number.isNaN(v) && !Number.isNaN(y2In[i]));
    const y1 = y1In.filter((_, i) => keep[i]), y2 = y2In.filter((_, i) => keep[i]), row = rowIn.filter((_, i) => keep[i]); const n = y1.length;
    const rep = { y1: n1, y2: n2, level, n_rows: nRows, n };
    if (n < 2) { rep.message = `fewer than 2 complete pairs (${n})`; return rep; }
    const d = y2.map((v, i) => v - y1[i]), m = y1.map((v, i) => (v + y2[i]) / 2);
    const md = mean(d), sdd = sd(d), se = sdd / Math.sqrt(n), df = n - 1, tq = qt(1 - alpha / 2, df); const tr = md / se;
    const pT = Number.isNaN(tr) ? NaN : 2 * pt(-Math.abs(tr), df), pG = Number.isNaN(tr) ? NaN : pt(tr, df, false), pL = Number.isNaN(tr) ? NaN : pt(tr, df);
    rep.points = { y1, y2, mean: m, diff: d, row };
    rep.difference = { mean_y1: mean(y1), mean_y2: mean(y2), mean_difference: md, sd_difference: sdd, std_error: se, lower: md - tq * se, upper: md + tq * se, level: 1 - alpha, n,
      correlation: cor(y1, y2), t_ratio: tr, df, prob_t: pT, prob_gt: pG, prob_lt: pL };
    rep.plot = { mean_diff: md, ci_lower: md - tq * se, ci_upper: md + tq * se, reference: 0 };
    rep.signed_rank = signedRank(d); rep.sign_test = signTest(d);
    if (opts.includes('bland_altman') || opts.includes('ba_percent')) {
      rep.bland_altman = blandAltman(d, alpha, zl);
      if (opts.includes('ba_percent')) {
        const k = m.map((v) => v !== 0); const mk = m.filter((_, i) => k[i]);
        const dpp = d.filter((_, i) => k[i]).map((v, i) => (100 * v) / mk[i]);
        const pc = blandAltman(dpp, alpha, zl); pc.points = { mean: mk, diff: dpp, row: row.filter((_, i) => k[i]) }; pc.n_dropped = n - mk.length;
        rep.bland_altman_percent = pc;
      }
    }
    if (opts.includes('passing_bablok')) rep.passing_bablok = passingBablok(y1, y2, alpha);
    if (opts.includes('deming')) rep.deming = deming(y1, y2, delta, alpha);
    if (opts.includes('scatter')) { let lo = Infinity, hi = -Infinity; for (const v of y1.concat(y2)) { if (v < lo) lo = v; if (v > hi) hi = v; } rep.scatter = { identity: { min: lo, max: hi }, ols: ols(y1, y2, alpha) }; }
    return rep;
  }

  R.ops.matched_pairs = (cols, args) => {
    const alpha = args.alpha == null ? 0.05 : Number(args.alpha);
    if (!Number.isFinite(alpha) || alpha <= 0 || alpha >= 1) throw new Error('alpha must be between 0 and 1');
    const delta = args.deming_ratio == null ? 1 : Number(args.deming_ratio);
    if (!Number.isFinite(delta) || delta <= 0) throw new Error('deming_ratio must be positive');
    const zl = args.limit_multiplier == null ? ZLIMIT : Number(args.limit_multiplier);
    if (!Number.isFinite(zl) || zl < 1 || zl > 3) throw new Error('limit_multiplier must be between 1 and 3 (1.96 or 2 are the usual choices)');
    const opts = Array.isArray(args.options) ? args.options : args.options ? [args.options] : [];
    const prs = args.pairs && args.pairs.length ? args.pairs : [{ y1: args.y1, y2: args.y2 }];
    const by = args.by == null || args.by === '' ? null : args.by;
    const g = by == null ? null : chr(cols[by]);
    const levelsBy = by == null ? [null] : sortedUnique(g.filter((v) => v != null && v !== ''));
    if (by != null && !levelsBy.length) throw new Error(`'${by}' has no non-missing levels`);
    const reports = [];
    for (const p of prs) {
      const y1 = num(cols[p.y1]), y2 = num(cols[p.y2]); const row = y1.map((_, i) => i);
      for (const lv of levelsBy) {
        const sel = by == null ? y1.map(() => true) : g.map((v) => v != null && v === lv);
        const f = (a) => a.filter((_, i) => sel[i]);
        reports.push(report(f(y1), f(y2), f(row), p.y1, p.y2, lv, sel.filter(Boolean).length, opts, alpha, delta, zl));
      }
    }
    const good = reports.filter((r) => r.message == null);
    if (!good.length) throw new Error(reports[0].message);
    return { kind: 'matched_pairs', by, options: opts.slice(), alpha, level: 1 - alpha, deming_ratio: delta, limit_multiplier: zl, reports,
      mean_difference: good[0].difference.mean_difference, correlation: good[0].difference.correlation, n: good[0].n };
  };
})(typeof StemleafR !== 'undefined' ? StemleafR : window.StemleafR);
