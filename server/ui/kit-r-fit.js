/* Stemleaf: the Y by X R ops in JavaScript, for saved documents (html=true) with no server behind them.
   Matches server/r/ops.R (op_bivariate, op_oneway, op_contingency, fit_tables) and server/r/op_fit_extra.R item by
   item; server/r/compare.mjs fit proves it against R. Ported numerics: least squares with confidence and prediction
   bands, Lack of Fit, R's %g coefficient formatting, Welch's t, Tukey HSD through R's ptukey.c and qtukey.c
   (Gauss-Legendre quadrature and the secant iteration, so the quantile stops where R's does), Student's t pairs with
   connecting letters, Brown-Forsythe, Levene, Bartlett, the F test, Welch's ANOVA, rank sums with the
   Kruskal-Wallis test, R's density() (bw.nrd0, linear binning, FFT convolution, linear interpolation), the Pearson and
   likelihood-ratio chi-squares, Fisher's exact test with R's conditional MLE odds ratio and its interval (including
   R's zeroin root finder, since R's numbers are only as exact as that iteration), the sample odds ratio and relative
   risks. The smoothing spline (smooth.spline) is not ported: that fit comes back as an error item, which the frame
   shows as a message. */
(function (R) {
  'use strict';
  const { mean, sd, variance, rankAverage, boxStats, colType } = R.stats;
  const { pt, qt, pf, pnorm, qnorm, pchisq, lgamma, dnorm } = R.dist;
  R.algo = R.algo || {};
  const EPS = 2.220446049250313e-16;

  const num = (v) => v.map((x) => (x == null ? null : typeof x === 'number' ? x : Number.isFinite(Number(x)) && String(x).trim() !== '' ? Number(x) : null));
  const chr = (v) => v.map((x) => (x == null ? null : String(x)));
  const sum = (a) => a.reduce((s, v) => s + v, 0);
  // Factor levels: numeric order when every level looks like a number (1, 2, 10), else C collation (r/ops.R fit_levels).
  const NUM_LEVEL = /^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/;
  const sortedLevels = (vals) => { const u = [...new Set(vals)]; return u.length && u.every((v) => NUM_LEVEL.test(v)) ? u.sort((a, b) => Number(a) - Number(b)) : u.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)); };
  const seq = (from, to, len) => Array.from({ length: len }, (_, i) => (len === 1 ? from : from + ((to - from) * i) / (len - 1)));
  const median = (a) => { const s = a.slice().sort((x, y) => x - y); const n = s.length; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; };
  function quantile7(a, p) { const s = a.slice().sort((x, y) => x - y); const n = s.length; const h = (n - 1) * p; const lo = Math.floor(h); return lo + 1 < n ? s[lo] + (h - lo) * (s[lo + 1] - s[lo]) : s[lo]; }

  // ---------- C printf %.Pg, as formatC(v, digits = P, format = "g") ----------
  // JavaScript's toFixed and toExponential round an exact binary tie up; C rounds it to even. Ties only exist where the digits after
  // the cut are exactly 5 and then zeros, which the 100-digit exact expansion shows.
  function roundedFixed(a, d) {
    const s = a.toFixed(d); if (a >= 1e21) return s;
    const full = a.toFixed(100), dot = full.indexOf('.'), ip = full.slice(0, dot), frac = full.slice(dot + 1);
    if (frac[d] !== '5' || /[1-9]/.test(frac.slice(d + 1))) return s;
    const last = d > 0 ? frac[d - 1] : ip[ip.length - 1];
    return Number(last) % 2 === 0 ? (d > 0 ? ip + '.' + frac.slice(0, d) : ip) : s;
  }
  function roundedExp(a, d) {
    const s = a.toExponential(d); const full = a.toExponential(100), ei = full.indexOf('e');
    const digs = full.slice(0, ei).replace('.', '');
    if (digs[d + 1] !== '5' || /[1-9]/.test(digs.slice(d + 2))) return s;
    if (Number(digs[d]) % 2 !== 0) return s;
    return digs[0] + (d > 0 ? '.' + digs.slice(1, d + 1) : '') + full.slice(ei);
  }
  function fmtG(v, P = 7) {
    if (!Number.isFinite(v)) return String(v);
    if (v === 0) return '0';
    if (P < 1) P = 1;
    const neg = v < 0; const a = Math.abs(v);
    const es = roundedExp(a, P - 1); const e = Number(es.slice(es.indexOf('e') + 1)); // exponent after rounding, as C decides fixed or exponent style
    let s;
    if (e < -4 || e >= P) { let mant = es.slice(0, es.indexOf('e')); mant = mant.includes('.') ? mant.replace(/0+$/, '').replace(/\.$/, '') : mant; s = `${mant}e${e < 0 ? '-' : '+'}${String(Math.abs(e)).padStart(2, '0')}`; }
    else { s = roundedFixed(a, P - 1 - e); if (s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, ''); }
    return (neg ? '-' : '') + s;
  }

  // ---------- least squares ----------
  function inverse(A) { // Gauss-Jordan with partial pivoting
    const n = A.length; const M = A.map((r, i) => [...r, ...Array.from({ length: n }, (_, j) => (i === j ? 1 : 0))]);
    for (let c = 0; c < n; c++) { let piv = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r; if (Math.abs(M[piv][c]) === 0) return null; [M[c], M[piv]] = [M[piv], M[c]]; const d = M[c][c]; for (let j = 0; j < 2 * n; j++) M[c][j] /= d; for (let r = 0; r < n; r++) if (r !== c) { const f = M[r][c]; if (f) for (let j = 0; j < 2 * n; j++) M[r][j] -= f * M[c][j]; } }
    return M.map((r) => r.slice(n));
  }
  /** lm with design rows X (n x p, first column 1): coefficients, (X'X)^-1, fitted, residual SS, sigma, df. */
  function lmFit(X, y) {
    const n = X.length, p = X[0].length;
    const XtX = Array.from({ length: p }, (_, a) => Array.from({ length: p }, (_, b) => { let s = 0; for (let i = 0; i < n; i++) s += X[i][a] * X[i][b]; return s; }));
    const Xty = Array.from({ length: p }, (_, a) => { let s = 0; for (let i = 0; i < n; i++) s += X[i][a] * y[i]; return s; });
    const inv = inverse(XtX); if (!inv) return null;
    const beta = inv.map((r) => r.reduce((s, v, j) => s + v * Xty[j], 0));
    const fitted = X.map((r) => r.reduce((s, v, j) => s + v * beta[j], 0));
    let rss = 0; for (let i = 0; i < n; i++) rss += (y[i] - fitted[i]) ** 2;
    const df = n - p; const sigma = Math.sqrt(rss / df);
    const colRms = Array.from({ length: p }, (_, a) => { let s = 0; for (let i = 0; i < n; i++) s += X[i][a] * X[i][a]; return Math.sqrt(s / n); });
    return { beta, inv, fitted, rss, df, sigma, n, p, colRms };
  }
  /** An estimate that is zero to rounding is exactly 0: |estimate| times the root mean square of its design column is at most 1e-12 times the
   *  root mean square of the response (a relative floor, the same as fit_snap in r/ops.R). One boolean per coefficient. */
  function fitSnap(fit, y) {
    let s = 0; for (let i = 0; i < y.length; i++) s += y[i] * y[i]; const ysc = Math.sqrt(s / y.length);
    return fit.beta.map((b, j) => Math.abs(b) * fit.colRms[j] <= 1e-12 * ysc);
  }
  const seOf = (fit) => fit.beta.map((_, j) => fit.sigma * Math.sqrt(fit.inv[j][j]));
  function predictRow(fit, x0) { const h = x0.reduce((s, v, j) => s + v * x0.reduce((t, w, k) => t + w * fit.inv[j][k], 0), 0); return { fit: x0.reduce((s, v, j) => s + v * fit.beta[j], 0), lev: h }; }
  /** fit_tables from common.R: Summary of Fit, Analysis of Variance, Parameter Estimates (terms named by the caller). */
  function fitTables(fit, y, terms, modelLabel = 'Model') {
    const n = y.length; const my = mean(y); let tss = 0; for (const v of y) tss += (v - my) ** 2;
    const modelDf = fit.p - 1, modelSs = tss - fit.rss, errDf = fit.df, errSs = fit.rss;
    const modelMs = modelSs / modelDf, errMs = errSs / errDf, f = modelMs / errMs;
    const se = seOf(fit);
    const out = {
      summary_of_fit: { rsquare: 1 - errSs / tss, rsquare_adj: 1 - (errSs / errDf) / (tss / (n - 1)), rmse: fit.sigma, mean_response: my, observations: n },
      anova: [{ source: modelLabel, df: modelDf, ss: modelSs, ms: modelMs, f_ratio: f, prob_f: pf(f, modelDf, errDf, false) }, { source: 'Error', df: errDf, ss: errSs, ms: errMs }, { source: 'C. Total', df: modelDf + errDf, ss: modelSs + errSs }],
      parameter_estimates: fit.beta.map((b, i) => { const t = b / se[i]; return { term: terms[i], estimate: b, std_error: se[i], t_ratio: t, prob_t: 2 * pt(-Math.abs(t), errDf) }; }),
    };
    const sn = fitSnap(fit, y);
    if (sn.some((v) => v)) {
      out.parameter_estimates = out.parameter_estimates.map((p, i) => (sn[i] ? { ...p, estimate: 0, ...(Number.isFinite(p.t_ratio) ? { t_ratio: 0, prob_t: 1 } : {}) } : p));
      if (sn.length > 1 && sn.slice(1).every((v) => v)) { out.summary_of_fit.rsquare = 0; out.anova[0].ss = 0; out.anova[0].ms = 0; out.anova[0].f_ratio = 0; out.anova[0].prob_f = 1; }
    }
    // Degenerate cases are explicit and identical to fit_tables in r/ops.R: no error df, or no variation beyond rounding.
    const flat = n < 2 || !Number.isFinite(tss) || tss <= 1e-24 * n * Math.max(1, my * my);
    if (flat) { out.summary_of_fit.rsquare = null; out.summary_of_fit.rsquare_adj = null; out.anova[0].f_ratio = null; out.anova[0].prob_f = null; out.parameter_estimates = out.parameter_estimates.map((p) => ({ ...p, std_error: null, t_ratio: null, prob_t: null })); }
    const perfect = errDf > 0 && errSs <= 1e-20 * tss && !flat;
    if (errDf <= 0 || perfect) {
      out.summary_of_fit.rsquare_adj = null; out.summary_of_fit.rmse = null; out.anova[0].f_ratio = null; out.anova[0].prob_f = null; out.anova[1].ms = null;
      out.parameter_estimates = out.parameter_estimates.map((p) => ({ ...p, std_error: null, t_ratio: null, prob_t: null }));
    }
    return out;
  }
  function cor(x, y) { const n = x.length, mx = mean(x), my = mean(y); let sxy = 0, sxx = 0, syy = 0; for (let i = 0; i < n; i++) { const a = x[i] - mx, b = y[i] - my; sxy += a * b; sxx += a * a; syy += b * b; } return sxy / Math.sqrt(sxx * syy); }
  function cov(x, y) { const n = x.length, mx = mean(x), my = mean(y); let s = 0; for (let i = 0; i < n; i++) s += (x[i] - mx) * (y[i] - my); return s / (n - 1); }

  // ---------- bivariate (ops.R op_bivariate + op_fit_extra.R fit_one_degree) ----------
  function bivariate(cols, args) {
    let x = num(cols[args.x] || []), y = num(cols[args.y] || []);
    if (args.log_x === true) x = x.map((v) => (v != null && v > 0 ? Math.log10(v) : null));
    if (args.log_y === true) y = y.map((v) => (v != null && v > 0 ? Math.log10(v) : null));
    const xs = [], ys = []; for (let i = 0; i < x.length; i++) if (x[i] != null && y[i] != null) { xs.push(x[i]); ys.push(y[i]); }
    const n = xs.length; if (n < 3) return { error: 'fewer than 3 complete pairs' };
    const degree = args.degree == null ? 1 : Math.trunc(Number(args.degree));
    // Degree 1 is fit on raw x, as R does (its parameter table is reported as is). Higher degrees are fit in the
    // centered basis for conditioning: fitted values, bands and the anova do not depend on the parameterization, and
    // fit_one_degree below replaces the parameter table with the centered polynomial anyway.
    const m = mean(xs); const row = degree === 1 ? (v) => [1, v] : (v) => { const r = [1]; for (let d = 1; d <= degree; d++) r.push(Math.pow(v - m, d)); return r; };
    const fit = lmFit(xs.map(row), ys); if (!fit) return { error: 'singular fit' };
    const grid = seq(Math.min(...xs), Math.max(...xs), 60); const tq = qt(0.975, fit.df);
    const pr = grid.map((g) => predictRow(fit, row(g)));
    const co = fit.beta.slice(); fitSnap(fit, ys).forEach((v, j) => { if (v) co[j] = 0; }); // estimates that are zero to rounding print as 0
    const ft = fitTables(fit, ys, ['(Intercept)', 'x'], 'Model');
    const eq = degree === 1 ? `${args.y} = ${fmtG(co[0])} ${co[1] < 0 ? '-' : '+'} ${fmtG(Math.abs(co[1]))}*${args.x}` : 'Polynomial Fit';
    return {
      kind: 'bivariate', x: args.x, y: args.y, n, degree, correlation: cor(xs, ys), points: { x: xs, y: ys },
      fit: { coefficients: co, equation: eq, grid, fitted: pr.map((p) => p.fit), ci_lower: pr.map((p) => p.fit - tq * fit.sigma * Math.sqrt(p.lev)), ci_upper: pr.map((p) => p.fit + tq * fit.sigma * Math.sqrt(p.lev)),
        pi_lower: pr.map((p) => p.fit - tq * fit.sigma * Math.sqrt(1 + p.lev)), pi_upper: pr.map((p) => p.fit + tq * fit.sigma * Math.sqrt(1 + p.lev)), ...ft },
      _fit: fit, _m: m, _xs: xs, _ys: ys,
    };
  }
  function fitEquation(yLabel, co, termLabels) { let s = fmtG(co[0]); termLabels.forEach((t, i) => { const b = co[i + 1]; s += `${b < 0 ? ' - ' : ' + '}${fmtG(Math.abs(b))}*${t}`; }); return `${yLabel} = ${s}`; }
  function lackOfFit(x, y, errSs, errDf, ctotalSs) {
    const groups = new Map(); x.forEach((v, i) => { if (!groups.has(v)) groups.set(v, []); groups.get(v).push(y[i]); });
    const reps = [...groups.values()].filter((g) => g.length > 1); if (!reps.length) return null;
    const peDf = reps.reduce((s, g) => s + g.length - 1, 0); const peSs = reps.reduce((s, g) => { const mg = mean(g); return s + g.reduce((t, v) => t + (v - mg) ** 2, 0); }, 0);
    const lofDf = errDf - peDf; if (lofDf <= 0 || peDf <= 0) return null;
    const lofSs = errSs - peSs; const f = peSs > 0 ? (lofSs / lofDf) / (peSs / peDf) : null;
    return { rows: [{ source: 'Lack Of Fit', df: lofDf, ss: lofSs, ms: lofSs / lofDf, f_ratio: f, prob_f: f == null ? null : pf(f, lofDf, peDf, false) }, { source: 'Pure Error', df: peDf, ss: peSs, ms: peSs / peDf }, { source: 'Total Error', df: errDf, ss: errSs }], max_rsq: 1 - peSs / ctotalSs };
  }
  function fitOneDegree(cols, args) {
    const res = bivariate(cols, args); if (res.error) return res;
    const { _fit: fit, _m: m, _xs: x, _ys: y } = res; delete res._fit; delete res._m; delete res._xs; delete res._ys;
    const degree = res.degree;
    const xLabel = args.log_x === true ? `Log10(${args.x})` : args.x, yLabel = args.log_y === true ? `Log10(${args.y})` : args.y;
    if (degree >= 2) {
      // The centered polynomial: Intercept, x, (x-65.3)^2 ... refit in that exact basis for the parameter table
      const rowc = (v) => { const r = [1, v]; for (let d = 2; d <= degree; d++) r.push(Math.pow(v - m, d)); return r; };
      const fc = lmFit(x.map(rowc), y); const se = seOf(fc);
      const center = `${m < 0 ? '+' : '-'}${fmtG(Math.abs(m))}`;
      const labels = ['Intercept', xLabel, ...Array.from({ length: degree - 1 }, (_, i) => `(${xLabel}${center})^${i + 2}`)];
      res.fit.coefficients = fc.beta.slice(); res.fit.center = m;
      res.fit.parameter_estimates = fc.beta.map((b, i) => { const t = b / se[i]; return { term: labels[i], estimate: b, std_error: se[i], t_ratio: t, prob_t: 2 * pt(-Math.abs(t), fc.df) }; });
      res.fit.equation = fitEquation(yLabel, fc.beta, labels.slice(1));
    } else {
      res.fit.parameter_estimates[0].term = 'Intercept'; res.fit.parameter_estimates[1].term = xLabel;
      res.fit.equation = fitEquation(yLabel, res.fit.coefficients, [xLabel]);
    }
    const err = res.fit.anova[1], ctotal = res.fit.anova[2];
    res.fit.lack_of_fit = lackOfFit(x, y, err.ss, err.df, ctotal.ss);
    const n = res.n, sdY = Math.sqrt(ctotal.ss / (n - 1));
    res.fit_mean = { mean: mean(y), std_dev: sdY, std_error: sdY / Math.sqrt(n), sse: ctotal.ss };
    res.x_label = xLabel; res.y_label = yLabel;
    return res;
  }
  const FIT_IDS = ['fit_mean', 'fit_line', 'poly2', 'poly3', 'spline', 'orthogonal'], FIT_POLY_DEGREE = { fit_line: 1, poly2: 2, poly3: 3 };
  function demingSlope(x, y) { const sxx = variance(x), syy = variance(y), sxy = cov(x, y); return (syy - sxx + Math.sqrt((syy - sxx) ** 2 + 4 * sxy * sxy)) / (2 * sxy); }
  function fitOrthogonal(x, y) {
    const n = x.length, b = demingSlope(x, y), a = mean(y) - b * mean(x);
    const jk = x.map((_, i) => demingSlope(x.filter((_, j) => j !== i), y.filter((_, j) => j !== i)));
    const se = sd(jk.map((v) => n * b - (n - 1) * v)) / Math.sqrt(n), tq = qt(0.975, n - 2);
    const grid = seq(Math.min(...x), Math.max(...x), 60);
    return { id: 'orthogonal', name: 'Orthogonal Fit Ratio = 1', ratio: 1, mean_x: mean(x), mean_y: mean(y), sd_x: sd(x), sd_y: sd(y), correlation: cor(x, y), intercept: a, slope: b, slope_lower: b - tq * se, slope_upper: b + tq * se, alpha: 0.05, grid, fitted: grid.map((g) => a + b * g) };
  }
  R.ops.fit_bivariate = (cols, argsIn) => {
    const args = { ...argsIn }; const ids = [].concat(args.fits || []).map(String).filter((i) => FIT_IDS.includes(i));
    const primary = args.degree == null ? 1 : Math.trunc(Number(args.degree)); args.degree = primary;
    const res = fitOneDegree(cols, args); if (res.error) return res;
    const x = res.points.x, y = res.points.y; const fits = [];
    for (const id of ids) {
      if (id === 'fit_mean') { const n = y.length, s = sd(y), my = mean(y); fits.push({ id, name: 'Fit Mean', mean: my, std_dev: s, std_error: s / Math.sqrt(n), sse: y.reduce((t, v) => t + (v - my) ** 2, 0) }); }
      else if (id in FIT_POLY_DEGREE) { const d = FIT_POLY_DEGREE[id]; const o = d === primary ? res.fit : fitOneDegree(cols, { ...args, degree: d }).fit; fits.push({ id, name: d === 1 ? 'Linear Fit' : `Polynomial Fit Degree=${d}`, degree: d, ...o }); }
      else if (id === 'spline') fits.push({ id: 'spline', name: 'Smoothing Spline Fit', error: new Set(x).size < 4 ? 'needs at least 4 distinct X values' : 'not available in a saved document; ask Claude for a new view with this option' });
      else if (id === 'orthogonal') fits.push(fitOrthogonal(x, y));
    }
    res.fits = fits;
    res.ellipses = [].concat(args.ellipses || []).map(Number).map((p) => { const r = cor(x, y), n = x.length, t = r * Math.sqrt((n - 2) / (1 - r * r)); return { p, mean_x: mean(x), mean_y: mean(y), sd_x: sd(x), sd_y: sd(y), correlation: r, signif_prob: 2 * pt(-Math.abs(t), n - 2), number: n }; });
    if (args.nonpar === true) { const sp = R.algo.spearman ? R.algo.spearman(x, y) : null, kd = R.algo.kendall ? R.algo.kendall(x, y) : null; res.nonpar = { spearman: { rho: sp ? sp.rho : null, p: sp ? sp.p : null }, kendall: { tau: kd ? kd.tau : null, p: kd ? kd.p : null } }; }
    return res;
  };

  // ---------- Tukey's studentized range: R's ptukey.c and qtukey.c ----------
  function wprob(w, rr, cc) {
    const nleg = 12, ihalf = 6, C1 = -30, C2 = -50, C3 = 60, bb = 8, wlar = 3, wincr1 = 2, wincr2 = 3;
    const xleg = [0.981560634246719250690549090149, 0.904117256370474856678465866119, 0.769902674194304687036893833213, 0.587317954286617447296702418941, 0.367831498998180193752691536644, 0.125233408511468915472441369464];
    const aleg = [0.047175336386511827194615961485, 0.106939325995318430960254718194, 0.160078328543346226334652529543, 0.203167426723065921749064455810, 0.233492536538354808760849898925, 0.249147045813402785000562436043];
    const qsqz = w * 0.5; if (qsqz >= bb) return 1;
    let prW = 2 * pnorm(qsqz) - 1; prW = prW >= Math.exp(C2 / cc) ? Math.pow(prW, cc) : 0;
    const wincr = w > wlar ? wincr1 : wincr2;
    let blb = qsqz; const binc = (bb - qsqz) / wincr; let bub = blb + binc; let einsum = 0; const cc1 = cc - 1;
    for (let wi = 1; wi <= wincr; wi++) {
      let elsum = 0; const a = 0.5 * (bub + blb), b = 0.5 * (bub - blb);
      for (let jj = 1; jj <= nleg; jj++) {
        let j, xx; if (ihalf < jj) { j = nleg - jj + 1; xx = xleg[j - 1]; } else { j = jj; xx = -xleg[j - 1]; }
        const c = b * xx, ac = a + c, qexpo = ac * ac; if (qexpo > C3) break;
        const pplus = 2 * pnorm(ac), pminus = 2 * pnorm(ac, w, 1); let rinsum = pplus * 0.5 - pminus * 0.5;
        if (rinsum >= Math.exp(C1 / cc1)) { rinsum = aleg[j - 1] * Math.exp(-(0.5 * qexpo)) * Math.pow(rinsum, cc1); elsum += rinsum; }
      }
      elsum *= 2 * b * cc * 0.398942280401432677939946059934; einsum += elsum; blb = bub; bub += binc;
    }
    prW += einsum; if (prW <= Math.exp(C1 / rr)) return 0; prW = Math.pow(prW, rr); return prW >= 1 ? 1 : prW;
  }
  function ptukey(q, cc, df, rr = 1, lower = true) { // R: ptukey(q, nmeans = cc, df, nranges = rr)
    if (q <= 0) return lower ? 0 : 1;
    if (df < 2 || rr < 1 || cc < 2) return NaN;
    if (!Number.isFinite(q)) return lower ? 1 : 0;
    const val = (v) => (lower ? v : 1 - v);
    if (df > 25000) return val(wprob(q, rr, cc));
    const nlegq = 16, ihalfq = 8, eps1 = -30, eps2 = 1e-14;
    const xlegq = [0.989400934991649932596154173450, 0.944575023073232576077988415535, 0.865631202387831743880467897712, 0.755404408355003033895101194847, 0.617876244402643748446671764049, 0.458016777657227386342419442984, 0.281603550779258913230460501460, 0.950125098376374401853193354250e-1];
    const alegq = [0.271524594117540948517805724560e-1, 0.622535239386478928628438369944e-1, 0.951585116824927848099251076022e-1, 0.124628971255533872052476282192, 0.149595988816576732081501730547, 0.169156519395002538189312079030, 0.182603415044923588866763667969, 0.189450610455068496285396723208];
    const f2 = df * 0.5; let f2lf = f2 * Math.log(df) - df * Math.LN2 - lgamma(f2); const f21 = f2 - 1, ff4 = df * 0.25;
    const ulen = df <= 100 ? 1 : df <= 800 ? 0.5 : df <= 5000 ? 0.25 : 0.125; f2lf += Math.log(ulen);
    let ans = 0, otsum = 0;
    for (let i = 1; i <= 50; i++) {
      otsum = 0; const twa1 = (2 * i - 1) * ulen;
      for (let jj = 1; jj <= nlegq; jj++) {
        let j, t1;
        if (ihalfq < jj) { j = jj - ihalfq - 1; t1 = f2lf + f21 * Math.log(twa1 + xlegq[j] * ulen) - (xlegq[j] * ulen + twa1) * ff4; }
        else { j = jj - 1; t1 = f2lf + f21 * Math.log(twa1 - xlegq[j] * ulen) + (xlegq[j] * ulen - twa1) * ff4; }
        if (t1 >= eps1) { const qsqz = ihalfq < jj ? q * Math.sqrt((xlegq[j] * ulen + twa1) * 0.5) : q * Math.sqrt((-(xlegq[j] * ulen) + twa1) * 0.5); otsum += wprob(qsqz, rr, cc) * alegq[j] * Math.exp(t1); }
      }
      if (i * ulen >= 1 && otsum <= eps2) break;
      ans += otsum;
    }
    if (ans > 1) ans = 1; return val(ans);
  }
  function qinv(p, c, v) {
    const p0 = 0.322232421088, q0 = 0.993484626060e-01, p1 = -1, q1 = 0.588581570495, p2 = -0.342242088547, q2 = 0.531103462366, p3 = -0.204231210125, q3 = 0.103537752850, p4 = -0.453642210148e-04, q4 = 0.38560700634e-02;
    const c1 = 0.8832, c2 = 0.2368, c3 = 1.214, c4 = 1.208, c5 = 1.4142, vmax = 120;
    const ps = 0.5 - 0.5 * p; const yi = Math.sqrt(Math.log(1 / (ps * ps)));
    let t = yi + ((((yi * p4 + p3) * yi + p2) * yi + p1) * yi + p0) / ((((yi * q4 + q3) * yi + q2) * yi + q1) * yi + q0);
    if (v < vmax) t += (t * t * t + t) / v / 4;
    let q = c1 - c2 * t; if (v < vmax) q += -c3 / v + (c4 * t) / v;
    return t * (q * Math.log(c - 1) + c5);
  }
  function qtukey(p, cc, df, rr = 1) {
    const eps = 0.0001, maxiter = 50;
    let x0 = qinv(p, cc, df); let valx0 = ptukey(x0, cc, df, rr) - p;
    let x1 = valx0 > 0 ? Math.max(0, x0 - 1) : x0 + 1; let valx1 = ptukey(x1, cc, df, rr) - p; let ans = 0;
    for (let iter = 1; iter < maxiter; iter++) {
      ans = x1 - (valx1 * (x1 - x0)) / (valx1 - valx0);
      valx0 = valx1; x0 = x1;
      if (ans < 0) { ans = 0; valx1 = -p; }
      valx1 = ptukey(ans, cc, df, rr) - p; x1 = ans;
      if (Math.abs(x1 - x0) < eps) return ans;
    }
    return ans;
  }

  // ---------- oneway (ops.R op_oneway + op_fit_extra.R op_fit_oneway) ----------
  function groupsOf(y, g, levels) { return levels.map((l) => y.filter((_, i) => g[i] === l)); }
  function oneway(cols, args) {
    let y = num(cols[args.y] || []); const gAll = chr(cols[args.x] || []);
    if (args.log_y === true) y = y.map((v) => (v != null && v > 0 ? Math.log10(v) : null));
    const ys = [], gs = []; for (let i = 0; i < y.length; i++) if (y[i] != null && gAll[i] != null && gAll[i] !== '') { ys.push(y[i]); gs.push(gAll[i]); }
    const levels = sortedLevels(gs); const n = ys.length, k = levels.length;
    if (k < 2) return { error: 'X needs at least 2 levels' };
    const X = gs.map((gv) => { const r = [1]; for (let j = 1; j < k; j++) r.push(gv === levels[j] ? 1 : 0); return r; });
    const fit = lmFit(X, ys); const ft = fitTables(fit, ys, ['(Intercept)', ...levels.slice(1).map((l) => 'g' + l)], args.x);
    const rmse = ft.summary_of_fit.rmse, errDf = ft.anova[1].df, tcrit = qt(0.975, errDf);
    const grp = groupsOf(ys, gs, levels);
    const groups = levels.map((l, j) => { const v = grp[j]; const m = mean(v), se = rmse == null ? null : rmse / Math.sqrt(v.length); return { level: l, n: v.length, mean: m, std_dev: v.length > 1 ? sd(v) : null, std_err: se, lower_95: se == null ? null : m - tcrit * se, upper_95: se == null ? null : m + tcrit * se, values: v, box: v.length >= 2 ? boxStats(v) : null }; });
    let welch = null;
    if (k === 2) {
      const a = grp[0], b = grp[1]; const m1 = mean(a), m2 = mean(b), v1 = variance(a) / a.length, v2 = variance(b) / b.length;
      const se = Math.sqrt(v1 + v2), t = (m2 - m1) / se, df = (v1 + v2) ** 2 / ((v1 * v1) / (a.length - 1) + (v2 * v2) / (b.length - 1));
      const ci = [m1 - m2 - qt(0.975, df) * se, m1 - m2 + qt(0.975, df) * se];
      welch = { difference: m2 - m1, t_ratio: t, df, prob_t: 2 * pt(-Math.abs(t), df), lower_95: -ci[1], upper_95: -ci[0] };
    }
    return { kind: 'oneway', x: args.x, y: args.y, n, levels, groups, welch_t: welch, ...ft, _ys: ys, _gs: gs, _levels: levels };
  }
  function connLetters(ord, sig) { // conn_letters from op_fit_extra.R (ord 0-based)
    const k = ord.length; const starts = [], ends = []; let lastEnd = -1;
    for (let i = 0; i < k; i++) {
      let j = i;
      const anySig = (a, b) => { for (let p = a; p <= b; p++) for (let q = a; q <= b; q++) if (sig[ord[p]][ord[q]]) return true; return false; };
      while (j < k - 1 && !anySig(i, j + 1)) j++;
      if (j > lastEnd) { starts.push(i); ends.push(j); lastEnd = j; }
    }
    return Array.from({ length: k }, (_, p) => starts.map((s, idx) => (s <= p && ends[idx] >= p ? String.fromCharCode(65 + idx) : null)).filter(Boolean).join(' '));
  }
  function compareMeans(grp, levels, mse, dfe, kind) {
    const k = levels.length, ns = grp.map((v) => v.length), ms = grp.map(mean);
    const crit = kind === 'tukey' ? qtukey(0.95, k, dfe) / Math.SQRT2 : qt(0.975, dfe);
    const sig = Array.from({ length: k }, () => new Array(k).fill(false)); const pairs = [];
    for (let i = 0; i < k - 1; i++) for (let j = i + 1; j < k; j++) {
      const d = ms[i] - ms[j], se = Math.sqrt(mse * (1 / ns[i] + 1 / ns[j]));
      const p = kind === 'tukey' ? ptukey((Math.abs(d) / se) * Math.SQRT2, k, dfe, 1, false) : 2 * pt(-Math.abs(d) / se, dfe);
      sig[i][j] = sig[j][i] = p < 0.05;
      const hi = d >= 0 ? i : j, lo = d >= 0 ? j : i, dd = Math.abs(d);
      pairs.push({ level: levels[hi], level2: levels[lo], difference: dd, std_err_dif: se, lower_cl: dd - crit * se, upper_cl: dd + crit * se, p_value: p });
    }
    pairs.sort((a, b) => b.difference - a.difference);
    const ord = levels.map((_, i) => i).sort((a, b) => ms[b] - ms[a]); const lt = connLetters(ord, sig);
    return { name: kind === 'tukey' ? 'All Pairs Tukey HSD' : "Each Pair Student's t", quantile: crit, alpha: 0.05, letters: ord.map((o, p) => ({ level: levels[o], letters: lt[p], number: ns[o], mean: ms[o] })), pairs };
  }
  function anovaF(z, gs, levels) { // anova(lm(z ~ g)): F, df, p
    const k = levels.length, n = z.length; const grp = groupsOf(z, gs, levels); const mz = mean(z);
    let ssb = 0, ssw = 0; grp.forEach((v) => { const m = mean(v); ssb += v.length * (m - mz) ** 2; for (const e of v) ssw += (e - m) ** 2; });
    const f = (ssb / (k - 1)) / (ssw / (n - k)); return { f_ratio: f, df_num: k - 1, df_den: n - k, prob: pf(f, k - 1, n - k, false) };
  }
  function varianceTests(ys, gs, levels) {
    const k = levels.length; const grp = groupsOf(ys, gs, levels);
    const meanG = new Map(levels.map((l, j) => [l, mean(grp[j])])), medG = new Map(levels.map((l, j) => [l, median(grp[j])]));
    const lev = levels.map((l, j) => { const v = grp[j]; return { level: l, count: v.length, std_dev: v.length > 1 ? sd(v) : null, mean_abs_dif_mean: mean(v.map((e) => Math.abs(e - meanG.get(l)))), mean_abs_dif_median: mean(v.map((e) => Math.abs(e - medG.get(l)))) }; });
    const tests = [{ test: 'Brown-Forsythe', ...anovaF(ys.map((v, i) => Math.abs(v - medG.get(gs[i]))), gs, levels) }, { test: 'Levene', ...anovaF(ys.map((v, i) => Math.abs(v - meanG.get(gs[i]))), gs, levels) }];
    if (grp.every((v) => v.length >= 2)) { // bartlett.test
      const ni = grp.map((v) => v.length - 1), vi = grp.map(variance), nt = sum(ni); const vt = sum(ni.map((d, j) => d * vi[j])) / nt;
      const stat = (nt * Math.log(vt) - sum(ni.map((d, j) => d * Math.log(vi[j])))) / (1 + (sum(ni.map((d) => 1 / d)) - 1 / nt) / (3 * (k - 1)));
      tests.push({ test: 'Bartlett', f_ratio: stat / (k - 1), df_num: k - 1, df_den: null, prob: pchisq(stat, k - 1, false) });
    }
    if (k === 2) { const F = variance(grp[0]) / variance(grp[1]), d1 = grp[0].length - 1, d2 = grp[1].length - 1; tests.push({ test: 'F Test 2-sided', f_ratio: F, df_num: d1, df_den: d2, prob: 2 * Math.min(pf(F, d1, d2), pf(F, d1, d2, false)) }); }
    let welch = null;
    if (grp.every((v) => v.length >= 2)) { // oneway.test(var.equal = FALSE)
      const ni = grp.map((v) => v.length), mi = grp.map(mean), vi = grp.map(variance), wi = ni.map((nn, j) => nn / vi[j]), sw = sum(wi);
      const tmp = sum(wi.map((w, j) => (1 - w / sw) ** 2 / (ni[j] - 1))) / (k * k - 1); const m = sum(wi.map((w, j) => w * mi[j])) / sw;
      const F = sum(wi.map((w, j) => w * (mi[j] - m) ** 2)) / ((k - 1) * (1 + 2 * (k - 2) * tmp)); const df2 = 1 / (3 * tmp);
      welch = { f_ratio: F, df_num: k - 1, df_den: df2, prob: pf(F, k - 1, df2, false) };
    }
    return { levels: lev, tests, welch_anova: welch };
  }
  function rankSums(ys, gs, levels) {
    const N = ys.length, r = rankAverage(ys), mr = mean(r); const sig2 = mean(r.map((v) => (v - mr) ** 2));
    const rows = levels.map((l) => { const idx = gs.map((g, i) => (g === l ? i : -1)).filter((i) => i >= 0); const n = idx.length; const s = sum(idx.map((i) => r[i])), e = (n * (N + 1)) / 2, v = (n * sig2 * (N - n)) / (N - 1); return { level: l, count: n, score_sum: s, expected: e, score_mean: s / n, std_score: v > 0 ? (s - e) / Math.sqrt(v) : null }; });
    const out = { levels: rows };
    if (levels.length === 2) { const z = rows[0].std_score; out.two_sample = { level: levels[0], s: rows[0].score_sum, z, prob: z == null ? null : 2 * pnorm(-Math.abs(z)) }; }
    if (levels.length >= 2) { // kruskal.test
      let stat = 0; for (const row of rows) stat += (row.score_sum ** 2) / row.count;
      const ties = new Map(); for (const v of ys) ties.set(v, (ties.get(v) || 0) + 1); let tsum = 0; for (const t of ties.values()) tsum += t ** 3 - t;
      const H = ((12 * stat) / (N * (N + 1)) - 3 * (N + 1)) / (1 - tsum / (N ** 3 - N));
      out.kruskal = { chisq: H, df: levels.length - 1, prob: pchisq(H, levels.length - 1, false) };
    }
    return out;
  }
  // R's density(x, n = 128, from, to): bw.nrd0, linear binning onto 1024 points, FFT convolution with the Gaussian kernel, approx() to the output grid.
  function fft(re, im, inverse) { const n = re.length; for (let i = 1, j = 0; i < n; i++) { let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; } }
    for (let len = 2; len <= n; len <<= 1) { const ang = ((inverse ? 2 : -2) * Math.PI) / len; const wr = Math.cos(ang), wi = Math.sin(ang); for (let i = 0; i < n; i += len) { let cr = 1, ci = 0; for (let j = 0; j < len / 2; j++) { const ur = re[i + j], ui = im[i + j]; const vr = re[i + j + len / 2] * cr - im[i + j + len / 2] * ci, vi = re[i + j + len / 2] * ci + im[i + j + len / 2] * cr; re[i + j] = ur + vr; im[i + j] = ui + vi; re[i + j + len / 2] = ur - vr; im[i + j + len / 2] = ui - vi; const ncr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = ncr; } } } }
  function bwNrd0(x) { const hi = sd(x); let lo = Math.min(hi, (quantile7(x, 0.75) - quantile7(x, 0.25)) / 1.34); if (!lo) { lo = hi; if (!lo) { lo = Math.abs(x[0]); if (!lo) lo = 1; } } return 0.9 * lo * Math.pow(x.length, -0.2); }
  function densityR(x, nUser, from, to) {
    const N = x.length, bw = bwNrd0(x), n = 512; const lo = from - 4 * bw, up = to + 4 * bw;
    const y = new Array(2 * n).fill(0); const xdelta = (up - lo) / (n - 1); const w = 1 / N;
    for (const xi of x) { const xpos = (xi - lo) / xdelta; const ix = Math.floor(xpos), fx = xpos - ix; if (ix >= 0 && ix <= n - 2) { y[ix] += w * (1 - fx); y[ix + 1] += w * fx; } else if (ix === -1) y[0] += w * fx; else if (ix === n - 1) y[ix] += w * (1 - fx); }
    // R >= 4.4 (old.coords = FALSE): the kernel ordinates use the binning grid's spacing, (2n - 1)/(n - 1) * (up - lo) over 2n points
    const kords = seq(0, ((2 * n - 1) / (n - 1)) * (up - lo), 2 * n); for (let i = n + 1; i < 2 * n; i++) kords[i] = -kords[2 * n - i]; const kd = kords.map((v) => dnorm(v, 0, bw));
    const yr = y.slice(), yi = new Array(2 * n).fill(0), kr = kd.slice(), ki = new Array(2 * n).fill(0); fft(yr, yi, false); fft(kr, ki, false);
    const pr = new Array(2 * n), pi = new Array(2 * n); for (let i = 0; i < 2 * n; i++) { pr[i] = yr[i] * kr[i] + yi[i] * ki[i]; pi[i] = yi[i] * kr[i] - yr[i] * ki[i]; } // y * Conj(k)
    fft(pr, pi, true); const dens = pr.slice(0, n).map((v) => Math.max(0, v / (2 * n)));
    const xords = seq(lo, up, n), xs = seq(from, to, nUser);
    return xs.map((v) => { let j = Math.min(n - 2, Math.max(0, Math.floor((v - lo) / xdelta))); while (j < n - 2 && xords[j + 1] < v) j++; while (j > 0 && xords[j] > v) j--; const t = (v - xords[j]) / (xords[j + 1] - xords[j]); return dens[j] + t * (dens[j + 1] - dens[j]); });
  }
  R.ops.fit_oneway = (cols, args) => {
    const res = oneway(cols, args); if (res.error) return res;
    const { _ys: ys, _gs: gs, _levels: levels } = res; delete res._ys; delete res._gs; delete res._levels;
    const ids = [].concat(args.options || []).map(String); if (!ids.length) return res;
    const grp = groupsOf(ys, gs, levels); const mse = res.anova[1].ms, dfe = res.anova[1].df;
    if (ids.includes('means_sd')) res.means_sd = levels.map((l, j) => { const v = grp[j], n = v.length, m = mean(v), s = n > 1 ? sd(v) : NaN, se = s / Math.sqrt(n), tq = n > 1 ? qt(0.975, n - 1) : NaN; return { level: l, n, mean: m, std_dev: s, std_err_mean: se, lower_95: m - tq * se, upper_95: m + tq * se }; });
    if (ids.includes('student')) res.student = compareMeans(grp, levels, mse, dfe, 'student');
    if (ids.includes('tukey')) res.tukey = compareMeans(grp, levels, mse, dfe, 'tukey');
    if (ids.includes('unequal_var')) res.variance_tests = varianceTests(ys, gs, levels);
    if (ids.includes('wilcoxon')) res.rank_sums = rankSums(ys, gs, levels);
    if (ids.includes('densities')) { const lo0 = Math.min(...ys), hi0 = Math.max(...ys), pad = 0.15 * (hi0 - lo0), lo = lo0 - pad, hi = hi0 + pad; res.densities = { x: seq(lo, hi, 128), curves: levels.map((l, j) => { const v = grp[j]; if (v.length < 2 || sd(v) === 0) return { level: l }; return { level: l, y: densityR(v, 128, lo, hi) }; }) }; }
    return res;
  };

  // ---------- contingency (ops.R op_contingency + op_fit_extra.R op_fit_contingency) ----------
  function contingency(cols, args) {
    const x = chr(cols[args.x] || []), y = chr(cols[args.y] || []); const xs = [], ys = [];
    for (let i = 0; i < x.length; i++) if (x[i] != null && y[i] != null && x[i] !== '' && y[i] !== '') { xs.push(x[i]); ys.push(y[i]); }
    const xl = sortedLevels(xs), yl = sortedLevels(ys);
    const counts = xl.map(() => yl.map(() => 0)); xs.forEach((v, i) => { counts[xl.indexOf(v)][yl.indexOf(ys[i])] += 1; });
    const n = xs.length; const rowT = counts.map(sum), colT = yl.map((_, j) => sum(counts.map((r) => r[j])));
    const df = (xl.length - 1) * (yl.length - 1);
    let pearson = 0, g2 = 0, pearsonProb;
    if (xl.length === 1 || yl.length === 1) { // chisq.test treats a one-row or one-column table as a vector: goodness of fit to equal probabilities
      const cells = counts.flat(); const e = n / cells.length; for (const o of cells) { pearson += ((o - e) ** 2) / e; if (o > 0) g2 += 2 * o * Math.log(o / e); }
      pearsonProb = pchisq(pearson, cells.length - 1, false);
    } else {
      for (let i = 0; i < xl.length; i++) for (let j = 0; j < yl.length; j++) { const e = (rowT[i] * colT[j]) / n, o = counts[i][j]; pearson += ((o - e) ** 2) / e; if (o > 0) g2 += 2 * o * Math.log(o / e); }
      pearsonProb = pchisq(pearson, df, false);
    }
    return { kind: 'contingency', x: args.x, y: args.y, n, x_levels: xl, y_levels: yl, counts, row_totals: rowT, col_totals: colT, tests: [{ test: 'Likelihood Ratio', chisq: g2, df, prob: pchisq(g2, df, false) }, { test: 'Pearson', chisq: pearson, df, prob: pearsonProb }] };
  }
  // R_zeroin2 (Brent) as uniroot uses it: tol = eps^0.25, maxit = 1000
  function zeroin(f, ax, bx, tol = Math.pow(EPS, 0.25), maxit = 1000) {
    let a = ax, b = bx, fa = f(a), fb = f(b), c = a, fc = fa;
    if (fa === 0) return a; if (fb === 0) return b;
    let it = maxit + 1;
    while (it--) {
      const prevStep = b - a; let p, q;
      if (Math.abs(fc) < Math.abs(fb)) { a = b; b = c; c = a; fa = fb; fb = fc; fc = fa; }
      const tolAct = 2 * EPS * Math.abs(b) + tol / 2; let newStep = (c - b) / 2;
      if (Math.abs(newStep) <= tolAct || fb === 0) return b;
      if (Math.abs(prevStep) >= tolAct && Math.abs(fa) > Math.abs(fb)) {
        const cb = c - b; let t1, t2;
        if (a === c) { t1 = fb / fa; p = cb * t1; q = 1 - t1; } else { q = fa / fc; t1 = fb / fc; t2 = fb / fa; p = t2 * (cb * q * (q - t1) - (b - a) * (t1 - 1)); q = (q - 1) * (t1 - 1) * (t2 - 1); }
        if (p > 0) q = -q; else p = -p;
        if (p < 0.75 * cb * q - Math.abs(tolAct * q) / 2 && p < Math.abs((prevStep * q) / 2)) newStep = p / q;
      }
      if (Math.abs(newStep) < tolAct) newStep = newStep > 0 ? tolAct : -tolAct;
      a = b; fa = fb; b += newStep; fb = f(b);
      if ((fb > 0 && fc > 0) || (fb < 0 && fc < 0)) { c = a; fc = fa; }
    }
    return b;
  }
  const lchoose = (n, k) => lgamma(n + 1) - lgamma(k + 1) - lgamma(n - k + 1);
  function fisher2x2(cnt) { // R's fisher.test on a 2 x 2 table: p-values, conditional MLE odds ratio, 95% interval
    const m = cnt[0][0] + cnt[1][0], n = cnt[0][1] + cnt[1][1], k = cnt[0][0] + cnt[0][1], x = cnt[0][0];
    const lo = Math.max(0, k - n), hi = Math.min(k, m); const support = []; for (let s = lo; s <= hi; s++) support.push(s);
    const logdc = support.map((s) => lchoose(m, s) + lchoose(n, k - s) - lchoose(m + n, k));
    const dnhyper = (ncp) => { let d = logdc.map((v, i) => v + Math.log(ncp) * support[i]); const mx = Math.max(...d); d = d.map((v) => Math.exp(v - mx)); const t = sum(d); return d.map((v) => v / t); };
    const mnhyper = (ncp) => (ncp === 0 ? lo : ncp === Infinity ? hi : sum(dnhyper(ncp).map((v, i) => v * support[i])));
    const pnhyper = (q, ncp, upper) => {
      if (ncp === 0) return Number(upper ? q <= lo : q >= lo);
      if (ncp === Infinity) return Number(upper ? q <= hi : q >= hi);
      const d = dnhyper(ncp); let s = 0; for (let i = 0; i < support.length; i++) if (upper ? support[i] >= q : support[i] <= q) s += d[i]; return s;
    };
    const pLess = pnhyper(x, 1, false), pGreater = pnhyper(x, 1, true);
    const d1 = dnhyper(1); const pTwo = sum(d1.filter((v) => v <= d1[x - lo] * (1 + 1e-7)));
    let mle; if (x === lo) mle = 0; else if (x === hi) mle = Infinity; else { const mu = mnhyper(1); mle = mu > x ? zeroin((t) => mnhyper(t) - x, 0, 1) : mu < x ? 1 / zeroin((t) => mnhyper(1 / t) - x, EPS, 1) : 1; }
    const alpha = 0.025;
    let U; if (x === hi) U = Infinity; else { const p = pnhyper(x, 1, false); U = p < alpha ? zeroin((t) => pnhyper(x, t, false) - alpha, 0, 1) : p > alpha ? 1 / zeroin((t) => pnhyper(x, 1 / t, false) - alpha, EPS, 1) : 1; }
    let L; if (x === lo) L = 0; else { const p = pnhyper(x, 1, true); L = p > alpha ? zeroin((t) => pnhyper(x, t, true) - alpha, 0, 1) : p < alpha ? 1 / zeroin((t) => pnhyper(x, 1 / t, true) - alpha, EPS, 1) : 1; }
    return { less: pLess, greater: pGreater, two: pTwo, mle, lower: L, upper: U };
  }
  // Normal quantile for the interval level (args.level, default 0.95; the fields keep their lower_95 names), not the rounded 1.96.
  const ciZ = (args) => qnorm(1 - (1 - (typeof args.level === 'number' && args.level > 0 && args.level < 1 ? args.level : 0.95)) / 2);
  // Formats numbers like R's formatC(v, digits, format = "g"); a test hook for fmtG.
  R.ops.fit_fmtg = (cols, args) => ({ text: (args.values || []).map((v) => fmtG(v, args.digits ?? 7)) });
  R.ops.fit_contingency = (cols, args) => {
    const res = contingency(cols, args); if (res.error) return res;
    const ids = [].concat(args.options || []).map(String);
    if (!ids.some((i) => ['fisher', 'relrisk', 'oddsratio'].includes(i))) return res;
    const cnt = res.counts; if (!(cnt.length === 2 && cnt[0].length === 2)) { res.twobytwo = false; return res; }
    res.twobytwo = true;
    const ft = ids.includes('fisher') || ids.includes('oddsratio') ? fisher2x2(cnt) : null;
    if (ids.includes('fisher')) res.fisher = { left: ft.less, right: ft.greater, two_tail: ft.two };
    if (ids.includes('oddsratio')) {
      const corrected = cnt.flat().some((v) => v === 0); const cc = corrected ? cnt.map((r) => r.map((v) => v + 0.5)) : cnt;
      const est = (cc[0][0] * cc[1][1]) / (cc[0][1] * cc[1][0]); const se = Math.sqrt(sum(cc.flat().map((v) => 1 / v))); const z = ciZ(args);
      res.odds_ratio = { estimate: est, lower_95: Math.exp(Math.log(est) - z * se), upper_95: Math.exp(Math.log(est) + z * se), corrected, conditional_mle: ft.mle, conditional_lower: ft.lower, conditional_upper: ft.upper };
    }
    if (ids.includes('relrisk')) {
      const r1 = sum(cnt[0]), r2 = sum(cnt[1]), z = ciZ(args);
      res.relative_risk = [0, 1].map((j) => { const a = cnt[0][j], b = cnt[1][j]; if (a === 0 || b === 0) return { level: res.y_levels[j], relative_risk: null, lower_95: null, upper_95: null }; const rr = (a / r1) / (b / r2), se = Math.sqrt(1 / a - 1 / r1 + 1 / b - 1 / r2); return { level: res.y_levels[j], relative_risk: rr, lower_95: Math.exp(Math.log(rr) - z * se), upper_95: Math.exp(Math.log(rr) + z * se) }; });
    }
    return res;
  };

  R.ops.bivariate = (cols, args) => { const r = bivariate(cols, args); if (!r.error) { delete r._fit; delete r._m; delete r._xs; delete r._ys; } return r; };
  R.ops.oneway = (cols, args) => { const r = oneway(cols, args); if (!r.error) { delete r._ys; delete r._gs; delete r._levels; } return r; };
  R.ops.contingency = contingency;
  R.algo.ptukey = ptukey; R.algo.qtukey = qtukey; R.algo.zeroin = zeroin; R.algo.densityR = densityR; R.algo.fmtG = fmtG; R.algo.fitLevels = sortedLevels; R.algo.lmFit = lmFit; R.algo.fisher2x2 = fisher2x2; R.algo.varianceTests = varianceTests; R.algo.lackOfFit = lackOfFit;
})(typeof StemleafR !== 'undefined' ? StemleafR : window.StemleafR);
