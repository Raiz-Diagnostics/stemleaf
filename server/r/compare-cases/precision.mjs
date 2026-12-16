// Cases for op precision in ui/kit-r-precision.js against r/op_precision.R: the nested method-of-moments ANOVA
// (balanced and unbalanced), components with Satterthwaite degrees of freedom and chi-square limits, within-laboratory
// and reproducibility, dropped factors, verification against claims. The cases marked "nlme" also carry a base check:
// the same balanced data go through nlme::lme (REML) in R and the standard deviations must agree to 1e-4 relative
// (REML and the method of moments coincide on balanced data when no component is negative).
import { normals } from '../compare-lib.mjs';

export const cases = [];
const add = (label, columns, args, base) => cases.push({ label, op: 'precision', columns, args: { y: 'y', day: 'day', run: 'run', ...args }, ...(base ? { base } : {}) });

// One sample of a study: sites x days x runs x reps. Sizes may be functions for unbalanced designs; drop(i) leaves a result out.
function study({ sites = [null], days = 20, runs = 2, reps = 2, mean = 100, sdSite = 0, sdDay = 2, sdRun = 1, sdRep = 1, seed, drop, sample, dayLabel = (d) => d, runLabel = (r) => r }) {
  const z = normals(4000, seed, 0, 1); let k = 0; const nx = () => z[k++];
  const out = { y: [], day: [], run: [] }; if (sites[0] != null) out.site = []; if (sample) out.sample = [];
  let idx = 0;
  for (const s of sites) {
    const se = s == null ? 0 : sdSite * nx();
    const nd = typeof days === 'function' ? days(s) : days;
    for (let d = 1; d <= nd; d++) {
      const de = sdDay * nx(); const nr = typeof runs === 'function' ? runs(d) : runs;
      for (let r = 1; r <= nr; r++) {
        const re = sdRun * nx(); const np = typeof reps === 'function' ? reps(d, r) : reps;
        for (let q = 1; q <= np; q++) {
          const i = idx++; if (drop && drop(i)) continue;
          out.y.push(Math.round((mean + se + de + re + sdRep * nx()) * 1000) / 1000); out.day.push(dayLabel(d)); out.run.push(runLabel(r));
          if (out.site) out.site.push(s); if (sample) out.sample.push(sample);
        }
      }
    }
  }
  return out;
}
const stack = (...ss) => { const o = {}; for (const k of Object.keys(ss[0])) o[k] = ss.flatMap((s) => s[k]); return o; };

// nlme: the standard deviations of the components outer to inner, then repeatability, from the op's rows
const nlmeCheck = (r, b) => {
  const rep = r.reports[0]; const comp = rep.rows.filter((x) => x.type === 'component');
  if (comp.some((x) => x.negative)) return 'test design has a negative component, nlme is not comparable';
  const mine = [...comp.slice(1).reverse().map((x) => x.std_dev), comp[0].std_dev]; const ref = [].concat(b.sd);
  if (mine.length !== ref.length) return `component count ${mine.length} vs nlme ${ref.length}`;
  for (let i = 0; i < mine.length; i++) if (Math.abs(mine[i] - ref[i]) > 1e-4 * Math.max(Math.abs(mine[i]), Math.abs(ref[i]))) return `component ${i}: ${mine[i]} vs nlme ${ref[i]}`;
  return null;
};
const NLME = { op: 'precision_nlme_reference', check: nlmeCheck };

const ep05 = study({ seed: 4101, mean: 100, sdDay: 2, sdRun: 1.2, sdRep: 1.5 });
add('20 days x 2 runs x 2 replicates, defaults (nlme)', ep05, {}, NLME);
add('20 x 2 x 2, confidence level 90 percent', ep05, { conf_level: 0.9 });
add('20 x 2 x 2, confidence level 99 percent', ep05, { conf_level: 0.99 });
add('20 x 2 x 2, repeatability SD and within-laboratory SD claims', ep05, { claim_repeatability_sd: 2, claim_within_lab_sd: 3.5 });
add('20 x 2 x 2, CV claims that pass', ep05, { claim_repeatability_cv: 3, claim_within_lab_cv: 5 });
add('20 x 2 x 2, CV claims that fail', ep05, { claim_repeatability_cv: 1, claim_within_lab_cv: 1.5 });
add('20 x 2 x 2, all four claims and verify alpha 0.01', ep05, { claim_repeatability_sd: 1.5, claim_repeatability_cv: 1.5, claim_within_lab_sd: 3, claim_within_lab_cv: 3, verify_alpha: 0.01 });
add('20 x 2 x 2, verify alpha 0.2', ep05, { claim_within_lab_cv: 3, verify_alpha: 0.2 });

