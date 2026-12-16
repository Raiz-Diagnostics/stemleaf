// Cases for Sample Size and Power: the inputs of r/compare-cases/sample_size.mjs against base R's power.t.test, power.prop.test and
// power.anova.test, written-out closed forms (correlation, normal-approximation proportion), the exact binomial rejection region,
// integrate() for the TOST power, and the interval formulas. Error cases are skipped (edge-case audit).
import { cases as src } from '../../compare-cases/sample_size.mjs';

export const cases = [];
for (const c of src) {
  if (/^sample_size error/.test(c.label)) continue;
  const ci = ['diag_ci', 'sd_ci'].includes(c.args.calc);
  cases.push({ platform: 'Sample Size and Power', label: c.label.replace(/^sample_size /, ''), op: c.op, ref: ci ? 'sample_size_ci' : 'sample_size', columns: {}, args: c.args });
}

// Welch power is the op's stated approximation (Satterthwaite df from the planning SDs); a seeded Monte Carlo of Welch's own decision rule
// (400,000 studies, standard error about 8e-4) shows how good it is. Differences up to 2e-2 relative are classified as the approximation.
for (const [lab, a] of [['unequal SDs 8 and 14, n1 = 20, ratio 2, difference 7', { calc: 'mean2', solve: 'power', n: 20, delta: 7, sd: 8, sd2: 14, ratio: 2, variance: 'welch' }],
  ['unequal SDs 8 and 14, n1 = 20, ratio 1, difference 7', { calc: 'mean2', solve: 'power', n: 20, delta: 7, sd: 8, sd2: 14, variance: 'welch' }],
  ['small groups n1 = 6, SDs 3 and 9, difference 8', { calc: 'mean2', solve: 'power', n: 6, delta: 8, sd: 3, sd2: 9, variance: 'welch' }]])
  cases.push({ platform: 'Sample Size and Power', label: 'Welch power against a Monte Carlo of the Welch test: ' + lab, op: 'sample_size', ref: 'sample_size_welch_sim', columns: {}, args: a, slack: { tol: 2e-2, note: 'approximation, stated by the op: noncentral t with Welch-Satterthwaite degrees of freedom computed from the planning SDs. Against 400,000 simulated Welch tests it is within Monte Carlo error (standard error 8e-4) for n = 20 per group and 0.0037 too low (relative 9e-3, about 4.7 standard errors) for n1 = 6.' } });
