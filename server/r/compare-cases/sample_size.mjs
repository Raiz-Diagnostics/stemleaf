// Cases for op sample_size (Sample Size and Power) in ui/kit-r-sample_size.js against r/op_sample_size.R. Every number agrees to
// 1e-9 relative between R and JavaScript. Cases marked `base` are also judged against base R's own power.t.test, power.prop.test
// or power.anova.test through the R-only op sample_size_base (see r/compare.mjs): the same arguments, the answers must agree
// to the tolerance of the base function's root finder, so the calculators and R's functions share conventions.
// Where the conventions differ (the exact binomial test, equal-tail rejection regions; Welch degrees of freedom; TOST; the
// diagnostic and precision calculators) base R has no counterpart and the case is only R against JavaScript.
export const cases = [];
const rel = (a, b) => Math.abs(a - b) / Math.max(Math.abs(a), Math.abs(b), 1e-300);
const near = (what, a, b, tol) => (a == null || b == null || rel(a, b) > tol ? `${what}: ours ${a} vs base ${b}` : null);
/** base check on power (n given) or n (power given): continuous n against the base root, which is only as exact as uniroot's tol. */
const base = (tolN = 1e-6) => ({ op: 'sample_size_base', check: (r, b) => (r.solve === 'power' ? near('power', r.power, b.power, 1e-9) : r.solve === 'n' ? near('n', r.n_exact, b.n, tolN) : null) });
const add = (label, args, withBase) => cases.push({ label: `sample_size ${label}`, op: 'sample_size', columns: {}, args, ...(withBase ? { base: base(withBase === true ? 1e-6 : withBase) } : {}) });

// ---- means ----
add('one-sample t: n for power 0.8 (base power.t.test)', { calc: 'mean1', solve: 'n', delta: 0.5, sd: 1 }, true);
add('one-sample t: power at n = 20 (base)', { calc: 'mean1', solve: 'power', n: 20, delta: 0.5, sd: 1 }, true);
add('one-sample t: detectable difference at n = 30, power 0.9', { calc: 'mean1', solve: 'effect', n: 30, power: 0.9, sd: 2 });
add('one-sample t: one-sided n for power 0.9, alpha 0.025 (base)', { calc: 'mean1', solve: 'n', delta: 3, sd: 8, sides: 1, alpha: 0.025, power: 0.9 }, true);
add('one-sample t: two-sided power ignoring the far tail, strict false (base)', { calc: 'mean1', solve: 'power', n: 8, delta: 0.3, sd: 1, strict: false }, true);
add('one-sample t: two-sided power with the far tail, small effect (base strict)', { calc: 'mean1', solve: 'power', n: 6, delta: 0.1, sd: 1, strict: true }, true);
add('paired t: n for power 0.8 (base paired)', { calc: 'paired', solve: 'n', delta: 2, sd: 4.5 }, true);
add('paired t: power at n = 15 pairs (base)', { calc: 'paired', solve: 'power', n: 15, delta: 1, sd: 2.2, alpha: 0.01 }, true);
add('two-sample t: n per group for power 0.8 (base)', { calc: 'mean2', solve: 'n', delta: 5, sd: 10 }, true);
add('two-sample t: power at n = 25 per group (base)', { calc: 'mean2', solve: 'power', n: 25, delta: 4, sd: 6 }, true);
add('two-sample t: n for power 0.95, alpha 0.01 (base)', { calc: 'mean2', solve: 'n', delta: 1.2, sd: 1.5, alpha: 0.01, power: 0.95 }, true);
add('two-sample t: detectable difference at n = 40, power 0.8', { calc: 'mean2', solve: 'effect', n: 40, sd: 12 });
add('two-sample t: unequal allocation 2:1, n for power 0.8', { calc: 'mean2', solve: 'n', delta: 5, sd: 10, ratio: 2 });
add('two-sample t: unequal allocation 1:2, power at n1 = 30', { calc: 'mean2', solve: 'power', n: 30, delta: 6, sd: 10, ratio: 0.5 });
add('two-sample t: unequal allocation 3:2 detectable difference', { calc: 'mean2', solve: 'effect', n: 26, sd: 9, ratio: 1.5, power: 0.85 });
add('two-sample Welch: unequal SDs, n for power 0.8', { calc: 'mean2', solve: 'n', delta: 5, sd: 8, sd2: 14, variance: 'welch' });
add('two-sample Welch: unequal SDs and allocation, power at n1 = 20', { calc: 'mean2', solve: 'power', n: 20, delta: 7, sd: 8, sd2: 14, ratio: 2, variance: 'welch' });
add('two-sample Welch: equal SDs and allocation reproduces the pooled power (base)', { calc: 'mean2', solve: 'power', n: 18, delta: 5, sd: 10, sd2: 10, variance: 'welch' }, true);
add('two-sample Welch: detectable difference', { calc: 'mean2', solve: 'effect', n: 35, sd: 5, sd2: 9, variance: 'welch', power: 0.9 });
add('two-sample t: one-sided, n for power 0.8 (base)', { calc: 'mean2', solve: 'n', delta: 2, sd: 3.5, sides: 1 }, true);
add('k groups: n per group, 4 groups (base power.anova.test)', { calc: 'anova', solve: 'n', k: 4, delta: 2, sd: 3 }, 2e-4);
add('k groups: power at n = 10 per group, 3 groups (base)', { calc: 'anova', solve: 'power', k: 3, n: 10, delta: 1.5, sd: 2.5 }, true);
add('k groups: power with alpha 0.01, 6 groups (base)', { calc: 'anova', solve: 'power', k: 6, n: 7, delta: 1, sd: 1.4, alpha: 0.01 }, true);
add('k groups: detectable SD of the means at n = 15, 5 groups', { calc: 'anova', solve: 'effect', k: 5, n: 15, sd: 4, power: 0.9 });
add('k groups: two groups agree with the two-sample t, n for power 0.9', { calc: 'anova', solve: 'n', k: 2, delta: 2.5, sd: 5, power: 0.9 }, 2e-4);

