/* Stemleaf: the Logistic analysis of Y by X (nominal Y, continuous X) in JavaScript, for saved documents
   (html=true) with no server behind them. Matches server/r/op_fit_logistic.R; server/r/compare.mjs logistic proves it
   against R. The fit is R's glm.fit for the binomial family step by step: starting values mustart = (y + 0.5) / 2,
   iteratively reweighted least squares by Householder QR (as Cdqrls), logit link and its derivative with R's clamping
   at |eta| > 30, deviance from binomial dev.resids, convergence when |dev - devold| / (|dev| + 0.1) < 1e-8, at most 25
   iterations. Standard errors come from the R factor of the last iteration's QR (what summary.glm uses), so they agree
   with R's to rounding. -LogLikelihood Full is deviance / 2 and Reduced is null.deviance / 2. Two levels of Y only. */
(function (R) {
  'use strict';
  const { pchisq } = R.dist;
  const EPS = 2.220446049250313e-16;
  const num = (v) => v.map((x) => (x == null ? null : typeof x === 'number' ? x : Number.isFinite(Number(x)) && String(x).trim() !== '' ? Number(x) : null));
  const chr = (v) => v.map((x) => (x == null ? null : String(x)));
  const seq = (from, to, len) => Array.from({ length: len }, (_, i) => (len === 1 ? from : from + ((to - from) * i) / (len - 1)));
  const sortedUnique = (a) => [...new Set(a)].sort((p, q) => (p < q ? -1 : p > q ? 1 : 0));

  // R's binomial()$linkinv, $mu.eta and $linkfun (src/library/stats/src/family.c)
  const linkinv = (eta) => { const t = eta < -30 ? EPS : eta > 30 ? 1 / EPS : Math.exp(eta); return t / (1 + t); };
  const muEta = (eta) => { if (eta > 30 || eta < -30) return EPS; const o = 1 + Math.exp(eta); return Math.exp(eta) / (o * o); };
  const yLogY = (y, mu) => (y !== 0 ? y * Math.log(y / mu) : 0);
  const devResid = (y, mu) => 2 * (yLogY(y, mu) + yLogY(1 - y, 1 - mu));
  const sumArr = (a) => a.reduce((s, v) => s + v, 0);

  /** Householder QR least squares for an n x 2 design A and response z: coefficients and the upper-triangular R. */
  function qrSolve(A, z) {
    const n = A.length, p = A[0].length;
    const M = A.map((r) => r.slice()), b = z.slice();
    for (let j = 0; j < p; j++) {
      let nrm = 0; for (let i = j; i < n; i++) nrm += M[i][j] * M[i][j]; nrm = Math.sqrt(nrm);
      if (nrm === 0) return null;
      const alpha = M[j][j] > 0 ? -nrm : nrm;
      const v = new Array(n).fill(0); for (let i = j; i < n; i++) v[i] = M[i][j]; v[j] -= alpha;
      let vv = 0; for (let i = j; i < n; i++) vv += v[i] * v[i];
      if (vv === 0) continue;
      for (let c = j; c < p; c++) { let d = 0; for (let i = j; i < n; i++) d += v[i] * M[i][c]; const f = (2 * d) / vv; for (let i = j; i < n; i++) M[i][c] -= f * v[i]; }
      let d = 0; for (let i = j; i < n; i++) d += v[i] * b[i]; const f = (2 * d) / vv; for (let i = j; i < n; i++) b[i] -= f * v[i];
    }
    const Rm = Array.from({ length: p }, (_, i) => Array.from({ length: p }, (_, j) => (j >= i ? M[i][j] : 0)));
    const beta = new Array(p).fill(0);
    for (let i = p - 1; i >= 0; i--) { let s = b[i]; for (let j = i + 1; j < p; j++) s -= Rm[i][j] * beta[j]; if (Math.abs(Rm[i][i]) < 1e-11 * Math.sqrt(n)) return null; beta[i] = s / Rm[i][i]; }
    return { beta, R: Rm };
  }
  /** (R'R)^-1 for a 2 x 2 upper-triangular R, as chol2inv. */
  function chol2inv(Rm) {
    const a = Rm[0][0], b = Rm[0][1], d = Rm[1][1];
    const i00 = 1 / a, i11 = 1 / d, i01 = -b / (a * d); // R^-1 = [[i00, i01], [0, i11]]
    return [[i00 * i00 + i01 * i01, i01 * i11], [i01 * i11, i11 * i11]];
  }

  /** glm(y ~ x, family = binomial()) as glm.fit does it; y is 0/1. */
  function glmBinomial(x, y) {
    const n = x.length;
    let mu = y.map((v) => (v + 0.5) / 2);
    let eta = mu.map((m) => Math.log(m / (1 - m)));
    mu = eta.map(linkinv);
    let devold = sumArr(y.map((v, i) => devResid(v, mu[i])));
    let conv = false, iter = 0, beta = null, Rm = null, dev = devold;
    for (iter = 1; iter <= 25; iter++) {
      const me = eta.map(muEta);
      const z = eta.map((e, i) => e + (y[i] - mu[i]) / me[i]);
      const w = mu.map((m, i) => Math.sqrt((me[i] * me[i]) / (m * (1 - m))));
      const fit = qrSolve(x.map((xi, i) => [w[i], xi * w[i]]), z.map((zi, i) => zi * w[i]));
      if (!fit) return { error: 'singular' };
      beta = fit.beta; Rm = fit.R;
      eta = x.map((xi) => beta[0] + xi * beta[1]);
      mu = eta.map(linkinv);
      dev = sumArr(y.map((v, i) => devResid(v, mu[i])));
      if (!Number.isFinite(dev)) return { error: 'non-finite deviance' };
      if (Math.abs(dev - devold) / (Math.abs(dev) + 0.1) < 1e-8) { conv = true; break; }
      devold = dev;
    }
    const wtdmu = sumArr(y) / n;
    const nulldev = sumArr(y.map((v) => devResid(v, wtdmu)));
    return { beta, R: Rm, mu, dev, nulldev, conv, iter: conv ? iter : 25 };
  }

  R.ops.fit_logistic = (cols, args) => {
    const xv = num(cols[args.x] || []), yv = chr(cols[args.y] || []);
    const x = [], y = [];
    for (let i = 0; i < xv.length; i++) if (xv[i] != null && yv[i] != null && yv[i] !== '') { x.push(xv[i]); y.push(yv[i]); }
    const n = x.length;
    const levels = (R.algo.fitLevels || sortedUnique)(y);
    if (levels.length < 2) return { error: `Y '${args.y}' has only one level among the complete rows; a logistic fit needs two` };
    if (levels.length > 2) return { error: `Y '${args.y}' has ${levels.length} levels; only two levels are supported by the logistic fit (a multinomial or ordinal fit is not available)` };
    if (n < 4) return { error: 'fewer than 4 complete pairs' };
    if (new Set(x).size < 2) return { error: `X '${args.x}' has no variation; a logistic fit needs at least two distinct values` };
    const y1 = y.map((v) => (v === levels[0] ? 1 : 0));
    const a = x.filter((_, i) => y1[i] === 1), b = x.filter((_, i) => y1[i] === 0);
    const mx = (v) => v.reduce((s, t) => (t > s ? t : s), -Infinity), mn = (v) => v.reduce((s, t) => (t < s ? t : s), Infinity);
    if (mx(a) <= mn(b) || mx(b) <= mn(a)) return { error: `The levels of Y '${args.y}' are separated by X '${args.x}' (complete or quasi-complete separation): the maximum likelihood estimates do not exist, so the logistic fit is unstable` };
    const fit = glmBinomial(x, y1);
    if (fit.error) return { error: `The logistic fit failed: ${fit.error}` };
    if (!fit.conv) return { error: 'The logistic fit did not converge in 25 iterations; the estimates are unstable' };
    const eps = 10 * EPS;
    if (fit.mu.some((m) => m > 1 - eps || m < eps)) return { error: 'The logistic fit produced fitted probabilities of 0 or 1 (separation); the estimates are unstable' };
    const cov = chol2inv(fit.R);
    const est = fit.beta, se = [Math.sqrt(cov[0][0]), Math.sqrt(cov[1][1])];
    const chi = est.map((e, i) => (e / se[i]) ** 2);
    const k = 2;
    const full = fit.dev / 2, reduced = fit.nulldev / 2, diff = reduced - full;
    const aic = 2 * full + 2 * k;
    const aicc = n - k - 1 > 0 ? aic + (2 * k * (k + 1)) / (n - k - 1) : null;
    const lo = mn(x), hi = mx(x);
    const grid = seq(lo, hi, 60);
    const p1 = grid.map((g) => linkinv(est[0] + g * est[1]));
    // Lack of Fit against the saturated model with one probability per distinct X value
    const ux = sortedUnique(x), idx = new Map(ux.map((v, i) => [v, i])), m = ux.length;
    let lof = null;
    if (m > k && n > m) {
      const s = new Array(m).fill(0), ng = new Array(m).fill(0);
      x.forEach((v, i) => { const g = idx.get(v); s[g] += y1[i]; ng[g] += 1; });
      const xlogy = (u, v) => (u > 0 ? u * Math.log(u / v) : 0);
      const pure = -sumArr(s.map((si, g) => xlogy(si, ng[g]) + xlogy(ng[g] - si, ng[g])));
      const lofLl = full - pure;
      lof = {
        rows: [
          { source: 'Lack Of Fit', df: m - k, neg_loglik: lofLl, chisq: 2 * lofLl, prob: pchisq(2 * lofLl, m - k, false) },
          { source: 'Pure Error', df: n - m, neg_loglik: pure },
          { source: 'Total Error', df: n - k, neg_loglik: full },
        ],
        max_rsq: (reduced - pure) / reduced,
      };
    }
    const cnt = levels.map((l) => y.filter((v) => v === l).length);
    return {
      kind: 'logistic', x: args.x, y: args.y, n, levels, counts: cnt, log_odds: `${levels[0]}/${levels[1]}`,
      points: { x, y },
      whole_model: { neg_loglik_difference: diff, neg_loglik_full: full, neg_loglik_reduced: reduced, chisq: 2 * diff, df: k - 1, prob: pchisq(2 * diff, k - 1, false), rsquare_u: diff / reduced, aicc, bic: 2 * full + k * Math.log(n), observations: n },
      parameter_estimates: [
        { term: 'Intercept', estimate: est[0], std_error: se[0], chisq: chi[0], prob: pchisq(chi[0], 1, false) },
        { term: args.x, estimate: est[1], std_error: se[1], chisq: chi[1], prob: pchisq(chi[1], 1, false) },
      ],
      iterations: fit.iter,
      curve: { grid, probs: [p1, p1.map((p) => 1 - p)], cumulative: [p1, grid.map(() => 1)] },
      lack_of_fit: lof,
    };
  };
})(typeof StemleafR !== 'undefined' ? StemleafR : window.StemleafR);
