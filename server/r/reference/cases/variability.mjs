// Cases for Variability and Gauge R&R: the balanced designs of r/compare-cases/variability.mjs (seeded known-component designs,
// Gauge R&R 5 parts x 3 operators x 3 replicates, heterogeneity groups) against aov mean-square formulas, nlme::lme and the
// AIAG two-way Gauge R&R written from its definition. Unbalanced designs are not referenced (see variability.R).
import { cases as src } from '../../compare-cases/variability.mjs';

const P = 'Variability and Gauge R&R';
export const cases = [];
const take = (re) => src.filter((c) => re.test(c.label));
for (const c of take(/synthetic nested operator day replicate|synthetic nested three factors|synthetic crossed model$|synthetic nested model with a part role/)) {
  if (/part role/.test(c.label)) continue;   // the part role changes the model; not referenced
  const crossed = c.args.model === 'crossed';
  cases.push({ platform: P, label: 'cells and ' + (crossed ? 'crossed' : 'nested') + ' variance components, EMS: ' + c.label.replace(/^variability /, ''), op: c.op, ref: 'variability', columns: c.columns, args: c.args });
  if (!crossed && c.args.x.length === 2) cases.push({ platform: P, label: 'nested components against nlme::lme REML: ' + c.label.replace(/^variability /, ''), op: c.op, ref: 'variability_nlme', columns: c.columns, args: c.args,
    slack: { tol: 1e-4, note: 'REML optimizer tolerance in nlme (about 1e-6 relative); the op is closed-form.' } });
}
for (const c of take(/heterogeneity four groups|heterogeneity with a singleton/)) cases.push({ platform: P, label: 'Levene, Brown-Forsythe, Bartlett: ' + c.label.replace(/^variability /, ''), op: c.op, ref: 'variability', columns: c.columns, args: c.args });
for (const c of take(/^variability gauge R&R/)) {
  if (/extra factor pooled|standard column/.test(c.label)) continue;
  cases.push({ platform: P, label: 'Gauge R&R, AIAG EMS: ' + c.label.replace(/^variability /, ''), op: c.op, ref: 'variability_gauge', columns: c.columns, args: c.args,
    ref_args: { ...c.args, part: 'part', operator: 'operator', y: 'y' }, map: (o) => ({ ...o, ...o.gauge_rr }) });
}
