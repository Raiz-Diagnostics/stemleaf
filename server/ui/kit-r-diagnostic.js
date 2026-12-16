/* Stemleaf: diagnostic test performance (ROC curves, cutoff performance, likelihood ratios, kappa, calibration) in
   JavaScript, for saved documents (html=true) with no server behind them. Matches server/r/op_diagnostic.R item by
   item; server/r/compare.mjs diagnostic proves it against R. Ported numerics: the empirical ROC with pROC's midpoint
   thresholds, the trapezoidal AUC, DeLong's placement values with the variance and the covariance of two correlated
   AUCs, Wilson and Clopper-Pearson intervals (the latter through the beta quantile of kit-r.js), the log-method
   intervals of the likelihood ratios and the diagnostic odds ratio, PPV and NPV at another prevalence through the
   likelihood ratios, Cohen's kappa with its standard error per Fleiss, Cohen and Everitt (1969), McNemar's test
   with R's continuity correction, and Hosmer-Lemeshow calibration groups. */
(function (R) {
  'use strict';
  const { qnorm, pnorm, pchisq, qbeta } = R.dist;
  const { mean, colType } = R.stats;
  R.algo = R.algo || {};

  const num = (v) => v.map((x) => (x == null ? null : typeof x === 'number' ? x : Number.isFinite(Number(x)) && String(x).trim() !== '' ? Number(x) : null));
  const chr = (v) => v.map((x) => (x == null ? null : String(x)));
  const sortedUnique = (a) => [...new Set(a)].sort((p, q) => (p < q ? -1 : p > q ? 1 : 0));
  const sum = (a) => { let s = 0; for (const v of a) s += v; return s; };
  const NA = NaN;
  const fin = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : NA);
  const zq = () => qnorm(0.975);

  const wilson = (x, n) => {
    if (n <= 0) return [NA, NA];
    const z = zq(), p = x / n, d = 1 + z * z / n;
    const ctr = (p + z * z / (2 * n)) / d;
    const hw = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d;
    return [Math.max(0, ctr - hw), Math.min(1, ctr + hw)];
  };
  const clopperPearson = (x, n) => {
    if (n <= 0) return [NA, NA];
    return [x === 0 ? 0 : qbeta(0.025, x, n - x + 1), x === n ? 1 : qbeta(0.975, x + 1, n - x)];
  };
  const prop = (x, n, method) => {
    const ci = method === 'clopper_pearson' ? clopperPearson(x, n) : wilson(x, n);
    return { estimate: n > 0 ? x / n : NA, lower: ci[0], upper: ci[1] };
  };
  const logci = (est, se) => {
    if (!Number.isFinite(est) || est <= 0 || !Number.isFinite(se)) return [NA, NA];
    const z = zq(); return [Math.exp(Math.log(est) - z * se), Math.exp(Math.log(est) + z * se)];
  };

  function metrics(tp, fp, fn, tn, method, prev) {
    const n1 = tp + fn, n0 = tn + fp, N = n1 + n0;
    const sens = prop(tp, n1, method), spec = prop(tn, n0, method);
    const ppv = prop(tp, tp + fp, method), npv = prop(tn, tn + fn, method), acc = prop(tp + tn, N, method);
    const se = sens.estimate, sp = spec.estimate;
    const plr = fin(se / (1 - sp)), nlr = fin((1 - se) / sp), dor = fin((tp * tn) / (fp * fn));
    const plrCi = tp > 0 && fp > 0 ? logci(plr, Math.sqrt(1 / tp - 1 / n1 + 1 / fp - 1 / n0)) : [NA, NA];
    const nlrCi = fn > 0 && tn > 0 ? logci(nlr, Math.sqrt(1 / fn - 1 / n1 + 1 / tn - 1 / n0)) : [NA, NA];
    const dorCi = tp > 0 && fp > 0 && fn > 0 && tn > 0 ? logci(dor, Math.sqrt(1 / tp + 1 / fp + 1 / fn + 1 / tn)) : [NA, NA];
    const one = (est, ci = [NA, NA]) => ({ estimate: fin(est), lower: ci[0], upper: ci[1] });
    const out = {
      confusion: { tp, fp, fn, tn },
      sensitivity: sens, specificity: spec, ppv, npv, accuracy: acc,
      balanced_accuracy: one((se + sp) / 2),
      f1: one(2 * tp + fp + fn > 0 ? 2 * tp / (2 * tp + fp + fn) : NA),
      plr: one(plr, plrCi), nlr: one(nlr, nlrCi), dor: one(dor, dorCi),
      sample_prevalence: N > 0 ? n1 / N : NA,
    };
    if (prev != null) {
      const o0 = prev / (1 - prev);
      const ppvA = fin(se * prev / (se * prev + (1 - sp) * (1 - prev)));
      const npvA = fin(sp * (1 - prev) / (sp * (1 - prev) + (1 - se) * prev));
      const pa = (l) => (Number.isFinite(l) ? l * o0 / (1 + l * o0) : NA);
      const na = (l) => (Number.isFinite(l) ? 1 / (1 + l * o0) : NA);
      out.prevalence = prev;
      out.ppv_prevalence = { estimate: ppvA, lower: pa(plrCi[0]), upper: pa(plrCi[1]) };
      out.npv_prevalence = { estimate: npvA, lower: na(nlrCi[1]), upper: na(nlrCi[0]) };
    }
    return out;
  }

  function counts(s, y, cutoff, direction) {
    let tp = 0, fp = 0, fn = 0, tn = 0;
    for (let i = 0; i < s.length; i++) {
      const pp = direction === 'lower' ? s[i] <= cutoff : s[i] >= cutoff;
      if (pp) { if (y[i] === 1) tp++; else fp++; } else if (y[i] === 1) fn++; else tn++;
    }
    return [tp, fp, fn, tn];
  }

  function roc(s, y) {
    const u = sortedUnique(s).reverse(), k = u.length;
    let m = 0, n = 0; for (const v of y) { if (v === 1) m++; else n++; }
    const pos = new Map(u.map((v, i) => [v, i]));
    const tk = new Array(k).fill(0), fk = new Array(k).fill(0);
    for (let i = 0; i < s.length; i++) { if (y[i] === 1) tk[pos.get(s[i])]++; else fk[pos.get(s[i])]++; }
    const tp = [0], fp = [0];
    for (let j = 0; j < k; j++) { tp.push(tp[j] + tk[j]); fp.push(fp[j] + fk[j]); }
    const thr = [Infinity]; for (let j = 0; j < k - 1; j++) thr.push((u[j] + u[j + 1]) / 2); thr.push(-Infinity);
    return { thr, tp, fp, tpr: tp.map((v) => v / m), fpr: fp.map((v) => v / n), m, n };
  }
  const aucTrap = (fpr, tpr) => { let t = 0; for (let j = 1; j < fpr.length; j++) t += (fpr[j] - fpr[j - 1]) * (tpr[j] + tpr[j - 1]) / 2; return t; };

  // number of elements of the sorted array a that are < x (strict) or <= x
  const countLt = (a, x) => { let lo = 0, hi = a.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (a[mid] < x) lo = mid + 1; else hi = mid; } return lo; };
  const countLe = (a, x) => { let lo = 0, hi = a.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (a[mid] <= x) lo = mid + 1; else hi = mid; } return lo; };
  const numSort = (a) => a.slice().sort((p, q) => p - q);

  function placement(s, y) {
    const p = [], q = []; for (let i = 0; i < s.length; i++) (y[i] === 1 ? p : q).push(s[i]);
    const sp = numSort(p), sn = numSort(q), m = p.length, n = q.length;
    const v10 = p.map((x) => { const lt = countLt(sn, x), le = countLe(sn, x); return (lt + 0.5 * (le - lt)) / n; });
    const v01 = q.map((x) => { const hi = countLe(sp, x), lo = countLt(sp, x); return ((m - hi) + 0.5 * (hi - lo)) / m; });
    return { v10, v01, m, n };
  }
  const variance = (a) => { const n = a.length; if (n < 2) return NA; const mu = mean(a); let t = 0; for (const v of a) t += (v - mu) * (v - mu); return t / (n - 1); };
  const covar = (a, b) => { const n = a.length; if (n < 2) return NA; const ma = mean(a), mb = mean(b); let t = 0; for (let i = 0; i < n; i++) t += (a[i] - ma) * (b[i] - mb); return t / (n - 1); };

  function curve(label, score, group, sOrig, y, direction, cutoff, youden, method, prev) {
    const s = direction === 'lower' ? sOrig.map((v) => -v) : sOrig;
    const r = roc(s, y), k = r.thr.length - 1;
    const pl = placement(s, y);
    const auc = aucTrap(r.fpr, r.tpr);
    const va = pl.m > 1 && pl.n > 1 ? variance(pl.v10) / pl.m + variance(pl.v01) / pl.n : NA;
    const se = Number.isFinite(va) ? Math.sqrt(va) : NA;
    const z = zq();
    const ci = Number.isFinite(se) ? [Math.max(0, auc - z * se), Math.min(1, auc + z * se)] : [NA, NA];
    const J = r.tpr.map((v, i) => v - r.fpr[i]);
    const D = r.tpr.map((v, i) => (1 - v) * (1 - v) + r.fpr[i] * r.fpr[i]);
    let jy = 1, jc = 1; // 0-based interior indexes 1..k-1
    for (let j = 2; j < k; j++) { if (J[j] > J[jy]) jy = j; if (D[j] < D[jc]) jc = j; } // first maximum, as which.max
    const orig = (t) => (direction === 'lower' ? -t : t);
    const opt = (j) => ({ threshold: orig(r.thr[j]), sensitivity: r.tpr[j], specificity: 1 - r.fpr[j], youden: J[j], distance: Math.sqrt(D[j]) });
    const src = cutoff != null ? 'given' : youden ? 'youden' : 'closest';
    const cut = cutoff != null ? cutoff : orig(r.thr[youden ? jy : jc]);
    const cn = counts(sOrig, y, cut, direction);
    const out = {
      id: label, score, n: y.length, n_pos: r.m, n_neg: r.n,
      roc: {
        thr: r.thr.map((t) => (Number.isFinite(t) ? orig(t) : NA)), tp: r.tp, fp: r.fp, fpr: r.fpr, tpr: r.tpr,
        ppv: r.tp.map((t, i) => (t + r.fp[i] > 0 ? t / (t + r.fp[i]) : NA)),
        npv: r.tp.map((t, i) => { const tn = r.n - r.fp[i], fn = r.m - t; return tn + fn > 0 ? tn / (tn + fn) : NA; }),
        youden: J,
      },
      auc, auc_se: se, auc_lower: ci[0], auc_upper: ci[1],
      youden: opt(jy), closest: opt(jc), cutoff: cut, cutoff_source: src,
      at_cutoff: metrics(cn[0], cn[1], cn[2], cn[3], method, prev),
    };
    if (group != null) out.group = group;
    return { out, pl };
  }

  function kappa(tp, fp, fn, tn) {
    const N = tp + fp + fn + tn;
    const P = [[tp / N, fn / N], [fp / N, tn / N]]; // rows: truth (positive, negative); columns: predicted
    const r = [P[0][0] + P[0][1], P[1][0] + P[1][1]], cc = [P[0][0] + P[1][0], P[0][1] + P[1][1]];
    const po = P[0][0] + P[1][1], pe = r[0] * cc[0] + r[1] * cc[1];
    if (!(1 - pe > 0)) return { kappa: NA, se: NA, lower: NA, upper: NA, se_null: NA, z: NA, prob: NA, po, pe };
    const kap = (po - pe) / (1 - pe);
    let s1 = 0, s2 = 0;
    for (let i = 0; i < 2; i++) s1 += P[i][i] * (1 - (r[i] + cc[i]) * (1 - kap)) ** 2;
    for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) if (i !== j) s2 += P[i][j] * (cc[i] + r[j]) ** 2;
    const v = (s1 + (1 - kap) ** 2 * s2 - (kap - pe * (1 - kap)) ** 2) / (N * (1 - pe) ** 2);
    const se = Number.isFinite(v) && v >= 0 ? Math.sqrt(v) : NA;
    const v0 = (pe + pe * pe - (r[0] * cc[0] * (r[0] + cc[0]) + r[1] * cc[1] * (r[1] + cc[1]))) / (N * (1 - pe) ** 2);
    const se0 = Number.isFinite(v0) && v0 > 0 ? Math.sqrt(v0) : NA;
    const z = zq(), zz = Number.isFinite(se0) ? kap / se0 : NA;
    return { kappa: kap, se, lower: kap - z * se, upper: kap + z * se, se_null: se0, z: zz, prob: Number.isFinite(zz) ? 2 * pnorm(-Math.abs(zz)) : NA, po, pe };
  }

  function mcnemar(a, b) {
    let b1 = 0, c1 = 0; for (let i = 0; i < a.length; i++) { if (a[i] && !b[i]) b1++; if (!a[i] && b[i]) c1++; }
    if (b1 + c1 === 0) return { b: b1, c: c1, chisq: NA, df: 1, prob: NA };
    const yates = b1 !== c1 ? 1 : 0;
    const st = (Math.abs(b1 - c1) - yates) ** 2 / (b1 + c1);
    return { b: b1, c: c1, chisq: st, df: 1, prob: pchisq(st, 1, false) };
  }

  function calibration(name, p, y, method) {
    const n = p.length;
    if (p.some((v) => v < 0 || v > 1)) return { score: name, error: `score '${name}' has values outside [0, 1]; calibration needs probabilities of the positive level` };
    const g = n >= 50 ? 10 : Math.floor(n / 5);
    if (g < 3) return { score: name, error: `calibration needs at least 15 complete rows (have ${n})` };
    const o = p.map((_, i) => i).sort((a, b) => p[a] - p[b] || a - b);
    const gi = new Array(n); o.forEach((idx, r) => { gi[idx] = Math.floor((r * g) / n) + 1; });
    const rows = [];
    for (let q = 1; q <= g; q++) {
      let ng = 0, sp = 0, ob = 0;
      for (let i = 0; i < n; i++) if (gi[i] === q) { ng++; sp += p[i]; ob += y[i]; }
      const mp = sp / ng, ci = wilson(ob, ng);
      rows.push({ group: q, n: ng, mean_predicted: mp, observed: ob, expected: ng * mp, observed_rate: ob / ng, lower: ci[0], upper: ci[1] });
    }
    const terms = rows.map((q) => { const d = q.n * q.mean_predicted * (1 - q.mean_predicted); return d > 0 ? (q.observed - q.expected) ** 2 / d : NA; });
    const chi = terms.every((t) => Number.isFinite(t)) ? sum(terms) : NA;
    let br = 0; for (let i = 0; i < n; i++) br += (p[i] - y[i]) ** 2;
    return { score: name, n, groups: rows, brier: br / n, hosmer_lemeshow: { chisq: chi, df: g - 2, prob: Number.isFinite(chi) ? pchisq(chi, g - 2, false) : NA } };
  }

  R.ops.diagnostic = (cols, args) => {
    const arr = (v) => (v == null ? [] : Array.isArray(v) ? v.map(String) : [String(v)]);
    const scores = arr(args.scores), preds = arr(args.predicted);
    if (args.truth == null || args.truth === '') return { error: 'truth (the nominal column with the true class) is required' };
    if (!scores.length && !preds.length) return { error: 'give at least one score column (continuous) or a predicted column (nominal)' };
    if (preds.length > 2) return { error: 'at most two predicted columns can be compared' };
    if (scores.length > 8) return { error: 'at most 8 score columns can be overlaid' };
    const direction = args.direction === 'lower' ? 'lower' : 'higher';
    const method = args.ci_method === 'clopper_pearson' ? 'clopper_pearson' : 'wilson';
    const youden = args.youden !== false;
    const prev = args.prevalence == null ? null : Number(args.prevalence);
    if (prev != null && !(Number.isFinite(prev) && prev > 0 && prev < 1)) return { error: 'prevalence must be strictly between 0 and 1' };
    const cutoff = args.cutoff == null ? null : Number(args.cutoff);
    if (cutoff != null && !Number.isFinite(cutoff)) return { error: 'cutoff must be a number' };
    const by = args.by == null || args.by === '' ? null : String(args.by);
    for (const s of scores) if (colType(cols[s]) !== 'continuous') return { error: `score '${s}' is not a continuous column; a score must be numeric (use predicted for a nominal prediction)` };

    const tv = chr(cols[args.truth]);
    const total = tv.length;
    const ok = tv.map((v) => v != null && v !== '');
    const sv = {}; for (const s of scores) { sv[s] = num(cols[s]); sv[s].forEach((v, i) => { if (v == null) ok[i] = false; }); }
    const pv = {}; for (const s of preds) { pv[s] = chr(cols[s]); pv[s].forEach((v, i) => { if (v == null || v === '') ok[i] = false; }); }
    const bv = by ? chr(cols[by]) : null;
    if (bv) bv.forEach((v, i) => { if (v == null || v === '') ok[i] = false; });
    const ix = []; ok.forEach((v, i) => { if (v) ix.push(i); });
    const n = ix.length;
    const levels = sortedUnique(ix.map((i) => tv[i]));
    if (levels.length < 2) return { error: `truth '${args.truth}' has only one level among the complete rows; a diagnostic evaluation needs two` };
    if (levels.length > 2) return { error: `truth '${args.truth}' has ${levels.length} levels; only two levels are supported (name the positive one in positive)` };
    const pos = args.positive == null || args.positive === '' ? levels[1] : String(args.positive);
    if (!levels.includes(pos)) return { error: `positive level '${pos}' is not a level of '${args.truth}' (levels: ${levels.join(', ')})` };
    const neg = levels.find((l) => l !== pos);
    const y = ix.map((i) => (tv[i] === pos ? 1 : 0));
    const sc = {}; for (const s of scores) sc[s] = ix.map((i) => sv[s][i]);
    const grp = bv ? ix.map((i) => bv[i]) : null;
    const glev = grp ? sortedUnique(grp) : [];
    if (by && glev.length < 2) return { error: `by column '${by}' has fewer than two levels among the complete rows` };
    if (by && glev.length > 12) return { error: `by column '${by}' has ${glev.length} levels; at most 12 are supported` };

    const curves = [], skipped = [], comps = [], placements = {};
    const subsets = [{ level: null, ix: y.map((_, i) => i) }, ...glev.map((g) => ({ level: g, ix: grp.map((v, i) => (v === g ? i : -1)).filter((i) => i >= 0) }))];
    scores.forEach((nm, si) => {
      for (const sub of subsets) {
        const yy = sub.ix.map((i) => y[i]), ss = sub.ix.map((i) => sc[nm][i]);
        const label = sub.level == null ? nm : `${nm} [${by} = ${sub.level}]`;
        let np = 0; for (const v of yy) np += v;
        if (np < 1 || yy.length - np < 1) { skipped.push({ id: label, reason: 'needs at least one positive and one negative row' }); continue; }
        if (new Set(ss).size < 2) { skipped.push({ id: label, reason: 'the score has no variation' }); continue; }
        const { out, pl } = curve(label, nm, sub.level, ss, yy, direction, si === 0 ? cutoff : null, youden, method, prev);
        placements[label] = pl; curves.push(out);
      }
    });
    if (scores.length > 0 && curves.length === 0) return { error: 'no curve could be drawn: each group needs a positive and a negative row and a score with variation' };
    if (args.compare === true && scores.length >= 2) {
      for (const sub of subsets) {
        for (let a = 0; a < scores.length - 1; a++) for (let b = a + 1; b < scores.length; b++) {
          const la = sub.level == null ? scores[a] : `${scores[a]} [${by} = ${sub.level}]`;
          const lb = sub.level == null ? scores[b] : `${scores[b]} [${by} = ${sub.level}]`;
          const pa = placements[la], pb = placements[lb];
          if (!pa || !pb) continue;
          const aucA = mean(pa.v10), aucB = mean(pb.v10);
          if (pa.m < 2 || pa.n < 2) continue;
          const s11 = variance(pa.v10) / pa.m + variance(pa.v01) / pa.n;
          const s22 = variance(pb.v10) / pb.m + variance(pb.v01) / pb.n;
          const s12 = covar(pa.v10, pb.v10) / pa.m + covar(pa.v01, pb.v01) / pa.n;
          const v = s11 + s22 - 2 * s12, d = aucA - aucB;
          const se = Number.isFinite(v) && v > 0 ? Math.sqrt(v) : NA;
          const zz = Number.isFinite(se) ? d / se : NA, zc = zq();
          const c = { a: scores[a], b: scores[b], auc_a: aucA, auc_b: aucB, difference: d, se,
            lower: Number.isFinite(se) ? d - zc * se : NA, upper: Number.isFinite(se) ? d + zc * se : NA,
            correlation: Number.isFinite(se) && s11 > 0 && s22 > 0 ? s12 / Math.sqrt(s11 * s22) : NA,
            z: zz, prob: Number.isFinite(zz) ? 2 * pnorm(-Math.abs(zz)) : NA };
          if (sub.level != null) c.group = sub.level; else c.group = null;
          comps.push(c);
        }
      }
    }

    const presults = [], pbin = {}; let mcn = null;
    for (const pn of preds) {
      const v = ix.map((i) => pv[pn][i]);
      const bad = sortedUnique(v.filter((x) => !levels.includes(x)));
      if (bad.length) return { error: `predicted '${pn}' has values that are not levels of '${args.truth}': ${bad.join(', ')}` };
      const pb = v.map((x) => (x === pos ? 1 : 0)); pbin[pn] = pb;
      let tp = 0, fp = 0, fn = 0, tn = 0;
      for (let i = 0; i < n; i++) { if (pb[i] === 1) { if (y[i] === 1) tp++; else fp++; } else if (y[i] === 1) fn++; else tn++; }
      const m = metrics(tp, fp, fn, tn, method, prev); m.name = pn; m.kappa = kappa(tp, fp, fn, tn);
      presults.push(m);
    }
    if (preds.length === 2) {
      const ca = pbin[preds[0]].map((v, i) => v === y[i]), cb = pbin[preds[1]].map((v, i) => v === y[i]);
      const sel = (a, w) => a.filter((_, i) => y[i] === w);
      mcn = { a: preds[0], b: preds[1], accuracy: mcnemar(ca, cb), sensitivity: mcnemar(sel(ca, 1), sel(cb, 1)), specificity: mcnemar(sel(ca, 0), sel(cb, 0)) };
    }
    const cal = args.calibration === true ? scores.map((nm) => calibration(nm, sc[nm], y, method)) : null;

    const rowsOut = { i: ix, truth: y, scores: sc };
    if (grp) rowsOut.group = grp;
    if (preds.length) rowsOut.predicted = pbin;
    const firsts = curves.filter((c) => c.group == null);
    if (firsts.length) { const pr = {}; for (const c of firsts) pr[c.score] = sc[c.score].map((v) => (direction === 'lower' ? v <= c.cutoff : v >= c.cutoff) ? 1 : 0); rowsOut.pred = pr; }
    let npos = 0; for (const v of y) npos += v;
    const res = { kind: 'diagnostic', truth: args.truth, positive: pos, negative: neg, levels, direction,
      n, n_total: total, n_dropped: total - n, n_pos: npos, n_neg: n - npos, sample_prevalence: npos / n,
      ci_method: method, scores, predicted_names: preds, group_levels: glev,
      curves, skipped, comparisons: comps, predicted: presults, rows: rowsOut };
    if (by) res.by = by;
    if (prev != null) res.prevalence = prev;
    if (mcn) res.mcnemar = mcn;
    if (cal) res.calibration = cal;
    return res;
  };
  R.algo.diagWilson = wilson; R.algo.diagClopperPearson = clopperPearson; R.algo.diagMetrics = metrics;
})(typeof StemleafR !== 'undefined' ? StemleafR : window.StemleafR);
