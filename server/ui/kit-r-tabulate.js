/* Stemleaf: the Tabulate op in JavaScript, for saved documents (html=true) with no server behind them.
   Matches server/r/op_tabulate.R item by item; server/r/compare.mjs tabulate proves it against R.
   Groups are the combinations that occur in the data, ordered by level (numeric order when every level of a column looks
   like a number, else byte order); a cell is the rows whose groups match the cell's row path and column path, and the
   "All" margins match every level below the point where the path is empty. Quantiles are R's type 6 (the (n + 1) p rule). */
(function (R) {
  'use strict';
  const { mean, sd, quantile6 } = R.stats;
  const STATS = ['n', 'mean', 'std_dev', 'std_err', 'min', 'max', 'median', 'sum', 'range', 'cv', 'q25', 'q75', 'geomean', 'n_missing', 'pct_total', 'col_pct', 'row_pct'];
  const COUNT_ONLY = ['n', 'pct_total', 'col_pct', 'row_pct'];
  const NUM_RE = /^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/;

  const num = (v) => v.map((x) => (x == null ? null : typeof x === 'number' ? (Number.isFinite(x) ? x : null) : Number.isFinite(Number(x)) && String(x).trim() !== '' ? Number(x) : null));
  const chr = (v) => v.map((x) => (x == null ? null : String(x)));
  const byCode = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  const sortNum = (a) => a.slice().sort((x, y) => x - y);
  const unique = (a) => [...new Set(a)];

  function levelsOf(g) {
    const u = unique(g.filter((v) => v != null));
    if (!u.length) return [];
    if (u.every((v) => NUM_RE.test(v))) return u.slice().sort((a, b) => Number(a) - Number(b));
    return u.slice().sort(byCode);
  }

  function genKeys(M, L, subtotals) {
    const keys = [];
    const rec = (idx, depth, prefix) => {
      if (depth === L) { keys.push({ ranks: prefix, leaves: idx, kind: 'cell' }); return; }
      const vals = unique(idx.map((i) => M[i][depth]));
      for (const v of vals) {
        const sub = idx.filter((i) => M[i][depth] === v);
        rec(sub, depth + 1, prefix.concat([v]));
        if (subtotals && depth + 1 < L) keys.push({ ranks: prefix.concat([v], new Array(L - depth - 1).fill(null)), leaves: sub, kind: 'subtotal' });
      }
    };
    rec(M.map((_, i) => i), 0, []);
    return keys;
  }

  function axis(gcols, names, subtotals, grand, n) {
    const L = names.length; const lv = gcols.map(levelsOf);
    const keep = new Array(n).fill(true);
    for (let k = 0; k < L; k++) for (let i = 0; i < n; i++) if (gcols[k][i] == null) keep[i] = false;
    if (L > 0 && !keep.some(Boolean)) throw new Error('no rows are left after leaving out rows with a missing group value');
    let M, leaf = new Array(n).fill(null);
    if (L === 0) { M = [[]]; leaf = new Array(n).fill(0); }
    else {
      const rankOf = gcols.map((g, k) => { const m = new Map(lv[k].map((l, i) => [l, i + 1])); return g.map((v) => (v == null ? null : m.get(v))); });
      const codes = new Map(); const rows = [];
      for (let i = 0; i < n; i++) { if (!keep[i]) continue; const r = rankOf.map((c) => c[i]); const code = r.join('_'); if (!codes.has(code)) { codes.set(code, true); rows.push(r); } }
      rows.sort((a, b) => { for (let k = 0; k < L; k++) if (a[k] !== b[k]) return a[k] - b[k]; return 0; });
      M = rows; const pos = new Map(rows.map((r, i) => [r.join('_'), i]));
      for (let i = 0; i < n; i++) if (keep[i]) leaf[i] = pos.get(rankOf.map((c) => c[i]).join('_'));
    }
    const keys = genKeys(M, L, subtotals);
    let gi;
    if (L === 0) gi = 0;
    else { keys.push({ ranks: new Array(L).fill(null), leaves: M.map((_, i) => i), kind: 'grand' }); gi = keys.length - 1; }
    const shown = keys.map((k) => k.kind !== 'grand' || grand);
    return { L, lv, M, leaf, keys, grand: gi, shown, keep };
  }
  const pathOf = (ax, key) => key.ranks.map((r, k) => (r == null ? null : ax.lv[k][r - 1]));

  function stat(id, x, rows, k) {
    switch (id) {
      case 'n': return k;
      case 'n_missing': return rows - k;
      case 'mean': return k >= 1 ? mean(x) : null;
      case 'std_dev': return k >= 2 ? sd(x) : null;
      case 'std_err': return k >= 2 ? sd(x) / Math.sqrt(k) : null;
      case 'min': { if (k < 1) return null; let lo = Infinity; for (const v of x) if (v < lo) lo = v; return lo; }
      case 'max': { if (k < 1) return null; let hi = -Infinity; for (const v of x) if (v > hi) hi = v; return hi; }
      case 'median': { if (k < 1) return null; const s = sortNum(x); return k % 2 ? s[(k - 1) / 2] : (s[k / 2 - 1] + s[k / 2]) / 2; }
      case 'sum': { if (k < 1) return null; let s = 0; for (const v of x) s += v; return s; }
      case 'range': { if (k < 1) return null; let lo = Infinity, hi = -Infinity; for (const v of x) { if (v < lo) lo = v; if (v > hi) hi = v; } return hi - lo; }
      case 'cv': return k >= 2 && mean(x) !== 0 ? (100 * sd(x)) / mean(x) : null;
      case 'q25': return k >= 1 ? quantile6(sortNum(x), 0.25) : null;
      case 'q75': return k >= 1 ? quantile6(sortNum(x), 0.75) : null;
      case 'geomean': return k >= 1 && x.every((v) => v > 0) ? Math.exp(mean(x.map(Math.log))) : null;
      default: return null;
    }
  }

  R.ops.tabulate = (cols, args) => {
    const list = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);
    const rg = list(args.row_groups), cg = list(args.column_groups), an = list(args.analysis);
    let st = list(args.statistics); if (!st.length) st = ['n', 'mean', 'std_dev'];
    const allRows = args.all_rows === true, allCols = args.all_columns === true, subt = args.subtotals === true;
    if (rg.length > 3) throw new Error('at most 3 row groups');
    if (cg.length > 2) throw new Error('at most 2 column groups');
    if (an.length > 12) throw new Error('at most 12 analysis columns');
    const bad = st.find((s) => !STATS.includes(s)); if (bad !== undefined) throw new Error(`unknown statistic '${bad}'`);
    if (new Set(st).size !== st.length) throw new Error('each statistic can be listed once');
    if (new Set([...rg, ...cg]).size !== rg.length + cg.length) throw new Error('a column can be used as a group once');
    if (an.some((a) => rg.includes(a) || cg.includes(a))) throw new Error('an analysis column cannot also be a group');
    const needY = st.find((s) => !COUNT_ONLY.includes(s));
    if (!an.length && needY !== undefined) throw new Error(`'${needY}' needs an analysis column; with none only n, pct_total, col_pct and row_pct are available`);
    const all = [...rg, ...cg, ...an];
    if (!all.length) throw new Error('choose at least one group or analysis column');
    const n = cols[all[0]].length;
    const grp = (nm) => chr(cols[nm]).map((g) => (g === '' ? null : g));
    const gr = rg.map(grp), gc = cg.map(grp);
    const ys = an.map((nm) => num(cols[nm]));
    const RA = axis(gr, rg, subt, allRows, n), CA = axis(gc, cg, subt, allCols, n);
    const used = []; for (let i = 0; i < n; i++) if (RA.keep[i] && CA.keep[i]) used.push(i);
    const nused = used.length;
    if (nused < 1) throw new Error('no rows are left after leaving out rows with a missing group value');
    const rshow = [], cshow = [];
    RA.shown.forEach((s, i) => { if (s) rshow.push(i); }); CA.shown.forEach((s, i) => { if (s) cshow.push(i); });
    if (rshow.length > 2000) throw new Error('more than 2000 row groups; use fewer or coarser row groups');
    if (cshow.length > 80) throw new Error('more than 80 column groups; use fewer or coarser column groups');
    const na = Math.max(an.length, 1);
    if (rshow.length * cshow.length * na * st.length > 60000) throw new Error('the table would have more than 60000 values; use fewer groups, columns or statistics');
    const bk = new Map();
    for (const i of used) { const key = RA.leaf[i] + 1 + '_' + (CA.leaf[i] + 1); let b = bk.get(key); if (!b) bk.set(key, b = []); b.push(i); }
    const memo = new Map();
    const cellRows = (ri, ci) => {
      const key = ri + ' ' + ci; if (memo.has(key)) return memo.get(key);
      const got = [];
      for (const l of RA.keys[ri].leaves) for (const m of CA.keys[ci].leaves) { const b = bk.get(l + 1 + '_' + (m + 1)); if (b) for (const v of b) got.push(v); }
      const idx = sortNum(got); memo.set(key, idx); return idx;
    };
    const countOf = (idx, a) => { if (!an.length) return idx.length; let c = 0; const y = ys[a]; for (const i of idx) if (y[i] != null) c++; return c; };
    const cells = [];
    for (const ri of rshow) for (const ci of cshow) {
      const idx = cellRows(ri, ci); const per = [];
      for (let a = 0; a < na; a++) {
        let x = []; if (an.length) { const y = ys[a]; for (const i of idx) if (y[i] != null) x.push(y[i]); }
        const k = an.length ? x.length : idx.length; const o = {};
        for (const s of st) {
          if (s === 'pct_total') { const d = countOf(cellRows(RA.grand, CA.grand), a); o[s] = d > 0 ? (100 * k) / d : null; }
          else if (s === 'col_pct') { const d = countOf(cellRows(RA.grand, ci), a); o[s] = d > 0 ? (100 * k) / d : null; }
          else if (s === 'row_pct') { const d = countOf(cellRows(ri, CA.grand), a); o[s] = d > 0 ? (100 * k) / d : null; }
          else o[s] = stat(s, x, idx.length, k);
        }
        per.push(o);
      }
      cells.push({ rows: idx.length, a: per });
    }
    const keyOut = (ax, idxs) => idxs.map((i) => ({ kind: ax.keys[i].kind, path: pathOf(ax, ax.keys[i]) }));
    return { kind: 'tabulate', row_groups: rg.slice(), column_groups: cg.slice(), analysis: an.slice(), statistics: st.slice(), all_rows: allRows, all_columns: allCols, subtotals: subt,
      n_rows: n, n_used: nused, n_dropped: n - nused, row_keys: keyOut(RA, rshow), column_keys: keyOut(CA, cshow), n_row_keys: rshow.length, n_col_keys: cshow.length, cells };
  };
})(typeof StemleafR !== 'undefined' ? StemleafR : window.StemleafR);
