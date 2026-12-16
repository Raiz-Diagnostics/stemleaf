// Cases for Fit Model. The inputs are the harness cases of r/compare-cases/fit_model.mjs (so the same models, weights,
// frequencies, aliased columns and seeded tables), run against the lm/glm reference in r/reference/fit_model.R.
// Error cases (separation, constant columns, too few rows) are the subject of the edge-case audit, not of this one.
import { cases as src } from '../../compare-cases/fit_model.mjs';

export const cases = [];
const LS = 'Fit Model: Standard Least Squares', LG = 'Fit Model: Nominal Logistic';
for (let c of src) {
  if (c.label.startsWith('fit_model error')) continue;
  const label = c.label.replace(/^fit_model (logistic )?/, '');
  if (c.args.personality === 'logistic') {
    // same typing quirk as below for the collinear covariate g2 (a two-character name is typed nominal by the harness helper)
    const args = label.includes('collinear covariate') ? { ...c.args, types: { ...c.args.types, g2: 'continuous' } } : c.args;
    c = { ...c, args };
    cases.push({ platform: LG, label: 'glm.fit (default stopping rule): ' + label, op: c.op, ref: 'fit_model', columns: c.columns, args: c.args });
    cases.push({ platform: LG, label: 'glm.fit run to convergence (epsilon 1e-14): ' + label, op: c.op, ref: 'fit_model_converged', columns: c.columns, args: c.args,
      known: [{ path: /^reports\[\d\]\.(parameter_estimates|effect_tests|whole_model|prob)/, note: 'stopping rule: the op stops at a relative deviance change below 1e-8 (glm default); a fully converged fit differs by up to about 1e-4 relative in standard errors and Wald statistics.' }] });
  } else {
    let args = c.args, known;
    // The harness case 'a column that is twice another' types x1 and x2 as nominal (its helper only treats single letters x to z as
    // continuous), so it fits two 30-level factors and stops at zero error degrees of freedom. Declare them continuous here so the
    // model is the collinear one the label describes.
    if (label.startsWith('rank-deficient: a column that is twice')) args = { ...args, types: { ...args.types, x1: 'continuous', x2: 'continuous' } };
    if (label.startsWith('rank-deficient: an empty cell')) known = [{ path: /effect_details\[\d\]\.(lsmeans\[\d\]\.(lsmean|std_error)|tukey)/, kind: 'reference', note: 'the empty cell (q, v) is not estimable; lm treats the aliased coefficient as zero and returns a number, the op correctly reports the LS mean as non-estimable (null) and skips the Tukey table that needs it.' }];
    // Exact fits (zero residual, round seven): the op reports RMSE 0, R square 1 and missing standard errors, t and F ratios, p values and
    // residual diagnostics. lm computes them from a residual sum of squares of rounding noise (summary.lm itself warns "essentially perfect
    // fit: summary may be unreliable"): standard errors of 1e-15, F ratios of 1e31, p values of 0. Everything else (estimates, fitted values,
    // R square, sums of squares) is compared as usual.
    if (label.startsWith('exact fit')) known = [{ path: /(std_error|std_err_dif|t_ratio|prob_t|f_ratio|prob_f|p_value|studentized|cooks_d|lower_cl|upper_cl|\.tukey$|lack_of_fit$)/, kind: 'reference', note: 'zero residual: the reference lm turns a residual sum of squares of rounding noise into standard errors near 1e-15, F ratios near 1e31 and p values of 0 (and a Tukey table and a lack-of-fit table built on them); the op reports RMSE 0, R square 1 and these statistics as missing (null), omits the Tukey and lack-of-fit tables, and notes that the fit is exact.' }];
    cases.push({ platform: LS, label: 'lm, hat values, Cook, effect tests, VIF, LS means, Tukey: ' + label, op: c.op, ref: 'fit_model', columns: c.columns, args, known });
  }
}
