import { z } from 'zod';

const sig = (v, d = 4) => (v == null || Number.isNaN(v) ? 'NA' : Number(Number(v).toPrecision(d)).toString());
const CALCS = ['mean1', 'paired', 'mean2', 'anova', 'prop1', 'prop2', 'tost', 'diag_ci', 'diag_test', 'sd_ci', 'corr'];
const LABEL = {
  mean1: 'one-sample t test', paired: 'paired t test', mean2: 'two-sample t test', anova: 'one-way ANOVA (k groups)', prop1: 'one proportion', prop2: 'two proportions',
  tost: 'equivalence / noninferiority of two means', diag_ci: 'confidence interval for sensitivity or specificity', diag_test: 'sensitivity (or specificity) above a threshold',
  sd_ci: 'precision of an SD or CV estimate', corr: 'correlation',
};
const KEYS = ['calc', 'solve', 'alpha', 'power', 'sides', 'strict', 'n', 'delta', 'sd', 'sd2', 'variance', 'ratio', 'k', 'p0', 'p1', 'p2', 'method', 'direction', 'margin', 'kind', 'design',
  'p', 'halfwidth', 'confidence', 'ci_method', 'prevalence', 'target', 'ci_sides', 'rho0', 'rho'];

function pick(spec) {
  const a = {};
  for (const k of KEYS) if (spec[k] !== undefined && spec[k] !== null && spec[k] !== '') a[k] = spec[k];
  return a;
}

function textOf(r) {
  const out = [];
  const two = r.n2 != null;
  const lead = `Sample size and power, ${LABEL[r.calc]} (solved for ${r.solve === 'effect' ? r.effect_name.toLowerCase() : r.solve}).`;
  out.push(lead);
  if (r.calc === 'diag_ci') {
    out.push(`${r.solve === 'n' ? `${r.n} ${r.target === 'specificity' ? 'non-diseased subjects' : 'diseased subjects'} (continuous solution ${sig(r.n_exact, 6)})` : `With n = ${r.n}`} give a ${sig(r.confidence * 100, 4)}% ${r.ci_method === 'wilson' ? 'Wilson' : 'Clopper-Pearson'} interval for an expected ${sig(r.p, 4)} of ${sig(r.lower, 4)} to ${sig(r.upper, 4)}, half-width ${sig(r.effect, 4)}.`);
    if (r.total_subjects != null) out.push(`At a prevalence of ${sig(r.prevalence, 4)} that means about ${r.total_subjects} subjects in total, enrolled to reach ${r.n} ${r.target === 'specificity' ? 'non-diseased' : 'diseased'} ones.`);
  } else if (r.calc === 'sd_ci') {
    out.push(`${r.solve === 'n' ? `n = ${r.n} replicates (continuous solution ${sig(r.n_exact, 6)})` : `With n = ${r.n} replicates`}: the ${sig(r.confidence * 100, 4)}% ${r.sides === 2 ? 'two-sided' : 'upper'} interval runs from ${sig(r.factor_lower, 4)} to ${sig(r.factor_upper, 4)} times the observed SD or CV (${r.effect_name.toLowerCase()} ${sig(r.effect, 4)}).`);
  } else {
    if (r.solve === 'n') out.push(`n = ${r.n}${two ? ` in group 1 and ${r.n2} in group 2 (total ${r.n_total})` : ''}${r.exact ? '' : ` (continuous solution ${sig(r.n_exact, 6)})`} reaches power ${sig(r.power, 4)} (target ${sig(r.target_power, 3)}).`);
    else if (r.solve === 'power') out.push(`Power ${sig(r.power, 4)} at n = ${r.n}${two ? ` and ${r.n2}` : ''}.`);
    else out.push(`At n = ${r.n}${two ? ` and ${r.n2}` : ''} the ${r.effect_name.toLowerCase()} detectable with power ${sig(r.target_power, 3)} is ${sig(r.effect, 5)}${r.calc === 'prop1' || r.calc === 'diag_test' ? ` (true proportion ${sig(r.p1, 5)})` : r.calc === 'prop2' ? ` (second proportion ${sig(r.p2, 5)})` : r.calc === 'corr' ? ` (correlation ${sig(r.rho, 4)})` : ''}.`);
    if (r.calc === 'diag_test' && r.total_subjects != null) out.push(`At a prevalence of ${sig(r.prevalence, 4)}: about ${r.total_subjects} subjects in total.`);
    if (r.calc === 'tost') out.push(`Alpha ${sig(r.alpha)} for each one-sided test, margin ${sig(r.effect, 5)}, true difference ${sig(r.true_difference, 4)}.`);
    else if (r.calc === 'anova') out.push(`Alpha ${sig(r.alpha)}; ${r.df} and ${sig(r.df_error, 5)} degrees of freedom, Cohen f ${sig(r.cohen_f, 4)}.`);
    else out.push(`Alpha ${sig(r.alpha)}, ${r.sides === 1 ? 'one-sided' : r.strict ? 'two-sided, both tails counted' : 'two-sided, far tail ignored (as power.t.test)'}.`);
    if (r.exact) out.push(`Exact test: critical count${r.crit_upper != null ? ` ${r.crit_upper} or more` : ''}${r.crit_lower != null ? `${r.crit_upper != null ? ' and' : ''} ${r.crit_lower} or fewer` : ''}, actual size ${sig(r.size, 4)}.`);
  }
  if (r.by_target?.length) out.push(`n for ${r.calc === 'diag_ci' ? 'half-width' : r.calc === 'sd_ci' ? 'relative width' : 'power'} ${r.by_target.map((t) => `${sig(t.target, 3)}: ${t.n == null ? 'not reached' : t.n}`).join('; ')}.`);
  out.push(`Method: ${r.method}.`);
  return out.join(' ');
}

