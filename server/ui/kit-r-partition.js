/* Stemleaf: the Partition op in JavaScript, for saved documents (html=true) with no server behind them.
   Matches server/r/op_partition.R step by step; server/r/compare.mjs partition proves it against R. A decision tree grown
   one split at a time: continuous response by reduction in the sum of squares (F test on 1 and n - 2 DF), nominal response
   by the likelihood-ratio chi-square of the 2 x K table (K - 1 DF), the split score is -log10(p) with p multiplied by the number
   of candidate cuts (Bonferroni, capped at 1) unless adjust is false, and capped at 300. The tree is the list of splits
   (node, column) replayed on the data: node 0 is the root, split s makes the left child 2s - 1 and the right child 2s.
   Ties: a later candidate must beat the best so far by more than 1e-10 relative; the first cut, the earlier factor and the
   lower node id win; nominal levels with equal order keys sort by text in code point order. */
(function (R) {
  'use strict';
  const { pf, pchisq } = R.dist;
  const MAX_SPLITS = 100, MAX_LEVELS = 100, MAX_RESPONSE_LEVELS = 30, LW_MAX = 300;

  const num = (v) => v.map((x) => (x == null ? null : typeof x === 'number' ? x : Number.isFinite(Number(x)) && String(x).trim() !== '' ? Number(x) : null));
  const chr = (v) => v.map((x) => (x == null ? null : String(x)));
  const gt = (a, b) => a > b + 1e-10 * Math.abs(b);
  const strCmp = (p, q) => (p < q ? -1 : p > q ? 1 : 0);
  function argbest(g) { let b = 0; for (let k = 1; k < g.length; k++) if (gt(g[k], g[b])) b = k; return b; }
  function logworth(p, m, adjust) { const pa = adjust ? Math.min(1, p * m) : p; return pa <= 1e-300 ? LW_MAX : -Math.log10(pa); }
  const sumOf = (a) => { let s = 0; for (const v of a) s += v; return s; };

  /** G2 of the 2 x K table (left, right) by response level for one cut: left counts Lrow, left size nL. */
  function g2(Lrow, nL, tot, n) {
    const nR = n - nL; let s = 0;
    for (let k = 0; k < tot.length; k++) { const l = Lrow[k]; if (l > 0) s += l * Math.log(l * n / (nL * tot[k])); }
    let t = 0;
    for (let k = 0; k < tot.length; k++) { const r = tot[k] - Lrow[k]; if (r > 0) t += r * Math.log(r * n / (nR * tot[k])); }
    return Math.max(2 * (s + t), 0);
  }

  /** The best cut of factor j in the rows idx, or null when there is none. */
  function cand(idx, D, j) {
    const f = D.f[j], n = idx.length, nom = D.ytype === 'nominal';
    let cc, sse0, yc, tot;
    if (!nom) {
      const yy = idx.map((i) => D.y[i]); const mu = sumOf(yy) / n; cc = yy.map((v) => v - mu); sse0 = sumOf(cc.map((v) => v * v));
      if (!(sse0 > 0)) return null;
    } else {
      yc = idx.map((i) => D.yc[i]); tot = new Array(D.K).fill(0); for (const c of yc) tot[c - 1]++;
      if (tot.filter((v) => v > 0).length < 2) return null;
    }
    let mn = 0, ms = 0, mc = null, cn, cs, Lm, m, xs, bound, lv, ord;
    const L1 = [];
    if (f.type === 'continuous') {
      const xv = idx.map((i) => f.x[i]); const present = []; const missPos = [];
      for (let q = 0; q < n; q++) (xv[q] == null ? missPos : present).push(q);
      mn = missPos.length; const np = present.length;
      if (np < 2) return null;
      const o = present.slice().sort((a, b) => (xv[a] < xv[b] ? -1 : xv[a] > xv[b] ? 1 : a - b));
      xs = o.map((q) => xv[q]);
      bound = []; for (let i = 0; i < np - 1; i++) if (xs[i] < xs[i + 1]) bound.push(i + 1); // 1-based count of rows on the left
      if (!bound.length) return null;
      cn = bound.slice(); m = bound.length * (mn > 0 ? 2 : 1);
      if (!nom) {
        const cum = []; let a = 0; for (const q of o) { a += cc[q]; cum.push(a); }
        cs = bound.map((b) => cum[b - 1]);
        if (mn > 0) { let s = 0; for (const q of missPos) s += cc[q]; ms = s; }
      } else {
        const run = new Array(D.K).fill(0); const at = new Map(); let pos = 0;
        Lm = [];
        for (let i = 0; i < np; i++) { run[yc[o[i]] - 1]++; if (i + 1 === bound[pos]) { Lm.push(run.slice()); pos++; } }
        if (mn > 0) { mc = new Array(D.K).fill(0); for (const q of missPos) mc[yc[q] - 1]++; }
      }
    } else {
      const s = idx.map((i) => f.s[i]); lv = [...new Set(s)].sort(strCmp); const L = lv.length;
      if (L < 2) return null;
      const lvIndex = new Map(lv.map((l, i) => [l, i])); const code = s.map((v) => lvIndex.get(v));
      m = L - 1;
      if (!nom) {
        const cnt = new Array(L).fill(0), sm = new Array(L).fill(0);
        for (let q = 0; q < n; q++) { cnt[code[q]]++; sm[code[q]] += cc[q]; }
        const mu = sm.map((v, i) => v / cnt[i]);
        ord = [...Array(L).keys()].sort((a, b) => (mu[a] < mu[b] ? -1 : mu[a] > mu[b] ? 1 : strCmp(lv[a], lv[b])));
        cn = []; cs = []; let a1 = 0, a2 = 0;
        for (let i = 0; i < L - 1; i++) { a1 += cnt[ord[i]]; a2 += sm[ord[i]]; cn.push(a1); cs.push(a2); }
      } else {
        const tab = Array.from({ length: L }, () => new Array(D.K).fill(0));
        for (let q = 0; q < n; q++) tab[code[q]][yc[q] - 1]++;
        const rs = tab.map((r) => sumOf(r)); const key = tab.map((r, i) => r[D.target - 1] / rs[i]);
        ord = [...Array(L).keys()].sort((a, b) => (key[a] < key[b] ? -1 : key[a] > key[b] ? 1 : strCmp(lv[a], lv[b])));
        Lm = []; cn = []; const run = new Array(D.K).fill(0); let a1 = 0;
        for (let i = 0; i < L - 1; i++) { for (let k = 0; k < D.K; k++) run[k] += tab[ord[i]][k]; a1 += rs[ord[i]]; Lm.push(run.slice()); cn.push(a1); }
      }
    }
    const nc = cn.length; const g = new Array(nc), useR = new Array(nc).fill(false);
    for (let i = 0; i < nc; i++) {
      let gl;
      if (!nom) gl = ((cs[i] + ms) * (cs[i] + ms) * n) / ((cn[i] + mn) * (n - cn[i] - mn));
      else gl = g2(mc ? Lm[i].map((v, k) => v + mc[k]) : Lm[i], cn[i] + mn, tot, n);
      g[i] = gl;
      if (mn > 0) {
        const gr = !nom ? (cs[i] * cs[i] * n) / (cn[i] * (n - cn[i])) : g2(Lm[i], cn[i], tot, n);
        if (gr > gl + 1e-10 * Math.abs(gl)) { g[i] = gr; useR[i] = true; }
      }
    }
    const b = argbest(g), gain = g[b]; let p;
    if (!nom) {
      if (!(gain > 1e-10 * sse0)) return null;
      const sseAfter = sse0 - gain, df2 = n - 2;
      p = df2 < 1 || sseAfter <= 1e-10 * sse0 ? 0 : pf(gain / (sseAfter / df2), 1, df2, false);
    } else {
      if (!(gain > 1e-9)) return null;
      p = pchisq(gain, tot.filter((v) => v > 0).length - 1, false);
    }
    const out = { column: f.name, type: f.type, gain, p, m, logworth: logworth(p, m, D.adjust) };
    if (f.type === 'continuous') {
      out.cut = xs[bound[b]]; out.missing_side = mn > 0 ? (useR[b] ? 'right' : 'left') : null;
      out.n_left = cn[b] + (mn > 0 && !useR[b] ? mn : 0);
    } else {
      out.left_levels = ord.slice(0, b + 1).map((i) => lv[i]); out.right_levels = ord.slice(b + 1).map((i) => lv[i]);
      out.n_left = cn[b];
    }
    out.n_right = n - out.n_left;
    return out;
  }

  function best(cands) { let b = null; for (const cd of cands) if (cd && (b == null || gt(cd.logworth, b.logworth))) b = cd; return b; }

  function goesLeft(D, idx, cd) {
    const f = D.f[D.fnames.indexOf(cd.column)];
    if (f.type === 'continuous') return idx.map((i) => { const x = f.x[i]; return x == null ? cd.missing_side === 'left' : x < cd.cut; });
    const set = new Set(cd.left_levels); return idx.map((i) => set.has(f.s[i]));
  }

  function stats(idx, D) {
    const n = idx.length;
    if (D.ytype === 'continuous') {
      const yy = idx.map((i) => D.y[i]); const mu = sumOf(yy) / n; const sse = sumOf(yy.map((v) => (v - mu) * (v - mu)));
      return { n, mean: mu, sd: n > 1 ? Math.sqrt(sse / (n - 1)) : null, sse };
    }
    const cnt = new Array(D.K).fill(0); for (const i of idx) cnt[D.yc[i] - 1]++;
    let xl = 0; for (const c of cnt) if (c > 0) xl += c * Math.log(c);
    let pred = 0; for (let k = 1; k < D.K; k++) if (cnt[k] > cnt[pred]) pred = k;
    return { n, counts: cnt, neg_loglik: (n > 0 ? n * Math.log(n) : 0) - xl, predicted: D.lev[pred], misclassified: n - cnt[pred] };
  }

  R.ops.partition = (cols, args) => {
    const yname = args.y;
    if (yname == null || yname === '') throw new Error('y (the response column) is required');
    if (cols[yname] == null) throw new Error(`unknown column: ${yname}`);
    const ytype = args.y_type === 'nominal' ? 'nominal' : 'continuous';
    const fl = args.factors;
    if (!fl || !fl.length) throw new Error('choose at least one factor (X)');
    const minSplit = args.min_split == null ? 5 : Number(args.min_split);
    if (!Number.isFinite(minSplit) || minSplit < 2) throw new Error('min_split must be at least 2');
    const adjust = args.adjust !== false;
    const D = { ytype, adjust };
    let keep;
    if (ytype === 'continuous') {
      const y = num(cols[yname]); keep = y.map((v) => v != null && Number.isFinite(v)); D.y = y.filter((_, i) => keep[i]);
    } else {
      const s = chr(cols[yname]); keep = s.map((v) => v != null && v !== '');
      const lev = [...new Set(s.filter((_, i) => keep[i]))].sort(strCmp);
      if (lev.length > MAX_RESPONSE_LEVELS) throw new Error(`'${yname}' has more than ${MAX_RESPONSE_LEVELS} distinct levels; pick a response with fewer levels`);
      D.lev = lev; D.K = lev.length; const ix = new Map(lev.map((l, i) => [l, i + 1])); D.yc = s.filter((_, i) => keep[i]).map((v) => ix.get(v));
      D.target = args.target == null ? 1 : lev.indexOf(String(args.target)) + 1;
      if (D.target === 0) throw new Error(`target '${args.target}' is not a level of '${yname}'`);
    }
    const rows = []; keep.forEach((k, i) => { if (k) rows.push(i); });
    const n = rows.length;
    if (n < 2) throw new Error('fewer than 2 rows have a response');
    if (ytype === 'continuous') { const mu = sumOf(D.y) / n; if (!(sumOf(D.y.map((v) => (v - mu) * (v - mu))) > 0)) throw new Error(`the response '${yname}' is constant; there is nothing to split`); }
    if (ytype === 'nominal' && D.K < 2) throw new Error(`the response '${yname}' has only one level; there is nothing to split`);
    D.f = []; D.fnames = [];
    for (const fd of fl) {
      const nm = fd.name;
      if (nm === yname) throw new Error(`'${nm}' is both the response and a factor`);
      if (D.fnames.includes(nm)) throw new Error(`factor '${nm}' is listed twice`);
      if (cols[nm] == null) throw new Error(`unknown column: ${nm}`);
      if (fd.type === 'continuous') {
        const x = num(cols[nm]).filter((_, i) => keep[i]).map((v) => (v != null && Number.isFinite(v) ? v : null));
        D.f.push({ name: nm, type: 'continuous', x, n_missing: x.filter((v) => v == null).length });
      } else {
        let nmiss = 0;
        const s = chr(cols[nm]).filter((_, i) => keep[i]).map((v) => { if (v == null || v === '') { nmiss++; return '(missing)'; } return v; });
        const nl = new Set(s).size;
        if (nl > MAX_LEVELS) throw new Error(`'${nm}' has more than ${MAX_LEVELS} distinct levels; pick a column with fewer levels`);
        D.f.push({ name: nm, type: 'nominal', s, n_missing: nmiss, n_levels: nl });
      }
      D.fnames.push(nm);
    }
    const nf = D.f.length;
    const spIn = args.splits || [];
    if (spIn.length > MAX_SPLITS) throw new Error(`more than ${MAX_SPLITS} splits; the tree is capped at ${MAX_SPLITS}`);
    const grow = args.grow == null ? 0 : Math.max(0, Math.floor(Number(args.grow)));

    const mk = (id, parent, side, depth, idx) => {
      const cands = D.f.map((_, j) => cand(idx, D, j));
      return { id, parent, side, depth, idx, split: null, cands, best: best(cands), stats: stats(idx, D) };
    };
    const nodes = [mk(0, null, null, 0, Array.from({ length: n }, (_, i) => i))];
    const splits = [];
    const doSplit = (id, cd, auto) => {
      const nd = nodes[id]; const s = splits.length + 1;
      const left = goesLeft(D, nd.idx, cd);
      const lid = 2 * s - 1, rid = 2 * s;
      nodes[lid] = mk(lid, id, 'left', nd.depth + 1, nd.idx.filter((_, q) => left[q]));
      nodes[rid] = mk(rid, id, 'right', nd.depth + 1, nd.idx.filter((_, q) => !left[q]));
      nd.split = s;
      const rec = { index: s, node: id, column: cd.column, type: cd.type, gain: cd.gain, logworth: cd.logworth, p: cd.p, m: cd.m, n: nd.idx.length,
        n_left: cd.n_left, n_right: cd.n_right, left_node: lid, right_node: rid, auto };
      if (cd.type === 'continuous') { rec.cut = cd.cut; rec.missing_side = cd.missing_side; } else { rec.left_levels = cd.left_levels; rec.right_levels = cd.right_levels; }
      splits.push(rec);
    };
    const leaves = () => nodes.filter((nd) => nd.split == null);
    const histRow = () => {
      const lf = leaves();
      if (ytype === 'continuous') { const sse = sumOf(lf.map((nd) => nd.stats.sse)); return { splits: splits.length, leaves: lf.length, sse, rsquare: 1 - sse / nodes[0].stats.sse }; }
      const nl = sumOf(lf.map((nd) => nd.stats.neg_loglik)), mis = sumOf(lf.map((nd) => nd.stats.misclassified));
      return { splits: splits.length, leaves: lf.length, neg_loglik: nl, rsquare: 1 - nl / nodes[0].stats.neg_loglik, misclassified: mis, misclassification_rate: mis / n };
    };
    const history = [histRow()];
    spIn.forEach((sp, k0) => {
      const k = k0 + 1; const id = Math.trunc(Number(sp.node));
      if (!Number.isFinite(id) || id < 0 || id >= nodes.length || !nodes[id]) throw new Error(`split ${k} names node ${sp.node}, which does not exist`);
      const nd = nodes[id];
      if (nd.split != null) throw new Error(`split ${k} names node ${id}, which was already split`);
      const j = D.fnames.indexOf(sp.column);
      if (j < 0) throw new Error(`split ${k} names '${sp.column}', which is not one of the factors`);
      const cd = nd.cands[j];
      if (cd == null) throw new Error(`split ${k}: no valid split of '${sp.column}' in node ${id} (${nd.idx.length} rows)`);
      doSplit(id, cd, false); history.push(histRow());
    });
    const pickNext = () => {
      let pick = null, pg = 0;
      for (const nd of nodes) { if (nd.split != null || nd.idx.length < minSplit || nd.best == null) continue; if (pick == null || gt(nd.best.gain, pg)) { pick = nd; pg = nd.best.gain; } }
      return pick;
    };
    let grown = 0, stopped = null;
    while (grown < grow) {
      if (splits.length >= MAX_SPLITS) { stopped = 'cap'; break; }
      const pick = pickNext();
      if (!pick) { stopped = leaves().some((nd) => nd.idx.length >= minSplit) ? 'no_gain' : 'min_split'; break; }
      doSplit(pick.id, pick.best, true); grown++; history.push(histRow());
    }
    const leafOf = new Array(n).fill(0);
    for (const nd of nodes) if (nd.split == null) for (const i of nd.idx) leafOf[i] = nd.id;
    const nodesOut = nodes.map((nd) => {
      const o = { id: nd.id, parent: nd.parent, side: nd.side, depth: nd.depth, split: nd.split, leaf: nd.split == null, ...nd.stats };
      if (nd.split == null) {
        o.best_column = nd.best == null ? null : nd.best.column;
        o.can_split = nd.best != null && nd.idx.length >= minSplit;
        o.candidates = nd.cands.map((cd, j) => (cd == null ? { column: D.fnames[j], type: D.f[j].type, valid: false } : { valid: true, ...cd }));
      }
      return o;
    });
    const total = sumOf(splits.map((s) => s.gain));
    const contributions = D.f.map((f, j) => {
      const mine = splits.filter((s) => s.column === D.fnames[j]); const g = sumOf(mine.map((s) => s.gain));
      return { column: D.fnames[j], type: f.type, n_splits: mine.length, gain: g, portion: total > 0 ? g / total : 0 };
    });
    let nxt = null;
    if (splits.length < MAX_SPLITS) { const pick = pickNext(); if (pick) nxt = { node: pick.id, column: pick.best.column, gain: pick.best.gain, logworth: pick.best.logworth }; }
    const hl = history[history.length - 1];
    const resp = { name: yname, type: ytype };
    if (ytype === 'nominal') { resp.levels = D.lev.slice(); resp.target = D.lev[D.target - 1]; }
    return { kind: 'partition', response: resp, n, min_split: minSplit, adjust,
      factors: D.f.map((f) => ({ name: f.name, type: f.type, n_missing: f.n_missing })),
      splits, n_splits: splits.length, n_leaves: hl.leaves, rsquare: hl.rsquare,
      rmse: ytype === 'continuous' ? Math.sqrt(hl.sse / Math.max(1, n - hl.leaves)) : null,
      misclassification_rate: ytype === 'nominal' ? hl.misclassification_rate : null,
      history, nodes: nodesOut, contributions, next_split: nxt, grown, stopped, rows, leaf_of: leafOf };
  };
})(typeof StemleafR !== 'undefined' ? StemleafR : window.StemleafR);
