/* Stemleaf: the Variability / Attribute Gauge Chart R op in JavaScript, for saved documents (html=true) with no server
   behind them. Matches server/r/op_variability.R line by line; server/r/compare.mjs variability proves it against R
   (1e-9 relative). Ported: cell statistics and group means at every level, the nested model by hierarchical sums of
   squares with Searle's coefficients for unbalanced data, the crossed and mixed models by inclusion-exclusion over
   marginal sums (balanced data), the EMS solve (a hand-written Gaussian elimination, the same in both languages),
   F tests through R.dist.pf, AIAG Gauge R&R, Levene, Brown-Forsythe and Bartlett by direct one-way computations, and the
   bias table against a standard. */
(function (R) {
  'use strict';
  const { boxStats, colType } = R.stats;
  const { pf, pt, pchisq } = R.dist;

  const num = (v) => v.map((x) => (x == null ? null : typeof x === 'number' ? x : Number.isFinite(Number(x)) && String(x).trim() !== '' ? Number(x) : null));
  const chr = (v) => v.map((x) => (x == null ? null : String(x)));
  const sum = (a) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i]; return s; };
  const fin = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
  const vrP = (f, d1, d2) => (Number.isFinite(f) && d1 > 0 && d2 > 0 ? pf(f, d1, d2, false) : null);
  const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  const isNumStr = (s) => s.trim() !== '' && Number.isFinite(Number(s));
  const bits = (mask, k) => Array.from({ length: k }, (_, j) => (mask & (1 << j)) > 0);
  const popcount = (mask, k) => bits(mask, k).filter(Boolean).length;
  const maxOf = (v) => { let m = -Infinity; for (const x of v) if (x > m) m = x; return m; };

  function levelsOf(v) {
    const u = [...new Set(v.filter((x) => x != null))];
    if (u.length && u.every(isNumStr)) return u.slice().sort((a, b) => Number(a) - Number(b));
    return u.slice().sort(cmp);
  }
  const keyOf = (cols, i) => cols.map((c) => c[i]).join('|');
  /** R: match(key, unique(key)): ids 0..m-1 by first appearance in row order. */
  function idsByRow(keys) { const mp = new Map(); return keys.map((k) => { if (!mp.has(k)) mp.set(k, mp.size); return mp.get(k); }); }
  /** R: match(key, unique(key[ord])): ids by first appearance in the sorted row order. */
  function idsByOrder(keys, ord) { const mp = new Map(); for (const i of ord) if (!mp.has(keys[i])) mp.set(keys[i], mp.size); return keys.map((k) => mp.get(k)); }
  const tabulate = (id, m) => { const t = new Array(m).fill(0); for (const i of id) t[i] += 1; return t; };
  const groupSum = (vals, id, m) => { const s = new Array(m).fill(0); for (let i = 0; i < id.length; i++) s[id[i]] += vals[i]; return s; };

  function solve(A0, b0) {
    const n = b0.length; const A = A0.map((r) => r.slice()); const b = b0.slice();
    for (let c = 0; c < n; c++) {
      let piv = c;
      for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[piv][c])) piv = r;
      if (Math.abs(A[piv][c]) === 0) throw new Error('the variance components are not estimable (singular system)');
      if (piv !== c) { const tmp = A[c]; A[c] = A[piv]; A[piv] = tmp; const t2 = b[c]; b[c] = b[piv]; b[piv] = t2; }
      for (let r = c + 1; r < n; r++) {
        const f = A[r][c] / A[c][c];
        if (f !== 0) { for (let j = c; j < n; j++) A[r][j] -= f * A[c][j]; b[r] -= f * b[c]; }
      }
    }
    const x = new Array(n).fill(0);
    for (let i = n - 1; i >= 0; i--) { let s = b[i]; for (let j = i + 1; j < n; j++) s -= A[i][j] * x[j]; x[i] = s / A[i][i]; }
    return x;
  }

  /** codes: arrays of 1-based level codes per factor (as R's match gives them). Index S-1 holds the term with bit mask S. */
  function crossSS(y, codes) {
    const k = codes.length, n = y.length, my = sum(y) / n; const y0 = y.map((v) => v - my);
    const L = codes.map(maxOf);
    const ssm = new Array(2 ** k).fill(0); const m0 = sum(y0) / n; ssm[0] = n * m0 * m0;
    for (let T = 1; T < 2 ** k; T++) {
      const idx = bits(T, k).map((b, j) => (b ? j : -1)).filter((j) => j >= 0);
      const id = idsByRow(y0.map((_, i) => idx.map((j) => codes[j][i]).join('|')));
      const m = Math.max(...id) + 1; const cn = tabulate(id, m), rs = groupSum(y0, id, m);
      let s = 0; for (let c = 0; c < m; c++) s += cn[c] * (rs[c] / cn[c]) ** 2;
      ssm[T] = s;
    }
    const ss = new Array(2 ** k - 1).fill(0), df = new Array(2 ** k - 1).fill(0);
    for (let S = 1; S < 2 ** k; S++) {
      let s = 0;
      for (let T = 0; T <= S; T++) if ((T & S) === T) { const sg = (popcount(S, k) - popcount(T, k)) % 2 === 0 ? 1 : -1; s += sg * ssm[T]; }
      ss[S - 1] = s; let d = 1; bits(S, k).forEach((b, j) => { if (b) d *= L[j] - 1; }); df[S - 1] = d;
    }
    const cn = tabulate(idsByRow(y0.map((_, i) => keyOf(codes, i))), Math.max(...idsByRow(y0.map((_, i) => keyOf(codes, i)))) + 1);
    let lp = 1; for (const l of L) lp *= l;
    let sst = 0; for (const v of y0) sst += v * v;
    return { ss, df, L, n, sst, ssm_full: ssm[2 ** k - 1], balanced: cn.length === lp && cn.every((c) => c === cn[0]), nrep: cn[0] };
  }

  function label(focus, parent, fac) {
    const k = fac.length; let s = fac.filter((_, j) => bits(focus, k)[j]).join('*');
    if (parent > 0) s += `[${fac.filter((_, j) => bits(parent, k)[j]).join(',')}]`;
    return s;
  }

  function effectsOf(model, k, fac) {
    const bit = (j) => 2 ** (j - 1), low = (j) => 2 ** j - 1; const eff = [];
    const add = (name, groups, cell) => eff.push({ name, groups, cell });
    const addcross = (mask) => add(label(mask, 0, fac), [mask], mask);
    const addnest = (i) => { const gr = []; for (let S = 1; S <= low(i); S++) if ((S & bit(i)) > 0) gr.push(S); add(label(bit(i), low(i - 1), fac), gr, low(i)); };
    if (model === 'crossed' || (k === 2 && model === 'crossed_then_nested')) { for (let S = 1; S < 2 ** k; S++) addcross(S); }
    else if (model === 'crossed_then_nested') { for (let S = 1; S <= 3; S++) addcross(S); for (let i = 3; i <= k; i++) addnest(i); }
    else if (model === 'nested_then_crossed') {
      addcross(1); add(label(bit(2), 1, fac), [2, 3], 3);
      for (let q = 1; q <= 2 ** (k - 2) - 1; q++) { const Rm = 4 * q; add(label(Rm, 0, fac), [Rm], Rm); add(label(Rm + 1, 0, fac), [Rm + 1], Rm + 1); add(label(Rm + 2, 1, fac), [Rm + 2, Rm + 3], Rm + 3); }
    }
    return eff;
  }

  function crossedVc(y, codes, fac, model) {
    const k = codes.length; const cs = crossSS(y, codes);
    if (!cs.balanced) throw new Error('the crossed models need balanced data (every combination of the factors present with the same number of observations); use the nested model for unbalanced data');
    const N = cs.n, full = 2 ** k - 1; let Lp = 1; for (const l of cs.L) Lp *= l;
    let eff = effectsOf(model, k, fac); let note = null, sse, dfe;
    const sumG = (arr, g) => { let s = 0; for (const S of g) s += arr[S - 1]; return s; };
    if (cs.nrep > 1) { sse = cs.sst - cs.ssm_full; dfe = N - Lp; }
    else {
      const j = eff.findIndex((e) => e.cell === full);
      if (j < 0) throw new Error('no replication: the model cannot separate the residual');
      sse = sumG(cs.ss, eff[j].groups); dfe = sumG(cs.df, eff[j].groups); note = `one observation per cell: the highest effect (${eff[j].name}) is the residual (Within)`;
      eff = eff.filter((_, i) => i !== j);
    }
    if (dfe <= 0 || !eff.length) throw new Error('not enough replication to estimate the residual');
    const E = eff.length, mse = sse / dfe;
    const ss = eff.map((e) => sumG(cs.ss, e.groups)), df = eff.map((e) => sumG(cs.df, e.groups));
    const bad = df.findIndex((d) => d <= 0);
    if (bad >= 0) throw new Error(`effect ${eff[bad].name} has no degrees of freedom (a factor with a single level)`);
    const ms = ss.map((s, i) => s / df[i]);
    const A = Array.from({ length: E }, () => new Array(E).fill(0));
    for (let f = 0; f < E; f++) for (let e = 0; e < E; e++) {
      let prodL = 1; bits(eff[e].cell, k).forEach((b, j) => { if (b) prodL *= cs.L[j]; });
      const ne = N / prodL; const inside = eff[f].groups.filter((S) => (S & eff[e].cell) === S);
      A[f][e] = (ne * sumG(cs.df, inside)) / df[f];
    }
    const raw = solve(A, ms.map((v) => v - mse));
    const den = eff.map((_, f) => {
      const oth = []; for (let i = 0; i < E; i++) if (i !== f) oth.push(i);
      for (const g of [...oth, -1]) {
        const rowg = g < 0 ? new Array(E).fill(0) : A[g];
        if (oth.every((o) => Math.abs(rowg[o] - A[f][o]) <= 1e-9 * Math.max(1, Math.abs(A[f][o]))) && Math.abs(rowg[f]) <= 1e-12) return g;
      }
      return null;
    });
    return { names: eff.map((e) => e.name), df, ss, ms, raw, A, mse, dfe, sse, den, note, balanced: true };
  }

  function nestedVc(y, codes, fac) {
    const k = codes.length, n = y.length;
    const ord = Array.from({ length: n }, (_, i) => i).sort((a, b) => { for (let j = 0; j < k; j++) if (codes[j][a] !== codes[j][b]) return codes[j][a] - codes[j][b]; return a - b; });
    const id = [new Array(n).fill(0)];
    for (let i = 1; i <= k; i++) id.push(idsByOrder(y.map((_, r) => codes.slice(0, i).map((c) => c[r]).join('|')), ord));
    const nn = id.map((v) => tabulate(v, Math.max(...v) + 1));
    const mu = id.map((v, l) => groupSum(y, v, nn[l].length).map((s, c) => s / nn[l][c]));
    const m = nn.map((t) => t.length);
    const fr = [null], par = [null];
    for (let i = 1; i <= k; i++) {
      const f = new Array(m[i]).fill(-1); for (let r = 0; r < n; r++) if (f[id[i][r]] < 0) f[id[i][r]] = r;
      fr.push(f); par.push(f.map((r) => id[i - 1][r]));
    }
    const ss = [], df = [];
    for (let i = 1; i <= k; i++) { let s = 0; for (let u = 0; u < m[i]; u++) s += nn[i][u] * (mu[i][u] - mu[i - 1][par[i][u]]) ** 2; ss.push(s); df.push(m[i] - m[i - 1]); }
    let sse = 0; for (let r = 0; r < n; r++) sse += (y[r] - mu[k][id[k][r]]) ** 2;
    let dfe = n - m[k], note = null, K = k;
    if (dfe === 0) { K = k - 1; sse = ss[k - 1]; dfe = df[k - 1]; note = `one observation per cell: the innermost factor (${fac[k - 1]}) is the residual (Within)`; }
    if (K < 1 || dfe <= 0) throw new Error('not enough replication to estimate the residual');
    for (let i = 0; i < K; i++) if (df[i] <= 0) throw new Error(`factor ${fac[i]} has a single level within every level of the factors before it`);
    const mse = sse / dfe; const ms = ss.slice(0, K).map((s, i) => s / df[i]);
    const A = Array.from({ length: K }, () => new Array(K).fill(0));
    for (let i = 1; i <= K; i++) {
      const npar = par[i].map((p) => nn[i - 1][p]); const nu = nn[i];
      for (let j = i; j <= K; j++) {
        let cw;
        if (j === i) cw = new Array(m[i]).fill(1);
        else { const anc = fr[j].map((r) => id[i][r]); cw = groupSum(fr[j].map((_, w) => (nn[j][w] / nn[i][anc[w]]) ** 2), anc, m[i]); }
        let s = 0; for (let u = 0; u < m[i]; u++) s += nu[u] * (1 - nu[u] / npar[u]) * cw[u];
        A[i - 1][j - 1] = s / df[i - 1];
      }
    }
    const raw = new Array(K).fill(0);
    for (let i = K - 1; i >= 0; i--) { let s = ms[i] - mse; for (let j = i + 1; j < K; j++) s -= A[i][j] * raw[j]; raw[i] = s / A[i][i]; }
    const names = Array.from({ length: K }, (_, i) => label(2 ** i, 2 ** i - 1, fac));
    const balanced = nn.every((t) => t.every((c) => c === t[0]));
    const den = Array.from({ length: K }, (_, i) => (i + 1 < K ? i + 1 : -1));
    return { names, df: df.slice(0, K), ss: ss.slice(0, K), ms, raw, A, mse, dfe, sse, den, note, balanced };
  }

  function vcReport(vc, y, model, requested, nested) {
    const E = vc.names.length; const bounded = vc.raw.map((v) => Math.max(0, v)); const wv = vc.mse; const tot = sum(bounded) + wv;
    const rows = vc.names.map((nm, i) => ({ component: nm, df: vc.df[i], ss: vc.ss[i], ms: vc.ms[i], raw: vc.raw[i], variance: bounded[i], percent_of_total: (100 * bounded[i]) / tot, std_dev: Math.sqrt(bounded[i]) }));
    rows.push({ component: 'Within', df: vc.dfe, ss: vc.sse, ms: vc.mse, raw: wv, variance: wv, percent_of_total: (100 * wv) / tot, std_dev: Math.sqrt(wv) });
    const anova = vc.names.map((nm, i) => {
      const g = vc.den[i]; const has = g !== null;
      const f = !has ? null : vc.ms[i] / (g < 0 ? vc.mse : vc.ms[g]); const d2 = !has ? null : g < 0 ? vc.dfe : vc.df[g];
      const coefs = []; for (let j = 0; j < E; j++) if (vc.A[i][j] !== 0) coefs.push({ component: vc.names[j], coefficient: vc.A[i][j] });
      coefs.push({ component: 'Within', coefficient: 1 });
      return { source: nm, df: vc.df[i], ss: vc.ss[i], ms: vc.ms[i], f_ratio: fin(f), df_den: fin(d2), prob_f: !has ? null : vrP(f, vc.df[i], d2), denominator: !has ? null : g < 0 ? 'Within' : vc.names[g], ems: coefs };
    });
    anova.push({ source: 'Within', df: vc.dfe, ss: vc.sse, ms: vc.mse });
    const my = sum(y) / y.length; let sst = 0; for (const v of y) sst += (v - my) ** 2;
    anova.push({ source: 'Total', df: y.length - 1, ss: sst });
    const notes = []; if (vc.note) notes.push(vc.note);
    if (vc.raw.some((v) => v < 0)) notes.push('negative estimates are reported as 0 (the raw estimate is kept in the raw column)');
    if (nested && !vc.balanced) notes.push("unbalanced design: coefficients are Searle's for hierarchical data; F ratios use the next level as denominator and are approximate");
    return { model: requested, model_used: model, method: 'EMS', balanced: vc.balanced, rows, total: { variance: tot, std_dev: Math.sqrt(tot) }, anova, notes };
  }

  function gaugeRR(y, part, oper, pname, oname, args) {
    const cs = crossSS(y, [part, oper]); const p = cs.L[0], o = cs.L[1];
    if (p < 2 || o < 2) throw new Error('Gauge R&R needs at least 2 parts and 2 operators');
    if (!cs.balanced) throw new Error('Gauge R&R needs the same number of replicates in every part by operator cell');
    const r = cs.nrep; if (r < 2) throw new Error('Gauge R&R needs at least 2 replicates per part by operator cell');
    const dfp = p - 1, dfo = o - 1, dfpo = dfp * dfo, dfe = p * o * (r - 1);
    const ssp = cs.ss[0], sso = cs.ss[1], sspo = cs.ss[2], sse = cs.sst - cs.ssm_full;
    const msp = ssp / dfp, mso = sso / dfo, mspo = sspo / dfpo, mse = sse / dfe;
    const fPo = mspo / mse, pPo = vrP(fPo, dfpo, dfe);
    const alpha = args.interaction_alpha; const pooled = typeof alpha === 'number' && Number.isFinite(alpha) && pPo !== null && pPo > alpha;
    let msx, repV, interRaw;
    if (pooled) { msx = (sspo + sse) / (dfpo + dfe); repV = msx; interRaw = 0; } else { msx = mspo; repV = mse; interRaw = (mspo - mse) / r; }
    const operRaw = (mso - msx) / (p * r), partRaw = (msp - msx) / (o * r);
    const operV = Math.max(0, operRaw), interV = Math.max(0, interRaw), partV = Math.max(0, partRaw);
    const repro = operV + interV, grr = repV + repro, tot = grr + partV;
    const K = typeof args.k_sigma === 'number' && args.k_sigma > 0 ? args.k_sigma : 6;
    const tol = typeof args.tolerance === 'number' && args.tolerance > 0 ? args.tolerance : typeof args.lsl === 'number' && typeof args.usl === 'number' && args.usl > args.lsl ? args.usl - args.lsl : null;
    const mk = (name, v, level) => ({ source: name, level, variance: v, std_dev: Math.sqrt(v), study_variation: K * Math.sqrt(v), percent_of_total: (100 * Math.sqrt(v)) / Math.sqrt(tot), percent_variance: (100 * v) / tot, percent_tolerance: tol === null ? null : (100 * K * Math.sqrt(v)) / tol });
    const comps = [mk('Repeatability', repV, 1), mk('Reproducibility', repro, 1), mk(oname, operV, 2), mk(`${oname}*${pname}`, interV, 2), mk('Gauge R&R', grr, 0), mk('Part-to-Part', partV, 0), mk('Total Variation', tot, 0)];
    const anova = [
      { source: pname, df: dfp, ss: ssp, ms: msp, f_ratio: msp / mspo, prob_f: vrP(msp / mspo, dfp, dfpo) },
      { source: oname, df: dfo, ss: sso, ms: mso, f_ratio: mso / mspo, prob_f: vrP(mso / mspo, dfo, dfpo) },
      { source: `${pname}*${oname}`, df: dfpo, ss: sspo, ms: mspo, f_ratio: fPo, prob_f: pPo },
      { source: 'Repeatability', df: dfe, ss: sse, ms: mse },
      { source: 'Total', df: cs.n - 1, ss: cs.sst }];
    return { part: pname, operator: oname, parts: p, operators: o, replicates: r, k_sigma: K, tolerance: tol, interaction_pooled: pooled, components: comps, anova,
      raw: { operator: operRaw, interaction: interRaw, part: partRaw },
      distinct_categories: grr > 0 ? Math.floor((1.41 * Math.sqrt(partV)) / Math.sqrt(grr)) : null,
      discrimination_ratio: grr > 0 ? Math.sqrt((2 * partV) / grr + 1) : null,
      precision_to_tolerance: tol === null ? null : (K * Math.sqrt(grr)) / tol };
  }

  function median(a) { const s = a.slice().sort((x, z) => x - z); const n = s.length; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; }
  function hetOne(y, g, by) {
    const lv = [...new Set(g)].sort((a, b) => a - b); const k = lv.length, N = y.length;
    const out = { by, groups: k, tests: [] };
    if (k < 2) { out.note = 'needs at least 2 groups'; return out; }
    if (N - k <= 0) { out.note = 'needs more than one observation per group on average'; return out; }
    const gi = g.map((v) => lv.indexOf(v)); const ng = tabulate(gi, k);
    const ow = (z) => {
      const zb = groupSum(z, gi, k).map((s, j) => s / ng[j]); const zm = sum(z) / N;
      let ssb = 0; for (let j = 0; j < k; j++) ssb += ng[j] * (zb[j] - zm) ** 2;
      let ssw = 0; for (let i = 0; i < N; i++) ssw += (z[i] - zb[gi[i]]) ** 2;
      const f = ssb / (k - 1) / (ssw / (N - k));
      return { statistic: fin(f), df_num: k - 1, df_den: N - k, prob: Number.isFinite(f) ? vrP(f, k - 1, N - k) : null };
    };
    const mb = groupSum(y, gi, k).map((s, j) => s / ng[j]);
    const med = Array.from({ length: k }, (_, j) => median(y.filter((_, i) => gi[i] === j)));
    out.tests.push({ test: 'Levene', ...ow(y.map((v, i) => Math.abs(v - mb[gi[i]]))) });
    out.tests.push({ test: 'Brown-Forsythe', ...ow(y.map((v, i) => Math.abs(v - med[gi[i]]))) });
    if (ng.every((c) => c >= 2)) {
      const v = groupSum(y.map((val, i) => (val - mb[gi[i]]) ** 2), gi, k).map((s, j) => s / (ng[j] - 1));
      if (v.every((q) => q > 0)) {
        const ni = ng.map((c) => c - 1); const nt = sum(ni); const vt = sum(ni.map((d, j) => d * v[j])) / nt;
        const stat = (nt * Math.log(vt) - sum(ni.map((d, j) => d * Math.log(v[j])))) / (1 + (sum(ni.map((d) => 1 / d)) - 1 / nt) / (3 * (k - 1)));
        out.tests.push({ test: 'Bartlett', statistic: stat, df_num: k - 1, df_den: null, prob: pchisq(stat, k - 1, false) });
      }
    }
    return out;
  }

  R.ops.variability = (cols, args) => {
    const yname = args.y; const xs = [].concat(args.x == null ? [] : args.x).map(String).filter((s) => s.length);
    const part = args.part == null || String(args.part) === '' ? null : String(args.part);
    const fac = xs.slice(); if (part !== null && !fac.includes(part)) fac.push(part);
    const k = fac.length;
    if (yname == null || !(cols[yname] || []).length) return { error: 'choose a numeric Y column' };
    if (k < 1) return { error: 'choose at least one X grouping column' };
    if (k > 4) return { error: 'at most four X grouping columns (including the part column) are supported' };
    if (new Set(fac).size < k || fac.includes(yname)) return { error: 'Y, the X columns and the part must be different columns' };
    if (colType(cols[yname]) !== 'continuous') return { error: `Y '${yname}' must be numeric` };
    const y0 = num(cols[yname]); const nrows = y0.length;
    const Fv = fac.map((f) => chr(cols[f]));
    const ok = y0.map((v, i) => v !== null && Fv.every((f) => f[i] !== null && f[i] !== ''));
    const rowIdx = []; ok.forEach((o, i) => { if (o) rowIdx.push(i); });
    const y = rowIdx.map((i) => y0[i]); const n = y.length;
    if (n < 2) return { error: 'fewer than 2 complete observations' };
    const lev = Fv.map((f) => levelsOf(rowIdx.map((i) => f[i])));
    const codes = Fv.map((f, j) => rowIdx.map((i) => lev[j].indexOf(f[i]) + 1));
    const ord = Array.from({ length: n }, (_, i) => i).sort((a, b) => { for (let j = 0; j < k; j++) if (codes[j][a] !== codes[j][b]) return codes[j][a] - codes[j][b]; return a - b; });
    const keyc = (i) => y.map((_, r) => codes.slice(0, i).map((c) => c[r]).join('|'));
    const idk = idsByOrder(keyc(k), ord); const ncell = Math.max(...idk) + 1; const nn = tabulate(idk, ncell);
    const first = new Array(ncell).fill(-1); for (let r = 0; r < n; r++) if (first[idk[r]] < 0) first[idk[r]] = r;
    const cm = groupSum(y, idk, ncell).map((s, c) => s / nn[c]);
    const css = groupSum(y.map((v, r) => (v - cm[idk[r]]) ** 2), idk, ncell);
    const cmin = new Array(ncell).fill(Infinity), cmax = new Array(ncell).fill(-Infinity);
    for (let r = 0; r < n; r++) { if (y[r] < cmin[idk[r]]) cmin[idk[r]] = y[r]; if (y[r] > cmax[idk[r]]) cmax[idk[r]] = y[r]; }
    const grand = sum(y) / n;
    const cells = Array.from({ length: ncell }, (_, c) => {
      const r = first[c];
      const o = { cell: c, labels: Array.from({ length: k }, (_, j) => lev[j][codes[j][r] - 1]), n: nn[c], mean: cm[c], sd: nn[c] > 1 ? Math.sqrt(css[c] / (nn[c] - 1)) : null, min: cmin[c], max: cmax[c] };
      if (args.box_plots === true && nn[c] >= 2) o.box = boxStats(y.filter((_, i) => idk[i] === c));
      return o;
    });
    const groups = Array.from({ length: k }, (_, i0) => {
      const i = i0 + 1; const idi = idsByOrder(keyc(i), ord); const m = Math.max(...idi) + 1; const ni = tabulate(idi, m);
      const fi = new Array(m).fill(-1); for (let r = 0; r < n; r++) if (fi[idi[r]] < 0) fi[idi[r]] = r;
      const mi = groupSum(y, idi, m).map((s, g) => s / ni[g]);
      return { level: i, factor: fac[i0], groups: Array.from({ length: m }, (_, g) => ({ labels: Array.from({ length: i }, (_, j) => lev[j][codes[j][fi[g]] - 1]), n: ni[g], mean: mi[g],
        cells: [...new Set(idk.filter((_, r) => idi[r] === g))].sort((a, b) => a - b) })) };
    });
    const out = { kind: 'variability', y: yname, factors: fac, part, n, n_rows: nrows, n_cells: ncell, levels: lev, cells, groups, grand_mean: grand,
      pooled_sd: n > ncell ? Math.sqrt(sum(css) / (n - ncell)) : null, points: { y, cell: idk, row: rowIdx } };
    if (args.variance_components === true) {
      const requested = args.model == null ? 'nested' : String(args.model);
      if (!['nested', 'crossed', 'crossed_then_nested', 'nested_then_crossed'].includes(requested)) return { error: `unknown model '${requested}'; use nested, crossed, crossed_then_nested or nested_then_crossed` };
      // A factor with a single level in these rows has no variance to estimate: it is left out, with a note (as in op_variability.R).
      const keep = []; for (let j = 0; j < k; j++) if (lev[j].length > 1) keep.push(j); const k2 = keep.length;
      const single = k2 < k ? Array.from({ length: k }, (_, j) => j).filter((j) => !keep.includes(j)).map((j) => `${fac[j]} has a single level in these rows (${lev[j][0]})`).join('; ') : null;
      if (k2 === 0) out.variance_components_note = `${single}, so there are no variance components to estimate`;
      else {
        const used = k2 === 1 ? 'nested' : k2 === 2 && requested === 'crossed_then_nested' ? 'crossed' : k2 === 2 && requested === 'nested_then_crossed' ? 'nested' : requested;
        const codes2 = keep.map((j) => codes[j]), fac2 = keep.map((j) => fac[j]);
        const vc = used === 'nested' ? nestedVc(y, codes2, fac2) : crossedVc(y, codes2, fac2, used);
        const rep = vcReport(vc, y, used, requested, used === 'nested');
        if (single !== null) rep.notes = [`${single}, so it is left out of the variance components`, ...rep.notes];
        out.variance_components = rep;
      }
    }
    if (args.gauge_rr === true) {
      const pn = part !== null ? part : fac[k - 1];
      const on = args.operator != null && String(args.operator) !== '' && fac.includes(String(args.operator)) ? String(args.operator) : fac.filter((f) => f !== pn)[0];
      if (on == null || on === pn) return { error: 'Gauge R&R needs a part column and an operator column (two different X columns)' };
      out.gauge_rr = gaugeRR(y, codes[fac.indexOf(pn)], codes[fac.indexOf(on)], pn, on, args);
    }
    if (args.heterogeneity_of_variance === true) {
      const het = [hetOne(y, idk, k === 1 ? fac[0] : 'Cells')];
      if (k > 1) for (let j = 0; j < k; j++) het.push(hetOne(y, codes[j], fac[j]));
      out.heterogeneity = het;
    }
    const sname = args.standard;
    if (sname != null && String(sname) !== '' && cols[sname] != null) {
      const stAll = num(cols[sname]); const st = rowIdx.map((i) => stAll[i]); const has = st.map((v) => v !== null);
      if (has.some(Boolean)) {
        const ux = [...new Set(st.filter((v) => v !== null))].sort((a, b) => a - b);
        const rows = ux.map((s) => {
          const v = y.filter((_, i) => has[i] && st[i] === s); const m = sum(v) / v.length;
          const sdv = v.length > 1 ? Math.sqrt(sum(v.map((e) => (e - m) ** 2)) / (v.length - 1)) : null;
          const t = v.length > 1 && sdv > 0 ? (m - s) / (sdv / Math.sqrt(v.length)) : null;
          return { standard: s, n: v.length, mean: m, std_dev: sdv, bias: m - s, t_ratio: fin(t), prob_t: t === null ? null : 2 * pt(-Math.abs(t), v.length - 1) };
        });
        const d = []; y.forEach((v, i) => { if (has[i]) d.push(v - st[i]); }); const nd = d.length, md = sum(d) / nd;
        const sdd = nd > 1 ? Math.sqrt(sum(d.map((e) => (e - md) ** 2)) / (nd - 1)) : null;
        const td = nd > 1 && sdd > 0 ? md / (sdd / Math.sqrt(nd)) : null;
        out.standard = { column: sname, rows, overall: { n: nd, bias: md, std_dev: sdd, t_ratio: fin(td), prob_t: td === null ? null : 2 * pt(-Math.abs(td), nd - 1) } };
      }
    }
    return out;
  };
})(typeof StemleafR !== 'undefined' ? StemleafR : window.StemleafR);
