/* Stemleaf: Sample Size and Power in JavaScript, for saved documents (html=true) with no server behind them.
   Matches server/r/op_sample_size.R function by function; server/r/compare.mjs sample_size proves it against R (1e-9
   relative). The noncentral t is R.algo.pnt (kit-r-doe.js, a port of R's pnt, Lenth's AS 243); the noncentral F is
   pnbetaRaw below, a port of R's pnbeta (AS 226 with R84) behind pf(ncp =); roots come from R.algo.zeroin (kit-r-fit.js,
   R's R_zeroin2, which uniroot() runs). Same conventions as the R file header: n is solved as a continuous root and
   reported as its ceiling (the exact binomial test scans whole n), two-sided power adds the far tail unless strict is
   false, one-sided power assumes the effect lies in the direction of the test, grids round with floor(x + 0.5). */
(function (R) {
  'use strict';
  const { qt, qf, qnorm, pnorm, qbeta, qchisq, ibeta, lgamma } = R.dist;
  const SS_CALCS = ['mean1', 'paired', 'mean2', 'anova', 'prop1', 'prop2', 'tost', 'diag_ci', 'diag_test', 'sd_ci', 'corr'];
  const SS_NMAX = 1e7;
  const nz = (x, d) => (x == null ? d : x);
  const chk = (ok, msg) => { if (ok !== true) throw new Error(msg); };
  const rnd = (x) => Math.floor(x + 0.5);
  const zeroin = (f, lo, hi) => R.algo.zeroin(f, lo, hi, 1e-12, 1000);
  const pnt = (t, df, ncp, lower) => R.algo.pnt(t, df, ncp, lower);
  const atanh = (x) => 0.5 * Math.log((1 + x) / (1 - x));
  const tanh = (x) => { if (x > 20) return 1; if (x < -20) return -1; const e = Math.exp(2 * x); return (e - 1) / (e + 1); };
  const range = (a, b) => { const out = []; for (let i = a; i <= b; i++) out.push(i); return out; };

  // ---- distributions ----
  function tpow(ncp, nu, alpha, sides, strict) {
    const qu = qt(1 - alpha / sides, nu);
    let p = pnt(qu, nu, ncp, false);
    if (strict && sides === 2) p += pnt(-qu, nu, ncp, true);
    return p;
  }
  function zpow(m, s0, s1, z, far) {
    let p = pnorm((m - z * s0) / s1);
    if (far) p += pnorm((-m - z * s0) / s1);
    return p;
  }
  const pbinomUpper = (k, n, p) => (k <= 0 ? 1 : k > n ? 0 : ibeta(k, n - k + 1, p));
  const pbinomLower = (k, n, p) => (k < 0 ? 0 : k >= n ? 1 : ibeta(n - k, k + 1, 1 - p));
  function critUpper(n, p0, a) {
    let lo = 0, hi = n + 1;
    while (hi - lo > 1) { const mid = Math.floor((lo + hi) / 2); if (pbinomUpper(mid, n, p0) <= a) hi = mid; else lo = mid; }
    return hi;
  }
  function critLower(n, p0, a) {
    let lo = -1, hi = n;
    while (hi - lo > 1) { const mid = Math.floor((lo + hi) / 2); if (pbinomLower(mid, n, p0) <= a) lo = mid; else hi = mid; }
    return lo;
  }
  function exactTest(n, p0, p1, up, alpha, sides, strict) {
    if (sides === 1) {
      if (up) { const cu = critUpper(n, p0, alpha); return { power: pbinomUpper(cu, n, p1), size: pbinomUpper(cu, n, p0), cu, cl: null }; }
      const cl = critLower(n, p0, alpha);
      return { power: pbinomLower(cl, n, p1), size: pbinomLower(cl, n, p0), cu: null, cl };
    }
    const cu = critUpper(n, p0, alpha / 2), cl = critLower(n, p0, alpha / 2);
    const pu = pbinomUpper(cu, n, p1), pl = pbinomLower(cl, n, p1);
    return { power: strict ? pu + pl : up ? pu : pl, size: pbinomUpper(cu, n, p0) + pbinomLower(cl, n, p0), cu, cl };
  }
  function ciLimits(p, n, alpha, method) {
    if (method === 'wilson') {
      const z = qnorm(1 - alpha / 2), z2 = z * z;
      const ctr = (p + z2 / (2 * n)) / (1 + z2 / n);
      const hw = z / (1 + z2 / n) * Math.sqrt(p * (1 - p) / n + z2 / (4 * n * n));
      return [ctr - hw, ctr + hw];
    }
    const x = p * n;
    const lo = x <= 0 ? 0 : qbeta(alpha / 2, x, n - x + 1);
    const hi = x >= n ? 1 : qbeta(1 - alpha / 2, x + 1, n - x);
    return [lo, hi];
  }
  function chiFactors(n, alpha, sides) {
    const nu = n - 1;
    if (sides === 2) return [Math.sqrt(nu / qchisq(1 - alpha / 2, nu)), Math.sqrt(nu / qchisq(alpha / 2, nu))];
    return [0, Math.sqrt(nu / qchisq(alpha, nu))];
  }
  function chiWidth(n, alpha, sides) { const f = chiFactors(n, alpha, sides); return sides === 2 ? (f[1] - f[0]) / 2 : f[1] - 1; }

  // R's pnbeta_raw (nmath/pnbeta.c), errmax 1e-9, itrmax 10000
  function pnbetaRaw(x, ox, a, b, ncp) {
    const errmax = 1.0e-9, itrmax = 10000;
    if (x < 0 || ox > 1 || (x === 0 && ox === 1)) return 0;
    if (x > 1 || ox < 0 || (x === 1 && ox === 0)) return 1;
    const c = ncp / 2;
    const x0 = Math.floor(Math.max(c - 7 * Math.sqrt(c), 0));
    const a0 = a + x0;
    const lbeta = lgamma(a0) + lgamma(b) - lgamma(a0 + b);
    let temp = ibeta(a0, b, x);
    let gx = Math.exp(a0 * Math.log(x) + b * (x < 0.5 ? Math.log1p(-x) : Math.log(ox)) - lbeta - Math.log(a0));
    let q = a0 > a ? Math.exp(-c + x0 * Math.log(c) - lgamma(x0 + 1)) : Math.exp(-c);
    let sumq = 1 - q;
    let ans = q * temp;
    let j = Math.floor(x0), errbd;
    do {
      j++;
      temp -= gx;
      gx *= x * (a + b + j - 1) / (a + j);
      q *= c / j;
      sumq -= q;
      ans += temp * q;
      errbd = (temp - gx) * sumq;
    } while (errbd > errmax && j < itrmax + x0);
    return ans;
  }
  /** R's pf(x, df1, df2, ncp, lower.tail) for df2 <= 1e8 (pnf in nmath/pnf.c). */
  function pnf(x, df1, df2, ncp, lower) {
    if (x <= 0) return lower ? 0 : 1;
    const y = (df1 / df2) * x;
    let ans = pnbetaRaw(y / (1 + y), 1 / (1 + y), df1 / 2, df2 / 2, ncp);
    if (lower) return ans;
    if (ans > 1) ans = 1;
    return 1 - ans;
  }
  function fpow(n, k, d, sdw, alpha) {
    const df1 = k - 1, df2 = k * (n - 1);
    const lambda = (k - 1) * n * (d / sdw) * (d / sdw);
    const fc = qf(1 - alpha, df1, df2);
    return pnf(fc, df1, df2, lambda, false);
  }

  // Equivalence by two one-sided tests: exact power by Simpson integration over the estimated SD (see op_sample_size.R)
  function tostEq(se, nu, d, margin, alpha) {
    const q = qt(1 - alpha, nu);
    const wstar = Math.sqrt(nu) * margin / (q * se);
    const wlo = Math.max(0, Math.sqrt(nu) - 10), whi = Math.min(Math.sqrt(nu) + 10, wstar);
    if (!(whi > wlo)) return 0;
    const N = 4000, h = (whi - wlo) / N;
    const sn = Math.sqrt(nu), lg = lgamma(nu / 2), l2 = Math.log(2);
    let tot = 0;
    for (let i = 0; i <= N; i++) {
      const w = wlo + h * i, u = w / sn;
      let P = pnorm((margin - d - q * se * u) / se) - pnorm((-margin - d + q * se * u) / se);
      if (P < 0) P = 0;
      let dens = 0;
      if (w > 0) dens = Math.exp(l2 + (nu - 1) * Math.log(w) - w * w / 2 - (nu / 2) * l2 - lg);
      else if (nu === 1) dens = Math.exp(l2 - 0.5 * l2 - lg);
      const coef = i === 0 || i === N ? 1 : i % 2 === 1 ? 4 : 2;
      tot += coef * (P * dens);
    }
    return h / 3 * tot;
  }

  // ---- solvers ----
  function solveN(pw, tg, nlo) {
    const f = (n) => pw(n) - tg;
    if (f(nlo) >= 0) return nlo;
    let hi = Math.max(nlo * 2, 16);
    while (f(hi) < 0) { hi *= 2; chk(hi <= SS_NMAX, 'the sample size needed is above 10 million; check the inputs'); }
    return zeroin(f, nlo, hi);
  }
  function solveE(pe, tg, elo, estart, ecap) {
    const f = (e) => pe(e) - tg;
    chk(f(elo) < 0, 'the requested power is not above the power at no effect; ask for more than the alpha level');
    let hi = Math.min(estart, ecap);
    while (f(hi) < 0) { chk(hi < ecap, 'the requested power cannot be reached at this n for any effect'); hi = Math.min(hi * 2, ecap); }
    return zeroin(f, elo, hi);
  }
  function scanExact(pwf, targets, cap = 20000) {
    const res = targets.map(() => null);
    for (let n = 1; n <= cap; n++) {
      const pv = pwf(n);
      for (let i = 0; i < targets.length; i++) if (res[i] == null && pv >= targets[i]) res[i] = n;
      if (res.every((v) => v != null)) break;
    }
    return res;
  }
  function grid(a, b) {
    if (b - a <= 120) return range(a, b);
    const out = []; for (let i = 0; i <= 120; i++) { const v = rnd(a + (b - a) * i / 120); if (!out.includes(v)) out.push(v); }
    return out;
  }
  const effGrid = (lo, hi) => { const out = []; for (let i = 0; i <= 40; i++) out.push(lo + (hi - lo) * i / 40); return out; };

  function op(cols, args) {
    args = args || {};
    const calc = nz(args.calc, 'mean2');
    chk(SS_CALCS.includes(calc), 'unknown calculator; use mean1, paired, mean2, anova, prop1, prop2, tost, diag_ci, diag_test, sd_ci or corr');
    const solve = nz(args.solve, 'n');
    chk(['n', 'power', 'effect'].includes(solve), 'solve must be n, power or effect');
    const ciCalc = calc === 'diag_ci' || calc === 'sd_ci';
    chk(!(ciCalc && solve === 'power'), 'this calculator solves for n or for the interval width; use solve n or effect');
    const strict = args.strict !== false;
    let sides = nz(args.sides, 2); chk(sides === 1 || sides === 2, 'sides must be 1 or 2');
    let alpha;
    if (ciCalc) { const conf = nz(args.confidence, 0.95); chk(conf > 0.5 && conf < 1, 'confidence must be between 0.5 and 1'); alpha = 1 - conf; } else alpha = nz(args.alpha, 0.05);
    chk(alpha > 0 && alpha < 0.5, 'alpha must be between 0 and 0.5');
    const target = solve === 'power' || ciCalc ? null : nz(args.power, 0.8);
    if (target != null) chk(target > 0 && target < 1, 'power must be between 0 and 1');
    const nIn = args.n;
    if (solve !== 'n') { chk(nIn != null, 'n is required when solving for power or the effect'); chk(nIn >= 2 && nIn <= SS_NMAX, 'n must be between 2 and 10 million'); }
    const ratio = nz(args.ratio, 1); chk(ratio >= 0.1 && ratio <= 10, 'ratio (n2 / n1) must be between 0.1 and 10');
    const sdv = args.sd;
    const needSd = ['mean1', 'paired', 'mean2', 'anova', 'tost'].includes(calc);
    if (needSd) chk(sdv != null && sdv > 0, 'sd (the standard deviation of the measurement) is required and must be positive');
    let dir = args.direction === 'less' ? -1 : 1;
    const S = {}; let e0 = null, two = false, n2f = () => NaN, extraFn = () => ({}), welch = false, exact = false, width = null, method = null, pe = null;
    const extra = {};

    if (calc === 'mean1' || calc === 'paired') {
      S.nlo = 2; S.effectName = calc === 'paired' ? 'Mean difference to detect' : 'Difference to detect';
      S.pw = (n, e) => tpow(Math.sqrt(n) * e / sdv, n - 1, alpha, sides, strict);
      S.elo = 1e-9 * sdv; S.estart = sdv; S.ecap = Infinity; S.ecur = 0;
      if (solve !== 'effect') { chk(args.delta != null && args.delta !== 0, 'delta (the difference to detect) is required and must not be zero'); e0 = Math.abs(args.delta); }
      S.method = "Noncentral t (Lenth's AS 243, as R's pt with ncp); n is the number of subjects (pairs)";
      extraFn = (n, e) => ({ df: n - 1, ncp: Math.sqrt(n) * e / sdv });
    } else if (calc === 'mean2') {
      two = true; n2f = (n) => Math.ceil(ratio * n);
      welch = args.variance === 'welch'; let sd2 = nz(args.sd2, sdv); chk(sd2 > 0, 'sd2 must be positive');
      if (!welch) sd2 = sdv;
      S.nlo = Math.max(2, 2 / ratio); S.effectName = 'Difference in means to detect';
      const mk = (n, n2) => {
        if (!welch) return { nu: n + n2 - 2, se: sdv * Math.sqrt(1 / n + 1 / n2) };
        const v1 = sdv * sdv / n, v2 = sd2 * sd2 / n2;
        return { nu: (v1 + v2) * (v1 + v2) / (v1 * v1 / (n - 1) + v2 * v2 / (n2 - 1)), se: Math.sqrt(v1 + v2) };
      };
      S.pw = (n, e, n2) => { if (n2 == null) n2 = ratio * n; const m = mk(n, n2); return tpow(e / m.se, m.nu, alpha, sides, strict); };
      S.elo = 1e-9 * sdv; S.estart = sdv; S.ecap = Infinity; S.ecur = 0;
      if (solve !== 'effect') { chk(args.delta != null && args.delta !== 0, 'delta (the difference to detect) is required and must not be zero'); e0 = Math.abs(args.delta); }
      S.method = welch ? 'Noncentral t with Welch-Satterthwaite degrees of freedom from the planning SDs (an approximation)' : "Noncentral t, pooled variance (Lenth's AS 243, as R's pt with ncp)";
      extraFn = (n, e, n2) => { const m = mk(n, n2); return { df: m.nu, ncp: e / m.se }; };
    } else if (calc === 'anova') {
      const k = args.k; chk(k != null && k >= 2 && k <= 50 && k === Math.floor(k), 'k (the number of groups) must be a whole number from 2 to 50');
      S.nlo = 2; S.effectName = 'SD of the group means';
      S.pw = (n, e) => fpow(n, k, e, sdv, alpha);
      S.elo = 1e-9 * sdv; S.estart = sdv; S.ecap = Infinity; S.ecur = 0;
      if (solve !== 'effect') { chk(args.delta != null && args.delta > 0, 'delta (the standard deviation of the group means, k - 1 divisor) is required and must be positive'); e0 = args.delta; }
      S.method = 'Noncentral F (R\'s pnbeta, AS 226 with R84); lambda = (k - 1) n delta^2 / sd^2 as in power.anova.test; n is per group';
      extraFn = (n, e) => ({ df: k - 1, df_error: k * (n - 1), ncp: (k - 1) * n * (e / sdv) * (e / sdv), cohen_f: e * Math.sqrt((k - 1) / k) / sdv });
    } else if (calc === 'prop1' || calc === 'diag_test') {
      const p0 = args.p0; chk(p0 != null && p0 > 0 && p0 < 1, 'p0 (the proportion under the null hypothesis) must be between 0 and 1');
      if (calc === 'diag_test') { sides = nz(args.sides, 1); chk(sides === 1 || sides === 2, 'sides must be 1 or 2'); }
      exact = args.method !== 'normal';
      S.nlo = exact ? 1 : 2; S.effectName = 'Difference from the null proportion';
      if (solve !== 'effect') {
        chk(args.p1 != null && args.p1 > 0 && args.p1 < 1 && args.p1 !== p0, 'p1 (the true proportion) must be between 0 and 1 and differ from p0');
        dir = args.p1 > p0 ? 1 : -1; e0 = Math.abs(args.p1 - p0);
      }
      const z = qnorm(1 - alpha / sides);
      S.pw = exact ? (n, e) => exactTest(n, p0, p0 + dir * e, dir > 0, alpha, sides, strict).power
        : (n, e) => { const p1 = p0 + dir * e; return zpow(e * Math.sqrt(n), Math.sqrt(p0 * (1 - p0)), Math.sqrt(p1 * (1 - p1)), z, strict && sides === 2); };
      S.elo = 1e-9; S.estart = 0.05; S.ecap = (dir > 0 ? 1 - p0 : p0) - 1e-9; S.ecur = 0;
      S.method = exact ? 'Exact binomial test, equal-tail rejection region; power is the binomial probability of the region at p1' : 'Normal approximation, variance p0 q0 under the null and p1 q1 under the alternative';
      extraFn = (n, e) => { if (exact) { const r = exactTest(n, p0, p0 + dir * e, dir > 0, alpha, sides, strict); return { crit_upper: r.cu, crit_lower: r.cl, size: r.size }; } return {}; };
      extra.p0 = p0;
    } else if (calc === 'prop2') {
      two = true; n2f = (n) => Math.ceil(ratio * n);
      const p1 = args.p1; chk(p1 != null && p1 > 0 && p1 < 1, 'p1 (the proportion in group 1) must be between 0 and 1');
      S.nlo = Math.max(2, 2 / ratio); S.effectName = 'Difference in proportions to detect';
      if (solve !== 'effect') {
        chk(args.p2 != null && args.p2 > 0 && args.p2 < 1 && args.p2 !== p1, 'p2 (the proportion in group 2) must be between 0 and 1 and differ from p1');
        dir = args.p2 > p1 ? 1 : -1; e0 = Math.abs(args.p2 - p1);
      }
      const z = qnorm(1 - alpha / sides);
      S.pw = (n, e, n2) => {
        const p2 = p1 + dir * e, r = n2 == null ? ratio : n2 / n;
        const pbar = (p1 + r * p2) / (1 + r);
        return zpow(e * Math.sqrt(n), Math.sqrt((1 + 1 / r) * pbar * (1 - pbar)), Math.sqrt(p1 * (1 - p1) + p2 * (1 - p2) / r), z, strict && sides === 2);
      };
      S.elo = 1e-9; S.estart = 0.05; S.ecap = (dir > 0 ? 1 - p1 : p1) - 1e-9; S.ecur = 0;
      S.method = 'Normal approximation, pooled variance under the null and unpooled under the alternative (as power.prop.test, with unequal allocation)';
      extra.p1 = p1;
    } else if (calc === 'tost') {
      const paired = args.design === 'paired'; two = !paired; n2f = (n) => (two ? Math.ceil(ratio * n) : NaN);
      const noninf = args.kind === 'noninferiority';
      const dtrue = nz(args.delta, 0);
      S.nlo = paired ? 2 : Math.max(2, 2 / ratio); S.effectName = 'Margin';
      const seNu = (n, n2) => (paired ? { se: sdv / Math.sqrt(n), nu: n - 1 } : { se: sdv * Math.sqrt(1 / n + 1 / n2), nu: n + n2 - 2 });
      S.pw = (n, e, n2) => {
        if (n2 == null) n2 = ratio * n;
        const m = seNu(n, n2);
        if (noninf) { const q = qt(1 - alpha, m.nu); return pnt(q, m.nu, (dtrue + e) / m.se, false); }
        return tostEq(m.se, m.nu, dtrue, e, alpha);
      };
      S.elo = (noninf ? Math.max(-dtrue, 0) : Math.abs(dtrue)) + 1e-9 * sdv; S.estart = 2 * sdv; S.ecap = Infinity; S.ecur = S.elo;
      if (solve !== 'effect') {
        chk(args.margin != null && args.margin > 0, 'margin (the equivalence or noninferiority margin) is required and must be positive'); e0 = args.margin;
        chk(noninf ? dtrue > -e0 : Math.abs(dtrue) < e0, 'the true difference must lie inside the margin');
      }
      S.method = noninf ? 'One-sided t test against the margin: noncentral t power' : 'Two one-sided t tests (TOST, Schuirmann 1987): power by numerical integration over the estimated SD (Simpson, 4000 panels); alpha is the level of each one-sided test';
      extraFn = (n, e, n2) => { const m = seNu(n, n2); return { df: m.nu, se: m.se }; };
      extra.true_difference = dtrue; extra.kind = noninf ? 'noninferiority' : 'equivalence';
    } else if (calc === 'corr') {
      const r0 = nz(args.rho0, 0); chk(r0 > -1 && r0 < 1, 'rho0 must be between -1 and 1');
      S.nlo = 4; S.effectName = 'Correlation to detect';
      if (solve !== 'effect') { chk(args.rho != null && args.rho > -1 && args.rho < 1 && args.rho !== r0, 'rho (the true correlation) must be between -1 and 1 and differ from rho0'); dir = args.rho > r0 ? 1 : -1; e0 = Math.abs(atanh(args.rho) - atanh(r0)); }
      const z = qnorm(1 - alpha / sides);
      S.pw = (n, e) => zpow(e * Math.sqrt(n - 3), 1, 1, z, strict && sides === 2);
      S.elo = 1e-9; S.estart = 0.1; S.ecap = Infinity; S.ecur = 0;
      S.method = 'Fisher z transformation: atanh(r) is approximately normal with SD 1 / sqrt(n - 3)';
      extraFn = (n, e) => ({ rho: tanh(atanh(r0) + dir * e) });
      extra.rho0 = r0;
    } else if (calc === 'diag_ci') {
      var ciMethod = nz(args.ci_method, 'wilson'); chk(ciMethod === 'wilson' || ciMethod === 'clopper_pearson', 'ci_method must be wilson or clopper_pearson');
      var pexp = args.p; chk(pexp != null && pexp > 0 && pexp < 1, 'p (the expected sensitivity or specificity) must be between 0 and 1');
      S.nlo = 2; S.effectName = 'Half-width of the interval';
      width = (n) => { const ci = ciLimits(pexp, n, alpha, ciMethod); return (ci[1] - ci[0]) / 2; };
      extra.p = pexp;
    } else if (calc === 'sd_ci') {
      sides = nz(args.ci_sides, 2); chk(sides === 1 || sides === 2, 'ci_sides must be 1 (upper limit only) or 2');
      S.nlo = 2; S.effectName = sides === 2 ? 'Relative half-width of the interval' : 'Relative excess of the upper limit';
      width = (n) => chiWidth(n, alpha, sides);
    }

    // ---- confidence-interval calculators: width against n ----
    if (ciCalc) {
      const h = args.halfwidth;
      let nExact = null, n1;
      if (solve === 'n') {
        chk(h != null && h > 0, 'halfwidth (the target half-width) is required and must be positive');
        const f = (n) => width(n) - h;
        let hi = 16;
        if (f(S.nlo) <= 0) nExact = S.nlo; else { while (f(hi) > 0) { hi *= 2; chk(hi <= SS_NMAX, 'the sample size needed is above 10 million; check the inputs'); } nExact = zeroin(f, S.nlo, hi); }
        n1 = Math.ceil(nExact);
      } else n1 = nIn;
      const wd = width(n1);
      const out = { calc, solve, method: calc === 'diag_ci' ? (ciMethod === 'wilson' ? 'Wilson score interval at the expected proportion (x = p n, fractional)' : 'Clopper-Pearson (beta quantile) interval at the expected count x = p n, fractional') : 'Chi-square interval for a standard deviation (or a coefficient of variation) from n replicates',
        n: n1, n_exact: nExact, n2: null, effect: wd, effect_name: S.effectName, power: null, target_power: null, alpha, confidence: 1 - alpha, sides };
      if (calc === 'diag_ci') {
        const ci = ciLimits(pexp, n1, alpha, ciMethod); out.lower = ci[0]; out.upper = ci[1]; out.ci_method = ciMethod; out.p = pexp;
        const prev = args.prevalence;
        if (prev != null) {
          chk(prev > 0 && prev < 1, 'prevalence must be between 0 and 1');
          const pos = args.target !== 'specificity';
          out.prevalence = prev; out.total_subjects = Math.ceil(n1 / (pos ? prev : 1 - prev)); out.target = pos ? 'sensitivity' : 'specificity';
        }
      } else { const f = chiFactors(n1, alpha, sides); out.factor_lower = f[0]; out.factor_upper = f[1]; out.df = n1 - 1; }
      out.by_n = [0.5, 0.75, 1, 1.5, 2].map((m) => { const nn = Math.max(Math.ceil(S.nlo), Math.ceil(m * n1)); return { n: nn, width: width(nn) }; });
      const a = Math.max(Math.ceil(S.nlo), Math.floor(0.4 * n1)), b = Math.max(a + 4, Math.ceil(2 * n1)), xs = grid(a, b);
      out.curve_n = { x: xs, y: xs.map(width), y_label: 'Half-width', marker_x: n1, marker_y: wd, target_y: h == null ? null : h };
      if (calc === 'diag_ci') {
        const ps = []; for (let i = 0; i <= 40; i++) ps.push(0.5 + (0.995 - 0.5) * i / 40);
        out.curve_effect = { x: ps, y: ps.map((pp) => { const ci = ciLimits(pp, n1, alpha, ciMethod); return (ci[1] - ci[0]) / 2; }), x_label: 'Expected proportion', y_label: 'Half-width', marker_x: pexp, marker_y: wd, target_y: null };
      } else out.curve_effect = null;
      if (solve === 'n') {
        const tg = calc === 'diag_ci' ? [0.15, 0.1, 0.075, 0.05, 0.025] : [0.5, 0.3, 0.2, 0.1, 0.05];
        out.by_target = tg.map((t0) => { const ff = (n) => width(n) - t0; let nn; if (ff(S.nlo) <= 0) nn = S.nlo; else { let hi = 16; while (ff(hi) > 0) hi *= 2; nn = zeroin(ff, S.nlo, hi); } return { target: t0, n: Math.ceil(nn) }; });
      }
      return out;
    }

    // ---- power calculators ----
    let eRef = e0, nExact = null, n1, sc = null;
    if (solve === 'n') {
      if (exact) {
        sc = scanExact((n) => S.pw(n, e0), [target, 0.7, 0.8, 0.9, 0.95]);
        chk(sc[0] != null, 'no sample size up to 20000 reaches this power for the exact test; use the normal approximation or ask for less');
        nExact = sc[0]; n1 = nExact;
      } else { nExact = solveN((n) => S.pw(n, e0), target, S.nlo); n1 = Math.ceil(nExact); }
    } else { n1 = nIn; if (exact) chk(n1 === Math.floor(n1), 'n must be a whole number for the exact test'); }
    const nRef = n1;
    const n2 = two ? n2f(n1) : NaN;
    if (solve === 'effect') {
      pe = (e) => S.pw(n1, e, two ? n2 : null);
      eRef = solveE(pe, target, S.elo, S.estart, S.ecap);
    }
    const pwFinal = S.pw(n1, eRef, two ? n2 : null);
    const out = { calc, solve, method: S.method, n: n1, n_exact: nExact, n2: two ? n2 : null, n_total: two ? n1 + n2 : n1, power: pwFinal, target_power: target, effect: eRef, effect_name: S.effectName, alpha, sides, strict };
    if (calc === 'mean2') { out.ratio = ratio; out.variance = welch ? 'welch' : 'pooled'; }
    if (calc === 'prop2' || calc === 'tost') out.ratio = ratio;
    const ex = extraFn(n1, eRef, two ? n2 : null); for (const nm of Object.keys(ex)) out[nm] = ex[nm];
    for (const nm of Object.keys(extra)) out[nm] = extra[nm];
    if (calc === 'prop1' || calc === 'diag_test') { out.p1 = extra.p0 + dir * eRef; out.direction = dir > 0 ? 'greater' : 'less'; out.exact = exact; }
    if (calc === 'prop2') { out.p2 = extra.p1 + dir * eRef; out.direction = dir > 0 ? 'greater' : 'less'; }
    if (calc === 'corr') out.direction = dir > 0 ? 'greater' : 'less';
    if (calc === 'diag_test') {
      const prev = args.prevalence;
      if (prev != null) {
        chk(prev > 0 && prev < 1, 'prevalence must be between 0 and 1');
        const pos = args.target !== 'specificity';
        out.prevalence = prev; out.total_subjects = Math.ceil(n1 / (pos ? prev : 1 - prev)); out.target = pos ? 'sensitivity' : 'specificity';
      }
    }
    const pwn = (n) => S.pw(n, eRef, two ? n2f(n) : null);
    out.by_n = [0.5, 0.75, 1, 1.5, 2].map((m) => { const nn = Math.max(Math.ceil(S.nlo), Math.ceil(m * nRef)); return { n: nn, n2: two ? n2f(nn) : null, power: pwn(nn) }; });
    if (solve === 'n') {
      const tgs = [0.7, 0.8, 0.9, 0.95];
      const nn = exact ? sc.slice(1, 5) : tgs.map((t0) => Math.ceil(solveN((n) => S.pw(n, eRef), t0, S.nlo)));
      out.by_target = tgs.map((t0, i) => ({ target: t0, n: nn[i] == null ? null : nn[i], n2: nn[i] == null || !two ? null : n2f(nn[i]) }));
    }
    const a = Math.max(Math.ceil(S.nlo), Math.floor(0.4 * nRef)), b = Math.max(a + 4, Math.ceil(2 * nRef)), xs = grid(a, b);
    out.curve_n = { x: xs, y: xs.map(pwn), y_label: 'Power', marker_x: nRef, marker_y: pwFinal, target_y: target };
    const elo = S.ecur; let ehi = Math.min(2 * eRef, S.ecap); if (!(ehi > elo)) ehi = elo + 1;
    const es = effGrid(elo, ehi);
    out.curve_effect = { x: es, y: es.map((e) => S.pw(n1, e, two ? n2 : null)), x_label: S.effectName, y_label: 'Power', marker_x: eRef, marker_y: pwFinal, target_y: target };
    return out;
  }

  // R-only in the harness (base R's power.t.test and friends); the saved document has no counterpart.
  R.ops.sample_size = op;
  R.algo = R.algo || {}; R.algo.pnf = pnf; R.algo.pnbetaRaw = pnbetaRaw;
})(typeof StemleafR !== 'undefined' ? StemleafR : window.StemleafR);
