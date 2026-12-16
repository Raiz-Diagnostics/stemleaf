/* Stemleaf: assumption checks, advice, equivalence tests and effect sizes for Y by X and Matched Pairs, in JavaScript
   for saved documents (html=true) with no server behind them. Matches server/r/op_assumptions.R item by item (the advice
   rules, their wording and the methods with their sources are documented at the top of that file);
   server/r/compare.mjs assumptions proves it against R (1e-9 relative, advice text exactly).
   Ops: oneway_extras, bivariate_extras, matched_pairs_extras. Uses what the other layers export: Shapiro-Wilk
   (R.tests.shapiroWilk), R.algo.lmFit, R.algo.varianceTests and R.algo.lackOfFit (kit-r-fit.js, read at call time), R.algo.fmtG. */
(function (R) {
  'use strict';
  const { mean, sd } = R.stats;
  const { pt, qt, pchisq, qnorm, lgamma } = R.dist;
  const PAIR_LIMIT = 12;

  const num = (v) => v.map((x) => (x == null ? null : typeof x === 'number' ? x : Number.isFinite(Number(x)) && String(x).trim() !== '' ? Number(x) : null));
  const chr = (v) => v.map((x) => (x == null ? null : String(x)));
  const sortedLevels = (vals) => [...new Set(vals)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const sum = (a) => { let s = 0; for (const v of a) s += v; return s; };
  const finite = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const ptxt = (p) => (p < 0.0001 ? 'p < .0001' : `p = ${p.toFixed(4)}`);
  const g3 = (v, d = 3) => R.algo.fmtG(v, d);
  const pl = (n, one, many) => (n === 1 ? one : many);
  const list = (v, k = 5) => { v = v.map(String); return v.length <= k ? v.join(', ') : `${v.slice(0, k).join(', ')} and ${v.length - k} more`; };

  function sw(x) {
    const n = x.length; if (n < 3 || n > 5000) return null;
    let lo = Infinity, hi = -Infinity; for (const v of x) { if (v < lo) lo = v; if (v > hi) hi = v; }
    if (hi - lo < 1e-10) return null;
    const r = R.tests.shapiroWilk(x);
    return r ? { w: r.w, p: r.p, n } : null;
  }
  const RANK = { caution: 0, note: 1, ok: 2 };
  function pusher() {
    const lines = [], ok = [];
    return {
      push(level, text, option) { const it = { level, text }; if (option != null) it.option = option; lines.push(it); },
      pass(text) { ok.push(text); },
      done() {
        if (ok.length) lines.push({ level: 'ok', text: `No problem found with: ${ok.join('; ')}.` });
        return lines.map((l, i) => [l, i]).sort((a, b) => RANK[a[0].level] - RANK[b[0].level] || a[1] - b[1]).map((p) => p[0]);
      },
    };
  }
  const hedgesJ = (m) => (m >= 2 ? Math.exp(lgamma(m / 2) - 0.5 * Math.log(m / 2) - lgamma((m - 1) / 2)) : NaN);
  // Interval for a standardized difference by inversion of the noncentral t (Steiger and Fouladi 1997; Cumming and Finch 2001), the
  // same steps as asm_nct_interval in r/op_assumptions.R: t = delta h, limits of ncp where pt(t, df, ncp) = 1 - alpha/2 and alpha/2,
  // Brent's zeroin (R.algo.zeroin, tol 1e-12, 1000 iterations) in a bracket that starts at t -/+ 8 and doubles its distance from t up
  // to six times; delta = ncp / h; NaN when no bracket is found. pnt (kit-r-doe.js) and zeroin (kit-r-fit.js) are read at call time.
  function nctRoot(t, df, p) {
    const f = (ncp) => R.algo.pnt(t, df, ncp, true) - p;            // decreasing in ncp
    const bracketed = (lo, hi) => f(lo) > 0 && f(hi) < 0;
    let lo = t - 8, hi = t + 8, step = 8;
    for (let k = 1; k <= 6; k++) {
      if (bracketed(lo, hi)) break;
      step *= 2;
      if (!(f(lo) > 0)) lo = t - step;
      if (!(f(hi) < 0)) hi = t + step;
    }
    if (!bracketed(lo, hi)) return NaN;
    return R.algo.zeroin(f, lo, hi, 1e-12, 1000);
  }
  const nctInterval = (t, df, h, alpha) => [nctRoot(t, df, 1 - alpha / 2) / h, nctRoot(t, df, alpha / 2) / h];
  function tost(diff, se, df, margin, alpha) {
    const tq = qt(1 - alpha, df); let pl_, pu;
    if (se > 0) { pl_ = pt((diff + margin) / se, df, false); pu = pt((diff - margin) / se, df); }
    else { pl_ = diff > -margin ? 0 : 1; pu = diff < margin ? 0 : 1; }
    const p = Math.max(pl_, pu);
    return { difference: diff, std_error: se, df, lower: diff - tq * se, upper: diff + tq * se, ci_level: 1 - 2 * alpha, margin, p_lower: pl_, p_upper: pu, p, equivalent: p < alpha };
  }

  // ---------- oneway ----------
  function adviceOneway(a) {
    const P = pusher();
    const vp = a.variance ? a.variance.brown_forsythe_p : null;
    if (vp != null) {
      if (vp < 0.05) P.push('caution', `Group variances differ (Brown-Forsythe ${ptxt(vp)}). Student's t and the pooled-variance F test assume equal variances; Welch's test does not.`, 'unequal_var');
      else P.pass(`equal variances (Brown-Forsythe ${ptxt(vp)})`);
    }
    const s = a.normality.residuals;
    if (s != null) {
      if (s.p < 0.05) {
        if (a.n < 30) P.push('caution', `Residuals depart from normality (Shapiro-Wilk ${ptxt(s.p)}) and the sample is small (n = ${a.n}). The t and F tests may be unreliable; a rank test does not assume normality.`, 'wilcoxon');
        else P.push('note', `Residuals depart from normality (Shapiro-Wilk ${ptxt(s.p)}). With n = ${a.n} the F test is fairly robust unless the departure is severe or the group sizes differ a lot.`, 'wilcoxon');
      } else P.pass(`normal residuals (Shapiro-Wilk ${ptxt(s.p)})`);
    }
    const o = a.outliers;
    if (o != null) {
      if (o.count > 0) P.push('note', `${o.count} ${pl(o.count, 'observation has', 'observations have')} an externally studentized residual above 3 in absolute value (${pl(o.count, 'row', 'rows')} ${list(o.items.map((i) => i.row + 1), 3)}). Check ${pl(o.count, 'it', 'them')} before trusting the means.`);
      else P.pass('no outliers by studentized residual');
    }
    const b = a.balance; let flagged = false;
    if (b.singletons.length) { flagged = true; P.push('caution', `Levels with a single observation: ${list(b.singletons)}. They add nothing to the error estimate and have no spread of their own.`); }
    if (b.small.length) { flagged = true; P.push('note', `Small groups (n < 5): ${list(b.small.map((q) => `${q.level} (${q.n})`))}. The normality and variance checks have little power here.`); }
    if (b.ratio > 3) { flagged = true; P.push('note', `Group sizes are unbalanced (largest / smallest = ${g3(b.ratio, 3)}). Unequal variances then distort the pooled tests more.`, 'unequal_var'); }
    if (!flagged) P.pass('group sizes');
    return P.done();
  }

  R.ops.oneway_extras = (cols, args) => {
    const eint = args.effect_interval === 'normal' ? 'normal' : 'noncentral_t';   // interval method for d and g (see op_assumptions.R)
    let y = num(cols[args.y] || []); const gAll = chr(cols[args.x] || []);
    if (args.log_y === true) y = y.map((v) => (v != null && v > 0 ? Math.log10(v) : null));
    const ys = [], gs = [], row = [];
    for (let i = 0; i < y.length; i++) if (y[i] != null && gAll[i] != null && gAll[i] !== '') { ys.push(y[i]); gs.push(gAll[i]); row.push(i); }
    const n = ys.length, lv = sortedLevels(gs), k = lv.length;
    if (k < 2) return { error: 'X needs at least 2 levels' };
    const idx = gs.map((g) => lv.indexOf(g));
    const grp = lv.map((_, j) => ys.filter((_, i) => idx[i] === j));
    const ns = grp.map((v) => v.length), ms = grp.map((v) => mean(v));
    const sds = grp.map((v) => (v.length > 1 ? sd(v) : null));
    const e = ys.map((v, i) => v - ms[idx[i]]);
    const sse = sum(e.map((v) => v * v)); const dfe = n - k; const my = mean(ys); const sst = sum(ys.map((v) => (v - my) ** 2)); const ssm = sst - sse;
    const mse = dfe > 0 ? sse / dfe : NaN;
    const res = { n, k };

    const gsw = [];
    for (let j = 0; j < k; j++) if (ns[j] >= 3) { const s = sw(grp[j]); gsw.push({ level: lv[j], n: ns[j], w: s ? s.w : null, p: s ? s.p : null }); }
    let vt = null;
    if (n > k) { try { vt = R.algo.varianceTests(ys, gs, lv); } catch (err) { vt = null; } }
    const tp = (name) => { const t = vt.tests.find((z) => z.test === name); return t ? finite(t.prob) : null; };
    const variance = vt == null ? null : { brown_forsythe_p: tp('Brown-Forsythe'), levene_p: tp('Levene'), bartlett_p: tp('Bartlett') };
    let outl = null;
    if (dfe >= 2 && Number.isFinite(mse) && mse > 0) {
      const keep = []; for (let i = 0; i < n; i++) if (1 / ns[idx[i]] < 1) keep.push(i);
      const tt = keep.map((i) => { const r = e[i] / Math.sqrt(mse * (1 - 1 / ns[idx[i]])); const den = dfe - r * r; return den > 0 ? r * Math.sqrt((dfe - 1) / den) : Math.sign(r) * Infinity; });
      const flag = []; tt.forEach((v, q) => { if (Math.abs(v) > 3) flag.push(q); });
      flag.sort((p, q) => Math.abs(tt[q]) - Math.abs(tt[p]) || p - q);
      outl = { threshold: 3, count: flag.length, items: flag.slice(0, 5).map((q) => { const i = keep[q]; return { row: row[i], level: gs[i], residual: e[i], studentized: tt[q] }; }) };
    }
    const bal = { min_n: Math.min(...ns), max_n: Math.max(...ns), ratio: Math.max(...ns) / Math.min(...ns),
      singletons: lv.filter((_, j) => ns[j] === 1), small: lv.map((l, j) => ({ level: l, n: ns[j] })).filter((q) => q.n >= 2 && q.n < 5) };
    const asm = { n, k, normality: { residuals: sw(e), groups: gsw }, variance, outliers: outl, balance: bal };
    res.assumptions = asm; res.advice = adviceOneway(asm);

    const omRaw = dfe > 0 && Number.isFinite(mse) && sst + mse > 0 ? (ssm - (k - 1) * mse) / (sst + mse) : NaN;
    const es = { eta_squared: sst > 0 ? ssm / sst : null, omega_squared: Number.isFinite(omRaw) ? Math.max(0, omRaw) : null, omega_squared_raw: finite(omRaw), interval_method: eint, interval_level: 0.95, pairs: null };
    if (k <= PAIR_LIMIT) {
      const pr = [], zq = qnorm(0.975);
      for (let i = 0; i < k - 1; i++) for (let j = i + 1; j < k; j++) {
        const n1 = ns[i], n2 = ns[j], m = n1 + n2 - 2, md = ms[i] - ms[j];
        const it = { level: lv[i], level2: lv[j], n1, n2, difference: md };
        if (m >= 1) {
          const sp = Math.sqrt(((n1 - 1) * (n1 > 1 ? sds[i] ** 2 : 0) + (n2 - 1) * (n2 > 1 ? sds[j] ** 2 : 0)) / m);
          if (sp > 0) {
            const d = md / sp; let lim;
            if (eint === 'normal') { const sed = Math.sqrt((n1 + n2) / (n1 * n2) + d * d / (2 * (n1 + n2))); lim = [d - zq * sed, d + zq * sed]; }
            else { const hh = Math.sqrt(n1 * n2 / (n1 + n2)); lim = nctInterval(d * hh, m, hh, 0.05); }
            it.pooled_sd = sp; it.cohen_d = d; it.d_lower = lim[0]; it.d_upper = lim[1];
            const J = hedgesJ(m);
            if (Number.isFinite(J)) { it.hedges_g = J * d; it.g_lower = J * lim[0]; it.g_upper = J * lim[1]; }
          }
        }
        pr.push(it);
      }
      es.pairs = pr;
    } else es.message = `pairwise effect sizes are shown for up to ${PAIR_LIMIT} levels`;
    res.effect_sizes = es;

    const mg = args.equivalence_margin == null ? null : Number(args.equivalence_margin);
    if (mg != null) {
      if (!Number.isFinite(mg) || mg <= 0) return { error: 'equivalence_margin must be positive' };
      const welch = args.equivalence_unequal_var === true, alpha = 0.05;
      const eq = { margin: mg, alpha, level: 1 - 2 * alpha, method: welch ? 'Welch' : 'pooled' };
      if (k > PAIR_LIMIT) eq.message = `equivalence tests are shown for up to ${PAIR_LIMIT} levels`;
      else if (!welch && dfe < 1) eq.message = 'the pooled error needs at least one residual degree of freedom';
      else {
        const pr = [];
        for (let i = 0; i < k - 1; i++) for (let j = i + 1; j < k; j++) {
          const md = ms[i] - ms[j]; const it = { level: lv[i], level2: lv[j] }; let se, df;
          if (welch) {
            if (ns[i] < 2 || ns[j] < 2) { it.message = "Welch's test needs at least 2 observations in each level"; pr.push(it); continue; }
            const v1 = sds[i] ** 2 / ns[i], v2 = sds[j] ** 2 / ns[j]; se = Math.sqrt(v1 + v2);
            df = v1 + v2 > 0 ? (v1 + v2) ** 2 / (v1 * v1 / (ns[i] - 1) + v2 * v2 / (ns[j] - 1)) : ns[i] + ns[j] - 2;
          } else { se = Math.sqrt(mse * (1 / ns[i] + 1 / ns[j])); df = dfe; }
          pr.push({ ...it, ...tost(md, se, df, mg, alpha) });
        }
        eq.pairs = pr;
      }
      res.equivalence = eq;
    }
    return res;
  };

  // ---------- bivariate ----------
  function adviceBivariate(a) {
    const P = pusher();
    const s = a.residual_normality;
    if (s != null) {
      if (s.p < 0.05) {
        if (a.n < 30) P.push('caution', `Residuals depart from normality (Shapiro-Wilk ${ptxt(s.p)}) and n = ${a.n} is small. The t tests, F test and prediction limits may be unreliable; the nonparametric correlation (Spearman, Kendall) does not assume normality.`, 'nonpar');
        else P.push('note', `Residuals depart from normality (Shapiro-Wilk ${ptxt(s.p)}). With n = ${a.n} the tests and confidence limits are fairly robust; prediction limits are not.`);
      } else P.pass(`normal residuals (Shapiro-Wilk ${ptxt(s.p)})`);
    }
    const bp = a.breusch_pagan;
    if (bp != null) {
      if (bp.p < 0.05) P.push('caution', `Residual spread changes with X (studentized Breusch-Pagan ${ptxt(bp.p)}). Standard errors, confidence limits and prediction limits assume constant variance; consider a log transform of Y or a weighted fit.`);
      else P.pass(`constant variance (Breusch-Pagan ${ptxt(bp.p)})`);
    }
    const inf = a.influence;
    if (inf != null) {
      if (inf.count > 0) P.push(inf.max > 1 ? 'caution' : 'note', `${inf.count} ${pl(inf.count, 'point has', 'points have')} Cook's distance above 4/n = ${g3(inf.threshold, 3)} (largest ${g3(inf.max, 3)} at row ${inf.items[0].row + 1}). Exclude ${pl(inf.count, 'it', 'them')} in the Rows panel to see how much the fit moves.`);
      else P.pass("no influential points (Cook's distance)");
    }
    const lf = a.lack_of_fit;
    if (lf != null && lf.prob_f != null) {
      if (lf.prob_f < 0.05) {
        const nxt = a.degree === 1 ? 'poly2' : a.degree === 2 ? 'poly3' : null;
        P.push('caution', `Lack of fit is significant (${ptxt(lf.prob_f)}): ${a.degree === 1 ? 'a straight line' : 'this polynomial'} may not describe the relation between X and Y.`, nxt);
      } else P.pass(`no lack of fit (${ptxt(lf.prob_f)})`);
    }
    return P.done();
  }

  R.ops.bivariate_extras = (cols, args) => {
    let x = num(cols[args.x] || []), y = num(cols[args.y] || []);
    if (args.log_x === true) x = x.map((v) => (v != null && v > 0 ? Math.log10(v) : null));
    if (args.log_y === true) y = y.map((v) => (v != null && v > 0 ? Math.log10(v) : null));
    const xs = [], ys = [], row = [];
    for (let i = 0; i < x.length; i++) if (x[i] != null && y[i] != null) { xs.push(x[i]); ys.push(y[i]); row.push(i); }
    const n = xs.length; if (n < 3) return { error: 'fewer than 3 complete pairs' };
    const degree = args.degree == null ? 1 : Math.trunc(Number(args.degree));
    const p = degree + 1, dfe = n - p;
    const msg = (text) => ({ assumptions: { n, degree, message: text }, advice: [{ level: 'note', text }] });
    const sx = sd(xs);
    if (!(sx > 0)) return msg('X has no variation, so no fit can be checked.');
    if (dfe < 1) return msg(`n = ${n} leaves no residual degrees of freedom for a degree ${degree} fit, so the assumptions cannot be checked.`);
    const mx = mean(xs), z = xs.map((v) => (v - mx) / sx);
    const X = z.map((v) => { const r = [1]; for (let d = 1; d <= degree; d++) r.push(Math.pow(v, d)); return r; });
    const fit = R.algo.lmFit(X, ys);
    if (!fit) return msg('The X terms are collinear (too few distinct X values for this degree), so the assumptions cannot be checked.');
    const e = ys.map((v, i) => v - fit.fitted[i]); const rss = sum(e.map((v) => v * v)); const my = mean(ys); const tss = sum(ys.map((v) => (v - my) ** 2));
    if (rss <= 1e-18 * tss) return msg('The fit is exact to rounding error, so the residual checks do not apply.');
    const s2 = rss / dfe;
    const hat = X.map((r) => { let s = 0; for (let a = 0; a < p; a++) for (let b = 0; b < p; b++) s += r[a] * fit.inv[a][b] * r[b]; return s; });
    const e2 = e.map((v) => v * v); const m2 = mean(e2); const tss2 = sum(e2.map((v) => (v - m2) ** 2));
    let bp = null;
    if (tss2 > 0) {
      const f2 = R.algo.lmFit(X, e2);
      if (f2) { const lm = n * (1 - f2.rss / tss2); bp = { lm, df: degree, p: pchisq(lm, degree, false) }; }
    }
    const D = e2.map((v, i) => (1 - hat[i] > 1e-10 ? (v * hat[i]) / (p * s2 * (1 - hat[i]) ** 2) : null));
    const thr = 4 / n;
    const flag = []; D.forEach((v, i) => { if (v != null && v > thr) flag.push(i); });
    flag.sort((a, b) => D[b] - D[a] || a - b);
    let mxD = null; for (const v of D) if (v != null && (mxD == null || v > mxD)) mxD = v;
    const infl = { threshold: thr, count: flag.length, max: mxD, items: flag.slice(0, 5).map((i) => ({ row: row[i], x: xs[i], y: ys[i], cooks: D[i], leverage: hat[i] })) };
    const lof = R.algo.lackOfFit(xs, ys, rss, dfe, tss);
    const lr = lof ? lof.rows[0] : null;
    const asm = { n, degree, residual_normality: sw(e), breusch_pagan: bp, influence: infl,
      lack_of_fit: lr ? { df: lr.df, df_pure_error: lof.rows[1].df, f_ratio: lr.f_ratio, prob_f: lr.prob_f, max_rsq: lof.max_rsq } : null };
    return { assumptions: asm, advice: adviceBivariate(asm) };
  };

  // ---------- matched pairs ----------
  function adviceMp(a, opts) {
    const P = pusher();
    const s = a.normality;
    if (s != null) {
      if (s.p < 0.05) {
        if (a.n < 30) P.push('caution', `Differences depart from normality (Shapiro-Wilk ${ptxt(s.p)}) and n = ${a.n} is small. The paired t test and the limits of agreement assume normal differences; the signed-rank test does not.`);
        else P.push('note', `Differences depart from normality (Shapiro-Wilk ${ptxt(s.p)}). With n = ${a.n} the paired t test is fairly robust, but limits of agreement of the form bias +/- 1.96 SD may not cover 95% of the differences.`);
      } else P.pass(`normal differences (Shapiro-Wilk ${ptxt(s.p)})`);
    }
    const pb = a.proportional_bias;
    if (pb != null && pb.prob_t != null) {
      if (pb.prob_t < 0.05) {
        const cand = ['ba_percent', 'passing_bablok', 'deming'].filter((o) => !opts.includes(o));
        P.push('caution', `The difference changes with the size of the measurement (slope of difference on mean = ${g3(pb.slope, 3)}, ${ptxt(pb.prob_t)}). One bias and fixed limits of agreement may mislead; use limits on percentage differences (or the log scale), or a regression approach (Passing-Bablok, Deming).`, cand.length ? cand[0] : null);
      } else P.pass(`no proportional bias (${ptxt(pb.prob_t)})`);
    }
    if (a.constant === true) P.push('note', 'Every difference is the same value, so normality cannot be assessed and the t test is not defined.');
    if (a.n < 30) P.push('note', `Small sample (n = ${a.n}): the limits of agreement are imprecise; read them with their confidence limits.`, !opts.includes('bland_altman') && !opts.includes('ba_percent') ? 'bland_altman' : null);
    return P.done();
  }

  function mpReport(y1In, y2In, opts, alpha, margin, eint = 'noncentral_t') {
    const y1 = [], y2 = [];
    for (let i = 0; i < y1In.length; i++) if (y1In[i] != null && y2In[i] != null) { y1.push(y1In[i]); y2.push(y2In[i]); }
    const n = y1.length;
    if (n < 2) return { message: `fewer than 2 complete pairs (${n})` };
    const d = y2.map((v, i) => v - y1[i]), m = y2.map((v, i) => (v + y1[i]) / 2); const md = mean(d), sdd = sd(d);
    const out = {};
    let pb = null;
    if (n >= 3) {
      const mm = mean(m); const sxx = sum(m.map((v) => (v - mm) ** 2));
      if (sxx > 0) {
        let sxy = 0; for (let i = 0; i < n; i++) sxy += (m[i] - mm) * (d[i] - md);
        const syy = sum(d.map((v) => (v - md) ** 2)); const b = sxy / sxx, a0 = md - b * mm;
        const rss = sum(d.map((v, i) => (v - a0 - b * m[i]) ** 2)); const df = n - 2, se = Math.sqrt(rss / df) / Math.sqrt(sxx), tq = qt(1 - alpha / 2, df);
        pb = { n, slope: b, intercept: a0, std_error: se, level: 1 - alpha, lower: b - tq * se, upper: b + tq * se, rsquare: syy > 0 ? (sxy * sxy) / (sxx * syy) : null };
        if (syy > 0) {
          if (rss <= 1e-18 * syy) pb.prob_t = 0;
          else { const tr = b / se; pb.t_ratio = tr; pb.prob_t = 2 * pt(-Math.abs(tr), df); }
        }
      }
    }
    const constant = sdd === 0;
    const a = { n, normality: constant ? null : sw(d), proportional_bias: pb, constant };
    out.assumptions = a; out.advice = adviceMp(a, opts);
    if (!constant) {
      const dz = md / sdd; let lim;
      if (eint === 'normal') { const sed = Math.sqrt(1 / n + dz * dz / (2 * n)), zq = qnorm(1 - alpha / 2); lim = [dz - zq * sed, dz + zq * sed]; }
      else lim = nctInterval(dz * Math.sqrt(n), n - 1, Math.sqrt(n), alpha);
      const es = { n, d_z: dz, lower: lim[0], upper: lim[1], level: 1 - alpha, interval_method: eint };
      const J = hedgesJ(n - 1);
      if (Number.isFinite(J)) { es.g_z = J * dz; es.g_lower = J * lim[0]; es.g_upper = J * lim[1]; }
      out.effect_size = es;
    } else out.effect_size = { n, message: 'every difference is the same value, so the standardized difference is not defined' };
    if (margin != null) out.equivalence = { alpha, ...tost(md, sdd / Math.sqrt(n), n - 1, margin, alpha) };
    return out;
  }

  R.ops.matched_pairs_extras = (cols, args) => {
    const alpha = args.alpha == null ? 0.05 : Number(args.alpha);
    if (!Number.isFinite(alpha) || alpha <= 0 || alpha >= 1) throw new Error('alpha must be between 0 and 1');
    const margin = args.equivalence_margin == null ? null : Number(args.equivalence_margin);
    if (margin != null && (!Number.isFinite(margin) || margin <= 0)) throw new Error('equivalence_margin must be positive');
    const opts = Array.isArray(args.options) ? args.options : args.options ? [args.options] : [];
    const eint = args.effect_interval === 'normal' ? 'normal' : 'noncentral_t';   // interval method for d_z and g_z
    const prs = args.pairs && args.pairs.length ? args.pairs : [{ y1: args.y1, y2: args.y2 }];
    const by = args.by == null || args.by === '' ? null : args.by;
    const g = by == null ? null : chr(cols[by]);
    const levelsBy = by == null ? [null] : sortedLevels(g.filter((v) => v != null && v !== ''));
    const reports = [];
    for (const p of prs) {
      const y1 = num(cols[p.y1]), y2 = num(cols[p.y2]);
      for (const lv of levelsBy) {
        const sel = by == null ? y1.map(() => true) : g.map((v) => v != null && v === lv);
        const f = (arr) => arr.filter((_, i) => sel[i]);
        reports.push(mpReport(f(y1), f(y2), opts, alpha, margin, eint));
      }
    }
    return { kind: 'matched_pairs_extras', reports };
  };
})(typeof StemleafR !== 'undefined' ? StemleafR : window.StemleafR);
