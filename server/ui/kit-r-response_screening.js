/* Stemleaf: the response_screening op in JavaScript, for saved documents (html=true) with no server behind them.
   Matches server/r/op_response_screening.R item by item; server/r/compare.mjs response_screening proves it against R.
   One test per Y column over every column at once (counts, group sums and centered sums of squares by column; one
   midrank pass per column for the rank tests), then the false discovery rate step across the columns that have a p
   value: p.adjust's four methods as R writes them (BH and BY: cumulative minimum of n/i * p from the largest p down;
   Holm: cumulative maximum of (n - i + 1) * p from the smallest p up; Bonferroni: n * p; every one capped at 1).
   Tests: Student's t, Welch (Welch-Satterthwaite df), the F test, Wilcoxon rank sum (normal approximation with the
   tie-corrected variance), Kruskal-Wallis (tie correction through the variance of the midranks), Pearson and Spearman
   correlation (t test, n - 2 df), the paired t test and the signed rank test (variance sum(rank^2) / 4, which is the
   tie-corrected variance). */
(function (R) {
  'use strict';
  const { pnorm, pchisq, lgamma } = R.dist;
  const { rankAverage, colType } = R.stats;

  // Two-sided t and upper F tails through the incomplete beta with the complement of x carried exactly. The shared
  // R.dist.pt and R.dist.pf receive x = df / (df + t^2), which for a tiny statistic is 1 - 1e-9 and has lost most digits of
  // its complement (a p-value near 1 would be off by about 1e-11); here w = t^2 / (df + t^2) is formed directly, so p
  // agrees with R's pt and pf to full precision, and -log10 p stays right when p is close to 1.
  function betacf(a, b, x) { // Lentz continued fraction for the incomplete beta (as in ui/kit-r.js)
    const FPMIN = 1e-300, qab = a + b, qap = a + 1, qam = a - 1; let c = 1, d = 1 - qab * x / qap; if (Math.abs(d) < FPMIN) d = FPMIN; d = 1 / d; let h = d;
    for (let m = 1; m <= 2000; m++) {
      const m2 = 2 * m; let aa = m * (b - m) * x / ((qam + m2) * (a + m2)); d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN; c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN; d = 1 / d; h *= d * c;
      aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2)); d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN; c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN; d = 1 / d; const del = d * c; h *= del; if (Math.abs(del - 1) < 1e-16) break;
    }
    return h;
  }
  function ibetaW(a, b, x, w) { // I_x(a, b) with w = 1 - x given exactly
    if (!(x > 0)) return 0; if (!(w > 0)) return 1;
    const bt = Math.exp(lgamma(a + b) - lgamma(a) - lgamma(b) + a * Math.log1p(-w) + b * Math.log(w));
    return x < (a + 1) / (a + b + 2) ? (bt * betacf(a, b, x)) / a : 1 - (bt * betacf(b, a, w)) / b;
  }
  const pt2 = (t, df) => { if (Number.isNaN(t)) return NaN; if (!Number.isFinite(t)) return 0; const q = t * t; return ibetaW(df / 2, 0.5, df / (df + q), q / (df + q)); };
  const pfUpper = (F, d1, d2) => { if (Number.isNaN(F)) return NaN; if (F <= 0) return 1; if (!Number.isFinite(F)) return 0; const q = d1 * F; return ibetaW(d2 / 2, d1 / 2, d2 / (d2 + q), q / (d2 + q)); };

  const toNum = (v) => v.map((x) => { if (x == null || x === '') return null; const n = typeof x === 'number' ? x : Number(x); return Number.isFinite(n) ? n : null; });
  const toChr = (v) => v.map((x) => (x == null ? null : String(x)));
  const nl10 = (p) => (p == null ? null : -Math.log10(Math.max(p, 1e-300)));
  const fin = (v) => v != null && !Number.isNaN(v);
  const sortedC = (a) => a.slice().sort((x, y) => (x < y ? -1 : x > y ? 1 : 0));

  /** R's p.adjust on p values with no missing entries; n is their number. */
  function padjust(p, method) {
    const n = p.length; const out = new Array(n); if (!n) return out;
    if (method === 'bonferroni') { for (let i = 0; i < n; i++) out[i] = Math.min(1, n * p[i]); return out; }
    const idx = p.map((_, i) => i);
    if (method === 'holm') {
      idx.sort((a, b) => p[a] - p[b] || a - b);
      let run = -Infinity;
      for (let j = 0; j < n; j++) { run = Math.max(run, (n - j) * p[idx[j]]); out[idx[j]] = Math.min(1, run); }
      return out;
    }
    idx.sort((a, b) => p[b] - p[a] || a - b); // decreasing, as order(p, decreasing = TRUE)
    let q = 1; if (method === 'BY') { q = 0; for (let i = 1; i <= n; i++) q += 1 / i; }
    let run = Infinity;
    for (let j = 0; j < n; j++) {
      const i = n - j; const val = method === 'BY' ? ((q * n) / i) * p[idx[j]] : (n / i) * p[idx[j]];
      run = Math.min(run, val); out[idx[j]] = Math.min(1, run);
    }
    return out;
  }
  const median = (a) => { const s = a.slice().sort((x, y) => x - y); const n = s.length; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; };
  const meanOf = (a) => { let s = 0; for (const v of a) s += v; return s / a.length; };
  const sdOf = (a) => { const n = a.length; if (n < 2) return null; const m = R.stats.mean(a); let s = 0; for (const v of a) s += (v - m) * (v - m); return Math.sqrt(s / (n - 1)); };
  const rk = (vals) => rankAverage(vals); // R rank(), ties averaged

  R.ops.response_screening = (cols, args) => {
    const xname = args.x;
    if (xname == null || !cols[xname]) return { error: 'x column is required' };
    let ynames = [].concat(args.y || []).map(String).filter((n) => n !== xname);
    let pname = args.paired_by; if (pname === '') pname = null; if (pname != null) ynames = ynames.filter((n) => n !== pname); else pname = null;
    const P = ynames.length; if (P < 1) return { error: 'no response columns to screen' };
    const xtype = args.x_type != null ? args.x_type : colType(cols[xname]);
    let test = args.test != null ? args.test : null;
    const fdrMethod = args.fdr_method != null ? args.fdr_method : 'BH';
    if (!['BH', 'BY', 'bonferroni', 'holm'].includes(fdrMethod)) return { error: `unknown FDR method '${fdrMethod}'` };
    const alpha = args.alpha != null ? Number(args.alpha) : 0.05;
    const fcThr = args.fc_threshold != null ? Number(args.fc_threshold) : 1;
    const log2Data = args.log2_data === true;
    const detailTop = args.detail_top != null ? Math.trunc(args.detail_top) : 0;
    const nall = cols[xname].length;

    let xnum = null, g = null, pid = null, rows, lev = null, k = 0;
    if (xtype === 'continuous') {
      xnum = toNum(cols[xname]); rows = []; for (let i = 0; i < nall; i++) if (xnum[i] != null) rows.push(i);
      if (pname != null) return { error: 'paired_by needs a nominal X with two levels' };
      if (test == null) test = 'correlation';
      if (test !== 'correlation' && test !== 'spearman') return { error: `test '${test}' needs a nominal X; with a continuous X use correlation or spearman` };
      if (rows.length < 3) return { error: 'fewer than 3 rows with a value of X' };
      if (new Set(rows.map((i) => xnum[i])).size < 2) return { error: `X '${xname}' has no variation` };
    } else {
      g = toChr(cols[xname]); if (pname != null) pid = toChr(cols[pname]);
      rows = []; for (let i = 0; i < nall; i++) if (g[i] != null && g[i] !== '' && (pname == null || (pid[i] != null && pid[i] !== ''))) rows.push(i);
      lev = sortedC([...new Set(rows.map((i) => g[i]))]); k = lev.length;
      if (k < 2) return { error: `X '${xname}' needs 2 levels or more (it has ${k} among the rows with a value)` };
      if (test == null) test = k === 2 ? 'welch' : 'anova';
      if (test === 'correlation' || test === 'spearman') return { error: `test '${test}' needs a continuous X; with a nominal X use t, welch, anova, wilcoxon or kruskal` };
      if (pname != null && k !== 2) return { error: `paired_by needs X with exactly two levels; '${xname}' has ${k}` };
    }
    const nr = rows.length;
    const Yc = ynames.map((nm) => { const a = toNum(cols[nm]); return rows.map((i) => a[i]); }); // Yc[j][r], null when missing

    let testUsed = test, note = null, statLabel, testLabel, effectKind;
    const statistic = new Array(P).fill(null), pval = new Array(P).fill(null), effect = new Array(P).fill(null);
    let ncolN = new Array(P).fill(null), statDf = null, statDf2 = null, meanY = null, high = null, low = null;
    let groupN = null, groupMean = null, groupSd = null, nUnpaired = 0;
    const effOf = (m2, m1) => (log2Data ? m2 - m1 : (m1 > 0 && m2 > 0 ? Math.log2(m2 / m1) : null));
    const dfOut = () => (statDf || (statDf = new Array(P).fill(null)));

    if (xtype === 'continuous') {
      const x = rows.map((i) => xnum[i]);
      const xrAll = test === 'spearman' ? rk(x) : null;
      statDf = new Array(P).fill(null); meanY = new Array(P).fill(null);
      for (let j = 0; j < P; j++) {
        const y = Yc[j]; const w = []; for (let r = 0; r < nr; r++) if (y[r] != null) w.push(r);
        const n = w.length; ncolN[j] = n;
        let xs, ys;
        if (test === 'spearman') { xs = n === nr ? xrAll : rk(w.map((r) => x[r])); if (n === nr) xs = xrAll.slice(); ys = rk(w.map((r) => y[r])); }
        else { xs = w.map((r) => x[r]); ys = w.map((r) => y[r]); }
        let sy0 = 0; for (const r of w) sy0 += y[r];
        meanY[j] = n > 0 ? sy0 / n : null;
        if (!(n >= 3)) continue;
        let mx = 0, my = 0; for (let i = 0; i < n; i++) { mx += xs[i]; my += ys[i]; } mx /= n; my /= n;
        let sxy = 0, sxx = 0, syy = 0; for (let i = 0; i < n; i++) { const a = xs[i] - mx, b = ys[i] - my; sxy += a * b; sxx += a * a; syy += b * b; }
        if (!(sxx > 0 && syy > 0)) continue;
        const r = Math.max(-1, Math.min(1, sxy / Math.sqrt(sxx * syy))); const df = n - 2; const t = r * Math.sqrt(df / (1 - r * r));
        statistic[j] = t; pval[j] = pt2(t, df); effect[j] = r; statDf[j] = df;
      }
      effectKind = 'correlation'; statLabel = 't';
      testLabel = test === 'spearman' ? 'Spearman rank correlation (t approximation, n - 2 df)' : 'Pearson correlation (t test, n - 2 df)';
    } else if (pname != null) {
      const gr = rows.map((i) => g[i]), pr = rows.map((i) => pid[i]);
      const i1 = [], i2 = []; for (let r = 0; r < nr; r++) (gr[r] === lev[0] ? i1 : i2).push(r);
      const p1 = i1.map((r) => pr[r]), p2 = i2.map((r) => pr[r]);
      const dup = (a) => { const s = new Set(); for (const v of a) { if (s.has(v)) return v; s.add(v); } return null; };
      const d1 = dup(p1); if (d1 != null) return { error: `pair id '${d1}' appears more than once in level '${lev[0]}'; paired tests need each id once per level` };
      const d2 = dup(p2); if (d2 != null) return { error: `pair id '${d2}' appears more than once in level '${lev[1]}'; paired tests need each id once per level` };
      const s2 = new Set(p2); const common = sortedC(p1.filter((v) => s2.has(v)));
      nUnpaired = p1.length + p2.length - 2 * common.length;
      if (common.length < 2) return { error: 'fewer than 2 complete pairs' };
      const pos1 = new Map(p1.map((v, i) => [v, i1[i]])), pos2 = new Map(p2.map((v, i) => [v, i2[i]]));
      const a = common.map((v) => pos1.get(v)), b = common.map((v) => pos2.get(v)); const npr = common.length;
      groupN = [new Array(P), new Array(P)]; groupMean = [new Array(P), new Array(P)]; groupSd = [new Array(P), new Array(P)];
      const paired = test === 'wilcoxon' || test === 'kruskal';
      if (!paired) statDf = new Array(P).fill(null);
      for (let j = 0; j < P; j++) {
        const y = Yc[j]; const u = [], v = [];
        for (let q = 0; q < npr; q++) { const y1 = y[a[q]], y2 = y[b[q]]; if (y1 != null && y2 != null) { u.push(y1); v.push(y2); } }
        const np = u.length; ncolN[j] = np;
        groupN[0][j] = np; groupN[1][j] = np;
        const m1 = np > 0 ? meanOf(u) : null, m2 = np > 0 ? meanOf(v) : null;
        groupMean[0][j] = m1; groupMean[1][j] = m2; groupSd[0][j] = np > 1 ? sdOf(u) : null; groupSd[1][j] = np > 1 ? sdOf(v) : null;
        const d = u.map((x, i) => v[i] - x); let md = 0; for (const x of d) md += x; md = np > 0 ? md / np : null;
        effect[j] = np > 0 ? (log2Data ? md : (m1 > 0 && m2 > 0 ? Math.log2(m2 / m1) : null)) : null;
        if (paired) {
          const nzd = d.filter((x) => x !== 0); const nz = nzd.length; if (!(nz >= 1)) continue;
          const rr = rk(nzd.map(Math.abs)); let V = 0, s2n = 0; for (let i = 0; i < nz; i++) { if (nzd[i] > 0) V += rr[i]; s2n += rr[i] * rr[i]; } s2n /= 4;
          if (!(s2n > 0)) continue;
          const z = (V - (nz * (nz + 1)) / 4) / Math.sqrt(s2n); statistic[j] = z; pval[j] = 2 * pnorm(-Math.abs(z));
        } else {
          let ssd = 0; for (const x of d) ssd += (x - md) * (x - md);
          if (!(np >= 2 && ssd > 0)) continue;
          const se = Math.sqrt(ssd / (np - 1) / np), t = md / se; statistic[j] = t; pval[j] = pt2(t, np - 1); statDf[j] = np - 1;
        }
      }
      if (paired) { testUsed = 'signed_rank'; statLabel = 'z'; testLabel = 'Wilcoxon signed rank test on the paired differences (normal approximation, tie-corrected variance)'; }
      else { testUsed = 'paired_t'; statLabel = 't'; testLabel = 'Paired t test on the within-pair differences'; }
      effectKind = log2Data ? 'difference' : 'log2_fold_change';
    } else {
      const gi = rows.map((i) => lev.indexOf(g[i]));
      const two = k === 2;
      groupN = Array.from({ length: k }, () => new Array(P)); groupMean = Array.from({ length: k }, () => new Array(P)); groupSd = Array.from({ length: k }, () => new Array(P));
      if (!two && (test === 't' || test === 'welch')) { testUsed = 'anova'; note = `X has ${k} levels, so the ${test} test was replaced by the F test (anova)`; }
      if (!two && test === 'wilcoxon') { testUsed = 'kruskal'; note = 'X has more than two levels, so the Wilcoxon test was replaced by the Kruskal-Wallis test'; }
      effectKind = !two ? (log2Data ? 'range' : 'log2_range') : (log2Data ? 'difference' : 'log2_fold_change');
      if (!two) { high = new Array(P).fill(null); low = new Array(P).fill(null); }
      const useRanks = testUsed === 'wilcoxon' || testUsed === 'kruskal';
      if (testUsed !== 'wilcoxon') statDf = new Array(P).fill(null);
      if (testUsed === 'anova') statDf2 = new Array(P).fill(null);
      for (let j = 0; j < P; j++) {
        const y = Yc[j]; const cnt = new Array(k).fill(0), sm = new Array(k).fill(0);
        for (let r = 0; r < nr; r++) if (y[r] != null) { cnt[gi[r]]++; sm[gi[r]] += y[r]; }
        const mn0 = cnt.map((c, i) => (c > 0 ? sm[i] / c : 0));
        const ss = new Array(k).fill(0); for (let r = 0; r < nr; r++) if (y[r] != null) { const d = y[r] - mn0[gi[r]]; ss[gi[r]] += d * d; }
        const vr = cnt.map((c, i) => (c > 1 ? ss[i] / (c - 1) : null));
        let N = 0, keff = 0; for (const c of cnt) { N += c; if (c > 0) keff++; }
        ncolN[j] = N;
        for (let i = 0; i < k; i++) { groupN[i][j] = cnt[i]; groupMean[i][j] = cnt[i] > 0 ? mn0[i] : null; groupSd[i][j] = vr[i] == null ? null : Math.sqrt(vr[i]); }
        let n1 = 0, n2 = 0, m1 = 0, m2 = 0;
        if (two) {
          n1 = cnt[0]; n2 = cnt[1]; m1 = mn0[0]; m2 = mn0[1];
          effect[j] = n1 > 0 && n2 > 0 ? effOf(m2, m1) : null;
        } else {
          let mmax = -Infinity, mmin = Infinity, hi = -1, lo = -1;
          for (let i = 0; i < k; i++) if (cnt[i] > 0) { if (mn0[i] > mmax) { mmax = mn0[i]; hi = i; } if (mn0[i] < mmin) { mmin = mn0[i]; lo = i; } }
          if (hi >= 0) { high[j] = hi + 1; low[j] = lo + 1; }
          effect[j] = keff >= 2 ? (log2Data ? mmax - mmin : (mmin > 0 ? Math.log2(mmax / mmin) : null)) : null;
        }
        let ok = false;
        if (testUsed === 't') {
          const df = n1 + n2 - 2, sp2 = (ss[0] + ss[1]) / df, se = Math.sqrt(sp2 * (1 / n1 + 1 / n2)), t = (m2 - m1) / se;
          if (n1 >= 1 && n2 >= 1 && df >= 1 && se > 0) { statistic[j] = t; pval[j] = pt2(t, df); dfOut()[j] = df; ok = true; }
        } else if (testUsed === 'welch') {
          const v1 = vr[0] / n1, v2 = vr[1] / n2, se2 = v1 + v2, t = (m2 - m1) / Math.sqrt(se2);
          const df = (se2 * se2) / ((v1 * v1) / (n1 - 1) + (v2 * v2) / (n2 - 1));
          if (n1 >= 2 && n2 >= 2 && se2 > 0) { statistic[j] = t; pval[j] = pt2(t, df); dfOut()[j] = df; ok = true; }
        } else if (testUsed === 'anova') {
          let tot = 0; for (const s of sm) tot += s; const mall = tot / N;
          let ssb = 0, ssw = 0; for (let i = 0; i < k; i++) { ssb += cnt[i] * (mn0[i] - mall) * (mn0[i] - mall); ssw += ss[i]; }
          const df1 = keff - 1, df2 = N - keff, F = ssb / df1 / (ssw / df2);
          if (keff >= 2 && df2 >= 1 && ssw > 0) { statistic[j] = F; pval[j] = pfUpper(F, df1, df2); dfOut()[j] = df1; statDf2[j] = df2; ok = true; }
        }
        if (useRanks && !ok) {
          const w = []; for (let r = 0; r < nr; r++) if (y[r] != null) w.push(r);
          const rr = rk(w.map((r) => y[r])); const S = new Array(k).fill(0); w.forEach((r, i) => { S[gi[r]] += rr[i]; });
          const mr = (N + 1) / 2; let s2 = 0; for (const v of rr) s2 += (v - mr) * (v - mr); const sig2 = s2 / N;
          if (testUsed === 'wilcoxon') {
            const e = (n2 * (N + 1)) / 2, v = (n2 * sig2 * (N - n2)) / (N - 1), z = (S[1] - e) / Math.sqrt(v);
            if (n1 >= 1 && n2 >= 1 && v > 0) { statistic[j] = z; pval[j] = 2 * pnorm(-Math.abs(z)); }
          } else {
            const Cc = (sig2 * 12) / (N * N - 1); let stat = 0; for (let i = 0; i < k; i++) if (cnt[i] > 0) stat += (S[i] * S[i]) / cnt[i];
            const H = ((12 * stat) / (N * (N + 1)) - 3 * (N + 1)) / Cc, df = keff - 1;
            if (keff >= 2 && Cc > 0) { statistic[j] = H; pval[j] = pchisq(H, df, false); dfOut()[j] = df; }
          }
        }
      }
      const labels = { t: ['t', "Student's t test (pooled variance)"], welch: ['t', "Welch's t test (unequal variances, Welch-Satterthwaite df)"], anova: ['F', 'One-way analysis of variance (F test)'],
        wilcoxon: ['z', 'Wilcoxon rank sum test (normal approximation, tie-corrected variance)'], kruskal: ['H', 'Kruskal-Wallis test (chi-square approximation, tie correction)'] };
      [statLabel, testLabel] = labels[testUsed];
    }
    for (let j = 0; j < P; j++) if (pval[j] == null) effect[j] = null;

    // ---- false discovery rate across the columns that have a p value ----
    const okIdx = []; for (let j = 0; j < P; j++) if (pval[j] != null) okIdx.push(j);
    const m = okIdx.length; const fdr = new Array(P).fill(null);
    if (m) { const adj = padjust(okIdx.map((j) => pval[j]), fdrMethod); okIdx.forEach((j, i) => { fdr[j] = adj[i]; }); }
    const nlp = pval.map(nl10), nlf = fdr.map(nl10);
    const sigf = fdr.map((v) => v != null && v < alpha);
    const pkey = pval.map((v) => (v == null ? null : Number(v.toPrecision(12)))); // equal to 12 digits is a tie (R and JavaScript differ in the last bits)
    const order = okIdx.slice().sort((a, b) => pkey[a] - pkey[b] || a - b);
    const rnk = new Array(P).fill(null); order.forEach((j, i) => { rnk[j] = i + 1; });
    const both = sigf.map((s, j) => s && effect[j] != null && Math.abs(effect[j]) >= fcThr);
    const kk = k;
    const cls = pval.map((p, j) => (p == null ? null : both[j] && effect[j] > 0 ? 2 : both[j] && effect[j] < 0 ? 3 : sigf[j] ? 1 : 0));
    if (xtype !== 'continuous' && kk > 2) for (let j = 0; j < P; j++) cls[j] = pval[j] == null ? null : both[j] ? 2 : sigf[j] ? 1 : 0;
    let pCut = null; for (let j = 0; j < P; j++) if (sigf[j] && (pCut == null || pval[j] > pCut)) pCut = pval[j];
    const count = (a) => a.reduce((s, v) => s + (v ? 1 : 0), 0);
    const counts = { tested: m, not_tested: P - m, significant_raw: count(pval.map((p) => p != null && p < alpha)), significant_fdr: count(sigf), significant_both: count(both),
      up: count(both.map((b, j) => b && effect[j] > 0)), down: count(both.map((b, j) => b && effect[j] < 0)) };

    const out = {
      x: xname, x_type: xtype, levels: lev, paired_by: pname, test, test_used: testUsed, test_label: testLabel, statistic_label: statLabel, note,
      effect_kind: effectKind, fdr_method: fdrMethod, alpha, fc_threshold: fcThr, log2_data: log2Data, n_rows: nr, n_unpaired_dropped: nUnpaired, n_columns: P,
      table: { column: ynames, n: ncolN, group_n: groupN, group_mean: groupMean, group_sd: groupSd, effect, statistic, p: pval, fdr_p: fdr, neglog10_p: nlp, neglog10_fdr: nlf, significant: sigf, rank: rnk, class: cls },
      counts,
      pvalue_plot: { p: order.map((j) => pval[j]), fdr_p: order.map((j) => fdr[j]), bh_line: Array.from({ length: m }, (_, i) => (alpha * (i + 1)) / m), alpha, m },
      volcano: { effect: effect.slice(), neglog10_p: nlp, neglog10_fdr: nlf, class: cls.slice(), fc_threshold: fcThr, alpha, p_cutoff: pCut, neglog10_p_cutoff: pCut == null ? null : nl10(pCut), neglog10_alpha: nl10(alpha) },
    };
    if (statDf) out.table.stat_df = statDf; if (statDf2) out.table.stat_df2 = statDf2; if (meanY) out.table.mean_y = meanY;
    if (high) { out.table.high = high; out.table.low = low; }
    if (xtype === 'continuous') { const rx = new Array(nall).fill(null); for (const i of rows) rx[i] = xnum[i]; out.row_x = rx; }
    else { const rg = new Array(nall).fill(null); for (const i of rows) rg[i] = lev.indexOf(g[i]) + 1; out.row_group = rg; }

    // ---- per-group summary and raw values for the top columns (by raw p) ----
    if (detailTop > 0 && m > 0) {
      const top = order.slice(0, Math.min(detailTop, order.length));
      const gidx = xtype === 'continuous' ? null : rows.map((i) => lev.indexOf(g[i]));
      const summ = top.map((j) => {
        const v = Yc[j];
        if (xtype === 'continuous') { const w = v.filter((q) => q != null); return [{ level: 'all', n: w.length, mean: R.stats.mean(w), sd: w.length > 1 ? sdOf(w) : null, median: median(w), min: Math.min(...w), max: Math.max(...w) }]; }
        return lev.map((l, i) => { const w = []; for (let r = 0; r < nr; r++) if (gidx[r] === i && v[r] != null) w.push(v[r]); const n = w.length;
          return { level: l, n, mean: n ? R.stats.mean(w) : null, sd: n > 1 ? sdOf(w) : null, median: n ? median(w) : null, min: n ? Math.min(...w) : null, max: n ? Math.max(...w) : null }; });
      });
      const vals = top.map((j) => { const full = new Array(nall).fill(null); rows.forEach((i, r) => { full[i] = Yc[j][r]; }); return full; });
      out.detail = { columns: top.map((j) => ynames[j]), index: top.slice(), summary: summ, values: vals };
    }
    return out;
  };
  R.algo = R.algo || {}; R.algo.padjust = padjust;
})(typeof StemleafR !== 'undefined' ? StemleafR : window.StemleafR);
