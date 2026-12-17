/* Stemleaf: the Linearity op in JavaScript, for saved documents (html=true) with no server behind them.
   Matches server/r/op_linearity.R item by item; server/r/compare.mjs linearity proves it against R. Weighted
   polynomial least squares (degree 1 to 3, weights 1 or 1/x^2) by Householder QR on the columns (x / max|x|)^j, the
   same steps as the R op; t tests of the nonlinear coefficients, the best model by the standard error of regression,
   deviation of the best polynomial from the line at each level against an allowable nonlinearity, pooled SD and CV,
   lack of fit from replicates, recovery with t intervals and the longest run of passing levels. A second op,
   linearity_lm_reference, exists for the harness only: R computes it with lm(y ~ poly(x, d, raw = TRUE), weights = w)
   and this file answers with the hand-written fit, so the comparison proves the QR against lm. */
(function (R) {
  'use strict';
  const { mean, sd } = R.stats;
  const { pt, qt, pf } = R.dist;

  const num = (v) => v.map((x) => (x == null ? null : typeof x === 'number' ? x : Number.isFinite(Number(x)) && String(x).trim() !== '' ? Number(x) : null));
  const chr = (v) => v.map((x) => (x == null ? null : String(x)));
  const sortedUnique = (a) => [...new Set(a)].sort((p, q) => (p < q ? -1 : p > q ? 1 : 0));
  const sortNum = (a) => a.slice().sort((p, q) => p - q);
  const nz = (v) => (v == null || Number.isNaN(v) ? null : v);

  /** Householder QR weighted least squares; null when rank deficient (as lin_wls in op_linearity.R). */
  function wls(xs, y, w, degree) {
    const n = y.length, p = degree + 1;
    const A = Array.from({ length: n }, () => new Array(p).fill(1));
    for (let j = 1; j < p; j++) for (let i = 0; i < n; i++) A[i][j] = A[i][j - 1] * xs[i];
    const b = new Array(n);
    for (let i = 0; i < n; i++) { const sw = Math.sqrt(w[i]); for (let j = 0; j < p; j++) A[i][j] *= sw; b[i] = y[i] * sw; }
    let b2 = 0; for (let i = 0; i < n; i++) b2 += b[i] * b[i];
    for (let k = 0; k < p; k++) {
      let nx = 0; for (let i = k; i < n; i++) nx += A[i][k] * A[i][k];
      nx = Math.sqrt(nx);
      if (!(nx > 0)) return null;
      const alpha = A[k][k] > 0 ? -nx : nx;
      const v = new Array(n).fill(0); for (let i = k; i < n; i++) v[i] = A[i][k];
      v[k] -= alpha;
      let vn = 0; for (let i = k; i < n; i++) vn += v[i] * v[i];
      vn = Math.sqrt(vn);
      if (vn > 0) {
        for (let i = k; i < n; i++) v[i] /= vn;
        for (let j = k; j < p; j++) { let s = 0; for (let i = k; i < n; i++) s += v[i] * A[i][j]; for (let i = k; i < n; i++) A[i][j] -= 2 * s * v[i]; }
        let s = 0; for (let i = k; i < n; i++) s += v[i] * b[i]; for (let i = k; i < n; i++) b[i] -= 2 * s * v[i];
      }
    }
    let dmin = Infinity, dmax = 0; for (let k = 0; k < p; k++) { const d = Math.abs(A[k][k]); if (d < dmin) dmin = d; if (d > dmax) dmax = d; }
    if (dmin < 1e-10 * dmax) return null;
    const beta = new Array(p).fill(0);
    for (let i = p - 1; i >= 0; i--) { let s = b[i]; for (let j = i + 1; j < p; j++) s -= A[i][j] * beta[j]; beta[i] = s / A[i][i]; }
    const Ri = Array.from({ length: p }, () => new Array(p).fill(0));
    for (let c = 0; c < p; c++) for (let i = p - 1; i >= 0; i--) { let s = i === c ? 1 : 0; for (let j = i + 1; j < p; j++) s -= A[i][j] * Ri[j][c]; Ri[i][c] = s / A[i][i]; }
    const dinv = new Array(p).fill(0);
    for (let a = 0; a < p; a++) { let s = 0; for (let k = 0; k < p; k++) s += Ri[a][k] * Ri[a][k]; dinv[a] = s; }
    let rss = 0; for (let i = p; i < n; i++) rss += b[i] * b[i];
    if (rss < 1e-20 * b2) rss = 0; // an exact fit: the remainder is rounding noise
    return { beta, dinv, rss, df: n - p, p };
  }
  // The standard error of an exact fit is rounding noise: at or below 1e-9 of the root mean square of the (weighted) responses
  // it counts as zero, so the lowest exact degree wins (as in R).
  function se0(se, y, w) { let q = 0; for (let i = 0; i < y.length; i++) q += w[i] * y[i] * y[i]; return se <= 1e-9 * Math.sqrt(q / y.length) ? 0 : se; }
  function evalPoly(beta, z) { let v = 0; for (let j = beta.length - 1; j >= 0; j--) v = v * z + beta[j]; return v; }

  const TERMS = ['Intercept', 'x', 'x^2', 'x^3'];
  function fitSummary(f, d, s) {
    const p = f.p, sigma = Math.sqrt(f.rss / f.df);
    const sp = new Array(p).fill(1); for (let j = 1; j < p; j++) sp[j] = sp[j - 1] * s;
    const terms = f.beta.map((bj, j) => {
      const est = bj / sp[j], se = sigma * Math.sqrt(f.dinv[j]) / sp[j];
      const t = se > 0 ? est / se : null;
      return { term: TERMS[j], estimate: est, std_error: se, t_ratio: t, prob_t: t == null ? null : 2 * pt(-Math.abs(t), f.df), nonlinear: j + 1 >= 3 };
    });
    return { degree: d, df: f.df, sse: f.rss, se_regression: sigma, terms };
  }

  /** Polynomial method re-evaluated on the consecutive levels ia..ib (lin_block_passes in op_linearity.R). */
  function blockPasses(x, y, w, lv, ia, ib, a) {
    const idx = []; for (let i = 0; i < x.length; i++) if (x[i] >= lv[ia] && x[i] <= lv[ib]) idx.push(i);
    const xb = idx.map((i) => x[i]), yb = idx.map((i) => y[i]), wb = idx.map((i) => w[i]);
    const lb = lv.slice(ia, ib + 1), Lb = lb.length, nb = yb.length;
    let sb = 0; for (const v of xb) if (Math.abs(v) > sb) sb = Math.abs(v);
    const zb = xb.map((v) => v / sb); const betas = [], ses = [];
    for (let d = 1; d <= a.max_degree; d++) {
      if (Lb < d + 2 || nb - (d + 1) < 1) continue;
      const f = wls(zb, yb, wb, d); if (!f) continue;
      betas.push(f.beta); ses.push(Math.sqrt(f.rss / f.df));
    }
    if (!betas.length) return false;
    for (let i = 0; i < ses.length; i++) ses[i] = se0(ses[i], yb, wb);
    let best = 0; for (let i = 0; i < betas.length; i++) if (ses[i] < ses[best] * (1 - 1e-12)) best = i;
    for (let k = 0; k < Lb; k++) {
      const ln = evalPoly(betas[0], lb[k] / sb), bs = evalPoly(betas[best], lb[k] / sb);
      if (Math.abs(bs - ln) > Math.max((a.allowable_pct / 100) * Math.abs(ln), a.allowable_abs)) return false;
    }
    return true;
  }
  function rangeSearch(x, y, w, lv, a) {
    const L = lv.length;
    for (let size = L; size >= Math.min(4, L); size--) {
      let bs = -1, bspan = -1;
      for (let st = 0; st + size <= L; st++) if (blockPasses(x, y, w, lv, st, st + size - 1, a)) { const sp = lv[st + size - 1] - lv[st]; if (sp > bspan) { bs = st; bspan = sp; } }
      if (bs >= 0) return { from: lv[bs], to: lv[bs + size - 1], n_levels: size, all: size === L };
    }
    return null;
  }

  function report(x0, y0, row0, yname, xname, level, nRows, a) {
    const keep = x0.map((v, i) => v != null && y0[i] != null);
    const x = x0.filter((_, i) => keep[i]), y = y0.filter((_, i) => keep[i]), row = row0.filter((_, i) => keep[i]);
    const n = y.length; const lv = sortNum([...new Set(x)]); const L = lv.length;
    const rep = { y: yname, x: xname, level, n_rows: nRows, n, n_levels: L };
    if (n < 4 || L < 3) { rep.message = `needs at least 3 distinct assigned levels and 4 complete rows (found ${L} levels, ${n} rows)`; return rep; }
    if (a.weighted && x.some((v) => v <= 0)) { rep.message = '1/x^2 weights need every assigned value above 0'; return rep; }
    let s = 0; for (const v of x) if (Math.abs(v) > s) s = Math.abs(v);
    const w = a.weighted ? x.map((v) => 1 / (v * v)) : x.map(() => 1);
    const xs = x.map((v) => v / s);
    const fits = [], raw = [];
    for (let d = 1; d <= a.max_degree; d++) {
      if (L < d + 2 || n - (d + 1) < 1) continue;
      const f = wls(xs, y, w, d); if (!f) continue;
      raw.push(f); fits.push(fitSummary(f, d, s));
    }
    if (!fits.length || fits[0].degree !== 1) { rep.message = 'the straight-line fit is singular'; return rep; }
    let peSs = 0;
    for (let k = 0; k < L; k++) {
      const yk = y.filter((_, i) => x[i] === lv[k]); const wk = a.weighted ? 1 / (lv[k] * lv[k]) : 1; const m = mean(yk);
      let q = 0; for (const v of yk) q += (v - m) * (v - m); peSs += wk * q;
    }
    const peDf = n - L;
    let best = 0;
    for (let i = 0; i < fits.length; i++) if (se0(fits[i].se_regression, y, w) < se0(fits[best].se_regression, y, w) * (1 - 1e-12)) best = i;
    const nonlinP = [];
    fits.forEach((ft) => {
      const lofDf = ft.df - peDf, lofSs = ft.sse - peSs;
      const lof = { df: lofDf, ss: lofSs, pe_df: peDf, pe_ss: peSs, ms: null, f_ratio: null, prob_f: null };
      if (peDf > 0 && lofDf > 0 && peSs > 0) { const fr = (lofSs / lofDf) / (peSs / peDf); lof.ms = lofSs / lofDf; lof.f_ratio = fr; lof.prob_f = pf(fr, lofDf, peDf, false); }
      ft.lack_of_fit = lof;
      if (ft.degree >= 2) for (const tm of ft.terms) if (tm.nonlinear && tm.prob_t != null) nonlinP.push(tm.prob_t);
    });
    const nonlinearSignificant = nonlinP.some((p) => p < a.alpha);
    const grid = Array.from({ length: 60 }, (_, i) => lv[0] + ((lv[L - 1] - lv[0]) * i) / 59);
    fits.forEach((ft, i) => {
      const bt = raw[i].beta;
      ft.grid_y = grid.map((g) => evalPoly(bt, g / s)); ft.fitted_levels = lv.map((g) => evalPoly(bt, g / s)); ft.best = i === best;
    });
    const lineLv = fits[0].fitted_levels, bestLv = fits[best].fitted_levels;
    const levels = [], pass = new Array(L).fill(false);
    for (let k = 0; k < L; k++) {
      const yk = y.filter((_, i) => x[i] === lv[k]); const nk = yk.length, mk = mean(yk), sk = nk > 1 ? sd(yk) : null;
      const dev = bestLv[k] - lineLv[k];
      const allow = Math.max((a.allowable_pct / 100) * Math.abs(lineLv[k]), a.allowable_abs);
      pass[k] = Math.abs(dev) <= allow;
      let rec = null, rlo = null, rhi = null;
      if (lv[k] !== 0) {
        rec = (100 * mk) / lv[k];
        if (nk > 1) { const half = (qt(1 - a.alpha / 2, nk - 1) * sk) / Math.sqrt(nk); const u = (100 * (mk - half)) / lv[k], v = (100 * (mk + half)) / lv[k]; rlo = Math.min(u, v); rhi = Math.max(u, v); }
      }
      const cv = nk > 1 && mk !== 0 ? (100 * sk) / Math.abs(mk) : null;
      levels.push({ x: lv[k], n: nk, mean: mk, sd: sk, cv, cv_exceeds: cv == null || a.goal_cv == null ? null : cv > a.goal_cv,
        line: lineLv[k], best: bestLv[k], deviation: dev, deviation_pct: lineLv[k] !== 0 ? (100 * dev) / Math.abs(lineLv[k]) : null,
        allowable: allow, pass: pass[k], recovery: rec, recovery_lower: rlo, recovery_upper: rhi, recovery_includes_100: rlo == null ? null : (rlo <= 100 && rhi >= 100) });
    }
    const linRange = rangeSearch(x, y, w, lv, a);
    let rd = 0, rssSd = 0, cd = 0, css = 0;
    for (let k = 0; k < L; k++) {
      const yk = y.filter((_, i) => x[i] === lv[k]); const nk = yk.length;
      if (nk > 1) { const dfk = nk - 1, sk = sd(yk); rd += dfk; rssSd += dfk * sk * sk; const mk = mean(yk); if (mk !== 0) { cd += dfk; css += dfk * (sk / mk) ** 2; } }
    }
    let repeat = null;
    if (rd > 0) { const pcv = cd > 0 ? 100 * Math.sqrt(css / cd) : null; repeat = { df: rd, pooled_sd: Math.sqrt(rssSd / rd), pooled_cv: pcv, goal_cv: a.goal_cv, exceeds_goal: a.goal_cv == null || pcv == null ? null : pcv > a.goal_cv }; }
    const residLine = x.map((g, i) => y[i] - evalPoly(raw[0].beta, g / s)), residBest = x.map((g, i) => y[i] - evalPoly(raw[best].beta, g / s));
    rep.weighted = a.weighted;
    rep.points = { x, y, row, resid_line: residLine, resid_best: residBest };
    rep.grid = grid; rep.fits = fits; rep.best_degree = fits[best].degree; rep.nonlinear_significant = nonlinearSignificant; rep.levels = levels;
    rep.verdict = { linear: pass.every(Boolean), n_fail: pass.filter((p) => !p).length, failing: lv.filter((_, k) => !pass[k]), allowable_pct: a.allowable_pct, allowable_abs: a.allowable_abs };
    rep.range = linRange; rep.repeatability = repeat;
    rep.notes = L < 5 ? ['fewer than 5 levels: a linearity study usually uses five or more'] : [];
    return rep;
  }

  function parseArgs(args) {
    const n1 = (v, d) => (v == null ? d : Number(v));
    const a = { weighted: args.weighted === true, allowable_pct: n1(args.allowable_pct, 5), allowable_abs: n1(args.allowable_abs, 0),
      goal_cv: args.goal_cv == null ? null : Number(args.goal_cv), alpha: n1(args.alpha, 0.05), max_degree: Math.trunc(n1(args.max_degree, 3)) };
    if (!Number.isFinite(a.alpha) || a.alpha <= 0 || a.alpha >= 1) throw new Error('alpha must be between 0 and 1');
    if (!Number.isFinite(a.allowable_pct) || a.allowable_pct < 0 || a.allowable_pct > 100) throw new Error('allowable_pct must be between 0 and 100');
    if (!Number.isFinite(a.allowable_abs) || a.allowable_abs < 0) throw new Error('allowable_abs must be 0 or more');
    if (a.goal_cv != null && (!Number.isFinite(a.goal_cv) || a.goal_cv <= 0)) throw new Error('goal_cv must be positive');
    if (![1, 2, 3].includes(a.max_degree)) throw new Error('max_degree must be 1, 2 or 3');
    return a;
  }

  R.ops.linearity = (cols, args) => {
    const a = parseArgs(args);
    const xn = args.x, yn = args.y; const by = args.by == null || args.by === '' ? null : args.by;
    const x = num(cols[xn]), y = num(cols[yn]); const row = x.map((_, i) => i);
    const g = by == null ? null : chr(cols[by]);
    const levelsBy = by == null ? [null] : sortedUnique(g.filter((v) => v != null && v !== ''));
    if (by != null && !levelsBy.length) throw new Error(`'${by}' has no non-missing levels`);
    const reports = [];
    for (const lv of levelsBy) {
      const sel = by == null ? x.map(() => true) : g.map((v) => v != null && v === lv);
      const f = (arr) => arr.filter((_, i) => sel[i]);
      reports.push(report(f(x), f(y), f(row), yn, xn, lv, sel.filter(Boolean).length, a));
    }
    const good = reports.filter((r) => r.message == null);
    if (!good.length) throw new Error(reports[0].message);
    return { kind: 'linearity', x: xn, y: yn, by, weighted: a.weighted, allowable_pct: a.allowable_pct, allowable_abs: a.allowable_abs, goal_cv: a.goal_cv,
      alpha: a.alpha, level: 1 - a.alpha, max_degree: a.max_degree, reports, n: good[0].n, best_degree: good[0].best_degree, linear: good[0].verdict.linear };
  };

  // Harness only: the fit summaries in the shape of op_linearity_lm_reference (R answers with lm).
  R.ops.linearity_lm_reference = (cols, args) => {
    const a = parseArgs(args);
    const x0 = num(cols[args.x]), y0 = num(cols[args.y]); const keep = x0.map((v, i) => v != null && y0[i] != null);
    const x = x0.filter((_, i) => keep[i]), y = y0.filter((_, i) => keep[i]); const n = y.length, L = new Set(x).size;
    const w = a.weighted ? x.map((v) => 1 / (v * v)) : x.map(() => 1);
    let s = 0; for (const v of x) if (Math.abs(v) > s) s = Math.abs(v);
    const xs = x.map((v) => v / s); const out = [];
    for (let d = 1; d <= a.max_degree; d++) {
      if (L < d + 2 || n - (d + 1) < 1) continue;
      const f = wls(xs, y, w, d); if (!f) continue; const ft = fitSummary(f, d, s);
      out.push({ degree: d, df: ft.df, sse: ft.sse, se_regression: ft.se_regression, estimate: ft.terms.map((t) => t.estimate), std_error: ft.terms.map((t) => t.std_error),
        t_ratio: ft.terms.map((t) => nz(t.t_ratio)), prob_t: ft.terms.map((t) => nz(t.prob_t)), fitted: xs.map((z) => evalPoly(f.beta, z)) });
    }
    return { kind: 'linearity_lm_reference', fits: out };
  };
})(typeof StemleafR !== 'undefined' ? StemleafR : window.StemleafR);
