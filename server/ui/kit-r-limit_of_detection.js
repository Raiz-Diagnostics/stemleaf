/* Stemleaf: the Limit of Detection op in JavaScript, for saved documents (html=true) with no server behind them.
   Matches server/r/op_limit_of_detection.R item by item; server/r/compare.mjs limit_of_detection proves it against R.
   Ported: the classical LoB (nonparametric at rank 0.5 + 0.95 B with interpolation, parametric mean + 1.645 SD) and
   LoD = LoB + c_p SD_L, c_p = 1.645 / (1 - 1 / (4 (L - J))) (Armbruster and Pry 2008), with per-lot strata and their maximum;
   the probit hit-rate fit, which is R's glm.fit for the binomial family with the probit link step by step (mustart
   = (n y + 0.5) / (n + 1), weighted Householder QR as Cdqrls, probit linkinv clamped at the qnorm(eps) threshold, mu.eta
   = max(dnorm, eps), stop when |dev - devold| / (|dev| + 0.1) < 1e-8, at most 25 iterations, covariance from the R factor
   of the last iteration), Wilson intervals, the detection limits with delta-method intervals on the log10 scale,
   deviance and Pearson chi-square; and the precision profile with the Limit of Quantitation and the power fit of CV. */
(function (R) {
  'use strict';
  const { mean, sd } = R.stats;
  const { pnorm, qnorm, dnorm, pchisq } = R.dist;
  const EPS = 2.220446049250313e-16;
  const Z = 1.645;

  const num = (v) => v.map((x) => (x == null ? null : typeof x === 'number' ? x : Number.isFinite(Number(x)) && String(x).trim() !== '' ? Number(x) : null));
  const chr = (v) => v.map((x) => (x == null ? null : String(x)));
  const sortedUnique = (a) => [...new Set(a)].sort((p, q) => (p < q ? -1 : p > q ? 1 : 0));
  const sum = (a) => { let s = 0; for (const v of a) s += v; return s; };
  const nn = (x) => x != null && !Number.isNaN(x);
  const isNull = (x) => x == null;

  function wilson(x, n, z) {
    if (n <= 0) return [NaN, NaN];
    const p = x / n, d = 1 + z * z / n;
    const ctr = (p + z * z / (2 * n)) / d;
    const hw = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d;
    return [x === 0 ? 0 : Math.max(0, ctr - hw), x === n ? 1 : Math.min(1, ctr + hw)];
  }

  // ---------- classical ----------
  function lobNp(x, level = 0.95) {
    const B = x.length;
    if (B < 1) return { value: NaN, rank: NaN };
    const xs = x.slice().sort((p, q) => p - q), r = 0.5 + level * B, lo = Math.floor(r), fr = r - lo;
    const v = lo < 1 ? xs[0] : lo >= B ? xs[B - 1] : xs[lo - 1] + fr * (xs[lo] - xs[lo - 1]);
    return { value: v, rank: r };
  }
  function stratum(blank, lowSample, lowY, lobMethod) {
    const B = blank.length, L = lowY.length;
    const bm = B >= 1 ? mean(blank) : NaN, bs = B >= 2 ? sd(blank) : NaN;
    const np = lobNp(blank);
    const lobPar = B >= 2 ? bm + Z * bs : NaN;
    const lob = lobMethod === 'parametric' ? lobPar : np.value;
    const groups = sortedUnique(lowSample), J = groups.length;
    const samples = groups.map((g) => {
      const v = lowY.filter((_, i) => lowSample[i] === g);
      return { sample: g, n: v.length, mean: mean(v), sd: v.length >= 2 ? sd(v) : NaN };
    });
    let ss = 0;
    for (const g of groups) { const v = lowY.filter((_, i) => lowSample[i] === g); const m = mean(v); ss += sum(v.map((t) => (t - m) * (t - m))); }
    const df = L - J;
    const sdl = df >= 1 ? Math.sqrt(ss / df) : NaN;
    const cp = df >= 1 ? Z / (1 - 1 / (4 * df)) : NaN;
    const lodNp = np.value + cp * sdl, lodPar = lobPar + cp * sdl;
    const lod = lobMethod === 'parametric' ? lodPar : lodNp;
    let msg = null;
    if (B < 1) msg = 'no blank results';
    else if (L < 1) msg = 'no low-level results';
    else if (df < 1) msg = 'the low-level samples need replicates: L - J must be at least 1 to estimate their SD';
    const below = L >= 1 && Number.isFinite(lob) ? lowY.filter((v) => v <= lob).length / L : NaN;
    return { n_blank: B, blank_mean: bm, blank_sd: bs, lob_rank: np.rank, lob_nonparametric: np.value, lob_parametric: lobPar, lob, n_low: L, n_samples: J, df, sd_pooled: sdl, c_p: cp, samples, lod_nonparametric: lodNp, lod_parametric: lodPar, lod, frac_low_at_or_below_lob: below, message: msg };
  }
  function classical(cols, args) {
    if (isNull(args.y) || !cols[args.y]) return { error: 'classical mode needs a result column (y)' };
    if (isNull(args.type) || !cols[args.type]) return { error: 'classical mode needs a column that tells blank results from low-level samples (type)' };
    let y = num(cols[args.y]), ty = chr(cols[args.type]);
    let lot = !isNull(args.lot) ? chr(cols[args.lot]) : null;
    const sm = !isNull(args.sample) ? chr(cols[args.sample]) : null;
    let row = y.map((_, i) => i);   // position of each row among the rows passed in (the plots' data-i)
    let ok = y.map((v, i) => v != null && ty[i] != null && ty[i] !== '');
    if (lot) ok = ok.map((o, i) => o && lot[i] != null && lot[i] !== '');
    const levs = sortedUnique(ty.filter((_, i) => ok[i]));
    const bl = args.blank_level;
    if (isNull(bl) || !levs.includes(bl)) return { error: `blank level '${isNull(bl) ? '' : bl}' is not a value of '${args.type}'; the values are: ${levs.join(', ')}` };
    const isb0 = ty.map((t) => t === bl);
    const key0 = sm || ty;
    ok = ok.map((o, i) => o && (isb0[i] || (key0[i] != null && key0[i] !== '')));
    const pick = (a) => a.filter((_, i) => ok[i]);
    y = pick(y); const isb = pick(isb0), key = pick(key0); row = pick(row); lot = lot ? pick(lot) : null;
    const lm = args.lob_method === 'parametric' ? 'parametric' : 'nonparametric';
    if (isb.filter(Boolean).length < 1) return { error: 'there are no blank results among the complete rows' };
    if (isb.filter((b) => !b).length < 1) return { error: 'there are no low-level results among the complete rows' };
    const mk = (sel) => {
      const bi = [], li = [];
      y.forEach((_, i) => { if (sel(i)) (isb[i] ? bi : li).push(i); });
      return stratum(bi.map((i) => y[i]), li.map((i) => key[i]), li.map((i) => y[i]), lm);
    };
    const overall = mk(() => true);
    let lots = [], mx = null;
    if (lot) {
      const lv = sortedUnique(lot);
      if (lv.length >= 2) {
        lots = lv.map((l) => { const s = mk((i) => lot[i] === l); s.lot = l; return s; });
        let best = NaN, who = null;
        for (const s of lots) if (Number.isFinite(s.lod) && (Number.isNaN(best) || s.lod > best)) { best = s.lod; who = s.lot; }
        mx = { lot: who, lod: best };
        let mb = NaN, mw = null;
        for (const s of lots) if (Number.isFinite(s.lob) && (Number.isNaN(mb) || s.lob > mb)) { mb = s.lob; mw = s.lot; }
        mx.lob_lot = mw; mx.lob = mb;
      }
    }
    const idx = (flag) => y.map((_, i) => i).filter((i) => isb[i] === flag);
    return {
      kind: 'lod', mode: 'classical', y: args.y, type: args.type, blank_level: bl, lob_method: lm, lot: isNull(args.lot) ? null : args.lot, sample: isNull(args.sample) ? null : args.sample,
      z: Z, n: y.length, overall, lots, max_lot: mx,
      blank: { value: idx(true).map((i) => y[i]), lot: lot ? idx(true).map((i) => lot[i]) : null, row: idx(true).map((i) => row[i]) },
      low: { value: idx(false).map((i) => y[i]), sample: idx(false).map((i) => key[i]), lot: lot ? idx(false).map((i) => lot[i]) : null, row: idx(false).map((i) => row[i]) },
    };
  }

  // ---------- probit ----------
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
  function chol2inv(Rm) {
    const a = Rm[0][0], b = Rm[0][1], d = Rm[1][1];
    const i00 = 1 / a, i11 = 1 / d, i01 = -b / (a * d);
    return [[i00 * i00 + i01 * i01, i01 * i11], [i01 * i11, i11 * i11]];
  }
  function probitFit(x, y, wt) {
    const thresh = -qnorm(EPS);
    const linkinv = (eta) => pnorm(Math.min(Math.max(eta, -thresh), thresh));
    const muEta = (eta) => Math.max(dnorm(eta), EPS);
    const yly = (a, b) => (a !== 0 ? a * Math.log(a / b) : 0);
    const devres = (yy, mu, w) => 2 * w * (yly(yy, mu) + yly(1 - yy, 1 - mu));
    const n = x.length;
    const mustart = y.map((v, i) => (wt[i] * v + 0.5) / (wt[i] + 1));
    let eta = mustart.map((m) => qnorm(m)), mu = eta.map(linkinv);
    let devold = sum(y.map((v, i) => devres(v, mu[i], wt[i]))), dev = devold;
    let conv = false, iter = 0, beta = null, Rm = null;
    for (iter = 1; iter <= 25; iter++) {
      const me = eta.map(muEta);
      const z = eta.map((e, i) => e + (y[i] - mu[i]) / me[i]);
      const w = mu.map((m, i) => Math.sqrt((wt[i] * me[i] * me[i]) / (m * (1 - m))));
      const fit = qrSolve(x.map((xi, i) => [w[i], xi * w[i]]), z.map((zi, i) => zi * w[i]));
      if (!fit) return { error: 'singular' };
      beta = fit.beta; Rm = fit.R;
      eta = x.map((xi) => beta[0] + xi * beta[1]);
      mu = eta.map(linkinv);
      dev = sum(y.map((v, i) => devres(v, mu[i], wt[i])));
      if (!Number.isFinite(dev)) return { error: 'non-finite deviance' };
      if (Math.abs(dev - devold) / (Math.abs(dev) + 0.1) < 1e-8) { conv = true; break; }
      devold = dev;
    }
    const sw = sum(wt), wtdmu = sum(y.map((v, i) => wt[i] * v)) / sw;
    const nulldev = sum(y.map((v, i) => devres(v, wtdmu, wt[i])));
    return { beta, cov: chol2inv(Rm), eta, mu, dev, nulldev, conv, iter: conv ? iter : 25, n };
  }
  function levelsOf(cols, args) {
    if (isNull(args.conc) || !cols[args.conc]) return { error: 'probit mode needs a concentration column (conc)' };
    let conc = num(cols[args.conc]), h, tr;
    let row = conc.map((_, i) => i);   // position of each row among the rows passed in (the plots' data-i)
    if (!isNull(args.hits) && !isNull(args.trials)) {
      const hh = num(cols[args.hits]), tt = num(cols[args.trials]);
      const ok = conc.map((c, i) => c != null && hh[i] != null && tt[i] != null);
      conc = conc.filter((_, i) => ok[i]); h = hh.filter((_, i) => ok[i]); tr = tt.filter((_, i) => ok[i]); row = row.filter((_, i) => ok[i]);
      if (conc.some((_, i) => tr[i] < 1 || h[i] < 0 || h[i] > tr[i] || h[i] !== Math.round(h[i]) || tr[i] !== Math.round(tr[i]))) return { error: 'hits and trials must be whole numbers with 0 <= hits <= trials and trials >= 1' };
    } else if (!isNull(args.detected)) {
      const dd = chr(cols[args.detected]);
      const ok = conc.map((c, i) => c != null && dd[i] != null && dd[i] !== '');
      conc = conc.filter((_, i) => ok[i]); row = row.filter((_, i) => ok[i]); const d = dd.filter((_, i) => ok[i]);
      const dl = args.detected_level, vals = sortedUnique(d);
      if (vals.length > 2) return { error: `'${args.detected}' has ${vals.length} distinct values; a detected column has two (detected and not detected)` };
      if (isNull(dl) || !vals.includes(dl)) return { error: `the detected level '${isNull(dl) ? '' : dl}' is not a value of '${args.detected}'; the values are: ${vals.join(', ')}` };
      h = d.map((v) => (v === dl ? 1 : 0)); tr = d.map(() => 1);
    } else return { error: 'probit mode needs a detected column (detected) or hits and trials columns' };
    if (conc.length < 1) return { error: 'there are no complete rows' };
    if (conc.some((c) => c < 0)) return { error: 'concentrations must not be negative' };
    const lv = sortedUnique(conc);
    const nl = lv.map((c) => sum(tr.filter((_, i) => conc[i] === c))), hl = lv.map((c) => sum(h.filter((_, i) => conc[i] === c)));
    return { conc: lv, n: nl, hits: hl, point_row: row, point_conc: conc, point_rate: h.map((v, i) => v / tr[i]) };   // one point per row: its hit rate (0 or 1 for a detected column)
  }
  function probit(cols, args) {
    const lev = levelsOf(cols, args);
    if (lev.error) return lev;
    const alpha = isNull(args.alpha) ? 0.05 : args.alpha;
    if (typeof alpha !== 'number' || !(alpha > 0) || !(alpha < 1)) return { error: 'alpha must be between 0 and 1' };
    const p0 = isNull(args.hit_level) ? 0.95 : args.hit_level;
    if (typeof p0 !== 'number' || !(p0 > 0.5) || !(p0 < 1)) return { error: 'the detection level must be between 0.5 and 1 (for example 0.95)' };
    const { conc: lv, n: nl, hits: hl } = lev, K = lv.length;
    const pos = lv.map((c) => c > 0), m = pos.filter(Boolean).length;
    if (m < 2) return { error: 'the probit fit needs at least two concentrations above zero' };
    const A = lv.filter((c, i) => pos[i] && hl[i] > 0), Bm = lv.filter((c, i) => pos[i] && hl[i] < nl[i]);
    if (A.length < 1) return { error: 'nothing was detected at any concentration above zero, so there is no curve to fit' };
    if (Bm.length < 1) return { error: 'everything was detected at every concentration above zero, so the 95 percent point cannot be placed; add lower concentrations' };
    const mx = (a) => Math.max(...a), mn = (a) => Math.min(...a);
    if (mx(Bm) <= mn(A) || mx(A) <= mn(Bm)) return { error: 'the hit rates are 0 at the lower concentrations and 1 at the higher ones with no level in between (complete or quasi-complete separation): the probit fit does not exist. Add concentrations near the detection limit, so that at least one level has a hit rate between 0 and 1' };
    const x = lv.filter((_, i) => pos[i]).map((c) => Math.log10(c));
    const y = lv.map((_, i) => hl[i] / nl[i]).filter((_, i) => pos[i]), wt = nl.filter((_, i) => pos[i]);
    const fit = probitFit(x, y, wt);
    if (fit.error) return { error: `The probit fit failed: ${fit.error}` };
    if (!fit.conv) return { error: 'The probit fit did not converge in 25 iterations; the estimates are unstable' };
    const eps = 10 * EPS;
    if (fit.mu.some((v) => v > 1 - eps || v < eps)) return { error: 'The probit fit produced fitted probabilities of 0 or 1 (separation); the estimates are unstable' };
    const b = fit.beta, V = fit.cov, se = [Math.sqrt(V[0][0]), Math.sqrt(V[1][1])];
    const zc = qnorm(1 - alpha / 2), zw = [b[0] / se[0], b[1] / se[1]];
    const dfr = m - 2;
    const pp = fit.eta.map((e) => pnorm(e)), qq = fit.eta.map((e) => pnorm(-e)), hp = hl.filter((_, i) => pos[i]);
    const pres = wt.map((w, i) => (hp[i] * qq[i] - (w - hp[i]) * pp[i]) / Math.sqrt(w * pp[i] * qq[i]));
    const pear = sum(pres.map((v) => v * v));
    const rows = []; let j = -1;
    for (let i = 0; i < K; i++) {
      const ci = wilson(hl[i], nl[i], zc);
      const r = { conc: lv[i], n: nl[i], hits: hl[i], rate: hl[i] / nl[i], lower: ci[0], upper: ci[1], in_fit: pos[i] };
      if (pos[i]) { j++; r.fitted = fit.mu[j]; r.pearson_resid = pres[j]; }
      else { r.fitted = NaN; r.pearson_resid = NaN; }
      rows.push(r);
    }
    const levelsOut = [...new Set([0.95, p0])].sort((p, q) => p - q);
    const lods = levelsOut.map((p) => {
      if (!(b[1] > 0)) return { level: p, log10: NaN, conc: NaN, lower: NaN, upper: NaN, se_log10: NaN };
      const g = (qnorm(p) - b[0]) / b[1];
      const gr = [-1 / b[1], -g / b[1]];
      const v = gr[0] * (V[0][0] * gr[0] + V[0][1] * gr[1]) + gr[1] * (V[1][0] * gr[0] + V[1][1] * gr[1]);
      const s = Math.sqrt(v);
      return { level: p, log10: g, conc: 10 ** g, lower: 10 ** (g - zc * s), upper: 10 ** (g + zc * s), se_log10: s };
    });
    let lodMsg = !(b[1] > 0) ? 'the fitted slope is not positive, so the hit rate does not rise with concentration and no detection limit can be placed' : null;
    // A nearly flat fit puts the limit at 10^388 or so: the number overflows and the curve would be drawn with infinite coordinates. No limit then.
    const lodOk = b[1] > 0 && lods.every((l) => Number.isFinite(l.log10) && Number.isFinite(l.se_log10) && Math.abs(l.log10) + zc * l.se_log10 <= 300);
    if (b[1] > 0 && !lodOk) {
      lodMsg = 'the fitted slope is so shallow that a detection limit or its interval would lie beyond 1e300 or below 1e-300 times the units; no detection limit can be placed';
      for (let i = 0; i < lods.length; i++) lods[i] = { level: lods[i].level, log10: NaN, conc: NaN, lower: NaN, upper: NaN, se_log10: NaN };
    }
    const lg = x.concat(lodOk ? lods.map((l) => l.log10) : []);
    let lo = Math.min(...lg), hi = Math.max(...lg); const sp = hi - lo;
    if (!(sp > 0)) { lo -= 0.5; hi += 0.5; } else { lo -= 0.05 * sp; hi += 0.05 * sp; }
    const G = 80, grid = Array.from({ length: G }, (_, i) => lo + (hi - lo) * i / (G - 1));
    const eta = grid.map((g) => b[0] + b[1] * g);
    const seta = grid.map((g) => Math.sqrt(V[0][0] + 2 * g * V[0][1] + g * g * V[1][1]));
    return {
      kind: 'lod', mode: 'probit', conc: args.conc, n: sum(nl), alpha, level: p0, levels: rows,
      points: { row: lev.point_row, conc: lev.point_conc, rate: lev.point_rate },
      fit: { intercept: b[0], slope: b[1], se_intercept: se[0], se_slope: se[1], z_intercept: zw[0], z_slope: zw[1],
        p_intercept: 2 * pnorm(-Math.abs(zw[0])), p_slope: 2 * pnorm(-Math.abs(zw[1])),
        cov: { v00: V[0][0], v01: V[0][1], v11: V[1][1] },
        deviance: fit.dev, null_deviance: fit.nulldev, df: dfr, pearson: pear,
        p_deviance: dfr >= 1 ? pchisq(fit.dev, dfr, false) : NaN, p_pearson: dfr >= 1 ? pchisq(pear, dfr, false) : NaN,
        iterations: fit.iter, n_levels: m, zcrit: zc },
      lod: lods, lod_message: lodMsg,
      curve: { log10: grid, conc: grid.map((g) => 10 ** g), p: eta.map((e) => pnorm(e)), lower: eta.map((e, i) => pnorm(e - zc * seta[i])), upper: eta.map((e, i) => pnorm(e + zc * seta[i])) },
    };
  }

  // ---------- limit of quantitation ----------
  function loq(cols, args) {
    if (isNull(args.conc) || !cols[args.conc]) return { error: 'loq mode needs a concentration column (conc)' };
    if (isNull(args.y) || !cols[args.y]) return { error: 'loq mode needs a result column (y)' };
    let conc = num(cols[args.conc]), y = num(cols[args.y]);
    let asg = !isNull(args.assigned) ? num(cols[args.assigned]) : null;
    const target = isNull(args.cv_target) ? 20 : args.cv_target, goal = isNull(args.bias_goal) ? null : args.bias_goal;
    if (typeof target !== 'number' || !(target > 0)) return { error: 'the CV target must be a positive percentage' };
    if (goal !== null && (typeof goal !== 'number' || !(goal > 0))) return { error: 'the bias goal must be a positive percentage' };
    if (goal !== null && !asg) return { error: 'a bias goal needs the assigned-value column' };
    const ok = conc.map((c, i) => c != null && y[i] != null && (!asg || asg[i] != null));
    let row = conc.map((_, i) => i);   // position of each row among the rows passed in (the plots' data-i)
    conc = conc.filter((_, i) => ok[i]); y = y.filter((_, i) => ok[i]); row = row.filter((_, i) => ok[i]); if (asg) asg = asg.filter((_, i) => ok[i]);
    if (y.length < 2) return { error: 'fewer than 2 complete rows' };
    const lv = sortedUnique(conc), K = lv.length;
    if (K < 2) return { error: 'the precision profile needs at least two concentration levels' };
    const rows = [], meets = [];
    for (let i = 0; i < K; i++) {
      const sel = conc.map((c) => c === lv[i]);
      const v = y.filter((_, k) => sel[k]), n = v.length, mm = mean(v);
      const s = n >= 2 ? sd(v) : NaN;
      const cv = n >= 2 && mm > 0 ? 100 * s / mm : NaN;
      const a = asg ? mean(asg.filter((_, k) => sel[k])) : NaN;
      const bias = asg ? mm - a : NaN;
      const bp = asg && a !== 0 ? 100 * bias / a : NaN;
      const mc = nn(cv) && cv <= target;
      const mb = goal === null ? null : (nn(bp) && Math.abs(bp) <= goal);
      meets.push(mc && (mb === null || mb));
      rows.push({ conc: lv[i], n, mean: mm, sd: s, cv, assigned: a, bias, bias_pct: bp, meets_cv: mc, meets_bias: mb, meets: meets[i] });
    }
    const k0 = meets.indexOf(true);
    const loqOut = k0 >= 0 ? { conc: lv[k0], index: k0 + 1, all_higher_meet: meets.slice(k0).every(Boolean) } : null;
    const cvs = rows.map((r) => r.cv);
    const usefit = isNull(args.power_fit) || args.power_fit === true;
    const pf = cvs.map((c, i) => nn(c) && c > 0 && lv[i] > 0);
    let pwr = null;
    if (usefit && pf.filter(Boolean).length >= 3) {
      const lx = lv.filter((_, i) => pf[i]).map(Math.log), ly = cvs.filter((_, i) => pf[i]).map(Math.log);
      const mx = mean(lx), my = mean(ly);
      const sxx = sum(lx.map((v) => (v - mx) ** 2)), sl = sum(lx.map((v, i) => (v - mx) * (ly[i] - my))) / sxx, ic = my - sl * mx;
      const syy = sum(ly.map((v) => (v - my) ** 2));
      const r2 = syy > 0 ? 1 - sum(ly.map((v, i) => (v - ic - sl * lx[i]) ** 2)) / syy : NaN;
      const lo = Math.min(...lx), hi = Math.max(...lx), G = 60;
      const gx = Array.from({ length: G }, (_, i) => lo + (hi - lo) * i / (G - 1));
      const at = sl < 0 ? Math.exp((Math.log(target) - ic) / sl) : NaN;
      const lvf = lv.filter((_, i) => pf[i]);
      pwr = { a: Math.exp(ic), b: sl, rsquare: r2, n_levels: lx.length, conc_at_target: at, extrapolated: Number.isNaN(at) ? null : (at < Math.min(...lvf) || at > Math.max(...lvf)),
        curve: { conc: gx.map((g) => Math.exp(g)), cv: gx.map((g) => Math.exp(ic) * Math.pow(Math.exp(g), sl)) } };
    }
    return { kind: 'lod', mode: 'loq', conc: args.conc, y: args.y, assigned: isNull(args.assigned) ? null : args.assigned, n: y.length, cv_target: target, bias_goal: goal, levels: rows, loq: loqOut, power: pwr, points: { row, conc, y } };
  }

  R.ops.limit_of_detection = (cols, args) => {
    const mode = isNull(args.mode) ? 'classical' : args.mode;
    if (mode === 'classical') return classical(cols, args);
    if (mode === 'probit') return probit(cols, args);
    if (mode === 'loq') return loq(cols, args);
    return { error: `unknown mode '${mode}'; use classical, probit or loq` };
  };
})(typeof StemleafR !== 'undefined' ? StemleafR : window.StemleafR);
