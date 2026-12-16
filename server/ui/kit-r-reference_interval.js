/* Stemleaf: the Reference Interval op in JavaScript, for saved documents (html=true) with no server behind them.
   Matches server/r/op_reference_interval.R item by item; server/r/compare.mjs reference_interval proves it against R.
   Nonparametric percentiles by type-6 quantiles with rank-based binomial confidence intervals (log recurrence, no lgamma),
   normal-theory limits on the raw, log or Box-Cox scale (lambda by the profile likelihood on -2..2 by 0.1), Horn-style
   biweight limits with a seeded percentile bootstrap (mulberry32, written identically in R), Tukey fences and the
   Dixon-Reed one-third rule, a Harris-Boyd style partition test and the verification counts. */
(function (R) {
  'use strict';
  const { mean, sd, quantile6 } = R.stats;
  const { qnorm, qt, qchisq } = R.dist;

  const num = (v) => v.map((x) => (x == null ? null : typeof x === 'number' ? x : Number.isFinite(Number(x)) && String(x).trim() !== '' ? Number(x) : null));
  const chr = (v) => v.map((x) => (x == null ? null : String(x)));
  const sortNum = (a) => a.slice().sort((p, q) => p - q);
  const sortedUnique = (a) => [...new Set(a)].sort((p, q) => (p < q ? -1 : p > q ? 1 : 0));
  const fin = (v) => (v == null || Number.isNaN(v) ? null : v);

  // ---- seeded generator: mulberry32 (the same stream as ri_rng in the R op) ----
  function rng(seed) {
    let s = seed | 0;
    return () => { s |= 0; s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }

  function binomPmf(n, p) {
    const lp = new Array(n + 1); lp[0] = n * Math.log1p(-p);
    const step = Math.log(p) - Math.log1p(-p);
    for (let k = 0; k < n; k++) lp[k + 1] = lp[k] + Math.log((n - k) / (k + 1)) + step;
    return lp.map(Math.exp);
  }

  const tfApply = (x, tf) => (tf.kind === 'log' ? x.map(Math.log) : tf.kind === 'boxcox' ? (tf.lambda === 0 ? x.map(Math.log) : x.map((v) => (Math.pow(v, tf.lambda) - 1) / tf.lambda)) : x.slice());
  function tfInv(v, tf) {
    if (v == null || Number.isNaN(v)) return null;
    if (tf.kind === 'log') return Math.exp(v);
    if (tf.kind === 'boxcox') { if (tf.lambda === 0) return Math.exp(v); const t = tf.lambda * v + 1; return t > 0 ? Math.pow(t, 1 / tf.lambda) : null; }
    return v;
  }

  function boxcox(x) {
    const n = x.length; let slog = 0; for (const v of x) slog += Math.log(v);
    const lam = Array.from({ length: 41 }, (_, k) => (k - 20) / 10); const ll = lam.map(() => null);
    lam.forEach((l, k) => {
      const z = l === 0 ? x.map(Math.log) : x.map((v) => (Math.pow(v, l) - 1) / l); const m = mean(z);
      let v = 0; for (const q of z) v += (q - m) * (q - m); v /= n;
      if (v > 0) ll[k] = (-n / 2) * Math.log(v) + (l - 1) * slog;
    });
    let best = -1;
    for (let k = 0; k < lam.length; k++) if (ll[k] != null && (best < 0 || ll[k] > ll[best] + 1e-12)) best = k;
    if (best < 0) return null;
    const cut = ll[best] - qchisq(0.95, 1) / 2; let lo = null, hi = null;
    for (let k = 0; k < lam.length; k++) if (ll[k] != null && ll[k] >= cut) { if (lo == null) lo = lam[k]; hi = lam[k]; }
    return { lambda: lam[best], loglik: ll[best], ci_lower: lo, ci_upper: hi, grid: lam, profile: ll };
  }

  function biweight(z) {
    const n = z.length; const med = quantile6(sortNum(z), 0.5); const mad = quantile6(sortNum(z.map((v) => Math.abs(v - med))), 0.5);
    if (!(mad > 0)) return null;
    let m = med;
    for (let it = 0; it < 50; it++) {
      let sw = 0, swz = 0;
      for (let i = 0; i < n; i++) { const u = (z[i] - m) / (6 * mad); if (Math.abs(u) < 1) { const w = (1 - u * u) ** 2; sw += w; swz += w * z[i]; } }
      const mn = swz / sw; const done = Math.abs(mn - m) < 1e-10 * mad; m = mn; if (done) break;
    }
    let num2 = 0, den = 0;
    for (let i = 0; i < n; i++) { const u = (z[i] - m) / (9 * mad); if (Math.abs(u) < 1) { num2 += (z[i] - m) ** 2 * (1 - u * u) ** 4; den += (1 - u * u) * (1 - 5 * u * u); } }
    num2 *= n;
    if (!(Math.abs(den) > 0)) return null;
    return { center: m, scale: Math.sqrt(num2) / Math.abs(den), median: med, mad };
  }

  function nonparam(xs, n, pl, pu, ci) {
    const alpha = 1 - ci;
    const one = (p) => {
      const h = p * (n + 1); const est = quantile6(xs, p);
      const pm = binomPmf(n, p); const cum = []; let acc = 0; for (let k = 0; k <= n; k++) { acc += pm[k]; cum.push(acc); }
      const c = cum.slice(0, n); // c[j-1] = P(B <= j - 1)
      let l = 0; for (const v of c) if (v <= alpha / 2) l++;
      let u = null; for (let j = 0; j < n; j++) if (c[j] >= 1 - alpha / 2) { u = j + 1; break; }
      return { p, estimate: est, estimable: h >= 1 && h <= n, lower_ci: l >= 1 ? xs[l - 1] : null, upper_ci: u != null ? xs[u - 1] : null,
        lower_rank: l >= 1 ? l : null, upper_rank: u, coverage: l >= 1 && u != null ? c[u - 1] - c[l - 1] : null };
    };
    const need = Math.ceil(Math.log(alpha / 2) / Math.log(Math.max(1 - pl, pu)));
    return { lower: one(pl), upper: one(pu), n_needed_for_ci: need, ci_available: n >= need };
  }

  function report(x0, row0, level, nRows, a, tf) {
    const keep = x0.map((v) => v != null); const x = x0.filter((_, i) => keep[i]), row = row0.filter((_, i) => keep[i]); const n = x.length;
    const rep = { level, n_rows: nRows, n };
    if (n < 8) { rep.message = `needs at least 8 results (found ${n})`; return rep; }
    const alpha = 1 - a.ci_level, pl = (1 - a.central) / 2, pu = 1 - pl, zl = qnorm(pl), zu = qnorm(pu);
    const xs = sortNum(x); const z = tfApply(x, tf);
    rep.summary = { n, mean: mean(x), sd: sd(x), median: quantile6(xs, 0.5), min: xs[0], max: xs[n - 1] };
    const q1 = quantile6(xs, 0.25), q3 = quantile6(xs, 0.75), iqr = q3 - q1, lof = q1 - 1.5 * iqr, hif = q3 + 1.5 * iqr;
    const tk = x.map((v) => v < lof || v > hif);
    const rg = xs[n - 1] - xs[0], dlo = xs[1] - xs[0], dhi = xs[n - 1] - xs[n - 2];
    rep.outliers = {
      tukey: { q1, q3, iqr, lower_fence: lof, upper_fence: hif, n_flagged: tk.filter(Boolean).length, rows: row.filter((_, i) => tk[i]), values: x.filter((_, i) => tk[i]) },
      dixon_reed: { range: rg,
        low: { value: xs[0], gap: dlo, ratio: rg > 0 ? dlo / rg : null, flagged: rg > 0 && 3 * dlo >= rg },
        high: { value: xs[n - 1], gap: dhi, ratio: rg > 0 ? dhi / rg : null, flagged: rg > 0 && 3 * dhi >= rg } },
    };
    rep.nonparametric = nonparam(xs, n, pl, pu, a.ci_level);
    const m = mean(z), s = sd(z), tq = qt(1 - alpha / 2, n - 1);
    const plim = (zq) => { const e = m + zq * s, se = s * Math.sqrt(1 / n + (zq * zq) / (2 * (n - 1))); return { scale_estimate: e, estimate: tfInv(e, tf), ci_lower: tfInv(e - tq * se, tf), ci_upper: tfInv(e + tq * se, tf), std_error: se }; };
    let zmin = Infinity, zmax = -Infinity; for (const v of z) { if (v < zmin) zmin = v; if (v > zmax) zmax = v; }
    const sw = n >= 3 && n <= 5000 && zmax - zmin >= 1e-10 ? R.tests.shapiroWilk(z) : null;
    rep.parametric = { mean: m, sd: s, lower: plim(zl), upper: plim(zu), shapiro: sw ? { w: sw.w, p: sw.p } : null };
    const bw = biweight(z);
    if (!bw) rep.robust = { message: 'the biweight needs a MAD above 0 (more than half the values are identical)' };
    else {
      const el = bw.center + zl * bw.scale, eh = bw.center + zu * bw.scale;
      const rob = { center: bw.center, scale: bw.scale, mad: bw.mad, lower: { scale_estimate: el, estimate: tfInv(el, tf), ci_lower: null, ci_upper: null },
        upper: { scale_estimate: eh, estimate: tfInv(eh, tf), ci_lower: null, ci_upper: null }, boot_used: 0, boot_valid: 0 };
      const B = a.boot_used;
      if (B >= 50) {
        const r = rng(a.seed); const bl = [], bh = [];
        for (let b = 0; b < B; b++) {
          const zb = new Array(n); for (let i = 0; i < n; i++) zb[i] = z[Math.floor(r() * n)];
          const w = biweight(zb); if (w) { bl.push(w.center + zl * w.scale); bh.push(w.center + zu * w.scale); }
        }
        rob.boot_used = B; rob.boot_valid = bl.length;
        if (bl.length >= 20) {
          const sl = sortNum(bl), sh = sortNum(bh);
          rob.lower.ci_lower = tfInv(quantile6(sl, alpha / 2), tf); rob.lower.ci_upper = tfInv(quantile6(sl, 1 - alpha / 2), tf);
          rob.upper.ci_lower = tfInv(quantile6(sh, alpha / 2), tf); rob.upper.ci_upper = tfInv(quantile6(sh, 1 - alpha / 2), tf);
        }
      }
      rep.robust = rob;
    }
    if (a.verify_lower != null || a.verify_upper != null) {
      const both = a.verify_lower != null && a.verify_upper != null;
      const loOut = a.verify_lower == null ? 0 : x.filter((v) => v < a.verify_lower).length;
      const hiOut = a.verify_upper == null ? 0 : x.filter((v) => v > a.verify_upper).length;
      const k = loOut + hiOut; const pexp = both ? 1 - a.central : (1 - a.central) / 2;
      const pm = binomPmf(n, pexp); let ptail = 0; for (let j = k; j <= n; j++) ptail += pm[j];
      let rule = null; if (both && n === 20) rule = k <= 2 ? 'accept' : k <= 4 ? 'test 20 more' : 'reject';
      rep.verification = { lower: a.verify_lower, upper: a.verify_upper, n_below: loOut, n_above: hiOut, n_outside: k, expected_fraction: pexp, expected_outside: n * pexp, p_tail: ptail, rule };
    }
    rep.points = { x, z, row, tukey: tk.map((v) => (v ? 1 : 0)) };
    return rep;
  }

  function parseArgs(args) {
    const n1 = (v, d) => (v == null ? d : Number(v));
    const a = { central: n1(args.central, 0.95), ci_level: n1(args.ci_level, 0.9), transform: args.transform == null ? 'none' : String(args.transform), boot: Math.trunc(n1(args.boot, 200)), seed: n1(args.seed, 20261109),
      verify_lower: args.verify_lower == null ? null : Number(args.verify_lower), verify_upper: args.verify_upper == null ? null : Number(args.verify_upper) };
    if (!Number.isFinite(a.central) || a.central < 0.5 || a.central > 0.999) throw new Error('central must be between 0.5 and 0.999');
    if (!Number.isFinite(a.ci_level) || a.ci_level < 0.5 || a.ci_level > 0.999) throw new Error('ci_level must be between 0.5 and 0.999');
    if (!['none', 'log', 'boxcox'].includes(a.transform)) throw new Error('transform must be none, log or boxcox');
    if (Number.isNaN(a.boot) || !(a.boot === 0 || (a.boot >= 50 && a.boot <= 5000))) throw new Error('boot must be 0 or between 50 and 5000');
    if (!Number.isFinite(a.seed) || a.seed < 0 || a.seed > 4294967295 || a.seed !== Math.floor(a.seed)) throw new Error('seed must be an integer from 0 to 4294967295');
    if (a.verify_lower != null && !Number.isFinite(a.verify_lower)) throw new Error('verify_lower must be a number');
    if (a.verify_upper != null && !Number.isFinite(a.verify_upper)) throw new Error('verify_upper must be a number');
    if (a.verify_lower != null && a.verify_upper != null && a.verify_lower >= a.verify_upper) throw new Error('verify_lower must be below verify_upper');
    return a;
  }

  function partition(groups) {
    const pairs = [], flagged = []; const g = groups.filter((q) => q.z.length >= 2);
    for (let i = 0; i < g.length - 1; i++) for (let j = i + 1; j < g.length; j++) {
      const z1 = g[i].z, z2 = g[j].z, n1 = z1.length, n2 = z2.length; const s1 = sd(z1), s2 = sd(z2); const se = Math.sqrt((s1 * s1) / n1 + (s2 * s2) / n2);
      const zz = se > 0 ? (mean(z1) - mean(z2)) / se : null; const zstar = 3 * Math.sqrt((n1 + n2) / 2 / 120);
      const ratio = Math.min(s1, s2) > 0 ? Math.max(s1, s2) / Math.min(s1, s2) : null;
      const fz = zz != null && Math.abs(zz) > zstar, fr = ratio != null && ratio >= 1.5;
      pairs.push({ a: g[i].level, b: g[j].level, n_a: n1, n_b: n2, mean_a: mean(z1), mean_b: mean(z2), sd_a: s1, sd_b: s2, z: zz, z_critical: zstar, sd_ratio: ratio, flag_z: fz, flag_sd: fr, partition: fz || fr });
      if (fz || fr) flagged.push(`${g[i].level} and ${g[j].level}`);
    }
    return { pairs, any_partition: flagged.length > 0, flagged, small_groups: groups.filter((q) => q.z.length < 40).map((q) => q.level) };
  }

  R.ops.reference_interval = (cols, args) => {
    const a = parseArgs(args); const yn = args.y; const by = args.by == null || args.by === '' ? null : args.by;
    const x = num(cols[yn]); const row = x.map((_, i) => i); const g = by == null ? null : chr(cols[by]);
    const nn = x.filter((v) => v != null).length;
    if (nn < 8) throw new Error(`needs at least 8 results (found ${nn})`);
    if (a.transform !== 'none') { const bad = x.filter((v) => v != null && v <= 0).length; if (bad) throw new Error(`transform ${a.transform} needs every value above 0 (found ${bad} at or below 0)`); }
    const tf = { kind: a.transform, lambda: null }; let bc = null;
    if (a.transform === 'boxcox') { bc = boxcox(x.filter((v) => v != null)); if (!bc) throw new Error('the Box-Cox profile is undefined (the values are constant)'); tf.lambda = bc.lambda; }
    const cap = 100000; const bu = a.boot === 0 ? 0 : Math.min(a.boot, Math.floor(cap / nn)); a.boot_used = bu;
    const notes = [];
    if (a.boot > 0 && bu < 50) { notes.push('too many results for the bootstrap cap: robust limits are given without bootstrap intervals'); a.boot_used = 0; }
    else if (a.boot > 0 && bu < a.boot) notes.push(`bootstrap replicates lowered from ${a.boot} to ${bu} (cap of 100000 draws per report)`);
    const reports = [report(x, row, null, x.length, a, tf)];
    let levelsBy = null;
    if (by != null) {
      levelsBy = sortedUnique(g.filter((v) => v != null && v !== ''));
      if (!levelsBy.length) throw new Error(`'${by}' has no non-missing levels`);
      if (levelsBy.length > 6) throw new Error(`'${by}' has more than 6 levels; pick a column with fewer`);
      for (const lv of levelsBy) { const sel = g.map((v) => v != null && v === lv); const f = (arr) => arr.filter((_, i) => sel[i]); reports.push(report(f(x), f(row), lv, sel.filter(Boolean).length, a, tf)); }
    }
    if (reports[0].message != null) throw new Error(reports[0].message);
    let part = null;
    if (by != null && levelsBy.length >= 2) part = partition(levelsBy.map((lv) => { const sel = g.map((v, i) => v != null && v === lv && x[i] != null); return { level: lv, z: tfApply(x.filter((_, i) => sel[i]), tf) }; }));
    return { kind: 'reference_interval', y: yn, by, central: a.central, ci_level: a.ci_level, transform: a.transform, lambda: tf.lambda,
      boxcox: bc ? { lambda: bc.lambda, ci_lower: bc.ci_lower, ci_upper: bc.ci_upper, grid: bc.grid, profile: bc.profile } : null,
      boot: a.boot, boot_used: a.boot_used, seed: a.seed, notes, reports, partition: part, n: reports[0].n };
  };
})(typeof StemleafR !== 'undefined' ? StemleafR : window.StemleafR);