const ep5b = study({ days: 12, runs: 3, reps: 3, seed: 4102, mean: 55, sdDay: 3, sdRun: 2, sdRep: 1 });
add('12 days x 3 runs x 3 replicates (nlme)', ep5b, {}, NLME);
const big = study({ days: 30, runs: 2, reps: 4, seed: 4103, mean: 250, sdDay: 4, sdRun: 3, sdRep: 2 });
add('30 days x 2 runs x 4 replicates (nlme)', big, {}, NLME);
const small = study({ days: 5, runs: 2, reps: 2, seed: 4104, mean: 20, sdDay: 0.6, sdRun: 0.5, sdRep: 0.7 });
add('5 days x 2 runs x 2 replicates (few days, wide limits)', small, {});

// EP15 style: days with replicates and no run column
const e15 = study({ days: 5, runs: 1, reps: 5, seed: 4105, mean: 80, sdDay: 2, sdRep: 1.2 });
add('5 days x 5 replicates, no run column (nlme)', { y: e15.y, day: e15.day }, { run: undefined }, NLME);
const e15b = study({ days: 8, runs: 1, reps: 3, seed: 4106, mean: 80, sdDay: 3, sdRep: 1.2 });
add('8 days x 3 replicates, no run column, claims', { y: e15b.y, day: e15b.day }, { run: undefined, claim_repeatability_sd: 1.5, claim_within_lab_sd: 4 });

// sites above day
const sit = study({ sites: ['A', 'B', 'C'], days: 5, runs: 2, reps: 3, seed: 4107, mean: 100, sdSite: 3, sdDay: 2, sdRun: 1.5, sdRep: 1 });
add('3 sites x 5 days x 2 runs x 3 replicates (nlme)', sit, { site: 'site' }, NLME);
add('3 sites, reproducibility and claims', sit, { site: 'site', claim_within_lab_cv: 4, claim_repeatability_cv: 1.5 });
const sit2 = study({ sites: ['north', 'south', 'east'], days: 6, runs: 1, reps: 4, seed: 4130, mean: 40, sdSite: 5, sdDay: 2.5, sdRep: 0.8 });
add('3 sites x 6 days x 4 replicates without a run column (nlme)', { y: sit2.y, day: sit2.day, site: sit2.site }, { run: undefined, site: 'site' }, NLME);
const sit3 = study({ sites: ['L1', 'L2', 'L3', 'L4'], days: 3, runs: 2, reps: 2, seed: 4109, mean: 60, sdSite: 4, sdDay: 1, sdRun: 1, sdRep: 1 });
add('4 sites x 3 days x 2 runs x 2 replicates', sit3, { site: 'site' });

// by sample: three levels with different noise, in one table
const lo = study({ seed: 4110, mean: 10, sdDay: 0.4, sdRun: 0.3, sdRep: 0.5, sample: 'low' });
const mid = study({ seed: 4111, mean: 100, sdDay: 2, sdRun: 1.5, sdRep: 1.5, sample: 'mid' });
const hi = study({ seed: 4112, mean: 1000, sdDay: 12, sdRun: 10, sdRep: 14, sample: 'high' });
add('three samples, one report each', stack(lo, mid, hi), { sample: 'sample' });
add('three samples with CV claims', stack(lo, mid, hi), { sample: 'sample', claim_repeatability_cv: 2, claim_within_lab_cv: 3.5 });
add('three samples with SD claims', stack(lo, mid, hi), { sample: 'sample', claim_repeatability_sd: 1, claim_within_lab_sd: 2 });
add('sample levels sorted numerically (10, 2, 100)', stack({ ...lo, sample: lo.sample.map(() => '10') }, { ...mid, sample: mid.sample.map(() => '2') }, { ...hi, sample: hi.sample.map(() => '100') }), { sample: 'sample' });

