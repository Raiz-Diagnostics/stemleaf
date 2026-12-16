// Cases for op reference_interval in ui/kit-r-reference_interval.js against r/op_reference_interval.R: nonparametric
// percentiles with rank confidence intervals, normal-theory limits on the raw, log and Box-Cox scales, the seeded
// biweight bootstrap, Tukey and Dixon-Reed flags, the partition test and the verification counts.
// The `base` checks hold the numbers against base R's own functions (quantile(type = 6), qbinom-free rank search,
// mean + qnorm sd, shapiro.test), not just the port against the op.
import { normals, rng } from '../compare-lib.mjs';

export const cases = [];
const add = (label, columns, args, base = BASE) => cases.push({ label, op: 'reference_interval', columns, args, ...(base ? { base } : {}) });
const sizes = (n, seed, m, s) => normals(n, seed, m, s);
const lognorm = (n, seed, mu, sg) => normals(n, seed, mu, sg).map(Math.exp);
const round = (a, d = 2) => a.map((v) => Number(v.toFixed(d)));
const A = { y: 'y' };

const g120 = round(sizes(120, 11, 50, 8));
const g240 = round(sizes(240, 12, 100, 15));
const g60 = round(sizes(60, 13, 5, 1));
const g20 = round(sizes(20, 14, 10, 2));
const g500 = round(sizes(500, 15, 30, 4));
const sk120 = round(lognorm(120, 16, 3, 0.4));
const sk300 = round(lognorm(300, 17, 2.5, 0.5), 3);
const sk40 = round(lognorm(40, 18, 1, 0.6), 3);
const withOut = round(sizes(100, 19, 20, 2).concat([40, 3.5]));
const ties = Array.from({ length: 80 }, (_, i) => 10 + (i % 7));
const group = (n, a, b) => Array.from({ length: n }, (_, i) => (i % 2 === 0 ? a : b));

// base R's own numbers for the overall report: quantile(type = 6), the rank search with pbinom, mean + qnorm sd on the
// analysis scale, shapiro.test, MASS::boxcox for lambda when MASS is installed, and the exact binomial tail
const close = (p, q, t = 1e-9) => (p == null && (q == null || Number.isNaN(q))) || (typeof p === 'number' && typeof q === 'number' && Math.abs(p - q) <= t * Math.max(1, Math.abs(p), Math.abs(q)));
const BASE = {
  op: 'reference_interval_base_reference',
  check(r, b) {
    const rep = r.reports[0], np = rep.nonparametric; const bad = [];
    for (const s of ['lower', 'upper']) {
      if (!close(np[s].estimate, b[s].estimate)) bad.push(`${s} percentile ${np[s].estimate} vs quantile() ${b[s].estimate}`);
      if ((np[s].lower_rank ?? null) !== (b[s].lower_rank ?? null) || (np[s].upper_rank ?? null) !== (b[s].upper_rank ?? null)) bad.push(`${s} ranks ${np[s].lower_rank},${np[s].upper_rank} vs pbinom ${b[s].lower_rank ?? null},${b[s].upper_rank ?? null}`);
    }
    if (r.transform === 'boxcox' && b.lambda != null && !close(r.lambda, b.lambda, 1e-9)) bad.push(`lambda ${r.lambda} vs MASS::boxcox ${b.lambda}`);
    if (b.param_lower != null && rep.parametric) {
      if (!close(rep.parametric.lower.estimate, b.param_lower)) bad.push(`parametric lower ${rep.parametric.lower.estimate} vs ${b.param_lower}`);
      if (!close(rep.parametric.upper.estimate, b.param_upper)) bad.push(`parametric upper ${rep.parametric.upper.estimate} vs ${b.param_upper}`);
    }
    if (b.shapiro_p != null && !close(rep.parametric?.shapiro?.p, b.shapiro_p, 1e-6)) bad.push(`Shapiro p ${rep.parametric?.shapiro?.p} vs ${b.shapiro_p}`);
    if (b.n_outside != null && (rep.verification.n_outside !== b.n_outside || !close(rep.verification.p_tail, b.p_tail, 1e-8))) bad.push(`verification ${rep.verification.n_outside}, p ${rep.verification.p_tail} vs pbinom ${b.n_outside}, ${b.p_tail}`);
    return bad.join('; ');
  },
};

