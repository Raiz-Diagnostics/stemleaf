/* Stemleaf: the Survival analysis (Kaplan-Meier, log-rank and Wilcoxon tests, quantiles, Nelson-Aalen hazard) and
   Cox proportional hazards in JavaScript, for saved documents (html=true) with no server behind them. Matches
   server/r/op_survival.R step by step (read its header for the conventions); server/r/compare.mjs survival proves it
   against R to 1e-9 relative. The Cox fit is the same Efron partial likelihood, the same Newton loop on standardized
   covariates (convergence |1 - ll / ll_new| < 1e-9, at most 20 iterations, step halving while the loglik decreases by
   more than 1e-10 relative) and the same Gauss-Jordan inverse. NA is NaN inside this file; runR turns it into null. */
(function (R) {
  'use strict';
  const { pchisq, qnorm } = R.dist;
  const NA = NaN;
  const parseNum = (s) => { const t = String(s).trim(); if (t === '') return NA; const v = Number(t); return Number.isFinite(v) || /^[+-]?Inf/.test(t) ? v : NA; };
  const num = (v) => v.map((x) => (x == null ? NA : typeof x === 'number' ? x : parseNum(x)));
  const chr = (v) => v.map((x) => (x == null ? null : String(x)));
  const sortedUnique = (a) => [...new Set(a)].sort((p, q) => (p < q ? -1 : p > q ? 1 : 0));
  const sortNum = (a) => a.slice().sort((p, q) => p - q);
  const sum = (a) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i]; return s; };
  const maxOf = (a) => { let m = -Infinity; for (const v of a) if (v > m) m = v; return m; };
  const tabulate = (idx, m) => { const out = new Array(m).fill(0); for (const i of idx) out[i - 1] += 1; return out; };
  const zeros = (p) => new Array(p).fill(0);
  const zmat = (p) => Array.from({ length: p }, () => zeros(p));
  const outer = (a, b) => a.map((x) => b.map((y) => x * y));
  const madd = (A, B, f = 1) => A.map((row, i) => row.map((v, j) => v + f * B[i][j]));
  const matvec = (A, v) => A.map((row) => { let s = 0; for (let j = 0; j < row.length; j++) s += row[j] * v[j]; return s; });
  const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
  const sub = (A, idx) => idx.map((i) => idx.map((j) => A[i][j]));

  /** Gauss-Jordan inverse with partial pivoting; null when singular (a pivot at or below 1e-12 of the largest entry). */
  function inv(A) {
    const p = A.length; if (p === 0) return [];
    let scale = 0; for (const row of A) for (const v of row) if (Math.abs(v) > scale) scale = Math.abs(v);
    if (!(scale > 0)) return null;
    const M = A.map((row, i) => row.concat(Array.from({ length: p }, (_, j) => (i === j ? 1 : 0))));
    for (let j = 0; j < p; j++) {
      let piv = j, best = Math.abs(M[j][j]);
      for (let i = j + 1; i < p; i++) if (Math.abs(M[i][j]) > best) { best = Math.abs(M[i][j]); piv = i; }
      if (best <= 1e-12 * scale) return null;
      if (piv !== j) { const t = M[j]; M[j] = M[piv]; M[piv] = t; }
      const d = M[j][j]; for (let c = 0; c < 2 * p; c++) M[j][c] /= d;
      for (let i = 0; i < p; i++) if (i !== j) { const f = M[i][j]; if (f !== 0) for (let c = 0; c < 2 * p; c++) M[i][c] -= f * M[j][c]; }
    }
    return M.map((row) => row.slice(p));
  }
  const quad = (Ai, v) => dot(matvec(Ai, v), v);

  function ciBounds(S, sl, type, z) {
    const m = S.length, lo = new Array(m).fill(NA), up = new Array(m).fill(NA);
    for (let i = 0; i < m; i++) {
      const s = S[i]; if (!(s > 0)) continue;
      if (type === 'plain') { const se2 = sl[i] * s * z; lo[i] = Math.max(s - se2, 0); up[i] = Math.min(s + se2, 1); }
      else if (type === 'log') { const se2 = z * sl[i]; lo[i] = Math.exp(Math.log(s) - se2); up[i] = Math.min(Math.exp(Math.log(s) + se2), 1); }
      else if (s === 1) { lo[i] = 1; up[i] = 1; } // before the first event: both limits 1, as in R
      else if (s < 1) { const se2 = (z * sl[i]) / Math.log(s); lo[i] = Math.exp(-Math.exp(Math.log(-Math.log(s)) - se2)); up[i] = Math.exp(-Math.exp(Math.log(-Math.log(s)) + se2)); }
    }
    return { lower: lo, upper: up };
  }

  /** Kaplan-Meier at the distinct times (events and censored) of one set of rows. */
  function km(t, e, z, type) {
    const n = t.length, ut = sortedUnique(t).sort((a, b) => a - b), m = ut.length;
    const pos = new Map(ut.map((v, i) => [v, i + 1])), idx = t.map((v) => pos.get(v));
    const d = tabulate(idx.filter((_, i) => e[i] === 1), m), cn = tabulate(idx.filter((_, i) => e[i] === 0), m);
    const nrisk = new Array(m); let cum = 0; for (let i = 0; i < m; i++) { nrisk[i] = n - cum; cum += d[i] + cn[i]; }
    const S = new Array(m), sl = new Array(m); let sv = 1, gw = 0;
    for (let i = 0; i < m; i++) { sv *= 1 - d[i] / nrisk[i]; S[i] = sv; if (d[i] > 0) gw += d[i] / (nrisk[i] * (nrisk[i] - d[i])); sl[i] = Math.sqrt(gw); }
    const se = S.map((s, i) => (s === 0 ? NA : s * sl[i]));
    const ci = ciBounds(S, sl, type, z);
    return { n, ut, idx, d, cn, nrisk, S, sl, se, lower: ci.lower, upper: ci.upper };
  }

  /** quantile.survfit's findq. x = c(0, times), y = 1 - curve (NaN = NA), p one probability. */
  function findq(x, y, p, tol) {
    let any = false, mx = -Infinity; for (const v of y) if (!Number.isNaN(v)) { any = true; if (v > mx) mx = v; }
    if (!any || mx < p) return NA;
    const xmax = x[x.length - 1];
    const seen = new Set(), keep = [];
    y.forEach((v, i) => { if (!seen.has(v)) { seen.add(v); keep.push(i); } });
    const xk = keep.map((i) => x[i]), yk = keep.map((i) => y[i]), n = yk.length;
    const firstGe = (v) => {
      const k = []; for (let i = 0; i < v.length; i++) if (!Number.isNaN(v[i])) k.push(i);
      if (!k.length) return -1;
      k.sort((a, b) => v[a] - v[b]);
      if (p < v[k[0]] || p > v[k[k.length - 1]]) return -1;
      for (const i of k) if (v[i] >= p) return i;
      return -1;
    };
    const i1 = firstGe(yk.map((v) => v + tol)), i2 = firstGe(yk.map((v) => v - tol));
    let q = i1 < 0 || i2 < 0 ? NA : (xk[i1] + xk[i2]) / 2;
    if (!Number.isNaN(yk[n - 1]) && Math.abs(p - yk[n - 1]) < tol) q = i1 < 0 ? NA : (xk[i1] + xmax) / 2;
    return q;
  }
  const TOL = Math.sqrt(2.220446049250313e-16);
  const quantiles = (k, probs) => {
    const x = [0].concat(k.ut);
    return probs.map((p) => ({ prob: p, time: findq(x, [0].concat(k.S.map((s) => 1 - s)), p, TOL), lower: findq(x, [0].concat(k.lower.map((s) => 1 - s)), p, TOL), upper: findq(x, [0].concat(k.upper.map((s) => 1 - s)), p, TOL) }));
  };
  function rmean(k) {
    const m = k.ut.length, a = new Array(m); let prevS = 1, prevT = 0;
    for (let i = 0; i < m; i++) { a[i] = prevS * (k.ut[i] - prevT); prevS = k.S[i]; prevT = k.ut[i]; }
    const area = sum(a);
    const rc = new Array(m); let c = 0; for (let i = m - 1; i >= 0; i--) { c += a[i]; rc[i] = c; }
    let v = 0;
    for (let i = 0; i < m; i++) { const after = rc[i] - a[i]; if (k.d[i] > 0 && k.nrisk[i] > k.d[i]) v += (after * after * k.d[i]) / (k.nrisk[i] * (k.nrisk[i] - k.d[i])); }
    return { mean: area, se: Math.sqrt(v) };
  }

  function logrank(t, e, g, kk, wilcoxon) {
    const ut = sortedUnique(t.filter((_, i) => e[i] === 1)).sort((a, b) => a - b);
    const O = zeros(kk), E = zeros(kk), V = zmat(kk);
    for (const u of ut) {
      const ng = zeros(kk), dg = zeros(kk);
      for (let i = 0; i < t.length; i++) { if (t[i] >= u) ng[g[i]] += 1; if (t[i] === u && e[i] === 1) dg[g[i]] += 1; }
      const nj = sum(ng), dj = sum(dg), w = wilcoxon ? nj : 1;
      for (let a = 0; a < kk; a++) { O[a] += w * dg[a]; E[a] += (w * dj * ng[a]) / nj; }
      if (nj > 1) {
        const f = (w * w * dj * (nj - dj)) / (nj - 1);
        for (let a = 0; a < kk; a++) for (let b = 0; b < kk; b++) V[a][b] += f * (ng[a] / nj) * ((a === b ? 1 : 0) - ng[b] / nj);
      }
    }
    const use = []; for (let a = 0; a < kk; a++) if (E[a] > 0) use.push(a);
    let chi = 0;
    if (use.length >= 2) {
      const sel = use.slice(1), vv = inv(sub(V, sel));
      if (!vv) chi = NA; else chi = quad(vv, sel.map((a) => O[a] - E[a]));
    }
    const df = use.length - 1;
    return { observed: O, expected: E,
      oe2e: O.map((o, a) => (E[a] > 0 ? ((o - E[a]) ** 2) / E[a] : NA)), oe2v: O.map((o, a) => (V[a][a] > 0 ? ((o - E[a]) ** 2) / V[a][a] : NA)),
      chisq: chi, df, prob: Number.isNaN(chi) || df < 1 ? NA : pchisq(chi, df, false) };
  }

  /** Efron partial likelihood at beta: loglik, score, information and, on request, the per-event-time details. */
  function coxEval(X, grp, st, beta, detail, breslow) {
    const p = beta.length;
    const eta = X.map((row) => dot(row, beta)), r = eta.map(Math.exp);
    let S0 = 0, S1 = zeros(p), S2 = zmat(p), ll = 0, u = zeros(p), I = zmat(p);
    const det = [];
    for (let j = grp.length - 1; j >= 0; j--) {
      const idx = grp[j];
      for (const i of idx) { const xi = X[i]; S0 += r[i]; S1 = S1.map((v, c) => v + r[i] * xi[c]); S2 = madd(S2, outer(xi, xi), r[i]); }
      const D = idx.filter((i) => st[i] === 1), d = D.length;
      if (d > 0) {
        let T0 = 0, T1 = zeros(p), T2 = zmat(p), xs = zeros(p);
        for (const i of D) { const xi = X[i]; T0 += r[i]; T1 = T1.map((v, c) => v + r[i] * xi[c]); T2 = madd(T2, outer(xi, xi), r[i]); xs = xs.map((v, c) => v + xi[c]); }
        let uj = xs.slice(), Wj = zmat(p), xb = zeros(p);
        for (const i of D) ll += eta[i];
        for (let k = 0; k < d; k++) {
          const cc = breslow ? 0 : k / d, A0 = S0 - cc * T0, A1 = S1.map((v, c) => v - cc * T1[c]), A2 = madd(S2, T2, -cc);
          ll -= Math.log(A0);
          const m1 = A1.map((v) => v / A0);
          uj = uj.map((v, c) => v - m1[c]); xb = xb.map((v, c) => v + m1[c]);
          Wj = madd(Wj, madd(A2.map((row) => row.map((v) => v / A0)), outer(m1, m1), -1));
        }
        u = u.map((v, c) => v + uj[c]); I = madd(I, Wj);
        if (detail) det.push({ j, d, D, u: uj, W: Wj, xbar: xb.map((v) => v / d) });
      }
    }
    return { ll, u, I, det };
  }

  function coxFit(tm, st, X, cnames, terms, zval, pos, ties) {
    const breslow = ties === 'breslow';
    const n = X.length, p = cnames.length;
    const ut0 = sortedUnique(tm).sort((a, b) => a - b), at = new Map(ut0.map((v, i) => [v, i]));
    const grp = ut0.map(() => []); tm.forEach((v, i) => grp[at.get(v)].push(i));
    const mu = zeros(p); for (let c = 0; c < p; c++) { let s = 0; for (let i = 0; i < n; i++) s += X[i][c]; mu[c] = s / n; }
    const Xc = X.map((row) => row.map((v, c) => v - mu[c]));
    const sdv = zeros(p); for (let c = 0; c < p; c++) { let s = 0; for (let i = 0; i < n; i++) s += Xc[i][c] * Xc[i][c]; sdv[c] = Math.sqrt(s / (n - 1)); }
    const Xs = Xc.map((row) => row.map((v, c) => v / sdv[c]));
    const singular = { error: 'The Cox information matrix is singular; the covariates are collinear or constant among the rows with events' };
    let cur = coxEval(Xs, grp, st, zeros(p), false, breslow);
    const ll0 = cur.ll;
    const inv0 = inv(cur.I); if (!inv0) return singular;
    const score = quad(inv0, cur.u);
    let beta = zeros(p), ll = ll0, conv = false, iters = 0;
    for (let it = 1; it <= 20; it++) {
      iters = it;
      const iv = inv(cur.I); if (!iv) return singular;
      let step = matvec(iv, cur.u);
      let nb = beta.map((b, c) => b + step[c]), nxt = coxEval(Xs, grp, st, nb, false, breslow), nl = nxt.ll, halv = 0;
      while ((!Number.isFinite(nl) || nl < ll - 1e-10 * Math.abs(ll)) && halv < 30) {
        step = step.map((v) => v / 2); nb = beta.map((b, c) => b + step[c]); nxt = coxEval(Xs, grp, st, nb, false, breslow); nl = nxt.ll; halv++;
      }
      if (!Number.isFinite(nl)) return { error: 'The Cox fit produced a non-finite likelihood; the estimates are unstable' };
      const rel = nl !== 0 ? Math.abs(1 - ll / nl) : Math.abs(ll - nl);
      beta = nb; ll = nl; cur = nxt;
      if (rel < 1e-9) { conv = true; break; }
    }
    if (!conv) return { error: 'The Cox fit did not converge in 20 iterations (the likelihood may be monotone: a covariate level with no events, or a covariate that separates the events)' };
    const b = beta.map((v, c) => v / sdv[c]);
    const fin = coxEval(Xc, grp, st, b, true, breslow);
    const V = inv(fin.I); if (!V) return singular;
    const se = V.map((row, i) => Math.sqrt(row[i]));
    const warning = beta.some((v) => Math.abs(v) > 12) || se.some((v, c) => v * sdv[c] > 10) ? 'A coefficient or its standard error is very large on the standardized scale: the likelihood looks monotone (a covariate level with no events), so the estimates and standard errors are unreliable' : null;
    const chi = b.map((v, i) => (v / se[i]) ** 2), hr = b.map(Math.exp);
    const wald = quad(fin.I, b), lr = 2 * (fin.ll - ll0);
    const termsOut = b.map((v, i) => ({ term: cnames[i], estimate: v, std_error: se[i], chisq: chi[i], prob: pchisq(chi[i], 1, false), hazard_ratio: hr[i], hr_lower: Math.exp(v - zval * se[i]), hr_upper: Math.exp(v + zval * se[i]) }));
    const effects = terms.map((tm_) => { const jj = tm_.cols, vv = inv(sub(V, jj)), ch = vv ? quad(vv, jj.map((j) => b[j])) : NA; return { term: tm_.name, df: jj.length, chisq: ch, prob: Number.isNaN(ch) ? NA : pchisq(ch, jj.length, false) }; });
    // Breslow baseline at the covariate means
    const lp = Xc.map((row) => dot(row, b)), r = lp.map(Math.exp);
    const m = ut0.length, rj = zeros(m); tm.forEach((v, i) => { rj[at.get(v)] += r[i]; });
    const S0 = new Array(m); let c0 = 0; for (let i = m - 1; i >= 0; i--) { c0 += rj[i]; S0[i] = c0; }
    const dj = zeros(m); tm.forEach((v, i) => { if (st[i] === 1) dj[at.get(v)] += 1; });
    const evT = []; for (let i = 0; i < m; i++) if (dj[i] > 0) evT.push(i);
    const H0 = []; let h = 0; for (const i of evT) { h += dj[i] / S0[i]; H0.push(h); }
    const baseline = { time: evT.map((i) => ut0[i]), cumhaz: H0, surv: H0.map((v) => Math.exp(-v)) };
    const profiles = [];
    for (const tm_ of terms) {
      const jj = tm_.cols;
      if (tm_.type === 'continuous') {
        const xs = sortNum(X.map((row) => row[jj[0]]));
        [0.25, 0.5, 0.75].forEach((pr, k) => { const pv = R.stats.quantile6(xs, pr); profiles.push({ term: tm_.name, label: ['25th percentile', 'Median', '75th percentile'][k], value: pv, lp: (pv - mu[jj[0]]) * b[jj[0]] }); });
      } else {
        tm_.levels.forEach((lv, k) => { let s = 0; jj.forEach((j, q) => { s += ((k > 0 && q === k - 1 ? 1 : 0) - mu[j]) * b[j]; }); profiles.push({ term: tm_.name, label: lv, value: NA, lp: s }); });
      }
    }
    // Grambsch-Therneau with the Kaplan-Meier time transform
    const ukm = km(tm, st, zval, 'log'), Sprev = [1].concat(ukm.S).slice(0, ukm.ut.length);
    const det = fin.det, gj = det.map((q) => 1 - Sprev[q.j]), dd = det.map((q) => q.d);
    const gm = sum(dd.map((d, q) => d * gj[q])) / sum(dd), gt = gj.map((v) => v - gm);
    let Ibg = zmat(p), Igg = zmat(p), ug = zeros(p);
    det.forEach((q, i) => { Ibg = madd(Ibg, q.W, gt[i]); Igg = madd(Igg, q.W, gt[i] * gt[i]); ug = ug.map((v, c) => v + gt[i] * q.u[c]); });
    const imat = fin.I.map((row, i) => row.concat(Ibg[i])).concat(Ibg.map((row, i) => row.concat(Igg[i])));
    const phrows = terms.map((tm_) => {
      const jj = tm_.cols, kk = Array.from({ length: p }, (_, i) => i).concat(jj.map((j) => p + j));
      const iv = inv(sub(imat, kk)), uu = zeros(p).concat(jj.map((j) => ug[j]));
      const ch = iv ? quad(iv, uu) : NA;
      return { term: tm_.name, chisq: ch, df: jj.length, prob: Number.isNaN(ch) ? NA : pchisq(ch, jj.length, false) };
    });
    const ivg = inv(imat), uall = zeros(p).concat(ug), chg = ivg ? quad(ivg, uall) : NA;
    phrows.push({ term: 'GLOBAL', chisq: chg, df: p, prob: Number.isNaN(chg) ? NA : pchisq(chg, p, false) });
    const srT = [], srG = [], srRow = [], srRes = [];
    for (const q of det.slice().sort((a, c) => a.j - c.j)) for (const i of q.D) { srT.push(tm[i]); srG.push(1 - Sprev[q.j]); srRow.push(pos[i] - 1); srRes.push(Xc[i].map((v, c) => v - q.xbar[c])); }
    return {
      n, events: sum(st), ties: breslow ? 'breslow' : 'efron', terms: termsOut, effects,
      whole_model: { neg_loglik_reduced: -ll0, neg_loglik_full: -fin.ll, neg_loglik_difference: fin.ll - ll0, lr_chisq: lr, lr_prob: pchisq(lr, p, false), score_chisq: score, score_prob: pchisq(score, p, false), wald_chisq: wald, wald_prob: pchisq(wald, p, false), df: p },
      iterations: iters, converged: conv, warning, baseline, profiles, means: mu, columns: cnames.slice(),
      ph: { transform: 'km', rows: phrows },
      schoenfeld: { columns: cnames.slice(), time: srT, gtime: srG, row: srRow, residuals: cnames.map((_, c) => srRes.map((row) => row[c])) },
      risk: lp,
    };
  }

  R.ops.survival = (cols, args) => {
    const tname = args.time, ename = args.event;
    if (!tname || !cols[tname]) return { error: 'a time column is required' };
    const hasEvent = ename != null && ename !== '', hasg = args.group != null && args.group !== '';
    const type = args.ci_type == null ? 'log-log' : args.ci_type, zval = qnorm(0.975);
    const tv = num(cols[tname]), N = tv.length;
    const evv = args.event_value == null ? '1' : String(args.event_value);
    let present, isev, evraw;
    if (hasEvent) {
      evraw = chr(cols[ename]); const evnum = num(cols[ename]);
      present = evraw.map((v) => v != null && v !== '');
      const evIsNum = !Number.isNaN(parseNum(evv)), evN = parseNum(evv);
      isev = evIsNum ? evnum.map((v) => !Number.isNaN(v) && v === evN) : evraw.map((v) => v != null && v === evv);
    } else { present = new Array(N).fill(true); isev = new Array(N).fill(true); evraw = new Array(N).fill('1'); }
    const gv = hasg ? chr(cols[args.group]) : new Array(N).fill('All');
    const ok = []; for (let i = 0; i < N; i++) ok.push(!Number.isNaN(tv[i]) && Number.isFinite(tv[i]) && present[i] && gv[i] != null && gv[i] !== '');
    const idx = []; for (let i = 0; i < N; i++) if (ok[i]) idx.push(i);
    if (idx.some((i) => tv[i] < 0)) return { error: `time '${tname}' has negative values; follow-up times must be zero or positive` };
    const n = idx.length;
    if (n < 2) return { error: 'fewer than 2 complete rows' };
    if (hasEvent && new Set(idx.map((i) => evraw[i])).size < 2) return { error: `event column '${ename}' has only one value among the complete rows; a survival analysis needs both event and censored rows` };
    const t = idx.map((i) => tv[i]), e = idx.map((i) => (isev[i] ? 1 : 0)), gch = idx.map((i) => gv[i]);
    if (sum(e) < 1) return { error: `no complete row has the event value '${evv}'; there is nothing to estimate` };
    const levels = sortedUnique(gch), k = levels.length, lpos = new Map(levels.map((l, i) => [l, i])), gi = gch.map((v) => lpos.get(v));
    const kms = new Array(k), rsurv = new Array(n).fill(0), curves = new Array(k), probs = [0.25, 0.5, 0.75];
    for (let a = 0; a < k; a++) {
      const w = []; for (let i = 0; i < n; i++) if (gi[i] === a) w.push(i);
      const ta = w.map((i) => t[i]), ea = w.map((i) => e[i]);
      const K = km(ta, ea, zval, type); kms[a] = K;
      w.forEach((wi, q) => { rsurv[wi] = K.S[K.idx[q] - 1]; });
      const evi = []; K.d.forEach((v, i) => { if (v > 0) evi.push(i); });
      const cens = []; ea.forEach((v, q) => { if (v === 0) cens.push(q); });
      const rm = rmean(K);
      curves[a] = { level: levels[a], n: w.length, events: sum(ea), censored: sum(ea.map((v) => 1 - v)),
        table: { time: K.ut, n_risk: K.nrisk, n_event: K.d, n_censor: K.cn, surv: K.S, se: K.se, lower: K.lower, upper: K.upper },
        steps: { time: [0].concat(evi.map((i) => K.ut[i])), surv: [1].concat(evi.map((i) => K.S[i])), se: [0].concat(evi.map((i) => K.se[i])), lower: [1].concat(evi.map((i) => K.lower[i])), upper: [1].concat(evi.map((i) => K.upper[i])) },
        censor: { time: cens.map((q) => ta[q]), surv: cens.map((q) => rsurv[w[q]]), row: cens.map((q) => w[q]) },
        quantiles: quantiles(K, probs), mean: rm.mean, mean_se: rm.se, max_time: maxOf(ta) };
    }
    const tmax = maxOf(t), ticks = R.stats.pretty(0, tmax, 5);
    const riskTable = { times: ticks, groups: levels.map((l, a) => ({ level: l, n_risk: ticks.map((u) => t.filter((v, i) => gi[i] === a && v >= u).length) })) };
    let tests = null;
    if (k >= 2 && args.log_rank !== false) {
      const mk = (name, res) => ({ test: name, chisq: res.chisq, df: res.df, prob: res.prob,
        groups: levels.map((l, a) => ({ level: l, n: curves[a].n, observed: res.observed[a], expected: res.expected[a], oe2e: res.oe2e[a], oe2v: res.oe2v[a] })) });
      tests = [mk('Log-Rank', logrank(t, e, gi, k, false)), mk('Wilcoxon', logrank(t, e, gi, k, true))];
    }
    let tps = null;
    const tpv = (args.time_points || []).map(Number);
    if (tpv.length) {
      tps = [];
      for (let a = 0; a < k; a++) {
        const K = kms[a], mx = maxOf(K.ut);
        for (const u of tpv) {
          const nr = t.filter((v, i) => gi[i] === a && v >= u).length;
          if (u > mx) { tps.push({ group: a, time: u, n_risk: nr, surv: NA, se: NA, lower: NA, upper: NA }); continue; }
          let j = 0; for (const v of K.ut) if (v <= u) j++;
          if (j === 0) tps.push({ group: a, time: u, n_risk: nr, surv: 1, se: 0, lower: 1, upper: 1 });
          else tps.push({ group: a, time: u, n_risk: nr, surv: K.S[j - 1], se: K.se[j - 1], lower: K.lower[j - 1], upper: K.upper[j - 1] });
        }
      }
    }
    let haz = null;
    if (args.hazard === true) {
      haz = levels.map((l, a) => {
        const K = kms[a], ev = []; K.d.forEach((v, i) => { if (v > 0) ev.push(i); });
        let h = 0, v2 = 0; const cum = [0], se = [0];
        for (const i of ev) { h += K.d[i] / K.nrisk[i]; v2 += K.d[i] / (K.nrisk[i] * K.nrisk[i]); cum.push(h); se.push(Math.sqrt(v2)); }
        return { level: l, time: [0].concat(ev.map((i) => K.ut[i])), cumhaz: cum, se };
      });
    }
    let cox = null; const risk = new Array(n).fill(NA);
    const ties = args.ties == null ? 'efron' : String(args.ties);
    if (ties !== 'efron' && ties !== 'breslow') return { error: 'ties must be efron or breslow' };
    if (args.cox === true) {
      let covs = (args.covariates || []).map(String), nominal = (args.nominal || []).map(String), gdefault = false;
      if (!covs.length && hasg) { covs = [args.group]; nominal = nominal.concat([args.group]); gdefault = true; }
      if (!covs.length) cox = { error: 'the Cox model needs covariates (or a group)' };
      else {
        const cok = new Array(n).fill(true), cvals = {};
        for (const cn of covs) {
          if (!cols[cn]) { cox = { error: `covariate '${cn}' is not a column` }; break; }
          let v;
          if (nominal.includes(cn)) { v = chr(cols[cn]); v = idx.map((i) => v[i]); v.forEach((x, q) => { if (x == null || x === '') cok[q] = false; }); }
          else { v = num(cols[cn]); v = idx.map((i) => v[i]); v.forEach((x, q) => { if (Number.isNaN(x) || !Number.isFinite(x)) cok[q] = false; }); }
          cvals[cn] = v;
        }
        if (!cox) {
          const pos = []; cok.forEach((v, q) => { if (v) pos.push(q); });
          if (pos.length < 3) cox = { error: 'fewer than 3 complete rows for the Cox model' };
          else if (sum(pos.map((q) => e[q])) < 1) cox = { error: 'the rows with complete covariates have no events' };
          else {
            const colsX = [], cnames = [], terms = [], coding = []; let bad = null;
            for (const cn of covs) {
              const v = pos.map((q) => cvals[cn][q]);
              if (nominal.includes(cn)) {
                const lv = sortedUnique(v);
                if (lv.length < 2) { bad = `covariate '${cn}' has only one level among the complete rows`; break; }
                const start = cnames.length;
                for (const l of lv.slice(1)) { colsX.push(v.map((x) => (x === l ? 1 : 0))); cnames.push(`${cn}[${l}]`); }
                terms.push({ name: cn, type: 'nominal', cols: Array.from({ length: lv.length - 1 }, (_, q) => start + q), levels: lv });
                coding.push({ covariate: cn, type: 'nominal', reference: lv[0], levels: lv });
              } else {
                if (new Set(v).size < 2) { bad = `covariate '${cn}' has no variation among the complete rows`; break; }
                colsX.push(v); cnames.push(cn);
                terms.push({ name: cn, type: 'continuous', cols: [cnames.length - 1], levels: null });
                coding.push({ covariate: cn, type: 'continuous', reference: null, levels: null });
              }
            }
            if (bad) cox = { error: bad };
            else {
              const X = pos.map((_, r) => colsX.map((c) => c[r]));
              cox = coxFit(pos.map((q) => t[q]), pos.map((q) => e[q]), X, cnames, terms, zval, pos.map((q) => q + 1), ties);
              if (!cox.error) { pos.forEach((q, r) => { risk[q] = cox.risk[r]; }); delete cox.risk; cox.coding = coding; cox.group_default = gdefault; cox.used = pos; }
            }
          }
        }
      }
    }
    return { kind: 'survival', time: tname, event: hasEvent ? ename : null, event_value: hasEvent ? evv : null, group: hasg ? args.group : null, grouped: hasg,
      levels, n, n_total: N, events: sum(e), censored: sum(e.map((v) => 1 - v)), ci_type: type, curves, risk_table: riskTable, tests, time_points: tps, hazard: haz, cox,
      rows: { row: idx, time: t, event: e, g: gi, surv: rsurv, risk } };
  };
})(typeof StemleafR !== 'undefined' ? StemleafR : window.StemleafR);
