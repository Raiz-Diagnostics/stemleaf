import { z } from 'zod';

const MAX_LEVELS = 6;
const sig = (v, d = 4) => (v == null || Number.isNaN(v) ? 'NA' : Number(Number(v).toPrecision(d)).toString());
const pTxt = (p) => (p == null ? 'NA' : p < 0.0001 ? '<.0001' : p.toFixed(4));
const ci = (lo, hi) => (lo == null || hi == null ? 'no interval' : `${sig(lo)} to ${sig(hi)}`);

// One report's lines for the model.
function reportText(r, sc) {
  const where = r.level != null ? ` [${sc.by} = ${r.level}]` : '';
  const head = `${sc.y}${where}`;
  if (r.message) return `${head}: ${r.message}.`;
  const lvl = sig(100 * sc.ci_level, 3), cen = sig(100 * sc.central, 4);
  const lo = sig(100 * (1 - sc.central) / 2, 3), hi = sig(100 * (1 + sc.central) / 2, 3);
  const parts = [`${head}: n ${r.n}, mean ${sig(r.summary.mean)}, SD ${sig(r.summary.sd)}, median ${sig(r.summary.median)}, range ${sig(r.summary.min)} to ${sig(r.summary.max)}.`];
  const np = r.nonparametric;
  parts.push(`Nonparametric (${lo}th and ${hi}th percentiles, (n+1)p rule): ${sig(np.lower.estimate)} (${lvl}% rank interval ${ci(np.lower.lower_ci, np.lower.upper_ci)}) to ${sig(np.upper.estimate)} (${ci(np.upper.lower_ci, np.upper.upper_ci)}).`
    + (np.ci_available ? '' : ` n is below the ${np.n_needed_for_ci} that both rank intervals need, so one or both are missing; ${r.n < 120 ? 'the nonparametric limits are only a rough guide at this n' : ''}`.trimEnd() + '.'));
  const tf = sc.transform === 'none' ? 'raw scale' : sc.transform === 'log' ? 'log scale' : `Box-Cox scale, lambda ${sig(sc.lambda, 3)}`;
  const p = r.parametric;
  parts.push(`Parametric (${tf}): ${sig(p.lower.estimate)} (${ci(p.lower.ci_lower, p.lower.ci_upper)}) to ${sig(p.upper.estimate)} (${ci(p.upper.ci_lower, p.upper.ci_upper)})${p.shapiro ? `; Shapiro-Wilk on that scale W ${sig(p.shapiro.w)}, p ${pTxt(p.shapiro.p)}` : ''}.`);
  const b = r.robust;
  if (b.message) parts.push(`Robust (biweight): ${b.message}.`);
  else parts.push(`Robust (biweight, ${tf}): ${sig(b.lower.estimate)} (${ci(b.lower.ci_lower, b.lower.ci_upper)}) to ${sig(b.upper.estimate)} (${ci(b.upper.ci_lower, b.upper.ci_upper)})${b.boot_used ? `, bootstrap ${b.boot_used} resamples (${b.boot_valid} usable), seed ${sc.seed}` : ', no bootstrap interval'}.`);
  const o = r.outliers, t = o.tukey, d = o.dixon_reed;
  const dr = [d.low.flagged ? `low ${sig(d.low.value)} (gap/range ${sig(d.low.ratio, 3)})` : null, d.high.flagged ? `high ${sig(d.high.value)} (gap/range ${sig(d.high.ratio, 3)})` : null].filter(Boolean);
  parts.push(`Outliers (flagged, not removed): Tukey fences ${sig(t.lower_fence)} to ${sig(t.upper_fence)} flag ${t.n_flagged}${t.n_flagged ? ` (${t.values.map((v) => sig(v)).join(', ')})` : ''}; Dixon-Reed one-third rule ${dr.length ? `flags ${dr.join(' and ')}` : 'flags none'}.`);
  const v = r.verification;
  if (v) parts.push(`Verification against ${v.lower != null ? sig(v.lower) : '(no lower limit)'} to ${v.upper != null ? sig(v.upper) : '(no upper limit)'}: ${v.n_outside} of ${r.n} outside (${v.n_below} below, ${v.n_above} above), ${sig(v.expected_outside, 3)} expected at ${sig(100 * v.expected_fraction, 3)}%; exact binomial tail P(at least ${v.n_outside}) ${pTxt(v.p_tail)}${v.rule ? `; the 20-result rule (accept at 2 or fewer outside, test 20 more at 3 or 4, reject at 5 or more) says: ${v.rule}` : r.n === 20 ? '' : '; the 20-result rule needs exactly 20 results and both limits'}.`);
  return parts.join(' ');
}

