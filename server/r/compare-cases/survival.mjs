// Cases for op survival (Kaplan-Meier, log-rank and Wilcoxon tests, quantiles, Nelson-Aalen hazard and Cox proportional
// hazards with Efron ties) in ui/kit-r-survival.js against r/op_survival.R. Data are synthetic with seeded generators:
// exponential and Weibull survival, independent censoring, rounded times for ties.
import { measures, col, rng, normals } from '../compare-lib.mjs';

export const cases = [];
const pick = (o, ...n) => Object.fromEntries(n.map((k) => [k, o[k]]));
const add = (label, columns, args) => cases.push({ label, op: 'survival', columns, args });

/** n rows: Weibull(shape, scale * exp(-lp / shape)) event times, exponential censoring with the given mean ratio. */
function gen(n, seed, { shape = 1, scale = 10, groups = null, hr = [], censor = 0.3, round = 0, covs = false } = {}) {
  const r = rng(seed), time = [], status = [], grp = [], x1 = normals(n, seed + 1, 50, 10), x2 = normals(n, seed + 2, 0, 1), sex = [], tier = [];
  for (let i = 0; i < n; i++) {
    const gI = groups ? Math.floor(r() * groups.length) : 0;
    const male = r() < 0.5, tr = ['lo', 'mid', 'hi'][Math.floor(r() * 3)];
    let lp = groups ? Math.log(hr[gI] ?? 1) : 0;
    if (covs) lp += 0.03 * (x1[i] - 50) - 0.4 * x2[i] + (male ? 0.5 : 0) + (tr === 'mid' ? 0.3 : tr === 'hi' ? 0.7 : 0);
    const u = r() || 1e-12, ev = scale * Math.pow(-Math.log(u) * Math.exp(-lp), 1 / shape);
    const c = -Math.log(r() || 1e-12) * scale / censor * (censor > 0 ? 1 : 0);
    let t = censor > 0 && c < ev ? c : ev, s = censor > 0 && c < ev ? 0 : 1;
    if (round) t = Math.max(round, Math.round(t / round) * round);
    time.push(+t.toFixed(6)); status.push(s); grp.push(groups ? groups[gI] : 'all'); sex.push(male ? 'M' : 'F'); tier.push(tr);
  }
  return { time, status, grp, x1, x2, sex, tier };
}
const base = { time: 'time', event: 'status', event_value: '1', ci_type: 'log-log', log_rank: true, quantiles: true, time_points: [] };