// unbalanced designs
const ub1 = study({ days: 20, runs: 2, reps: 2, seed: 4113, mean: 100, sdDay: 2, sdRun: 1.2, sdRep: 1.5, drop: (i) => i % 11 === 3 });
add('unbalanced: every 11th result missing', ub1, {});
const ub2 = study({ days: 15, runs: (d) => 1 + (d % 3), reps: (d, r) => 2 + ((d + r) % 3), seed: 4114, mean: 50, sdDay: 3, sdRun: 2, sdRep: 1.1 });
add('unbalanced: runs per day 1 to 3, replicates 2 to 4', ub2, {});
add('unbalanced with claims', ub2, { claim_repeatability_sd: 1.4, claim_within_lab_sd: 3.8 });
const ub3 = study({ sites: ['A', 'B', 'C'], days: (s) => ({ A: 4, B: 6, C: 5 })[s], runs: (d) => 1 + (d % 2), reps: (d, r) => 2 + (r % 2), seed: 4115, mean: 70, sdSite: 3, sdDay: 2, sdRun: 1.5, sdRep: 1 });
add('unbalanced with sites (different days per site)', ub3, { site: 'site' });
const ub4 = study({ days: 10, runs: 1, reps: (d) => 2 + (d % 4), seed: 4116, mean: 30, sdDay: 1.5, sdRep: 0.9 });
add('unbalanced days with unequal replicates, no run column', { y: ub4.y, day: ub4.day }, { run: undefined });
const ub5 = study({ days: 12, runs: 2, reps: 3, seed: 4117, mean: 100, sdDay: 2, sdRun: 1, sdRep: 1.5, drop: (i) => i % 4 === 1 || i % 7 === 2 });
add('unbalanced: a third of the results missing', ub5, {});

// negative components
const noDay = study({ days: 20, runs: 2, reps: 2, seed: 4118, mean: 100, sdDay: 0, sdRun: 1, sdRep: 2 });
add('no day effect: between-day estimate negative, set to 0', noDay, {});
const noRun = study({ days: 20, runs: 2, reps: 2, seed: 4119, mean: 100, sdDay: 2, sdRun: 0, sdRep: 2 });
add('no run effect: between-run estimate negative, set to 0', noRun, {});
const noise = study({ days: 20, runs: 2, reps: 2, seed: 4120, mean: 100, sdDay: 0, sdRun: 0, sdRep: 2 });
add('pure noise: both between estimates negative or small', noise, { claim_within_lab_sd: 2.5 });
add('pure noise with sites', study({ sites: ['A', 'B', 'C'], days: 4, runs: 2, reps: 2, seed: 4121, mean: 100, sdSite: 0, sdDay: 0, sdRun: 0, sdRep: 2 }), { site: 'site' });

// degenerate factors
const oneRun = study({ days: 10, runs: 1, reps: 4, seed: 4122, mean: 90, sdDay: 2, sdRep: 1 });
add('one run per day: run factor dropped and named in the notes', oneRun, {});
const oneDay = study({ days: 1, runs: 3, reps: 3, seed: 4123, mean: 90, sdRun: 2, sdRep: 1 });
add('a single day: day dropped, run and repeatability remain', oneDay, {});
const single = { y: [10.1, 10.4, 9.8, 10.0, 10.2, 9.9], day: [1, 1, 1, 1, 1, 1], run: [1, 1, 1, 1, 1, 1] };
add('a single day and run: repeatability only', single, {});
const oneDaySite = study({ sites: ['A', 'B', 'C', 'D'], days: 1, runs: 1, reps: 4, seed: 4124, mean: 50, sdSite: 2, sdRep: 1 });
add('one day per site: day and run dropped, site and repeatability remain', oneDaySite, { site: 'site' });
const tied = { y: [5, 5, 5, 5, 6, 6, 6, 6, 5, 5, 5, 5, 6, 6, 6, 6], day: [1, 1, 1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 2, 2, 2, 2], run: [1, 1, 2, 2, 1, 1, 2, 2, 1, 1, 2, 2, 1, 1, 2, 2] };
add('identical replicates: zero repeatability variance', tied, {});
add('identical replicates with claims', tied, { claim_repeatability_sd: 0.5, claim_within_lab_cv: 5 });

