/* Stemleaf: the Stability op in JavaScript, for saved documents (html=true) with no server behind them.
   Matches server/r/op_stability.R item by item; server/r/compare.mjs stability proves it against R. Least squares of the
   (optionally ln) measured value on time per lot from centered sums, t tests and intervals for the slope, one-sided
   bounds for the mean, the shelf life (first crossing of an acceptance limit by the bound: a 400-step scan then 100
   bisections, the same on both sides), poolability of lots by the analysis of covariance (slopes, then intercepts) and
   percent change from time zero. A second op, stability_lm_reference, exists for the harness only: R computes it with
   lm() and anova() and this file answers with the closed-form sums, so the comparison proves them against R. */
(function (R) {
  'use strict';
  const { pt, qt, pf } = R.dist;

  const num = (v) => v.map((x) => (x == null ? null : typeof x === 'number' ? x : Number.isFinite(Number(x)) && String(x).trim() !== '' ? Number(x) : null));
  const chr = (v) => v.map((x) => (x == null ? null : String(x)));
  const sortedUnique = (a) => [...new Set(a)].sort((p, q) => (p < q ? -1 : p > q ? 1 : 0));
  const sum = (a) => { let s = 0; for (const v of a) s += v; return s; };
  const nz = (v) => (v == null || Number.isNaN(v) ? null : v);

  function sums(t, y) {
    const n = y.length, tb = sum(t) / n, yb = sum(y) / n;
    let sxx = 0, sxy = 0, syy = 0;
    for (let i = 0; i < n; i++) { const dt = t[i] - tb, dy = y[i] - yb; sxx += dt * dt; sxy += dt * dy; syy += dy * dy; }
    return { n, tbar: tb, ybar: yb, sxx, sxy, syy };
  }
  const rssOf = (s, b) => { const r = s.syy - b * s.sxy; return r < 1e-20 * s.syy ? 0 : r; };

  function parseArgs(args) {
    const n1 = (v, d) => (v == null ? d : Number(v));
    const o = (v) => (v == null ? null : Number(v));
    const a = { log: args.log === true, confidence: n1(args.confidence, 0.95), pool_alpha: n1(args.pool_alpha, 0.25), lower: o(args.lower), upper: o(args.upper), drift_pct: o(args.drift_pct), model: args.model == null ? 'auto' : String(args.model) };
    if (!Number.isFinite(a.confidence) || a.confidence <= 0.5 || a.confidence >= 1) throw new Error('confidence must be between 0.5 and 1 (exclusive)');
    if (!Number.isFinite(a.pool_alpha) || a.pool_alpha <= 0 || a.pool_alpha >= 1) throw new Error('pool_alpha must be between 0 and 1');
    if (a.lower != null && !Number.isFinite(a.lower)) throw new Error('lower must be a number');
    if (a.upper != null && !Number.isFinite(a.upper)) throw new Error('upper must be a number');
    if (a.lower != null && a.upper != null && a.lower >= a.upper) throw new Error('lower must be below upper');
    if (a.log && ((a.lower != null && a.lower <= 0) || (a.upper != null && a.upper <= 0))) throw new Error('on the log scale the acceptance limits must be above 0');
    if (a.drift_pct != null && (!Number.isFinite(a.drift_pct) || a.drift_pct <= 0)) throw new Error('drift_pct must be positive');
    if (!['auto', 'separate', 'common_slope', 'pooled'].includes(a.model)) throw new Error('model must be auto, separate, common_slope or pooled');
    return a;
  }

  // One fitted line: ybar + b (t - c) with variance s^2 (1/m + (t - c)^2 / sxx)
  function line(label, yb, b, cc, m, sxx, s, df, t0, tmax, a, lims) {
    const pred = (t) => yb + b * (t - cc);
    const se = (t) => { const d = t - cc; return s * Math.sqrt(1 / m + (d * d) / sxx); };
    const cq = qt(a.confidence, df);
    const crossing = (side, limit) => {
      if (limit == null) return null;
      const viol = (t) => (side === 'lower' ? pred(t) - cq * se(t) < limit : pred(t) + cq * se(t) > limit);
      let tm = b !== 0 ? cc + (limit - yb) / b : null;
      if (tm != null && tm < t0) tm = null;
      const res = { limit: a.log ? Math.exp(limit) : limit, status: 'none', time: null, extrapolated: null, mean_time: tm };
      if (viol(t0)) { res.status = 'at_start'; res.time = t0; res.extrapolated = false; return res; }
      const hz = t0 + 4 * (tmax - t0); let prev = t0;
      for (let i = 1; i <= 400; i++) {
        const tt = t0 + ((hz - t0) * i) / 400;
        if (viol(tt)) {
          let lo = prev, hi = tt;
          for (let k = 0; k < 100; k++) { const mid = (lo + hi) / 2; if (viol(mid)) hi = mid; else lo = mid; }
          res.status = 'crossed'; res.time = hi; res.extrapolated = hi > tmax;
          return res;
        }
        prev = tt;
      }
      return res;
    };
    const loC = crossing('lower', lims.lower), upC = crossing('upper', lims.upper);
    const cand = [];
    if (loC && loC.status !== 'none') cand.push(loC.time);
    if (upC && upC.status !== 'none') cand.push(upC.time);
    const shelf = cand.length ? Math.min(...cand) : null;
    let side = null;
    if (shelf != null) side = loC && loC.status !== 'none' && loC.time === shelf ? 'lower' : 'upper';
    const slSe = s / Math.sqrt(sxx), tq = qt(1 - (1 - a.confidence) / 2, df);
    const tr = slSe > 0 ? b / slSe : null;
    const out = { lot: label, n: m, first_time: t0, last_time: tmax, intercept: yb - b * cc, intercept_se: s * Math.sqrt(1 / m + (cc * cc) / sxx), slope: b, slope_se: slSe,
      t_ratio: tr, prob_t: tr == null ? null : 2 * pt(-Math.abs(tr), df), slope_lower: b - tq * slSe, slope_upper: b + tq * slSe, rmse: s, df,
      shelf_time: shelf, shelf_side: side, shelf_extrapolated: shelf == null ? null : shelf > tmax, lower: loC, upper: upC };
    return { out, pred, se, cq };
  }

  R.ops.stability = (cols, args) => {
    const a = parseArgs(args);
    const tn = args.time, yn = args.y; const lotn = args.lot == null || args.lot === '' ? null : args.lot;
    let t = num(cols[tn]), y = num(cols[yn]); let row = t.map((_, i) => i);
    let g = lotn == null ? t.map(() => 'All rows') : chr(cols[lotn]);
    const ok = t.map((v, i) => v != null && y[i] != null && g[i] != null && g[i] !== '');
    const f = (arr) => arr.filter((_, i) => ok[i]);
    t = f(t); y = f(y); row = f(row); g = f(g);
    if (!y.length) throw new Error('no complete rows (time, measured value and lot all present)');
    if (a.log && y.some((v) => v <= 0)) throw new Error('log scale needs every measured value above 0');
    const z = a.log ? y.map(Math.log) : y;
    const lims = { lower: a.lower == null ? null : a.log ? Math.log(a.lower) : a.lower, upper: a.upper == null ? null : a.log ? Math.log(a.upper) : a.upper };
    const lots = sortedUnique(g);
    const lotOut = [], good = [], S = {};
    for (const lv of lots) {
      const idx = []; g.forEach((v, i) => { if (v === lv) idx.push(i); });
      const n = idx.length, tt = idx.map((i) => t[i]);
      const mn = Math.min(...tt), mx = Math.max(...tt);
      if (n < 3 || mx === mn) { lotOut.push({ lot: lv, n, message: `needs at least 3 rows and 2 distinct times (found ${n} rows, ${new Set(tt).size} distinct times)` }); continue; }
      S[lv] = sums(tt, idx.map((i) => z[i])); good.push(lv); lotOut.push({ lot: lv, n });
    }
    if (!good.length) throw new Error(lotOut[0].message);
    const k = good.length; const N = sum(good.map((l) => S[l].n));
    let notes = [];
    let rss3 = 0; for (const l of good) rss3 += rssOf(S[l], S[l].sxy / S[l].sxx);
    const df3 = N - 2 * k;
    const sxxW = sum(good.map((l) => S[l].sxx)), sxyW = sum(good.map((l) => S[l].sxy)), syyW = sum(good.map((l) => S[l].syy));
    const bW = sxyW / sxxW;
    let rss2 = syyW - bW * sxyW; if (rss2 < 1e-20 * syyW) rss2 = 0;
    const df2 = N - k - 1;
    const tall = [], zall = []; for (const l of good) g.forEach((v, i) => { if (v === l) { tall.push(t[i]); zall.push(z[i]); } });
    const sa = sums(tall, zall); const rss1 = rssOf(sa, sa.sxy / sa.sxx); const df1 = N - 2;
    const t0All = Math.min(...tall), tmaxAll = Math.max(...tall);
    const tr = (l) => { const v = []; g.forEach((q, i) => { if (q === l) v.push(t[i]); }); return [Math.min(...v), Math.max(...v)]; };
    const mkSep = () => {
      const ls = [];
      for (const l of good) { const s = S[l], rg = tr(l), dfl = s.n - 2; const sl = Math.sqrt(rssOf(s, s.sxy / s.sxx) / dfl); ls.push(line(l, s.ybar, s.sxy / s.sxx, s.tbar, s.n, s.sxx, sl, dfl, rg[0], rg[1], a, lims)); }
      return { name: 'separate', df: df3, rmse: k === 1 ? ls[0].out.rmse : df3 >= 1 ? Math.sqrt(rss3 / df3) : null, lines: ls };
    };
    const mkCommon = () => {
      const s = Math.sqrt(rss2 / df2); const ls = [];
      for (const l of good) { const q = S[l], rg = tr(l); ls.push(line(l, q.ybar, bW, q.tbar, q.n, sxxW, s, df2, rg[0], rg[1], a, lims)); }
      return { name: 'common_slope', df: df2, rmse: s, lines: ls };
    };
    const mkPooled = () => {
      const s = Math.sqrt(rss1 / df1);
      return { name: 'pooled', df: df1, rmse: s, lines: [line('All lots', sa.ybar, sa.sxy / sa.sxx, sa.tbar, N, sa.sxx, s, df1, t0All, tmaxAll, a, lims)] };
    };
    const models = { separate: mkSep() };
    if (k >= 2 && df2 >= 1) models.common_slope = mkCommon();
    if (k >= 2 && df1 >= 1) models.pooled = mkPooled();
    let pool = null, decision = 'separate';
    if (k >= 2) {
      if (df3 < 1 || df2 < 1) notes.push('too few rows to test the poolability of lots (every lot needs more than 2 rows in total across lots)');
      else {
        const ssS = Math.max(0, rss2 - rss3), ssI = Math.max(0, rss1 - rss2);
        let fs = null, ps = null, fi = null, pi = null;
        if (rss3 > 0) { fs = (ssS / (k - 1)) / (rss3 / df3); ps = pf(fs, k - 1, df3, false); }
        if (rss2 > 0) { fi = (ssI / (k - 1)) / (rss2 / df2); pi = pf(fi, k - 1, df2, false); }
        const slopesPool = ps != null && ps >= a.pool_alpha, intPool = pi != null && pi >= a.pool_alpha;
        decision = !slopesPool ? 'separate' : !intPool ? 'common_slope' : 'pooled';
        if (ps == null) notes.push("the lots' lines fit exactly, so the slopes cannot be tested; separate lines are used");
        pool = { k, n: N, alpha: a.pool_alpha,
          slopes: { ss: ssS, df: k - 1, den_ss: rss3, den_df: df3, f_ratio: fs, prob_f: ps, pooled: slopesPool },
          intercepts: { ss: ssI, df: k - 1, den_ss: rss2, den_df: df2, f_ratio: fi, prob_f: pi, pooled: slopesPool ? intPool : null },
          decision };
      }
    }
    let used = a.model;
    if (used === 'auto') used = models[decision] ? decision : 'separate';
    if (!models[used]) throw new Error(k < 2 ? `model '${used}' needs at least 2 usable lots` : `model '${used}' cannot be fitted with these rows`);
    const hasLim = a.lower != null || a.upper != null;
    const summ = (m) => {
      const lines = m.lines.map((q) => q.out);
      let best = null, who = null, ex = null;
      const st = lines.map((q) => q.shelf_time);
      if (st.some((v) => v != null)) { const mn = Math.min(...st.filter((v) => v != null)); const j = st.findIndex((v) => v === mn); best = st[j]; who = lines[j].lot; ex = lines[j].shelf_extrapolated; }
      return { name: m.name, df: m.df, rmse: m.rmse, lines, shelf_time: best, limiting: who, extrapolated: ex };
    };
    const modelsOut = {}; for (const key of Object.keys(models)) modelsOut[key] = summ(models[key]);
    const changes = []; const P = { time: [], y: [], row: [], lot: [], change_pct: [] };
    lotOut.forEach((lo, i) => {
      const l = lo.lot; if (!good.includes(l)) return;
      const idx = []; g.forEach((v, q) => { if (v === l) idx.push(q); });
      const tt = idx.map((q) => t[q]), yy = idx.map((q) => y[q]);
      const tFirst = Math.min(...tt); const atFirst = yy.filter((_, q) => tt[q] === tFirst); const base = sum(atFirst) / atFirst.length;
      const q = models.separate.lines[good.indexOf(l)].out, s = S[l];
      Object.assign(lotOut[i], { first_time: tFirst, last_time: Math.max(...tt), n_times: new Set(tt).size, baseline: base, intercept: q.intercept, slope: q.slope, slope_se: q.slope_se,
        slope_lower: q.slope_lower, slope_upper: q.slope_upper, t_ratio: q.t_ratio, prob_t: q.prob_t, rmse: q.rmse, df: q.df,
        r2: s.syy > 0 ? 1 - rssOf(s, s.sxy / s.sxx) / s.syy : null,
        slope_pct: a.log ? 100 * (Math.exp(q.slope) - 1) : base !== 0 ? (100 * q.slope) / Math.abs(base) : null });
      for (const u of [...new Set(tt)].sort((p, r) => p - r)) {
        const at = yy.filter((_, r) => tt[r] === u); const m = sum(at) / at.length;
        const pct = base !== 0 ? (100 * (m - base)) / Math.abs(base) : null;
        changes.push({ lot: l, time: u, n: at.length, mean: m, change_pct: pct, outside: pct == null || a.drift_pct == null ? null : Math.abs(pct) > a.drift_pct });
      }
      idx.forEach((q2, r) => { P.time.push(tt[r]); P.y.push(yy[r]); P.row.push(row[q2]); P.lot.push(l); P.change_pct.push(base !== 0 ? (100 * (yy[r] - base)) / Math.abs(base) : null); });
    });
    const mu = models[used], sh = modelsOut[used].lines;
    let tend = tmaxAll; const cap = tmaxAll + (tmaxAll - t0All);
    for (const q of sh) if (q.shelf_time != null && q.shelf_time > tend) tend = Math.min(q.shelf_time, cap);
    const grid = Array.from({ length: 60 }, (_, i) => t0All + ((tend - t0All) * i) / 59);
    const back = (v) => (a.log ? Math.exp(v) : v);
    const curves = mu.lines.map((q) => ({ lot: q.out.lot, fit: grid.map((u) => back(q.pred(u))), lower_bound: grid.map((u) => back(q.pred(u) - q.cq * q.se(u))), upper_bound: grid.map((u) => back(q.pred(u) + q.cq * q.se(u))) }));
    if (k >= 2 && pool && used !== decision) notes.push(`model '${used}' was chosen by the user; the poolability tests point to '${decision}'`);
    if (!hasLim) notes.push('no acceptance limit given, so no shelf life is computed');
    if (sh.some((q) => q.shelf_extrapolated === true)) notes.push('a shelf life beyond the longest observed time is an extrapolation of the fitted line');
    if (sh.some((q) => [q.lower, q.upper].some((c) => c && c.status === 'none'))) notes.push('the one-sided bound does not reach a limit within 4 spans of the observed times for at least one line');
    notes = [...new Set(notes)];
    return { kind: 'stability', time: tn, y: yn, lot: lotn, log: a.log, confidence: a.confidence, pool_alpha: a.pool_alpha, lower: a.lower, upper: a.upper, drift_pct: a.drift_pct,
      model_requested: a.model, model_used: used, n: N, n_lots: k, lots: lotOut, poolability: pool, decision: k >= 2 ? decision : null, models: modelsOut, changes, points: P, grid, curves,
      shelf_time: modelsOut[used].shelf_time, limiting: modelsOut[used].limiting, notes };
  };

  // Harness only: the per-lot fits and the two analysis-of-covariance tests in the shape of op_stability_lm_reference (R answers with lm and anova).
  R.ops.stability_lm_reference = (cols, args) => {
    const a = parseArgs(args);
    const t0 = num(cols[args.time]), y0 = num(cols[args.y]); const lotn = args.lot == null || args.lot === '' ? null : args.lot;
    const g0 = lotn == null ? t0.map(() => 'All rows') : chr(cols[lotn]);
    const ok = t0.map((v, i) => v != null && y0[i] != null && g0[i] != null && g0[i] !== '');
    const t = t0.filter((_, i) => ok[i]), g = g0.filter((_, i) => ok[i]); const z = y0.filter((_, i) => ok[i]).map((v) => (a.log ? Math.log(v) : v));
    const lots = [];
    for (const lv of sortedUnique(g)) {
      const idx = []; g.forEach((v, i) => { if (v === lv) idx.push(i); });
      const tt = idx.map((i) => t[i]); if (idx.length < 3 || new Set(tt).size < 2) continue;
      const s = sums(tt, idx.map((i) => z[i])); const df = s.n - 2; const b = s.sxy / s.sxx; const rmse = Math.sqrt(rssOf(s, b) / df);
      const se = rmse / Math.sqrt(s.sxx); const tq = qt(1 - (1 - a.confidence) / 2, df); const tr = b / se;
      lots.push({ lot: lv, df, intercept: s.ybar - b * s.tbar, slope: b, slope_se: se, t_ratio: tr, prob_t: 2 * pt(-Math.abs(tr), df), rmse, r2: 1 - rssOf(s, b) / s.syy,
        slope_lower: b - tq * se, slope_upper: b + tq * se, lower_bound_mid: s.ybar - qt(a.confidence, df) * rmse * Math.sqrt(1 / s.n) });
    }
    const out = { kind: 'stability_lm_reference', lots };
    const goodL = sortedUnique(g).filter((v) => { const tt = t.filter((_, i) => g[i] === v); return tt.length >= 3 && new Set(tt).size >= 2; });
    if (goodL.length >= 2) {
      const r = R.ops.stability(cols, { ...args, model: 'auto' });
      const p = r.poolability; if (!p) return out;
      out.slopes = { f_ratio: p.slopes.f_ratio, prob_f: p.slopes.prob_f, df: p.slopes.df, den_df: p.slopes.den_df };
      out.intercepts = { f_ratio: p.intercepts.f_ratio, prob_f: p.intercepts.prob_f, df: p.intercepts.df, den_df: p.intercepts.den_df };
      out.common = { slope: r.models.common_slope.lines[0].slope, rmse: r.models.common_slope.rmse, df: r.models.common_slope.df };
      const pl = r.models.pooled.lines[0];
      out.pooled = { slope: pl.slope, intercept: pl.intercept, rmse: r.models.pooled.rmse, df: r.models.pooled.df };
    }
    return out;
  };
})(typeof StemleafR !== 'undefined' ? StemleafR : window.StemleafR);
