/* Stemleaf: classification performance (agreement of categorical calls with a reference, per-class rates with
   intervals, indeterminate calls, kappa, bootstrap intervals, multi-class AUC, reproducibility across runs) in
   JavaScript, for saved documents (html=true) with no server behind them. Matches server/r/op_classification_performance.R
   step by step (conventions are written at the top of that file); server/r/compare.mjs classification_performance proves it
   against R. The bootstrap draws come from R.algo.mulberry32 (kit-r-doe.js), the stream the R side reproduces with a vectorized
   counter form of the same generator. */
(function (R) {
  'use strict';
  const { qnorm, pnorm, qbeta } = R.dist;
  const NA = NaN;
  const chr = (v) => v.map((x) => (x == null ? null : String(x)));
  const num = (v) => v.map((x) => (x == null ? null : typeof x === 'number' ? x : Number.isFinite(Number(x)) && String(x).trim() !== '' ? Number(x) : null));
  const sortedUnique = (a) => [...new Set(a)].sort((p, q) => (p < q ? -1 : p > q ? 1 : 0));
  const sum = (a) => { let s = 0; for (const v of a) s += v; return s; };
  const mean = (a) => sum(a) / a.length;
  const present = (s) => s != null && s !== '';
  const zeros = (n) => new Array(n).fill(0);

  function wilson(x, n, tail) {
    if (n <= 0) return [NA, NA];
    const z = qnorm(1 - tail), p = x / n, d = 1 + z * z / n;
    const ctr = (p + z * z / (2 * n)) / d;
    const hw = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d;
    return [Math.max(0, ctr - hw), Math.min(1, ctr + hw)];
  }
  function exact(x, n, tail) {
    if (n <= 0) return [NA, NA];
    return [x === 0 ? 0 : qbeta(tail, x, n - x + 1), x === n ? 1 : qbeta(1 - tail, x + 1, n - x)];
  }
  function prop(x, n, tail) {
    const w = wilson(x, n, tail), e = exact(x, n, tail);
    return { x, n, estimate: n > 0 ? x / n : NA, wilson_lower: w[0], wilson_upper: w[1], exact_lower: e[0], exact_upper: e[1] };
  }
  const q7 = (x, p) => {
    x = x.slice().sort((a, b) => a - b); const m = x.length, h = (m - 1) * p + 1, lo = Math.floor(h), hi = Math.ceil(h);
    return x[lo - 1] + (h - lo) * (x[hi - 1] - x[lo - 1]);
  };
  const pct = (x, est, alpha) => {
    x = x.filter((v) => Number.isFinite(v));
    if (x.length < 2) return { estimate: est, lower: NA, upper: NA, n_valid: x.length };
    return { estimate: est, lower: q7(x, alpha / 2), upper: q7(x, 1 - alpha / 2), n_valid: x.length };
  };

  // Kappa of a K x C count matrix M (array of rows) with a K x C agreement-weight matrix v.
  function kappa(M, v, alpha) {
    const K = M.length, C = M[0].length;
    let N = 0; for (const row of M) N += sum(row);
    const na = { kappa: NA, se: NA, lower: NA, upper: NA, se_null: NA, z: NA, prob: NA, po: NA, pe: NA };
    if (N <= 0) return na;
    const P = M.map((row) => row.map((x) => x / N));
    const r = P.map((row) => sum(row)), cc = zeros(C);
    for (let i = 0; i < K; i++) for (let j = 0; j < C; j++) cc[j] += P[i][j];
    let po = 0, pe = 0;
    for (let i = 0; i < K; i++) for (let j = 0; j < C; j++) { po += v[i][j] * P[i][j]; pe += v[i][j] * r[i] * cc[j]; }
    na.po = po; na.pe = pe;
    if (!(1 - pe > 0)) return na;
    const kap = (po - pe) / (1 - pe);
    const vi = zeros(K), vj = zeros(C);
    for (let i = 0; i < K; i++) for (let j = 0; j < C; j++) { vi[i] += v[i][j] * cc[j]; vj[j] += v[i][j] * r[i]; }
    let s1 = 0, s0 = 0;
    for (let i = 0; i < K; i++) for (let j = 0; j < C; j++) {
      const S = vi[i] + vj[j];
      s1 += P[i][j] * (v[i][j] - S * (1 - kap)) ** 2;
      s0 += r[i] * cc[j] * (v[i][j] - S) ** 2;
    }
    const var1 = (s1 - (kap - pe * (1 - kap)) ** 2) / (N * (1 - pe) ** 2);
    const se = Number.isFinite(var1) && var1 >= 0 ? Math.sqrt(var1) : NA;
    const var0 = (s0 - pe * pe) / (N * (1 - pe) ** 2);
    const se0 = Number.isFinite(var0) && var0 > 0 ? Math.sqrt(var0) : NA;
    const z = qnorm(1 - alpha / 2), zz = Number.isFinite(se0) ? kap / se0 : NA;
    return { kappa: kap, se, lower: Number.isFinite(se) ? Math.max(-1, kap - z * se) : NA, upper: Number.isFinite(se) ? Math.min(1, kap + z * se) : NA,
      se_null: se0, z: zz, prob: Number.isFinite(zz) ? 2 * pnorm(-Math.abs(zz)) : NA, po, pe };
  }
  function vmat(K, C, kind) {
    const v = []; for (let i = 0; i < K; i++) { v.push(zeros(C)); for (let j = 0; j < Math.min(K, C); j++) { const d = K > 1 ? Math.abs(i - j) / (K - 1) : 0; v[i][j] = kind === 'linear' ? 1 - d : kind === 'quadratic' ? 1 - d * d : (i === j ? 1 : 0); } }
    return v;
  }

  function view(M, K, tail, alpha) {
    const C = M[0].length;
    let N = 0; for (const row of M) N += sum(row);
    const r = M.map((row) => sum(row)), cl = zeros(K), tp = zeros(K);
    for (let i = 0; i < K; i++) { tp[i] = M[i][i]; for (let j = 0; j < K; j++) cl[j] += M[i][j]; }
    const classes = [];
    for (let k = 0; k < K; k++) {
      const fp = cl[k] - tp[k], fn = r[k] - tp[k];
      classes.push({ n_truth: r[k], n_called: cl[k],
        ppa: prop(tp[k], r[k], tail), npa: prop((N - r[k]) - fp, N - r[k], tail),
        ppv: prop(tp[k], cl[k], tail), npv: prop((N - cl[k]) - fn, N - cl[k], tail),
        f1: r[k] + cl[k] > 0 ? 2 * tp[k] / (r[k] + cl[k]) : NA, prevalence: N > 0 ? r[k] / N : NA });
    }
    const okc = []; for (let k = 0; k < K; k++) if (r[k] > 0) okc.push(k);
    const ba = okc.length ? mean(okc.map((k) => tp[k] / r[k])) : NA;
    const mf = okc.length ? mean(okc.map((k) => 2 * tp[k] / (r[k] + cl[k]))) : NA;
    return { n: N, overall: prop(sum(tp), N, tail), classes, balanced_accuracy: ba, macro_f1: mf, kappa: kappa(M, vmat(K, C, 'identity'), alpha) };
  }

  function baF1(cells, K) { // cells: flat, column-major K x (K + 1)
    const C = K + 1, res = zeros(4);
    for (let vw = 1; vw <= 2; vw++) {
      const r = zeros(K), cl = zeros(K), tp = zeros(K);
      for (let j = 0; j < C; j++) for (let i = 0; i < K; i++) {
        const x = cells[j * K + i];
        if (j < K) { cl[j] += x; if (i === j) tp[i] = x; }
        if (vw === 1 || j < K) r[i] += x;
      }
      const okc = []; for (let k = 0; k < K; k++) if (r[k] > 0) okc.push(k);
      res[2 * vw - 2] = okc.length ? mean(okc.map((k) => tp[k] / r[k])) : NA;
      res[2 * vw - 1] = okc.length ? mean(okc.map((k) => 2 * tp[k] / (r[k] + cl[k]))) : NA;
    }
    return res;
  }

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
  const aij = (si, sj) => { const sn = numSort(sj); return mean(si.map((x) => { const lt = countLt(sn, x), le = countLe(sn, x); return (lt + 0.5 * (le - lt)) / sj.length; })); };

  function fleiss(Nm, mstar, w) { // Nm: samples x categories counts (all with mstar calls); w: weights
    const W = sum(w); if (!(W > 0)) return NA;
    const S = Nm.length, Cn = Nm[0].length;
    let Pbar = 0; const pj = zeros(Cn);
    for (let i = 0; i < S; i++) {
      let sq = 0; for (let j = 0; j < Cn; j++) { sq += Nm[i][j] * Nm[i][j]; pj[j] += w[i] * Nm[i][j]; }
      Pbar += w[i] * (sq - mstar) / (mstar * (mstar - 1));
    }
    Pbar /= W;
    let Pe = 0; for (let j = 0; j < Cn; j++) { pj[j] /= W * mstar; Pe += pj[j] * pj[j]; }
    if (!(1 - Pe > 1e-12)) return NA;
    return (Pbar - Pe) / (1 - Pe);
  }

  R.ops.classification_performance = (cols, args) => {
    const tn = args.truth, cn = args.call;
    if (tn == null || tn === '' || cn == null || cn === '') return { error: 'truth (the reference column) and call (the column of calls) are required' };
    if (tn === cn) return { error: 'truth and call must be different columns' };
    const conf = args.conf_level == null ? 0.95 : Number(args.conf_level);
    if (!(Number.isFinite(conf) && conf > 0.5 && conf < 1)) return { error: 'conf_level must be between 0.5 and 1' };
    const alpha = 1 - conf, tail = alpha / 2;
    const indet = args.indeterminate == null || args.indeterminate === '' ? null : String(args.indeterminate);
    const misInd = args.missing_is_indeterminate === true;
    const nboot = args.n_boot == null ? 1000 : Math.trunc(Number(args.n_boot));
    if (!Number.isFinite(nboot) || nboot < 0 || nboot > 5000) return { error: 'n_boot must be between 0 and 5000' };
    const seed = args.seed == null ? 2026 : Number(args.seed);
    if (!Number.isFinite(seed) || seed < 0 || seed > 2147483647 || seed !== Math.floor(seed)) return { error: 'seed must be an integer between 0 and 2147483647' };
    const wkind = args.weights === 'quadratic' ? 'quadratic' : 'linear';
    const repExcl = args.repro_indeterminate === 'exclude';

    const tv = chr(cols[tn]), cv = chr(cols[cn]);
    const total = tv.length;
    if (total > 20000) return { error: 'more than 20,000 rows; filter the table first' };
    const tpres = tv.map(present), cpres = cv.map(present);
    if (indet != null && tv.some((v, i) => tpres[i] && v === indet)) return { error: `truth '${tn}' contains the indeterminate label '${indet}'; the reference must be a definite class` };
    const isInd = tv.map((_, i) => (indet != null && cpres[i] && cv[i] === indet) || (misInd && !cpres[i]));
    const ok = tv.map((_, i) => tpres[i] && (cpres[i] || misInd));
    let nMissTruth = 0, nMissCall = 0;
    for (let i = 0; i < total; i++) { if (!tpres[i]) nMissTruth++; if (tpres[i] && !cpres[i] && !misInd) nMissCall++; }
    const ix = []; ok.forEach((v, i) => { if (v) ix.push(i); });
    const n = ix.length;
    if (n < 2) return { error: 'fewer than 2 rows have both a truth and a call' };
    const levT = sortedUnique(ix.map((i) => tv[i]));
    const levC = sortedUnique(ix.filter((i) => !isInd[i]).map((i) => cv[i]));
    let classes = sortedUnique([...levT, ...levC]);
    if (args.ordered != null) {
      const ord = (Array.isArray(args.ordered) ? args.ordered : [args.ordered]).map(String);
      if (new Set(ord).size !== classes.length || ord.length !== classes.length || !ord.every((c) => classes.includes(c))) return { error: `ordered must list every class once (classes: ${classes.join(', ')})` };
      classes = ord;
    }
    const K = classes.length;
    if (K < 2) return { error: 'fewer than two classes in the truth and call columns' };
    if (K > 30) return { error: `${K} classes; at most 30 are supported` };
    const C = K + 1;
    const ti = ix.map((i) => classes.indexOf(tv[i]) + 1);
    const ci = ix.map((i) => (isInd[i] ? K + 1 : classes.indexOf(cv[i]) + 1));
    const cell = ti.map((t, k) => (ci[k] - 1) * K + t); // 1-based, column-major
    const flat = zeros(K * C); for (const c of cell) flat[c - 1]++;
    const M = []; for (let i = 0; i < K; i++) { const row = []; for (let j = 0; j < C; j++) row.push(flat[j * K + i]); M.push(row); }
    const nInd = sum(M.map((row) => row[C - 1])), hasInd = nInd > 0;

    const sv = args.sample != null && args.sample !== '' ? chr(cols[args.sample]) : null;
    const rv = args.run != null && args.run !== '' ? chr(cols[args.run]) : null;
    let rl = [];
    if (rv) { rl = sortedUnique(rv.filter(present)); if (rl.length > 24) return { error: `run column '${args.run}' has ${rl.length} levels; at most 24 are supported` }; }

    const allV = view(M, K, tail, alpha);
    const M2 = M.map((row) => row.slice(0, K));
    const calledV = hasInd ? view(M2, K, tail, alpha) : null;
    const orderedOn = args.ordered != null;
    if (orderedOn) {
      const wk = kappa(M2, vmat(K, K, wkind), alpha); wk.weights = wkind;
      if (hasInd) calledV.weighted_kappa = wk; else allV.weighted_kappa = wk;
    }
    let ind = null;
    if (indet != null || misInd) {
      const rt = M.map((row) => sum(row));
      ind = { overall: prop(nInd, n, tail), classes: M.map((row, k) => prop(row[C - 1], rt[k], tail)) };
    }

    // ---- bootstrap
    let units;
    if (sv) {
      const sk = ix.map((i, k) => (present(sv[i]) ? sv[i] : `\r${k + 1}`)); const seen = new Map();
      units = sk.map((s) => { if (!seen.has(s)) seen.set(s, seen.size + 1); return seen.get(s); });
    } else units = ix.map((_, k) => k + 1);
    const ns = Math.max(...units);
    let boot = null;
    if (nboot > 0 && ns >= 2) {
      const U = []; for (let g = 0; g < ns; g++) U.push(null);
      units.forEach((u, k) => { if (!U[u - 1]) U[u - 1] = new Map(); const mp = U[u - 1]; mp.set(cell[k] - 1, (mp.get(cell[k] - 1) || 0) + 1); });
      const rng = R.algo.mulberry32(seed);
      const st = [[], [], [], []];
      for (let b = 0; b < nboot; b++) {
        const w = zeros(ns); for (let k = 0; k < ns; k++) w[Math.floor(rng() * ns)]++;
        const cells = zeros(K * C);
        for (let g = 0; g < ns; g++) if (w[g] > 0) for (const [c, cnt] of U[g]) cells[c] += w[g] * cnt;
        const s4 = baF1(cells, K); for (let q = 0; q < 4; q++) st[q].push(s4[q]);
      }
      const pt = baF1(flat, K);
      boot = { n_boot: nboot, seed, units: sv ? 'samples' : 'rows', n_units: ns,
        all: { balanced_accuracy: pct(st[0], pt[0], alpha), macro_f1: pct(st[1], pt[1], alpha) } };
      if (hasInd) boot.called = { balanced_accuracy: pct(st[2], pt[2], alpha), macro_f1: pct(st[3], pt[3], alpha) };
    }

    // ---- probabilities and AUC
    let auc = null;
    const pnames = args.prob == null ? [] : (Array.isArray(args.prob) ? args.prob : [args.prob]).map(String);
    const pprefix = args.prob_prefix == null ? '' : String(args.prob_prefix);
    if (pnames.length > 0) {
      const ntruth = M.map((row) => sum(row));
      const pcol = classes.map((c) => { const hit = pnames.filter((p) => p === c || (pprefix !== '' && p === pprefix + c)); return hit.length ? hit[0] : null; });
      const need = []; for (let k = 0; k < K; k++) if (ntruth[k] > 0) need.push(k);
      const miss = need.filter((k) => pcol[k] == null).map((k) => classes[k]);
      if (miss.length) return { error: `no probability column for class ${miss.join(', ')}; name a column after the class or give prob_prefix (columns: ${pnames.join(', ')})` };
      const P = {}; for (const k of need) { const v = num(cols[pcol[k]]); P[k] = ix.map((i) => v[i]); }
      const ia = []; for (let r = 0; r < n; r++) if (need.every((k) => P[k][r] != null)) ia.push(r);
      for (const k of need) if (ia.some((r) => P[k][r] < 0 || P[k][r] > 1)) return { error: `probability column '${pcol[k]}' has values outside [0, 1]` };
      const na = ia.length, tia = ia.map((r) => ti[r]);
      const ovr = need.map((k) => {
        const yy = tia.map((t) => (t === k + 1 ? 1 : 0)), m1 = sum(yy), m0 = na - m1;
        if (m1 < 1 || m0 < 1) return { class: classes[k], column: pcol[k], n_pos: m1, n_neg: m0, auc: NA, se: NA, lower: NA, upper: NA };
        const pl = placement(ia.map((r) => P[k][r]), yy), a = mean(pl.v10);
        const va = pl.m > 1 && pl.n > 1 ? variance(pl.v10) / pl.m + variance(pl.v01) / pl.n : NA;
        const se = Number.isFinite(va) ? Math.sqrt(va) : NA, z = qnorm(1 - tail);
        return { class: classes[k], column: pcol[k], n_pos: m1, n_neg: m0, auc: a, se, lower: Number.isFinite(se) ? Math.max(0, a - z * se) : NA, upper: Number.isFinite(se) ? Math.min(1, a + z * se) : NA };
      });
      const aucs = ovr.map((o) => o.auc).filter((v) => Number.isFinite(v));
      let ht = NA, npair = 0, tot = 0;
      const pres = need.filter((k) => tia.some((t) => t === k + 1));
      for (let a = 0; a < pres.length - 1; a++) for (let b = a + 1; b < pres.length; b++) {
        const i = pres[a], j = pres[b];
        const ri = ia.filter((r, q) => tia[q] === i + 1), rj = ia.filter((r, q) => tia[q] === j + 1);
        tot += (aij(ri.map((r) => P[i][r]), rj.map((r) => P[i][r])) + aij(rj.map((r) => P[j][r]), ri.map((r) => P[j][r]))) / 2; npair++;
      }
      if (npair > 0) ht = tot / npair;
      auc = { n: na, n_dropped: n - na, one_vs_rest: ovr, macro: aucs.length ? mean(aucs) : NA, hand_till: ht, n_pairs: npair };
    }

    // ---- accuracy by run
    let byRun = null;
    if (rv) {
      const rk = ix.map((i) => rv[i]);
      byRun = rl.map((lv) => {
        const sel = []; rk.forEach((x, k) => { if (x != null && x === lv) sel.push(k); });
        const nn = sel.length; let ag = 0, ni = 0;
        for (const k of sel) { if (ti[k] === ci[k]) ag++; if (ci[k] === C) ni++; }
        return { run: lv, n: nn, agreement_all: prop(ag, nn, tail), agreement_called: prop(ag, nn - ni, tail), indeterminate: prop(ni, nn, tail) };
      });
    }

    // ---- reproducibility
    let repro = null;
    if (sv) {
      const callstr = cv.map((v, i) => (isInd[i] ? (indet == null ? '(no call)' : indet) : v));
      let rp = []; for (let i = 0; i < total; i++) if (present(sv[i]) && (cpres[i] || misInd)) rp.push(i);
      if (repExcl) rp = rp.filter((i) => !isInd[i]);
      const sids = sortedUnique(rp.map((i) => sv[i])), S = sids.length;
      if (S > 0) {
        const sidx = rp.map((i) => sids.indexOf(sv[i]) + 1);
        const cs = rp.map((i) => callstr[i]), cats = sortedUnique(cs), Cn = cats.length, cidx = cs.map((c) => cats.indexOf(c));
        const Nm = []; for (let s = 0; s < S; s++) Nm.push(zeros(Cn));
        sidx.forEach((s, k) => { Nm[s - 1][cidx[k]]++; });
        const m = Nm.map((row) => sum(row)), repI = []; m.forEach((x, s) => { if (x >= 2) repI.push(s); });
        const S2 = repI.length;
        repro = { n_samples: S, n_replicated: S2, n_rows: rp.length, categories: cats, indeterminate_as: repExcl ? 'excluded' : 'category' };
        if (S2 > 0) {
          const sq = Nm.map((row) => sum(row.map((x) => x * x)));
          const Pi = m.map((mi, s) => (sq[s] - mi) / (mi * (mi - 1)));
          const ident = Nm.map((row, s) => Math.max(...row) === m[s]);
          const pw = mean(repI.map((s) => Pi[s]));
          const pooled = sum(repI.map((s) => sq[s] - m[s])) / sum(repI.map((s) => m[s] * (m[s] - 1)));
          const tabm = zeros(Math.max(...repI.map((s) => m[s]))); repI.forEach((s) => { tabm[m[s] - 1]++; });
          const tmax = Math.max(...tabm); let mstar = 0; tabm.forEach((c, q) => { if (c === tmax) mstar = q + 1; });
          const sub = repI.filter((s) => m[s] === mstar), Ns = sub.length;
          let fk = null;
          const Nsub = sub.map((s) => Nm[s]);
          if (Ns >= 2 && mstar >= 2) {
            const kap = fleiss(Nsub, mstar, zeros(Ns).fill(1));
            const pj = zeros(Cn); for (const row of Nsub) for (let j = 0; j < Cn; j++) pj[j] += row[j];
            for (let j = 0; j < Cn; j++) pj[j] /= Ns * mstar;
            let Sx = 0, t3 = 0, pe = 0; for (let j = 0; j < Cn; j++) { const q = 1 - pj[j]; Sx += pj[j] * q; t3 += pj[j] * q * (1 - 2 * pj[j]); pe += pj[j] * pj[j]; }
            const var0 = Sx > 0 ? 2 / (Sx * Sx * Ns * mstar * (mstar - 1)) * (Sx * Sx - t3) : NA;
            const se0 = Number.isFinite(var0) && var0 > 0 ? Math.sqrt(var0) : NA;
            const zz = Number.isFinite(se0) && Number.isFinite(kap) ? kap / se0 : NA;
            fk = { kappa: kap, n_samples: Ns, m: mstar, se_null: se0, z: zz, prob: Number.isFinite(zz) ? 2 * pnorm(-Math.abs(zz)) : NA, pe };
          }
          let bs = null;
          if (nboot > 0 && S2 >= 2) {
            const rng = R.algo.mulberry32(seed + 1);
            const stp = [], stk = [], pos = sub.map((s) => repI.indexOf(s));
            for (let b = 0; b < nboot; b++) {
              const w = zeros(S2); for (let k = 0; k < S2; k++) w[Math.floor(rng() * S2)]++;
              let t = 0; for (let k = 0; k < S2; k++) t += w[k] * Pi[repI[k]];
              stp.push(t / S2);
              stk.push(fk ? fleiss(Nsub, mstar, pos.map((p) => w[p])) : NA);
            }
            bs = { n_boot: nboot, seed: seed + 1, pairwise: pct(stp, pw, alpha), fleiss: fk ? pct(stk, fk.kappa, alpha) : null };
          }
          repro.pairwise_agreement = pw; repro.pairwise_pooled = pooled;
          repro.all_identical = prop(sum(repI.map((s) => (ident[s] ? 1 : 0))), S2, tail);
          if (fk) repro.fleiss = fk;
          if (bs) repro.bootstrap = bs;
          const disc = [], rowsOf = []; for (let s = 0; s < S; s++) rowsOf.push([]);
          sidx.forEach((s, k) => rowsOf[s - 1].push(k));
          let nDisc = 0;
          for (const s of repI) if (!ident[s]) {
            nDisc++;
            if (disc.length >= 2000) continue;
            const rr = rowsOf[s], posAll = rr.map((k) => rp[k]);
            const tvs = posAll.map((p) => tv[p]).filter(present);
            disc.push({ sample: sids[s], n_calls: m[s], rows: posAll, truth: tvs.length ? tvs[0] : null,
              runs: posAll.map((p, q) => (rv && present(rv[p]) ? rv[p] : `#${q + 1}`)), calls: posAll.map((p) => callstr[p]) });
          }
          repro.discordant = disc; repro.n_discordant = nDisc;
          if (rv) {
            const fs = [], fr = [], fc = []; const seen = new Set();
            rp.forEach((i, k) => { const run = rv[i]; if (!present(run)) return; const key = `${sidx[k]}\r${run}`; if (seen.has(key)) return; seen.add(key); fs.push(sidx[k]); fr.push(run); fc.push(cs[k]); });
            const lv = sortedUnique(fr), pairs = [];
            for (let a = 0; a < lv.length - 1; a++) for (let b = a + 1; b < lv.length; b++) {
              const mapB = new Map(); fr.forEach((x, q) => { if (x === lv[b]) mapB.set(fs[q], fc[q]); });
              let nn = 0, ag = 0; fr.forEach((x, q) => { if (x === lv[a] && mapB.has(fs[q])) { nn++; if (fc[q] === mapB.get(fs[q])) ag++; } });
              pairs.push({ run_a: lv[a], run_b: lv[b], ...prop(ag, nn, tail) });
            }
            repro.run_pairs = pairs;
          }
        }
      } else repro = { n_samples: 0, n_replicated: 0, n_rows: 0 };
    }

    // ---- acceptance criterion
    let crit = null;
    const cmeas = args.criterion_measure, cmin = args.criterion_min == null ? null : Number(args.criterion_min);
    if (cmeas != null && cmeas !== '' && cmin != null) {
      if (!(Number.isFinite(cmin) && cmin > 0 && cmin < 1)) return { error: 'criterion_min must be strictly between 0 and 1' };
      if (!['overall_agreement', 'ppa', 'npa', 'ppv', 'npv', 'indeterminate_rate'].includes(cmeas)) return { error: 'criterion_measure must be one of overall_agreement, ppa, npa, ppv, npv, indeterminate_rate' };
      const cview = args.criterion_mode === 'called' && hasInd ? 'called' : 'all';
      const cmeth = args.ci_method === 'clopper_pearson' ? 'exact' : 'wilson';
      const ctail = args.criterion_one_sided === true ? alpha : tail;
      const vw = cview === 'called' ? calledV : allV, upperBound = cmeas === 'indeterminate_rate';
      const one = (label, x, nn) => {
        const lim = nn > 0 ? (cmeth === 'exact' ? exact(x, nn, ctail) : wilson(x, nn, ctail)) : [NA, NA];
        const limit = upperBound ? lim[1] : lim[0];
        return { label, x, n: nn, estimate: nn > 0 ? x / nn : NA, limit, bound: cmin, pass: Number.isFinite(limit) ? (upperBound ? limit <= cmin : limit >= cmin) : null };
      };
      let rows = [];
      if (cmeas === 'overall_agreement') rows = [one('Overall agreement', vw.overall.x, vw.overall.n)];
      else if (cmeas === 'indeterminate_rate') { if (ind) { rows = [one('Indeterminate (all samples)', ind.overall.x, ind.overall.n)]; for (let k = 0; k < K; k++) if (ind.classes[k].n > 0) rows.push(one(`Indeterminate, truth ${classes[k]}`, ind.classes[k].x, ind.classes[k].n)); } }
      else for (let k = 0; k < K; k++) { const p = vw.classes[k][cmeas]; if (p.n > 0) rows.push(one(`${cmeas.toUpperCase()}, ${classes[k]}`, p.x, p.n)); }
      const allp = rows.length ? rows.every((q) => q.pass === true) : null;
      crit = { measure: cmeas, bound: cmin, view: cview, method: cmeth, one_sided: args.criterion_one_sided === true, tail: ctail, upper: upperBound, rows, all_pass: allp };
    }

    // ---- sample-size note
    const target = args.target_halfwidth == null ? 0.05 : Number(args.target_halfwidth);
    if (!(Number.isFinite(target) && target > 0 && target < 0.5)) return { error: 'target_halfwidth must be between 0 and 0.5' };
    const hwn = (p, nn) => { const z = qnorm(1 - tail); return z * Math.sqrt(p * (1 - p) / nn + z * z / (4 * nn * nn)) / (1 + z * z / nn); };
    const nneed = (p) => {
      if (!Number.isFinite(p)) return NA;
      if (hwn(p, 2) <= target) return 2;
      let hi = 4; while (hwn(p, hi) > target && hi < 1e7) hi *= 2;
      let lo = hi / 2;
      while (hi - lo > 1) { const mid = Math.floor((lo + hi) / 2); if (hwn(p, mid) > target) lo = mid; else hi = mid; }
      return hi;
    };
    const zeroFail = cmin != null && Number.isFinite(cmin) && cmin > 0 && cmin < 1 ? Math.ceil(Math.log(args.criterion_one_sided === true ? alpha : tail) / Math.log(cmin)) : NA;
    const ss = { target_halfwidth: target, zero_fail_n: zeroFail,
      classes: classes.map((c, k) => { const p = allV.classes[k].ppa; return { class: c, n_truth: p.n, ppa: p.estimate, halfwidth: p.n > 0 ? (p.wilson_upper - p.wilson_lower) / 2 : NA, n_needed: p.n > 0 ? nneed(p.estimate) : NA }; }) };

    const res = { kind: 'classification_performance', truth: tn, call: cn, classes, indeterminate: indet,
      has_indeterminate: hasInd, ordered: orderedOn, conf_level: conf, n, n_total: total,
      n_missing_truth: nMissTruth, n_missing_call: nMissCall, n_indeterminate: nInd,
      confusion: M, all: allV, called: calledV, indeterminate_rates: ind, bootstrap: boot, auc, by_run: byRun,
      reproducibility: repro, criterion: crit, sample_size: ss,
      rows: { i: ix, truth: ti.map((t) => t - 1), call: ci.map((c) => c - 1) } };
    if (sv) { const set = new Set(ix.map((i) => sv[i]).filter(present)); res.n_samples = set.size; }
    return res;
  };
})(typeof StemleafR !== 'undefined' ? StemleafR : window.StemleafR);
