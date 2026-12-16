/* Stemleaf: the Precision study R op in JavaScript, for saved documents (html=true) with no server behind them.
   Matches server/r/op_precision.R item by item; server/r/compare.mjs precision proves it against R (1e-9 relative).
   Nested random-effects ANOVA by the method of moments: hierarchical sums of squares, Searle's expected-mean-square
   coefficients for unbalanced hierarchical data, components as fixed linear combinations of the mean squares (negative
   ones set to 0 and flagged), Satterthwaite degrees of freedom, chi-square confidence limits and the upper verification
   limit against a claim. (The harness also holds the balanced cases against nlme::lme in R, through a base op that exists only in R.) */
(function (R) {
  'use strict';
  const { qchisq } = R.dist;

  const num = (v) => v.map((x) => (x == null ? null : typeof x === 'number' ? x : Number.isFinite(Number(x)) && String(x).trim() !== '' ? Number(x) : null));
  const chr = (v) => v.map((x) => (x == null ? null : String(x)));
  const sum = (a) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i]; return s; };
  const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  const isNumStr = (s) => s.trim() !== '' && Number.isFinite(Number(s));
  const fin = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
  const isFin = (x) => typeof x === 'number' && Number.isFinite(x);

  function levelsOf(v) {
    const u = [...new Set(v.filter((x) => x != null))];
    if (u.length && u.every(isNumStr)) return u.slice().sort((a, b) => Number(a) - Number(b));
    return u.slice().sort(cmp);
  }
  /** R: match(key, unique(key[ord])): ids 0..m-1 by first appearance in the sorted row order. */
  function idsByOrder(keys, ord) { const mp = new Map(); for (const i of ord) if (!mp.has(keys[i])) mp.set(keys[i], mp.size); return keys.map((k) => mp.get(k)); }
  const tabulate = (id, m) => { const t = new Array(m).fill(0); for (const i of id) t[i] += 1; return t; };
  const groupSum = (vals, id, m) => { const s = new Array(m).fill(0); for (let i = 0; i < id.length; i++) s[id[i]] += vals[i]; return s; };
  const maxOf = (v) => { let m = -Infinity; for (const x of v) if (x > m) m = x; return m; };

  /** Group ids by prefix: id[0] is the whole sample, id[i] the groups of the first i factors (codes are 1-based). */
  function prIds(codes, n) {
    const k = codes.length; const id = [new Array(n).fill(0)];
    if (k > 0) {
      const ord = Array.from({ length: n }, (_, i) => i).sort((a, b) => { for (let j = 0; j < k; j++) if (codes[j][a] !== codes[j][b]) return codes[j][a] - codes[j][b]; return a - b; });
      for (let i = 1; i <= k; i++) id.push(idsByOrder(Array.from({ length: n }, (_, r) => codes.slice(0, i).map((c) => c[r]).join('|')), ord));
    }
    return id;
  }

  function sat(coef, msv, dfv, v) {
    let den = 0, tot = 0; for (let q = 0; q < coef.length; q++) { const t = coef[q] * msv[q]; den += (t * t) / dfv[q]; tot += t; }
    const numr = tot * tot;
    return isFin(v) && v > 0 && isFin(den) && den > 0 && numr > 0 ? numr / den : null;
  }

  function statRow(key, label, type, factor, raw, v, df, meanY, a) {
    const sdv = Math.sqrt(v);
    const cv = isFin(meanY) && meanY !== 0 ? (100 * sdv) / Math.abs(meanY) : null;
    let lo = null, hi = null;
    if (isFin(df) && df >= 1 && v > 0) { lo = Math.sqrt((df * v) / qchisq(1 - (1 - a.conf_level) / 2, df)); hi = Math.sqrt((df * v) / qchisq((1 - a.conf_level) / 2, df)); }
    const mm = isFin(meanY) && meanY !== 0 ? 100 / Math.abs(meanY) : null;
    return { key, label, type, factor, raw, variance: v, std_dev: sdv, cv, df, sd_lower: lo, sd_upper: hi, cv_lower: lo == null || mm == null ? null : lo * mm, cv_upper: hi == null || mm == null ? null : hi * mm,
      negative: isFin(raw) && raw < 0 };
  }

  function report(y0, F0, row0, fnames, roles, level, nRows, a) {
    const ok = y0.map((v, i) => v !== null && F0.every((f) => f[i] !== null && f[i] !== ''));
    const rowIdx = []; ok.forEach((o, i) => { if (o) rowIdx.push(i); });
    const y = rowIdx.map((i) => y0[i]), row = rowIdx.map((i) => row0[i]); const n = y.length;
    const out = { y: a.yname, level, n_rows: nRows, n };
    if (n < 4) { out.message = `needs at least 4 complete results (found ${n})`; return out; }
    const kk = F0.length;
    let lev = F0.map((f) => levelsOf(rowIdx.map((i) => f[i])));
    let codes = F0.map((f, j) => rowIdx.map((i) => lev[j].indexOf(f[i]) + 1));
    const id0 = prIds(codes, n); const m0 = id0.map(maxOf).map((v) => v + 1);
    const keep = Array.from({ length: kk }, (_, i) => m0[i + 1] > m0[i]);
    const dropped = fnames.filter((_, i) => !keep[i]);
    const fac = fnames.filter((_, i) => keep[i]), rol = roles.filter((_, i) => keep[i]);
    codes = codes.filter((_, i) => keep[i]); lev = lev.filter((_, i) => keep[i]);
    const K = fac.length;
    const id = prIds(codes, n);
    const nn = id.map((v) => tabulate(v, maxOf(v) + 1));
    const mu = id.map((v, l) => groupSum(y, v, nn[l].length).map((s, c) => s / nn[l][c]));
    const m = nn.map((t) => t.length);
    out.factors = fac; out.roles = rol; out.dropped = dropped;
    if (n - m[K] <= 0) { out.message = 'no replicates: every run holds a single result, so repeatability cannot be estimated'; return out; }
    const fr = [null], par = [null];
    for (let i = 1; i <= K; i++) {
      const f = new Array(m[i]).fill(-1); for (let r = 0; r < n; r++) if (f[id[i][r]] < 0) f[id[i][r]] = r;
      fr.push(f); par.push(f.map((r) => id[i - 1][r]));
    }
    const ss = [], df = [];
    for (let i = 1; i <= K; i++) { let s = 0; for (let u = 0; u < m[i]; u++) s += nn[i][u] * (mu[i][u] - mu[i - 1][par[i][u]]) ** 2; ss.push(s); df.push(m[i] - m[i - 1]); }
    let sse = 0; for (let r = 0; r < n; r++) sse += (y[r] - mu[K][id[K][r]]) ** 2;
    const dfe = n - m[K]; const mse = sse / dfe; const ms = ss.map((s, i) => s / df[i]);
    const msv = ms.concat([mse]), dfv = df.concat([dfe]);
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
    const C = Array.from({ length: K }, () => new Array(K + 1).fill(0));
    for (let i = K - 1; i >= 0; i--) {
      const e = new Array(K + 1).fill(0); e[i] = 1; e[K] = -1;
      for (let j = i + 1; j < K; j++) for (let q = 0; q <= K; q++) e[q] -= A[i][j] * C[j][q];
      for (let q = 0; q <= K; q++) C[i][q] = e[q] / A[i][i];
    }
    const raw = new Array(K).fill(0);
    for (let i = 0; i < K; i++) { let s = 0; for (let q = 0; q <= K; q++) s += C[i][q] * msv[q]; raw[i] = s; }
    const bounded = raw.map((v) => Math.max(0, v));
    const meanY = sum(y) / n; const tot = sum(bounded) + mse;
    const er = new Array(K + 1).fill(0); er[K] = 1;
    const rows = [];
    rows.push(statRow('repeatability', 'Repeatability', 'component', '', mse, mse, dfe, meanY, a)); rows[0].percent_of_total = (100 * mse) / tot;
    for (let i = K - 1; i >= 0; i--) {
      const v = bounded[i]; const co = raw[i] > 0 ? C[i] : new Array(K + 1).fill(0);
      const r1 = statRow(rol[i], `Between ${fac[i]}`, 'component', fac[i], raw[i], v, sat(co, msv, dfv, v), meanY, a);
      r1.percent_of_total = (100 * v) / tot; rows.push(r1);
    }
    const comb = (sel) => {
      const co = er.slice(); let v = mse;
      for (let i = 0; i < K; i++) if (sel[i] && raw[i] > 0) { for (let q = 0; q <= K; q++) co[q] += C[i][q]; v += bounded[i]; }
      return { v, df: sat(co, msv, dfv, v) };
    };
    const w = comb(rol.map((r) => r !== 'site'));
    const rw = statRow('within_lab', 'Within-laboratory', 'combined', '', null, w.v, w.df, meanY, a); rw.percent_of_total = (100 * w.v) / tot; rows.push(rw);
    if (rol.includes('site')) {
      const t = comb(rol.map(() => true));
      const rt = statRow('reproducibility', 'Reproducibility (with site)', 'combined', '', null, t.v, t.df, meanY, a); rt.percent_of_total = 100; rows.push(rt);
    }
    const ver = [];
    const addv = (key, label, basis, claim, rowi) => {
      const r1 = rows[rowi]; const obs = basis === 'sd' ? r1.std_dev : r1.cv;
      const fct = isFin(r1.df) && r1.df >= 1 ? Math.sqrt(qchisq(1 - a.verify_alpha, r1.df) / r1.df) : null;
      const lim = fct == null ? null : claim * fct;
      ver.push({ key, label, basis, claim, observed: fin(obs), df: r1.df, factor: fct, limit: lim, pass: obs == null || lim == null ? null : obs <= lim });
    };
    const wi = rows.findIndex((r) => r.key === 'within_lab');
    if (a.claim_repeatability_sd != null) addv('repeatability', 'Repeatability SD', 'sd', a.claim_repeatability_sd, 0);
    if (a.claim_repeatability_cv != null) addv('repeatability', 'Repeatability CV (%)', 'cv', a.claim_repeatability_cv, 0);
    if (a.claim_within_lab_sd != null) addv('within_lab', 'Within-laboratory SD', 'sd', a.claim_within_lab_sd, wi);
    if (a.claim_within_lab_cv != null) addv('within_lab', 'Within-laboratory CV (%)', 'cv', a.claim_within_lab_cv, wi);
    const lab = (i) => fac[i] + (i > 0 ? `[${fac.slice(0, i).join(',')}]` : '');
    const anova = Array.from({ length: K }, (_, i) => {
      const ems = []; for (let j = 0; j < K; j++) if (A[i][j] !== 0) ems.push({ component: fac[j], coefficient: A[i][j] });
      ems.push({ component: 'Repeatability', coefficient: 1 });
      return { source: lab(i), df: df[i], ss: ss[i], ms: ms[i], ems };
    });
    anova.push({ source: 'Within run', df: dfe, ss: sse, ms: mse });
    anova.push({ source: 'Total', df: n - 1, ss: sum(y.map((v) => (v - meanY) ** 2)) });
    const notes = [];
    if (dropped.length) notes.push(`no replication at ${dropped.join(', ')}: it has one group per group of the factor above it, so it cannot be separated from that factor and is not estimated`);
    if (raw.some((v) => v < 0)) notes.push(`negative estimate set to 0 for ${fac.filter((_, i) => raw[i] < 0).join(', ')} (the raw estimate is in the raw column); its confidence limits are not defined`);
    const low = rows.filter((r) => isFin(r.df) && r.df < 1);
    if (low.length) notes.push(`the Satterthwaite degrees of freedom of ${low.map((r) => r.label).join(', ')} are below 1, so its confidence limits are not computed`);
    const balanced = nn.every((t) => t.every((c) => c === t[0]));
    if (!balanced) notes.push("unbalanced design: coefficients are Searle's for hierarchical data and the degrees of freedom are Satterthwaite approximations");
    if (K === 0) notes.push('only repeatability can be estimated: this sample has a single day (and run)');
    const ncell = m[K]; const cn = nn[K], cm = mu[K];
    const cfirst = new Array(ncell).fill(-1); for (let r = 0; r < n; r++) if (cfirst[id[K][r]] < 0) cfirst[id[K][r]] = r;
    const css = groupSum(y.map((v, r) => (v - cm[id[K][r]]) ** 2), id[K], ncell);
    const cells = Array.from({ length: ncell }, (_, c) => {
      const r = cfirst[c];
      return { cell: c, labels: Array.from({ length: K }, (_, j) => lev[j][codes[j][r] - 1]), n: cn[c], mean: cm[c], sd: cn[c] > 1 ? Math.sqrt(css[c] / (cn[c] - 1)) : null };
    });
    const groups = Array.from({ length: K }, (_, i0) => {
      const i = i0 + 1; const fi = new Array(m[i]).fill(-1); for (let r = 0; r < n; r++) if (fi[id[i][r]] < 0) fi[id[i][r]] = r;
      return { level: i, factor: fac[i0], role: rol[i0], groups: Array.from({ length: m[i] }, (_, g) => ({ labels: Array.from({ length: i }, (_, j) => lev[j][codes[j][fi[g]] - 1]), n: nn[i][g], mean: mu[i][g],
        cells: [...new Set(id[K].filter((_, r) => id[i][r] === g))].sort((p, q) => p - q) })) };
    });
    out.n_cells = ncell; out.n_groups = m.slice(1); out.mean = meanY; out.balanced = balanced; out.conf_level = a.conf_level;
    out.rows = rows; out.verify = ver; out.anova = anova; out.notes = notes; out.cells = cells; out.groups = groups;
    out.points = { y, cell: id[K], row };
    return out;
  }

  function parseArgs(args) {
    const n1 = (v, d) => (v == null ? d : Number(v));
    const pos = (v, nm) => { if (v == null) return null; const x = Number(v); if (!Number.isFinite(x) || x <= 0) throw new Error(`${nm} must be positive`); return x; };
    const a = { conf_level: n1(args.conf_level, 0.95), verify_alpha: n1(args.verify_alpha, 0.05),
      claim_repeatability_sd: pos(args.claim_repeatability_sd, 'claim_repeatability_sd'), claim_repeatability_cv: pos(args.claim_repeatability_cv, 'claim_repeatability_cv'),
      claim_within_lab_sd: pos(args.claim_within_lab_sd, 'claim_within_lab_sd'), claim_within_lab_cv: pos(args.claim_within_lab_cv, 'claim_within_lab_cv') };
    if (!Number.isFinite(a.conf_level) || a.conf_level < 0.5 || a.conf_level > 0.999) throw new Error('conf_level must be between 0.5 and 0.999');
    if (!Number.isFinite(a.verify_alpha) || a.verify_alpha < 0.001 || a.verify_alpha > 0.5) throw new Error('verify_alpha must be between 0.001 and 0.5');
    return a;
  }

  R.ops.precision = (cols, args) => {
    const a = parseArgs(args);
    const nz = (v) => (v == null || v === '' ? null : String(v));
    const yn = nz(args.y), dn = nz(args.day), rn = nz(args.run), sn = nz(args.site), by = nz(args.sample);
    if (yn == null || dn == null) throw new Error('y (the result) and day are required');
    const used = [yn, sn, dn, rn, by].filter((v) => v != null);
    if (new Set(used).size < used.length) throw new Error('y, sample, site, day and run must be different columns');
    if (R.stats.colType(cols[yn]) !== 'continuous') throw new Error(`'${yn}' is not numeric; Precision needs a continuous result column`);
    a.yname = yn;
    const y = num(cols[yn]); const row = y.map((_, i) => i);
    const fn = [sn, dn, rn].filter((v) => v != null); const roles = [sn != null ? 'site' : null, 'day', rn != null ? 'run' : null].filter((v) => v != null);
    const Fl = fn.map((f) => chr(cols[f]));
    const g = by == null ? null : chr(cols[by]);
    const levelsBy = by == null ? [null] : levelsOf(g.filter((v) => v != null && v !== ''));
    if (by != null && !levelsBy.length) throw new Error(`'${by}' has no non-missing levels`);
    const reports = [];
    for (const lv of levelsBy) {
      const sel = by == null ? y.map(() => true) : g.map((v) => v != null && v === lv);
      const f = (arr) => arr.filter((_, i) => sel[i]);
      reports.push(report(f(y), Fl.map(f), f(row), fn, roles, lv, sel.filter(Boolean).length, a));
    }
    const good = reports.filter((r) => r.message == null);
    if (!good.length) throw new Error(reports[0].message);
    return { kind: 'precision', y: yn, sample: by, site: sn, day: dn, run: rn, conf_level: a.conf_level, verify_alpha: a.verify_alpha,
      claims: { repeatability_sd: a.claim_repeatability_sd, repeatability_cv: a.claim_repeatability_cv, within_lab_sd: a.claim_within_lab_sd, within_lab_cv: a.claim_within_lab_cv },
      reports, n: good[0].n };
  };
})(typeof StemleafR !== 'undefined' ? StemleafR : window.StemleafR);
