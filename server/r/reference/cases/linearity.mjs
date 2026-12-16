// Cases for Linearity: the studies of r/compare-cases/linearity.mjs (seeded 8-level studies in replicate, quadratic, cubic and bent
// responses, weighted and unweighted, by analyte) against lm-based polynomial fits. The op `linearity_lm_reference` cases in the
// harness are not reused: they call the op's own comparison helper.
import { cases as src } from '../../compare-cases/linearity.mjs';

export const cases = src.filter((c) => c.op === 'linearity' && !/error|rejected|too few|constant|all levels equal|no replicate|single/i.test(c.label))
  .map((c) => ({
    platform: 'Linearity', label: c.label, op: c.op, ref: 'linearity', columns: c.columns, args: c.args,
    known: /exact line|exact quadratic/.test(c.label) ? [{ path: /(prob_t|t_ratio|lack_of_fit)/, kind: 'reference', note: 'the fit is exact to rounding: lm returns rounding noise for the t statistics and the lack-of-fit F (for example F = -1.67, p = 1), the op correctly reports them as not defined (null).' }] : [],
  }));
