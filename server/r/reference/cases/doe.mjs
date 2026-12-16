// Cases for Design of Experiments: the designs, evaluations and analyses of r/compare-cases/doe.mjs.
//  analyze   against lm on the coded model matrix, plus Lenth's pseudo standard error (reference/doe.R);
//  design    the resolution of each fractional design recomputed from the design the op returned (the products of its columns);
//  evaluate  power (noncentral F), relative standard errors, log determinant and D efficiency recomputed from the same design.
// Randomization, D-optimal search and the fraction-of-design-space sample use the op's own seeded generator and are not referenced.
import { cases as src } from '../../compare-cases/doe.mjs';
import { runR } from '../../../lib/r.mjs';

export const cases = [];
const P = 'Design of Experiments';
const byTerm = (arr) => Object.fromEntries((arr ?? []).map((r) => [r.term, r]));
const mapAnalyze = (o) => ({ reports: o.reports.map((r) => ({ ...r, parameter_estimates: byTerm(r.parameter_estimates), effect_tests: byTerm(r.effect_tests) })) });
const cols = (d) => Object.fromEntries(d.columns.map((n, j) => [n, d.actual.map((r) => r[j])]));
const evalArgs = (a) => ({ factors: a.factors, model_type: a.model_type, terms: a.terms, alpha: a.alpha, anticipated: a.anticipated });

for (const c of src) {
  if (/error|bad response|too few|unknown response|singular|inferred/.test(c.label)) continue;
  const mode = c.args.mode;
  if (mode === 'analyze') {
    cases.push({ platform: P + ': analyze', label: c.label.replace(/^doe analyze /, ''), op: c.op, ref: 'doe_analyze', columns: c.columns, args: c.args, map: mapAnalyze });
  } else if (mode === 'design' && c.args.design === 'fractional') {
    cases.push({ platform: P + ': design', label: 'resolution and run count: ' + c.label.replace(/^doe design /, ''), op: c.op, ref: 'doe_design', columns: c.columns, args: c.args,
      refFrom: async (o) => ({ columns: {}, args: { design: 'fractional', coded: o.coded } }) });
  } else if (mode === 'evaluate' && Object.keys(c.columns).length === 0) {
    cases.push({ platform: P + ': evaluate', label: c.label.replace(/^doe evaluate /, ''), op: c.op, ref: 'doe_evaluate', columns: c.columns, args: c.args,
      refFrom: async () => { const d = await runR('doe', {}, { ...c.args, mode: 'design' }); return { columns: cols(d), args: evalArgs(c.args) }; } });
  } else if (mode === 'evaluate') {
    cases.push({ platform: P + ': evaluate', label: c.label.replace(/^doe evaluate /, ''), op: c.op, ref: 'doe_evaluate', columns: c.columns, args: c.args,
      refFrom: async () => ({ columns: c.columns, args: evalArgs(c.args) }) });
  }
}
