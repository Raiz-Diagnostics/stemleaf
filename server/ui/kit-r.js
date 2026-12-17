/* Stemleaf: the R analysis layer in JavaScript, for saved documents (html=true) that have no server behind them.
   Same algorithms as server/r/*.R, so a filter or an option changed inside a saved tile recomputes the numbers R
   would return: type-6 quantiles, R's pretty breaks and Sturges bins, t, chi-square, F and normal distributions,
   Shapiro-Wilk (Royston 1995, AS R94 as in R's swilk.c), the signed-rank test, a stem-and-leaf display.
   server/r/compare.mjs checks every op here against R. Loads in a browser (window.StemleafR) and in Node (module.exports). */
(function (root) {
  'use strict';
  const EPS = 2.220446049250313e-16;

  // ---------- vectors ----------
  const sum = (a) => { let s = 0; for (const v of a) s += v; return s; };
  function mean(a) { // R: two-pass mean
    const n = a.length; if (!n) return NaN; let s = 0; for (const v of a) s += v; let m = s / n; let t = 0; for (const v of a) t += v - m; return m + t / n;
  }
  function variance(a) { const n = a.length; if (n < 2) return NaN; const m = mean(a); let s = 0; for (const v of a) s += (v - m) * (v - m); return s / (n - 1); }
  const sd = (a) => Math.sqrt(variance(a));
  const sortNum = (a) => a.slice().sort((x, y) => x - y);
  const seq = (from, to, len) => { if (len === 1) return [from]; const out = new Array(len); for (let i = 0; i < len; i++) out[i] = from + (to - from) * i / (len - 1); return out; };
  function rankAverage(a) { // R rank(ties.method = "average")
    const idx = a.map((v, i) => i).sort((i, j) => a[i] - a[j]); const r = new Array(a.length); let i = 0;
    while (i < idx.length) { let j = i; while (j + 1 < idx.length && a[idx[j + 1]] === a[idx[i]]) j++; const avg = (i + j) / 2 + 1; for (let k = i; k <= j; k++) r[idx[k]] = avg; i = j + 1; }
    return r;
  }

  // ---------- special functions ----------
  const LANCZOS = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  function lgamma(x) {
    if (x < 0.5) return Math.log(Math.PI / Math.abs(Math.sin(Math.PI * x))) - lgamma(1 - x);
    x -= 1; let a = LANCZOS[0]; const t = x + 7.5;
    for (let i = 1; i < 9; i++) a += LANCZOS[i] / (x + i);
    return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(a);
  }
  // Regularized incomplete gamma P(a, x) and Q(a, x) (series and continued fraction, Numerical Recipes).
  function gammaP(a, x) {
    if (x <= 0) return 0;
    if (x < a + 1) { let ap = a, s = 1 / a, del = s; for (let n = 0; n < 1000; n++) { ap += 1; del *= x / ap; s += del; if (Math.abs(del) < Math.abs(s) * 1e-16) break; } return s * Math.exp(-x + a * Math.log(x) - lgamma(a)); }
    return 1 - gammaQcf(a, x);
  }
  function gammaQcf(a, x) {
    const FPMIN = 1e-300; let b = x + 1 - a, c = 1 / FPMIN, d = 1 / b, h = d;
    for (let i = 1; i < 1000; i++) { const an = -i * (i - a); b += 2; d = an * d + b; if (Math.abs(d) < FPMIN) d = FPMIN; c = b + an / c; if (Math.abs(c) < FPMIN) c = FPMIN; d = 1 / d; const del = d * c; h *= del; if (Math.abs(del - 1) < 1e-16) break; }
    return Math.exp(-x + a * Math.log(x) - lgamma(a)) * h;
  }
  const gammaQ = (a, x) => (x <= 0 ? 1 : x < a + 1 ? 1 - gammaP(a, x) : gammaQcf(a, x));
  // Regularized incomplete beta I_x(a, b) (Lentz continued fraction, Numerical Recipes).
  function betacf(a, b, x) {
    const FPMIN = 1e-300, qab = a + b, qap = a + 1, qam = a - 1; let c = 1, d = 1 - qab * x / qap; if (Math.abs(d) < FPMIN) d = FPMIN; d = 1 / d; let h = d;
    for (let m = 1; m <= 2000; m++) {
      const m2 = 2 * m; let aa = m * (b - m) * x / ((qam + m2) * (a + m2)); d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN; c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN; d = 1 / d; h *= d * c;
      aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2)); d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN; c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN; d = 1 / d; const del = d * c; h *= del; if (Math.abs(del - 1) < 1e-16) break;
    }
    return h;
  }
  function ibeta(a, b, x) {
    if (x <= 0) return 0; if (x >= 1) return 1;
    const bt = Math.exp(lgamma(a + b) - lgamma(a) - lgamma(b) + a * Math.log(x) + b * Math.log(1 - x));
    return x < (a + 1) / (a + b + 2) ? bt * betacf(a, b, x) / a : 1 - bt * betacf(b, a, 1 - x) / b;
  }

  // ---------- distributions (R names) ----------
  const erfc = (z) => (z >= 0 ? gammaQ(0.5, z * z) : 1 + gammaP(0.5, z * z));
  function pnorm(q, m = 0, s = 1, lower = true) { const z = (q - m) / s; const p = 0.5 * erfc(-z / Math.SQRT2); return lower ? p : 0.5 * erfc(z / Math.SQRT2); }
  const dnorm = (x, m = 0, s = 1, log = false) => { const z = (x - m) / s; const l = -0.5 * Math.log(2 * Math.PI) - Math.log(s) - 0.5 * z * z; return log ? l : Math.exp(l); };
  function qnorm(p, m = 0, s = 1) {
    if (p <= 0) return -Infinity; if (p >= 1) return Infinity;
    // Abramowitz and Stegun 26.2.23 as the start, then Newton steps to full precision.
    const pp = p < 0.5 ? p : 1 - p; const t = Math.sqrt(-2 * Math.log(pp));
    let z = t - (2.515517 + 0.802853 * t + 0.010328 * t * t) / (1 + 1.432788 * t + 0.189269 * t * t + 0.001308 * t * t * t);
    if (p < 0.5) z = -z;
    for (let i = 0; i < 6; i++) { const err = pnorm(z) - p; const d = dnorm(z); if (d <= 0) break; const step = err / d; z -= step; if (Math.abs(step) < 1e-15 * Math.max(1, Math.abs(z))) break; }
    return m + s * z;
  }
  function pt(t, df, lower = true) {
    if (!Number.isFinite(t)) return t > 0 === lower ? 1 : 0;
    const x = df / (df + t * t); const tail = 0.5 * ibeta(df / 2, 0.5, x); // P(T > |t|)
    const p = t > 0 ? 1 - tail : tail; return lower ? p : 1 - p;
  }
  const dt = (t, df) => Math.exp(lgamma((df + 1) / 2) - lgamma(df / 2) - 0.5 * Math.log(df * Math.PI) - (df + 1) / 2 * Math.log1p(t * t / df));
  function qt(p, df) {
    if (p <= 0) return -Infinity; if (p >= 1) return Infinity; if (p === 0.5) return 0;
    let t = qnorm(p); if (df < 30) t *= Math.sqrt(df / Math.max(df - 2, 0.5)); // start; then safeguarded Newton
    let lo = -1e6, hi = 1e6;
    for (let i = 0; i < 200; i++) { const f = pt(t, df) - p; if (f > 0) hi = t; else lo = t; const d = dt(t, df); let nt = d > 0 ? t - f / d : (lo + hi) / 2; if (!(nt > lo && nt < hi)) nt = (lo + hi) / 2; if (Math.abs(nt - t) < 1e-14 * Math.max(1, Math.abs(t))) { t = nt; break; } t = nt; }
    return t;
  }
  const pchisq = (x, df, lower = true) => {
    if (Number.isNaN(x)) return NaN;
    if (df === 0) return lower ? (x >= 0 ? 1 : 0) : (x > 0 ? 0 : 1); // point mass at zero
    if (!Number.isFinite(x)) return x > 0 === lower ? 1 : 0;
    return lower ? gammaP(df / 2, x / 2) : gammaQ(df / 2, x / 2);
  };
  const dchisq = (x, df) => (x <= 0 ? 0 : Math.exp((df / 2 - 1) * Math.log(x) - x / 2 - (df / 2) * Math.log(2) - lgamma(df / 2)));
  function qchisq(p, df) {
    if (p <= 0) return 0; if (p >= 1) return Infinity;
    let lo = 0, hi = Math.max(1, df + 10 * Math.sqrt(2 * df)); while (pchisq(hi, df) < p) hi *= 2;
    let x = df; // safeguarded Newton
    for (let i = 0; i < 300; i++) { const f = pchisq(x, df) - p; if (f > 0) hi = x; else lo = x; const d = dchisq(x, df); let nx = d > 0 ? x - f / d : (lo + hi) / 2; if (!(nx > lo && nx < hi)) nx = (lo + hi) / 2; if (Math.abs(nx - x) < 1e-14 * Math.max(1, x)) { x = nx; break; } x = nx; }
    return x;
  }
  function pf(f, d1, d2, lower = true) {
    if (Number.isNaN(f)) return NaN;
    if (f <= 0) return lower ? 0 : 1;
    if (!Number.isFinite(f)) return lower ? 1 : 0;
    const up = ibeta(d2 / 2, d1 / 2, d2 / (d2 + d1 * f)); return lower ? 1 - up : up;
  }
  const dbeta = (x, a, b) => (x <= 0 || x >= 1 ? 0 : Math.exp((a - 1) * Math.log(x) + (b - 1) * Math.log(1 - x) - (lgamma(a) + lgamma(b) - lgamma(a + b))));
  function qbeta(p, a, b) {
    if (p <= 0) return 0; if (p >= 1) return 1;
    let lo = 0, hi = 1, x = a / (a + b); // safeguarded Newton on the regularized incomplete beta
    for (let i = 0; i < 300; i++) { const f = ibeta(a, b, x) - p; if (f > 0) hi = x; else lo = x; const d = dbeta(x, a, b); let nx = d > 0 ? x - f / d : (lo + hi) / 2; if (!(nx > lo && nx < hi)) nx = (lo + hi) / 2; if (Math.abs(nx - x) < 1e-15) { x = nx; break; } x = nx; }
    return x;
  }
  function qf(p, d1, d2) { // F quantile through the beta quantile: F = (d2/d1) * x / (1 - x), x ~ Beta(d1/2, d2/2)
    if (p <= 0) return 0; if (p >= 1) return Infinity;
    const x = qbeta(p, d1 / 2, d2 / 2); return (d2 / d1) * (x / (1 - x));
  }
  const dlnorm = (x, mu, sig, log = false) => { const l = dnorm(Math.log(x), mu, sig, true) - Math.log(x); return log ? l : Math.exp(l); };
  const dexp = (x, rate, log = false) => { const l = Math.log(rate) - rate * x; return log ? l : Math.exp(l); };

  // ---------- R's pretty(), hist() and quantile(type = 6) ----------
  // R_pretty (src/appl/pretty.c) with high.u.bias 1.5, u5.bias 2.75, shrink.sml 0.75, eps.correct 0.
  function prettyBounds(lo, up, ndiv, minN) {
    const roundingEps = 1e-10, h = 1.5, h5 = 2.75, shrink = 0.75;
    const dx = up - lo; let cell, iSmall;
    if (dx === 0 && up === 0) { cell = 1; iSmall = true; }
    else { cell = Math.max(Math.abs(lo), Math.abs(up)); let U = 1 + (h5 >= 1.5 * h + 0.5 ? 1 / (1 + h) : 1.5 / (1 + h5)); U *= Math.max(1, ndiv) * EPS; iSmall = dx < cell * U * 3; }
    if (iSmall) { if (cell > 10) cell = 9 + cell / 10; cell *= shrink; if (minN > 1) cell /= minN; }
    else { cell = dx; if (ndiv > 1) cell /= ndiv; }
    if (cell < 20 * 2.2250738585072014e-308) cell = 20 * 2.2250738585072014e-308;
    const base = Math.pow(10, Math.floor(Math.log10(cell)));
    let unit = base, ns;
    if ((ns = 2 * base) - cell < h * (cell - unit)) { unit = ns; if ((ns = 5 * base) - cell < h5 * (cell - unit)) { unit = ns; if ((ns = 10 * base) - cell < h * (cell - unit)) unit = ns; } }
    ns = Math.floor(lo / unit + roundingEps); let nu = Math.ceil(up / unit - roundingEps);
    while (ns * unit > lo + roundingEps * unit) ns--;
    while (nu * unit < up - roundingEps * unit) nu++;
    let k = Math.floor(0.5 + nu - ns);
    if (k < minN) { k = minN - k; if (ns >= 0) { nu += Math.floor(k / 2); ns -= Math.floor(k / 2) + (k % 2); } else { ns -= Math.floor(k / 2); nu += Math.floor(k / 2) + (k % 2); } ndiv = minN; } else ndiv = k;
    return { lo: ns * unit, up: nu * unit, n: ndiv };
  }
  /** pretty(range, n, min.n): R's pretty.default returns seq(l, u, length.out = n + 1). */
  function pretty(lo, up, n = 5, minN = Math.floor(n / 3)) {
    const b = prettyBounds(lo, up, n, minN);
    const out = []; for (let i = 0; i <= b.n; i++) out.push(b.lo + (b.up - b.lo) * i / b.n); // R: seq.int(l, u, length.out = n + 1)
    return out;
  }
  const nclassSturges = (n) => Math.ceil(Math.log2(n) + 1);
  /** hist(x, breaks) counts with R's fuzz: right-closed bins, the first one also closed on the left. */
  function histCounts(x, breaks) {
    const nB = breaks.length; const diffs = []; for (let i = 1; i < nB; i++) diffs.push(breaks[i] - breaks[i - 1]);
    let diddle; if (nB > 5) { const d = sortNum(diffs); diddle = 1e-7 * (d.length % 2 ? d[(d.length - 1) / 2] : (d[d.length / 2 - 1] + d[d.length / 2]) / 2); }
    else if (nB <= 3) { let lo = Infinity, hi = -Infinity; for (const v of x) { if (v < lo) lo = v; if (v > hi) hi = v; } diddle = 1e-7 * (hi - lo); }
    else diddle = 1e-7 * Math.min(...diffs.filter((d) => d > 0));
    const fb = breaks.map((b, i) => b + (i === 0 ? -diddle : diddle));
    const counts = new Array(nB - 1).fill(0);
    for (const v of x) { let lo = 0, hi = nB - 1; if (v < fb[0] || v > fb[hi]) continue; while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (v > fb[mid]) lo = mid; else hi = mid; } counts[lo] += 1; }
    return counts;
  }
  function histBins(x, bins) { // common.R hist_bins: hist(x) default (Sturges, min.n = 1) or pretty(range(x), n = bins)
    const xs = sortNum(x); const lo = xs[0], hi = xs[xs.length - 1];
    const breaks = bins == null ? pretty(lo, hi, nclassSturges(x.length), 1) : pretty(lo, hi, Math.trunc(bins));
    return { breaks, counts: histCounts(x, breaks) };
  }
  function quantile6(xs, p) { // xs sorted; R quantile(type = 6) with its fuzz
    const n = xs.length; if (!n) return NaN; const fuzz = 4 * EPS; const np = (n + 1) * p; const j = Math.floor(np + fuzz); let h = np - j; if (Math.abs(h) < fuzz) h = 0;
    const at = (k) => xs[Math.min(n - 1, Math.max(0, k - 1))]; // R pads with x[1] and x[n]
    if (h === 0) return at(j); if (h === 1) return at(j + 1); const a = at(j), b = at(j + 1); return a === b ? a : (1 - h) * a + h * b;
  }

  // ---------- Shapiro-Wilk, R's swilk.c (Royston 1995, AS R94) ----------
  function poly(cc, x) { let r = cc[0]; if (cc.length > 1) { let p = x * cc[cc.length - 1]; for (let j = cc.length - 2; j > 0; j--) p = (p + cc[j]) * x; r += p; } return r; }
  function shapiroWilk(xUnsorted) {
    const x = sortNum(xUnsorted); const n = x.length; if (n < 3 || n > 5000) return null;
    const nn2 = Math.floor(n / 2); const a = new Array(nn2 + 1).fill(0); const an = n;
    const g = [-2.273, 0.459], c1 = [0, 0.221157, -0.147981, -2.07119, 4.434685, -2.706056], c2 = [0, 0.042981, -0.293762, -1.752461, 5.682633, -3.582633];
    const c3 = [0.544, -0.39978, 0.025054, -6.714e-4], c4 = [1.3822, -0.77857, 0.062767, -0.0020322], c5 = [-1.5861, -0.31082, -0.083751, 0.0038915], c6 = [-0.4803, -0.082676, 0.0030302];
    if (n === 3) a[1] = Math.SQRT1_2;
    else {
      const an25 = an + 0.25; let summ2 = 0;
      for (let i = 1; i <= nn2; i++) { a[i] = qnorm((i - 0.375) / an25); summ2 += a[i] * a[i]; }
      summ2 *= 2; const ssumm2 = Math.sqrt(summ2); const rsn = 1 / Math.sqrt(an);
      const a1 = poly(c1, rsn) - a[1] / ssumm2; let i1, fac;
      if (n > 5) { i1 = 3; const a2 = -a[2] / ssumm2 + poly(c2, rsn); fac = Math.sqrt((summ2 - 2 * a[1] * a[1] - 2 * a[2] * a[2]) / (1 - 2 * a1 * a1 - 2 * a2 * a2)); a[2] = a2; }
      else { i1 = 2; fac = Math.sqrt((summ2 - 2 * a[1] * a[1]) / (1 - 2 * a1 * a1)); }
      a[1] = a1; for (let i = i1; i <= nn2; i++) a[i] /= -fac;
    }
    const range = x[n - 1] - x[0]; if (range < 1e-19) return null;
    const sign = (v) => (v > 0 ? 1 : v < 0 ? -1 : 0);
    let xx = x[0] / range, sx = xx, sa = -a[1];
    for (let i = 1, j = n - 1; i < n; j--) { const xi = x[i] / range; sx += xi; i++; if (i !== j) sa += sign(i - j) * a[Math.min(i, j)]; xx = xi; }
    sa /= n; sx /= n; let ssa = 0, ssx = 0, sax = 0;
    for (let i = 0, j = n - 1; i < n; i++, j--) { const asa = (i !== j ? sign(i - j) * a[1 + Math.min(i, j)] : 0) - sa; const xsx = x[i] / range - sx; ssa += asa * asa; ssx += xsx * xsx; sax += asa * xsx; }
    const ssassx = Math.sqrt(ssa * ssx); const w1 = (ssassx - sax) * (ssassx + sax) / (ssa * ssx); const w = 1 - w1;
    let pw;
    if (n === 3) { pw = Math.max(0, 1.90985931710274 * (Math.asin(Math.sqrt(w)) - 1.0471975511966)); return { w, p: pw }; }
    let y = Math.log(w1); const lx = Math.log(an); let m, s;
    if (n <= 11) { const gamma = poly(g, an); if (y >= gamma) return { w, p: 1e-99 }; y = -Math.log(gamma - y); m = poly(c3, an); s = Math.exp(poly(c4, an)); }
    else { m = poly(c5, lx); s = Math.exp(poly(c6, lx)); }
    pw = pnorm(y, m, s, false);
    return { w, p: pw };
  }

  // ---------- Wilcoxon signed rank, R's wilcox.test(x, mu = 0) ----------
  function signrankCounts(n) { const c = (n * (n + 1)) / 2; const w = new Array(c + 1).fill(0); w[0] = 1; for (let j = 1; j <= n; j++) for (let k = Math.min((j * (j + 1)) / 2, c); k >= j; k--) w[k] += w[k - j]; return w; }
  function psignrank(q, n, lower = true) {
    q = Math.round(q + 1e-7); const c = (n * (n + 1)) / 2; if (q < 0) return lower ? 0 : 1; if (q >= c) return lower ? 1 : 0;
    const w = signrankCounts(n); const f = Math.pow(2, -n); let p = 0, lt = lower;
    if (q <= c / 2) { for (let i = 0; i <= q; i++) p += w[i] * f; } else { const qq = c - q; for (let i = 0; i < qq; i++) p += w[i] * f; lt = !lt; }
    return lt ? p : 1 - p;
  }
  /** p-values of wilcox.test(d, mu = 0) for the three alternatives; exact as R decides when `exact` is null. */
  function wilcoxSigned(dIn, exact = null) {
    const d = dIn.filter((v) => v !== 0); const n = d.length; if (!n) return null;
    const r = rankAverage(d.map(Math.abs)); let V = 0; for (let i = 0; i < n; i++) if (d[i] > 0) V += r[i];
    const ties = new Map(); for (const v of d.map(Math.abs)) ties.set(v, (ties.get(v) || 0) + 1); const hasTies = [...ties.values()].some((c) => c > 1);
    if (exact == null) exact = n < 50 && !hasTies;
    if (exact && !hasTies) {
      const mid = (n * (n + 1)) / 4;
      const two = Math.min(1, 2 * (V > mid ? psignrank(V - 1, n, false) : psignrank(V, n)));
      return { statistic: V, two, greater: psignrank(V - 1, n, false), less: psignrank(V, n), exact: true, n };
    }
    const mid = (n * (n + 1)) / 4; let tiesum = 0; for (const c of ties.values()) tiesum += c * c * c - c;
    const sigma = Math.sqrt((n * (n + 1) * (2 * n + 1)) / 24 - tiesum / 48); const z0 = V - mid;
    const zOf = (corr) => (z0 - corr) / sigma; const sgn = z0 > 0 ? 1 : z0 < 0 ? -1 : 0;
    const zt = zOf(sgn * 0.5);
    return { statistic: V, two: Math.min(1, 2 * Math.min(pnorm(zt), pnorm(zt, 0, 1, false))), greater: pnorm(zOf(0.5), 0, 1, false), less: pnorm(zOf(-0.5)), exact: false, n };
  }

  // ---------- stem-and-leaf display (our own layout; the R op stem_leaf_lines in r/op_distribution_extra.R is the same algorithm) ----------
  // A row never holds two different stems, so within every row the leaves are in increasing order and the rows run from the
  // smallest value to the largest. The leaf unit is u = 10^p and a stem is a whole number of 10u. Each value is rounded to a
  // multiple of u (half away from zero), the stem is the digits above the last one and the leaf is the last digit.
  // Row unit: one row per stem (leaves 0-9), two rows per stem (leaves 0-4 marked *, 5-9 marked .) or five rows per stem
  // (0-1 *, 2-3 t, 4-5 f, 6-7 s, 8-9 .). The finest of these (smallest row width, on the ladder 1, 2, 5, 10, 20, 50, ... times a
  // power of ten) whose rows from the smallest to the largest value, empty rows included, number at most
  // max(5, ceil(10 log10 n)) is used: 17 rows for 48 values, 30 for 1000. A negative value is shown by its magnitude under a
  // stem with a minus sign ("-0" for values between -1 and 0 stem units), the leaves of such a row are magnitudes in increasing
  // order, and the rows run from the most negative stem down to "-0" and then from "0" up. Rows with more than 68 leaves show the
  // first 68 and then "+k" for the k not shown. All values equal gives one row.
  function stem(xUnsorted, width = 80) {
    const x = sortNum(xUnsorted); const n = x.length; if (n < 2) return [];
    const T = Math.max(5, Math.ceil(10 * Math.log10(n)));
    const p10 = (k) => Number('1e' + k);
    const cache = new Map();
    const scaled = (p) => {
      if (!cache.has(p)) cache.set(p, x.map((xi) => { const q = p <= 0 ? xi * p10(-p) : xi / p10(p); const a = Math.floor(Math.abs(q) + 0.5 + 1e-9); return q < 0 && a > 0 ? -a : a; }));
      return cache.get(p);
    };
    const ordOf = (vi, R) => { const m = Math.abs(vi), r = Math.floor(m / 10) * R + Math.floor((m % 10) / (10 / R)); return vi < 0 ? -r - 1 : r; };
    const span = (v, R) => ordOf(v[n - 1], R) - ordOf(v[0], R) + 1;
    const range = x[n - 1] - x[0];
    let pick = null;
    if (range > 0) {
      const p0 = Math.floor(Math.log10(range)) - 3;
      for (let p = p0; p <= p0 + 12 && !pick; p++) for (const R of [5, 2, 1]) if (span(scaled(p), R) <= T) { pick = { p, R }; break; }
      if (!pick) pick = { p: p0 + 12, R: 1 };
    } else pick = { p: x[0] !== 0 ? Math.floor(Math.log10(Math.abs(x[0]))) - 1 : 0, R: 1 };
    const { p, R } = pick, v = scaled(p);
    const marks = { 1: [''], 2: ['*', '.'], 5: ['*', 't', 'f', 's', '.'] }[R];
    const rows = new Map();
    for (const vi of v) { const o = ordOf(vi, R); if (!rows.has(o)) rows.set(o, []); rows.get(o).push(Math.abs(vi) % 10); }
    const first = ordOf(v[0], R), last = ordOf(v[n - 1], R);
    const labels = [];
    for (let o = first; o <= last; o++) { const r = o < 0 ? -o - 1 : o; labels.push({ o, text: (o < 0 ? '-' : '') + Math.floor(r / R) + marks[r % R] }); }
    const lw = Math.max(...labels.map((l) => l.text.length));
    const pd = p + 1;
    const unit = p >= 0 ? '1' + '0'.repeat(p) : '0.' + '0'.repeat(-p - 1) + '1';
    const lines = [`  The decimal point is ${pd === 0 ? 'at the |' : `${Math.abs(pd)} digit(s) to the ${pd > 0 ? 'right' : 'left'} of the |`}; leaf unit ${unit}`];
    if (R === 2) lines.push('  Row marks: * leaves 0-4, . leaves 5-9');
    if (R === 5) lines.push('  Row marks: * leaves 0-1, t 2-3, f 4-5, s 6-7, . 8-9');
    for (const l of labels) {
      const d = (rows.get(l.o) || []).sort((a, b) => a - b); const shown = d.slice(0, width - 12);
      lines.push('  ' + l.text.padStart(lw) + ' | ' + shown.join('') + (d.length > shown.length ? `+${d.length - shown.length}` : ''));
    }
    return lines;
  }

  // ---------- column helpers (common.R) ----------
  const QUANTILE_TABLE_PROBS = [1, 0.995, 0.975, 0.9, 0.75, 0.5, 0.25, 0.1, 0.025, 0.005, 0];
  const QUANTILE_TABLE_LABELS = ['100.0% maximum', '99.5%', '97.5%', '90.0%', '75.0% quartile', '50.0% median', '25.0% quartile', '10.0%', '2.5%', '0.5%', '0.0% minimum'];
  const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
  function num(v) { return v.map((x) => (x == null ? null : typeof x === 'number' ? x : Number.isFinite(Number(x)) && String(x).trim() !== '' ? Number(x) : null)); }
  function chr(v) { return v.map((x) => (x == null ? null : String(x))); }
  // A table can declare a column nominal (meta.type, set by column_info or carried in a workspace). applyFilter marks such a column
  // (one whose values would otherwise read as numbers) with declare(); isNumericCol then answers false whatever the values are,
  // so a numeric column declared nominal is a factor in every op, with its plain values ("1", "2", ...) as the levels.
  // The mark is a non-enumerable property on the array. When the array is written as JSON (server to Rscript) it becomes
  // { __declared, values }, which r/analysis.R unwraps into attr(v, "declared"); r/common.R is_numeric_col reads that.
  function declare(arr, type) {
    Object.defineProperty(arr, '_declared', { value: type, enumerable: false, configurable: true });
    Object.defineProperty(arr, 'toJSON', { value: function () { return { __declared: this._declared, values: Array.prototype.slice.call(this) }; }, enumerable: false, configurable: true });
    return arr;
  }
  function isNumericCol(v) {
    if (v._declared === 'nominal') return false;
    const x = v.filter((e) => e != null); if (!x.length) return false; if (x.every((e) => typeof e === 'number')) return true; if (x.every((e) => typeof e === 'boolean')) return false;
    const s = x.map(String).filter((e) => e !== ''); if (!s.length) return false; let ok = 0; for (const e of s) if (Number.isFinite(Number(e)) && e.trim() !== '') ok++; return ok / s.length > 0.95;
  }
  const colType = (v) => (isNumericCol(v) ? 'continuous' : 'nominal');
  function table(s) { // R table(): levels sorted (C collation), counts
    const m = new Map(); for (const v of s) m.set(v, (m.get(v) || 0) + 1); const lev = [...m.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)); return { levels: lev, counts: lev.map((l) => m.get(l)) };
  }
  function boxStats(x) {
    const xs = sortNum(x); const q1 = quantile6(xs, 0.25), med = quantile6(xs, 0.5), q3 = quantile6(xs, 0.75); const iqr = q3 - q1, lo = q1 - 1.5 * iqr, hi = q3 + 1.5 * iqr;
    let wlo = Infinity, whi = -Infinity; for (const v of xs) if (v >= lo && v <= hi) { if (v < wlo) wlo = v; if (v > whi) whi = v; }
    return { q1, median: med, q3, whisker_low: wlo, whisker_high: whi, outliers: x.filter((v) => v < lo || v > hi), mean: mean(x) }; // outliers in data order, as R returns them
  }

  // ---------- dataset helpers: one implementation for the server (lib/engine.mjs loads this file) and for saved documents ----------
  // A dataset: { id, name, names, columns: {name: values}, meta: [{name, type}], nrow, states, subsets }.
  // Row states: excluded rows stay out of every analysis, hidden rows stay out of point plots, colors,
  // markers and labels decorate points. Row numbers count from 0 in the unfiltered table; subsets are named row sets.
  const emptyStates = () => ({ excluded: [], hidden: [], colors: {}, markers: {}, labeled: [] });
  const MARKERS = ['circle', 'square', 'diamond', 'triangle', 'plus', 'x'];
  // Plot color themes (ui/kit-x-theme.js draws them). A table keeps its theme with its row states, so every tile on it agrees.
  const THEMES = ['default', 'classic', 'grayscale', 'pastel', 'bold'];
  const PALETTE = ['#c0392b', '#2e86c1', '#27ae60', '#f39c12', '#8e44ad', '#16a085', '#7f8c8d', '#000000'];
  const hasOwn = (o, k) => !!o && Object.prototype.hasOwnProperty.call(o, k);
  // assigning to a plain object under the key __proto__ would replace its prototype; define the property instead
  const setOwn = (o, k, v) => { Object.defineProperty(o, k, { value: v, enumerable: true, writable: true, configurable: true }); };
  function statesOf(ds) { if (!ds.states) ds.states = emptyStates(); if (!ds.subsets) ds.subsets = {}; return ds.states; }
  /**
   * applyFilter(ds, filter): excluded rows always go; then every item must pass: { column, in } for nominal,
   * { column, min, max } for continuous, { rows, exclude? } for a row list, { subset } for a named subset.
   */
  function applyFilter(ds, filter) {
    const st = statesOf(ds); const items = Array.isArray(filter) ? filter : [];
    if (!items.length && !st.excluded.length) return withDeclared(ds);
    const excluded = new Set(st.excluded);
    const rowSets = items.map((f) => (Array.isArray(f.rows) ? new Set(f.rows) : typeof f.subset === 'string' ? new Set(hasOwn(ds.subsets, f.subset) ? ds.subsets[f.subset] : []) : null));
    for (const f of items) if (typeof f.subset === 'string' && !hasOwn(ds.subsets, f.subset)) throw new Error(`filter: unknown subset '${f.subset}'`);
    const keep = [];
    for (let i = 0; i < ds.nrow; i++) {
      if (excluded.has(i)) continue;
      let ok = true;
      for (let k = 0; k < items.length; k++) {
        const f = items[k];
        if (rowSets[k]) { if (rowSets[k].has(i) === !!f.exclude) { ok = false; break; } continue; }
        if (!hasOwn(ds.columns, f.column)) throw new Error(`filter: unknown column '${f.column}'`);
        const v = ds.columns[f.column][i];
        if (v == null) { ok = false; break; }
        if (Array.isArray(f.in)) { if (!f.in.includes(String(v))) { ok = false; break; } }
        else { if (f.min != null && v < f.min) { ok = false; break; } if (f.max != null && v > f.max) { ok = false; break; } }
      }
      if (ok) keep.push(i);
    }
    const columns = {};
    for (const n of ds.names) { const src = ds.columns[n]; columns[n] = keep.map((i) => src[i]); }
    return withDeclared({ ...ds, columns, nrow: keep.length, filtered: true, filter: items, nrow_total: ds.nrow, rows: keep, excluded_count: st.excluded.length }, true);
  }
  // Marks the columns the table declares nominal whose values would read as numbers (see declare above). The stored arrays are
  // never marked: an unfiltered table gets a view with marked copies of just those columns; a filtered one marks its own copies.
  function withDeclared(ds, own) {
    let columns = null;
    for (const m of ds.meta || []) {
      if (m.type !== 'nominal') continue;
      const a = ds.columns[m.name]; if (!a || a._declared || !readsNumeric(a)) continue;
      if (!columns) columns = own ? ds.columns : { ...ds.columns };
      declare(own ? a : (columns[m.name] = a.slice()), 'nominal');
    }
    return columns && !own ? { ...ds, columns } : ds;
  }
  // Cheap guard in front of isNumericCol: stops as soon as more than 5% of the entries cannot be numbers (then isNumericCol is false).
  function readsNumeric(a) {
    const limit = a.length * 0.05; let bad = 0;
    for (let i = 0; i < a.length; i++) {
      const e = a[i]; if (e == null || typeof e === 'number') continue;
      if (typeof e === 'boolean') return false;
      const s = String(e);
      if (s !== '' && (!Number.isFinite(Number(s)) || s.trim() === '') && ++bad > limit) return false;
    }
    return isNumericCol(a);
  }
  /**
   * Honors the column types a workspace file declares: for each column entry ({ name, type }) whose type is nominal while the
   * values were read as numbers, the values become their plain text ("1", "2", ...) and the meta says nominal. t = { names,
   * columns, meta } as parseTable builds it and rows the raw workspace rows, so the text is the cell as written ("007" stays "007").
   * A continuous declaration changes nothing (a column that reads as text stays text).
   */
  function applyColumnTypes(t, entries, rows) {
    if (!Array.isArray(entries) || !Array.isArray(rows)) return t;
    const MISSING = ['', 'NA', 'N/A', 'NaN', 'null', 'NULL', '.', '-'];
    entries.forEach((c, j) => {
      const m = t.meta[j];
      if (!m || !c || typeof c !== 'object' || c.type !== 'nominal' || m.type === 'nominal') return;
      t.columns[m.name] = Array.from({ length: t.nrow }, (_, r) => { const v = rows[r] ? rows[r][j] : null; if (v == null) return null; const s = String(v).trim(); return MISSING.includes(s) ? null : s; });
      m.type = 'nominal'; m.missing = t.columns[m.name].filter((x) => x === null).length;
    });
    return t;
  }
  /** Row states of a result, by position in the kept rows (keep = row numbers, or null for all rows), plus counts. */
  function rowStatesOf(ds, keep) {
    const st = statesOf(ds); const pos = new Map(); (keep || Array.from({ length: ds.nrow }, (_, i) => i)).forEach((id, p) => pos.set(id, p));
    const hidden = st.hidden.filter((id) => pos.has(id)).map((id) => pos.get(id)).sort((a, b) => a - b);
    const labeled = st.labeled.filter((id) => pos.has(id)).map((id) => pos.get(id)).sort((a, b) => a - b);
    const colors = {}, markers = {};
    for (const [id, c] of Object.entries(st.colors)) if (pos.has(+id)) colors[pos.get(+id)] = c;
    for (const [id, m] of Object.entries(st.markers)) if (pos.has(+id)) markers[pos.get(+id)] = m;
    const subsets = {}; for (const [name, rows] of Object.entries(ds.subsets || {})) subsets[name] = rows.length;
    return { hidden, labeled, colors, markers, theme: st.theme || 'default', subsets, subset_rows: ds.subsets || {}, excluded_rows: st.excluded.slice(), counts: { total: ds.nrow, excluded: st.excluded.length, hidden: st.hidden.length, colored: Object.keys(st.colors).length, marked: Object.keys(st.markers).length, labeled: st.labeled.length } };
  }
  /**
   * updateStates(ds, args): the row_states tool. args: { excluded: {rows, on}, hidden: {rows, on}, labeled: {rows, on},
   * color: {rows, value|null}, marker: {rows, value|null}, clear: [excluded|hidden|labeled|colors|markers|all],
   * subset: {name, rows} | {remove: name} | {rename: name, to: name}, theme: one of THEMES }. Row numbers count from 0 in the
   * unfiltered table.
   */
  function updateStates(ds, args = {}) {
    const st = statesOf(ds); const n = ds.nrow;
    const ids = (rows) => { const out = []; for (const r of [].concat(rows || [])) { const i = Math.trunc(Number(r)); if (!Number.isInteger(i) || i < 0 || i >= n) throw new Error(`row ${r} is outside the table (rows count from 0 to ${n - 1})`); out.push(i); } return out; };
    const setList = (key, rows, on) => { const s = new Set(st[key]); for (const i of ids(rows)) { if (on === false) s.delete(i); else s.add(i); } st[key] = [...s].sort((a, b) => a - b); };
    for (const key of ['excluded', 'hidden', 'labeled']) if (args[key] && typeof args[key] === 'object') setList(key, args[key].rows, args[key].on !== false);
    if (args.color && typeof args.color === 'object') { const v = args.color.value; if (v != null && !/^#[0-9a-fA-F]{6}$/.test(String(v))) throw new Error('color must be a #rrggbb value or null'); for (const i of ids(args.color.rows)) { if (v == null) delete st.colors[i]; else st.colors[i] = String(v).toLowerCase(); } }
    if (args.marker && typeof args.marker === 'object') { const v = args.marker.value; if (v != null && !MARKERS.includes(String(v))) throw new Error(`marker must be one of ${MARKERS.join(', ')} or null`); for (const i of ids(args.marker.rows)) { if (v == null) delete st.markers[i]; else st.markers[i] = String(v); } }
    if (args.theme != null) { const v = String(args.theme); if (!THEMES.includes(v)) throw new Error(`theme must be one of ${THEMES.join(', ')}`); if (v === 'default') delete st.theme; else st.theme = v; }
    for (const c of [].concat(args.clear || [])) {
      if (c === 'all') { ds.states = emptyStates(); Object.assign(st, ds.states); ds.states = st; }
      else if (c === 'excluded' || c === 'hidden' || c === 'labeled') st[c] = [];
      else if (c === 'colors') st.colors = {};
      else if (c === 'markers') st.markers = {};
      else throw new Error(`clear: unknown state '${c}'`);
    }
    if (args.subset && typeof args.subset === 'object') {
      const s = args.subset;
      if (s.remove != null) { if (hasOwn(ds.subsets, String(s.remove))) delete ds.subsets[String(s.remove)]; }
      else if (s.rename != null) { const from = String(s.rename), to = String(s.to || '').trim(); if (!hasOwn(ds.subsets, from)) throw new Error(`unknown subset '${from}'`); if (!to) throw new Error('rename needs a new name'); setOwn(ds.subsets, to, ds.subsets[from]); if (to !== from) delete ds.subsets[from]; }
      else { const name = String(s.name || '').trim().slice(0, 80); if (!name) throw new Error('subset needs a name'); const rows = [...new Set(ids(s.rows))].sort((a, b) => a - b); if (!rows.length) throw new Error('subset needs at least one row'); setOwn(ds.subsets, name, rows); }
    }
    return { states: { excluded: st.excluded.slice(), hidden: st.hidden.slice(), labeled: st.labeled.slice(), colors: { ...st.colors }, markers: { ...st.markers }, theme: st.theme || 'default' }, subsets: Object.fromEntries(Object.entries(ds.subsets).map(([k, v]) => [k, v.slice()])), counts: rowStatesOf(ds, null).counts };
  }
  const RESERVED = { excluded: '_excluded', hidden: '_hidden', color: '_color', marker: '_marker', label: '_label', subsetPrefix: '_subset:' };
  // A text cell a spreadsheet would run as a formula (=, @, or + or - that is not a plain number) gets a leading apostrophe, as
  // ui/kit-x-export.js does; the import side (lib/datasets.mjs unmark) drops one apostrophe in front of = + - @. A text value that
  // itself starts with an apostrophe and one of those characters gets a second apostrophe so the round trip leaves it unchanged.
  const csvGuard = (s) => ((/^[=@]/.test(s) || (/^[+-]/.test(s) && !/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(s)) || /^'[=+\-@]/.test(s)) ? "'" + s : s);
  const csvCell = (v) => { if (v == null) return ''; let s = String(v); if (typeof v === 'string') s = csvGuard(s); return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  /** CSV of the whole table with the row-state columns: _excluded, _hidden, _color, _marker, _label, _subset:<name>. */
  function exportCsv(ds) {
    const st = statesOf(ds); const ex = new Set(st.excluded), hid = new Set(st.hidden), lab = new Set(st.labeled);
    const subsetNames = Object.keys(ds.subsets || {}); const subsetSets = subsetNames.map((nm) => new Set(ds.subsets[nm]));
    const extra = [];
    if (ex.size) extra.push(RESERVED.excluded); if (hid.size) extra.push(RESERVED.hidden); if (Object.keys(st.colors).length) extra.push(RESERVED.color);
    if (Object.keys(st.markers).length) extra.push(RESERVED.marker); if (lab.size) extra.push(RESERVED.label); for (const nm of subsetNames) extra.push(RESERVED.subsetPrefix + nm);
    const lines = [[...ds.names, ...extra].map(csvCell).join(',')];
    for (let i = 0; i < ds.nrow; i++) {
      const row = ds.names.map((n) => csvCell(ds.columns[n][i]));
      if (ex.size) row.push(ex.has(i) ? '1' : '0'); if (hid.size) row.push(hid.has(i) ? '1' : '0'); if (Object.keys(st.colors).length) row.push(st.colors[i] || '');
      if (Object.keys(st.markers).length) row.push(st.markers[i] || ''); if (lab.size) row.push(lab.has(i) ? '1' : '0'); subsetSets.forEach((s) => row.push(s.has(i) ? '1' : '0'));
      lines.push(row.join(','));
    }
    return lines.join('\r\n') + '\r\n';
  }
  /** The workspace file: table, states, subsets and the tile specs the caller passes as views. */
  function exportWorkspace(ds, views = []) {
    const st = statesOf(ds);
    return { format: 'stemleaf/workspace', version: 1, name: ds.name, saved_at: new Date().toISOString(), columns: ds.meta.map((m) => ({ name: m.name, type: m.type, ...(m.formula ? { formula: m.formula } : {}), ...(m.role ? { role: m.role } : {}) })),
      rows: Array.from({ length: ds.nrow }, (_, i) => ds.names.map((n) => ds.columns[n][i])), states: { excluded: st.excluded, hidden: st.hidden, labeled: st.labeled, colors: st.colors, markers: st.markers, ...(st.theme ? { theme: st.theme } : {}) }, subsets: ds.subsets || {}, views: Array.isArray(views) ? views : [], ...(ds.derived_from ? { derived_from: ds.derived_from } : {}) };
  }
  /** Splits reserved state columns out of parsed columns (names, columns {name: values}) into states and subsets. */
  function importStates(names, columns, nrow) {
    const states = emptyStates(); const subsets = {}; const keepNames = [];
    const truthy = (v) => v === 1 || v === true || (typeof v === 'string' && /^(1|true|yes|y)$/i.test(v.trim()));
    for (const n of names) {
      const col = columns[n];
      if (n === RESERVED.excluded) { for (let i = 0; i < nrow; i++) if (truthy(col[i])) states.excluded.push(i); }
      else if (n === RESERVED.hidden) { for (let i = 0; i < nrow; i++) if (truthy(col[i])) states.hidden.push(i); }
      else if (n === RESERVED.label) { for (let i = 0; i < nrow; i++) if (truthy(col[i])) states.labeled.push(i); }
      else if (n === RESERVED.color) { for (let i = 0; i < nrow; i++) { const v = col[i]; if (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v.trim())) states.colors[i] = v.trim().toLowerCase(); } }
      else if (n === RESERVED.marker) { for (let i = 0; i < nrow; i++) { const v = col[i]; if (typeof v === 'string' && MARKERS.includes(v.trim())) states.markers[i] = v.trim(); } }
      else if (n.startsWith(RESERVED.subsetPrefix)) { const nm = n.slice(RESERVED.subsetPrefix.length).trim(); if (nm) { const rows = []; for (let i = 0; i < nrow; i++) if (truthy(col[i])) rows.push(i); if (rows.length) setOwn(subsets, nm, rows); } }
      else keepNames.push(n);
    }
    return { names: keepNames, states, subsets, found: keepNames.length !== names.length };
  }
  /** The rows for the linked table (same limits as server.mjs tableOf). */
  function tableOf(ds, maxRows = 1000, maxCols = 25) {
    const names = ds.names.slice(0, maxCols);
    if (ds.nrow > maxRows) return { names, rows: null, nrow: ds.nrow, limit: maxRows };
    const rows = new Array(ds.nrow); for (let i = 0; i < ds.nrow; i++) rows[i] = names.map((n) => ds.columns[n][i]);
    return { names, rows, nrow: ds.nrow, truncated_columns: ds.names.length > names.length ? ds.names.length - names.length : 0 };
  }
  function filterColumns(ds) {
    return ds.meta.map((m) => {
      const arr = ds.columns[m.name];
      if (m.type === 'continuous') { let lo = Infinity, hi = -Infinity; for (const v of arr) if (typeof v === 'number') { if (v < lo) lo = v; if (v > hi) hi = v; } return { name: m.name, type: m.type, min: lo === Infinity ? 0 : lo, max: hi === -Infinity ? 1 : hi }; }
      const counts = new Map(); for (const v of arr) if (v != null) counts.set(String(v), (counts.get(String(v)) || 0) + 1);
      const levels = [...counts.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).slice(0, 200).map(([value, count]) => ({ value, count }));
      return { name: m.name, type: m.type, levels, n_levels: counts.size };
    });
  }
  const WIDE_COLUMNS = 200, WIDE_CONTINUOUS = 50;
  /**
   * The Data Filter's column list for a table, bounded for wide ones. Up to 200 columns: every column (filterColumns).
   * Wider: only the columns the tile names in `named` (its res.filter_columns, the non-feature columns), or when it names none,
   * the nominal columns (at most 200) and the first 50 continuous ones. `truncated` is the number of columns left out; the filter
   * itself (applyFilter) still accepts any column of the table, so a call that names a feature column keeps working.
   */
  function filterColumnsFor(ds, named) {
    const total = ds.meta.length;
    if (total <= WIDE_COLUMNS) return { columns: filterColumns(ds), truncated: 0 };
    let metas = null;
    if (Array.isArray(named) && named.length) { const want = new Set(named.map(String)); metas = ds.meta.filter((m) => want.has(m.name)); if (!metas.length) metas = null; }
    if (!metas) { let cont = 0, nom = 0; metas = ds.meta.filter((m) => (m.type === 'continuous' ? cont++ < WIDE_CONTINUOUS : nom++ < WIDE_COLUMNS)); }
    return { columns: filterColumns({ meta: metas, columns: ds.columns }), truncated: total - metas.length };
  }
  function columnsOf(ds, names) {
    const want = names && names.length ? names : ds.names; const out = {};
    for (const n of want) { if (!hasOwn(ds.columns, n)) throw new Error(`unknown column '${n}'; columns are: ${ds.names.join(', ')}`); out[n] = ds.columns[n]; }
    return out;
  }

  // ---------- ops ----------
  const ops = {};
  ops.distribution = (cols, args) => {
    const nm = args.column; const v = cols[nm]; if (!v) return { error: 'unknown column: ' + nm };
    if (colType(v) !== 'continuous' || args.as_nominal === true) {
      const s = chr(v).filter((e) => e != null && e !== ''); const tb = table(s); const n = sum(tb.counts);
      return { kind: 'nominal', column: nm, n, n_levels: tb.levels.length, frequencies: tb.levels.map((l, i) => ({ level: l, count: tb.counts[i], prob: tb.counts[i] / n })) };
    }
    let x = num(v).filter((e) => e != null); if (args.log === true) x = x.filter((e) => e > 0).map(Math.log10);
    const n = x.length; if (n < 2) return { error: 'fewer than 2 non-missing values' };
    const m = mean(x), s = sd(x), se = s / Math.sqrt(n), tcrit = qt(0.975, n - 1);
    const sw = n >= 3 && n <= 5000 ? shapiroWilk(x) : null; const xs = sortNum(x);
    return {
      kind: 'continuous', column: nm, n, log: args.log === true,
      quantiles: QUANTILE_TABLE_PROBS.map((p, i) => ({ label: QUANTILE_TABLE_LABELS[i], prob: p, value: quantile6(xs, p) })),
      summary: { mean: m, std_dev: s, std_err_mean: se, upper_95_mean: m + tcrit * se, lower_95_mean: m - tcrit * se, n },
      histogram: histBins(x, args.bins), box: boxStats(x),
      normal_quantile: { x: xs, z: xs.map((_, i) => qnorm((i + 0.5) / n)) },
      shapiro: sw ? { w: sw.w, p: sw.p } : null,
    };
  };
  const aicc = (neg2ll, k, n) => (n - k - 1 > 0 ? neg2ll + 2 * k + (2 * k * (k + 1)) / (n - k - 1) : null);
  ops.distribution_extra = (cols, args) => {
    const nm = args.column; const v = cols[nm]; if (!v) return { error: 'unknown column: ' + nm };
    const want = new Set(args.want || []); const has = (k) => want.has(k);
    const level = args.level == null ? 0.95 : Number(args.level); if (!(level > 0 && level < 1)) return { error: 'confidence level must be between 0 and 1' };
    const alpha = 1 - level;
    if (colType(v) !== 'continuous') {
      const s = chr(v).filter((e) => e != null && e !== ''); const tb = table(s); const n = sum(tb.counts), lev = tb.levels, k = lev.length; const out = { kind: 'nominal' };
      if (n === 0 || k === 0) return out;
      if (has('ci')) { const z = qnorm(1 - alpha / 2); out.ci = { level, rows: lev.map((l, i) => { const p = tb.counts[i] / n, den = 1 + (z * z) / n, centre = (p + (z * z) / (2 * n)) / den, half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / den; return { level: l, lower: Math.max(0, centre - half), upper: Math.min(1, centre + half) }; }) }; }
      if (has('test_probs')) {
        if (k < 2) out.test_probs = { message: 'Test Probabilities needs at least two levels' };
        else {
          const hyp = lev.map(() => 1 / k); const given = args.probs || {}; for (const [gk, gv] of Object.entries(given)) { const idx = lev.indexOf(gk); if (idx >= 0) hyp[idx] = Number(gv); }
          if (hyp.some((h) => !Number.isFinite(h) || h < 0) || sum(hyp) <= 0) out.test_probs = { message: 'hypothesized probabilities must be non-negative and not all zero' };
          else {
            const tot = sum(hyp); const hn = hyp.map((h) => h / tot); const obs = tb.counts, e = hn.map((h) => n * h), df = k - 1;
            if (e.some((x) => x <= 0)) out.test_probs = { message: 'a hypothesized probability of zero cannot be tested' };
            else { let pearson = 0, lr = 0; for (let i = 0; i < k; i++) { pearson += ((obs[i] - e[i]) ** 2) / e[i]; if (obs[i] > 0) lr += 2 * obs[i] * Math.log(obs[i] / e[i]); }
              out.test_probs = { levels: lev, estimated: obs.map((o) => o / n), hypothesized: hn, df, tests: [{ test: 'Likelihood Ratio', chisq: lr, df, prob: pchisq(lr, df, false) }, { test: 'Pearson', chisq: pearson, df, prob: pchisq(pearson, df, false) }] }; }
          }
        }
      }
      return out;
    }
    let x = num(v).filter((e) => e != null); if (args.log === true) x = x.filter((e) => e > 0).map(Math.log10);
    const n = x.length; if (n < 2) return { error: 'fewer than 2 non-missing values' };
    const m = mean(x), s = sd(x), se = s / Math.sqrt(n); const out = { kind: 'continuous' };
    if (has('fit_normal')) {
      const tq = qt(0.975, n - 1);
      if (s > 0) { let ll = 0; for (const e of x) ll += dnorm(e, m, s, true); ll *= -2; out.fit_normal = { mu: m, sigma: s, mu_lower: m - tq * se, mu_upper: m + tq * se, sigma_lower: s * Math.sqrt((n - 1) / qchisq(0.975, n - 1)), sigma_upper: s * Math.sqrt((n - 1) / qchisq(0.025, n - 1)), neg2loglik: ll, aicc: aicc(ll, 2, n), n }; }
      else out.fit_normal = { message: 'Std Dev is zero; a normal curve cannot be fit' };
    }
    if (has('fit_lognormal')) {
      if (x.some((e) => e <= 0)) out.fit_lognormal = { message: 'Lognormal needs all values greater than zero' };
      else { const lx = x.map(Math.log); const mu = mean(lx); let ss = 0; for (const e of lx) ss += (e - mu) ** 2; const sig = Math.sqrt(ss / n); const z = qnorm(0.975);
        if (sig > 0) { let ll = 0; for (const e of x) ll += dlnorm(e, mu, sig, true); ll *= -2; out.fit_lognormal = { mu, sigma: sig, mu_lower: mu - (z * sig) / Math.sqrt(n), mu_upper: mu + (z * sig) / Math.sqrt(n), sigma_lower: sig - (z * sig) / Math.sqrt(2 * n), sigma_upper: sig + (z * sig) / Math.sqrt(2 * n), neg2loglik: ll, aicc: aicc(ll, 2, n), n }; }
        else out.fit_lognormal = { message: 'all values are equal; a lognormal curve cannot be fit' }; }
    }
    if (has('fit_exponential')) {
      if (x.some((e) => e < 0)) out.fit_exponential = { message: 'Exponential needs all values to be non-negative' };
      else if (m <= 0) out.fit_exponential = { message: 'the mean must be greater than zero for an exponential fit' };
      else { let ll = 0; for (const e of x) ll += dexp(e, 1 / m, true); ll *= -2; out.fit_exponential = { theta: m, theta_lower: (2 * n * m) / qchisq(0.975, 2 * n), theta_upper: (2 * n * m) / qchisq(0.025, 2 * n), neg2loglik: ll, aicc: aicc(ll, 1, n), n }; }
    }
    if (has('test_mean')) {
      const mu0 = args.mu0 == null ? 0 : Number(args.mu0), df = n - 1;
      if (!Number.isFinite(mu0)) out.test_mean = { message: 'hypothesized mean must be a number' };
      else if (s <= 0) out.test_mean = { message: 'Std Dev is zero; the t test is not defined' };
      else {
        const tr = (m - mu0) / se; const tt = { statistic: tr, prob_two: 2 * pt(-Math.abs(tr), df), prob_gt: pt(tr, df, false), prob_lt: pt(tr, df) };
        const d = x.map((e) => e - mu0).filter((e) => e !== 0); const nz = d.length; let sr;
        if (nz < 1) sr = { message: 'every value equals the hypothesized mean' };
        else { const exact = nz < 50 && new Set(d.map(Math.abs)).size === nz; const w = wilcoxSigned(d, exact); const r = rankAverage(d.map(Math.abs)); let tplus = 0; for (let i = 0; i < nz; i++) if (d[i] > 0) tplus += r[i];
          sr = { statistic: tplus - (nz * (nz + 1)) / 4, prob_two: w.two, prob_gt: w.greater, prob_lt: w.less, exact, n: nz }; }
        out.test_mean = { mu0, estimate: m, df, std_dev: s, t: tt, signed_rank: sr };
      }
    }
    if (has('test_sd')) {
      const sd0 = args.sd0 == null ? 1 : Number(args.sd0);
      if (!(sd0 > 0)) out.test_sd = { message: 'hypothesized standard deviation must be positive' };
      else { const df = n - 1, chi = (df * s * s) / (sd0 * sd0), plt = pchisq(chi, df), pgt = pchisq(chi, df, false); out.test_sd = { sd0, estimate: s, df, chisq: chi, prob_min: Math.min(1, 2 * Math.min(plt, pgt)), prob_gt: pgt, prob_lt: plt }; }
    }
    if (has('ci')) { const tq = qt(1 - alpha / 2, n - 1); out.ci = { level, mean: { estimate: m, lower: m - tq * se, upper: m + tq * se }, std_dev: { estimate: s, lower: s * Math.sqrt((n - 1) / qchisq(1 - alpha / 2, n - 1)), upper: s * Math.sqrt((n - 1) / qchisq(alpha / 2, n - 1)) } }; }
    if (has('cdf')) {
      const xs = sortNum(x); let ux = [], p = []; let cum = 0; for (let i = 0; i < n; i++) { cum++; if (i === n - 1 || xs[i + 1] !== xs[i]) { ux.push(xs[i]); p.push(cum / n); } }
      if (ux.length > 2000) { const idx = [...new Set(seq(1, ux.length, 2000).map(Math.round))]; ux = idx.map((i) => ux[i - 1]); p = idx.map((i) => p[i - 1]); }
      out.cdf = { x: ux, p };
    }
    if (has('stem')) out.stem = stem(x).filter((l) => l.trim() !== '');
    if (has('shadowgram')) {
      const top = Math.max(4, Math.min(60, Math.ceil(Math.sqrt(n) * 3))); const nb = [...new Set(seq(3, top, 24).map(Math.round))]; const xs = sortNum(x);
      out.shadow = nb.map((b) => { const breaks = pretty(xs[0], xs[n - 1], b); return { breaks, counts: histCounts(x, breaks) }; });
    }
    return out;
  };

  /** Non-finite numbers become null, as jsonlite writes them with na = "null". */
  function sanitize(v) {
    if (typeof v === 'number') return Number.isFinite(v) ? v : null;
    if (Array.isArray(v)) { for (let i = 0; i < v.length; i++) v[i] = sanitize(v[i]); return v; }
    if (v && typeof v === 'object') { for (const k of Object.keys(v)) v[k] = sanitize(v[k]); return v; }
    return v;
  }
  /** Same signature as lib/r.mjs runR: resolves to the op's result object, with _ms like the R runner adds. */
  function runR(op, columns, args = {}) {
    return new Promise((resolve, reject) => {
      const fn = ops[op]; if (!fn) return reject(new Error(`Rscript failed (${op}): this saved document cannot run ${op} without the server`));
      const started = Date.now();
      // analysis.R turns a stop() into { error: message }, and jsonlite writes NA, NaN and Inf as null; so does this.
      try { const res = sanitize(fn(columns, args)); res._ms = Date.now() - started; resolve(res); } catch (e) { resolve({ error: String(e && e.message), _ms: Date.now() - started }); }
    });
  }

  const StemleafR = { runR, ops, hasOp: (op) => !!ops[op], data: { applyFilter, withDeclared, declare, applyColumnTypes, filterColumns, filterColumnsFor, columnsOf, tableOf, emptyStates, statesOf, rowStatesOf, updateStates, exportCsv, exportWorkspace, importStates, RESERVED, MARKERS, THEMES, PALETTE }, stats: { mean, sd, variance, quantile6, pretty, histBins, histCounts, nclassSturges, boxStats, rankAverage, table, colType },
    dist: { pnorm, qnorm, dnorm, pt, qt, dt, pchisq, qchisq, pf, qf, qbeta, dbeta, lgamma, gammaP, gammaQ, ibeta, erfc }, sanitize, tests: { shapiroWilk, wilcoxSigned, psignrank }, stem };
  if (typeof module !== 'undefined' && module.exports) module.exports = StemleafR; else root.StemleafR = StemleafR;
})(typeof globalThis !== 'undefined' ? globalThis : this);