const a = gen(120, 101, { scale: 12, censor: 2 });
add('survival one curve, exponential with censoring (log-log)', pick(a, 'time', 'status'), { ...base, time_points: [5, 10, 20], hazard: true });
const b = gen(160, 102, { scale: 10, groups: ['ctrl', 'trt'], hr: [1, 2.2], censor: 1.5 });
add('survival two groups with a known hazard ratio (log-rank and Wilcoxon)', pick(b, 'time', 'status', 'grp'), { ...base, group: 'grp', time_points: [3, 8, 15], hazard: true });
add('survival two groups, log confidence limits', pick(b, 'time', 'status', 'grp'), { ...base, group: 'grp', ci_type: 'log', time_points: [4, 12] });
add('survival two groups, plain confidence limits', pick(b, 'time', 'status', 'grp'), { ...base, group: 'grp', ci_type: 'plain', time_points: [4, 12] });
const w = gen(210, 103, { shape: 1.8, scale: 9, groups: ['A', 'B', 'C'], hr: [1, 1.6, 0.6], censor: 1.2 });
add('survival three Weibull groups', pick(w, 'time', 'status', 'grp'), { ...base, group: 'grp', hazard: true, time_points: [2, 6, 10, 14] });
add('survival three Weibull groups, plain limits, no log-rank', pick(w, 'time', 'status', 'grp'), { ...base, group: 'grp', ci_type: 'plain', log_rank: false });
const h = gen(150, 104, { scale: 8, groups: ['x', 'y'], hr: [1, 1.4], censor: 0.25 });
add('survival heavy censoring (most rows censored)', pick(h, 'time', 'status', 'grp'), { ...base, group: 'grp', hazard: true, time_points: [2, 5] });
const ties = gen(140, 105, { scale: 6, groups: ['p', 'q'], hr: [1, 1.8], censor: 1.5, round: 1 });
add('survival with many ties in the event times', pick(ties, 'time', 'status', 'grp'), { ...base, group: 'grp', hazard: true, time_points: [1, 3, 5] });
add('survival time points before the first time and beyond the last', pick(b, 'time', 'status', 'grp'), { ...base, group: 'grp', time_points: [0, 0.001, 5, 1000] });
// a group with no events (all censored) and a group where the last observation is an event
const noev = { time: [2, 3, 4, 5, 6, 7, 8, 9, 3.5, 4.5, 5.5, 8.5, 9.5], status: [1, 0, 1, 1, 0, 1, 1, 1, 0, 0, 0, 0, 0], grp: ['a', 'a', 'a', 'a', 'a', 'a', 'a', 'a', 'b', 'b', 'b', 'b', 'b'] };
add('survival a group with no events', noev, { ...base, group: 'grp', time_points: [4, 9], hazard: true });
add('survival every observation an event (S reaches 0)', { time: [1, 2, 2, 3, 5, 8], status: [1, 1, 1, 1, 1, 1] }, { ...base, time_points: [2, 8] });
add('survival string event column with event_value', { time: a.time, st: a.status.map((v) => (v ? 'dead' : 'alive')) }, { time: 'time', event: 'st', event_value: 'dead', ci_type: 'log-log', time_points: [6] });
const miss = { time: b.time.map((v, i) => (i % 17 === 3 ? null : v)), status: b.status.map((v, i) => (i % 13 === 5 ? null : v)), grp: b.grp.map((v, i) => (i % 19 === 7 ? null : v)) };
add('survival missing values in time, event and group', miss, { ...base, group: 'grp', time_points: [5] });
add('survival no event column (every row an event)', pick(a, 'time'), { time: 'time', ci_type: 'log' });
add('survival measures: score as time, qc fail as the event, by group', col(measures, 'score', 'qc', 'group'), { time: 'score', event: 'qc', event_value: 'fail', group: 'group', ci_type: 'log-log', time_points: [50, 60], hazard: true });

