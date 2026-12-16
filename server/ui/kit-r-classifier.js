/* Stemleaf: the Classifier op in JavaScript, for saved documents (html=true) with no server behind them. Matches
   server/r/op_classifier.R step by step; server/r/compare.mjs classifier proves it against R (1e-9 relative), which
   needs identical fold assignment (a mulberry32 generator, never Math.random) and identical iteration rules.
   Ported: stratified and grouped repeated k-fold and leave-one-out folds, in-fold feature selection (F or variance),
   nested tuning by inner cross-validation, nearest shrunken centroids (Tibshirani et al. 2002), diagonal LDA, the linear
   predictor score (after Wright et al. 2003), k nearest neighbors, elastic net multinomial regression by cyclic coordinate
   descent on a quadratic approximation per class, the performance report (confusion matrix, per-class rates with Wilson
   intervals, one-against-rest AUC, Hand and Till's M, calibration, the indeterminate-zone curve), the learning curve, the
   locked model object and its application to another table (mode "predict"). */
(function (R) {
  'use strict';
  const { qnorm } = R.dist;

  const METHOD_NAMES = ['centroids', 'lps', 'dlda', 'knn', 'logistic'];
  const MAX_FEATURES = 30000, MAX_SAMPLES = 500, MAXOUT = 100, MAXIN = 500, TOL_IN = 1e-9, TOL_OUT = 1e-9;

  const num = (v) => v.map((x) => (x == null ? null : typeof x === 'number' ? x : Number.isFinite(Number(x)) && String(x).trim() !== '' ? Number(x) : null));
  const chr = (v) => v.map((x) => (x == null ? null : String(x)));
  const seq = (n) => Array.from({ length: n }, (_, i) => i);
  const sortedUnique = (a) => [...new Set(a)].sort((p, q) => (p < q ? -1 : p > q ? 1 : 0));
  const fin = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : NaN);
  const asArr = (v) => (Array.isArray(v) ? v : [v]);
  const get = (a, nm, def) => (a[nm] == null ? def : a[nm]);

  // ---- seeded generator: mulberry32 (same numbers as clf_rng in op_classifier.R) ----
  function rngOf(seed) {
    let s = seed | 0;
    return () => { s |= 0; s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  function shuffle(n, rng) { // a permutation of 1..n, Fisher-Yates from the top
    const p = seq(n).map((i) => i + 1);
    for (let i = n; i >= 2; i--) { const j = Math.floor(rng() * i); const t = p[i - 1]; p[i - 1] = p[j]; p[j] = t; }
    return p;
  }
  const median = (x) => { const s = x.slice().sort((a, b) => a - b); const n = s.length; return n % 2 === 1 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; };
  const soft = (u, t) => (u > t ? u - t : u < -t ? u + t : 0);
  const rowsOf = (X, idx) => idx.map((i) => X[i]);
  const colsOf = (X, sel) => X.map((r) => sel.map((j) => r[j]));
  const tabulate = (v, k) => { const t = new Array(k).fill(0); for (const x of v) t[x - 1]++; return t; };
  const argmaxRow = (r) => { let m = r[0]; for (let k = 1; k < r.length; k++) if (r[k] > m) m = r[k]; for (let k = 0; k < r.length; k++) if (r[k] >= m - 1e-12) return k; return 0; };
  const argmax = (P) => P.map(argmaxRow); // 0-based
  const rowMax = (r) => { let m = r[0]; for (let k = 1; k < r.length; k++) if (r[k] > m) m = r[k]; return m; };
  const rowMin = (r) => { let m = r[0]; for (let k = 1; k < r.length; k++) if (r[k] < m) m = r[k]; return m; };
  const sum = (a) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i]; return s; };
  const softmax = (E) => E.map((r) => { const m = rowMax(r); const q = r.map((v) => Math.exp(v - m)); const t = sum(q); return q.map((v) => v / t); });

  // ---- configuration ----
  function cfgOf(args) {
    const cfg = {
      mode: get(args, 'mode', 'cv'), method: get(args, 'method', 'centroids'), select: get(args, 'select', 'none'), n_select: Number(get(args, 'n_select', 100)),
      folds: Number(get(args, 'folds', 5)), repeats: Number(get(args, 'repeats', 1)), seed: Number(get(args, 'seed', 1)), loo: args.loo === true,
      inner_folds: Number(get(args, 'inner_folds', 5)), tune: args.tune !== false, param: args.param == null ? NaN : Number(args.param),
      priors: get(args, 'priors', 'proportional'), n_thresholds: Number(get(args, 'n_thresholds', 30)), n_genes: Number(get(args, 'n_genes', 50)),
      k_grid: asArr(get(args, 'k_grid', [1, 3, 5, 7, 9, 11, 13, 15])).map(Number), k: Number(get(args, 'k', 5)), distance: get(args, 'distance', 'euclidean'),
      knn_scale: args.knn_scale !== false, alpha: Number(get(args, 'alpha', 0.5)), n_lambda: Number(get(args, 'n_lambda', 20)), lambda_ratio: Number(get(args, 'lambda_ratio', 0.01)),
      threshold: Number(get(args, 'threshold', 0)), learning_curve: args.learning_curve === true, lock: args.lock === true,
    };
    const whole = (v) => Number.isFinite(v) && v === Math.floor(v);
    if (!METHOD_NAMES.includes(cfg.method)) throw new Error(`unknown method '${cfg.method}'; use one of ${METHOD_NAMES.join(', ')}`);
    if (!['none', 'f', 'variance'].includes(cfg.select)) throw new Error('select must be none, f or variance');
    if (!['proportional', 'equal'].includes(cfg.priors)) throw new Error('priors must be proportional or equal');
    if (!['euclidean', 'correlation'].includes(cfg.distance)) throw new Error('distance must be euclidean or correlation');
    if (!Number.isFinite(cfg.n_select) || cfg.n_select < 1) throw new Error('n_select must be at least 1');
    if (!whole(cfg.folds) || cfg.folds < 2) throw new Error('folds must be a whole number of at least 2');
    if (!whole(cfg.inner_folds) || cfg.inner_folds < 2) throw new Error('inner_folds must be a whole number of at least 2');
    if (!whole(cfg.repeats) || cfg.repeats < 1 || cfg.repeats > 50) throw new Error('repeats must be a whole number from 1 to 50');
    if (!whole(cfg.seed) || cfg.seed < 0 || cfg.seed > 1e9) throw new Error('seed must be a whole number from 0 to 1000000000');
    if (!Number.isFinite(cfg.threshold) || cfg.threshold < 0 || cfg.threshold > 1) throw new Error('threshold must be between 0 and 1');
    if (!Number.isFinite(cfg.alpha) || cfg.alpha < 0 || cfg.alpha > 1) throw new Error('alpha must be between 0 and 1');
    if (!Number.isFinite(cfg.n_thresholds) || cfg.n_thresholds < 2 || cfg.n_thresholds > 200) throw new Error('n_thresholds must be from 2 to 200');
    if (!Number.isFinite(cfg.n_lambda) || cfg.n_lambda < 2 || cfg.n_lambda > 200) throw new Error('n_lambda must be from 2 to 200');
    if (!Number.isFinite(cfg.lambda_ratio) || cfg.lambda_ratio <= 0 || cfg.lambda_ratio >= 1) throw new Error('lambda_ratio must be between 0 and 1, exclusive');
    if (!cfg.k_grid.length || cfg.k_grid.some((v) => !whole(v) || v < 1)) throw new Error('k_grid must be whole numbers of at least 1');
    if (!whole(cfg.k) || cfg.k < 1) throw new Error('k must be a whole number of at least 1');
    if (!Number.isFinite(cfg.n_genes) || cfg.n_genes < 0) throw new Error('n_genes must be 0 (all) or a positive whole number');
    cfg.k_grid = sortedUnique(cfg.k_grid).sort((a, b) => a - b);
    return cfg;
  }

  // ---- data ----
  function scaleRule(X) {
    let mn = Infinity, mx = -Infinity, nInt = 0, cnt = 0;
    for (const r of X) for (const v of r) { if (v < mn) mn = v; if (v > mx) mx = v; if (Math.abs(v - Math.round(v)) < 1e-9) nInt++; cnt++; }
    return mn >= 0 && mx >= 100 && nInt / cnt >= 0.99 ? 'count-like' : 'log-like';
  }
  function prep(cols, args) {
    const cl = args.class;
    if (cl == null || cl === '') throw new Error('class (the column holding the class labels) is required');
    if (cols[cl] == null) throw new Error(`unknown column '${cl}'`);
    const feats = args.features == null ? [] : asArr(args.features).map(String);
    if (feats.length < 2) throw new Error('give at least 2 feature columns (features, or feature_pattern in the tile)');
    if (new Set(feats).size !== feats.length) throw new Error('features lists a column more than once');
    if (feats.includes(cl)) throw new Error('the class column cannot also be a feature');
    for (const f of feats) if (cols[f] == null) throw new Error(`unknown feature column '${f}'`);
    if (feats.length > MAX_FEATURES) throw new Error(`${feats.length} features is more than the limit of ${MAX_FEATURES} per call; filter to the top variance or the expressed genes with the matrix tools first`);
    let gname = args.group; if (gname === '') gname = null; if (gname === undefined) gname = null;
    if (gname != null && cols[gname] == null) throw new Error(`unknown group column '${gname}'`);
    const yv = chr(cols[cl]); const gv = gname == null ? null : chr(cols[gname]);
    const rows = [];
    for (let i = 0; i < yv.length; i++) if (yv[i] != null && yv[i] !== '' && (gv == null || (gv[i] != null && gv[i] !== ''))) rows.push(i);
    const nDropped = yv.length - rows.length, n = rows.length;
    if (n > MAX_SAMPLES) throw new Error(`${n} samples is more than the limit of ${MAX_SAMPLES} per call; use the Data Filter or subset_table to reduce the table`);
    const X = rows.map(() => new Array(feats.length));
    const badF = [], badN = [];
    for (let j = 0; j < feats.length; j++) {
      const v = num(cols[feats[j]]); let bad = 0;
      for (let a = 0; a < n; a++) { const x = v[rows[a]]; if (x == null || !Number.isFinite(x)) bad++; else X[a][j] = x; }
      if (bad) { badF.push(feats[j]); badN.push(bad); }
    }
    if (badF.length) {
      throw new Error(`${badF.length} feature${badF.length === 1 ? ' has' : 's have'} missing or non-finite values among the ${n} samples used (` +
        `${badF.slice(0, 8).map((f, i) => `${f}: ${badN[i]}`).join(', ')}${badF.length > 8 ? `, and ${badF.length - 8} more` : ''}), and the classifier needs complete data. ` +
        'Fill them in with matrix_transform ({op:"impute", method:"median"}; that tool works on a features-in-rows table, so transpose the table first and transpose the result back), ' +
        'drop those features with matrix_transform {op:"filter", max_missing:0}, or leave out the samples that have them with the Data Filter');
    }
    const ys = rows.map((i) => yv[i]);
    const classes = sortedUnique(ys); const K = classes.length;
    if (K < 2) throw new Error('class has only one level among the samples used; a classifier needs at least two');
    const y = ys.map((v) => classes.indexOf(v) + 1);
    const cnt = tabulate(y, K);
    for (let k = 0; k < K; k++) if (cnt[k] < 2) throw new Error(`class '${classes[k]}' has only ${cnt[k]} sample(s); every class needs at least 2`);
    let unit;
    if (gv == null) unit = seq(n).map((i) => i + 1);
    else { const g = rows.map((i) => gv[i]); const u = [...new Set(g)]; unit = g.map((v) => u.indexOf(v) + 1); }
    return { X, y, unit, classes, K, features: feats, rows, n, p: feats.length, n_dropped: nDropped, counts: cnt, scale_rule: scaleRule(X), group: gname, n_groups: new Set(unit).size };
  }

  // ---- statistics shared by the methods ----
  function colMeans(X) { const n = X.length, p = X[0].length, m = new Array(p).fill(0); for (const r of X) for (let j = 0; j < p; j++) m[j] += r[j]; return m.map((v) => v / n); }
  function colVar(X) {
    const n = X.length, p = X[0].length, m = colMeans(X), s = new Array(p).fill(0);
    for (const r of X) for (let j = 0; j < p; j++) { const d = r[j] - m[j]; s[j] += d * d; }
    return s.map((v) => v / (n - 1));
  }
  function classStats(X, y, K) {
    const p = X[0].length, M = [], nk = tabulate(y, K); let wss = new Array(p).fill(0);
    for (let k = 1; k <= K; k++) {
      const Xk = X.filter((_, i) => y[i] === k); const mk = colMeans(Xk); M.push(mk);
      const cs = new Array(p).fill(0); for (const r of Xk) for (let j = 0; j < p; j++) { const d = r[j] - mk[j]; cs[j] += d * d; }
      wss = wss.map((v, j) => v + cs[j]);
    }
    return { means: M, wss, nk };
  }
  function fstat(X, y, K) {
    const n = X.length, p = X[0].length, st = classStats(X, y, K), gm = colMeans(X), bss = new Array(p).fill(0);
    for (let k = 0; k < K; k++) for (let j = 0; j < p; j++) { const d = st.means[k][j] - gm[j]; bss[j] += st.nk[k] * d * d; }
    return bss.map((b, j) => (st.wss[j] > 0 ? (b / (K - 1)) / (st.wss[j] / (n - K)) : b > 0 ? Infinity : 0));
  }
  const orderDesc = (score) => seq(score.length).sort((a, b) => (score[a] > score[b] ? -1 : score[a] < score[b] ? 1 : a - b));
  function selectFeatures(X, y, K, cfg) {
    const p = X[0].length;
    if (cfg.select === 'none' || cfg.n_select >= p) return seq(p);
    const score = cfg.select === 'f' ? fstat(X, y, K) : colVar(X);
    return orderDesc(score).slice(0, cfg.n_select).sort((a, b) => a - b);
  }
  const priorsOf = (nk, cfg) => { const t = sum(nk); return cfg.priors === 'equal' ? nk.map(() => 1 / nk.length) : nk.map((v) => v / t); };
  const finishProb = (D) => D.map((r) => { const m = rowMin(r); const q = r.map((v) => Math.exp(-(v - m) / 2)); const t = sum(q); return q.map((v) => v / t); });

  // ---- method: nearest shrunken centroids ----
  function pamFit(X, y, cfg, values) {
    const n = X.length, p = X[0].length, K = cfg.K;
    if (n - K < 1) throw new Error('too few samples for shrunken centroids (need more samples than classes)');
    const st = classStats(X, y, K), xbar = colMeans(X);
    const s = st.wss.map((v) => Math.sqrt(v / (n - K))); const s0 = median(s); const sd0 = s.map((v) => v + s0);
    if (sd0.some((v) => v <= 0)) throw new Error('every feature is constant within the classes; nothing to classify with');
    const mk = st.nk.map((v) => Math.sqrt(1 / v - 1 / n));
    const scl = mk.map((m) => sd0.map((v) => m * v));
    const d = st.means.map((row, k) => row.map((v, j) => (v - xbar[j]) / scl[k][j]));
    let maxd = 0; for (const r of d) for (const v of r) if (Math.abs(v) > maxd) maxd = Math.abs(v);
    const lp = priorsOf(st.nk, cfg).map(Math.log);
    return values.map((f) => {
      const delta = f * maxd;
      const dd = d.map((r) => r.map((v) => Math.sign(v) * Math.max(Math.abs(v) - delta, 0)));
      return { center: xbar, sd0, cent: dd.map((r, k) => r.map((v, j) => xbar[j] + scl[k][j] * v)), logprior: lp, delta, nonzero: seq(p).map((j) => dd.some((r) => r[j] !== 0)) };
    });
  }
  function quadPredict(m, X, wOf) {
    const K = m.cent.length, w = wOf(m);
    const D = X.map((r) => m.cent.map((c, k) => { let s = 0; for (let j = 0; j < r.length; j++) { const d = r[j] - c[j]; s += d * d * w[j]; } return s - 2 * m.logprior[k]; }));
    return finishProb(D);
  }
  const pamPredict = (m, X) => quadPredict(m, X, (mm) => mm.sd0.map((v) => 1 / (v * v)));

  // ---- method: diagonal LDA ----
  function dldaFit(X, y, cfg) {
    const n = X.length, K = cfg.K;
    if (n - K < 1) throw new Error('too few samples for diagonal LDA (need more samples than classes)');
    const st = classStats(X, y, K); const w = st.wss.map((v) => { const s2 = v / (n - K); return s2 > 0 ? 1 / s2 : 0; });
    if (w.every((v) => v === 0)) throw new Error('every feature is constant within the classes; nothing to classify with');
    return [{ cent: st.means, w, logprior: priorsOf(st.nk, cfg).map(Math.log) }];
  }
  const dldaPredict = (m, X) => quadPredict(m, X, (mm) => mm.w);

  // ---- method: linear predictor score ----
  function welchT(X, pos) {
    const A = X.filter((_, i) => pos[i]), B = X.filter((_, i) => !pos[i]); const n1 = A.length, n0 = B.length;
    const v1 = colVar(A), v0 = colVar(B), m1 = colMeans(A), m0 = colMeans(B);
    return v1.map((_, j) => { const den = Math.sqrt(v1[j] / n1 + v0[j] / n0); return den > 0 ? (m1[j] - m0[j]) / den : 0; });
  }
  const meanOf = (a) => sum(a) / a.length;
  const sdOf = (a) => { const m = meanOf(a); let s = 0; for (const v of a) s += (v - m) * (v - m); return Math.sqrt(s / (a.length - 1)); };
  function lpsFit(X, y, cfg) {
    const K = cfg.K, p = X[0].length, nk = tabulate(y, K);
    if (nk.some((v) => v < 2)) throw new Error('the linear predictor score needs at least 2 samples of every class in each training set; use fewer folds or merge classes');
    const pri = priorsOf(nk, cfg);
    const units = K === 2 ? [2] : seq(K).map((i) => i + 1); const U = units.length;
    const W = [], mu = [], sdv = [], lpri = [];
    for (let u = 0; u < U; u++) {
      const pos = y.map((v) => v === units[u]);
      const t = welchT(X, pos);
      const keepn = cfg.n_genes === 0 || cfg.n_genes >= p ? p : cfg.n_genes;
      const mask = new Array(p).fill(0); for (const j of orderDesc(t.map(Math.abs)).slice(0, keepn)) mask[j] = 1;
      const w = t.map((v, j) => v * mask[j]); W.push(w);
      const s = X.map((r) => { let a = 0; for (let j = 0; j < p; j++) a += r[j] * w[j]; return a; });
      const sp = s.filter((_, i) => pos[i]), sn = s.filter((_, i) => !pos[i]);
      mu.push([meanOf(sp), meanOf(sn)]); sdv.push([Math.max(sdOf(sp), 1e-8), Math.max(sdOf(sn), 1e-8)]);
      const pp = K === 2 ? pri[1] : pri[units[u] - 1]; lpri.push([Math.log(pp), Math.log(1 - pp)]);
    }
    return [{ W, mu, sd: sdv, logprior: lpri, K }];
  }
  function lpsPredict(m, X) {
    const U = m.W.length, K = m.K, n = X.length, pp = X.map(() => new Array(U));
    for (let u = 0; u < U; u++) for (let i = 0; i < n; i++) {
      let s = 0; for (let j = 0; j < X[i].length; j++) s += X[i][j] * m.W[u][j];
      const la = m.logprior[u][0] - Math.log(m.sd[u][0]) - (s - m.mu[u][0]) * (s - m.mu[u][0]) / (2 * m.sd[u][0] * m.sd[u][0]);
      const lb = m.logprior[u][1] - Math.log(m.sd[u][1]) - (s - m.mu[u][1]) * (s - m.mu[u][1]) / (2 * m.sd[u][1] * m.sd[u][1]);
      pp[i][u] = 1 / (1 + Math.exp(lb - la));
    }
    if (K === 2) return pp.map((r) => [1 - r[0], r[0]]);
    return pp.map((r) => { const tot = sum(r); return tot <= 0 ? r.map(() => 1 / K) : r.map((v) => v / tot); });
  }

  // ---- method: k nearest neighbors ----
  function knnFit(X, y, cfg, values) {
    const n = X.length, K = cfg.K, center = colMeans(X), sdv = colVar(X).map(Math.sqrt);
    const scale = cfg.knn_scale ? sdv.map((v, j) => (v > 1e-10 * Math.max(1, Math.abs(center[j])) ? v : 1)) : center.map(() => 1);
    const Z = X.map((r) => r.map((v, j) => (v - center[j]) / scale[j]));
    return values.map((k) => ({ center, scale, Z, y, k: Math.min(k, n), K, corr: cfg.distance === 'correlation' }));
  }
  function rowUnit(A) {
    return A.map((r) => { const mu = sum(r) / r.length; const c = r.map((v) => v - mu); const nr = Math.sqrt(sum(c.map((v) => v * v))); const d = nr > 0 ? nr : 1; return c.map((v) => v / d); });
  }
  function knnPredict(m, X) {
    const n = X.length, nt = m.Z.length;
    const Zn = X.map((r) => r.map((v, j) => (v - m.center[j]) / m.scale[j]));
    let D;
    if (m.corr) {
      const A = rowUnit(Zn), B = rowUnit(m.Z);
      D = A.map((a) => B.map((b) => { let s = 0; for (let j = 0; j < a.length; j++) s += a[j] * b[j]; return 1 - s; }));
    } else D = Zn.map((a) => m.Z.map((b) => { let s = 0; for (let j = 0; j < a.length; j++) { const d = a[j] - b[j]; s += d * d; } return s; }));
    return D.map((row) => {
      const ord = seq(nt).sort((a, b) => (row[a] < row[b] ? -1 : row[a] > row[b] ? 1 : a - b)).slice(0, m.k);
      return tabulate(ord.map((i) => m.y[i]), m.K).map((v) => v / m.k);
    });
  }

  // ---- method: elastic net multinomial regression ----
  function lgSolve(Zc, Y, Bc, b0, lambda, alpha) {
    const n = Y.length, p = Zc.length, K = Y[0].length;
    const l1 = lambda * alpha, l2 = lambda * (1 - alpha);
    const eta = Array.from({ length: n }, (_, i) => { const r = new Array(K); for (let k = 0; k < K; k++) { let s = 0; for (let j = 0; j < p; j++) s += Zc[j][i] * Bc[k][j]; r[k] = b0[k] + s; } return r; });
    for (let outer = 0; outer < MAXOUT; outer++) {
      let maxch = 0;
      for (let k = 0; k < K; k++) {
        const P = softmax(eta);
        const w = new Array(n), res = new Array(n);
        for (let i = 0; i < n; i++) { const pk = P[i][k]; w[i] = Math.max(pk * (1 - pk), 1e-5); res[i] = (Y[i][k] - pk) / w[i]; }
        const hj = new Array(p);
        for (let j = 0; j < p; j++) { let s = 0; const z = Zc[j]; for (let i = 0; i < n; i++) s += z[i] * z[i] * w[i]; hj[j] = s / n; }
        const sw = sum(w);
        const bk0 = Bc[k].slice(), b0k0 = b0[k];
        const bk = bk0.slice(); let b0k = b0k0;
        for (let inner = 0; inner < MAXIN; inner++) {
          let ch = 0;
          let a = 0; for (let i = 0; i < n; i++) a += w[i] * res[i];
          const d0 = a / sw;
          b0k += d0; for (let i = 0; i < n; i++) res[i] -= d0;
          ch = Math.max(ch, d0 * d0 * sw / n);
          for (let j = 0; j < p; j++) {
            const h = hj[j]; if (h <= 0) continue;
            const z = Zc[j]; let s = 0; for (let i = 0; i < n; i++) s += w[i] * z[i] * res[i];
            const g = s / n, u = g + h * bk[j];
            const nb = soft(u, l1) / (h + l2), d = nb - bk[j];
            if (d !== 0) { for (let i = 0; i < n; i++) res[i] -= z[i] * d; bk[j] = nb; ch = Math.max(ch, h * d * d); }
          }
          if (ch < TOL_IN) break;
        }
        for (let i = 0; i < n; i++) { let s = 0; for (let j = 0; j < p; j++) s += Zc[j][i] * bk[j]; eta[i][k] = b0k + s; }
        let mc = (b0k - b0k0) * (b0k - b0k0) * sw / n;
        for (let j = 0; j < p; j++) { const d = bk[j] - bk0[j]; mc = Math.max(mc, hj[j] * d * d); }
        maxch = Math.max(maxch, mc);
        Bc[k] = bk; b0[k] = b0k;
      }
      if (maxch < TOL_OUT) break;
    }
  }
  function lgFit(X, y, cfg, values) {
    const n = X.length, p = X[0].length, K = cfg.K, center = colMeans(X), sdv = colVar(X).map(Math.sqrt);
    const scale = sdv.map((v, j) => (v > 1e-10 * Math.max(1, Math.abs(center[j])) ? v : 1));
    const Zc = seq(p).map((j) => X.map((r) => (r[j] - center[j]) / scale[j]));
    const Y = y.map((v) => seq(K).map((k) => (v === k + 1 ? 1 : 0)));
    const ybar = colMeans(Y);
    let lamMax = 0;
    for (let j = 0; j < p; j++) for (let k = 0; k < K; k++) { let s = 0; for (let i = 0; i < n; i++) s += Zc[j][i] * (Y[i][k] - ybar[k]); lamMax = Math.max(lamMax, Math.abs(s)); }
    lamMax = lamMax / n / Math.max(cfg.alpha, 1e-3);
    if (!(lamMax > 0)) lamMax = 1;
    let Bc = seq(K).map(() => new Array(p).fill(0)), b0 = ybar.map(Math.log);
    const ord = seq(values.length).sort((a, b) => (values[a] > values[b] ? -1 : values[a] < values[b] ? 1 : a - b));
    const out = new Array(values.length);
    for (const ix of ord) {
      const lam = values[ix] * lamMax;
      lgSolve(Zc, Y, Bc, b0, lam, cfg.alpha);
      const B = seq(p).map((j) => seq(K).map((k) => Bc[k][j]));
      out[ix] = { center, scale, B, b0: b0.slice(), lambda: lam, alpha: cfg.alpha, nonzero: B.map((r) => r.some((v) => Math.abs(v) > 1e-8)) };
    }
    return out;
  }
  function lgPredict(m, X) {
    const K = m.b0.length;
    return softmax(X.map((r) => { const z = r.map((v, j) => (v - m.center[j]) / m.scale[j]); return seq(K).map((k) => { let s = 0; for (let j = 0; j < z.length; j++) s += z[j] * m.B[j][k]; return m.b0[k] + s; }); }));
  }

  const METHODS = {
    centroids: { tunable: true, fit: pamFit, predict: pamPredict, selected: (m) => m.nonzero, grid: (cfg) => seq(cfg.n_thresholds).map((i) => i / cfg.n_thresholds),
      fixed: (cfg) => (Number.isNaN(cfg.param) ? 0 : cfg.param), final: (g, idx) => [g[idx]], label: 'shrinkage threshold (fraction of the largest standardized difference)',
      vec: ['center', 'sd0', 'logprior', 'nonzero'] },
    lps: { tunable: false, fit: lpsFit, predict: lpsPredict, selected: (m) => m.W[0].map((_, j) => m.W.some((r) => r[j] !== 0)), fixed: () => 0, vec: [] },
    dlda: { tunable: false, fit: dldaFit, predict: dldaPredict, selected: (m) => m.w.map((v) => v > 0), fixed: () => 0, vec: ['w', 'logprior'] },
    knn: { tunable: true, fit: knnFit, predict: knnPredict, selected: (m) => m.Z[0].map(() => true), grid: (cfg, ntr) => cfg.k_grid.map((v) => Math.min(v, ntr)),
      fixed: (cfg, ntr) => Math.min(Number.isNaN(cfg.param) ? cfg.k : cfg.param, ntr), final: (g, idx) => [g[idx]], label: 'number of neighbors k', vec: ['center', 'scale', 'y'] },
    logistic: { tunable: true, fit: lgFit, predict: lgPredict, selected: (m) => m.nonzero,
      grid: (cfg) => seq(cfg.n_lambda).map((i) => Math.pow(cfg.lambda_ratio, (cfg.n_lambda - (i + 1)) / (cfg.n_lambda - 1))),
      fixed: (cfg) => (Number.isNaN(cfg.param) ? 0.1 : cfg.param), final: (g, idx) => g.slice(idx), label: 'penalty (fraction of the smallest penalty that zeroes every coefficient)',
      vec: ['center', 'scale', 'b0', 'nonzero'] },
  };
  const fixedList = (M, cfg, ntr) => { const v = M.fixed(cfg, ntr); return [v]; };

  // ---- folds ----
  function makeFolds(y, unit, K, k, rng, loo) {
    const u = [...new Set(unit)], m = u.length, pos = new Map(u.map((v, i) => [v, i]));
    const cnts = Array.from({ length: m }, () => new Array(K).fill(0));
    for (let i = 0; i < y.length; i++) cnts[pos.get(unit[i])][y[i] - 1]++;
    const uc = cnts.map((c) => argmaxRow(c) + 1);
    const foldU = new Array(m).fill(0);
    if (loo) for (let a = 0; a < m; a++) foldU[a] = a + 1;
    else {
      let offset = 0;
      for (let cl = 1; cl <= K; cl++) {
        const members = []; for (let a = 0; a < m; a++) if (uc[a] === cl) members.push(a);
        const mm = members.length; if (mm === 0) continue;
        const perm = shuffle(mm, rng); const shuf = perm.map((q) => members[q - 1]);
        for (let t = 0; t < mm; t++) foldU[shuf[t]] = ((offset + t) % k) + 1;
        offset += mm;
      }
    }
    return unit.map((v) => foldU[pos.get(v)]);
  }

  // ---- the pipeline fitted on one training set ----
  function fitPipeline(X, y, unit, cfg, tuneSeed) {
    const K = cfg.K, M = METHODS[cfg.method];
    const sel = selectFeatures(X, y, K, cfg), Xs = colsOf(X, sel), ntr = X.length;
    const tuned = M.tunable && cfg.tune;
    let idx = null, err = null, grid = null, values;
    if (tuned) {
      grid = M.grid(cfg, ntr); const G = grid.length;
      const um = new Set(unit).size, kin = Math.min(cfg.inner_folds, um);
      const cntUnits = seq(K).map((c) => new Set(unit.filter((_, i) => y[i] === c + 1)).size);
      if (kin < 2 || cntUnits.some((v) => v < 2)) throw new Error('a training set has fewer than 2 samples (or groups) of some class, so the tuning parameter cannot be chosen by cross-validation; use fewer folds, merge classes, or set tune to false and give the parameter');
      const fo = makeFolds(y, unit, K, kin, rngOf(tuneSeed), false);
      err = new Array(G).fill(0);
      for (let f = 1; f <= kin; f++) {
        const tr = [], te = []; fo.forEach((v, i) => (v !== f ? tr : te).push(i));
        const ytr = tr.map((i) => y[i]), yte = te.map((i) => y[i]);
        const sin = selectFeatures(rowsOf(X, tr), ytr, K, cfg);
        const ms = M.fit(colsOf(rowsOf(X, tr), sin), ytr, cfg, grid), Xte = colsOf(rowsOf(X, te), sin);
        for (let g = 0; g < G; g++) { const am = argmax(M.predict(ms[g], Xte)); for (let q = 0; q < te.length; q++) if (am[q] + 1 !== yte[q]) err[g]++; }
      }
      const mn = Math.min(...err); idx = 0; for (let g = 0; g < G; g++) if (err[g] === mn) idx = g;
      values = M.final(grid, idx);
    } else values = fixedList(M, cfg, ntr);
    const model = M.fit(Xs, y, cfg, values)[0];
    return { sel, model, idx, err: err == null ? null : err.map((v) => v / ntr), grid, value: tuned ? grid[idx] : values[0] };
  }
  const predictPipeline = (pm, X, cfg) => METHODS[cfg.method].predict(pm.model, colsOf(X, pm.sel));

  // ---- performance from probabilities ----
  function wilson(x, n) {
    if (n <= 0) return [NaN, NaN];
    const z = qnorm(0.975), p = x / n, d = 1 + z * z / n;
    const ctr = (p + z * z / (2 * n)) / d, hw = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d;
    return [Math.max(0, ctr - hw), Math.min(1, ctr + hw)];
  }
  const prop = (x, n) => { const ci = wilson(x, n); return { estimate: n > 0 ? x / n : NaN, lower: ci[0], upper: ci[1] }; };
  // average ranks; values within 1e-12 of their sorted neighbor count as tied (clf_rank in op_classifier.R)
  function rankAvg(s) {
    const n = s.length, ord = seq(n).sort((a, b) => (s[a] < s[b] ? -1 : s[a] > s[b] ? 1 : a - b)), r = new Array(n);
    let i = 0;
    while (i < n) { let j = i; while (j + 1 < n && s[ord[j + 1]] - s[ord[j]] <= 1e-12) j++; const avg = (i + j) / 2 + 1; for (let q = i; q <= j; q++) r[ord[q]] = avg; i = j + 1; }
    return r;
  }
  function aucRank(s, pos) {
    const n1 = pos.filter(Boolean).length, n0 = pos.length - n1;
    if (n1 === 0 || n0 === 0) return NaN;
    const r = rankAvg(s); let rs = 0; for (let i = 0; i < s.length; i++) if (pos[i]) rs += r[i];
    return (rs - n1 * (n1 + 1) / 2) / (n1 * n0);
  }
  function metrics(P, y, K, thr, classes) {
    const n = P.length, am = argmax(P).map((v) => v + 1), pm = P.map(rowMax);
    const call = am.map((v, i) => (pm[i] >= thr ? v : 0));
    const conf = Array.from({ length: K }, () => new Array(K + 1).fill(0));
    for (let i = 0; i < n; i++) conf[y[i] - 1][call[i] === 0 ? K : call[i] - 1]++;
    const nk = tabulate(y, K), correct = am.map((v, i) => v === y[i]);
    const per = seq(K).map((k) => {
      const tp = conf[k][k], fn = nk[k] - tp; let fp = 0; for (let j = 0; j < K; j++) if (j !== k) fp += conf[j][k];
      const tn = n - tp - fn - fp;
      return { class: classes[k], n: nk[k], tp, fp, fn, tn, sensitivity: prop(tp, nk[k]), specificity: prop(tn, n - nk[k]), ppv: prop(tp, tp + fp), npv: prop(tn, tn + fn),
        f1: 2 * tp + fp + fn > 0 ? 2 * tp / (2 * tp + fp + fn) : NaN, auc: aucRank(P.map((r) => r[k]), y.map((v) => v === k + 1)) };
    });
    const sensV = per.map((q) => q.sensitivity.estimate), f1V = per.map((q) => (Number.isNaN(q.f1) ? 0 : q.f1));
    let ht = 0, npair = 0;
    for (let i = 1; i < K; i++) for (let j = i + 1; j <= K; j++) {
      const sub = seq(n).filter((q) => y[q] === i || y[q] === j);
      const aij = aucRank(sub.map((q) => P[q][i - 1]), sub.map((q) => y[q] === i)), aji = aucRank(sub.map((q) => P[q][j - 1]), sub.map((q) => y[q] === j));
      ht += (aij + aji) / 2; npair++;
    }
    const nCalled = call.filter((v) => v !== 0).length;
    let ncc = 0; for (let i = 0; i < n; i++) if (correct[i] && call[i] !== 0) ncc++;
    let brier = 0, ll = 0;
    for (let i = 0; i < n; i++) { for (let k = 0; k < K; k++) { const d = P[i][k] - (y[i] === k + 1 ? 1 : 0); brier += d * d; } ll += Math.log(Math.max(P[i][y[i] - 1], 1e-15)); }
    const bins = pm.map((v) => Math.min(Math.floor(v * 10) + 1, 10)), calib = []; let ece = 0;
    for (let b = 1; b <= 10; b++) {
      const idx = seq(n).filter((i) => bins[i] === b); if (!idx.length) continue;
      let sp = 0, sc = 0; for (const i of idx) { sp += pm[i]; if (correct[i]) sc++; }
      const confB = sp / idx.length, accB = sc / idx.length;
      calib.push({ bin: b, n: idx.length, confidence: confB, accuracy: accB }); ece += idx.length / n * Math.abs(accB - confB);
    }
    const tt = seq(51).map((j) => j / 50);
    const ind = { thresholds: tt,
      fraction_called: tt.map((t) => pm.filter((v) => v >= t).length / n),
      accuracy_called: tt.map((t) => { let c = 0, a = 0; for (let i = 0; i < n; i++) if (pm[i] >= t) { c++; if (correct[i]) a++; } return c > 0 ? a / c : NaN; }),
      accuracy_all: tt.map((t) => { let a = 0; for (let i = 0; i < n; i++) if (correct[i] && pm[i] >= t) a++; return a / n; }),
      n_called: tt.map((t) => pm.filter((v) => v >= t).length) };
    return { call, confusion: conf, per_class: per, accuracy: prop(ncc, n), accuracy_called: nCalled > 0 ? ncc / nCalled : NaN, fraction_called: nCalled / n,
      balanced_accuracy: sum(sensV) / K, macro_f1: sum(f1V) / K, hand_till_auc: ht / npair, brier: brier / n, log_loss: -ll / n, ece, calibration: calib, indeterminate: ind };
  }

  // ---- cross-validation driver ----
  function cvRun(d, cfg) {
    const { n, K, p, y, unit, X } = d, M = METHODS[cfg.method], tuned = M.tunable && cfg.tune, nu = new Set(unit).size;
    if (cfg.loo) cfg.repeats = 1;
    if (!cfg.loo && cfg.folds > nu) throw new Error(`folds (${cfg.folds}) is more than the number of ${d.group == null ? 'samples' : 'groups'} (${nu})`);
    const Rn = cfg.repeats, Pacc = Array.from({ length: n }, () => new Array(K).fill(0)), repAcc = [], foldList = [], freq = new Array(p).fill(0);
    let nfit = 0, errSum = null, errCnt = 0; const chosen = [];
    for (let r = 1; r <= Rn; r++) {
      const fo = makeFolds(y, unit, K, cfg.folds, rngOf(cfg.seed + (r - 1) * 7919), cfg.loo);
      foldList.push(fo);
      const Pr = Array.from({ length: n }, () => new Array(K).fill(0));
      for (const f of [...new Set(fo)].sort((a, b) => a - b)) {
        const te = [], tr = []; fo.forEach((v, i) => (v === f ? te : tr).push(i));
        const pm = fitPipeline(rowsOf(X, tr), tr.map((i) => y[i]), tr.map((i) => unit[i]), cfg, cfg.seed + 100003 * r + 1009 * f);
        const pr = predictPipeline(pm, rowsOf(X, te), cfg);
        te.forEach((i, q) => { Pr[i] = pr[q]; });
        const msk = M.selected(pm.model); pm.sel.forEach((j, q) => { if (msk[q]) freq[j]++; }); nfit++;
        if (tuned) { chosen.push(pm.value); errSum = errSum == null ? pm.err.slice() : errSum.map((v, g) => v + pm.err[g]); errCnt++; }
      }
      for (let i = 0; i < n; i++) for (let k = 0; k < K; k++) Pacc[i][k] += Pr[i][k];
      const am = argmax(Pr); let c = 0; for (let i = 0; i < n; i++) if (am[i] + 1 === y[i]) c++; repAcc.push(c / n);
    }
    const P = Pacc.map((r) => r.map((v) => v / Rn));
    const met = metrics(P, y, K, cfg.threshold, d.classes);
    const out = { probs: P, calls: met.call, folds_assignment: foldList, n_fits: nfit, repeats: Rn, repeat_accuracy: repAcc, tuned,
      confusion: met.confusion, per_class: met.per_class, accuracy: met.accuracy, accuracy_called: met.accuracy_called, fraction_called: met.fraction_called,
      balanced_accuracy: met.balanced_accuracy, macro_f1: met.macro_f1, hand_till_auc: met.hand_till_auc, brier: met.brier, log_loss: met.log_loss, ece: met.ece,
      calibration: met.calibration, indeterminate: met.indeterminate };
    const fr = freq.map((v) => v / nfit);
    let ord = seq(p).sort((a, b) => (fr[a] > fr[b] ? -1 : fr[a] < fr[b] ? 1 : a - b)).filter((j) => fr[j] > 0); if (ord.length > 2000) ord = ord.slice(0, 2000);
    out.stability = { feature: ord.map((j) => d.features[j]), frequency: ord.map((j) => fr[j]), n_ever: fr.filter((v) => v > 0).length, n_fits: nfit };
    if (tuned) out.tuning = { label: M.label, values: cfg.method === 'knn' ? cfg.k_grid : M.grid(cfg, n), inner_error: errSum.map((v) => v / errCnt), chosen };
    if (cfg.learning_curve) out.learning_curve = learningCurve(d, cfg);
    return out;
  }
  function subsample(y, unit, K, frac, rng) {
    const u = [...new Set(unit)], m = u.length, pos = new Map(u.map((v, i) => [v, i]));
    const cnts = Array.from({ length: m }, () => new Array(K).fill(0)); for (let i = 0; i < y.length; i++) cnts[pos.get(unit[i])][y[i] - 1]++;
    const uc = cnts.map((c) => argmaxRow(c) + 1), take = new Set();
    for (let cl = 1; cl <= K; cl++) {
      const members = []; for (let a = 0; a < m; a++) if (uc[a] === cl) members.push(a);
      const mm = members.length; if (mm === 0) continue;
      const shuf = shuffle(mm, rng).map((q) => members[q - 1]);
      for (const a of shuf.slice(0, Math.min(mm, Math.max(2, Math.ceil(frac * mm))))) take.add(a);
    }
    return seq(y.length).filter((i) => take.has(pos.get(unit[i])));
  }
  function learningCurve(d, cfg) {
    const { y, unit, K, X, n } = d, fracs = [0.2, 0.4, 0.6, 0.8];
    const fo = makeFolds(y, unit, K, cfg.folds, rngOf(cfg.seed), cfg.loo), fl = [...new Set(fo)].sort((a, b) => a - b);
    const sizes = [], accs = [];
    for (let fi = 1; fi <= fracs.length; fi++) {
      let correct = 0, tot = 0, ntrSum = 0, nf = 0;
      for (const f of fl) {
        const te = [], tr = []; fo.forEach((v, i) => (v === f ? te : tr).push(i));
        const sub = subsample(tr.map((i) => y[i]), tr.map((i) => unit[i]), K, fracs[fi - 1], rngOf(cfg.seed + 900001 + 101 * fi + 7 * f));
        const trs = sub.map((q) => tr[q]);
        const pm = fitPipeline(rowsOf(X, trs), trs.map((i) => y[i]), trs.map((i) => unit[i]), cfg, cfg.seed + 100003 * (20 + fi) + 1009 * f);
        const am = argmax(predictPipeline(pm, rowsOf(X, te), cfg)); te.forEach((i, q) => { if (am[q] + 1 === y[i]) correct++; });
        tot += te.length; ntrSum += trs.length; nf++;
      }
      sizes.push(ntrSum / nf); accs.push(correct / tot);
    }
    let correct = 0, ntrSum = 0, nf = 0;
    for (const f of fl) {
      const te = [], tr = []; fo.forEach((v, i) => (v === f ? te : tr).push(i));
      const pm = fitPipeline(rowsOf(X, tr), tr.map((i) => y[i]), tr.map((i) => unit[i]), cfg, cfg.seed + 100003 + 1009 * f);
      const am = argmax(predictPipeline(pm, rowsOf(X, te), cfg)); te.forEach((i, q) => { if (am[q] + 1 === y[i]) correct++; }); ntrSum += tr.length; nf++;
    }
    return { fraction: [...fracs, 1], n_train: [...sizes, ntrSum / nf], accuracy: [...accs, correct / n] };
  }

  function modelOut(d, cfg, cv) {
    const pm = fitPipeline(d.X, d.y, d.unit, cfg, cfg.seed + 424243);
    return { kind: 'stemleaf-classifier-model', version: 1, method: cfg.method, classes: d.classes, class_counts: d.counts, features: pm.sel.map((j) => d.features[j]), n_features_input: d.p,
      settings: { select: cfg.select, n_select: cfg.n_select, priors: cfg.priors, tune: cfg.tune, param: pm.value, n_genes: cfg.n_genes, distance: cfg.distance, knn_scale: cfg.knn_scale, alpha: cfg.alpha, tuned_index: pm.idx == null ? null : pm.idx + 1 },
      threshold: cfg.threshold, seed: cfg.seed,
      cv_performance: { accuracy: cv.accuracy.estimate, balanced_accuracy: cv.balanced_accuracy, macro_f1: cv.macro_f1, hand_till_auc: cv.hand_till_auc, n: d.n, folds: cfg.loo ? 'loo' : cfg.folds, repeats: cv.repeats, nested: cv.tuned, seed: cfg.seed },
      fit: pm.model, tuning_error: pm.err };
  }

  function predictOp(cols, args, cfg) {
    const mod = args.model;
    if (mod == null || (mod.kind !== 'stemleaf-classifier-model' && mod.kind !== 'raiz-classifier-model' /* the kind used before the rename */)) throw new Error('model must be a locked classifier model (kind stemleaf-classifier-model)');
    const feats = asArr(mod.features).map(String);
    const miss = feats.filter((f) => cols[f] == null);
    if (miss.length) throw new Error(`${miss.length} model feature(s) are missing from the table: ${miss.slice(0, 10).join(', ')}${miss.length > 10 ? ` (and ${miss.length - 10} more)` : ''}`);
    const method = mod.method;
    if (!METHOD_NAMES.includes(method)) throw new Error(`the model has an unknown method '${method}'`);
    const M = METHODS[method], classes = asArr(mod.classes).map(String), K = classes.length;
    const fit = Object.assign({}, mod.fit); for (const nm of M.vec) if (fit[nm] != null) fit[nm] = asArr(fit[nm]);
    const n = cols[feats[0]].length, cs = feats.map((f) => num(cols[f]));
    const X = seq(n).map((i) => cs.map((c) => c[i]));
    const ok = X.map((r) => r.every((v) => v != null && Number.isFinite(v)));
    const okIdx = seq(n).filter((i) => ok[i]);
    const Pok = okIdx.length ? M.predict(fit, okIdx.map((i) => X[i])) : [];
    const P = new Array(n).fill(null); okIdx.forEach((i, q) => { P[i] = Pok[q]; });
    const thr = args.threshold == null ? Number(mod.threshold) : Number(args.threshold);
    const am = P.map((r) => (r == null ? null : argmaxRow(r))), pm = P.map((r) => (r == null ? NaN : rowMax(r)));
    return { classes, n, n_missing: n - okIdx.length, probs: P, predicted: am.map((a) => (a == null ? null : classes[a])), max_prob: pm,
      call: am.map((a, i) => (a != null && pm[i] >= thr ? classes[a] : null)), threshold: thr };
  }

  R.ops.classifier = (cols, args) => {
    const cfg = cfgOf(args);
    if (cfg.mode === 'predict') return predictOp(cols, args, cfg);
    const d = prep(cols, args); cfg.K = d.K;
    const cv = cvRun(d, cfg);
    const res = { method: cfg.method, classes: d.classes, class_counts: d.counts, n: d.n, p: d.p, n_dropped: d.n_dropped, scale_rule: d.scale_rule, rows: d.rows, y: d.y, group: d.group, n_groups: d.n_groups,
      features: d.features, seed: cfg.seed, folds: cfg.loo ? d.n_groups : cfg.folds, loo: cfg.loo, threshold: cfg.threshold, select: cfg.select, n_select: Math.min(cfg.n_select, d.p), tune: cfg.tune, priors: cfg.priors, ...cv };
    if (cfg.lock) res.model = modelOut(d, cfg, cv);
    return res;
  };
  R.algo = R.algo || {};
  R.algo.classifier = { makeFolds, rngOf, METHODS };
})(typeof StemleafR !== 'undefined' ? StemleafR : window.StemleafR);
