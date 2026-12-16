/* Stemleaf: the Fit Model analysis (Standard Least Squares and Nominal Logistic) in JavaScript, for saved documents
   (html=true) with no server behind them. Matches server/r/op_fit_model.R function by function; server/r/compare.mjs
   fit_model proves it against R (1e-9 relative). The model matrix is built by hand: Intercept, then every term in the
   order given; a continuous factor is one column (centered on its mean when it sits in a crossed or quadratic term,
   Center Polynomials); a nominal factor with L levels is L - 1 columns of effect coding (contr.sum: 1 on
   level l, -1 on the last level, 0 elsewhere), levels in C-locale order (numeric order when every level is a number);
   a term with several factors is the product of its factors' columns with the first factor varying fastest.
   Least squares is a modified Gram-Schmidt QR with one re-orthogonalization; a column whose remaining length is below
   1e-7 of its original length is aliased (estimate 0, Biased). Weights and frequencies enter as w * f. The logistic
   personality is glm.fit's iteratively reweighted least squares step by step (R's starting values, clamped link,
   deviance rule 1e-8, 25 iterations) on the same factorization. Tukey HSD uses R's ptukey and qtukey from kit-r-fit.js. */
(function (R) {
  'use strict';
  const { pt, qt, pf, qf, pchisq, qnorm } = R.dist;
  const EPS = 2.220446049250313e-16;
  const num = (v) => v.map((x) => (x == null ? null : typeof x === 'number' ? x : Number.isFinite(Number(x)) && String(x).trim() !== '' ? Number(x) : null));
  const chr = (v) => v.map((x) => (x == null ? null : String(x)));
  const fin = (x) => x != null && Number.isFinite(x);
  const sum = (a) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i]; return s; };
  const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
  const seqLen = (n) => Array.from({ length: n }, (_, i) => i);

  const sortLevels = (s) => {
    const u = [...new Set(s)];
    const nn = u.map((v) => (v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : NaN));
    if (u.length > 0 && !nn.some(Number.isNaN)) return u.map((v, i) => [v, nn[i], i]).sort((a, b) => a[1] - b[1] || a[2] - b[2]).map((t) => t[0]);
    return u.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  };

  /** Gauss-Jordan inverse with partial pivoting (first maximum); M is an array of rows. */
  function inv(M) {
    const n = M.length; const B = M.map((r, i) => [...r, ...Array.from({ length: n }, (_, j) => (i === j ? 1 : 0))]);
    for (let c = 0; c < n; c++) {
      let piv = c; for (let r = c + 1; r < n; r++) if (Math.abs(B[r][c]) > Math.abs(B[piv][c])) piv = r;
      if (B[piv][c] === 0) return null;
      if (piv !== c) { const t = B[c]; B[c] = B[piv]; B[piv] = t; }
      const d = B[c][c]; for (let j = 0; j < 2 * n; j++) B[c][j] /= d;
      for (let r = 0; r < n; r++) if (r !== c) { const f = B[r][c]; for (let j = 0; j < 2 * n; j++) B[r][j] -= f * B[c][j]; }
    }
    return B.map((r) => r.slice(n));
  }
  const matVec = (M, v) => M.map((r) => dot(r, v));
  const quad = (V, x) => Math.max(dot(x, matVec(V, x)), 0);
  const fmCrit = (k, conf, dfe) => (k === 1 ? qt(1 - (1 - conf) / 2, dfe) : Math.sqrt(k * qf(conf, k, dfe)));

  /** Modified Gram-Schmidt on the columns of X (an array of columns, rows already scaled by sqrt(w * f)). */
  function lsq(X, tol = 1e-7) {
    const p = X.length; const Q = []; const keep = new Array(p).fill(false); const pos = new Array(p).fill(0); const Rcols = []; const cfs = new Array(p).fill(null);
    let r = 0;
    for (let j = 0; j < p; j++) {
      let v = X[j].slice(); const nrm0 = Math.sqrt(dot(v, v)); const cf = new Array(r).fill(0);
      if (r > 0) for (let pass = 0; pass < 2; pass++) for (let k = 0; k < r; k++) { const cc = dot(Q[k], v); v = v.map((x, i) => x - cc * Q[k][i]); cf[k] += cc; }
      const nrm = Math.sqrt(dot(v, v));
      if (nrm0 > 0 && nrm > tol * nrm0) { r += 1; Q.push(v.map((x) => x / nrm)); keep[j] = true; pos[j] = r; Rcols.push([...cf, nrm]); } else cfs[j] = cf;
    }
    const Rk = Array.from({ length: r }, () => new Array(r).fill(0));
    for (let k = 0; k < r; k++) for (let i = 0; i <= k; i++) Rk[i][k] = Rcols[k][i];
    return { Q, R: Rk, keep, pos, r, cfs };
  }
  function backsolve(Rk, b) {
    const r = Rk.length; const x = new Array(r).fill(0);
    for (let i = r - 1; i >= 0; i--) { let s = b[i]; for (let j = i + 1; j < r; j++) s -= Rk[i][j] * x[j]; x[i] = s / Rk[i][i]; }
    return x;
  }
  function rinv(Rk) { // upper-triangular inverse, column by column; returned as an array of rows
    const r = Rk.length; const out = Array.from({ length: r }, () => new Array(r).fill(0));
    for (let c = 0; c < r; c++) { const e = new Array(r).fill(0); e[c] = 1; const col = backsolve(Rk, e); for (let i = 0; i < r; i++) out[i][c] = col[i]; }
    return out;
  }
  const aat = (Ri) => { const r = Ri.length; return Array.from({ length: r }, (_, a) => Array.from({ length: r }, (_, b) => { let s = 0; for (let k = 0; k < r; k++) s += Ri[a][k] * Ri[b][k]; return s; })); };
  /** Q' v for a vector v, with Q an array of columns. */
  const qtv = (Q, v) => Q.map((q) => dot(q, v));
  const qv = (Q, c, n) => { const out = new Array(n).fill(0); for (let k = 0; k < Q.length; k++) for (let i = 0; i < n; i++) out[i] += Q[k][i] * c[k]; return out; };

  // ---------- model matrix ----------
  const centerLabel = (f, cen) => (cen >= 0 ? `(${f}-${R.algo.fmtG(cen, 6)})` : `(${f}+${R.algo.fmtG(-cen, 6)})`);
  function pieces(f, Fi, centered) {
    if (Fi.type === 'continuous') {
      const cen = centered ? Fi.mean : 0;
      return [{ label: centered ? centerLabel(f, cen) : f, v: Fi.x.map((x) => x - cen), part: { f, kind: 'c', center: cen } }];
    }
    const L = Fi.L; const out = [];
    for (let l = 1; l <= L - 1; l++) out.push({ label: `${f}[${Fi.levels[l - 1]}]`, v: Fi.code.map((c) => (c === l ? 1 : c === L ? -1 : 0)), part: { f, kind: 'n', lev: l, nlev: L } });
    return out;
  }
  function design(terms, F, centered, n) {
    const X = [new Array(n).fill(1)]; const labels = ['Intercept']; const parts = [[]]; const tix = [0];
    terms.forEach((t, ti) => {
      const pcs = t.map((f) => pieces(f, F[f], centered[f]));
      const counts = pcs.map((p) => p.length); const total = counts.reduce((a, b) => a * b, 1);
      for (let m = 0; m < total; m++) {
        let v = new Array(n).fill(1); const lab = []; const ps = []; let rem = m;
        for (let k = 0; k < t.length; k++) {
          const ix = rem % counts[k]; rem = Math.floor(rem / counts[k]);
          const pc = pcs[k][ix]; v = v.map((x, i) => x * pc.v[i]); lab.push(pc.label); ps.push(pc.part);
        }
        X.push(v); labels.push(lab.join('*')); parts.push(ps); tix.push(ti + 1);
      }
    });
    return { X, labels, parts, term: tix };
  }
  /** One design row for a setting (see fm_row in op_fit_model.R): level index for nominal (null = averaged), value for continuous. */
  function drow(parts, setting, unit = false) {
    return parts.map((ps) => {
      let v = 1;
      for (const p of ps) {
        const s = setting[p.f];
        if (p.kind === 'c') v *= unit ? 1 : s - p.center;
        else { if (s == null) return 0; v *= s === p.lev ? 1 : s === p.nlev ? -1 : 0; }
      }
      return v;
    });
  }
  function cellsOf(cm, nom) {
    const counts = nom.map((f) => cm.F[f].L); const total = counts.reduce((a, b) => a * b, 1); const out = [];
    for (let m = 0; m < total; m++) { const lv = {}; let rem = m; for (let k = 0; k < nom.length; k++) { lv[nom[k]] = (rem % counts[k]) + 1; rem = Math.floor(rem / counts[k]); } out.push(lv); }
    return out;
  }
  function connLetters(ord, sig) {
    const k = ord.length; const starts = [], ends = []; let lastEnd = -1;
    for (let i = 0; i < k; i++) {
      let j = i;
      const anySig = (a, b) => { for (let p = a; p <= b; p++) for (let q = a; q <= b; q++) if (sig[ord[p]][ord[q]]) return true; return false; };
      while (j < k - 1 && !anySig(i, j + 1)) j++;
      if (j > lastEnd) { starts.push(i); ends.push(j); lastEnd = j; }
    }
    return Array.from({ length: k }, (_, p) => starts.map((s, idx) => (s <= p && ends[idx] >= p ? String.fromCharCode(65 + idx) : null)).filter(Boolean).join(' '));
  }
  const orderDesc = (a) => a.map((v, i) => [v, i]).sort((p, q) => q[0] - p[0] || p[1] - q[1]).map((t) => t[1]);

  // ---------- the op ----------
  function fitModel(cols, args) {
    const ys = [].concat(args.ys || []); const terms = (args.terms || []).map((t) => [].concat(t)); const types = args.types || {};
    const personality = args.personality === 'logistic' ? 'logistic' : 'ls';
    if (ys.length < 1) throw new Error('at least one Y is required');
    if (terms.length < 1) throw new Error('the model has no effects');
    const facs = []; for (const t of terms) for (const f of t) if (!facs.includes(f)) facs.push(f);
    for (const nm of [...ys, ...facs, ...(args.weight ? [args.weight] : []), ...(args.freq ? [args.freq] : [])]) if (!cols[nm]) throw new Error(`unknown column '${nm}'`);
    const confidence = args.confidence == null ? 0.95 : args.confidence;
    const centerOn = args.center !== false;
    const reports = ys.map((yn) => one(cols, args, yn, terms, facs, types, personality, confidence, centerOn));
    return { kind: 'fit_model', personality, confidence, reports };
  }

  function one(cols, args, yn, terms, facs, types, personality, confidence, centerOn) {
    const nAll = cols[yn].length; const ok = new Array(nAll).fill(true); let yv = null, yc = null;
    if (personality === 'ls') { yv = num(cols[yn]); for (let i = 0; i < nAll; i++) ok[i] = ok[i] && fin(yv[i]); } else { yc = chr(cols[yn]); for (let i = 0; i < nAll; i++) ok[i] = ok[i] && yc[i] != null && yc[i] !== ''; }
    const raw = {};
    for (const f of facs) {
      if (types[f] === 'continuous') { raw[f] = num(cols[f]); for (let i = 0; i < nAll; i++) ok[i] = ok[i] && fin(raw[f][i]); }
      else { raw[f] = chr(cols[f]); for (let i = 0; i < nAll; i++) ok[i] = ok[i] && raw[f][i] != null && raw[f][i] !== ''; }
    }
    let wv = new Array(nAll).fill(1), fv = new Array(nAll).fill(1);
    if (args.weight) { wv = num(cols[args.weight]); for (let i = 0; i < nAll; i++) ok[i] = ok[i] && fin(wv[i]) && wv[i] > 0; }
    if (args.freq) { fv = num(cols[args.freq]).map((x) => (x == null ? null : Math.floor(x + 0.5))); for (let i = 0; i < nAll; i++) ok[i] = ok[i] && fin(fv[i]) && fv[i] > 0; }
    const rows = []; for (let i = 0; i < nAll; i++) if (ok[i]) rows.push(i);
    const n = rows.length;
    if (n < 3) throw new Error(`fewer than 3 complete rows for Y '${yn}'`);
    const w = rows.map((i) => wv[i]), fr = rows.map((i) => fv[i]), wf = w.map((x, i) => x * fr[i]);
    const F = {};
    for (const f of facs) {
      if (types[f] === 'continuous') {
        const x = rows.map((i) => raw[f][i]);
        if (new Set(x).size < 2) throw new Error(`Column '${f}' is constant among the rows used; it cannot be an effect`);
        F[f] = { type: 'continuous', x, mean: sum(x.map((v, i) => wf[i] * v)) / sum(wf) };
      } else {
        const s = rows.map((i) => raw[f][i]); const lv = sortLevels(s);
        if (lv.length < 2) throw new Error(`Column '${f}' is constant among the rows used; it cannot be an effect`);
        const idx = new Map(lv.map((l, i) => [l, i + 1]));
        F[f] = { type: 'nominal', levels: lv, L: lv.length, code: s.map((v) => idx.get(v)) };
      }
    }
    const centered = {};
    for (const f of facs) centered[f] = centerOn && F[f].type === 'continuous' && terms.some((t) => t.includes(f) && t.length >= 2);
    for (const t of terms) t.forEach((f, i) => { if (t.indexOf(f) !== i && F[f].type !== 'continuous') throw new Error(`Term '${t.join('*')}' repeats the nominal column '${f}'; a quadratic needs a continuous column`); });
    const D = design(terms, F, centered, n);
    const tl = terms.map((t) => t.join('*'));
    const cm = { yn, rows, w, fr, F, facs, centered, D, terms, tl, confidence, args };
    return personality === 'ls' ? ls(cm, rows.map((i) => yv[i])) : logistic(cm, rows.map((i) => yc[i]));
  }

  function termTable(cm, fit) {
    return cm.terms.map((t, i) => {
      const ti = i + 1; const j = []; cm.D.term.forEach((x, c) => { if (x === ti) j.push(c); });
      const kept = j.filter((c) => fit.keep[c]);
      return { label: cm.tl[i], factors: t.slice(), nparm: j.length, df: kept.length, lost_dfs: j.length - kept.length, cols: j.slice() };
    });
  }
  const termCols = (cm, ti) => { const j = []; cm.D.term.forEach((x, c) => { if (x === ti) j.push(c); }); return j; };
  const columnsOut = (cm, fit) => cm.D.labels.map((label, j) => ({ label, term: cm.D.term[j], parts: cm.D.parts[j], aliased: !fit.keep[j] }));
  function factorInfo(cm) {
    return cm.facs.map((f) => { const Fi = cm.F[f];
      if (Fi.type === 'continuous') return { name: f, kind: 'continuous', min: arrMin(Fi.x), max: arrMax(Fi.x), mean: Fi.mean, center: cm.centered[f] ? Fi.mean : 0 };
      return { name: f, kind: 'nominal', levels: Fi.levels.slice() }; });
  }
  function covbRows(V, s2, keep) {
    const p = keep.length; const kc = []; keep.forEach((k, j) => { if (k) kc.push(j); });
    const CB = Array.from({ length: p }, () => new Array(p).fill(0));
    kc.forEach((a, ia) => kc.forEach((b, ib) => { CB[a][b] = V[ia][ib] * s2; }));
    return CB;
  }

  // ---------- Standard Least Squares ----------
  // loops, not Math.min(...a): a spread over a row-sized array overflows the stack near 100,000 rows
  const arrMin = (a) => { let m = Infinity; for (let i = 0; i < a.length; i++) if (a[i] < m) m = a[i]; return m; }, arrMax = (a) => { let m = -Infinity; for (let i = 0; i < a.length; i++) if (a[i] > m) m = a[i]; return m; };
  function ls(cm, y) {
    const X = cm.D.X; const n = X[0].length; const p = X.length; const yn = cm.yn; const w = cm.w, fr = cm.fr; const wf = w.map((x, i) => x * fr[i]); const sw = wf.map(Math.sqrt);
    const conf = cm.confidence, alpha = 1 - conf;
    const Xs = X.map((c) => c.map((x, i) => x * sw[i])); const ys = y.map((x, i) => x * sw[i]);
    const fit = lsq(Xs); const r = fit.r;
    if (r < 2) throw new Error('The model has no estimable terms');
    const N = sum(fr); const dfe = N - r;
    if (dfe <= 0) throw new Error(`The model has ${r} parameters but only ${N} observations: there are no error degrees of freedom`);
    const Q = fit.Q; const kcols = []; fit.keep.forEach((k, j) => { if (k) kcols.push(j); });
    const bk = backsolve(fit.R, qtv(Q, ys));
    const beta = new Array(p).fill(0); kcols.forEach((c, i) => { beta[c] = bk[i]; });
    const fitted = new Array(n).fill(0); kcols.forEach((c, i) => { for (let t = 0; t < n; t++) fitted[t] += X[c][t] * bk[i]; });
    const res = y.map((v, i) => v - fitted[i]);
    let sse = 0; for (let i = 0; i < n; i++) sse += wf[i] * res[i] * res[i];
    const ybar = sum(wf.map((x, i) => x * y[i])) / sum(wf); let tss = 0; for (let i = 0; i < n; i++) tss += wf[i] * (y[i] - ybar) ** 2;
    if (!(tss > 0)) throw new Error(`Y '${yn}' is constant among the rows used`);
    // An exact fit: the residual sum of squares is zero to rounding relative to the total (floor 1e-20 of the total sum of squares, the same
    // in r/op_fit_model.R). RMSE is 0, R square 1, and the standard errors, t ratios, F ratios and p values are missing, not rounding noise.
    const exact = sse <= 1e-20 * tss;
    if (exact) { sse = 0; for (let i = 0; i < n; i++) res[i] = 0; }
    const mse = sse / dfe; const s = Math.sqrt(mse);
    const Ri = rinv(fit.R); const V = aat(Ri);
    const seK = V.map((row, i) => s * Math.sqrt(row[i])); const crit = qt(1 - alpha / 2, dfe);
    const se = new Array(p).fill(null), tt = new Array(p).fill(null), pp = new Array(p).fill(null);
    if (!exact) kcols.forEach((c, i) => { se[c] = seK[i]; tt[c] = bk[i] / seK[i]; pp[c] = 2 * pt(-Math.abs(tt[c]), dfe); });
    const modelDf = r - 1, modelSs = tss - sse, modelMs = modelSs / modelDf, fAll = exact ? null : modelMs / mse;
    const summary = { rsquare: 1 - sse / tss, rsquare_adj: 1 - (sse / dfe) / (tss / (N - 1)), rmse: s, mean_response: ybar, observations: N };
    const anova = [{ source: 'Model', df: modelDf, ss: modelSs, ms: modelMs, f_ratio: fAll, prob_f: exact ? null : pf(fAll, modelDf, dfe, false) },
      { source: 'Error', df: dfe, ss: sse, ms: mse }, { source: 'C. Total', df: N - 1, ss: tss }];
    // diagnostics
    const h = new Array(n).fill(0); for (let k = 0; k < Q.length; k++) for (let i = 0; i < n; i++) h[i] += Q[k][i] ** 2;
    for (let i = 0; i < n; i++) h[i] /= fr[i];
    const stud = new Array(n), cook = new Array(n);
    for (let i = 0; i < n; i++) {
      if (exact) { stud[i] = null; cook[i] = null; } else if (1 - h[i] > 1e-10) { stud[i] = res[i] * Math.sqrt(w[i]) / (s * Math.sqrt(Math.max(1 - h[i], 0))); cook[i] = stud[i] ** 2 * h[i] / ((1 - h[i]) * r); } else { stud[i] = null; cook[i] = null; }
    }
    const rk = new Array(n); res.map((v, i) => [Number(v.toPrecision(12)), i]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).forEach((t, pos) => { rk[t[1]] = pos + 1; });
    const qqz = rk.map((q) => qnorm((q - 0.5) / n));
    // lack of fit
    let lof = null;
    const key = y.map((_, i) => cm.facs.map((f) => (cm.F[f].type === 'continuous' ? String(Number(cm.F[f].x[i].toPrecision(15))) : String(cm.F[f].code[i]))).join('\r'));
    const ukeys = []; const kmap = new Map(); key.forEach((k) => { if (!kmap.has(k)) { kmap.set(k, ukeys.length); ukeys.push(k); } });
    const gid = key.map((k) => kmap.get(k)); const G = ukeys.length; const dfp = N - G;
    if (dfp > 0 && dfe - dfp >= 1 && !exact) {
      const gs = new Array(G).fill(0), gw = new Array(G).fill(0); for (let i = 0; i < n; i++) { gs[gid[i]] += wf[i] * y[i]; gw[gid[i]] += wf[i]; }
      const gm = gs.map((v, g) => v / gw[g]); let ssp = 0; for (let i = 0; i < n; i++) ssp += wf[i] * (y[i] - gm[gid[i]]) ** 2;
      if (ssp > 1e-12 * sse) { // pure error that is zero to rounding gives no F ratio (relative floor, same as op_fit_model.R)
        const ssl = sse - ssp, dfl = dfe - dfp, fl = (ssl / dfl) / (ssp / dfp);
        lof = { rows: [{ source: 'Lack Of Fit', df: dfl, ss: ssl, ms: ssl / dfl, f_ratio: fl, prob_f: pf(fl, dfl, dfp, false) }, { source: 'Pure Error', df: dfp, ss: ssp, ms: ssp / dfp }, { source: 'Total Error', df: dfe, ss: sse }], max_rsq: 1 - ssp / tss };
      }
    }
    // effect tests
    const ttab = termTable(cm, fit); const effect = [];
    cm.terms.forEach((t, i) => {
      const j = termCols(cm, i + 1); const kept = j.filter((c) => fit.keep[c]); const k = kept.length; const tab = ttab[i];
      if (k === 0) { effect.push({ term: cm.tl[i], nparm: tab.nparm, df: 0, lost_dfs: tab.lost_dfs, ss: null, f_ratio: null, prob_f: null }); return; }
      const pk = kept.map((c) => fit.pos[c] - 1); const b = pk.map((q) => bk[q]);
      const Vt = pk.map((a) => pk.map((c) => V[a][c])); const Vi = inv(Vt); const ss = dot(b, matVec(Vi, b)); const fv = exact ? null : (ss / k) / mse;
      effect.push({ term: cm.tl[i], nparm: tab.nparm, df: k, lost_dfs: tab.lost_dfs, ss, f_ratio: fv, prob_f: exact ? null : pf(fv, k, dfe, false) });
    });
    // VIF
    let vif = null;
    if (cm.args.vif === true) {
      vif = new Array(p).fill(null); const nk = kcols.filter((c) => c !== 0);
      if (nk.length >= 2) {
        const Wt = sum(wf); const Xc = nk.map((c) => { const mu = sum(X[c].map((x, i) => x * wf[i])) / Wt; return X[c].map((x, i) => (x - mu) * sw[i]); });
        const fc = lsq(Xc);
        if (fc.r === nk.length) { const Rci = rinv(fc.R); const Vc = aat(Rci); nk.forEach((c, i) => { vif[c] = Vc[i][i] * sum(Xc[i].map((x) => x * x)); }); }
      } else if (nk.length === 1) vif[nk[0]] = 1;
    }
    const pe = cm.D.labels.map((label, j) => {
      if (!fit.keep[j]) return { term: label, estimate: 0, std_error: null, t_ratio: null, prob_t: null, biased: true, vif: null };
      return { term: label, estimate: beta[j], std_error: se[j], t_ratio: tt[j], prob_t: pp[j], biased: false, vif: vif ? vif[j] : null };
    });
    // expanded estimates
    const expanded = [{ term: 'Intercept', estimate: beta[0], std_error: se[0], t_ratio: tt[0], prob_t: pp[0] }];
    cm.terms.forEach((t, i) => {
      const j = termCols(cm, i + 1); const nom = t.filter((f) => cm.F[f].type === 'nominal');
      if (!nom.length) { for (const jj of j) expanded.push({ term: cm.D.labels[jj], estimate: beta[jj], std_error: se[jj], t_ratio: tt[jj], prob_t: pp[jj] }); return; }
      for (const cell of cellsOf(cm, nom)) {
        const st = {}; for (const f of t) st[f] = cm.F[f].type === 'continuous' ? 1 : cell[f];
        const cvec = new Array(p).fill(0); const row = drow(j.map((c) => cm.D.parts[c]), st, true); j.forEach((c, q) => { cvec[c] = row[q]; });
        let est = 0; for (let c = 0; c < p; c++) est += cvec[c] * beta[c];
        const ck = kcols.map((c) => cvec[c]); const sev = exact ? null : s * Math.sqrt(quad(V, ck));
        const lab = t.map((f) => (cm.F[f].type === 'continuous' ? (cm.centered[f] ? centerLabel(f, cm.F[f].mean) : f) : `${f}[${cm.F[f].levels[cell[f] - 1]}]`)).join('*');
        const tv = sev != null && sev > 0 ? est / sev : null;
        expanded.push({ term: lab, estimate: est, std_error: sev, t_ratio: tv, prob_t: tv == null ? null : 2 * pt(-Math.abs(tv), dfe) });
      }
    });
    const mlen = 40; const glo = arrMin(fitted), ghi = arrMax(fitted); const wg = seqLen(mlen).map((q) => glo + (ghi - glo) * q / (mlen - 1));
    const whalf = wg.map((g) => fmCrit(modelDf, conf, dfe) * s * Math.sqrt(1 / sum(wf) + (g - ybar) ** 2 / modelSs));
    const out = { kind: 'ls', y: yn, n, observations: N, sum_wgts: sum(wf), rows: cm.rows.slice(),
      actual: y, predicted: fitted, residual: res, hat: h, studentized: stud, cooks_d: cook, qq_z: qqz,
      whole_curve: { x: wg, fit: wg.slice(), lower: wg.map((g, q) => g - whalf[q]), upper: wg.map((g, q) => g + whalf[q]) },
      columns: columnsOut(cm, fit), terms: ttab, summary_of_fit: summary, anova, lack_of_fit: lof,
      parameter_estimates: pe, expanded_estimates: expanded, effect_tests: effect, rank: r, dfe, crit, confidence: conf,
      profiler: { factors: factorInfo(cm), covb: covbRows(V, mse, fit.keep), sigma: s, y_range: [arrMin(y), arrMax(y)] } };
    if (exact) { out.exact_fit = true; out.note = 'The fit is exact: the residual sum of squares is zero to rounding relative to the total, so the Root Mean Square Error is 0 and R square is 1; standard errors, t ratios, F ratios and p values are not reported.'; }
    if (cm.args.details === true) out.effect_details = details(cm, fit, beta, V, s, dfe, kcols, y, exact);
    if (cm.args.leverage === true) out.leverage = leverage(cm, fit, Xs, ys, bk, s, dfe, effect, kcols, ybar, wf);
    return out;
  }

  function details(cm, fit, beta, V, s, dfe, kcols, y, exact = false) {
    const conf = cm.confidence; const out = []; const wf = cm.w.map((x, i) => x * cm.fr[i]);
    const base = {}; for (const f of cm.facs) if (cm.F[f].type === 'continuous') base[f] = cm.F[f].mean;
    const dropped = []; fit.keep.forEach((k, j) => { if (!k) dropped.push(j); });
    const Ri = dropped.length ? rinv(fit.R) : null;
    const estOk = (xf) => {
      const xk = kcols.map((c) => xf[c]);
      for (const j of dropped) { const cf = fit.cfs[j].concat(new Array(Math.max(0, Ri.length - fit.cfs[j].length)).fill(0)); const dep = matVec(Ri, cf); if (Math.abs(xf[j] - dot(xk, dep)) > 1e-8 * Math.max(1, Math.abs(xf[j]))) return false; }
      return true;
    };
    cm.terms.forEach((t, ti) => {
      if (!t.every((f) => cm.F[f].type === 'nominal')) return;
      const xs = [], lsm = [];
      for (const cell of cellsOf(cm, t)) {
        const st = { ...base }; for (const f of t) st[f] = cell[f];
        for (const f of cm.facs) if (cm.F[f].type === 'nominal' && !t.includes(f)) st[f] = null;
        const xf = drow(cm.D.parts, st); xs.push(xf);
        const est = estOk(xf); const xk = kcols.map((c) => xf[c]);
        let nn = 0, sw = 0, sy = 0;
        for (let i = 0; i < y.length; i++) { if (t.every((f) => cm.F[f].code[i] === cell[f])) { nn += cm.fr[i]; sw += wf[i]; sy += wf[i] * y[i]; } }
        const mm = nn > 0 ? sy / sw : null;
        const lv = t.map((f) => cm.F[f].levels[cell[f] - 1]);
        let lsmean = null, sem = null; if (est) { lsmean = 0; kcols.forEach((c, q) => { lsmean += xk[q] * beta[c]; }); sem = exact ? null : s * Math.sqrt(quad(V, xk)); }
        lsm.push({ level: lv.join(','), levels: lv, lsmean, std_error: sem, mean: mm, n: nn, nonest: !est });
      }
      const item = { term: cm.tl[ti], factors: t.slice(), lsmeans: lsm, tukey: null };
      if (t.length === 1 && lsm.every((l) => !l.nonest) && dfe >= 2 && !exact) {
        const k = lsm.length; const sig = Array.from({ length: k }, () => new Array(k).fill(false)); const pairs = []; const crit = qtukey(conf, k, dfe) / Math.SQRT2;
        for (let i = 0; i < k - 1; i++) for (let j = i + 1; j < k; j++) {
          const dx = kcols.map((c) => xs[i][c] - xs[j][c]); const d = lsm[i].lsmean - lsm[j].lsmean;
          const sed = s * Math.sqrt(quad(V, dx));
          const pv = ptukey((Math.abs(d) / sed) * Math.SQRT2, k, dfe, 1, false);
          sig[i][j] = sig[j][i] = pv < 1 - conf;
          const hi = d >= 0 ? i : j, lo = d >= 0 ? j : i, dd = Math.abs(d);
          pairs.push({ level: lsm[hi].level, level2: lsm[lo].level, difference: dd, std_err_dif: sed, lower_cl: dd - crit * sed, upper_cl: dd + crit * sed, p_value: pv });
        }
        const sorted = pairs.map((q, i) => [q, i]).sort((a, b) => b[0].difference - a[0].difference || a[1] - b[1]).map((q) => q[0]);
        const ms = lsm.map((l) => l.lsmean); const ord = orderDesc(ms); const lt = connLetters(ord, sig);
        item.tukey = { name: 'All Pairs Tukey HSD', quantile: crit, alpha: 1 - conf, pairs: sorted, letters: ord.map((o, q) => ({ level: lsm[o].level, letters: lt[q], lsmean: ms[o], number: lsm[o].n })) };
      }
      out.push(item);
    });
    return out;
  }

  function leverage(cm, fit, Xs, ys, bk, s, dfe, effect, kcols, ybar, wf) {
    const conf = cm.confidence; const X = cm.D.X; const sw = wf.map(Math.sqrt); const W = sum(wf); const n = ys.length; const out = [];
    cm.terms.forEach((t, i) => {
      const j = termCols(cm, i + 1); const kept = j.filter((c) => fit.keep[c]); const k = kept.length;
      if (k === 0) { out.push({ term: cm.tl[i], df: 0 }); return; }
      const others = kcols.filter((c) => !kept.includes(c));
      const Qo = lsq(others.map((c) => Xs[c])).Q;
      const proj = (v) => { const pr = qv(Qo, qtv(Qo, v), n); return v.map((x, q) => x - pr[q]); };
      const yr = proj(ys); const xr = kept.map((c) => proj(Xs[c]));
      const bT = kept.map((c) => bk[fit.pos[c] - 1]);
      let xplot, sxx, slope, xm, crit;
      if (k === 1) {
        const xp = xr[0]; xm = sum(X[kept[0]].map((x, q) => x * wf[q])) / W;
        xplot = xp.map((x, q) => x / sw[q] + xm); sxx = sum(xp.map((x) => x * x)); slope = bT[0]; crit = fmCrit(1, conf, dfe);
      } else {
        const yt = new Array(n).fill(0); for (let m = 0; m < k; m++) for (let q = 0; q < n; q++) yt[q] += xr[m][q] * bT[m];
        xplot = yt.map((x, q) => x / sw[q] + ybar); sxx = sum(yt.map((x) => x * x)); slope = 1; xm = ybar; crit = fmCrit(k, conf, dfe);
      }
      const yplot = yr.map((x, q) => x / sw[q] + ybar);
      const m = 40; const lo = arrMin(xplot), hi = arrMax(xplot); const grid = seqLen(m).map((q) => lo + (hi - lo) * q / (m - 1));
      const half = grid.map((g) => crit * s * Math.sqrt(1 / W + (g - xm) ** 2 / sxx)); const fl = grid.map((g) => ybar + slope * (g - xm));
      const et = effect[i];
      out.push({ term: cm.tl[i], df: k, x: xplot, y: yplot, slope, x_mean: xm, y_mean: ybar, f_ratio: et.f_ratio, prob_f: et.prob_f, curve: { x: grid, fit: fl, lower: fl.map((v, q) => v - half[q]), upper: fl.map((v, q) => v + half[q]) } });
    });
    return out;
  }

  // ---------- Nominal Logistic ----------
  const linkinv = (eta) => { const t = eta < -30 ? EPS : eta > 30 ? 1 / EPS : Math.exp(eta); return t / (1 + t); };
  const muEta = (eta) => { if (eta > 30 || eta < -30) return EPS; const o = 1 + Math.exp(eta); return Math.exp(eta) / (o * o); };
  const yLogY = (y, mu) => (y !== 0 ? y * Math.log(y / mu) : 0);
  const devres = (y, mu) => 2 * (yLogY(y, mu) + yLogY(1 - y, 1 - mu));

  function irls(Xc, y, pw) { // Xc: array of columns
    const n = y.length; const p = Xc.length;
    let mu = y.map((v, i) => (pw[i] * v + 0.5) / (pw[i] + 1)); let eta = mu.map((m) => Math.log(m / (1 - m))); mu = eta.map(linkinv);
    let devold = 0; for (let i = 0; i < n; i++) devold += pw[i] * devres(y[i], mu[i]);
    let conv = false, dev = devold, fit = null, iter = 0, beta = null;
    for (iter = 1; iter <= 25; iter++) {
      const me = eta.map(muEta); const z = eta.map((e, i) => e + (y[i] - mu[i]) / me[i]); const wz = mu.map((m, i) => Math.sqrt(pw[i] * me[i] * me[i] / (m * (1 - m))));
      fit = lsq(Xc.map((c) => c.map((x, i) => x * wz[i])), 1e-10);
      if (fit.r < p) return { error: 'singular' };
      beta = backsolve(fit.R, qtv(fit.Q, z.map((v, i) => v * wz[i])));
      eta = new Array(n).fill(0); for (let c = 0; c < p; c++) for (let i = 0; i < n; i++) eta[i] += Xc[c][i] * beta[c];
      mu = eta.map(linkinv);
      dev = 0; for (let i = 0; i < n; i++) dev += pw[i] * devres(y[i], mu[i]);
      if (!Number.isFinite(dev)) return { error: 'non-finite deviance' };
      if (Math.abs(dev - devold) / (Math.abs(dev) + 0.1) < 1e-8) { conv = true; break; }
      devold = dev;
    }
    const wtdmu = sum(pw.map((w, i) => w * y[i])) / sum(pw); let nulldev = 0; for (let i = 0; i < n; i++) nulldev += pw[i] * devres(y[i], wtdmu);
    const Ri = rinv(fit.R);
    return { beta, V: aat(Ri), dev, nulldev, mu, conv, iter: conv ? iter : 25 };
  }

  function logistic(cm, yc) {
    const X = cm.D.X; const n = X[0].length; const p = X.length; const yn = cm.yn; const w = cm.w, fr = cm.fr; const pw = w.map((x, i) => x * fr[i]);
    const lev = [...new Set(yc)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    if (lev.length < 2) throw new Error(`Y '${yn}' has only one level among the complete rows; a logistic fit needs two`);
    if (lev.length > 2) throw new Error(`Y '${yn}' has ${lev.length} levels; only two levels are supported by the logistic fit (a multinomial or ordinal fit is not available)`);
    const y1 = yc.map((v) => (v === lev[0] ? 1 : 0));
    const fit0 = lsq(X.map((c) => c.map((x, i) => x * Math.sqrt(pw[i])))); const kcols = []; fit0.keep.forEach((k, j) => { if (k) kcols.push(j); }); const r = fit0.r;
    if (r < 2) throw new Error('The model has no estimable terms');
    const N = sum(fr);
    if (N <= r) throw new Error(`The model has ${r} parameters but only ${N} observations`);
    const g = irls(kcols.map((c) => X[c]), y1, pw);
    if (g.error) throw new Error(`The logistic fit failed: ${g.error}`);
    if (!g.conv) throw new Error('The logistic fit did not converge in 25 iterations; the estimates are unstable');
    if (g.mu.some((m) => m > 1 - 1e-8 || m < 1e-8)) throw new Error('The logistic fit produced fitted probabilities of 0 or 1 (separation); the estimates are unstable');
    const seK = g.V.map((row, i) => Math.sqrt(row[i])); const chiK = g.beta.map((b, i) => (b / seK[i]) ** 2);
    const full = g.dev / 2, reduced = g.nulldev / 2, dif = reduced - full;
    const aic = 2 * full + 2 * r; const aicc = N - r - 1 > 0 ? aic + 2 * r * (r + 1) / (N - r - 1) : null;
    const beta = new Array(p).fill(0), se = new Array(p).fill(null), chi = new Array(p).fill(null);
    kcols.forEach((c, i) => { beta[c] = g.beta[i]; se[c] = seK[i]; chi[c] = chiK[i]; });
    const pe = cm.D.labels.map((label, j) => {
      if (!fit0.keep[j]) return { term: label, estimate: 0, std_error: null, chisq: null, prob: null, biased: true };
      return { term: label, estimate: beta[j], std_error: se[j], chisq: chi[j], prob: pchisq(chi[j], 1, false), biased: false };
    });
    const ttab = termTable(cm, fit0); const eff = [];
    cm.terms.forEach((t, i) => {
      const j = termCols(cm, i + 1); const kept = j.filter((c) => fit0.keep[c]); const k = kept.length; const tab = ttab[i];
      const rec = { term: cm.tl[i], nparm: tab.nparm, df: k, lost_dfs: tab.lost_dfs, chisq: null, prob: null };
      if (k > 0) {
        const g2 = irls(kcols.filter((c) => !kept.includes(c)).map((c) => X[c]), y1, pw);
        if (!g2.error && g2.conv) { const cs = g2.dev - g.dev; rec.chisq = cs; rec.prob = pchisq(cs, k, false); }
      }
      eff.push(rec);
    });
    const predFirst = g.mu.map((m) => m >= 0.5);
    const confCounts = [0, 1].map((a) => [0, 1].map((b) => { let s = 0; for (let i = 0; i < n; i++) if (yc[i] === lev[a] && (b === 0 ? predFirst[i] : !predFirst[i])) s += fr[i]; return s; }));
    const cnt = lev.map((l) => { let s = 0; for (let i = 0; i < n; i++) if (yc[i] === l) s += fr[i]; return s; });
    return { kind: 'logistic', y: yn, n, observations: N, sum_wgts: sum(pw), rows: cm.rows.slice(), levels: lev.slice(), counts: cnt, log_odds: `${lev[0]}/${lev[1]}`,
      actual: yc, prob: g.mu, predicted: predFirst.map((f) => (f ? lev[0] : lev[1])), confusion: confCounts,
      columns: columnsOut(cm, fit0), terms: ttab, rank: r, iterations: g.iter,
      whole_model: { neg_loglik_difference: dif, neg_loglik_full: full, neg_loglik_reduced: reduced, chisq: 2 * dif, df: r - 1, prob: pchisq(2 * dif, r - 1, false), rsquare_u: dif / reduced, aicc, bic: 2 * full + r * Math.log(N), observations: N },
      parameter_estimates: pe, effect_tests: eff, crit: qnorm(1 - (1 - cm.confidence) / 2), confidence: cm.confidence,
      profiler: { factors: factorInfo(cm), covb: covbRows(g.V, 1, fit0.keep), sigma: 1, y_range: [0, 1] } };
  }

  const { ptukey, qtukey } = R.algo;
  R.ops.fit_model = fitModel;
})(typeof StemleafR !== 'undefined' ? StemleafR : window.StemleafR);