// labels and missing values
const lab = study({ days: 10, runs: 2, reps: 2, seed: 4125, mean: 100, sdDay: 2, sdRun: 1, sdRep: 1, dayLabel: (d) => `D${d}`, runLabel: (r) => `R${r}` });
add('text day and run labels (radix order D1 D10 D2)', lab, {});
const miss = study({ days: 12, runs: 2, reps: 2, seed: 4126, mean: 100, sdDay: 2, sdRun: 1, sdRep: 1 });
add('missing results and missing day labels are dropped', { y: miss.y.map((v, i) => (i % 13 === 5 ? null : v)), day: miss.day.map((v, i) => (i % 17 === 4 ? null : v)), run: miss.run }, {});
add('result column as text numbers', { y: ep05.y.map((v) => String(v)), day: ep05.day, run: ep05.run }, {});

// scale
const off = study({ days: 15, runs: 2, reps: 2, seed: 4127, mean: 1000000, sdDay: 3, sdRun: 2, sdRep: 1 });
add('large offset (mean 1e6): small variances, CV tiny', off, {});
const zeroMean = study({ days: 12, runs: 2, reps: 2, seed: 4128, mean: 0, sdDay: 1, sdRun: 1, sdRep: 1 });
add('mean near zero', zeroMean, {});
const exactZero = { y: [1, -1, 1, -1, 1, -1, 1, -1], day: [1, 1, 2, 2, 3, 3, 4, 4], run: [1, 1, 1, 1, 1, 1, 1, 1] };
add('mean exactly zero: CV undefined', exactZero, {});
const neg = study({ days: 10, runs: 2, reps: 2, seed: 4129, mean: -40, sdDay: 1.5, sdRun: 1, sdRep: 1 });
add('negative mean: CV uses the absolute mean', neg, { claim_repeatability_cv: 4 });

// samples that cannot be analyzed stay as messages
const tinyG = { y: [1, 2, 3], day: [1, 1, 2], run: [1, 1, 1], sample: ['tiny', 'tiny', 'tiny'] };
add('a sample with fewer than 4 results becomes a message, the others stay', stack({ ...lo, sample: lo.sample }, tinyG), { sample: 'sample' });
const noRep = { y: [1, 2, 3, 4, 5, 6, 7, 8], day: [1, 1, 2, 2, 3, 3, 4, 4], run: [1, 2, 1, 2, 1, 2, 1, 2], sample: ['solo', 'solo', 'solo', 'solo', 'solo', 'solo', 'solo', 'solo'] };
add('a sample with no replicates becomes a message', stack(mid, noRep), { sample: 'sample' });

// errors
add('error: every sample too small', { y: [1, 2, 3], day: [1, 1, 2], run: [1, 1, 1] }, {});
add('error: no replicates anywhere', { y: [1, 2, 3, 4, 5, 6], day: [1, 2, 3, 4, 5, 6], run: [1, 1, 1, 1, 1, 1] }, {});
add('error: day column missing', ep05, { day: undefined });
add('error: y is text', { y: ep05.y.map((v) => (v > 100 ? 'high' : 'low')), day: ep05.day, run: ep05.run }, {});
add('error: day and run are the same column', ep05, { run: 'day' });
add('error: conf_level out of range', ep05, { conf_level: 1.2 });
add('error: verify_alpha out of range', ep05, { verify_alpha: 0 });
add('error: negative claim', ep05, { claim_repeatability_sd: -1 });
add('error: zero claim', ep05, { claim_within_lab_cv: 0 });
add('error: sample column has no levels', { ...ep05, sample: ep05.y.map(() => null) }, { sample: 'sample' });
