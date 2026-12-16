// Cases for the Control Chart tile: the seeded series of r/compare-cases/control_chart.mjs (individuals, Xbar-R and Xbar-S with equal
// subgroup sizes, attribute charts, EWMA, CUSUM, capability, phases) against limits written from the textbook definitions. Unbalanced
// subgroups, Levey-Jennings and the Nelson and Westgard rule flags are not referenced.
import { cases as src } from '../../compare-cases/control_chart.mjs';

const KEEP = /^control_chart (imr defaults|imr capability|imr phases with capability|imr missing values|imr sigma_mult|xbar_r n=3|xbar_r n=5|xbar_s n=3|xbar_s n=5|xbar_r phases|xbar_r default|p with varying|np constant|c chart$|c chart given center$|u chart|ewma|cusum individuals|cusum k and h|cusum capability)/;
export const cases = [];
for (const c of src) {
  if (!KEEP.test(c.label)) continue;
  cases.push({ platform: 'Control Chart', label: c.label.replace(/^control_chart /, ''), op: c.op, ref: 'control_chart', columns: c.columns, args: c.args });
}
const first = src.find((c) => /imr defaults/.test(c.label));
cases.push({ platform: 'Control Chart', label: 'range constants d2, d3, c4 and the Shewhart chart constants (n = 2..25), by direct integration of the normal distribution, and gamma', op: first.op, ref: 'control_constants', columns: first.columns, args: first.args });
