// Checks the probit hit-rate fit of op limit_of_detection against R's own tools, not against our own port:
//   glm(cbind(hits, misses) ~ log10(conc), family = binomial(link = "probit"))   coefficients, standard errors, deviance, Pearson chi-square
//   MASS::dose.p(fit, p = ...)                                                   the log10 concentration at each detection level and its standard error
// The op stops its iteratively reweighted least squares by the glm.fit rule (relative deviance change below 1e-8), the same rule as
// the default glm(), so the two agree to about 1e-8. Against a glm run to full convergence (epsilon 1e-14) the coefficients differ by up to
// about 1e-4, which is what that stopping rule leaves. The JavaScript port is held to 1e-9 against the op by node r/compare.mjs limit_of_detection.
//   node r/lod-reference.mjs
import { runR } from '../lib/r.mjs';
import { loadEngine } from './compare-lib.mjs';

const levels = [0.9, 0.95, 0.99];
const tables = {
  'demo-like (20 per level)': { c: [1, 2, 5, 10, 20, 50, 100], h: [0, 2, 4, 9, 16, 19, 20], n: Array(7).fill(20) },
  'unequal trials with a zero level': { c: [0, 3, 10, 30, 100, 300], h: [1, 1, 7, 18, 30, 16], n: [10, 12, 24, 30, 30, 16] },
  'three levels': { c: [1, 4, 16], h: [2, 6, 9], n: [10, 10, 10] },
  'poor fit': { c: [1, 3, 10, 30, 100, 300], h: [3, 9, 2, 8, 3, 10], n: Array(6).fill(10) },
  'large counts': { c: [1, 2, 4, 8, 16, 32], h: [40, 160, 470, 810, 960, 995], n: Array(6).fill(1000) },
};
const rel = (a, b) => Math.abs(a - b) / Math.max(1e-12, Math.abs(a), Math.abs(b));
const R = loadEngine();
let bad = 0, hasMass = true;
for (const [name, t] of Object.entries(tables)) {
  const args = { mode: 'probit', conc: 'c', hits: 'h', trials: 'n', hit_level: 0.99, alpha: 0.05 };
  const mine = await runR('limit_of_detection', t, args), js = await R.runR('limit_of_detection', t, args);
  const ref = await runR('lod_reference', t, { ...args, levels });
  if (mine.error || ref.error) { console.log(`FAIL  ${name}: ${mine.error || ref.error}`); bad++; continue; }
  const f = mine.fit, pairs = [['intercept', f.intercept, ref.intercept], ['slope', f.slope, ref.slope], ['se intercept', f.se_intercept, ref.se_intercept], ['se slope', f.se_slope, ref.se_slope],
    ['covariance', f.cov.v01, ref.v01], ['deviance', f.deviance, ref.deviance], ['null deviance', f.null_deviance, ref.null_deviance], ['Pearson chi-square', f.pearson, ref.pearson], ['df', f.df, ref.df]];
  if (ref.dose_p) for (const lv of ref.dose_p) {
    const l = mine.lod.find((x) => Math.abs(x.level - lv.level) < 1e-12);
    if (l) pairs.push([`log10 conc at ${lv.level}`, l.log10, lv.log10], [`se of it at ${lv.level}`, l.se_log10, lv.se]);
  } else hasMass = false;
  const worst = pairs.map(([k, a, b]) => [k, rel(a, b)]).sort((p, q) => q[1] - p[1])[0];
  const jsWorst = rel(js.fit.slope, mine.fit.slope);
  const tight = Math.max(rel(f.intercept, ref.tight_intercept), rel(f.slope, ref.tight_slope));
  const ok = worst[1] < 1e-8 && tight < 1e-3 && jsWorst < 1e-9;
  if (!ok) bad++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}: ${pairs.length} quantities against glm${ref.dose_p ? ' and MASS::dose.p' : ''}, worst relative difference ${worst[1].toExponential(2)} (${worst[0]}); against the fully converged glm ${tight.toExponential(2)}`);
}
if (!hasMass) console.log('NOTE  MASS is not installed: the detection limits were not compared with MASS::dose.p');
console.log(bad ? `\n${bad} reference comparison(s) failed.` : '\nAll probit reference comparisons passed.');
process.exit(bad ? 1 : 0);
