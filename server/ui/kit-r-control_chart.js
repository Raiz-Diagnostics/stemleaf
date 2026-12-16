/* Stemleaf: the Control Chart R op in JavaScript, for saved documents (html=true) with no server behind them.
   Matches server/r/op_control_chart.R step by step; server/r/compare.mjs control_chart proves it against R (1e-9 relative).
   The range constants use the same fixed-node composite Simpson quadrature as the R side: d2 on [-9, 9] with step 0.01,
   E[R^2] on a 0.025 grid in x and r (see the header of op_control_chart.R); c4 from the gamma function.
   Shewhart charts (individuals and moving range, Xbar-R, Xbar-S), Levey-Jennings with the Westgard multirule, p, np, c
   and u charts, EWMA, tabular two-sided CUSUM, the Nelson tests 1 to 8, process capability with the confidence
   intervals for Cp and Cpk, and per-phase limits. */
(function (R) {
  'use strict';
  const { mean, sd, histBins, colType } = R.stats;
  const { pnorm, qnorm, dnorm, qchisq, lgamma } = R.dist;
  const NA = NaN;
  const isna = (v) => v == null || Number.isNaN(v);
  const sum = (a) => { let s = 0; for (const v of a) s += v; return s; };
  const fill = (n, v) => new Array(n).fill(v);
  const num = (v) => v.map((x) => (x == null ? null : typeof x === 'number' ? x : Number.isFinite(Number(x)) && String(x).trim() !== '' ? Number(x) : null));
  const chr = (v) => v.map((x) => (x == null ? null : String(x)));
  const numarg = (v) => (v == null || typeof v === 'object' ? NA : (Number.isFinite(Number(v)) ? Number(v) : NA));

  // ---------- range constants ----------
  const cache = new Map();
  function simpsonW(m) { const w = new Array(m + 1); for (let j = 0; j <= m; j++) w[j] = j % 2 === 1 ? 4 : 2; w[0] = 1; w[m] = 1; return w; }
  let grid = null;
  function rangeConsts(n) {
    if (cache.has(n)) return cache.get(n);
    const h = 0.01, M = 1800; const w = simpsonW(M); let d2 = 0;
    for (let j = 0; j <= M; j++) { const x = -9 + h * j; d2 += w[j] * h / 3 * (1 - Math.pow(pnorm(x), n) - Math.pow(pnorm(-x), n)); }
    const hh = 0.025, M2 = 720, K = 480; const wk = simpsonW(K);
    if (!grid) { const P2 = new Array(M2 + 1), wx = simpsonW(M2); for (let j = 0; j <= M2; j++) { const x = -9 + hh * j; P2[j] = pnorm(x); wx[j] = wx[j] * hh / 3 * dnorm(x); } grid = { P2, wx }; }
    let er2 = 0;
    for (let k = 0; k <= K; k++) {
      let s = 0;
      for (let j = 0; j <= M2; j++) { const a = grid.P2[Math.min(j + k, M2)] - grid.P2[j]; s += Math.pow(a, n - 1) * grid.wx[j]; }
      er2 += wk[k] * hh / 3 * 2 * k * hh * (1 - n * s);
    }
    const res = { d2, d3: Math.sqrt(er2 - d2 * d2) };
    cache.set(n, res); return res;
  }
  const d2f = (n) => rangeConsts(n).d2, d3f = (n) => rangeConsts(n).d3;
  const c4f = (n) => Math.sqrt(2 / (n - 1)) * Math.exp(lgamma(n / 2) - lgamma((n - 1) / 2));
  const c5f = (n) => Math.sqrt(1 - c4f(n) ** 2);
  function constantsTable() {
    const ns = []; for (let n = 2; n <= 25; n++) ns.push(n);
    const d2 = ns.map(d2f), d3 = ns.map(d3f), c4 = ns.map(c4f), c5 = c4.map((c) => Math.sqrt(1 - c * c));
    return { n: ns, d2, d3, c4, A2: ns.map((n, i) => 3 / (d2[i] * Math.sqrt(n))), A3: ns.map((n, i) => 3 / (c4[i] * Math.sqrt(n))),
      D3: ns.map((n, i) => Math.max(0, 1 - 3 * d3[i] / d2[i])), D4: ns.map((n, i) => 1 + 3 * d3[i] / d2[i]),
      B3: ns.map((n, i) => Math.max(0, 1 - 3 * c5[i] / c4[i])), B4: ns.map((n, i) => 1 + 3 * c5[i] / c4[i]) };
  }

  // ---------- tests ----------
  const allOf = (a, f) => a.every((v) => !Number.isNaN(v) && f(v));
  const cnt = (a, f) => { let c = 0; for (const v of a) if (!Number.isNaN(v) && f(v)) c++; return c; };
  const diffs = (a) => a.slice(1).map((v, i) => v - a[i]);
  function nelsonFlag(x, z, test) {
    const m = z.length, f = fill(m, false);
    for (let i = 0; i < m; i++) {
      const zi = z[i];
      switch (test) {
        case 1: f[i] = Math.abs(zi) > 3; break;
        case 2: f[i] = i >= 8 && (allOf(z.slice(i - 8, i + 1), (v) => v > 0) || allOf(z.slice(i - 8, i + 1), (v) => v < 0)); break;
        case 3: if (i >= 5) { const d = diffs(x.slice(i - 5, i + 1)); f[i] = allOf(d, (v) => v > 0) || allOf(d, (v) => v < 0); } break;
        case 4: if (i >= 13) { const d = diffs(x.slice(i - 13, i + 1)); f[i] = allOf(d, (v) => v !== 0) && d.slice(1).every((v, j) => v * d[j] < 0); } break;
        case 5: if (i >= 2) { const w = z.slice(i - 2, i + 1); f[i] = (zi > 2 && cnt(w, (v) => v > 2) >= 2) || (zi < -2 && cnt(w, (v) => v < -2) >= 2); } break;
        case 6: if (i >= 4) { const w = z.slice(i - 4, i + 1); f[i] = (zi > 1 && cnt(w, (v) => v > 1) >= 4) || (zi < -1 && cnt(w, (v) => v < -1) >= 4); } break;
        case 7: f[i] = i >= 14 && allOf(z.slice(i - 14, i + 1), (v) => Math.abs(v) < 1); break;
        case 8: f[i] = i >= 7 && allOf(z.slice(i - 7, i + 1), (v) => Math.abs(v) > 1); break;
        default: break;
      }
    }
    return f;
  }
  const NELSON_LABELS = { 1: 'One point beyond Zone A', 2: 'Nine points in a row in Zone C or beyond on one side of the center',
    3: 'Six points in a row steadily increasing or decreasing', 4: 'Fourteen points in a row alternating up and down',
    5: 'Two out of three points in a row in Zone A or beyond on one side', 6: 'Four out of five points in a row in Zone B or beyond on one side',
    7: 'Fifteen points in a row in Zone C, above and below the center', 8: 'Eight points in a row on both sides of the center with none in Zone C' };
  const WESTGARD = ['1-2s', '1-3s', '2-2s', 'R-4s', '4-1s', '10-x'];
  const WESTGARD_TYPE = { '1-2s': 'warning', '1-3s': 'reject', '2-2s': 'reject', 'R-4s': 'reject', '4-1s': 'reject', '10-x': 'reject' };
  const WESTGARD_LABELS = { '1-2s': 'One control beyond 2 SD (warning)', '1-3s': 'One control beyond 3 SD', '2-2s': 'Two consecutive controls beyond 2 SD on the same side',
    'R-4s': 'Two consecutive controls more than 4 SD apart (one beyond +2 SD, one beyond -2 SD)', '4-1s': 'Four consecutive controls beyond 1 SD on the same side',
    '10-x': 'Ten consecutive controls on the same side of the mean' };
  function westgardFlag(z, rule) {
    const m = z.length, f = fill(m, false);
    for (let i = 0; i < m; i++) {
      const zi = z[i];
      switch (rule) {
        case '1-2s': f[i] = Math.abs(zi) > 2; break;
        case '1-3s': f[i] = Math.abs(zi) > 3; break;
        case '2-2s': f[i] = i >= 1 && (allOf(z.slice(i - 1, i + 1), (v) => v > 2) || allOf(z.slice(i - 1, i + 1), (v) => v < -2)); break;
        case 'R-4s': f[i] = i >= 1 && ((zi > 2 && z[i - 1] < -2) || (zi < -2 && z[i - 1] > 2)); break;
        case '4-1s': f[i] = i >= 3 && (allOf(z.slice(i - 3, i + 1), (v) => v > 1) || allOf(z.slice(i - 3, i + 1), (v) => v < -1)); break;
        case '10-x': f[i] = i >= 9 && (allOf(z.slice(i - 9, i + 1), (v) => v > 0) || allOf(z.slice(i - 9, i + 1), (v) => v < 0)); break;
        default: break;
      }
    }
    return f;
  }

  // ---------- estimates ----------
  function cs(method, U, ids, incIn, par) {
    let inc = incIn; if (!inc.some(Boolean)) inc = ids.map(() => true);
    const st = ids.map((i) => U.stat[i]), nn = ids.map((i) => U.n[i]);
    let center;
    if (!isna(par.center)) center = par.center;
    else if (method === 'sd') center = mean(st.filter((_, j) => inc[j]));
    else { let a = 0, b = 0; for (let j = 0; j < ids.length; j++) if (inc[j]) { a += nn[j] * st[j]; b += nn[j]; } center = a / b; }
    let bar = NA, sigma = par.sigma;
    if (method === 'mr') {
      const mr = []; for (let i = 1; i < ids.length; i++) if (inc[i] && inc[i - 1]) mr.push(Math.abs(st[i] - st[i - 1]));
      if (mr.length) bar = mean(mr);
      if (isna(sigma)) { if (!mr.length) throw new Error('need at least two points in a phase to estimate the moving range'); sigma = bar / d2f(2); }
      else bar = sigma * d2f(2);
    } else if (method === 'r') {
      const use = ids.map((i, j) => inc[j] && !isna(U.range[i]) && nn[j] >= 2); const ui = ids.map((_, j) => j).filter((j) => use[j]);
      if (ui.length) bar = mean(ui.map((j) => U.range[ids[j]]));
      if (isna(sigma)) { if (!ui.length) throw new Error('need at least one subgroup with two or more values in a phase to estimate sigma'); sigma = mean(ui.map((j) => U.range[ids[j]] / d2f(nn[j]))); }
    } else if (method === 's') {
      const ui = ids.map((_, j) => j).filter((j) => inc[j] && !isna(U.sd[ids[j]]) && nn[j] >= 2);
      if (ui.length) bar = mean(ui.map((j) => U.sd[ids[j]]));
      if (isna(sigma)) { if (!ui.length) throw new Error('need at least one subgroup with two or more values in a phase to estimate sigma'); sigma = sum(ui.map((j) => (nn[j] - 1) * U.sd[ids[j]] / c4f(nn[j]))) / sum(ui.map((j) => nn[j] - 1)); }
    } else if (isna(sigma)) {
      const sel = st.filter((_, j) => inc[j]); if (sel.length < 2) throw new Error('need at least two points in a phase to estimate the standard deviation'); sigma = sd(sel);
    }
    return { center, sigma, bar };
  }

  // ---------- capability ----------
  function capability(x, sw, par) {
    const { lsl, usl, target, level } = par;
    if (isna(lsl) && isna(usl)) return { message: 'give lsl and/or usl to compute capability' };
    if (!isna(lsl) && !isna(usl) && lsl >= usl) return { message: 'lsl must be less than usl' };
    const n = x.length;
    if (n < 2) return { message: 'capability needs at least two observations in the phase' };
    const mu = mean(x), so = sd(x);
    if (!(so > 0)) return { message: 'all observations are equal; capability is not defined' };
    const alpha = 1 - level;
    const idx = (s) => {
      const cp = !isna(lsl) && !isna(usl) ? (usl - lsl) / (6 * s) : NA;
      const cpu = !isna(usl) ? (usl - mu) / (3 * s) : NA, cpl = !isna(lsl) ? (mu - lsl) / (3 * s) : NA;
      return { cp, cpu, cpl, cpk: Math.min(...[cpu, cpl].filter((v) => !isna(v))) };
    };
    const ciCp = (cp) => (isna(cp) ? null : { lower: cp * Math.sqrt(qchisq(alpha / 2, n - 1) / (n - 1)), upper: cp * Math.sqrt(qchisq(1 - alpha / 2, n - 1) / (n - 1)) });
    const ciCpk = (cpk) => { const z = qnorm(1 - alpha / 2); const half = z * Math.sqrt(1 / (9 * n) + cpk * cpk / (2 * (n - 1))); return { lower: cpk - half, upper: cpk + half }; };
    const oa = idx(so);
    const out = { n, mean: mu, sigma_overall: so, sigma_within: isna(sw) ? NA : sw, lsl, usl, target, level, pp: oa.cp, ppu: oa.cpu, ppl: oa.cpl, ppk: oa.cpk, pp_ci: ciCp(oa.cp), ppk_ci: ciCpk(oa.cpk) };
    if (!isna(sw) && sw > 0) { const wi = idx(sw); Object.assign(out, { cp: wi.cp, cpu: wi.cpu, cpl: wi.cpl, cpk: wi.cpk, cp_ci: ciCp(wi.cp), cpk_ci: ciCpk(wi.cpk) }); }
    else out.within_message = 'the within sigma is not defined for this phase';
    out.cpm = !isna(target) && !isna(lsl) && !isna(usl) ? (usl - lsl) / (6 * Math.sqrt(so * so + (mu - target) ** 2)) : NA;
    const below = !isna(lsl) ? x.filter((v) => v < lsl).length : null, above = !isna(usl) ? x.filter((v) => v > usl).length : null;
    const tot = (below || 0) + (above || 0);
    out.observed = { below, above, total: tot, percent: 100 * tot / n, ppm: 1e6 * tot / n };
    const expd = (s) => {
      const b = !isna(lsl) ? pnorm((lsl - mu) / s) : NA, a = !isna(usl) ? pnorm((usl - mu) / s, 0, 1, false) : NA;
      const t = (isna(b) ? 0 : b) + (isna(a) ? 0 : a);
      return { below: b, above: a, total: t, percent: 100 * t, ppm: 1e6 * t };
    };
    out.expected_overall = expd(so);
    if (!isna(sw) && sw > 0) out.expected_within = expd(sw);
    out.histogram = histBins(x, null);
    const sh = n >= 3 && n <= 5000 ? R.tests.shapiroWilk(x) : null;
    if (sh) out.shapiro = { w: sh.w, p: sh.p };
    return out;
  }

  // ---------- the fit ----------
  function fit(chart, U, excl, par) {
    const nu = U.stat.length, k = par.k, na = () => fill(nu, NA);
    const o = { cl: na(), sg: na(), ucl: na(), lcl: na(), zu: na(), stat2: na(), cl2: na(), ucl2: na(), lcl2: na(), ew: na(), cp: na(), cm: na(), np: fill(nu, null), nm: fill(nu, null) };
    const phases = [];
    for (let p = 0; p < U.phase_levels.length; p++) {
      const ids = []; for (let i = 0; i < nu; i++) if (U.phase[i] === p) ids.push(i);
      let inc = ids.map((i) => !excl[i]); if (!inc.some(Boolean)) inc = ids.map(() => true);
      const nn = ids.map((i) => U.n[i]), st = ids.map((i) => U.stat[i]);
      const ph = { name: U.phase_levels[p], start: ids[0], n_points: ids.length };
      if (['imr', 'xbar_r', 'xbar_s', 'ewma', 'cusum'].includes(chart)) {
        const method = chart === 'imr' ? 'mr' : chart === 'xbar_r' ? 'r' : chart === 'xbar_s' ? 's' : nn.some((v) => v >= 2) ? 'r' : 'mr';
        const c = cs(method, U, ids, inc, par);
        ids.forEach((i, j) => { o.cl[i] = c.center; o.sg[i] = c.sigma / Math.sqrt(nn[j]); o.zu[i] = o.sg[i] * k / 3; o.ucl[i] = c.center + k * o.sg[i]; o.lcl[i] = c.center - k * o.sg[i]; });
        ph.center = c.center; ph.sigma = c.sigma; ph.sigma_within = c.sigma;
        if (chart === 'imr') {
          ids.forEach((i, j) => {
            o.stat2[i] = j === 0 ? NA : Math.abs(st[j] - st[j - 1]); o.cl2[i] = d2f(2) * c.sigma; o.ucl2[i] = o.cl2[i] + k * d3f(2) * c.sigma; o.lcl2[i] = Math.max(0, o.cl2[i] - k * d3f(2) * c.sigma);
          });
          ph.mrbar = c.bar;
        } else if (chart === 'xbar_r') {
          ids.forEach((i, j) => { if (nn[j] >= 2) { o.stat2[i] = U.range[i]; o.cl2[i] = d2f(nn[j]) * c.sigma; o.ucl2[i] = o.cl2[i] + k * d3f(nn[j]) * c.sigma; o.lcl2[i] = Math.max(0, o.cl2[i] - k * d3f(nn[j]) * c.sigma); } });
          ph.rbar = c.bar;
        } else if (chart === 'xbar_s') {
          ids.forEach((i, j) => { if (nn[j] >= 2) { const c4 = c4f(nn[j]), c5 = c5f(nn[j]); o.stat2[i] = U.sd[i]; o.cl2[i] = c4 * c.sigma; o.ucl2[i] = (c4 + k * c5) * c.sigma; o.lcl2[i] = Math.max(0, (c4 - k * c5) * c.sigma); } });
          ph.sbar = c.bar;
        }
        if (chart === 'ewma') {
          const lam = par.lambda; let zprev = c.center, v = 0;
          ids.forEach((i, j) => { zprev = lam * st[j] + (1 - lam) * zprev; v = (1 - lam) ** 2 * v + lam * lam * c.sigma * c.sigma / nn[j]; o.ew[i] = zprev; o.ucl[i] = c.center + k * Math.sqrt(v); o.lcl[i] = c.center - k * Math.sqrt(v); });
        }
        if (chart === 'cusum') {
          let cpv = 0, cmv = 0, np = 0, nm = 0;
          ids.forEach((i, j) => {
            const s = (st[j] - c.center) / (c.sigma / Math.sqrt(nn[j]));
            cpv = Math.max(0, cpv + s - par.cusum_k); cmv = Math.max(0, cmv - s - par.cusum_k);
            np = cpv > 0 ? np + 1 : 0; nm = cmv > 0 ? nm + 1 : 0; o.cp[i] = cpv; o.cm[i] = cmv; o.np[i] = np; o.nm[i] = nm;
          });
        }
      } else if (chart === 'levey_jennings') {
        const c = par.lj_shared ? par.lj_shared : cs('sd', U, ids, inc, par);
        if (isna(c.sigma)) throw new Error('need at least two points to estimate the standard deviation');
        ids.forEach((i) => { o.cl[i] = c.center; o.sg[i] = c.sigma; o.zu[i] = c.sigma; o.ucl[i] = c.center + k * c.sigma; o.lcl[i] = c.center - k * c.sigma; });
        ph.center = c.center; ph.sigma = c.sigma;
        if (!isna(par.sigma)) ph.sigma_within = par.sigma;
        else { const mr = []; for (let i = 1; i < ids.length; i++) if (inc[i] && inc[i - 1]) mr.push(Math.abs(st[i] - st[i - 1])); ph.sigma_within = mr.length ? mean(mr) / d2f(2) : NA; }
      } else {
        const cnts = ids.map((i) => U.count[i]), sz = ids.map((i) => U.size[i]);
        const sel = (a) => a.filter((_, j) => inc[j]);
        if (chart === 'p' || chart === 'np') {
          const pbar = !isna(par.center) ? par.center : sum(sel(cnts)) / sum(sel(sz));
          ids.forEach((i, j) => {
            const sgm = Math.sqrt(pbar * (1 - pbar) / sz[j]); const cl = chart === 'p' ? pbar : sz[j] * pbar, s = chart === 'p' ? sgm : sz[j] * sgm;
            o.cl[i] = cl; o.sg[i] = s; o.zu[i] = s * k / 3; o.ucl[i] = chart === 'p' ? Math.min(1, cl + k * s) : Math.min(sz[j], cl + k * s); o.lcl[i] = Math.max(0, cl - k * s);
          });
          ph.center = pbar; ph.sigma = NA;
        } else if (chart === 'c') {
          const cbar = !isna(par.center) ? par.center : mean(sel(cnts)), s = Math.sqrt(cbar);
          ids.forEach((i) => { o.cl[i] = cbar; o.sg[i] = s; o.zu[i] = s * k / 3; o.ucl[i] = cbar + k * s; o.lcl[i] = Math.max(0, cbar - k * s); });
          ph.center = cbar; ph.sigma = s;
        } else {
          const ubar = !isna(par.center) ? par.center : sum(sel(cnts)) / sum(sel(sz));
          ids.forEach((i, j) => { const s = Math.sqrt(ubar / sz[j]); o.cl[i] = ubar; o.sg[i] = s; o.zu[i] = s * k / 3; o.ucl[i] = ubar + k * s; o.lcl[i] = Math.max(0, ubar - k * s); });
          ph.center = ubar; ph.sigma = NA;
        }
      }
      phases.push(ph);
    }
    o.phases = phases;
    return o;
  }

  function flags(chart, U, f, par) {
    const nu = U.stat.length; const res = { tests: {}, westgard: {}, secondary: fill(nu, false), signals: fill(nu, false) };
    for (let p = 0; p < U.phase_levels.length; p++) {
      const ids = []; for (let i = 0; i < nu; i++) if (U.phase[i] === p) ids.push(i);
      const series = ids.map((i) => U.stat[i]);
      if (['imr', 'xbar_r', 'xbar_s', 'p', 'np', 'c', 'u'].includes(chart) || (chart === 'levey_jennings' && par.tests.length)) {
        const z = ids.map((i) => { const v = (U.stat[i] - f.cl[i]) / f.zu[i]; return Number.isFinite(v) ? v : NA; });
        for (const t of par.tests) { if (!res.tests[t]) res.tests[t] = fill(nu, false); const fl = nelsonFlag(series, z, t); ids.forEach((i, j) => { res.tests[t][i] = fl[j]; }); }
      }
      if (chart === 'levey_jennings') {
        const z = ids.map((i) => { const v = (U.stat[i] - f.cl[i]) / f.sg[i]; return Number.isFinite(v) ? v : NA; });
        for (const r of par.westgard) { if (!res.westgard[r]) res.westgard[r] = fill(nu, false); const fl = westgardFlag(z, r); ids.forEach((i, j) => { res.westgard[r][i] = fl[j]; }); }
      }
      if (['imr', 'xbar_r', 'xbar_s'].includes(chart)) for (const i of ids) { const s2 = f.stat2[i]; res.secondary[i] = !isna(s2) && (s2 > f.ucl2[i] || s2 < f.lcl2[i]); }
      if (chart === 'ewma') for (const i of ids) res.signals[i] = !isna(f.ew[i]) && (f.ew[i] > f.ucl[i] || f.ew[i] < f.lcl[i]);
      if (chart === 'cusum') for (const i of ids) res.signals[i] = !isna(f.cp[i]) && (f.cp[i] > par.cusum_h || f.cm[i] > par.cusum_h);
    }
    return res;
  }

  function label(v) {
    if (colType(v) === 'continuous') return num(v).map((e) => (e == null ? null : e === Math.round(e) && Math.abs(e) < 1e15 ? e.toFixed(0) : String(Number(e.toPrecision(15)))));
    return chr(v);
  }
  const pts = (v) => { const out = []; v.forEach((b, i) => { if (b) out.push(i); }); return out; };
  const CHARTS = ['imr', 'xbar_r', 'xbar_s', 'levey_jennings', 'p', 'np', 'c', 'u', 'ewma', 'cusum'];

  R.ops.control_chart = (cols, args) => {
    const A = (nm) => args[nm];
    const nme = (nm) => { const v = A(nm); return v == null || v === '' ? null : String(v); };
    const ycol = nme('y'), sgcol = nme('subgroup'), phcol = nme('phase'), tmcol = nme('time'), sscol = nme('sample_size');
    if (ycol == null) throw new Error('y is required: the column to chart');
    for (const nm of [ycol, sgcol, phcol, tmcol, sscol]) if (nm != null && cols[nm] == null) throw new Error('unknown column: ' + nm);
    const chart = A('chart') == null ? (sgcol == null ? 'imr' : 'xbar_r') : A('chart');
    if (!CHARTS.includes(chart)) throw new Error(`unknown chart '${chart}'; use one of ${CHARTS.join(', ')}`);
    const attribute = ['p', 'np', 'c', 'u'].includes(chart);
    if (colType(cols[ycol]) !== 'continuous') throw new Error('y must be a numeric column: ' + ycol);
    if (sscol != null && colType(cols[sscol]) !== 'continuous') throw new Error('sample_size must be a numeric column: ' + sscol);
    const lim = A('limits');
    let k = numarg(A('sigma_mult')); if (isna(k)) k = 3;
    if (!(k > 0)) throw new Error('sigma_mult must be positive');
    let lambda = numarg(A('lambda')); if (isna(lambda)) lambda = 0.2;
    if (chart === 'ewma' && !(lambda > 0 && lambda <= 1)) throw new Error('lambda must be greater than 0 and at most 1');
    let ck = numarg(A('k')); if (isna(ck)) ck = 0.5;
    let ch = numarg(A('h')); if (isna(ch)) ch = 5;
    if (chart === 'cusum' && (!(ck >= 0) || !(ch > 0))) throw new Error('cusum needs k >= 0 and h > 0');
    let centerG = numarg(lim != null && typeof lim === 'object' ? lim.center : null); if (isna(centerG)) centerG = numarg(A('mean'));
    let sigmaG = numarg(lim != null && typeof lim === 'object' ? lim.sigma : null); if (isna(sigmaG)) sigmaG = numarg(A('sd'));
    if (!isna(sigmaG) && !(sigmaG > 0)) throw new Error('a given sigma must be positive');
    let tests = A('tests') == null ? (chart === 'levey_jennings' ? [] : [1]) : [].concat(A('tests')).map((v) => Math.trunc(Number(v)));
    if (tests.some((t) => !Number.isFinite(t) || t < 1 || t > 8)) throw new Error('tests must be numbers from 1 to 8');
    tests = [...new Set(tests)].sort((a, b) => a - b);
    let wg = A('westgard') == null ? WESTGARD : [].concat(A('westgard')).map(String);
    if (wg.some((r) => !WESTGARD.includes(r))) throw new Error('westgard rules are ' + WESTGARD.join(', '));
    wg = WESTGARD.filter((r) => wg.includes(r));
    const wantCap = A('capability') === true;
    let level = numarg(A('level')); if (isna(level)) level = 0.95;
    if (!(level > 0 && level < 1)) throw new Error('level must be between 0 and 1');

    // rows
    const yv = num(cols[ycol]).map((e) => (e == null ? NA : e)); const N = yv.length;
    const sgv = sgcol != null ? label(cols[sgcol]) : null, phv = phcol != null ? label(cols[phcol]) : null;
    const ssv = sscol != null ? num(cols[sscol]).map((e) => (e == null ? NA : e)) : null;
    const tmraw = tmcol != null ? cols[tmcol] : null;
    const tmNum = tmraw != null && colType(tmraw) === 'continuous';
    const tmv = tmraw == null ? null : tmNum ? num(tmraw) : chr(tmraw);
    const rid = [];
    for (let i = 0; i < N; i++) {
      let ok = !isna(yv[i]);
      if (sgv) ok = ok && sgv[i] != null && sgv[i] !== '';
      if (phv) ok = ok && phv[i] != null && phv[i] !== '';
      if (ssv) ok = ok && !isna(ssv[i]);
      if (ok) rid.push(i);
    }
    const nMissing = N - rid.length;
    if (rid.length < 2) throw new Error('fewer than 2 complete rows');
    if ((chart === 'xbar_r' || chart === 'xbar_s') && !sgv) throw new Error(chart + ' needs a subgroup column');
    if (chart === 'imr' && sgv && new Set(rid.map((i) => sgv[i])).size < rid.length) throw new Error('imr needs one row per subgroup value; use xbar_r or xbar_s for subgrouped data');
    if (chart === 'u' && !ssv) throw new Error('the u chart needs a sample_size column (the number of inspection units per row)');
    if ((chart === 'p' || chart === 'np') && !ssv && !sgv) throw new Error(`the ${chart} chart needs a sample_size column, or a subgroup column with 0/1 values in y`);
    const bySub = !!sgv && ['xbar_r', 'xbar_s', 'ewma', 'cusum', 'p', 'np', 'c', 'u'].includes(chart);
    let urows, ulabel;
    if (bySub) {
      const levs = [], at = new Map(); urows = [];
      for (const i of rid) { const key = sgv[i]; if (!at.has(key)) { at.set(key, levs.length); levs.push(key); urows.push([]); } urows[at.get(key)].push(i); }
      ulabel = levs;
    } else {
      urows = rid.map((i) => [i]);
      ulabel = sgv && (chart === 'imr' || chart === 'levey_jennings') ? rid.map((i) => sgv[i]) : rid.map((_, j) => String(j + 1));
    }
    const nu = urows.length;
    const U = { label: ulabel, rows: urows };
    U.n = urows.map((r) => r.length);
    U.mean = urows.map((r) => mean(r.map((i) => yv[i])));
    U.sd = urows.map((r) => (r.length >= 2 ? sd(r.map((i) => yv[i])) : NA));
    U.range = urows.map((r) => (r.length >= 2 ? Math.max(...r.map((i) => yv[i])) - Math.min(...r.map((i) => yv[i])) : NA));
    U.time = tmv ? urows.map((r) => tmv[r[0]]) : null;
    if (attribute) {
      U.count = urows.map((r) => sum(r.map((i) => yv[i])));
      U.size = ssv ? urows.map((r) => sum(r.map((i) => ssv[i]))) : urows.map((r) => r.length);
      if (U.count.some((v) => v < 0)) throw new Error('counts in y must not be negative');
      if (chart === 'p' || chart === 'np') {
        if (U.size.some((v) => v <= 0)) throw new Error('sample sizes must be positive');
        if (U.count.some((v, i) => v > U.size[i])) throw new Error('a count is larger than its sample size');
      }
      if (chart === 'u' && U.size.some((v) => v <= 0)) throw new Error('sample sizes must be positive');
      U.stat = chart === 'p' || chart === 'u' ? U.count.map((v, i) => v / U.size[i]) : U.count.slice();
      U.n = chart === 'p' || chart === 'np' || chart === 'u' ? U.size.slice() : fill(nu, 1);
    } else U.stat = chart === 'imr' || chart === 'levey_jennings' ? urows.map((r) => yv[r[0]]) : U.mean.slice();
    if (chart === 'imr' || chart === 'levey_jennings') U.n = fill(nu, 1);
    const phFirst = phv ? urows.map((r) => phv[r[0]]) : fill(nu, '');
    U.phase_levels = phv ? [...new Set(phFirst)] : [''];
    U.phase = phFirst.map((v) => U.phase_levels.indexOf(v));

    const par = { k, center: centerG, sigma: sigmaG, lambda, cusum_k: ck, cusum_h: ch, tests: attribute || ['imr', 'xbar_r', 'xbar_s', 'levey_jennings'].includes(chart) ? tests : [],
      westgard: chart === 'levey_jennings' ? wg : [], lj_shared: null, baseline_ids: null };
    if (chart === 'levey_jennings') {
      const bl = A('baseline');
      if (bl != null && typeof bl !== 'object') {
        if (typeof bl === 'number') {
          const nb = Math.trunc(bl); if (nb < 2) throw new Error('baseline needs at least 2 points'); if (nb > nu) throw new Error(`baseline asks for ${nb} points but the chart has ${nu}`);
          par.baseline_ids = Array.from({ length: nb }, (_, i) => i);
        } else {
          if (!U.phase_levels.includes(String(bl))) throw new Error('baseline phase not found: ' + bl);
          const pi = U.phase_levels.indexOf(String(bl)); par.baseline_ids = U.phase.map((p, i) => (p === pi ? i : -1)).filter((i) => i >= 0);
        }
      }
    }
    let excl = fill(nu, false), iterations = 0, f;
    for (;;) {
      if (chart === 'levey_jennings' && par.baseline_ids) {
        const b = par.baseline_ids; let binc = b.map((i) => !excl[i]); if (!binc.some(Boolean)) binc = b.map(() => true);
        const c = cs('sd', U, b, binc, par); par.lj_shared = { center: c.center, sigma: c.sigma };
      }
      f = fit(chart, U, excl, par);
      if (A('exclude_violations_from_limits') !== true || chart === 'ewma' || chart === 'cusum') break;
      const fl = flags(chart, U, f, par);
      let bad = chart === 'imr' ? fill(nu, false) : fl.secondary.slice();
      for (const key of Object.keys(fl.tests)) fl.tests[key].forEach((b, i) => { if (b) bad[i] = true; });
      for (const r of Object.keys(fl.westgard)) if (WESTGARD_TYPE[r] === 'reject') fl.westgard[r].forEach((b, i) => { if (b) bad[i] = true; });
      if (!bad.some((b, i) => b && !excl[i]) || iterations >= 25) break;
      excl = excl.map((e, i) => e || bad[i]); iterations += 1;
    }
    const fl = flags(chart, U, f, par);
    const testsOut = Object.keys(fl.tests).map((key) => ({ test: Number(key), label: NELSON_LABELS[key], points: pts(fl.tests[key]), count: fl.tests[key].filter(Boolean).length }));
    const westOut = WESTGARD.filter((r) => fl.westgard[r]).map((r) => ({ rule: r, type: WESTGARD_TYPE[r], label: WESTGARD_LABELS[r], points: pts(fl.westgard[r]), count: fl.westgard[r].filter(Boolean).length }));
    const zu = f.zu;
    const res = {
      chart, y: ycol, subgroup: sgcol, phase_col: phcol, n_rows: rid.length, n_missing: nMissing, n_points: nu, k,
      label: U.label, size: U.n, stat: chart === 'ewma' ? f.ew : U.stat, raw: U.stat, phase: U.phase,
      time: U.time ? (tmNum ? U.time.map((v) => (v == null ? NA : Number(v))) : U.time.map((v) => (v == null ? null : String(v)))) : null,
      time_col: tmcol, rows: urows.map((r) => r.slice()),
      center: f.cl, sigma_pt: f.sg, ucl: f.ucl, lcl: f.lcl,
      zone_unit: zu, uz1: f.cl.map((v, i) => v + zu[i]), uz2: f.cl.map((v, i) => v + 2 * zu[i]), lz1: f.cl.map((v, i) => v - zu[i]), lz2: f.cl.map((v, i) => v - 2 * zu[i]),
      tests: testsOut, tests_on: par.tests, excluded: pts(excl), exclude_iterations: iterations, constants: constantsTable(),
    };
    const ptOfRow = fill(N, 0); urows.forEach((r, j) => r.forEach((i) => { ptOfRow[i] = j; }));
    res.row_data = { id: rid.slice(), y: rid.map((i) => yv[i]), point: rid.map((i) => ptOfRow[i]) };
    if (['imr', 'xbar_r', 'xbar_s'].includes(chart)) {
      res.secondary = { kind: chart === 'imr' ? 'mr' : chart === 'xbar_r' ? 'r' : 's', label: chart === 'imr' ? 'Moving Range' : chart === 'xbar_r' ? 'Range' : 'Standard Deviation',
        stat: f.stat2, center: f.cl2, ucl: f.ucl2, lcl: f.lcl2, violations: pts(fl.secondary) };
    }
    if (chart === 'levey_jennings') res.westgard = westOut;
    if (chart === 'ewma') res.ewma = { lambda, L: k, signals: pts(fl.signals), z: f.ew };
    if (chart === 'cusum') res.cusum = { k: ck, h: ch, target_units: 'sigma', plus: f.cp, minus: f.cm, n_plus: f.np, n_minus: f.nm, signals: pts(fl.signals) };
    const phs = U.phase_levels.map((_, p) => {
      const ids = []; for (let i = 0; i < nu; i++) if (U.phase[i] === p) ids.push(i);
      const ph = f.phases[p]; const at = chart === 'ewma' ? ids[ids.length - 1] : ids[0]; ph.ucl = f.ucl[at]; ph.lcl = f.lcl[at]; ph.end = ids[ids.length - 1]; ph.balanced = new Set(ids.map((i) => U.n[i])).size === 1; return ph;
    });
    res.phases = phs;
    const last = phs[phs.length - 1];
    res.center_value = last.center; res.sigma_value = last.sigma;
    if (wantCap) {
      if (attribute) res.capability = { message: 'capability applies to measurement charts, not to p, np, c or u charts' };
      else {
        const cp = { lsl: numarg(A('lsl')), usl: numarg(A('usl')), target: numarg(A('target')), level };
        res.capability = { phases: U.phase_levels.map((name, p) => {
          const x = []; for (let i = 0; i < nu; i++) if (U.phase[i] === p) for (const r of urows[i]) x.push(yv[r]);
          return Object.assign({ phase: name }, capability(x, f.phases[p].sigma_within, cp));
        }) };
      }
    }
    return res;
  };
})(typeof StemleafR !== 'undefined' ? StemleafR : window.StemleafR);