function partitionText(pt) {
  if (!pt) return '';
  if (!pt.pairs.length) return 'Partition: fewer than two groups with two or more results, nothing to compare.';
  const rows = pt.pairs.map((q) => `${q.a} vs ${q.b}: z ${sig(q.z, 3)} (critical ${sig(q.z_critical, 3)}), SD ratio ${sig(q.sd_ratio, 3)}${q.partition ? ', partition suggested' : ''}`).join('; ');
  const rec = pt.any_partition ? `Recommendation: separate intervals for ${pt.flagged.join('; ')}.` : 'Recommendation: one combined interval; no pair reaches the z or SD-ratio criterion.';
  const small = pt.small_groups.length ? ` Groups under 40 results (${pt.small_groups.join(', ')}) give unstable intervals.` : '';
  return `Partition (Harris-Boyd style z and SD ratio, analysis scale): ${rows}. ${rec}${small}`;
}

export default {
  name: 'reference_interval',
  title: 'Reference Interval',
  description: 'Establishes or verifies a reference interval from results of healthy subjects. Pass `y` (the measurement, continuous); `by` (nominal, at most 6 levels) adds one report per group and a partition test. ' +
    'Methods, all computed and shown side by side. Nonparametric: the lower and upper percentiles (default 2.5th and 97.5th, `central` 0.95) by the (n+1)p rule (Hyndman and Fan 1996 type 6), each with a rank-based confidence interval (default 90%, `ci_level`) from the binomial distribution; ' +
    'the interval ends need roughly 119 results or more at 2.5 and 97.5 percent, and the report says so when n is too small. ' +
    'Parametric: mean plus and minus z SD on the raw scale, after a log transform, or after a Box-Cox transform (`transform`: none, log, boxcox; lambda by profile likelihood on the grid -2 to 2 in steps of 0.1), with approximate confidence intervals for each limit (large-sample variance of mean + z SD, t quantile) back-transformed to the raw scale, and a Shapiro-Wilk test on the analysis scale. ' +
    'Robust: Tukey biweight location (c = 6) and midvariance scale (c = 9) in the manner of Horn, Pesce and Copeland (1998), with percentile bootstrap intervals (`boot` resamples, default 200; seeded by `seed`, so a rerun gives the same numbers); the biweight constants are the common defaults and may differ from the published ones, so these are not claimed to reproduce the paper. ' +
    'Outliers are flagged and never removed: Tukey fences (1.5 IQR) and the Dixon-Reed one-third rule (Reed, Henry and Mason 1971); exclude rows in the Rows panel to remove them. ' +
    'Partition: Harris and Boyd (1990) style z between each pair of groups with the critical value 3 sqrt(mean n / 120) and the SD ratio against 1.5, with a recommendation. ' +
    'Verification: `verify_lower` and `verify_upper` give an existing interval; the tool counts results outside it, the expected count, the exact binomial tail, and for exactly 20 results the common accept (2 or fewer outside), test 20 more (3 or 4), reject (5 or more) rule. ' +
    'Sources: Horn PS, Pesce AJ, Copeland BE (1998) Clin Chem 44(3): 622-631 (checked in PubMed, PMID 9510871); Harris EK, Boyd JC (1990) Clin Chem 36(2): 265-270 (PMID 2302771); Reed AH, Henry RJ, Mason WB (1971) Clin Chem 17(4): 275-284 (PMID 5552364); ' +
    'Box GEP, Cox DR (1964) J R Stat Soc B 26(2): 211-243; Hyndman RJ, Fan Y (1996) Am Stat 50(4): 361-365; Tukey JW (1977) Exploratory Data Analysis, Addison-Wesley; Efron B (1979) Ann Stat 7(1): 1-26; ' +
    'Beers TC, Flynn K, Gebhardt K (1990) Astron J 100: 32-46, the usual source for the biweight midvariance (the paper exists with these details; its text was not read); CLSI C28-A3 (2008, now catalogued as EP28-A3c) for the 120-result and 20-result ideas [UNVERIFIED: the guideline text was not read]. The checks confirm that the papers exist with these details (docs/citations.md), not that this implementation reproduces them. ' +
    'Plots: histogram with the limits and their intervals, normal quantile plot on the analysis scale. This is not a claim of compliance with any guideline (CLSI C28-A3 is the usual reference for the 120-result and 20-result ideas); thresholds are yours to judge. Call after load_table.',
  ext: '.slri',
  mime: 'application/x-stemleaf-reference-interval',
  ui: 'reference_interval.html',
  promptHint: 'Open a reference interval with the reference_interval tool (dataset="ds_1", y="alt", by="sex", transform="boxcox", filename="reference_interval"); add verify_lower and verify_upper to check an existing interval.',
  contextNumbers: ['n', 'lower_limit', 'upper_limit'],
  // check-standalone.mjs: its own table (120 results) and the filter for the in-document rerun
  standalone: {
    args: { y: 'value', boot: 50 },
    csv: ['value'].concat(Array.from({ length: 120 }, (_, i) => (40 + ((i * 37) % 120) / 4).toFixed(2))).join('\n'),
    filter: [{ column: 'value', min: 45 }],
    n: (sc) => sc.n,
  },
  input: {
    y: z.string().max(80).optional().describe('The measurement: a continuous column of healthy-subject results'),
    by: z.string().max(80).optional().describe('Nominal column with at most 6 levels (for example sex or age group): one report per level and the partition test'),
    central: z.number().min(0.5).max(0.999).optional().describe('Central fraction the interval covers (default 0.95: the 2.5th to 97.5th percentiles)'),
    ci_level: z.number().min(0.5).max(0.999).optional().describe('Confidence level of the intervals around each limit (default 0.90)'),
    transform: z.enum(['none', 'log', 'boxcox']).optional().describe('Analysis scale for the parametric and robust methods (default none); log and boxcox need every value above 0'),
    boot: z.number().int().min(0).max(5000).optional().describe('Bootstrap resamples for the robust limits: 0 for none, otherwise 50 to 5000 (default 200); lowered automatically when n x boot exceeds 100000 per report'),
    seed: z.number().int().min(0).max(4294967295).optional().describe('Seed of the bootstrap generator (default 20261109)'),
    verify_lower: z.number().optional().describe('Lower limit of an existing interval to verify the results against'),
    verify_upper: z.number().optional().describe('Upper limit of an existing interval to verify the results against'),
  },
  async run(spec, ctx) {
    const { ds } = ctx;
    const meta = (n) => {
      const m = ds.meta.find((c) => c.name === n);
      if (!m) throw new Error(`unknown column '${n}'; columns are: ${ds.names.join(', ')}`);
      return m;
    };
    if (!spec.y) throw new Error('y (the measurement column) is required');
    if (meta(spec.y).type !== 'continuous') throw new Error(`'${spec.y}' is nominal; Reference Interval needs a continuous column for y`);
    const by = spec.by || null;
    if (by) {
      meta(by);
      if (by === spec.y) throw new Error('the by column must differ from y');
      const levels = new Set(ds.columns[by].filter((v) => v != null && v !== '')).size;
      if (levels > MAX_LEVELS) throw new Error(`'${by}' has more than ${MAX_LEVELS} distinct levels; pick a column with fewer levels`);
      if (levels < 1) throw new Error(`'${by}' has no non-missing values`);
    }
    const args = { y: spec.y, by, central: spec.central ?? 0.95, ci_level: spec.ci_level ?? 0.9, transform: spec.transform ?? 'none', boot: spec.boot ?? 200, seed: spec.seed ?? 20261109 };
    if (spec.verify_lower != null) args.verify_lower = spec.verify_lower;
    if (spec.verify_upper != null) args.verify_upper = spec.verify_upper;
    const r = await ctx.runR('reference_interval', ctx.columnsOf(ds, [...new Set([spec.y, ...(by ? [by] : [])])]), args);
    if (r.error) throw new Error(r.error);
    const g = r.reports[0];
    let text = `Reference interval for ${spec.y}${by ? ` by ${by}` : ''} (${sig(100 * r.central, 4)}% central interval, ${sig(100 * r.ci_level, 3)}% confidence). ${r.reports.map((rep) => reportText(rep, r)).join(' ')}`;
    if (r.partition) text += ` ${partitionText(r.partition)}`;
    if (r.notes?.length) text += ` Note: ${r.notes.join('; ')}.`;
    if (ds.filtered) text += ` Data Filter: ${ds.nrow} of ${ds.nrow_total} rows used.`;
    const out = { ...r, columns: ds.meta.map((m) => ({ name: m.name, type: m.type })), lower_limit: g.nonparametric.lower.estimate, upper_limit: g.nonparametric.upper.estimate };
    return { text, structuredContent: out };
  },
  async checks(call, ctx) {
    const out = [];
    const txt = (r) => r.content?.[0]?.text ?? '';
    const close = (a, b, tol = 1e-9) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b));
    // a table with the data known exactly: loaded straight into the same server
    const url = process.argv.find((a) => /^https?:\/\//.test(a)) ?? 'http://127.0.0.1:3030/mcp';
    let rid = 0;
    const rpc = async (method, params) => {
      const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++rid, method, params }) });
      const body = await res.text();
      const line = body.split('\n').map((l) => l.replace(/^data: /, '').trim()).filter((l) => l.startsWith('{')).pop();
      return JSON.parse(line).result;
    };
    const load = async (name, columns) => {
      const names = Object.keys(columns); const n = columns[names[0]].length;
      const csv = [names.join(','), ...Array.from({ length: n }, (_, i) => names.map((c) => columns[c][i] ?? '').join(','))].join('\n');
      const r = await rpc('tools/call', { name: 'load_table', arguments: { content: csv, name } });
      return r.structuredContent.id;
    };
    let seed = 20261109; const u = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
    const gauss = () => { let s = 0; for (let i = 0; i < 12; i++) s += u(); return s - 6; };
    // 1 to 150 as results: the percentiles by the (n+1)p rule are exact
    const ramp = Array.from({ length: 150 }, (_, i) => i + 1);
    const idRamp = await load('ri ramp', { v: ramp });
    const rr = await call({ dataset: idRamp, filename: 'chk_ri', y: 'v', boot: 0 });
    const sc = rr.structuredContent, g = sc?.reports?.[0];
    // (n+1) p = 151 x 0.025 = 3.775 and 151 x 0.975 = 147.225
    out.push({ label: 'reference_interval of 1..150 gives the 2.5th and 97.5th percentiles 3.775 and 147.225 by the (n+1)p rule', ok: !rr.isError && close(g?.nonparametric.lower.estimate, 3.775) && close(g?.nonparametric.upper.estimate, 147.225), detail: `${g?.nonparametric?.lower?.estimate}, ${g?.nonparametric?.upper?.estimate}` });
    // ranks: n 150, p 0.025, alpha/2 0.05: P(B <= l - 1) <= 0.05 and P(B <= u - 1) >= 0.95, checked by an independent sum here
    const pm = (n, p) => { const o = []; let lp = n * Math.log1p(-p); for (let k = 0; k <= n; k++) { o.push(Math.exp(lp)); lp += Math.log((n - k) / (k + 1)) + Math.log(p) - Math.log1p(-p); } return o; };
    const cum = (n, p) => { let a = 0; return pm(n, p).map((v) => (a += v)); };
    const cs = cum(150, 0.025); let l = 0; for (let j = 1; j <= 150; j++) if (cs[j - 1] <= 0.05) l = j; let uu = null; for (let j = 1; j <= 150; j++) if (cs[j - 1] >= 0.95) { uu = j; break; }
    out.push({ label: 'reference_interval rank confidence interval of the lower percentile equals the binomial ranks computed here, and on 1..150 the ranks are the values', ok: g?.nonparametric.lower.lower_rank === l && g?.nonparametric.lower.upper_rank === uu && g?.nonparametric.lower.lower_ci === l && g?.nonparametric.lower.upper_ci === uu, detail: `ranks ${g?.nonparametric?.lower?.lower_rank},${g?.nonparametric?.lower?.upper_rank} expected ${l},${uu}` });
    out.push({ label: 'reference_interval says when n is too small for the rank intervals (n 60 has no lower end) and gives the n that is needed', ok: await (async () => { const r = await call({ dataset: idRamp, filename: 'chk_ri', y: 'v', boot: 0, filter: [{ rows: Array.from({ length: 60 }, (_, i) => i) }] }); const s = r.structuredContent?.reports?.[0]?.nonparametric; return !r.isError && s?.ci_available === false && s.lower.lower_ci == null && s.n_needed_for_ci === 119 && /too small|below the 119/.test(txt(r)); })() });
    // parametric on a normal sample: mean + 1.959964 sd from the raw numbers
    const sample = Array.from({ length: 200 }, () => +(50 + 6 * gauss()).toFixed(3));
    const idNorm = await load('ri normal', { v: sample });
    const rn = await call({ dataset: idNorm, filename: 'chk_ri', y: 'v', boot: 100 });
    const gn = rn.structuredContent?.reports?.[0];
    const mean = sample.reduce((a, b) => a + b, 0) / sample.length; const sd = Math.sqrt(sample.reduce((a, b) => a + (b - mean) ** 2, 0) / (sample.length - 1));
    out.push({ label: 'reference_interval parametric limits equal mean -/+ 1.959964 SD from the raw numbers, and the robust limits are close for clean normal data', ok: close(gn?.parametric.lower.estimate, mean - 1.959963984540054 * sd, 1e-8) && close(gn?.parametric.upper.estimate, mean + 1.959963984540054 * sd, 1e-8) && Math.abs(gn.robust.upper.estimate - gn.parametric.upper.estimate) < 0.1 * sd, detail: `${gn?.parametric?.upper?.estimate} vs robust ${gn?.robust?.upper?.estimate}` });
    // seeded: same seed same bootstrap, another seed another
    const r1 = await call({ dataset: idNorm, filename: 'chk_ri', y: 'v', boot: 100, seed: 5 }), r2 = await call({ dataset: idNorm, filename: 'chk_ri', y: 'v', boot: 100, seed: 5 }), r3 = await call({ dataset: idNorm, filename: 'chk_ri', y: 'v', boot: 100, seed: 6 });
    const b1 = r1.structuredContent?.reports?.[0].robust.upper, b2 = r2.structuredContent?.reports?.[0].robust.upper, b3 = r3.structuredContent?.reports?.[0].robust.upper;
    out.push({ label: 'reference_interval bootstrap is seeded: the same seed repeats the interval exactly, another seed changes it, the point estimate does not move', ok: b1?.ci_lower === b2?.ci_lower && b1?.ci_upper === b2?.ci_upper && b1?.ci_lower !== b3?.ci_lower && b1?.estimate === b3?.estimate, detail: `${b1?.ci_lower} ${b2?.ci_lower} ${b3?.ci_lower}` });
    // skewed data: log transform gives geometric-mean-based limits, Box-Cox picks a lambda near 0 for log-normal data
    const skew = Array.from({ length: 160 }, () => +Math.exp(2.5 + 0.5 * gauss()).toFixed(3));
    const idSk = await load('ri skew', { v: skew });
    const rl = await call({ dataset: idSk, filename: 'chk_ri', y: 'v', boot: 0, transform: 'log' });
    const lg = skew.map(Math.log); const lm = lg.reduce((a, b) => a + b, 0) / lg.length; const ls = Math.sqrt(lg.reduce((a, b) => a + (b - lm) ** 2, 0) / (lg.length - 1));
    const gl = rl.structuredContent?.reports?.[0];
    out.push({ label: 'reference_interval log transform limits equal exp(mean log -/+ 1.959964 SD log) and are asymmetric on the raw scale', ok: close(gl?.parametric.lower.estimate, Math.exp(lm - 1.959963984540054 * ls), 1e-8) && close(gl?.parametric.upper.estimate, Math.exp(lm + 1.959963984540054 * ls), 1e-8) && /log scale/.test(txt(rl)) });
    const rb = await call({ dataset: idSk, filename: 'chk_ri', y: 'v', boot: 0, transform: 'boxcox' });
    out.push({ label: 'reference_interval Box-Cox lambda for log-normal data is near 0 and the grid is -2 to 2', ok: !rb.isError && Math.abs(rb.structuredContent?.lambda) <= 0.5 && rb.structuredContent?.boxcox?.grid?.length === 41 && /Box-Cox scale, lambda/.test(txt(rb)), detail: `lambda ${rb.structuredContent?.lambda}` });
    const rz = await load('ri zero', { v: [0, ...skew.slice(0, 30)] });
    const rzr = await call({ dataset: rz, filename: 'chk_ri', y: 'v', transform: 'log' });
    out.push({ label: 'reference_interval log transform with a value of 0 errors and says every value must be above 0', ok: rzr.isError === true && /above 0/.test(txt(rzr)) });
    // outliers flagged, not removed
    const withOut = [...sample.slice(0, 100), 120, 5];
    const idOut = await load('ri outliers', { v: withOut });
    const ro = await call({ dataset: idOut, filename: 'chk_ri', y: 'v', boot: 0 });
    const go = ro.structuredContent?.reports?.[0];
    out.push({ label: 'reference_interval flags a high and a low planted value with Tukey and Dixon-Reed, and still counts them in n', ok: go?.n === 102 && go.outliers.tukey.n_flagged >= 2 && go.outliers.tukey.rows.includes(100) && go.outliers.tukey.rows.includes(101) && go.outliers.dixon_reed.high.flagged === true && /flagged, not removed/.test(txt(ro)), detail: `n ${go?.n}, tukey ${go?.outliers?.tukey?.n_flagged}` });
    // partition: two groups 2 SD apart must be flagged, and equal groups not
    const half = sample.slice(0, 100); const grp = half.map((_, i) => (i % 2 === 0 ? 'A' : 'B'));
    const idP = await load('ri partition', { v: half.map((x, i) => (i % 2 === 0 ? x : x + 12)), g: grp });
    const rp = await call({ dataset: idP, filename: 'chk_ri', y: 'v', by: 'g', boot: 0 });
    const idQ = await load('ri nopartition', { v: half, g: grp });
    const rq = await call({ dataset: idQ, filename: 'chk_ri', y: 'v', by: 'g', boot: 0 });
    const pp = rp.structuredContent?.partition, pq = rq.structuredContent?.partition;
    // z* = 3 sqrt(50 / 120)
    out.push({ label: 'reference_interval partition flags groups 2 SD apart and not identical-looking ones, with the Harris-Boyd critical value 3 sqrt(n / 120)', ok: pp?.any_partition === true && pq?.any_partition === false && close(pp.pairs[0].z_critical, 3 * Math.sqrt(50 / 120), 1e-12) && /separate intervals/.test(txt(rp)) && rp.structuredContent.reports.length === 3, detail: `z ${pp?.pairs?.[0]?.z}, ${pq?.pairs?.[0]?.z}` });
    // verification with exactly 20 results
    const twenty = sample.slice(0, 20);
    const id20 = await load('ri twenty', { v: twenty });
    const sorted = twenty.slice().sort((a, b) => a - b);
    const rv = await call({ dataset: id20, filename: 'chk_ri', y: 'v', boot: 0, verify_lower: sorted[1] - 1e-9, verify_upper: sorted[18] + 1e-9 });
    const vv = rv.structuredContent?.reports?.[0]?.verification;
    out.push({ label: 'reference_interval verification of 20 results with 2 outside says accept, with the exact binomial tail', ok: vv?.n_outside === 2 && vv.n_below === 1 && vv.n_above === 1 && vv.rule === 'accept' && /accept/.test(txt(rv)) && vv.p_tail > 0 && vv.p_tail < 1 && close(vv.expected_outside, 1, 1e-12), detail: `${vv?.n_outside} outside, p ${vv?.p_tail}` });
    const rv2 = await call({ dataset: id20, filename: 'chk_ri', y: 'v', boot: 0, verify_lower: sorted[5] - 1e-9, verify_upper: sorted[14] + 1e-9 });
    const vv2 = rv2.structuredContent?.reports?.[0]?.verification;
    out.push({ label: 'reference_interval verification with 10 of 20 outside says reject', ok: vv2?.n_outside === 10 && vv2.rule === 'reject' });
    // errors
    const none = await call({ dataset: ctx.dataset, filename: 'chk_ri' });
    const nom = await call({ dataset: ctx.dataset, filename: 'chk_ri', y: 'sex' });
    const unk = await call({ dataset: ctx.dataset, filename: 'chk_ri', y: 'nope' });
    const same = await call({ dataset: ctx.dataset, filename: 'chk_ri', y: 'height', by: 'height' });
    out.push({ label: 'reference_interval errors with no column, a nominal y, an unknown column and by equal to y', ok: none.isError === true && /required/.test(txt(none)) && nom.isError === true && /nominal/.test(txt(nom)) && unk.isError === true && /unknown column/.test(txt(unk)) && same.isError === true && /differ/.test(txt(same)) });
    const few = await call({ dataset: ctx.dataset, filename: 'chk_ri', y: 'height', filter: [{ rows: [0, 1, 2, 3, 4] }] });
    out.push({ label: 'reference_interval with fewer than 8 results after a filter errors', ok: few.isError === true && /at least 8/.test(txt(few)), detail: txt(few).slice(0, 80) });
    // students by sex: two real groups, with the text and the partition
    const st = await call({ dataset: ctx.dataset, filename: 'chk_ri', y: 'height', by: 'sex', boot: 50 });
    out.push({ label: 'reference_interval students height by sex returns three reports (all, F, M), a partition block and text with the nonparametric and the robust limits', ok: !st.isError && st.structuredContent?.reports?.length === 3 && st.structuredContent?.partition?.pairs?.length === 1 && /Nonparametric/.test(txt(st)) && /Robust/.test(txt(st)) && /Partition/.test(txt(st)) });
    // saved spec round trip
    const hex = rv.structuredContent?._spec_hex;
    const again = await call({ content: hex, filename: 'chk_ri' });
    out.push({ label: 'reference_interval re-opens from its saved hex spec with the same verification limits', ok: !!hex && again.structuredContent?.reports?.[0]?.verification?.n_outside === 2 });
    return out;
  },
};
