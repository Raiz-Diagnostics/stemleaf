/* Stemleaf: Design of Experiments (design, evaluate, analyze) in JavaScript, for saved documents (html=true)
   with no server behind them. Matches server/r/op_doe.R function by function; server/r/compare.mjs doe proves it against
   R (1e-9 relative), including the seeded numbers: one mulberry32 generator (never R's RNG) drives randomized run orders,
   D-optimal starts and the fraction-of-design-space sample, and the noncentral t behind the power table is a port of R's
   pnt (Lenth's AS 243 twin series). Conventions (see the header of op_doe.R): a design is a matrix of codes (coded units
   for continuous factors, 1-based level numbers for categorical ones); the model matrix is Intercept then each term, a
   categorical factor in effect coding; least squares is a modified Gram-Schmidt QR that flags aliased columns. */
(function (R) {
  'use strict';
  const { pt, qt, pf, qf, qnorm, pnorm, lgamma, ibeta } = R.dist;
  const LETTERS = 'ABCDEFGHJKLMNOPQRSTUVWXYZ'.split('');
  const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];
  const FF = {
    '3_1': ['C=AB'], '4_1': ['D=ABC'], '5_1': ['E=ABCD'], '5_2': ['D=AB', 'E=AC'],
    '6_1': ['F=ABCDE'], '6_2': ['E=ABC', 'F=BCD'], '6_3': ['D=AB', 'E=AC', 'F=BC'],
    '7_1': ['G=ABCDEF'], '7_2': ['F=ABCD', 'G=ABDE'], '7_3': ['E=ABC', 'F=BCD', 'G=ACD'], '7_4': ['D=AB', 'E=AC', 'F=BC', 'G=ABC'],
    '8_2': ['G=ABCD', 'H=ABEF'], '8_3': ['F=ABC', 'G=ABD', 'H=BCDE'], '8_4': ['E=BCD', 'F=ACD', 'G=ABC', 'H=ABD'],
    '9_3': ['G=ABCD', 'H=ACEF', 'J=CDEF'], '9_4': ['F=BCDE', 'G=ACDE', 'H=ABDE', 'J=ABCE'], '9_5': ['E=ABC', 'F=BCD', 'G=ACD', 'H=ABD', 'J=ABCD'],
    '10_4': ['G=BCDF', 'H=ACDF', 'J=ABDE', 'K=ABCE'], '10_5': ['F=BCDE', 'G=ACDE', 'H=ABDE', 'J=ABCE', 'K=ABCD'],
    '10_6': ['E=ABC', 'F=BCD', 'G=ACD', 'H=ABD', 'J=ABCD', 'K=AB'],
    '11_5': ['G=CDE', 'H=ABCD', 'J=ABF', 'K=BDEF', 'L=ADEF'], '11_6': ['F=ABC', 'G=BCD', 'H=CDE', 'J=ACD', 'K=ADE', 'L=BDE'],
    '11_7': ['E=ABC', 'F=BCD', 'G=ACD', 'H=ABD', 'J=ABCD', 'K=AB', 'L=AC'],
  };
  const PB = { 12: '++-+++---+-', 20: '++--++++-+-+----++-', 24: '+++++-+-++--++--+-+----' };

  const num = (v) => v.map((x) => (x == null ? null : typeof x === 'number' ? x : Number.isFinite(Number(x)) && String(x).trim() !== '' ? Number(x) : null));
  const chr = (v) => v.map((x) => (x == null ? null : String(x)));
  const fin = (x) => x != null && Number.isFinite(x);
  const seq = (n) => Array.from({ length: n }, (_, i) => i);
  const sum = (a) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i]; return s; };
  const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
  const nz = (x, d) => (x == null ? d : x);
  const snap = (x) => (Math.abs(x) < 1e-12 ? 0 : x);
  const median = (x) => { const s = x.slice().sort((a, b) => a - b); const n = s.length; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; };
  const fmtg = (v) => R.algo.fmtG(v, 6);
  const sprintfInt = (n) => String(n);

  // ---- seeded generator: mulberry32 ----
  function rng(seed) {
    let s = seed | 0;
    return () => { s |= 0; s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  function shuffle(n, r) {
    const p = seq(n).map((i) => i + 1);
    for (let i = n; i >= 2; i--) { const j = Math.floor(r() * i); const t = p[i - 1]; p[i - 1] = p[j]; p[j] = t; }
    return p;
  }

  // ---- linear algebra ----
  function inv(M) { // Gauss-Jordan with partial pivoting (first maximum); M is an array of rows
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
  const quad = (M, x) => dot(x, matVec(M, x));
  function crossprod(X) { // X: array of rows
    const p = X[0].length; const G = Array.from({ length: p }, () => new Array(p).fill(0));
    for (const row of X) for (let a = 0; a < p; a++) { const ra = row[a]; if (ra === 0) continue; for (let b = 0; b < p; b++) G[a][b] += ra * row[b]; }
    return G;
  }
  function lsq(cols, tol = 1e-7) { // cols: array of columns
    const p = cols.length; const Q = []; const keep = new Array(p).fill(false); const Rcols = []; let r = 0;
    for (let j = 0; j < p; j++) {
      let v = cols[j].slice(); const nrm0 = Math.sqrt(dot(v, v)); const cf = new Array(r).fill(0);
      if (r > 0) for (let pass = 0; pass < 2; pass++) for (let k = 0; k < r; k++) { const cc = dot(Q[k], v); v = v.map((x, i) => x - cc * Q[k][i]); cf[k] += cc; }
      const nrm = Math.sqrt(dot(v, v));
      if (nrm0 > 0 && nrm > tol * nrm0) { r += 1; Q.push(v.map((x) => x / nrm)); keep[j] = true; Rcols.push([...cf, nrm]); }
    }
    const Rk = Array.from({ length: r }, () => new Array(r).fill(0));
    for (let k = 0; k < r; k++) for (let i = 0; i <= k; i++) Rk[i][k] = Rcols[k][i];
    return { Q, R: Rk, keep, r };
  }
  function backsolve(Rk, b) { const r = Rk.length; const x = new Array(r).fill(0); for (let i = r - 1; i >= 0; i--) { let s = b[i]; for (let j = i + 1; j < r; j++) s -= Rk[i][j] * x[j]; x[i] = s / Rk[i][i]; } return x; }
  function rinv(Rk) { const r = Rk.length; const out = Array.from({ length: r }, () => new Array(r).fill(0)); for (let c = 0; c < r; c++) { const e = new Array(r).fill(0); e[c] = 1; const col = backsolve(Rk, e); for (let i = 0; i < r; i++) out[i][c] = col[i]; } return out; }
  function logdet(A) {
    const p = A.length; const L = Array.from({ length: p }, () => new Array(p).fill(0)); let ld = 0;
    for (let j = 0; j < p; j++) {
      let s = A[j][j]; for (let k = 0; k < j; k++) s -= L[j][k] * L[j][k];
      if (!(s > 1e-9 * A[j][j])) return -Infinity;
      L[j][j] = Math.sqrt(s); ld += 2 * Math.log(L[j][j]);
      for (let i = j + 1; i < p; i++) { let v = A[i][j]; for (let k = 0; k < j; k++) v -= L[i][k] * L[j][k]; L[i][j] = v / L[j][j]; }
    }
    return ld;
  }
  /** Lenth's AS 243 noncentral t distribution function, as R's pnt() does it. */
  function pnt(t, df, ncp, lower) {
    if (df <= 0) return NaN;
    if (ncp === 0) return pt(t, df, lower);
    if (!Number.isFinite(t)) return t < 0 ? (lower ? 0 : 1) : (lower ? 1 : 0);
    let negdel, tt, del;
    if (t >= 0) { negdel = false; tt = t; del = ncp; } else {
      if (ncp > 40) return lower ? 0 : 1;
      negdel = true; tt = -t; del = -ncp;
    }
    if (df > 4e5 || del * del > 2 * Math.LN2 * 1021) {
      const s = 1 / (4 * df);
      return pnorm(tt * (1 - s), del, Math.sqrt(1 + tt * tt * 2 * s), lower !== negdel);
    }
    let x = t * t; x = x / (x + df); let tnc;
    if (x > 0) {
      const lambda = del * del; let p = 0.5 * Math.exp(-0.5 * lambda);
      if (p === 0) return lower ? 0 : 1;
      let q = 0.7978845608028654 * p * del; let s = 0.5 - p;
      if (s < 1e-7) s = -0.5 * Math.expm1(-0.5 * lambda);
      let a = 0.5; const b = 0.5 * df; const rxb = Math.pow(1 - x, b);
      const albeta = 0.5723649429247001 + lgamma(b) - lgamma(0.5 + b);
      let xodd = ibeta(a, b, x); let godd = 2 * rxb * Math.exp(a * Math.log(x) - albeta);
      tnc = b * x; let xeven = tnc < 2.220446049250313e-16 ? tnc : 1 - rxb; let geven = tnc * rxb;
      tnc = p * xodd + q * xeven;
      for (let it = 1; it <= 1000; it++) {
        a += 1; xodd -= godd; xeven -= geven; godd *= x * (a + b - 1) / a; geven *= x * (a + b - 0.5) / (a + 0.5);
        p *= lambda / (2 * it); q *= lambda / (2 * it + 1); tnc += p * xodd + q * xeven; s -= p;
        if (s < -1e-10) break;
        if (s >= 0) { const errbd = 2 * s * (xodd - godd); if (Math.abs(errbd) < 1e-12) break; }
      }
    } else tnc = 0;
    tnc += pnorm(-del, 0, 1, true);
    const lt = lower !== negdel; const v = Math.min(tnc, 1);
    return lt ? v : 0.5 - v + 0.5;
  }
  function pnf(f, df1, df2, lambda) { // noncentral F by the Poisson mixture of incomplete betas
    const x = df1 * f / (df1 * f + df2); const h = lambda / 2; let w = Math.exp(-h); let tot = 0;
    for (let j = 0; j <= 5000; j++) { tot += w * ibeta(df1 / 2 + j, df2 / 2, x); w = w * h / (j + 1); if (j > h && w < 1e-18) break; }
    return Math.min(tot, 1);
  }
  const qint = (v, probs) => { const N = v.length; return probs.map((p) => { const h = (N - 1) * p; const lo = Math.floor(h); const fr = h - lo; return lo + 2 > N ? v[N - 1] : v[lo] + fr * (v[lo + 1] - v[lo]); }); };
  const combn = (n, m) => { const out = []; const go = (s, cur) => { if (cur.length === m) { out.push(cur.slice()); return; } for (let i = s; i < n; i++) { cur.push(i); go(i + 1, cur); cur.pop(); } }; go(0, []); return out; };
  const sortedStr = (a) => a.slice().sort((x, y) => (x < y ? -1 : x > y ? 1 : 0));

  // ---- factors and the model ----
  function makeFactors(fs) {
    if (!fs || fs.length < 1) throw new Error('at least one factor is required');
    if (fs.length > LETTERS.length) throw new Error(`at most ${LETTERS.length} factors`);
    const out = fs.map((f, i) => {
      const nm = f.name == null ? '' : String(f.name);
      if (nm.length < 1) throw new Error(`factor ${i + 1} needs a name`);
      const type = f.type === 'categorical' ? 'categorical' : 'continuous';
      if (type === 'continuous') {
        const lo = f.low == null || f.low === '' ? NaN : Number(f.low), hi = f.high == null || f.high === '' ? NaN : Number(f.high);
        if (Number.isNaN(lo) || Number.isNaN(hi)) throw new Error(`continuous factor '${nm}' needs numeric low and high`);
        if (!(hi > lo)) throw new Error(`factor '${nm}': high must be greater than low`);
        return { name: nm, type, lo, hi, levels: [], L: 0, letter: LETTERS[i] };
      }
      const lv = [].concat(f.levels ?? []).map(String);
      if (lv.length < 2) throw new Error(`categorical factor '${nm}' needs at least two levels`);
      if (new Set(lv).size !== lv.length) throw new Error(`factor '${nm}' has repeated levels`);
      return { name: nm, type, lo: null, hi: null, levels: lv, L: lv.length, letter: LETTERS[i] };
    });
    if (new Set(out.map((x) => x.name)).size !== out.length) throw new Error('factor names must be unique');
    return out;
  }
  const factorOut = (F) => F.map((f) => ({ name: f.name, type: f.type, low: f.type === 'continuous' ? f.lo : null, high: f.type === 'continuous' ? f.hi : null, levels: f.levels.slice(), letter: f.letter }));
  function defaultTerms(F, type) {
    const nm = F.map((f) => f.name); const k = nm.length; const mains = nm.map((x) => [x]);
    if (type === 'main') return mains;
    if (type === 'interactions' || type === 'quadratic') {
      const out = mains.slice();
      if (k >= 2) for (const c of combn(k, 2)) out.push(c.map((i) => nm[i]));
      if (type === 'quadratic') for (const f of F) if (f.type === 'continuous') out.push([f.name, f.name]);
      return out;
    }
    if (type === 'full_factorial') {
      if (k > 8) throw new Error('a full factorial model with more than 8 factors has too many terms; list the terms instead');
      const out = mains.slice();
      if (k >= 2) for (let m = 2; m <= k; m++) for (const c of combn(k, m)) out.push(c.map((i) => nm[i]));
      return out;
    }
    throw new Error(`unknown model_type '${type}'; use main, interactions, quadratic or full_factorial`);
  }
  function termsOf(F, args) {
    if (args.terms && args.terms.length > 0) {
      const terms = args.terms.map((t) => [].concat(t).map(String)); const nm = F.map((f) => f.name);
      for (const t of terms) for (const x of t) if (!nm.includes(x)) throw new Error(`unknown factor '${x}' in the model terms`);
      for (const t of terms) if (t.length === 2 && t[0] === t[1]) { const f = F[nm.indexOf(t[0])]; if (f.type !== 'continuous') throw new Error(`'${t[0]}' is categorical and cannot have a quadratic term`); }
      return terms;
    }
    return defaultTerms(F, args.model_type == null ? 'main' : String(args.model_type));
  }
  function pieces(fi, fidx) {
    if (fi.type === 'continuous') return [{ label: fi.name, f: fidx, kind: 'c', lev: 0, nlev: 0 }];
    const out = []; for (let l = 1; l <= fi.L - 1; l++) out.push({ label: `${fi.name}[${fi.levels[l - 1]}]`, f: fidx, kind: 'n', lev: l, nlev: fi.L }); return out;
  }
  function columnsOf(F, terms) {
    const cols = [{ label: 'Intercept', parts: [], term: 0 }];
    terms.forEach((t, ti) => {
      const pcs = t.map((nm) => { const i = F.findIndex((f) => f.name === nm); return pieces(F[i], i + 1); });
      const counts = pcs.map((p) => p.length); const total = counts.reduce((a, b) => a * b, 1);
      for (let m = 0; m < total; m++) {
        let rem = m; const lab = []; const ps = [];
        for (let k = 0; k < t.length; k++) { const ix = rem % counts[k]; rem = Math.floor(rem / counts[k]); const pc = pcs[k][ix]; lab.push(pc.label); ps.push(pc); }
        cols.push({ label: lab.join('*'), parts: ps, term: ti + 1 });
      }
    });
    return cols;
  }
  function valueOf(parts, z) { let v = 1; for (const pt_ of parts) { const s = z[pt_.f - 1]; v *= pt_.kind === 'c' ? s : s === pt_.lev ? 1 : s === pt_.nlev ? -1 : 0; } return v; }
  const rowOf = (cols, z) => cols.map((cl) => valueOf(cl.parts, z));
  const xmat = (cols, Z) => Z.map((z) => rowOf(cols, z));
  const partsOut = (cols) => cols.map((cl) => cl.parts.map((p) => ({ f: p.f, kind: p.kind, lev: p.lev, nlev: p.nlev })));
  const colsT = (X) => X[0].map((_, j) => X.map((r) => r[j]));

  // ---- designs ----
  const symdiff = (a, b) => [...a.filter((x) => !b.includes(x)), ...b.filter((x) => !a.includes(x))].sort((x, y) => x - y);
  const ffGens = (key) => FF[key].map((s) => { const [g, w] = s.split('='); return { gen: LETTERS.indexOf(g) + 1, word: [...w].map((c) => LETTERS.indexOf(c) + 1) }; });
  function defining(gens) {
    const words = gens.map((g) => [g.gen, ...g.word].sort((a, b) => a - b)); const p = words.length; const out = [];
    for (let m = 1; m <= 2 ** p - 1; m++) { let s = []; for (let j = 0; j < p; j++) if ((m >> j) & 1) s = symdiff(s, words[j]); out.push(s); }
    return out;
  }
  const word = (w) => w.map((i) => LETTERS[i - 1]).join('');
  function ffPick(k, p, res) {
    const av = Object.keys(FF).filter((key) => key.startsWith(`${k}_`)).map((key) => Number(key.split('_')[1])).sort((a, b) => a - b);
    if (!av.length) throw new Error(`no standard fractional factorial for ${k} factors; the tables cover 3 to 11 factors`);
    if (p != null) {
      if (!av.includes(p)) throw new Error(`no standard 2^(${k}-${p}) design in the table; fractions available for ${k} factors: ${av.join(', ')}`);
      return p;
    }
    const rs = av.map((pp) => Math.min(...defining(ffGens(`${k}_${pp}`)).map((w) => w.length)));
    const ok = []; rs.forEach((r, i) => { if (r >= res) ok.push(i); });
    if (ok.length) return av[Math.max(...ok)];
    const mx = Math.max(...rs); const ix = []; rs.forEach((r, i) => { if (r === mx) ix.push(i); });
    return av[Math.max(...ix)];
  }
  function baseSigns(nb) {
    const N = 2 ** nb; const S = [];
    for (let i = 0; i < N; i++) { const row = []; for (let j = 0; j < nb; j++) row.push(Math.floor(i / 2 ** j) % 2 === 0 ? -1 : 1); S.push(row); }
    return S;
  }
  function ffSigns(k, p) {
    const gens = ffGens(`${k}_${p}`); const nb = k - p; const B = baseSigns(nb); const S = B.map((r) => [...r, ...new Array(p).fill(0)]);
    for (const g of gens) B.forEach((r, i) => { let v = 1; for (const w of g.word) v *= r[w - 1]; S[i][g.gen - 1] = v; });
    return { S, gens, base: B };
  }
  function aliasList(k, words) {
    const effects = seq(k).map((i) => [i + 1]);
    if (k >= 2) for (const c of combn(k, 2)) effects.push(c.map((i) => i + 1));
    const seen = new Set(); const out = [];
    for (const e of effects) {
      const key = word(e); if (seen.has(key)) continue;
      const mem = words.map((w) => symdiff(e, w)); const items = mem.map((m) => ({ ln: m.length, ks: word(m) }));
      items.sort((a, b) => a.ln - b.ln || (a.ks < b.ks ? -1 : a.ks > b.ks ? 1 : 0));
      seen.add(key); for (const it of items) seen.add(it.ks);
      out.push({ effect: key, aliases: items.slice(0, 8).map((it) => it.ks), n_aliases: items.length });
    }
    return out;
  }
  function chi9() {
    const mul = (x, y) => [(x[0] * y[0] - x[1] * y[1] + 9) % 3, (x[0] * y[1] + x[1] * y[0]) % 3];
    const sq = new Set(); for (let a = 0; a <= 2; a++) for (let b = 0; b <= 2; b++) if (a !== 0 || b !== 0) sq.add(mul([a, b], [a, b]).join(','));
    const C = Array.from({ length: 10 }, () => new Array(10).fill(0));
    for (let j = 1; j < 10; j++) { C[0][j] = 1; C[j][0] = 1; }
    for (let i = 0; i <= 8; i++) for (let j = 0; j <= 8; j++) {
      const d = [(((Math.floor(i / 3) - Math.floor(j / 3)) % 3) + 3) % 3, (((i % 3) - (j % 3)) % 3 + 3) % 3];
      C[i + 1][j + 1] = d[0] === 0 && d[1] === 0 ? 0 : sq.has(d.join(',')) ? 1 : -1;
    }
    return C;
  }
  function paley(q) {
    const sq = new Set(); for (let x = 1; x <= q - 1; x++) sq.add((x * x) % q); const n = q + 1; const eps = q % 4 === 1 ? 1 : -1;
    const C = Array.from({ length: n }, () => new Array(n).fill(0));
    for (let j = 1; j < n; j++) { C[0][j] = 1; C[j][0] = eps; }
    for (let i = 0; i < q; i++) for (let j = 0; j < q; j++) { const z = (((i - j) % q) + q) % q; C[i + 1][j + 1] = z === 0 ? 0 : sq.has(z) ? 1 : -1; }
    return C;
  }
  const conference = (n) => { if (n === 4) return paley(3); if (n === 6) return paley(5); if (n === 8) return paley(7); if (n === 10) return chi9(); if (n === 12) return paley(11); throw new Error('no conference matrix of that order'); };
  function blocksCheck(blocks, type, reps) {
    if (blocks > 1 && !(['full', 'fractional'].includes(type) && blocks === 2) && blocks !== reps) throw new Error('blocks: use 2 blocks with a two-level full or fractional factorial (the highest interaction is confounded with blocks), or set blocks equal to replicates');
  }
  const prodAll = (r) => r.reduce((a, b) => a * b, 1);

  function base(type, F, a) {
    const k = F.length; const isc = F.map((f) => f.type === 'continuous'); const notes = [];
    const res = { resolution: null, generators: [], defining: [], alpha: null, label: '', alias: [], blockcol: null };
    if (type === 'full') {
      const L = F.map((f) => (f.type === 'continuous' ? 2 : f.L)); const N = L.reduce((x, y) => x * y, 1);
      if (N > 4096) throw new Error('the full factorial would have more than 4096 runs');
      const Z = [];
      for (let i = 0; i < N; i++) { const row = []; let stride = 1; for (let j = 0; j < k; j++) { const v = Math.floor(i / stride) % L[j]; row.push(isc[j] ? (v === 0 ? -1 : 1) : v + 1); stride *= L[j]; } Z.push(row); }
      res.label = L.every((x) => x === 2) ? `2^${k} full factorial` : `full factorial (${L.join(' x ')})`;
      if (a.blocks === 2) {
        if (!L.every((x) => x === 2) || k < 3) throw new Error('2 blocks need a two-level full factorial with at least 3 factors');
        res.blockcol = Z.map((r) => prodAll(r.map((v, j) => (isc[j] ? v : v > 1.5 ? 1 : -1))));
        notes.push(`Blocks confound the ${k}-factor interaction ${F.map((f) => f.letter).join('')}`);
      }
      res.Z = Z; res.pt = Z.map(() => 'factorial');
    } else if (type === 'fractional') {
      if (!F.every((f) => f.type === 'continuous' || f.L === 2)) throw new Error('fractional factorial designs need two-level factors (categorical factors with exactly two levels are fine)');
      const p = ffPick(k, a.fraction, a.resolution); const ff = ffSigns(k, p); const defs = defining(ff.gens); const r = Math.min(...defs.map((w) => w.length));
      const Z = ff.S;
      res.label = `2^(${k}-${p}) fractional factorial, resolution ${ROMAN[r - 1]}`; res.resolution = r;
      res.generators = ff.gens.map((g) => `${LETTERS[g.gen - 1]}=${word(g.word)}`); res.defining = defs.map(word); res.alias = aliasList(k, defs);
      if (a.blocks === 2) {
        if (k - p < 3) throw new Error('2 blocks need at least 3 base factors');
        res.blockcol = ff.base.map((r2) => prodAll(r2));
        notes.push(`Blocks confound the interaction of the base factors ${LETTERS.slice(0, k - p).join('')}`);
      }
      for (const row of Z) for (let j = 0; j < k; j++) if (!isc[j]) row[j] = row[j] < 0 ? 1 : 2;
      res.Z = Z; res.pt = Z.map(() => 'factorial');
    } else if (type === 'plackett_burman') {
      if (!F.every((f) => f.type === 'continuous' || f.L === 2)) throw new Error('Plackett-Burman designs need two-level factors');
      let N = a.runs != null ? a.runs : [12, 20, 24][[11, 19, 23].findIndex((m) => m >= k)];
      if (N == null || !(N === 12 || N === 20 || N === 24)) throw new Error('Plackett-Burman designs have 12, 20 or 24 runs');
      if (k > N - 1) throw new Error(`a ${N}-run Plackett-Burman design has at most ${N - 1} factors`);
      const g = [...PB[N]].map((c) => (c === '+' ? 1 : -1)); const m = N - 1;
      const S = Array.from({ length: N }, () => new Array(m).fill(0));
      for (let i = 0; i < m; i++) for (let j = 0; j < m; j++) S[i][j] = g[(((j - i) % m) + m) % m];
      S[N - 1] = new Array(m).fill(-1);
      const Z = S.map((r) => r.slice(0, k));
      for (const row of Z) for (let j = 0; j < k; j++) if (!isc[j]) row[j] = row[j] < 0 ? 1 : 2;
      res.label = `Plackett-Burman ${N} runs`; res.resolution = 3; res.Z = Z; res.pt = Z.map(() => 'factorial');
    } else if (type === 'box_behnken') {
      if (!isc.every(Boolean)) throw new Error('Box-Behnken designs need continuous factors');
      if (k < 3 || k > 7) throw new Error('Box-Behnken designs are available for 3 to 7 factors');
      const blocks = k <= 5 ? combn(k, 2).map((c) => c.map((i) => i + 1)) : k === 6 ? seq(6).map((i) => [0, 1, 3].map((v) => ((v + i) % 6) + 1)) : seq(7).map((i) => [0, 1, 3].map((v) => ((v + i) % 7) + 1));
      const sg = baseSigns(blocks[0].length); const Z = [];
      for (const b of blocks) for (const r of sg) { const z = new Array(k).fill(0); b.forEach((fi, t) => { z[fi - 1] = r[t]; }); Z.push(z); }
      res.label = `Box-Behnken, ${k} factors`; res.Z = Z; res.pt = Z.map(() => 'factorial');
    } else if (type === 'ccd') {
      if (!isc.every(Boolean)) throw new Error('central composite designs need continuous factors');
      if (k < 2 || k > 8) throw new Error('central composite designs are available for 2 to 8 factors');
      let S, frac = '';
      if (k <= 4) S = baseSigns(k); else { const p = { 5: 1, 6: 1, 7: 1, 8: 2 }[k]; S = ffSigns(k, p).S; frac = ` with a 2^(${k}-${p}) factorial portion`; }
      const nF = S.length; const alpha = a.ccd_alpha === 'rotatable' ? Math.pow(nF, 1 / 4) : typeof a.ccd_alpha === 'number' ? a.ccd_alpha : 1;
      const ax = []; for (let j = 0; j < k; j++) { const lo = new Array(k).fill(0), hi = new Array(k).fill(0); lo[j] = -alpha; hi[j] = alpha; ax.push(lo, hi); }
      const Z = [...S, ...ax];
      res.label = `Central composite, ${k} factors, ${a.ccd_alpha === 'rotatable' ? 'rotatable' : typeof a.ccd_alpha === 'number' ? 'custom' : 'face-centered'} alpha = ${fmtg(alpha)}${frac}`;
      res.alpha = alpha; res.Z = Z; res.pt = [...new Array(nF).fill('factorial'), ...new Array(2 * k).fill('axial')];
      if (alpha > 1) notes.push('Axial points lie outside the low-high range of the factors (alpha above 1)');
    } else if (type === 'dsd') {
      if (!isc.every(Boolean)) throw new Error('definitive screening designs need continuous factors');
      if (k < 4 || k > 12) throw new Error('definitive screening designs are built for 4 to 12 factors');
      const n = k % 2 === 0 ? k : k + 1; const C = conference(n).map((r) => r.slice(0, k));
      const Z = [...C, ...C.map((r) => r.map((v) => -v)), new Array(k).fill(0)];
      res.label = `Definitive screening design, ${k} factors (conference matrix of order ${n})`;
      res.Z = Z; res.pt = [...new Array(2 * n).fill('fold'), 'center'];
      if (k < 6) notes.push('With fewer than 6 factors a definitive screening design leaves few or no error degrees of freedom; add runs or center points');
    } else throw new Error(`unknown design type '${type}'`);
    res.notes = notes;
    return res;
  }
  function candidates(F, cols) {
    const k = F.length;
    const levs = F.map((f, i0) => { const i = i0 + 1; return f.type === 'categorical' ? seq(f.L).map((x) => x + 1) : cols.some((cl) => cl.parts.length === 2 && cl.parts[0].f === i && cl.parts[1].f === i && cl.parts[0].kind === 'c') ? [-1, 0, 1] : [-1, 1]; });
    const counts = levs.map((l) => l.length); const total = counts.reduce((a, b) => a * b, 1);
    return { levs, counts, total, k };
  }
  function dopt(F, cols, n, rn, starts, maxpass) {
    const k = F.length; const p = cols.length; const levs = candidates(F, cols).levs;
    let best = null, bestld = -Infinity, bests = 0; const sdeff = new Array(starts).fill(0);
    for (let s = 1; s <= starts; s++) {
      const Z = [];
      for (let i = 0; i < n; i++) { const row = []; for (let f = 0; f < k; f++) { const lv = levs[f]; row.push(lv[Math.floor(rn() * lv.length)]); } Z.push(row); }
      const X = xmat(cols, Z); const G = crossprod(X); const ld0 = logdet(G);
      sdeff[s - 1] = Number.isFinite(ld0) ? 100 * Math.exp(ld0 / p) / n : 0;
      let Ar = G.map((r, i) => r.map((v, j) => (i === j ? v + 1e-6 : v))); let M = inv(Ar);
      for (let pass = 1; pass <= maxpass; pass++) {
        let improved = false;
        for (let i = 0; i < n; i++) for (let f = 0; f < k; f++) {
          const x0 = X[i]; const q0 = quad(M, x0); let bestr = 1, bl = null, bx = null;
          for (const l of levs[f]) {
            if (l === Z[i][f]) continue;
            const z1 = Z[i].slice(); z1[f] = l; const x1 = rowOf(cols, z1); const Mx1 = matVec(M, x1);
            const ratio = (1 + dot(x1, Mx1)) * (1 - q0) + dot(x0, Mx1) ** 2;
            if (ratio > bestr * (1 + 1e-9)) { bestr = ratio; bl = l; bx = x1; }
          }
          if (bl != null) {
            Z[i][f] = bl; Ar = Ar.map((r, a) => r.map((v, b) => v - x0[a] * x0[b] + bx[a] * bx[b])); X[i] = bx; M = inv(Ar); improved = true;
          }
        }
        if (!improved) break;
      }
      const ld = logdet(crossprod(X));
      if (Number.isFinite(ld) && (best == null || ld > bestld + 1e-9 * Math.max(1, Math.abs(bestld)))) { best = Z.map((r) => r.slice()); bestld = ld; bests = s; }
    }
    if (best == null) throw new Error('no nonsingular design was found; allow more runs or simplify the model');
    return { Z: best, logdet: bestld, d_eff: 100 * Math.exp(bestld / p) / n, start_d_eff: sdeff, best_start: bests };
  }
  const actualOf = (F, Z) => Z.map((z) => F.map((f, j) => (f.type === 'continuous' ? (f.lo + f.hi) / 2 + z[j] * (f.hi - f.lo) / 2 : f.levels[z[j] - 1])));

  function make(args) {
    const F = makeFactors(args.factors); const k = F.length;
    const type = args.design == null ? 'full' : String(args.design);
    const a = { blocks: nz(args.blocks, 1), fraction: args.fraction, resolution: nz(args.resolution, 4), runs: args.runs, ccd_alpha: args.ccd_alpha };
    const reps = nz(args.replicates, 1); const randomize = args.randomize !== false; const seed = nz(args.seed, 1234);
    if (reps < 1 || reps !== Math.floor(reps)) throw new Error('replicates must be a whole number of at least 1');
    if (a.blocks < 1 || a.blocks !== Math.floor(a.blocks)) throw new Error('blocks must be a whole number of at least 1');
    const centers = nz(args.center_points, ['box_behnken', 'ccd'].includes(type) ? 3 : 0);
    if (centers < 0 || centers !== Math.floor(centers)) throw new Error('center_points must be a whole number, 0 or more');
    if (a.blocks > 1) blocksCheck(a.blocks, type, reps);
    const rn = rng(seed);
    let terms = null, dop = null, Z, pt_, label, block, bs;
    if (type === 'd_optimal') {
      if (a.blocks > 1) throw new Error('blocks are not available for D-optimal designs');
      terms = termsOf(F, args); const cols = columnsOf(F, terms); const p = cols.length;
      const n = a.runs == null ? p + Math.max(2, Math.ceil(p / 4)) : a.runs;
      if (n !== Math.floor(n) || n < p) throw new Error(`runs (${n}) must be at least the number of model parameters (${p})`);
      if (n > 500) throw new Error('at most 500 runs');
      dop = dopt(F, cols, n, rn, nz(args.starts, 8), 30);
      Z = dop.Z; pt_ = new Array(n).fill('optimal'); label = `Custom D-optimal, ${n} runs for ${p} parameters`;
      bs = { resolution: null, generators: [], defining: [], alpha: null, alias: [], blockcol: null, notes: [] }; block = new Array(n).fill(1);
    } else {
      bs = base(type, F, a); Z = bs.Z; pt_ = bs.pt; label = bs.label; const nb = Z.length;
      if (centers > 0 && !F.every((f) => f.type === 'continuous')) throw new Error('center points need continuous factors');
      if (reps > 1) { const Z0 = Z, p0 = pt_; Z = []; pt_ = []; for (let r = 0; r < reps; r++) { for (const row of Z0) Z.push(row.slice()); pt_.push(...p0); } }
      block = new Array(Z.length).fill(1);
      if (a.blocks === 2 && bs.blockcol != null) { block = []; for (let r = 0; r < reps; r++) for (const v of bs.blockcol) block.push(v > 0 ? 2 : 1); }
      else if (a.blocks > 1) { block = []; for (let r = 1; r <= reps; r++) for (let i = 0; i < nb; i++) block.push(r); }
      if (centers > 0) {
        for (let c = 0; c < centers; c++) { Z.push(F.map((f) => (f.type === 'categorical' ? 1 : 0))); pt_.push('center'); block.push((c % a.blocks) + 1); }
      }
    }
    const N = Z.length; let std = seq(N).map((i) => i + 1);
    let ord;
    if (randomize) {
      ord = []; const bl = [...new Set(block)].sort((x, y) => x - y);
      for (const b of bl) { const ix = []; block.forEach((v, i) => { if (v === b) ix.push(i + 1); }); const sh = shuffle(ix.length, rn); for (const s of sh) ord.push(ix[s - 1]); }
    } else if (a.blocks > 1) ord = std.slice().sort((x, y) => block[x - 1] - block[y - 1] || x - y);
    else ord = std.slice();
    Z = ord.map((i) => Z[i - 1]); pt_ = ord.map((i) => pt_[i - 1]); block = ord.map((i) => block[i - 1]); std = ord.map((i) => std[i - 1]);
    const out = {
      mode: 'design', design: type, label, k, n: N, base_runs: N - centers, center_points: centers, replicates: reps, blocks: a.blocks, randomized: randomize, seed,
      resolution: bs.resolution, resolution_label: bs.resolution == null ? null : ROMAN[bs.resolution - 1], generators: bs.generators, defining: bs.defining, alpha: bs.alpha, alias: bs.alias, notes: bs.notes,
      factors: factorOut(F), columns: F.map((f) => f.name), run: seq(N).map((i) => i + 1), std_order: std, point_type: pt_, block: a.blocks > 1 ? block : null, coded: Z, actual: actualOf(F, Z),
    };
    if (dop) { out.terms = terms.map((t) => t.join('*')); out.params = columnsOf(F, terms).length; out.log_det = dop.logdet; out.d_efficiency = dop.d_eff; out.start_d_efficiency = dop.start_d_eff; out.best_start = dop.best_start; }
    return out;
  }

  // ---- evaluate ----
  function evaluate(F, Z, terms, args) {
    const n = Z.length; const cols = columnsOf(F, terms); const p = cols.length; const X = xmat(cols, Z); const G = crossprod(X); const ld = logdet(G);
    if (!Number.isFinite(ld)) throw new Error('the model matrix is singular for this design: some terms cannot be estimated separately (aliased or too few runs)');
    const M = inv(G); const labels = cols.map((cl) => cl.label);
    const alpha = args.alpha == null ? 0.05 : args.alpha; const delta = args.anticipated == null ? 1 : args.anticipated;
    const nt = terms.length; const dfe = n - p;
    const q = p - 1; const cm = Array.from({ length: q }, () => new Array(q).fill(null));
    if (q > 0) {
      const colsX = []; for (let j = 1; j < p; j++) colsX.push(X.map((r) => r[j]));
      const ctr = colsX.map((c) => { const m = sum(c) / n; return c.map((v) => v - m); }); const ss = ctr.map((c) => sum(c.map((v) => v * v)));
      for (let i = 0; i < q; i++) for (let j = 0; j < q; j++) cm[i][j] = ss[i] > 1e-12 && ss[j] > 1e-12 ? snap(dot(ctr[i], ctr[j]) / Math.sqrt(ss[i] * ss[j])) : null;
    }
    const tl = terms.map((t) => t.join('*')); const pw = []; const tix = cols.map((cl) => cl.term);
    for (let ti = 1; ti <= nt; ti++) {
      const S = []; tix.forEach((v, j) => { if (v === ti) S.push(j); }); const df1 = S.length; let pwr = null, ncp = null;
      if (dfe >= 1) {
        if (df1 === 1) {
          ncp = delta / Math.sqrt(M[S[0]][S[0]]); const tc = qt(1 - alpha / 2, dfe);
          pwr = pnt(tc, dfe, ncp, false) + pnt(-tc, dfe, ncp, true);
        } else {
          const Bi = inv(S.map((a1) => S.map((b1) => M[a1][b1]))); let sm = 0; for (const r of Bi) for (const v of r) sm += v;
          const lam = delta ** 2 * sm; const fc = qf(1 - alpha, df1, dfe); ncp = lam; pwr = 1 - pnf(fc, df1, dfe, lam);
        }
      }
      pw.push({ term: tl[ti - 1], df: df1, ncp, power: pwr, rel_std_error: df1 === 1 ? Math.sqrt(M[S[0]][S[0]]) : null });
    }
    const rn = rng(args.seed == null ? 1234 : args.seed); const N = args.fds_samples == null ? 1000 : args.fds_samples; const k = F.length; const vs = new Array(N);
    for (let i = 0; i < N; i++) {
      const z = new Array(k);
      for (let f = 0; f < k; f++) { const u = rn(); z[f] = F[f].type === 'continuous' ? -1 + 2 * u : Math.floor(u * F[f].L) + 1; }
      const x = rowOf(cols, z); vs[i] = quad(M, x);
    }
    const probs = seq(101).map((i) => i / 100); const sv = vs.slice().sort((a, b) => a - b); const fds = qint(sv, probs);
    const cand = candidates(F, cols); let mx, gbasis = 'candidates';
    if (cand.total <= 5000) {
      mx = 0;
      for (let m = 0; m < cand.total; m++) { let rem = m; const z = new Array(k); for (let f = 0; f < k; f++) { z[f] = cand.levs[f][rem % cand.counts[f]]; rem = Math.floor(rem / cand.counts[f]); } const x = rowOf(cols, z); const v = quad(M, x); if (v > mx) mx = v; }
    } else { mx = Math.max(...vs); gbasis = 'sample'; }
    const nm = F.map((f) => f.name); const have = terms.map((t) => sortedStr(t).join('\r')); const om = [];
    if (k >= 2) for (const c of combn(k, 2)) { const t = c.map((i) => nm[i]); if (!have.includes(sortedStr(t).join('\r'))) om.push(t); }
    const alias = { rows: labels.slice(), cols: [], matrix: [] };
    if (om.length) {
      const oc = columnsOf(F, om); const X2 = xmat(oc, Z).map((r) => r.slice(1));
      const XtX2 = Array.from({ length: p }, (_, a1) => X2[0].map((_x, b1) => { let s = 0; for (let i = 0; i < n; i++) s += X[i][a1] * X2[i][b1]; return s; }));
      alias.cols = oc.slice(1).map((cl) => cl.label); alias.matrix = M.map((r) => XtX2[0].map((_x, b1) => snap(sum(r.map((v, a1) => v * XtX2[a1][b1])))));
    }
    return {
      mode: 'evaluate', n, p, error_df: dfe, factors: factorOut(F), terms: tl, columns: labels, alpha, anticipated: delta,
      correlation: { names: labels.slice(1), matrix: cm }, power: pw,
      fds: { probs, quantiles: fds, samples: N, seed: args.seed == null ? 1234 : args.seed, max: Math.max(...vs), median: qint(sv, [0.5])[0], mean: sum(vs) / N },
      log_det: ld, d_efficiency: 100 * Math.exp(ld / p) / n, g_efficiency: Math.min(100, 100 * p / (n * mx)), max_prediction_variance: mx, g_basis: gbasis, alias,
    };
  }

  // ---- analyze ----
  function infer(cols, args) {
    return args.factors.map((f) => {
      const nm = String(f.name); const v = cols[nm]; if (v == null) throw new Error(`unknown column '${nm}'`);
      let type = f.type === 'categorical' ? 'categorical' : f.type === 'continuous' ? 'continuous' : R.stats.colType(v);
      if (type === 'nominal') type = 'categorical';
      if (type === 'continuous') {
        let { low, high } = f; const x = num(v).filter(fin);
        if (low == null || high == null) { low = Math.min(...x); high = Math.max(...x); }
        if (x.length && !(high > low)) throw new Error(`factor '${nm}' does not vary`);
        return { name: nm, type: 'continuous', low, high };
      }
      let lv;
      if (f.levels == null || f.levels.length === 0) {
        const u = [...new Set(chr(v).filter((s) => s != null))]; const nn = u.map((s) => (s.trim() !== '' && Number.isFinite(Number(s)) ? Number(s) : NaN));
        lv = u.length && !nn.some(Number.isNaN) ? u.map((s, i) => [s, nn[i]]).sort((a, b) => a[1] - b[1]).map((t) => t[0]) : sortedStr(u);
      } else lv = f.levels.map(String);
      return { name: nm, type: 'categorical', levels: lv };
    });
  }
  function codes(F, cols) {
    const n = cols[F[0].name].length; const Z = Array.from({ length: n }, () => new Array(F.length).fill(null));
    F.forEach((f, j) => {
      const v = cols[f.name]; if (v == null) throw new Error(`unknown column '${f.name}'`);
      if (f.type === 'continuous') { const x = num(v); x.forEach((xi, i) => { Z[i][j] = xi == null ? null : (xi - (f.lo + f.hi) / 2) / ((f.hi - f.lo) / 2); }); }
      else chr(v).forEach((s, i) => { const ix = s == null ? -1 : f.levels.indexOf(s); Z[i][j] = ix < 0 ? null : ix + 1; });
    });
    return Z;
  }
  const completeRow = (r) => r.every(fin);
  function dfun(goal, y, lo, hi, tg) {
    const cl = (v) => Math.min(1, Math.max(0, v));
    if (goal === 'minimize') return hi > lo ? cl((hi - y) / (hi - lo)) : 1;
    if (goal === 'match') { const left = tg > lo ? cl((y - lo) / (tg - lo)) : 1; const right = hi > tg ? cl((hi - y) / (hi - tg)) : 1; return y <= tg ? left : right; }
    return hi > lo ? cl((y - lo) / (hi - lo)) : 1;
  }
  const overall = (d) => (d.some((v) => v <= 0) ? 0 : Math.pow(d.reduce((a, b) => a * b, 1), 1 / d.length));

  function analyze(cols, args) {
    const F = makeFactors(infer(cols, args)); const k = F.length; const terms = termsOf(F, args);
    const rs = args.responses; if (!rs || rs.length < 1) throw new Error('at least one response is required');
    const ynames = rs.map((r) => String(r.name)); for (const y of ynames) if (cols[y] == null) throw new Error(`unknown column '${y}'`);
    const Zall = codes(F, cols); const dcols = columnsOf(F, terms); const p = dcols.length; const labels = dcols.map((cl) => cl.label); const tix = dcols.map((cl) => cl.term);
    const conf = args.confidence == null ? 0.95 : args.confidence;
    const reports = [], ybar = [], covs = [];
    rs.forEach((_r, ri) => {
      const y = num(cols[ynames[ri]]); const rows = []; Zall.forEach((z, i) => { if (completeRow(z) && fin(y[i])) rows.push(i); });
      const n = rows.length; if (n < 3) throw new Error(`response '${ynames[ri]}' has fewer than 3 complete runs`);
      const Z = rows.map((i) => Zall[i]); const yy = rows.map((i) => y[i]); const X = xmat(dcols, Z);
      const fit = lsq(colsT(X)); const r = fit.r; const qty = fit.Q.map((q) => dot(q, yy)); const b = backsolve(fit.R, qty);
      const beta = new Array(p).fill(0); { let t = 0; for (let j = 0; j < p; j++) if (fit.keep[j]) beta[j] = b[t++]; }
      const fitted = new Array(n).fill(0); fit.Q.forEach((q, c) => { for (let i = 0; i < n; i++) fitted[i] += q[i] * qty[c]; });
      const resid = yy.map((v, i) => v - fitted[i]); const sse = sum(resid.map((v) => v * v)); const ym = sum(yy) / n; const sst = sum(yy.map((v) => (v - ym) ** 2));
      const dfe = n - r; const dfm = r - 1; const mse = dfe > 0 ? sse / dfe : null; const rmse = mse == null ? null : Math.sqrt(mse);
      const Ri = rinv(fit.R); const rr = Ri.length; const C = Array.from({ length: rr }, (_, a1) => Array.from({ length: rr }, (_x, b1) => { let s = 0; for (let t = 0; t < rr; t++) s += Ri[a1][t] * Ri[b1][t]; return s; }));
      const kp = []; fit.keep.forEach((v, j) => { if (v) kp.push(j); });
      const rsq = sst > 0 ? 1 - sse / sst : null; const rsqa = dfe > 0 && sst > 0 ? 1 - (1 - rsq) * (n - 1) / dfe : null;
      const ssm = sst - sse; const fr = dfe > 0 && dfm > 0 ? (ssm / dfm) / mse : null;
      const anova = [{ source: 'Model', df: dfm, ss: ssm, ms: dfm > 0 ? ssm / dfm : null, f_ratio: fr, prob_f: fr == null ? null : pf(fr, dfm, dfe, false) }, { source: 'Error', df: dfe, ss: sse, ms: mse }, { source: 'C. Total', df: n - 1, ss: sst }];
      const pe = seq(p).map((j) => {
        if (!fit.keep[j]) return { term: labels[j], estimate: 0, std_error: null, t_ratio: null, prob_t: null, biased: true, term_index: tix[j] };
        const pos = kp.indexOf(j); const se = dfe > 0 ? Math.sqrt(mse * C[pos][pos]) : null; const tr = se == null ? null : beta[j] / se;
        return { term: labels[j], estimate: beta[j], std_error: se, t_ratio: tr, prob_t: tr == null ? null : 2 * pt(Math.abs(tr), dfe, false), biased: false, term_index: tix[j] };
      });
      const et = terms.map((t, ti0) => {
        const ti = ti0 + 1; const S = []; for (let j = 0; j < p; j++) if (tix[j] === ti && fit.keep[j]) S.push(j); const df1 = S.length; const nmT = t.join('*');
        if (df1 === 0) return { term: nmT, df: 0, ss: null, f_ratio: null, prob_f: null };
        const pos = S.map((j) => kp.indexOf(j)); const Bi = inv(pos.map((a1) => pos.map((b1) => C[a1][b1]))); const bs = S.map((j) => beta[j]);
        const ss = dot(bs, matVec(Bi, bs)); const f = dfe > 0 ? (ss / df1) / mse : null;
        return { term: nmT, df: df1, ss, f_ratio: f, prob_f: f == null ? null : pf(f, df1, dfe, false) };
      });
      const js = kp.filter((j) => j !== 0); const ab = js.map((j) => Math.abs(beta[j])); const m = js.length;
      { const top = ab.reduce((x, v) => Math.max(x, v), 0); for (let i = 0; i < m; i++) if (ab[i] <= 1e-10 * top) ab[i] = 0; } // rounding noise next to the largest effect is zero, as in R
      const key = ab.map((v) => Math.floor(v * 1e9 + 0.5));
      const ord = seq(m).sort((x, y2) => key[y2] - key[x] || x - y2); const tot = sum(ab);
      let cum = 0;
      const pareto = ord.map((o) => { cum += ab[o]; return { term: labels[js[o]], estimate: beta[js[o]], abs: ab[o], cum: tot > 0 ? cum / tot : null }; });
      let lenth = null, hn = [];
      if (m >= 3) {
        const s0 = 1.5 * median(ab); const keepa = ab.filter((v) => v < 2.5 * s0); const pse = keepa.length ? 1.5 * median(keepa) : s0;
        const d = m / 3; const me = qt(1 - (1 - conf) / 2, d) * pse; const sme = qt((1 + Math.pow(conf, 1 / m)) / 2, d) * pse;
        lenth = { pse, df: d, me, sme, s0 };
        const o2 = seq(m).sort((x, y2) => key[x] - key[y2] || x - y2);
        hn = o2.map((o, i) => ({ term: labels[js[o]], abs: ab[o], estimate: beta[js[o]], q: qnorm(0.5 + 0.5 * (i + 1 - 0.5) / m), t_pse: pse > 0 ? ab[o] / pse : null }));
      }
      const cov = Array.from({ length: p }, () => new Array(p).fill(0)); if (dfe > 0) kp.forEach((ja, a1) => kp.forEach((jb, b1) => { cov[ja][jb] = mse * C[a1][b1]; }));
      const tcrit = dfe > 0 ? qt(1 - (1 - conf) / 2, dfe) : null;
      reports.push({
        y: ynames[ri], n, rows, summary_of_fit: { rsquare: rsq, rsquare_adj: rsqa, rmse, mean_response: ym, observations: n },
        anova, parameter_estimates: pe, effect_tests: et, pareto, half_normal: hn, lenth, saturated: dfe === 0, residuals: { predicted: fitted, residual: resid },
        model: { beta, cov, mse, dfe, tcrit, confidence: conf },
      });
      ybar.push(yy); covs.push(cov);
    });
    const z0 = F.map((f) => (f.type === 'continuous' ? 0 : 1));
    const curve = (ri, f0) => {
      const fi = F[f0]; const mdl = reports[ri].model; const beta = mdl.beta; const cv = covs[ri];
      const grid = fi.type === 'continuous' ? seq(41).map((i) => -1 + 0.05 * i) : seq(fi.L).map((i) => i + 1);
      const pr = [], lo = [], hi = [];
      grid.forEach((g) => {
        const z = z0.slice(); z[f0] = g; const x = rowOf(dcols, z); const pv = dot(x, beta); pr.push(pv);
        if (mdl.tcrit != null) { const se = Math.sqrt(Math.max(dot(x, matVec(cv, x)), 0)); lo.push(pv - mdl.tcrit * se); hi.push(pv + mdl.tcrit * se); } else { lo.push(null); hi.push(null); }
      });
      return { factor: fi.name, coded: grid, x: fi.type === 'continuous' ? grid.map((g) => (fi.lo + fi.hi) / 2 + g * (fi.hi - fi.lo) / 2) : grid.map((g) => fi.levels[g - 1]), pred: pr, lower: lo, upper: hi };
    };
    reports.forEach((rp, ri) => { rp.profiler = seq(k).map((f) => curve(ri, f)); });
    const specs = rs.map((r, ri) => {
      const yy = ybar[ri]; const goal = r.goal == null ? 'maximize' : String(r.goal);
      if (!['maximize', 'minimize', 'match'].includes(goal)) throw new Error(`response goal must be maximize, minimize or match, not '${goal}'`);
      const lo = r.lower == null ? Math.min(...yy) : r.lower; const hi = r.upper == null ? Math.max(...yy) : r.upper; const tg = r.target == null ? (lo + hi) / 2 : r.target;
      return { y: ynames[ri], goal, lower: lo, upper: hi, target: tg };
    });
    const betas = reports.map((rp) => rp.model.beta);
    const dall = (z) => {
      const x = rowOf(dcols, z); const pr = betas.map((b) => dot(x, b));
      const d = specs.map((s, i) => dfun(s.goal, pr[i], s.lower, s.upper, s.target)); return { pred: pr, d, overall: overall(d) };
    };
    let best = z0; let bd = dall(z0).overall;
    for (const zr of Zall) if (completeRow(zr) && F.every((f, jj) => f.type !== 'continuous' || Math.abs(zr[jj]) <= 1 + 1e-9)) { const v = dall(zr).overall; if (v > bd + 1e-12) { bd = v; best = zr; } }
    const z = best.slice(); let cur = dall(z).overall;
    for (let pass = 1; pass <= 30; pass++) {
      let imp = false;
      for (let f = 0; f < k; f++) {
        const grid = F[f].type === 'continuous' ? seq(101).map((i) => -1 + 0.02 * i) : seq(F[f].L).map((i) => i + 1);
        let bz = z[f], bv = cur;
        for (const g of grid) { const zz = z.slice(); zz[f] = g; const v = dall(zz).overall; if (v > bv + 1e-12) { bv = v; bz = g; } }
        if (bv > cur + 1e-12) { z[f] = bz; cur = bv; imp = true; }
      }
      if (!imp) break;
    }
    const fin_ = dall(z); const fin0 = dall(z0);
    const settingsOut = (zz) => F.map((fi, f) => ({ factor: fi.name, coded: zz[f], value: fi.type === 'continuous' ? (fi.lo + fi.hi) / 2 + zz[f] * (fi.hi - fi.lo) / 2 : fi.levels[zz[f] - 1] }));
    return {
      mode: 'analyze', n: Zall.length, p, factors: factorOut(F), terms: terms.map((t) => t.join('*')), columns: labels, parts: partsOut(dcols), responses: ynames, reports,
      desirability: { responses: specs, center: { settings: settingsOut(z0), predicted: fin0.pred, individual: fin0.d, overall: fin0.overall }, optimum: { settings: settingsOut(z), predicted: fin_.pred, individual: fin_.d, overall: fin_.overall } },
    };
  }

  function op(cols, args) {
    const mode = args.mode == null ? 'design' : String(args.mode);
    if (mode === 'design') return make(args);
    if (mode === 'evaluate') {
      let F, Z;
      if (args.design != null) { const d = make(args); F = makeFactors(args.factors); Z = d.coded.map((r) => r.slice()); }
      else { F = makeFactors(infer(cols, args)); Z = codes(F, cols).filter(completeRow); }
      if (Z.length < 2) throw new Error('the design needs at least 2 complete runs');
      return evaluate(F, Z, termsOf(F, args), args);
    }
    if (mode !== 'analyze') throw new Error(`unknown mode '${mode}'; use design, evaluate or analyze`);
    return analyze(cols, args);
  }
  R.ops.doe = op;
  R.algo = R.algo || {}; R.algo.pnt = pnt; R.algo.mulberry32 = rng;
})(typeof StemleafR !== 'undefined' ? StemleafR : window.StemleafR);