// ---- proportions ----
add('one proportion, exact: n to show 0.95 above 0.90, one-sided', { calc: 'prop1', solve: 'n', p0: 0.9, p1: 0.95, sides: 1 });
add('one proportion, exact: two-sided n for 0.65 against 0.5', { calc: 'prop1', solve: 'n', p0: 0.5, p1: 0.65 });
add('one proportion, exact: power at n = 100', { calc: 'prop1', solve: 'power', n: 100, p0: 0.5, p1: 0.65 });
add('one proportion, exact: lower alternative, power at n = 60, one-sided', { calc: 'prop1', solve: 'power', n: 60, p0: 0.3, p1: 0.15, sides: 1 });
add('one proportion, exact: detectable proportion at n = 200, one-sided', { calc: 'prop1', solve: 'effect', n: 200, p0: 0.9, sides: 1, power: 0.8 });
add('one proportion, exact: far tail left out, two-sided', { calc: 'prop1', solve: 'power', n: 50, p0: 0.5, p1: 0.7, strict: false });
add('one proportion, normal: n for 0.65 against 0.5', { calc: 'prop1', solve: 'n', p0: 0.5, p1: 0.65, method: 'normal' });
add('one proportion, normal: lower alternative, one-sided power', { calc: 'prop1', solve: 'power', n: 80, p0: 0.4, p1: 0.25, method: 'normal', sides: 1 });
add('one proportion, normal: detectable proportion at n = 120', { calc: 'prop1', solve: 'effect', n: 120, p0: 0.5, method: 'normal', power: 0.9 });
add('two proportions: n per group for 0.65 against 0.5 (base power.prop.test)', { calc: 'prop2', solve: 'n', p1: 0.5, p2: 0.65 }, true);
add('two proportions: power at n = 100 per group (base)', { calc: 'prop2', solve: 'power', n: 100, p1: 0.2, p2: 0.35 }, true);
add('two proportions: one-sided lower alternative, n (base)', { calc: 'prop2', solve: 'n', p1: 0.6, p2: 0.4, sides: 1, power: 0.9 }, true);
add('two proportions: far tail ignored, small n (base strict false)', { calc: 'prop2', solve: 'power', n: 15, p1: 0.2, p2: 0.8, strict: false }, true);
add('two proportions: unequal allocation 2:1, n', { calc: 'prop2', solve: 'n', p1: 0.5, p2: 0.7, ratio: 2 });
add('two proportions: detectable difference at n = 200', { calc: 'prop2', solve: 'effect', n: 200, p1: 0.3, power: 0.8 });