// Cox
const c = gen(180, 106, { scale: 10, censor: 1.5, covs: true });
add('cox one continuous covariate', pick(c, 'time', 'status', 'x1'), { ...base, cox: true, covariates: ['x1'] });
add('cox two continuous covariates', pick(c, 'time', 'status', 'x1', 'x2'), { ...base, cox: true, covariates: ['x1', 'x2'] });
add('cox nominal covariate with three levels (treatment contrasts)', pick(c, 'time', 'status', 'tier'), { ...base, cox: true, covariates: ['tier'], nominal: ['tier'] });
add('cox mixed continuous and nominal covariates', pick(c, 'time', 'status', 'x1', 'x2', 'sex', 'tier'), { ...base, cox: true, covariates: ['x1', 'sex', 'tier', 'x2'], nominal: ['sex', 'tier'] });
const ct = gen(150, 107, { scale: 6, censor: 1.5, covs: true, round: 1 });
add('cox with many tied event times (Efron)', pick(ct, 'time', 'status', 'x1', 'sex'), { ...base, cox: true, covariates: ['x1', 'sex'], nominal: ['sex'] });
add('cox with many tied event times, Breslow ties', pick(ct, 'time', 'status', 'x1', 'sex'), { ...base, cox: true, covariates: ['x1', 'sex'], nominal: ['sex'], ties: 'breslow' });
add('cox with heavy ties (times rounded to 2), Breslow ties, three covariates', (() => { const s = gen(200, 111, { scale: 5, censor: 1.5, covs: true, round: 2 }); return pick(s, 'time', 'status', 'x1', 'x2', 'tier'); })(), { ...base, cox: true, covariates: ['x1', 'x2', 'tier'], nominal: ['tier'], ties: 'breslow' });
// Gehan-Breslow weights are the number at risk: its square times the deaths at one time passed an R integer (about 2.1e9) from roughly
// 1,500 at risk and gave an error in R only; the op now counts in doubles.
const heavy = (() => { const r = rng(4242), time = [], status = [], grp = []; for (let i = 0; i < 6000; i++) { time.push(1 + Math.floor(r() * 20)); status.push(r() < 0.8 ? 1 : 0); grp.push(r() < 0.5 ? 'a' : 'b'); } return { time, status, grp }; })();
add('log-rank and Wilcoxon with 6000 rows and heavy ties (weights squared exceed an integer)', heavy, { ...base, group: 'grp' });
add('cox group only, tied times, Breslow ties', pick(ties, 'time', 'status', 'grp'), { ...base, group: 'grp', cox: true, ties: 'breslow' });
add('cox without ties in the data: Breslow equals Efron', pick(c, 'time', 'status', 'x1', 'x2'), { ...base, cox: true, covariates: ['x1', 'x2'], ties: 'breslow' });
add('cox ties efron given explicitly equals the default', pick(ct, 'time', 'status', 'x1', 'sex'), { ...base, cox: true, covariates: ['x1', 'sex'], nominal: ['sex'], ties: 'efron' });
add('cox group only (the group is the covariate)', pick(b, 'time', 'status', 'grp'), { ...base, group: 'grp', cox: true });
add('cox with groups and a covariate', { ...pick(b, 'time', 'status', 'grp'), age: normals(160, 108, 60, 8) }, { ...base, group: 'grp', cox: true, covariates: ['age'] });
add('cox strong effect (more Newton iterations)', (() => { const s = gen(120, 109, { scale: 10, censor: 1.2, covs: true }); return { time: s.time, status: s.status, z: s.x1.map((v) => (v - 50) / 3) }; })(), { ...base, cox: true, covariates: ['z'] });
const cm = { ...pick(c, 'time', 'status', 'x1', 'sex'), x1: c.x1.map((v, i) => (i % 11 === 2 ? null : v)), sex: c.sex.map((v, i) => (i % 23 === 5 ? null : v)) };
add('cox missing values in the covariates', cm, { ...base, cox: true, covariates: ['x1', 'sex'], nominal: ['sex'] });
add('cox collinear covariates (error inside the cox result)', { ...pick(c, 'time', 'status', 'x1'), x1b: c.x1.map((v) => 2 * v + 3) }, { ...base, cox: true, covariates: ['x1', 'x1b'] });
add('cox constant covariate (error inside the cox result)', { ...pick(c, 'time', 'status'), k: c.time.map(() => 4) }, { ...base, cox: true, covariates: ['k'] });
add('cox needs covariates or a group', pick(c, 'time', 'status'), { ...base, cox: true });
add('cox a level with a single event (large but finite coefficient)', { time: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16], status: [1, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 0, 1, 0], g: ['a', 'b', 'a', 'b', 'a', 'a', 'b', 'a', 'a', 'b', 'a', 'a', 'b', 'a', 'b', 'b'], x: normals(16, 110) }, { ...base, cox: true, covariates: ['g', 'x'], nominal: ['g'] });

// errors
add('survival negative time (error)', { time: [1, -2, 3, 4], status: [1, 0, 1, 1] }, { ...base });
add('survival event column with one value (error)', { time: [1, 2, 3, 4, 5], status: [1, 1, 1, 1, 1] }, { ...base });
add('survival event value that never occurs (error)', { time: [1, 2, 3, 4, 5], status: [0, 0, 1, 0, 1] }, { ...base, event_value: '2' });
add('survival ties must be efron or breslow (error)', { time: [1, 2, 3, 4, 5], status: [1, 0, 1, 1, 0], x: [1, 2, 3, 4, 5.5] }, { ...base, cox: true, covariates: ['x'], ties: 'exact' });
add('survival too few rows (error)', { time: [1], status: [1] }, { ...base });
