/* Stemleaf: the enrichment op in JavaScript, for saved documents (html=true) with no server behind them.
   Matches server/r/op_enrichment.R item by item; server/r/compare.mjs enrichment proves it against R (1e-9 relative),
   including the seeded permutations: one mulberry32 stream (never Math.random), written the same way in R.
   Methods: over-representation (hypergeometric upper tail, Benjamini-Hochberg across the sets) and preranked enrichment
   (weighted running-sum statistic, permutations of the feature labels, NES, p and a pooled-NES FDR). The definitions are
   in the header of the R file; they are not repeated here. The gene sets arrive as an argument, so this op is a pure
   function of its inputs. */
(function (R) {
  'use strict';
  const TOL = 1e-12;

  // ---- seeded generator: mulberry32; the stream is sequential, so permutation b uses draws (b - 1) N + 1 .. b N ----
  function rng(seed) {
    let s = seed | 0;
    return () => { s |= 0; s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }

  // ---- log n! : exact sums of logs up to 20, Stirling series beyond ----
  const LF = [0]; { let a = 0; for (let i = 2; i <= 20; i++) { a += Math.log(i); LF.push(a); } } // LF[n - 1] = log n!
  function lfact(n) {
    if (n <= 1) return 0;
    if (n <= 20) return LF[n - 1];
    return n * Math.log(n) - n + 0.5 * Math.log(2 * Math.PI * n) + 1 / (12 * n) - 1 / (360 * n ** 3) + 1 / (1260 * n ** 5) - 1 / (1680 * n ** 7);
  }
  const lchoose = (n, k) => lfact(n) - lfact(k) - lfact(n - k);

  /** P(X >= k) and its log, X hypergeometric: N items, K successes, n draws. Returns [p, log p]. */
  function hyperUpper(k, K, N, n) {
    const hi = Math.min(K, n), lo = Math.max(0, n - (N - K));
    if (k <= lo) return [1, 0];
    if (k > hi) return [0, -Infinity];
    const ld = lchoose(K, k) + lchoose(N - K, n - k) - lchoose(N, n);
    let S = 1;
    if (k < hi) { let c = 1, sum = 0; for (let i = k; i <= hi - 1; i++) { c *= ((K - i) * (n - i)) / ((i + 1) * (N - K - n + i + 1)); sum += c; } S = 1 + sum; }
    const lp = Math.min(0, ld + Math.log(S));
    return [Math.exp(lp), lp];
  }

  function bh(p) {
    const n = p.length; const out = new Array(n).fill(null); if (!n) return out;
    const o = p.map((_, i) => i).sort((a, b) => p[b] - p[a] || a - b);
    let run = Infinity;
    for (let j = 0; j < n; j++) { const i = n - j; run = Math.min(run, (n / i) * p[o[j]]); out[o[j]] = Math.min(1, run); }
    return out;
  }
  const fold = (x) => x.replace(/[a-z]/g, (c) => c.toUpperCase()); // ASCII letters only, as chartr does in R
  const toNum = (v) => v.map((x) => { if (x == null || x === '') return null; const n = typeof x === 'number' ? x : Number(x); return Number.isNaN(n) ? null : n; });
  const toChr = (v) => v.map((x) => (x == null ? null : String(x)));
  const nl10 = (p) => (p == null ? null : -Math.log10(Math.max(p, 1e-300)));
  const fmtInt = (x) => (Number.isInteger(x) ? x.toFixed(0) : String(x));
  const orderBy = (n, cmp) => Array.from({ length: n }, (_, i) => i).sort((a, b) => cmp(a, b) || a - b);
  const countLess = (sorted, x) => { let lo = 0, hi = sorted.length; while (lo < hi) { const m = (lo + hi) >> 1; if (sorted[m] < x) lo = m + 1; else hi = m; } return lo; };
  const asc = (a, b) => a - b;

  /** Signed maximum deviation of the weighted running sum for members at sorted 1-based ranks h; w = weight by rank. */
  function esOf(h, w, N, full) {
    const K = h.length; let NR = 0; for (let i = 0; i < K; i++) NR += w[h[i] - 1];
    if (!(NR > 0)) return full ? null : null;
    let cw = 0, mx = -Infinity, mn = Infinity; const after = full ? new Array(K) : null, before = full ? new Array(K) : null; const d = N - K;
    for (let k = 0; k < K; k++) {
      const wk = w[h[k] - 1], miss = (h[k] - (k + 1)) / d;
      const b = (cw / NR) - miss; cw += wk; const a = (cw / NR) - miss;
      if (a > mx) mx = a; if (b < mn) mn = b;
      if (full) { after[k] = a; before[k] = b; }
    }
    const pos = mx >= -mn - TOL; const es = pos ? mx : mn;
    if (!full) return es;
    let kstar = -1;
    if (pos) { for (let k = 0; k < K; k++) if (after[k] >= mx - TOL) { kstar = k; break; } } else { for (let k = 0; k < K; k++) if (before[k] <= mn + TOL) { kstar = k; break; } }
    return { es, kstar: kstar + 1, after, before, positive: pos };
  }

  R.ops.enrichment = (cols, args) => {
    args = args || {};
    const method = args.method;
    if (method == null || (method !== 'ora' && method !== 'preranked')) return { error: 'method must be ora or preranked' };
    const minSize = args.min_size != null ? Number(args.min_size) : 5;
    const maxSize = args.max_size != null ? Number(args.max_size) : 500;
    const weight = args.weight != null ? Number(args.weight) : 1;
    const B = args.permutations != null ? Math.trunc(Number(args.permutations)) : 1000;
    const seed = args.seed != null ? Number(args.seed) : 1;
    const alpha = args.alpha != null ? Number(args.alpha) : 0.05;
    const ign = args.ignore_case === true;
    const bg = args.background != null ? args.background : 'table';
    if (bg !== 'table' && bg !== 'annotated') return { error: 'background must be table or annotated' };
    if (!(minSize >= 1) || !(maxSize >= minSize)) return { error: 'min_size must be at least 1 and max_size at least min_size' };
    if (cols.feature == null) return { error: 'a feature column is required' };
    const feat = toChr(cols.feature); const nall = feat.length;
    let hit = null, stat = null; const valid = [];
    if (method === 'ora') {
      if (cols.hit == null) return { error: 'ora needs a hit column (1 for flagged, 0 for not)' };
      hit = toNum(cols.hit);
      for (let i = 0; i < nall; i++) if (feat[i] != null && feat[i] !== '' && hit[i] != null) valid.push(i);
    } else {
      if (cols.stat == null) return { error: 'preranked needs a stat column' };
      stat = toNum(cols.stat);
      for (let i = 0; i < nall; i++) if (feat[i] != null && feat[i] !== '' && stat[i] != null && Number.isFinite(stat[i])) valid.push(i);
    }
    const fv = valid.map((i) => feat[i]); const N = fv.length;
    const key = ign ? fv.map(fold) : fv;
    const index = new Map(); const dupKeys = []; let firstDup = null;
    for (let i = 0; i < N; i++) { if (index.has(key[i])) { if (firstDup == null) firstDup = key[i]; if (!dupKeys.includes(key[i])) dupKeys.push(key[i]); } else index.set(key[i], i); }
    if (firstDup != null) {
      const nd = dupKeys.length;
      return { error: `feature '${fv[index.get(firstDup)]}' appears more than once (${nd} feature name${nd === 1 ? '' : 's'} repeated${ign ? ', ignoring case' : ''}); this analysis needs one row per feature, so collapse the duplicates first` };
    }
    if (N < 2) return { error: 'need at least 2 features with values' };
    const sets = args.sets;
    if (!sets || !sets.length) return { error: 'no gene sets were given' };
    const S0 = sets.length;
    const snames = [], sdesc = [], stotal = [], sidx = [];
    for (const st of sets) {
      snames.push(String(st.name)); sdesc.push(st.description == null ? '' : String(st.description));
      let mk = [...new Set((st.members || []).map(String))];
      if (ign) mk = [...new Set(mk.map(fold))];
      stotal.push(st.n_total != null ? Number(st.n_total) : mk.length);
      const ix = []; for (const m of mk) { const j = index.get(m); if (j !== undefined) ix.push(j + 1); }
      sidx.push(ix.sort(asc));
    }
    const K0 = sidx.map((x) => x.length);
    const tooSmall = K0.filter((k) => k < minSize).length, tooLarge = K0.filter((k) => k > maxSize).length;
    const inb = new Array(N).fill(true);
    if (method === 'ora' && bg === 'annotated') { inb.fill(false); for (const ix of sidx) for (const j of ix) inb[j - 1] = true; }
    const keep = []; for (let s = 0; s < S0; s++) if (K0[s] >= minSize && K0[s] <= maxSize) keep.push(s);
    if (!keep.length) return { error: `no gene set has between ${fmtInt(minSize)} and ${fmtInt(maxSize)} members among the ${N} features (${tooSmall} have fewer, ${tooLarge} have more); check that the feature names match the set members, or change min_size and max_size` };
    const Sn = keep.length;
    const out = { method, n_features: N, n_rows: nall, n_dropped: nall - N, ignore_case: ign, min_size: minSize, max_size: maxSize, alpha, n_sets_given: S0, n_sets_tested: Sn, n_too_small: tooSmall, n_too_large: tooLarge };
    const tb = { name: keep.map((s) => snames[s]), description: keep.map((s) => sdesc[s]), size: keep.map((s) => K0[s]), size_total: keep.map((s) => stotal[s]) };
    const curve = args.curve_set != null && args.curve_set !== '' ? args.curve_set : null;

    if (method === 'ora') {
      const h = valid.map((i) => (hit[i] !== 0 ? 1 : 0));
      let Nb = 0, nb = 0; for (let i = 0; i < N; i++) if (inb[i]) { Nb++; if (h[i] === 1) nb++; }
      if (nb === 0) return { error: 'no feature is flagged (every hit value is 0); there is nothing to test' };
      if (nb === Nb) return { error: 'every feature is flagged; over-representation needs some features that are not' };
      const kk = [], pv = [], lp = [];
      for (let j = 0; j < Sn; j++) {
        const ix = sidx[keep[j]]; let k = 0; for (const t of ix) if (h[t - 1] === 1) k++;
        kk.push(k); const r = hyperUpper(k, ix.length, Nb, nb); pv.push(r[0]); lp.push(r[1]);
      }
      const K = tb.size; const fdr = bh(pv);
      const ord = orderBy(Sn, (a, b) => (pv[a] - pv[b]) || (kk[b] - kk[a]));
      const rk = new Array(Sn); ord.forEach((j, r) => { rk[j] = r + 1; });
      tb.hits = kk; tb.expected = K.map((x) => (nb * x) / Nb); tb.fold = K.map((x, j) => (x > 0 ? (kk[j] / nb) / (x / Nb) : null)); tb.p = pv; tb.fdr = fdr;
      tb.neglog10_p = lp.map((x) => -x / Math.log(10)); tb.neglog10_fdr = fdr.map(nl10); tb.rank = rk; tb.significant = fdr.map((x) => x < alpha);
      out.background = bg; out.background_size = Nb; out.n_flagged = nb;
      const cj = curve != null ? tb.name.indexOf(curve) : ord[0];
      if (cj < 0) return { error: `curve_set '${curve}' is not among the tested sets` };
      const ix = sidx[keep[cj]];
      out.chosen = { name: tb.name[cj], index: cj + 1, features: ix.map((t) => fv[t - 1]), flagged: ix.map((t) => h[t - 1] === 1) };
      out.counts = { significant_fdr: fdr.filter((x) => x < alpha).length, significant_raw: pv.filter((x) => x < alpha).length, tested: Sn };
    } else {
      const sv = valid.map((i) => stat[i]);
      const ordF = orderBy(N, (a, b) => sv[b] - sv[a]); // highest statistic first, ties in table order
      const pos = new Int32Array(N); ordF.forEach((f, r) => { pos[f] = r + 1; });
      const ss = ordF.map((f) => sv[f]);
      const w = weight === 0 ? new Float64Array(N).fill(1) : Float64Array.from(ss, (x) => Math.abs(x) ** weight);
      const es = new Array(Sn).fill(null), peak = new Array(Sn).fill(null), leN = new Array(Sn).fill(null), tags = new Array(Sn).fill(null), lst = new Array(Sn).fill(null);
      const obs = new Array(Sn).fill(null), hs = new Array(Sn);
      for (let j = 0; j < Sn; j++) {
        const ix = sidx[keep[j]]; const K = ix.length;
        const hh = Array.from(ix, (t) => pos[t - 1]).sort(asc); hs[j] = hh;
        if (K >= N) continue;
        const f = esOf(hh, w, N, true); if (f == null) continue;
        es[j] = f.es; obs[j] = f; const ks = f.kstar;
        if (f.positive) { peak[j] = hh[ks - 1]; leN[j] = ks; lst[j] = hh[ks - 1] / N; } else { peak[j] = hh[ks - 1] - 1; leN[j] = K - ks + 1; lst[j] = (N - (hh[ks - 1] - 1)) / N; }
        tags[j] = leN[j] / K;
      }
      const scored = []; for (let j = 0; j < Sn; j++) if (es[j] != null) scored.push(j);
      // permutations of the feature labels
      const nullm = Array.from({ length: Sn }, () => new Float64Array(B).fill(NaN));
      const r = rng(seed); const u = new Float64Array(N); const pp = new Int32Array(N);
      const idxs = keep.map((s) => sidx[s]);
      for (let b = 0; b < B; b++) {
        for (let i = 0; i < N; i++) u[i] = r();
        const o = Uint32Array.from({ length: N }, (_, i) => i).sort((a, c) => (u[a] - u[c]) || (a - c));
        for (let t = 0; t < N; t++) pp[o[t]] = t + 1;
        for (const j of scored) { const ix = idxs[j]; const hh = new Int32Array(ix.length); for (let t = 0; t < ix.length; t++) hh[t] = pp[ix[t] - 1]; hh.sort(); const v = esOf(hh, w, N, false); nullm[j][b] = v == null ? NaN : v; }
      }
      const nes = new Array(Sn).fill(null), pv = new Array(Sn).fill(null), fdr = new Array(Sn).fill(null);
      const mpos = new Array(Sn).fill(null), mneg = new Array(Sn).fill(null);
      const poolp = [], pooln = [];
      const mean = (a) => { let s = 0; for (const v of a) s += v; return s / a.length; };
      for (const j of scored) {
        const np = [], nn = [];
        for (const v of nullm[j]) { if (Number.isNaN(v)) continue; if (v >= 0) np.push(v); else nn.push(-v); }
        if (np.length) mpos[j] = mean(np); if (nn.length) mneg[j] = mean(nn);
        const same = es[j] >= 0 ? np : nn; const m = es[j] >= 0 ? mpos[j] : mneg[j];
        let c = 0; for (const v of same) if (v >= Math.abs(es[j]) - TOL) c++;
        pv[j] = (1 + c) / (1 + same.length);
        if (m != null && m > 0) nes[j] = (Math.abs(es[j]) / m) * (es[j] >= 0 ? 1 : -1);
        if (mpos[j] != null && mpos[j] > 0) for (const v of np) poolp.push(v / mpos[j]);
        if (mneg[j] != null && mneg[j] > 0) for (const v of nn) pooln.push(v / mneg[j]);
      }
      poolp.sort(asc); pooln.sort(asc);
      for (const sgn of [1, -1]) {
        const grp = scored.filter((j) => nes[j] != null && (sgn > 0 ? es[j] >= 0 : es[j] < 0));
        if (!grp.length) continue;
        const pool = sgn > 0 ? poolp : pooln; const a = grp.map((j) => Math.abs(nes[j]));
        const obsSorted = a.slice().sort(asc); const rawq = new Array(grp.length);
        for (let g = 0; g < grp.length; g++) {
          const x = a[g] - TOL;
          const fn = pool.length ? (pool.length - countLess(pool, x)) / pool.length : 0;
          const fo = (obsSorted.length - countLess(obsSorted, x)) / obsSorted.length;
          rawq[g] = Math.min(1, fn / fo);
        }
        const o = orderBy(grp.length, (p, q) => a[p] - a[q]);
        let run = Infinity; for (const g of o) { run = Math.min(run, rawq[g]); fdr[grp[g]] = run; }
      }
      const ord = orderBy(Sn, (p, q) => ((pv[p] == null ? Infinity : pv[p]) - (pv[q] == null ? Infinity : pv[q])) || ((nes[q] == null ? 0 : Math.abs(nes[q])) - (nes[p] == null ? 0 : Math.abs(nes[p]))));
      const rk = new Array(Sn); ord.forEach((j, t) => { rk[j] = t + 1; });
      tb.es = es; tb.nes = nes; tb.p = pv; tb.fdr = fdr; tb.rank = rk; tb.leading_edge_n = leN; tb.tags = tags; tb.list = lst; tb.peak_rank = peak;
      tb.neglog10_p = pv.map(nl10); tb.neglog10_fdr = fdr.map(nl10); tb.significant = fdr.map((x) => x != null && x < alpha);
      out.weight = weight; out.permutations = B; out.seed = seed; out.n_unscored = Sn - scored.length;
      out.n_positive_stat = sv.filter((x) => x > 0).length;
      let cj;
      if (curve != null) cj = tb.name.indexOf(curve); else { const cand = ord.filter((j) => es[j] != null); cj = cand.length ? cand[0] : -1; }
      if (cj < 0) return { error: curve != null ? `curve_set '${curve}' is not among the tested sets` : 'no gene set could be scored' };
      if (es[cj] == null) return { error: `the set '${tb.name[cj]}' could not be scored (all its members have a weight of 0)` };
      const f = obs[cj], hh = hs[cj], K = hh.length;
      const inv = ordF.map((t) => fv[t]);
      const leIdx = new Set(); if (f.positive) for (let k = 1; k <= f.kstar; k++) leIdx.add(k); else for (let k = f.kstar; k <= K; k++) leIdx.add(k);
      out.chosen = { name: tb.name[cj], index: cj + 1, es: es[cj], positive: f.positive, ranks: hh, features: hh.map((t) => inv[t - 1]), stat: hh.map((t) => ss[t - 1]),
        leading_edge: hh.map((_, k) => leIdx.has(k + 1)), run_before: f.before, run_after: f.after, peak_rank: peak[cj], null_es: Array.from(nullm[cj], (v) => (Number.isNaN(v) ? null : v)) };
      const m400 = Math.min(N, 400); const sel = []; const by = (N - 1) / (m400 - 1);
      for (let i = 0; i < m400; i++) { const v = Math.floor(1 + i * by + 0.5); if (!sel.includes(v)) sel.push(v); }
      out.ranked = { n: N, rank: sel, stat: sel.map((t) => ss[t - 1]) };
      let up = 0, down = 0, nsig = 0, nraw = 0; for (let j = 0; j < Sn; j++) { if (tb.significant[j]) { nsig++; if (nes[j] != null && nes[j] > 0) up++; if (nes[j] != null && nes[j] < 0) down++; } if (pv[j] != null && pv[j] < alpha) nraw++; }
      out.counts = { significant_fdr: nsig, up, down, significant_raw: nraw, tested: Sn };
    }
    out.table = tb;
    return out;
  };
})(typeof StemleafR !== 'undefined' ? StemleafR : window.StemleafR);