// ---- equivalence and noninferiority (TOST) ----
add('TOST equivalence: n per group, margin 5, SD 10, true difference 0', { calc: 'tost', solve: 'n', margin: 5, sd: 10 });
add('TOST equivalence: power at n = 50, true difference 1', { calc: 'tost', solve: 'power', n: 50, margin: 4, sd: 8, delta: 1 });
add('TOST equivalence: smallest margin at n = 40, power 0.8', { calc: 'tost', solve: 'effect', n: 40, sd: 10, power: 0.8 });
add('TOST equivalence: paired design, n', { calc: 'tost', solve: 'n', margin: 3, sd: 4, design: 'paired', delta: 0.5 });
add('TOST equivalence: unequal allocation 2:1, alpha 0.025, power', { calc: 'tost', solve: 'power', n: 30, margin: 6, sd: 9, ratio: 2, alpha: 0.025 });
add('TOST equivalence: two observations per group (one degree of freedom pair)', { calc: 'tost', solve: 'power', n: 2, margin: 12, sd: 3, design: 'paired' });
add('noninferiority: n per group, margin 3, true difference 0', { calc: 'tost', solve: 'n', kind: 'noninferiority', margin: 3, sd: 7 });
add('noninferiority: power at n = 60, true difference 1', { calc: 'tost', solve: 'power', kind: 'noninferiority', n: 60, margin: 3, sd: 7, delta: 1 });
add('noninferiority: smallest margin at n = 45', { calc: 'tost', solve: 'effect', kind: 'noninferiority', n: 45, sd: 7, power: 0.9 });

// ---- diagnostic accuracy and precision ----
add('sensitivity interval, Wilson: n for a half-width of 0.05 at 0.9', { calc: 'diag_ci', solve: 'n', p: 0.9, halfwidth: 0.05 });
add('sensitivity interval, Clopper-Pearson: n for 0.05 at 0.95, prevalence 0.1', { calc: 'diag_ci', solve: 'n', p: 0.95, halfwidth: 0.05, ci_method: 'clopper_pearson', prevalence: 0.1 });
add('specificity interval, Wilson: total subjects at prevalence 0.3, 90 percent', { calc: 'diag_ci', solve: 'n', p: 0.98, halfwidth: 0.03, confidence: 0.9, prevalence: 0.3, target: 'specificity' });
add('interval half-width at n = 200, Clopper-Pearson', { calc: 'diag_ci', solve: 'effect', n: 200, p: 0.9, ci_method: 'clopper_pearson' });
add('interval half-width at n = 85, Wilson', { calc: 'diag_ci', solve: 'effect', n: 85, p: 0.8 });
add('sensitivity above a threshold, exact: n for 0.95 against 0.85, prevalence 0.2', { calc: 'diag_test', solve: 'n', p0: 0.85, p1: 0.95, prevalence: 0.2 });
add('sensitivity above a threshold, normal: n for 0.95 against 0.85', { calc: 'diag_test', solve: 'n', p0: 0.85, p1: 0.95, method: 'normal' });
add('sensitivity above a threshold: power at 150 cases', { calc: 'diag_test', solve: 'power', n: 150, p0: 0.85, p1: 0.93 });
add('precision of an SD, two-sided: n for a relative half-width of 0.2', { calc: 'sd_ci', solve: 'n', halfwidth: 0.2 });
add('precision of an SD: relative half-width at n = 20', { calc: 'sd_ci', solve: 'effect', n: 20 });
add('precision of a CV, upper limit only, 90 percent: n for 30 percent excess', { calc: 'sd_ci', solve: 'n', halfwidth: 0.3, ci_sides: 1, confidence: 0.9 });

// ---- correlation ----
add('correlation: n to detect r = 0.3', { calc: 'corr', solve: 'n', rho: 0.3 });
add('correlation: power at n = 50 for r = 0.4', { calc: 'corr', solve: 'power', n: 50, rho: 0.4 });
add('correlation: detectable r at n = 100', { calc: 'corr', solve: 'effect', n: 100 });
add('correlation: one-sided against rho0 = 0.5, r = 0.7', { calc: 'corr', solve: 'n', rho0: 0.5, rho: 0.7, sides: 1, power: 0.9 });
add('correlation: negative r against zero, power at n = 30', { calc: 'corr', solve: 'power', n: 30, rho: -0.5 });

// ---- errors come back with the same message ----
add('error: unknown calculator', { calc: 'nope' });
add('error: power cannot be solved for an interval calculator', { calc: 'diag_ci', solve: 'power', n: 50, p: 0.9 });
add('error: the TOST margin must exceed the true difference', { calc: 'tost', solve: 'n', margin: 2, sd: 5, delta: 3 });
add('error: sd is required', { calc: 'mean1', solve: 'n', delta: 1 });
add('error: the exact test needs a whole n', { calc: 'prop1', solve: 'power', n: 30.5, p0: 0.5, p1: 0.7 });
add('error: no n up to 20000 reaches the exact power', { calc: 'prop1', solve: 'n', p0: 0.5, p1: 0.5001 });
