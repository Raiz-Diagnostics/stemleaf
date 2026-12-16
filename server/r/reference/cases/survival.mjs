// Cases for Survival: the inputs of r/compare-cases/survival.mjs (seeded Weibull and exponential data with censoring and ties),
// run against the survival package (survfit, survdiff, coxph, cox.zph).
import { cases as src } from '../../compare-cases/survival.mjs';

// Error cases and 'needs covariates' belong to the edge-case audit; the reference has nothing to compare there.
export const cases = src.filter((c) => !/error|needs covariates/.test(c.label)).map((c) => ({
  platform: 'Survival', label: c.label.replace(/^survival /, ''), op: c.op, ref: 'survival', columns: c.columns, args: c.args,
  known: /every observation an event/.test(c.label) ? [{ path: /^error$/, kind: 'convention', note: 'design choice: an event column whose complete rows are all events is refused ("needs both event and censored rows"), while an absent event column (every row an event) is accepted. survfit fits both; the Kaplan-Meier curve is well defined when no row is censored.' }] : [],
}));
