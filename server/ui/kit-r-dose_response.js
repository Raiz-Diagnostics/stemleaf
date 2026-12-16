/* Stemleaf: the Fit Curve analysis (tools/dose_response.mjs) in JavaScript, for saved documents (html=true) with no
   server behind them. Matches server/r/op_dose_response.R step by step; server/r/compare.mjs dose_response proves it
   against R (1e-9 relative). The nonlinear least squares is the same hand-written Gauss-Newton: starting values from the
   data (asymptotes from the range, the half response crossing for the inflection, the slope from a logit regression with
   its sign from the correlation), analytic Jacobians, a Householder QR of the sqrt(weight) scaled Jacobian for the
   increment, nls's relative-offset convergence criterion (tolerance 1e-5, with the zero-residual guard described in the R
   file), nls's step halving (factor min(1, 2 * previous), minimum 1/1024) and at most 50 iterations. Transcendental
   functions are called in the same order as in R (log10 as Math.log(x) / Math.LN10, pow as Math.pow). */
(function (R) {
  'use strict';
  const { pt, qt, pf } = R.dist;
  const num = (v) => v.map((x) => (x == null ? null : typeof x === 'number' ? x : Number.isFinite(Number(x)) && String(x).trim() !== '' ? Number(x) : null));
  const chr = (v) => v.map((x) => (x == null ? null : String(x)));
  const sum = (a) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i]; return s; };
  const log10 = (x) => Math.log(x) / Math.LN10;
  const fin = (v) => typeof v === 'number' && Number.isFinite(v);
  const allFinite = (a) => { for (let i = 0; i < a.length; i++) if (!fin(a[i])) return false; return true; };
  const sortedUnique = (a) => [...new Set(a)].sort((p, q) => (p < q ? -1 : p > q ? 1 : 0));
  const order = (u) => u.map((_, i) => i).sort((a, b) => (u[a] < u[b] ? -1 : u[a] > u[b] ? 1 : a - b));
  const seq = (from, to, len) => Array.from({ length: len }, (_, i) => from + ((to - from) * i) / (len - 1));
  const minOf = (a) => a.reduce((s, v) => (v < s ? v : s), Infinity), maxOf = (a) => a.reduce((s, v) => (v > s ? v : s), -Infinity);

  const LOGISTIC = ['logistic4', 'logistic5', 'logistic3', 'logistic2'];
  const ASYMPTOTIC = [...LOGISTIC, 'gompertz3', 'michaelis_menten'];
  const INFO = {
    logistic4: { label: 'Logistic 4P', params: ['lower', 'upper', 'ec50', 'slope'], eq: 'y = lower + (upper - lower) / (1 + exp(-slope * (u - ec50)))' },
    logistic5: { label: 'Logistic 5P', params: ['lower', 'upper', 'inflection', 'slope', 'asymmetry'], eq: 'y = lower + (upper - lower) / (1 + exp(-slope * (u - inflection)))^asymmetry' },
    logistic3: { label: 'Logistic 3P', params: ['upper', 'ec50', 'slope'], eq: 'y = upper / (1 + exp(-slope * (u - ec50)))' },
    logistic2: { label: 'Logistic 2P', params: ['ec50', 'slope'], eq: 'y = 1 / (1 + exp(-slope * (u - ec50)))' },
    exponential2: { label: 'Exponential 2P', params: ['a', 'b'], eq: 'y = a * exp(b * u)' },
    exponential3: { label: 'Exponential 3P', params: ['a', 'b', 'c'], eq: 'y = a + b * exp(c * u)' },
    michaelis_menten: { label: 'Michaelis Menten', params: ['vmax', 'km'], eq: 'y = vmax * u / (km + u)' },
    gompertz3: { label: 'Gompertz 3P', params: ['asymptote', 'growth', 'inflection'], eq: 'y = asymptote * exp(-exp(-growth * (u - inflection)))' },
    linear_log: { label: 'Linear on log10 x', params: ['intercept', 'slope'], eq: 'y = intercept + slope * u, u = log10(x)' },
  };

  const lg = (model, p) => {
    switch (model) {
      case 'logistic4': return { lo: p[0], up: p[1], c: p[2], s: p[3], g: 1 };
      case 'logistic5': return { lo: p[0], up: p[1], c: p[2], s: p[3], g: p[4] };
      case 'logistic3': return { lo: 0, up: p[0], c: p[1], s: p[2], g: 1 };
      default: return { lo: 0, up: 1, c: p[0], s: p[1], g: 1 };
    }
  };
  function evalModel(model, u, p) {
    if (LOGISTIC.includes(model)) {
      const a = lg(model, p);
      return u.map((ui) => { const e = Math.exp(-a.s * (ui - a.c)); const tt = 1 / (1 + e); const tg = model === 'logistic5' ? Math.pow(tt, a.g) : tt; return a.lo + (a.up - a.lo) * tg; });
    }
    switch (model) {
      case 'exponential2': return u.map((ui) => p[0] * Math.exp(p[1] * ui));
      case 'exponential3': return u.map((ui) => p[0] + p[1] * Math.exp(p[2] * ui));
      case 'michaelis_menten': return u.map((ui) => (p[0] * ui) / (p[1] + ui));
      case 'gompertz3': return u.map((ui) => p[0] * Math.exp(-Math.exp(-p[1] * (ui - p[2]))));
      default: return u.map((ui) => p[0] + p[1] * ui);
    }
  }
  /** Jacobian as an array of rows (n x m). */
  function jacModel(model, u, p) {
    return u.map((ui) => {
      if (LOGISTIC.includes(model)) {
        const a = lg(model, p); const e = Math.exp(-a.s * (ui - a.c)); const tt = 1 / (1 + e); const g5 = model === 'logistic5';
        const tg = g5 ? Math.pow(tt, a.g) : tt;
        const wgt = g5 ? (a.up - a.lo) * a.g * Math.pow(tt, a.g - 1) : a.up - a.lo;
        const dlo = 1 - tg, dup = tg;
        const dc = wgt * (-(tt * tt * e * a.s)), ds = wgt * (tt * tt * e * (ui - a.c)), dg = (a.up - a.lo) * tg * Math.log(tt);
        return model === 'logistic4' ? [dlo, dup, dc, ds] : model === 'logistic5' ? [dlo, dup, dc, ds, dg] : model === 'logistic3' ? [dup, dc, ds] : [dc, ds];
      }
      switch (model) {
        case 'exponential2': { const E = Math.exp(p[1] * ui); return [E, p[0] * ui * E]; }
        case 'exponential3': { const E = Math.exp(p[2] * ui); return [1, E, p[1] * ui * E]; }
        case 'michaelis_menten': return [ui / (p[1] + ui), (-p[0] * ui) / ((p[1] + ui) * (p[1] + ui))];
        case 'gompertz3': { const E = Math.exp(-p[1] * (ui - p[2])); const G = Math.exp(-E); return [G, p[0] * G * (ui - p[2]) * E, -(p[0] * G * p[1] * E)]; }
        default: return [1, ui];
      }
    });
  }

  // ---- starting values ----
  const median = (v) => { const s = v.slice().sort((a, b) => a - b); const n = s.length; return n % 2 === 1 ? s[(n + 1) / 2 - 1] : (s[n / 2 - 1] + s[n / 2]) / 2; };
  function cross(u, y, level) {
    const o = order(u), su = o.map((i) => u[i]), sy = o.map((i) => y[i]), n = u.length;
    for (let i = 0; i < n - 1; i++) {
      const d1 = sy[i] - level, d2 = sy[i + 1] - level;
      if (d1 === 0) return su[i];
      if (d1 * d2 < 0) return su[i] + ((level - sy[i]) * (su[i + 1] - su[i])) / (sy[i + 1] - sy[i]);
    }
    if (sy[n - 1] === level) return su[n - 1];
    return null;
  }
  function lm(u, z) {
    const n = u.length, mu = sum(u) / n, mz = sum(z) / n;
    const sxx = sum(u.map((v) => (v - mu) * (v - mu))), sxz = sum(u.map((v, i) => (v - mu) * (z[i] - mz)));
    if (!(sxx > 0)) return [null, null];
    const b = sxz / sxx;
    return [mz - b * mu, b];
  }
  function logitreg(u, y, lo, up) {
    const k = y.map((v) => v > lo && v < up);
    if (k.filter(Boolean).length < 3) return null;
    return lm(u.filter((_, i) => k[i]), y.filter((_, i) => k[i]).map((v) => Math.log((v - lo) / (up - v))))[1];
  }
  function startValues(model, u, y) {
    const n = u.length, ymin = minOf(y), ymax = maxOf(y), rng = ymax - ymin;
    const umin = minOf(u), umax = maxOf(u), urng = umax - umin;
    const mu = sum(u) / n, my = sum(y) / n;
    const sgn = sum(u.map((v, i) => (v - mu) * (y[i] - my))) >= 0 ? 1 : -1;
    const lo0 = ymin - 0.05 * rng, up0 = ymax + 0.05 * rng;
    const med = median(u);
    const pick = (v) => (v == null ? med : v);
    const slopeOr = (b) => (fin(b) && b !== 0 ? sgn * Math.abs(b) : (sgn * 4) / urng);
    switch (model) {
      case 'logistic4': return [lo0, up0, pick(cross(u, y, (lo0 + up0) / 2)), slopeOr(logitreg(u, y, lo0, up0))];
      case 'logistic5': return [lo0, up0, pick(cross(u, y, (lo0 + up0) / 2)), slopeOr(logitreg(u, y, lo0, up0)), 1];
      case 'logistic3': return [up0, pick(cross(u, y, up0 / 2)), slopeOr(logitreg(u, y, 0, up0))];
      case 'logistic2': return [pick(cross(u, y, 0.5)), slopeOr(logitreg(u, y, 0, 1))];
      case 'michaelis_menten': return [up0, pick(cross(u, y, up0 / 2))];
      case 'gompertz3': {
        const keep = y.map((v) => v > 0 && v < up0);
        const b = keep.filter(Boolean).length >= 3 ? lm(u.filter((_, i) => keep[i]), y.filter((_, i) => keep[i]).map((v) => -Math.log(-Math.log(v / up0))))[1] : null;
        return [up0, slopeOr(b), pick(cross(u, y, up0 * Math.exp(-1)))];
      }
      case 'exponential2': {
        if (y.every((v) => v > 0)) { const f = lm(u, y.map((v) => Math.log(v))); return [Math.exp(f[0]), f[1]]; }
        if (y.every((v) => v < 0)) { const f = lm(u, y.map((v) => Math.log(-v))); return [-Math.exp(f[0]), f[1]]; }
        return [my !== 0 ? my : 1, sgn / urng];
      }
      case 'exponential3': {
        const o = order(u), sy = o.map((i) => y[i]); const n3 = Math.max(1, Math.floor(n / 3)); const st = Math.floor((n - n3) / 2); // 0-based start
        const yl = sum(sy.slice(0, n3)) / n3, yh = sum(sy.slice(n - n3)) / n3, ym = sum(sy.slice(st, st + n3)) / n3;
        const convex = ym < (yl + yh) / 2, k = 2 / urng;
        if (sgn > 0 && convex) { const a0 = ymin - 0.05 * rng; return [a0, (ymax - a0) / Math.exp(k * umax), k]; }
        if (sgn <= 0 && convex) { const a0 = ymin - 0.05 * rng; return [a0, (ymax - a0) / Math.exp(-k * umin), -k]; }
        if (sgn <= 0) { const a0 = ymax + 0.05 * rng; return [a0, -(a0 - ymin) / Math.exp(k * umax), k]; }
        const a0 = ymax + 0.05 * rng; return [a0, -(a0 - ymin) / Math.exp(-k * umin), -k];
      }
      default: return [0, 0];
    }
  }

  // ---- Gauss-Newton ----
  /** Householder QR of the weighted Jacobian (rows) with the residual b; returns R (m x m upper) and Q'b. */
  function qrFactor(Jrows, r) {
    const n = Jrows.length, m = Jrows[0].length;
    const M = Jrows.map((row) => row.slice()), b = r.slice();
    const norm0 = []; for (let j = 0; j < m; j++) { let s = 0; for (let i = 0; i < n; i++) s += M[i][j] * M[i][j]; norm0.push(Math.sqrt(s)); }
    for (let j = 0; j < m; j++) {
      let s = 0; for (let i = j; i < n; i++) s += M[i][j] * M[i][j];
      const nrm = Math.sqrt(s);
      if (!Number.isFinite(nrm) || norm0[j] === 0 || nrm <= 1e-10 * norm0[j]) return null;
      const alpha = M[j][j] > 0 ? -nrm : nrm;
      const v = new Array(n).fill(0); for (let i = j; i < n; i++) v[i] = M[i][j]; v[j] -= alpha;
      let vv = 0; for (let i = j; i < n; i++) vv += v[i] * v[i];
      for (let c = j + 1; c < m; c++) { let d = 0; for (let i = j; i < n; i++) d += v[i] * M[i][c]; const f = (2 * d) / vv; for (let i = j; i < n; i++) M[i][c] -= f * v[i]; }
      let d = 0; for (let i = j; i < n; i++) d += v[i] * b[i]; const f = (2 * d) / vv; for (let i = j; i < n; i++) b[i] -= f * v[i];
      M[j][j] = alpha;
    }
    const Rm = Array.from({ length: m }, (_, i) => Array.from({ length: m }, (_, j) => (j >= i ? M[i][j] : 0)));
    return { R: Rm, qtr: b };
  }
  function backsolve(Rm, b) {
    const m = Rm.length, out = new Array(m).fill(0);
    for (let i = m - 1; i >= 0; i--) { let s = b[i]; for (let k = i + 1; k < m; k++) s -= Rm[i][k] * out[k]; out[i] = s / Rm[i][i]; }
    return out;
  }
  function covUnscaled(Rm) {
    const m = Rm.length; const Ri = Array.from({ length: m }, () => new Array(m).fill(0));
    for (let c = 0; c < m; c++) for (let i = m - 1; i >= 0; i--) {
      let s = i === c ? 1 : 0;
      for (let k = i + 1; k < m; k++) s -= Rm[i][k] * Ri[k][c];
      Ri[i][c] = s / Rm[i][i];
    }
    const out = Array.from({ length: m }, () => new Array(m).fill(0));
    for (let i = 0; i < m; i++) for (let j = 0; j < m; j++) { let s = 0; for (let k = 0; k < m; k++) s += Ri[i][k] * Ri[j][k]; out[i][j] = s; }
    return out;
  }
  const wss = (w, y, f) => { let s = 0; for (let i = 0; i < y.length; i++) { const r = y[i] - f[i]; s += w[i] * r * r; } return s; };
  function gaussNewton(fun, jac, start, y, w) {
    const maxit = 50, tol = 1e-5, minfac = 1 / 1024;
    const n = y.length, sw = w.map(Math.sqrt); let p = start.slice(); const m = p.length;
    const f = fun(p);
    if (!allFinite(f)) return { error: 'the model could not be evaluated at the starting values' };
    let res = y.map((v, i) => v - f[i]); let ssr = 0; for (let i = 0; i < n; i++) ssr += w[i] * res[i] * res[i];
    let ysq = 0; for (let i = 0; i < n; i++) ysq += w[i] * y[i] * y[i]; const ysc = Math.sqrt(ysq);
    let fac = 1, iter = 0, conv = false, warn = null;
    for (;;) {
      const Jm = jac(p);
      let finJ = true; for (const row of Jm) if (!allFinite(row)) { finJ = false; break; }
      if (!finJ) { warn = 'the gradient is not finite at the current estimate'; break; }
      const q = qrFactor(Jm.map((row, i) => row.map((v) => v * sw[i])), res.map((v, i) => sw[i] * v));
      if (!q) { warn = 'singular gradient: the parameters are not all identified by the data'; break; }
      let num = 0, den = 0; for (let i = 0; i < m; i++) num += q.qtr[i] * q.qtr[i]; for (let i = m; i < n; i++) den += q.qtr[i] * q.qtr[i];
      const cv = Math.sqrt(den) <= 1e-12 * ysc ? Math.sqrt(num) <= 1e-10 * ysc : Math.sqrt(num / den) < tol;
      if (cv) { conv = true; break; }
      if (iter >= maxit) { warn = 'no convergence in 50 iterations'; break; }
      const incr = backsolve(q.R, q.qtr.slice(0, m));
      fac = Math.min(2 * fac, 1); let ok = false, pn = null, fn = null, ssn = 0;
      for (;;) {
        pn = p.map((v, j) => v + fac * incr[j]); fn = fun(pn); ssn = wss(w, y, fn);
        if (allFinite(fn) && Number.isFinite(ssn) && ssn <= ssr) { ok = true; break; }
        fac /= 2;
        if (fac < minfac) break;
      }
      if (!ok) { warn = 'step factor reduced below 1/1024 without a decrease in the sum of squares'; break; }
      p = pn; res = y.map((v, i) => v - fn[i]); ssr = ssn; iter += 1;
    }
    return { p, ssr, conv, iter, warn };
  }
  function infoCrit(sse, n, k, sumlogw) {
    if (!(sse > 0)) return { aicc: null, bic: null };
    const n2ll = n * (Math.log((2 * Math.PI * sse) / n) + 1) - sumlogw; const kk = k + 1;
    return { aicc: n - kk - 1 > 0 ? n2ll + 2 * kk + (2 * kk * (kk + 1)) / (n - kk - 1) : null, bic: n2ll + kk * Math.log(n) };
  }
  const quad = (grad, cov) => { const m = grad.length; let tot = 0; for (let i = 0; i < m; i++) { let s = 0; for (let j = 0; j < m; j++) s += grad[i] * cov[i][j] * grad[j]; tot += s; } return tot; };

  /** Solves the model for u at a response (or the fraction of the asymptote range when rel) and returns the gradient. */
  function invModel(model, p, y0, rel) {
    if (LOGISTIC.includes(model)) {
      const a = lg(model, p);
      if (a.s === 0 || a.up === a.lo) return null;
      let q, dqlo, dqup;
      if (rel) { q = y0; dqlo = 0; dqup = 0; } else { q = (y0 - a.lo) / (a.up - a.lo); dqlo = -(1 - q) / (a.up - a.lo); dqup = -q / (a.up - a.lo); }
      if (!(q > 0 && q < 1)) return null;
      const g5 = model === 'logistic5';
      const tt = g5 ? Math.pow(q, 1 / a.g) : q;
      const L = Math.log(tt / (1 - tt)), u = a.c + L / a.s;
      const dudt = 1 / a.s / (tt * (1 - tt));
      const dtdq = g5 ? tt / (a.g * q) : 1;
      const dtdg = g5 ? (-tt * Math.log(q)) / (a.g * a.g) : 0;
      const dudq = dudt * dtdq;
      const dlo = dudq * dqlo, dup = dudq * dqup, dc = 1, ds = -L / (a.s * a.s), dg = dudt * dtdg;
      const grad = model === 'logistic4' ? [dlo, dup, dc, ds] : model === 'logistic5' ? [dlo, dup, dc, ds, dg] : model === 'logistic3' ? [dup, dc, ds] : [dc, ds];
      return { u, grad };
    }
    switch (model) {
      case 'gompertz3': {
        const a = p[0], b = p[1], c = p[2];
        if (b === 0 || a === 0) return null;
        const fr = rel ? y0 : y0 / a;
        if (!(fr > 0 && fr < 1)) return null;
        const E = -Math.log(fr), u = c - Math.log(E) / b;
        const dudfr = 1 / (b * E * fr), dfrda = rel ? 0 : -fr / a;
        return { u, grad: [dudfr * dfrda, Math.log(E) / (b * b), 1] };
      }
      case 'michaelis_menten': {
        const V = p[0], K = p[1];
        if (V === 0) return null;
        if (rel) { const fr = y0; if (!(fr > 0 && fr < 1)) return null; return { u: (fr * K) / (1 - fr), grad: [0, fr / (1 - fr)] }; }
        const fr = y0 / V; if (!(fr > 0 && fr < 1)) return null;
        return { u: (K * y0) / (V - y0), grad: [(-K * y0) / ((V - y0) * (V - y0)), y0 / (V - y0)] };
      }
      case 'exponential2': {
        if (rel || p[1] === 0 || p[0] === 0) return null;
        const ratio = y0 / p[0]; if (!(ratio > 0)) return null;
        return { u: Math.log(ratio) / p[1], grad: [-1 / (p[0] * p[1]), -Math.log(ratio) / (p[1] * p[1])] };
      }
      case 'exponential3': {
        if (rel || p[2] === 0 || p[1] === 0) return null;
        const ratio = (y0 - p[0]) / p[1]; if (!(ratio > 0)) return null;
        return { u: Math.log(ratio) / p[2], grad: [-1 / ((y0 - p[0]) * p[2]), -1 / (p[1] * p[2]), -Math.log(ratio) / (p[2] * p[2])] };
      }
      default: {
        if (rel || p[1] === 0) return null;
        return { u: (y0 - p[0]) / p[1], grad: [-1 / p[1], -(y0 - p[0]) / (p[1] * p[1])] };
      }
    }
  }

  function fitOne(model, d, islog, opts) {
    const info = INFO[model], m = info.params.length, n = d.u.length;
    if (n <= m) return { error: 'needs more complete rows than parameters' };
    const fun = (p) => evalModel(model, d.u, p), jac = (p) => jacModel(model, d.u, p);
    const start = startValues(model, d.u, d.y);
    if (!allFinite(start)) return { error: 'starting values could not be computed from these data' };
    const gn = gaussNewton(fun, jac, start, d.y, d.w);
    if (gn.error) return { error: gn.error };
    const p = gn.p, df = n - m, sse = gn.ssr;
    const fit = { model, n, df, converged: gn.conv, iterations: gn.iter, estimates: p };
    const warns = gn.warn ? [gn.warn] : [];
    const sw = d.w.map(Math.sqrt), wsum = sum(d.w); const ybar = sum(d.w.map((v, i) => v * d.y[i])) / wsum;
    const sst = sum(d.y.map((v, i) => d.w[i] * (v - ybar) * (v - ybar)));
    const mse = sse / df;
    const ic = infoCrit(sse, n, m, sum(d.w.map(Math.log)));
    fit.summary_of_fit = { sse, mse, rmse: Math.sqrt(mse), rsquare: 1 - sse / sst, aicc: ic.aicc, bic: ic.bic, mean_response: ybar, observations: n, sum_weights: wsum, df };
    let q = null, cov = null;
    const Jf = jac(p);
    let finJ = true; for (const row of Jf) if (!allFinite(row)) { finJ = false; break; }
    if (finJ) q = qrFactor(Jf.map((row, i) => row.map((v) => v * sw[i])), new Array(n).fill(0));
    if (q) { const cu = covUnscaled(q.R); cov = cu.map((row) => row.map((v) => mse * v)); }
    else warns.push('standard errors are not available: the gradient is singular at the estimate');
    const tq = qt(0.975, df);
    fit.tcrit = tq;
    fit.parameters = info.params.map((term, j) => {
      const est = p[j], se = cov ? Math.sqrt(cov[j][j]) : null; const tr = cov ? est / se : null;
      return { term, estimate: est, std_error: se, t_ratio: tr, prob_t: cov ? 2 * pt(-Math.abs(tr), df) : null, lower_95: cov ? est - tq * se : null, upper_95: cov ? est + tq * se : null };
    });
    if (cov) {
      fit.cov = cov.map((row) => row.slice());
      fit.correlation = cov.map((row, i) => row.map((v, j) => v / (Math.sqrt(cov[i][i]) * Math.sqrt(cov[j][j]))));
    }
    const fitted = fun(p); const res = d.y.map((v, i) => v - fitted[i]);
    fit.fitted = fitted; fit.resid = res; fit.std_resid = res.map((r, i) => (sw[i] * r) / Math.sqrt(mse));
    const xs = d.x, ng = 80; let ug, xg;
    if (islog) { ug = seq(log10(minOf(xs)), log10(maxOf(xs)), ng); xg = ug.map((v) => Math.pow(10, v)); } else { xg = seq(minOf(xs), maxOf(xs), ng); ug = xg; }
    const fg = evalModel(model, ug, p);
    const curve = { x: xg, fit: fg };
    if (opts.ci_band && cov) {
      const Gm = jacModel(model, ug, p); const v = new Array(ng).fill(0);
      for (let r = 0; r < ng; r++) { let tot = 0; for (let i = 0; i < m; i++) { let s = 0; for (let j = 0; j < m; j++) s += Gm[r][i] * cov[i][j] * Gm[r][j]; tot += s; } v[r] = tot; }
      const se = v.map(Math.sqrt);
      curve.lower = fg.map((f, i) => f - tq * se[i]); curve.upper = fg.map((f, i) => f + tq * se[i]);
    }
    fit.curve = curve; fit.xg = xg;
    if (model === 'linear_log') {
      const b = p[1], effv = Math.pow(10, -1 / b) - 1;
      const ef = { slope: b, intercept: p[0], efficiency: effv, efficiency_percent: 100 * effv, rsquare: fit.summary_of_fit.rsquare };
      if (cov) {
        const seb = Math.sqrt(cov[1][1]); ef.std_error = Math.abs((Math.pow(10, -1 / b) * Math.LN10) / (b * b)) * seb;
        const bl = b - tq * seb, bu = b + tq * seb;
        if ((bl < 0 && bu < 0) || (bl > 0 && bu > 0)) { const e1 = Math.pow(10, -1 / bl) - 1, e2 = Math.pow(10, -1 / bu) - 1; ef.lower_95 = Math.min(e1, e2); ef.upper_95 = Math.max(e1, e2); } else { ef.lower_95 = null; ef.upper_95 = null; }
      }
      fit.efficiency = ef;
    }
    const xr = [minOf(xs), maxOf(xs)];
    const outX = (u0, se) => (islog ? { x: Math.pow(10, u0), lower: Math.pow(10, u0 - tq * se), upper: Math.pow(10, u0 + tq * se) } : { x: u0, lower: u0 - tq * se, upper: u0 + tq * se });
    if (ASYMPTOTIC.includes(model) && opts.ec.length && cov) {
      fit.ec = opts.ec.map((pc) => {
        const fr = pc / 100, r = invModel(model, p, fr, true);
        if (!r) return { percent: pc, y: null, x: null, std_error: null, lower: null, upper: null, note: 'no solution' };
        const se = Math.sqrt(quad(r.grad, cov)); const ox = outX(r.u, se);
        let lev; if (model === 'gompertz3' || model === 'michaelis_menten') lev = p[0] * fr; else { const a = lg(model, p); lev = a.lo + fr * (a.up - a.lo); }
        return { percent: pc, y: lev, x: ox.x, std_error: se, lower: ox.lower, upper: ox.upper, note: '' };
      });
    }
    if (opts.inverse.length && cov) {
      fit.inverse = opts.inverse.map((y0) => {
        const r = invModel(model, p, y0, false);
        if (!r) return { y: y0, x: null, std_error: null, lower: null, upper: null, extrapolated: false, note: 'no solution at this response' };
        const se = Math.sqrt(quad(r.grad, cov)); const ox = outX(r.u, se);
        const ex = fin(ox.x) && (ox.x < xr[0] || ox.x > xr[1]);
        return { y: y0, x: ox.x, std_error: se, lower: ox.lower, upper: ox.upper, extrapolated: ex, note: ex ? 'outside the range of the data' : '' };
      });
    }
    fit.warnings = warns;
    return fit;
  }

  /** The model with some parameters shared across the curves (one parameter vector for the stacked data). */
  function sharedFit(model, groups, est, shared) {
    const G = groups.length, m = est[0].length;
    const idx = Array.from({ length: G }, () => new Array(m).fill(0)); let k = 0;
    for (let j = 0; j < m; j++) { if (shared[j]) { k += 1; for (let g = 0; g < G; g++) idx[g][j] = k - 1; } else for (let g = 0; g < G; g++) { k += 1; idx[g][j] = k - 1; } }
    const start = new Array(k).fill(0);
    for (let j = 0; j < m; j++) { if (shared[j]) { let s = 0; for (let g = 0; g < G; g++) s += est[g][j]; start[idx[0][j]] = s / G; } else for (let g = 0; g < G; g++) start[idx[g][j]] = est[g][j]; }
    const y = [].concat(...groups.map((d) => d.y)), w = [].concat(...groups.map((d) => d.w));
    const betas = (th, g) => idx[g].map((i) => th[i]);
    const fun = (th) => [].concat(...groups.map((d, g) => evalModel(model, d.u, betas(th, g))));
    const jac = (th) => {
      const rows = [];
      groups.forEach((d, g) => { const Jg = jacModel(model, d.u, betas(th, g)); for (const jr of Jg) { const row = new Array(k).fill(0); for (let j = 0; j < m; j++) row[idx[g][j]] = jr[j]; rows.push(row); } });
      return rows;
    };
    const gn = gaussNewton(fun, jac, start, y, w);
    if (gn.error) return { ok: false };
    return { ok: gn.conv, sse: gn.ssr, npar: k };
  }
  function ftest(sseC, dfC, sseS, dfS) {
    const ndf = dfC - dfS; let f = (sseC - sseS) / ndf / (sseS / dfS);
    if (!(f > 0)) f = 0;
    return { f_ratio: f, df_num: ndf, df_den: dfS, prob: pf(f, ndf, dfS, false), sse_constrained: sseC, sse_separate: sseS };
  }

  R.ops.dose_response = (cols, args) => {
    const xn = args.x, yn = args.y;
    const gn = args.group ? args.group : null, wn = args.weight ? args.weight : null;
    const model = args.model == null ? 'logistic4' : args.model;
    if (!INFO[model]) return { error: `unknown model '${model}'` };
    let models = args.models == null ? [] : [].concat(args.models).map(String);
    models = [...new Set([model, ...models])];
    for (const mm of models) if (!INFO[mm]) return { error: `unknown model '${mm}'` };
    const xv = num(cols[xn] || []), yv = num(cols[yn] || []);
    let ok = xv.map((v, i) => fin(v) && fin(yv[i]));
    let gv = null, wv = null;
    if (gn) { gv = chr(cols[gn] || []); ok = ok.map((o, i) => o && gv[i] != null && gv[i] !== ''); }
    if (wn) {
      wv = num(cols[wn] || []); ok = ok.map((o, i) => o && fin(wv[i]));
      if (wv.some((v, i) => ok[i] && v < 0)) return { error: `weight column '${wn}' has negative values` };
      ok = ok.map((o, i) => o && wv[i] > 0);
    }
    const rows = [], x = [], y = [], w = [], g = [];
    for (let i = 0; i < xv.length; i++) if (ok[i]) { rows.push(i); x.push(xv[i]); y.push(yv[i]); w.push(wv ? wv[i] : 1); g.push(gv ? gv[i] : ''); }
    const n = x.length;
    const needlog = args.log_x === true || models.includes('linear_log');
    if (needlog && x.some((v) => v <= 0)) return { error: `x must be positive to fit on log10 x (${x.filter((v) => v <= 0).length} values are zero or negative); turn log_x off or remove those rows` };
    const levels = gn ? sortedUnique(g) : [''];
    const G = levels.length;
    if (G > 12) return { error: `group '${gn}' has ${G} levels; at most 12 curves are supported` };
    const p1 = INFO[model].params.length;
    if (!gn && n <= p1) return { error: `needs more complete rows than parameters (${n} rows, ${p1} parameters)` };
    if (n < 3) return { error: 'fewer than 3 complete rows' };
    if (!(maxOf(y) > minOf(y))) return { error: 'the response has no variation' };
    const logxFor = (mm) => args.log_x === true || mm === 'linear_log';
    const opts = { ci_band: args.ci_band !== false, ec: args.ec == null ? [] : [].concat(args.ec).map(Number), inverse: args.inverse == null ? [] : [].concat(args.inverse).map(Number) };
    const gdata = levels.map((lv) => { const idx = []; for (let i = 0; i < n; i++) if (!gn || g[i] === lv) idx.push(i); return { x: idx.map((i) => x[i]), y: idx.map((i) => y[i]), w: idx.map((i) => w[i]), idx }; });
    const mkdata = (d, islog) => ({ ...d, u: islog ? d.x.map(log10) : d.x });
    const fitModel = (mm, mopts) => {
      const islog = logxFor(mm);
      return gdata.map((d) => {
        if (d.x.length <= INFO[mm].params.length) return { error: 'needs more complete rows than parameters' };
        if (!(maxOf(d.y) > minOf(d.y)) || !(maxOf(d.x) > minOf(d.x))) return { error: 'needs variation in both x and y' };
        const kx = new Set(d.x).size, pm = INFO[mm].params.length; // a curve with more parameters than distinct x values is not identified (same rule as op_dose_response.R)
        if (kx < pm) return { error: `${INFO[mm].label} needs at least ${pm} distinct x values; found ${kx}` };
        return fitOne(mm, mkdata(d, islog), islog, mopts);
      });
    };
    const primary = fitModel(model, opts);
    const good = primary.map((f) => !f.error);
    if (!good.some(Boolean)) return { error: `the fit failed: ${primary[0].error}` };
    const islog = logxFor(model);
    const warnings = [];
    const fits = levels.map((lv, k) => {
      const f = primary[k]; const lab = gn ? lv : null;
      if (f.error) return { group: lab, error: f.error, n: gdata[k].x.length };
      const o = { group: lab, n: f.n, df: f.df, converged: f.converged, iterations: f.iterations, tcrit: f.tcrit, parameters: f.parameters, estimates: f.estimates, summary_of_fit: f.summary_of_fit, curve: f.curve, warnings: f.warnings };
      for (const nm of ['cov', 'correlation', 'ec', 'inverse', 'efficiency']) if (f[nm] != null) o[nm] = f[nm];
      return o;
    });
    levels.forEach((lv, k) => { for (const wm of primary[k].warnings || []) warnings.push(gn ? `${lv}: ${wm}` : wm); });
    levels.forEach((lv, k) => { if (primary[k].error) warnings.push(`${lv}: ${primary[k].error}`); });
    const ybarAll = sum(w.map((v, i) => v * y[i])) / sum(w); const sstAll = sum(y.map((v, i) => w[i] * (v - ybarAll) * (v - ybarAll)));
    const cmp = models.map((mm) => {
      const fl = mm === model ? primary : fitModel(mm, { ci_band: false, ec: [], inverse: [] });
      const bad = fl.find((f) => f.error);
      if (bad) return { model: mm, label: INFO[mm].label, error: bad.error };
      const sse = sum(fl.map((f) => f.summary_of_fit.sse)), npar = G * INFO[mm].params.length;
      const dfr = n - npar, ic = infoCrit(sse, n, npar, sum(w.map(Math.log)));
      const row = { model: mm, label: INFO[mm].label, n_params: npar, sse, mse: sse / dfr, rmse: Math.sqrt(sse / dfr), rsquare: 1 - sse / sstAll, aicc: ic.aicc, bic: ic.bic, converged: fl.every((f) => f.converged), iterations: Math.max(...fl.map((f) => f.iterations)) };
      if (!gn) { const xg = primary[0].xg; row.curve_fit = evalModel(mm, logxFor(mm) ? xg.map(log10) : xg, fl[0].estimates); }
      return row;
    });
    const res = { kind: 'dose_response', x: xn, y: yn, group: gn, weight: wn, model, model_label: INFO[model].label, equation: INFO[model].eq,
      param_names: INFO[model].params.slice(), log_x: islog, u_label: islog ? 'log10(x)' : 'x', n,
      levels: gn ? levels : null, points: { x, y, w, group: gn ? g.map((v) => levels.indexOf(v)) : null, row: rows }, fits, comparison: cmp };
    if (args.residuals !== false) {
      const fitted = new Array(n).fill(null), resid = new Array(n).fill(null), sres = new Array(n).fill(null);
      levels.forEach((lv, k) => { if (!primary[k].error) gdata[k].idx.forEach((ii, t) => { fitted[ii] = primary[k].fitted[t]; resid[ii] = primary[k].resid[t]; sres[ii] = primary[k].std_resid[t]; }); });
      res.residuals = { row: rows, fitted, residual: resid, std_residual: sres };
    }
    if (G >= 2 && args.compare !== false && good.every(Boolean)) {
      const m = INFO[model].params.length, N = n;
      const groups = gdata.map((d) => mkdata(d, islog));
      const est = primary.map((f) => f.estimates);
      const sseS = sum(primary.map((f) => f.summary_of_fit.sse)), dfS = N - G * m;
      const cw = []; let cres;
      if (dfS > 0) {
        const test = (shared) => { const s = sharedFit(model, groups, est, shared); if (!s.ok) return null; return ftest(s.sse, N - s.npar, sseS, dfS); };
        const eq = test(new Array(m).fill(true));
        if (!eq) cw.push('the pooled fit did not converge; the test of equal parameters is not available');
        let par = null, pfree = null;
        if (LOGISTIC.includes(model)) {
          const free = model === 'logistic3' ? 1 : model === 'logistic2' ? 0 : 2;
          const sh = new Array(m).fill(true); sh[free] = false;
          par = test(sh); pfree = INFO[model].params[free];
          if (!par) cw.push('the fit with common slope and asymptotes did not converge; the parallelism test is not available');
        }
        const byp = INFO[model].params.map((term, j) => { const sh = new Array(m).fill(false); sh[j] = true; const r = test(sh); return r ? { term, ...r } : { term, note: 'did not converge' }; });
        cres = { sse_separate: sseS, df_separate: dfS, equal: eq, parallel: par, parallel_free: pfree, by_parameter: byp, warnings: cw };
      } else cres = { warnings: ['too few rows to compare the curves (each curve uses every degree of freedom)'] };
      res.compare_parameters = cres;
    }
    res.warnings = warnings;
    return res;
  };
})(typeof StemleafR !== 'undefined' ? StemleafR : window.StemleafR);