export default {
  name: 'sample_size',
  title: 'Sample Size and Power',
  description: 'Sample Size and Power with the calculators a diagnostics lab plans with; needs no table. Pick calc and solve (n, power, or effect: the detectable difference, proportion, correlation, margin or interval width) and give the other inputs; ' +
    'the tile draws power against n and against the effect with the solution marked. Calculators: mean1 (one-sample t: delta, sd), paired (paired t: delta, sd of the differences), mean2 (two-sample t: delta, sd, ratio = n2/n1 for unequal allocation, variance pooled or welch with sd2), ' +
    'anova (k groups: k, delta = SD of the group means, sd = within-group SD, noncentral F), prop1 (one proportion against p0, method exact binomial or normal, p1), prop2 (two proportions p1, p2, ratio), ' +
    'tost (equivalence or noninferiority of two means: margin, sd, delta = true difference, design two_sample or paired, kind equivalence or noninferiority; alpha is the level of each one-sided test), ' +
    'diag_ci (n so that the interval for an expected sensitivity or specificity p has half-width halfwidth, ci_method wilson or clopper_pearson, optional prevalence and target to turn cases into total subjects), ' +
    'diag_test (n to show sensitivity above the threshold p0 when it is p1: exact binomial by default, optional prevalence), sd_ci (n replicates so the chi-square interval for an SD or CV has a given relative half-width: halfwidth, ci_sides 1 or 2), corr (Fisher z: rho, rho0). ' +
    'Defaults: alpha 0.05, power 0.8, two-sided (sides), two-sided power counts both tails (strict true; strict false reproduces power.t.test, which ignores the far tail). n for the t, F, normal and TOST calculators is solved as a continuous root and reported as its ceiling; ' +
    'the exact binomial test reports the smallest whole n that reaches the power (the first crossing: exact power is a sawtooth in n). One-sided power assumes the effect is in the direction of the test. ' +
    'Methods: noncentral t (Lenth 1989, AS 243), noncentral F by the noncentral beta (Lenth 1987, AS 226; Frick 1990, Applied Statistics 39: 311-312, AS R84), Welch and Satterthwaite degrees of freedom (an approximation), Schuirmann (1987) two one-sided tests with the power integrated over the estimated SD, ' +
    'Wilson (1927) and Clopper and Pearson (1934) intervals, Fisher z, Brent root finding. The planning values are the user\'s: the result is only as good as the SD, rate or effect that goes in.',
  ext: '.slss',
  noDataset: true,
  mime: 'application/x-stemleaf-samplesize',
  ui: 'sample_size.html',
  promptHint: 'Plan a study: the sample_size tool (calc="mean2", solve="n", delta=5, sd=10); calc is mean1, paired, mean2, anova, prop1, prop2, tost, diag_ci, diag_test, sd_ci or corr; solve is n, power or effect.',
  contextNumbers: ['n', 'power'],
  // check-standalone.mjs: a small table only so the saved document carries the engine; the tile itself uses no table
  standalone: {
    args: { calc: 'mean2', solve: 'n', delta: 5, sd: 10 },
    csv: 'a,b\n1,2\n2,3\n3,5\n4,4\n5,6\n6,7\n7,9\n8,8\n9,11\n10,12',
    filter: [{ column: 'a', min: 4 }],
    n: () => null,
  },
  input: {
    calc: z.enum(CALCS).optional().describe('Calculator: mean1, paired, mean2, anova, prop1, prop2, tost, diag_ci, diag_test, sd_ci or corr (default mean2)'),
    solve: z.enum(['n', 'power', 'effect']).optional().describe('What to solve for (default n). effect is the detectable difference, proportion, correlation, equivalence margin or (interval calculators) the half-width.'),
    alpha: z.number().gt(0).lt(0.5).optional().describe('Significance level (default 0.05); the interval calculators use confidence instead'),
    power: z.number().gt(0).lt(1).optional().describe('Target power when solving for n or the effect (default 0.8)'),
    sides: z.number().int().min(1).max(2).optional().describe('1 or 2 sided (default 2; diag_test default 1)'),
    strict: z.boolean().optional().describe('Two-sided power counts both rejection tails (default true); false ignores the far tail as power.t.test does'),
    n: z.number().min(2).max(1e7).optional().describe('Sample size when solving for power or the effect: per group for two groups and k groups, pairs for paired, the number of cases for diagnostic calculators'),
    delta: z.number().optional().describe('mean1, paired, mean2: difference in means to detect. anova: SD of the group means (k - 1 divisor). tost: the true difference (default 0)'),
    sd: z.number().positive().optional().describe('Standard deviation (within-group for anova; of the differences for paired)'),
    sd2: z.number().positive().optional().describe('mean2 with variance welch: SD of group 2 (default sd)'),
    variance: z.enum(['pooled', 'welch']).optional().describe('mean2: pooled (default) or welch'),
    ratio: z.number().min(0.1).max(10).optional().describe('n2 / n1 for mean2, prop2 and two-sample tost (default 1); n2 is rounded up'),
    k: z.number().int().min(2).max(50).optional().describe('anova: number of groups'),
    p0: z.number().gt(0).lt(1).optional().describe('prop1 and diag_test: the null (threshold) proportion'),
    p1: z.number().gt(0).lt(1).optional().describe('prop1 and diag_test: the true proportion; prop2: proportion in group 1'),
    p2: z.number().gt(0).lt(1).optional().describe('prop2: proportion in group 2'),
    method: z.enum(['exact', 'normal']).optional().describe('prop1 and diag_test: exact binomial (default) or normal approximation'),
    direction: z.enum(['greater', 'less']).optional().describe('When solving for the effect of prop1, prop2 or corr: look for an alternative above (default) or below the null'),
    margin: z.number().positive().optional().describe('tost: equivalence margin (a difference of at most margin either way) or noninferiority margin'),
    kind: z.enum(['equivalence', 'noninferiority']).optional().describe('tost: equivalence (two one-sided tests, default) or noninferiority (one-sided, higher is better)'),
    design: z.enum(['two_sample', 'paired']).optional().describe('tost: two_sample (default) or paired'),
    p: z.number().gt(0).lt(1).optional().describe('diag_ci: expected sensitivity or specificity'),
    halfwidth: z.number().positive().optional().describe('diag_ci: target half-width of the interval; sd_ci: target relative half-width (0.2 means the interval is the estimate plus or minus about 20 percent; with ci_sides 1 the allowed relative excess of the upper limit)'),
    confidence: z.number().gt(0.5).lt(1).optional().describe('diag_ci and sd_ci: confidence level (default 0.95)'),
    ci_method: z.enum(['wilson', 'clopper_pearson']).optional().describe('diag_ci: Wilson score (default) or Clopper-Pearson'),
    prevalence: z.number().gt(0).lt(1).optional().describe('diag_ci and diag_test: disease prevalence, to turn cases into total subjects'),
    target: z.enum(['sensitivity', 'specificity']).optional().describe('diag_ci and diag_test with prevalence: sensitivity (divide by prevalence, default) or specificity (divide by 1 - prevalence)'),
    ci_sides: z.number().int().min(1).max(2).optional().describe('sd_ci: 2 (two-sided, default) or 1 (upper limit only)'),
    rho0: z.number().gt(-1).lt(1).optional().describe('corr: correlation under the null hypothesis (default 0)'),
    rho: z.number().gt(-1).lt(1).optional().describe('corr: the true correlation to detect'),
  },
  async run(spec, ctx) {
    let args = pick(spec); let example = false;
    if (!Object.keys(args).length) { args = { calc: 'mean2', solve: 'n', delta: 5, sd: 10 }; example = true; }
    const r = await ctx.runR('sample_size', {}, args);
    if (r.error) throw new Error(r.error);
    const text = (example ? 'No inputs were given, so this is the built-in example (two means, difference 5, SD 10). ' : '') + textOf(r);
    return { text, spec: { ...args }, structuredContent: { ...r, example } };
  },
  async checks(call, ctx) {
    const out = [];
    const C = (label, ok, detail) => out.push({ label, ok: !!ok, detail });
    const run = (args) => call({ dataset: ctx.dataset, filename: 'chk_ss', ...args });
    const sc = (r) => r.structuredContent ?? {};
    const txt = (r) => r.content?.[0]?.text ?? '';
    const close = (a, b, tol = 1e-8) => a != null && b != null && Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));
    // Every expected value below was produced by running base R (power.t.test, power.prop.test, power.anova.test, pbinom, qbeta, qchisq, integrate).
    const t2 = await run({ calc: 'mean2', solve: 'n', delta: 5, sd: 10, strict: false });
    C('sample_size two-sample t: n for delta 5, sd 10, power 0.8 is 64 per group (power.t.test: 63.76576)', sc(t2).n === 64 && sc(t2).n2 === 64 && close(sc(t2).n_exact, 63.76576372, 1e-8) && /Sample size and power/.test(txt(t2)), `n ${sc(t2).n}, exact ${sc(t2).n_exact}`);
    const t1 = await run({ calc: 'mean1', solve: 'power', n: 20, delta: 0.5, sd: 1, strict: false });
    C('sample_size one-sample t: power at n = 20, delta 0.5 is 0.5644829 (power.t.test)', close(sc(t1).power, 0.5644828967, 1e-9), `power ${sc(t1).power}`);
    const doc = await run({ calc: 'mean2', solve: 'power', n: 20, delta: 1, sd: 1, strict: false });
    C('sample_size two-sample t: power at n = 20 per group, delta 1 is 0.8689528 (the power.t.test example)', close(sc(doc).power, 0.8689528017, 1e-9), `power ${sc(doc).power}`);
    const doc1 = await run({ calc: 'mean2', solve: 'power', n: 20, delta: 1, sd: 1, strict: false, sides: 1 });
    C('sample_size two-sample t: the one-sided power at the same n is 0.9279025', close(sc(doc1).power, 0.9279024734, 1e-9), `power ${sc(doc1).power}`);
    const doc9 = await run({ calc: 'mean2', solve: 'n', delta: 1, sd: 1, power: 0.9, strict: false });
    C('sample_size two-sample t: n for power 0.9 is 23 (power.t.test: 22.02110)', sc(doc9).n === 23 && close(sc(doc9).n_exact, 22.02109557, 1e-8), `n ${sc(doc9).n}`);
    const pr = await run({ calc: 'paired', solve: 'n', delta: 2, sd: 4.5, strict: false });
    C('sample_size paired t: n for delta 2, sd of differences 4.5 is 42 pairs (power.t.test: 41.69647)', sc(pr).n === 42 && close(sc(pr).n_exact, 41.69646743, 1e-8) && sc(pr).n2 == null, `n ${sc(pr).n}`);
    const strict = await run({ calc: 'mean2', solve: 'n', delta: 5, sd: 10 });
    C('sample_size two-sided power counts both tails by default, so n is a hair smaller than power.t.test (63.76561 against 63.76576)', close(sc(strict).n_exact, 63.7656101909, 1e-8) && sc(strict).strict === true && sc(strict).n_exact < sc(t2).n_exact, `exact ${sc(strict).n_exact}`);
    const an = await run({ calc: 'anova', solve: 'power', k: 4, n: 5, delta: 1, sd: Math.sqrt(3) });
    C('sample_size k groups: power 0.3535594 at 4 groups, n = 5, between variance 1, within variance 3 (the power.anova.test example)', close(sc(an).power, 0.3535594238, 1e-9) && close(sc(an).ncp, 3 * 5 / 3, 1e-12), `power ${sc(an).power}`);
    const an2 = await run({ calc: 'anova', solve: 'n', k: 4, delta: 1, sd: Math.sqrt(3) });
    C('sample_size k groups: n per group is 12 (power.anova.test: 11.92613)', sc(an2).n === 12 && close(sc(an2).n_exact, 11.926131, 2e-5), `n ${sc(an2).n}, exact ${sc(an2).n_exact}`);
    const pp = await run({ calc: 'prop2', solve: 'n', p1: 0.5, p2: 0.75, power: 0.9, strict: false });
    C('sample_size two proportions: n per group for 0.5 against 0.75, power 0.9 is 77 (power.prop.test: 76.70693)', sc(pp).n === 77 && close(sc(pp).n_exact, 76.70692845, 1e-8), `n ${sc(pp).n}`);
    const pp2 = await run({ calc: 'prop2', solve: 'power', n: 50, p1: 0.5, p2: 0.75, strict: false });
    C('sample_size two proportions: power at n = 50 per group is 0.7401659 (the power.prop.test example)', close(sc(pp2).power, 0.7401659013, 1e-9), `power ${sc(pp2).power}`);
    const ex = await run({ calc: 'prop1', solve: 'n', p0: 0.9, p1: 0.95, sides: 1 });
    C('sample_size one proportion, exact: n = 179 to show 0.95 above 0.90 (critical count 168, size 0.04858, power 0.81294)', sc(ex).n === 179 && sc(ex).crit_upper === 168 && close(sc(ex).power, 0.8129406533, 1e-9) && close(sc(ex).size, 0.0485753449, 1e-9) && sc(ex).by_target?.length === 4, `n ${sc(ex).n}`);
    const exTwo = await run({ calc: 'prop1', solve: 'power', n: 100, p0: 0.5, p1: 0.65 });
    C('sample_size one proportion, exact two-sided: power between 0.5 and 1, the actual size stays at or below alpha', sc(exTwo).power > 0.5 && sc(exTwo).power < 1 && sc(exTwo).size <= 0.05 && sc(exTwo).crit_lower != null && sc(exTwo).crit_upper != null, `power ${sc(exTwo).power}, size ${sc(exTwo).size}`);
    const wil = await run({ calc: 'diag_ci', solve: 'n', p: 0.9, halfwidth: 0.05 });
    C('sample_size sensitivity interval, Wilson: 141 cases give a half-width of 0.049995 for 0.9 (continuous solution 140.9728)', sc(wil).n === 141 && close(sc(wil).n_exact, 140.9727633, 1e-8) && close(sc(wil).effect, 0.0499950870, 1e-8), `n ${sc(wil).n}`);
    const cp = await run({ calc: 'diag_ci', solve: 'n', p: 0.95, halfwidth: 0.05, ci_method: 'clopper_pearson', prevalence: 0.1 });
    C('sample_size sensitivity interval, Clopper-Pearson: 94 cases, half-width 0.0499034, and 940 subjects at a prevalence of 0.1', sc(cp).n === 94 && close(sc(cp).effect, 0.0499033879, 1e-8) && sc(cp).total_subjects === 940 && /940 subjects/.test(txt(cp)), `n ${sc(cp).n}, total ${sc(cp).total_subjects}`);
    const spec = await run({ calc: 'diag_ci', solve: 'n', p: 0.98, halfwidth: 0.03, prevalence: 0.3, target: 'specificity' });
    C('sample_size specificity interval: total subjects divide by one minus the prevalence', sc(spec).target === 'specificity' && sc(spec).total_subjects === Math.ceil(sc(spec).n / 0.7), `n ${sc(spec).n}, total ${sc(spec).total_subjects}`);
    const sd = await run({ calc: 'sd_ci', solve: 'n', halfwidth: 0.2 });
    C('sample_size precision of an SD: 53 replicates give a relative half-width of 0.19896 (chi-square interval)', sc(sd).n === 53 && close(sc(sd).effect, 0.1989606535, 1e-8) && sc(sd).curve_effect == null, `n ${sc(sd).n}`);
    const co = await run({ calc: 'corr', solve: 'n', rho: 0.3 });
    C('sample_size correlation: 85 subjects detect r = 0.3 (Fisher z, 84.9276)', sc(co).n === 85 && close(sc(co).n_exact, 84.92761044, 1e-8), `n ${sc(co).n}`);
    const tn = await run({ calc: 'tost', solve: 'n', margin: 5, sd: 10 });
    C('sample_size equivalence (TOST): 70 per group for margin 5, sd 10, true difference 0 (continuous 69.198)', sc(tn).n === 70 && close(sc(tn).n_exact, 69.1978218449, 1e-8) && sc(tn).kind === 'equivalence', `n ${sc(tn).n}`);
    const tp = await run({ calc: 'tost', solve: 'power', n: 50, margin: 4, sd: 8, delta: 1 });
    C('sample_size equivalence (TOST): power 0.5136089 at n = 50, margin 4, true difference 1 (R integrate, agrees with simulation)', close(sc(tp).power, 0.513608937957, 1e-9), `power ${sc(tp).power}`);
    const eff = await run({ calc: 'mean2', solve: 'effect', n: 40, sd: 12, power: 0.8 });
    const back = await run({ calc: 'mean2', solve: 'power', n: 40, sd: 12, delta: sc(eff).effect });
    C('sample_size detectable difference solves back: the power at that difference is the requested 0.8', close(sc(back).power, 0.8, 1e-9) && sc(eff).effect > 0, `delta ${sc(eff).effect}`);
    const cur = sc(t2).curve_n;
    C('sample_size curves: power against n is increasing with the solution marked, and power against the effect rises from alpha', cur?.x?.length >= 20 && cur.y.every((v, i, a) => i === 0 || v >= a[i - 1] - 1e-12) && cur.marker_x === 64 && close(cur.marker_y, sc(t2).power, 1e-12) && sc(t2).curve_effect?.x?.length === 41 && sc(t2).curve_effect.y[0] < 0.06 && sc(t2).curve_effect.y[40] > 0.9, `${cur?.x?.length} points`);
    C('sample_size needs no dataset and says what it ran, including the table of n by power', /Method: Noncentral t/.test(txt(t2)) && /n for power 0\.7: \d+; 0\.8: \d+; 0\.9: \d+; 0\.95: \d+/.test(txt(t2)), txt(t2).slice(0, 80));
    const nod = await call({ filename: 'chk_ss', calc: 'corr', solve: 'power', n: 50, rho: 0.4 });
    C('sample_size runs with no dataset argument at all', !nod.isError && nod.structuredContent?.power > 0.5 && nod.structuredContent?._provenance?.table == null, `power ${nod.structuredContent?.power}`);
    const bad = await run({ calc: 'mean1', solve: 'n', delta: 1 });
    C('sample_size a missing SD is an error that says what to pass', bad.isError === true && /sd \(the standard deviation/.test(txt(bad)), txt(bad).slice(0, 90));
    const bad2 = await run({ calc: 'tost', solve: 'n', margin: 2, sd: 5, delta: 3 });
    C('sample_size an equivalence margin smaller than the true difference is refused', bad2.isError === true && /inside the margin/.test(txt(bad2)), txt(bad2).slice(0, 90));
    const bad3 = await run({ calc: 'diag_ci', solve: 'power', n: 50, p: 0.9 });
    C('sample_size power cannot be solved for an interval calculator', bad3.isError === true && /interval/.test(txt(bad3)), txt(bad3).slice(0, 90));
    return out;
  },
};