add('normal 120, defaults', { y: g120 }, { ...A });
add('normal 240, defaults', { y: g240 }, { ...A });
add('normal 60, defaults: rank intervals not available', { y: g60 }, { ...A });
add('normal 20, boot 50', { y: g20 }, { ...A, boot: 50 });
add('normal 500, bootstrap capped by draws (500 x 500 is more than the cap)', { y: g500 }, { ...A });
add('normal 500, bootstrap off', { y: g500 }, { ...A, boot: 0 });
add('skewed 120 on the raw scale', { y: sk120 }, { ...A });
add('skewed 120, log transform', { y: sk120 }, { ...A, transform: 'log' });
add('skewed 120, Box-Cox transform', { y: sk120 }, { ...A, transform: 'boxcox' });
add('skewed 300, Box-Cox transform, boot 200', { y: sk300 }, { ...A, transform: 'boxcox', boot: 200 });
add('skewed 300, log transform, central 0.90', { y: sk300 }, { ...A, transform: 'log', central: 0.9, boot: 100 });
add('skewed 40, Box-Cox, ci_level 0.95', { y: sk40 }, { ...A, transform: 'boxcox', ci_level: 0.95 });
add('central 0.99 and ci_level 0.80', { y: g240 }, { ...A, central: 0.99, ci_level: 0.8, boot: 100 });
add('central 0.80, ci_level 0.99', { y: g240 }, { ...A, central: 0.8, ci_level: 0.99, boot: 100 });
add('another seed gives another bootstrap', { y: g120 }, { ...A, seed: 7 });
add('seed 0', { y: g120 }, { ...A, seed: 0 });
add('seed at the top of the range', { y: g120 }, { ...A, seed: 4294967295, boot: 60 });
add('boot 5000 on 60 results', { y: g60 }, { ...A, boot: 5000 });
add('outliers: Tukey and Dixon-Reed flag a high and a low value', { y: withOut }, { ...A });
add('outliers with the log transform', { y: withOut.map((v) => Math.abs(v) + 1) }, { ...A, transform: 'log', boot: 100 });
add('ties everywhere (7 distinct values)', { y: ties }, { ...A, boot: 100 });
add('more than half the values identical: biweight undefined', { y: Array.from({ length: 30 }, (_, i) => (i < 20 ? 5 : 5 + i)) }, { ...A });
add('constant column needs a different message', { y: Array.from({ length: 20 }, () => 4) }, { ...A, boot: 0 });
add('eight results (the minimum)', { y: [4.1, 4.5, 4.9, 5.2, 5.3, 5.8, 6.1, 6.4] }, { ...A });
add('missing values are dropped', { y: g120.map((v, i) => (i % 11 === 3 ? null : v)) }, { ...A, boot: 100 });
add('values stored as text', { y: g60.map(String) }, { ...A, boot: 50 });
add('by a two-level column, similar groups: no partition', { y: g240, g: group(240, 'A', 'B') }, { ...A, by: 'g', boot: 50 });
const sexy = group(240, 'F', 'M'); const shifted = g240.map((v, i) => (i % 2 === 0 ? v : v + 20));
add('by a two-level column, shifted means: partition', { y: shifted, g: sexy }, { ...A, by: 'g', boot: 50 });
const wide = g240.map((v, i) => (i % 2 === 0 ? 100 + (v - 100) * 2 : v));
add('by a two-level column, unequal spread: SD ratio flag', { y: wide, g: sexy }, { ...A, by: 'g', boot: 50 });
const three = Array.from({ length: 240 }, (_, i) => ['lo', 'mid', 'hi'][i % 3]);
add('by a three-level column: three pairs', { y: g240.map((v, i) => v + (i % 3) * 6), g: three }, { ...A, by: 'g', boot: 50 });
add('by with a small group (under 40) and a log transform', { y: sk300.slice(0, 100), g: Array.from({ length: 100 }, (_, i) => (i < 20 ? 'few' : 'many')) }, { ...A, by: 'g', transform: 'log', boot: 50 });
add('by with a missing level value', { y: g240, g: group(240, 'A', 'B').map((v, i) => (i % 13 === 0 ? null : v)) }, { ...A, by: 'g', boot: 50 });
add('by a group with fewer than 8 results is a message, not an error', { y: g60, g: g60.map((_, i) => (i < 5 ? 'tiny' : 'big')) }, { ...A, by: 'g', boot: 50 });
// verification
add('verify against a claimed interval, 20 results, 0 outside', { y: g20 }, { ...A, boot: 0, verify_lower: 4, verify_upper: 16 });
add('verify, 20 results, 2 outside: accept', { y: g20 }, { ...A, boot: 0, verify_lower: Math.min(...g20) + 0.01, verify_upper: Math.max(...g20) - 0.01 });
add('verify, 20 results, 3 or 4 outside: test 20 more', { y: g20 }, { ...A, boot: 0, verify_lower: 9, verify_upper: 11 });
add('verify, 20 results, many outside: reject', { y: g20 }, { ...A, boot: 0, verify_lower: 10.5, verify_upper: 10.7 });
add('verify, only a lower limit', { y: g120 }, { ...A, boot: 0, verify_lower: 36 });
add('verify, only an upper limit, 240 results', { y: g240 }, { ...A, boot: 0, verify_upper: 130 });
add('verify within groups', { y: g240, g: group(240, 'A', 'B') }, { ...A, by: 'g', boot: 0, verify_lower: 70, verify_upper: 130 });
// the transform guard
cases.push({ label: 'log transform with a zero errors the same way', op: 'reference_interval', columns: { y: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] }, args: { ...A, transform: 'log' } });
cases.push({ label: 'Box-Cox with a negative value errors the same way', op: 'reference_interval', columns: { y: [-1, 1, 2, 3, 4, 5, 6, 7, 8, 9] }, args: { ...A, transform: 'boxcox' } });
cases.push({ label: 'seven results errors the same way', op: 'reference_interval', columns: { y: [1, 2, 3, 4, 5, 6, 7] }, args: { ...A } });
cases.push({ label: 'bad central errors the same way', op: 'reference_interval', columns: { y: g60 }, args: { ...A, central: 0.2 } });
cases.push({ label: 'bad boot errors the same way', op: 'reference_interval', columns: { y: g60 }, args: { ...A, boot: 10 } });
cases.push({ label: 'verify limits in the wrong order error the same way', op: 'reference_interval', columns: { y: g60 }, args: { ...A, verify_lower: 9, verify_upper: 3 } });
void rng;
