// Cases for Dose Response (Fit Curve): the seeded curves of r/compare-cases/dose_response.mjs against nls() run to a tight
// tolerance with analytic gradients (deriv), several starting values, best converged fit. The op stops its Gauss-Newton by nls's
// default relative-offset criterion (1e-5), so its estimates sit about 1e-5 from the converged ones and every derived quantity
// (standard errors, EC values, fit statistics) differs at that level; that is classified below as the stopping rule, up to a
// relative difference of 1e-3 (anything larger fails). EC and inverse-prediction values use a numerical gradient of an
// independently derived inverse, which adds noise at about 1e-8. Weighted, grouped and model-comparison cases included; the F tests
// that compare curves are not covered. The edge-case rows (error on both sides, a five-parameter curve on two x values, no
// variation in the response) belong to the edge-case audit: nls has no fit to compare there.
import { cases as src } from '../../compare-cases/dose_response.mjs';

const STOP = 'stopping rule: the op stops Gauss-Newton at nls\'s default relative-offset criterion (1e-5), the reference at 1e-10 or better, so estimates and everything derived from them differ at about the 1e-5 level (largest seen 2e-4).';
export const cases = src.filter((c) => !/^error:|^edge |pure noise|near-singular|responses outside/.test(c.label)).map((c) => ({
  platform: 'Dose Response (Fit Curve)', label: c.label, op: c.op, ref: 'dose_response', columns: c.columns, args: c.args,
  slack: { tol: 1e-3, note: STOP },
}));
