// Cases for Diagnostic test performance: the harness inputs of r/compare-cases/diagnostic.mjs without a `by` split (ROC, DeLong,
// cutoff performance, likelihood ratios, kappa, McNemar, calibration) against wilcox.test, prop.test, binom.test, mcnemar.test and
// written-out DeLong, kappa and Hosmer-Lemeshow formulas. Error cases and subgroup splits are not referenced.
import { cases as src } from '../../compare-cases/diagnostic.mjs';

export const cases = src.filter((c) => !/\(error|error\)|\(skipped|by group|by a two-level|missing values|constant score|perfect separation|perfect agreement/.test(c.label) && !c.args.by)
  .map((c) => ({
    platform: 'Diagnostic Test (ROC)', label: c.label.replace(/^diagnostic /, ''), op: c.op, ref: 'diagnostic', columns: c.columns, args: c.args,
    known: /calibration by deciles/.test(c.label) ? [{ path: /^comparisons\[0\]\.(se|lower|upper|correlation)$/, note: 'the two scores are monotone transforms of each other, so the DeLong variance of the AUC difference is exactly 0 (correlation 1); the op reports these as unavailable (null) instead of 0 and 1. The z test is not defined at 0/0 in either.' }] : [],
  }));
