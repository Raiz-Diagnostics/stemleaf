import { z } from 'zod';

const MAX_LEVELS = 60;
const sig = (v, d = 4) => (v == null || Number.isNaN(v) ? 'NA' : Number(v.toPrecision(d)).toString());
const pTxt = (p) => (p == null ? 'NA' : p < 0.0001 ? '<.0001' : p.toFixed(4));
const EVENT_NAMES = ['event', 'dead', 'yes', 'true'];
const CI_NAME = { 'log-log': 'log-log', log: 'log', plain: 'plain' };

// The level of the event column that means "the event happened": the given event_value, else a level named event, dead,
// yes or TRUE (any case), else 1.
function resolveEvent(ds, name, given) {
  const raw = ds.columns[name];
  if (!raw) throw new Error(`unknown column '${name}'; columns are: ${ds.names.join(', ')}`);
  const levels = [...new Set(raw.filter((v) => v != null && v !== '').map(String))];
  if (levels.length < 2) throw new Error(`event column '${name}' has only one value (${levels[0] ?? 'none'}); a survival analysis needs both event and censored rows`);
  if (given != null && given !== '') {
    const g = String(given), gn = Number(g);
    const hit = levels.find((l) => l === g) ?? levels.find((l) => g.trim() !== '' && Number.isFinite(gn) && l.trim() !== '' && Number(l) === gn) ?? levels.find((l) => l.toLowerCase() === g.toLowerCase());
    if (hit == null) throw new Error(`event_value '${g}' does not occur in '${name}' (values: ${levels.slice(0, 8).join(', ')}${levels.length > 8 ? ', ...' : ''})`);
    return hit;
  }
  const named = levels.find((l) => EVENT_NAMES.includes(l.toLowerCase()));
  if (named != null) return named;
  const one = levels.find((l) => l.trim() !== '' && Number(l) === 1);
  if (one != null) return one;
  throw new Error(`cannot tell which value of '${name}' means the event (values: ${levels.slice(0, 8).join(', ')}${levels.length > 8 ? ', ...' : ''}); set event_value`);
}

function medianOf(c) { return c.quantiles.find((q) => q.prob === 0.5); }
function groupLabel(r, i) { return r.grouped ? `${r.group}=${r.levels[i]}` : 'all rows'; }

function survivalText(r, spec, head) {
  const ci = CI_NAME[r.ci_type] ?? r.ci_type;
  let t = `${head}, n ${r.n} (events ${r.events}, censored ${r.censored}). Kaplan-Meier; confidence limits ${ci}. `;
  t += `Median survival (95% CI): ${r.curves.map((c, i) => { const q = medianOf(c); return `${groupLabel(r, i)} ${q.time == null ? 'not reached' : sig(q.time, 5)}${q.time == null ? '' : ` (${q.lower == null ? 'NA' : sig(q.lower, 5)} to ${q.upper == null ? 'NA' : sig(q.upper, 5)})`}`; }).join('; ')}.`;
  if (spec.quantiles !== false) {
    const qs = r.curves.map((c, i) => `${groupLabel(r, i)} ${c.quantiles.filter((q) => q.prob !== 0.5).map((q) => `${q.prob * 100}th ${q.time == null ? 'NA' : sig(q.time, 5)}`).join(', ')}`).join('; ');
    t += ` Quartile times (survival falls to 75% and 25%): ${qs}.`;
  }
  if (r.tests) t += ' ' + r.tests.map((x) => `${x.test} ChiSquare ${sig(x.chisq, 5)}, DF ${x.df}, Prob>ChiSq ${pTxt(x.prob)}.`).join(' ');
  if (r.time_points) t += ` Survival at ${[...new Set(r.time_points.map((p) => p.time))].join(', ')}: ${r.time_points.map((p) => `${groupLabel(r, p.group)} t=${p.time} ${p.surv == null ? 'beyond the last observation' : `${sig(p.surv, 4)} (${sig(p.lower, 3)} to ${sig(p.upper, 3)})`}`).join('; ')}.`;
  if (r.hazard) t += ` Nelson-Aalen cumulative hazard at the last event: ${r.hazard.map((h) => `${r.grouped ? r.levels[r.hazard.indexOf(h)] : 'all'} ${sig(h.cumhaz[h.cumhaz.length - 1], 4)}`).join('; ')}.`;
  const cx = r.cox;
  if (cx && cx.error) t += ` Cox model not fitted: ${cx.error}.`;
  else if (cx) {
    const w = cx.whole_model;
    t += ` Cox proportional hazards (${cx.ties === 'breslow' ? 'Breslow' : 'Efron'} ties, treatment contrasts for nominal covariates against the first sorted level; n ${cx.n}, events ${cx.events}): ` +
      `${cx.terms.map((p) => `${p.term} HR ${sig(p.hazard_ratio, 4)} (95% CI ${sig(p.hr_lower, 3)} to ${sig(p.hr_upper, 3)}, Wald p ${pTxt(p.prob)})`).join('; ')}. ` +
      `Whole model: likelihood ratio ChiSquare ${sig(w.lr_chisq, 5)} (Prob>ChiSq ${pTxt(w.lr_prob)}), score ${sig(w.score_chisq, 5)} (${pTxt(w.score_prob)}), Wald ${sig(w.wald_chisq, 5)} (${pTxt(w.wald_prob)}), DF ${w.df}. ` +
      `Proportional hazards test (Grambsch-Therneau, KM time): ${cx.ph.rows.map((p) => `${p.term} p ${pTxt(p.prob)}`).join(', ')}.`;
    if (cx.warning) t += ` Warning: ${cx.warning}.`;
  }
  return t;
}

// Values near the limits of double precision overflow or underflow in sums of squares: say so.
function checkMagnitude(ds, names) {
  for (const n of names) {
    const v = ds.columns[n]; if (!v || ds.meta.find((c) => c.name === n)?.type !== 'continuous') continue;
    let mx = 0, mn = Infinity;
    for (const x of v) { if (typeof x !== 'number' || !Number.isFinite(x) || x === 0) continue; const a = Math.abs(x); if (a > mx) mx = a; if (a < mn) mn = a; }
    if (mx > 1e100 || mn < 1e-100) throw new Error(`'${n}' holds values beyond 1e100 or below 1e-100 in size; rescale the column (for example divide by a constant in a formula column) before analyzing it`);
  }
}

export default {
  name: 'survival',
  title: 'Survival',
  description: 'Survival analysis and Cox proportional hazards for time-to-event ' +
    'data: overall survival, progression-free survival, relapse-free survival, any follow-up time with censoring. `time` is the follow-up ' +
    'time column (numeric, zero or positive); `event` is the censor indicator column and `event_value` the value meaning the event happened ' +
    '(default: a level named event, dead, yes or TRUE, else 1; every other value is censored). `group` (optional nominal column) draws one ' +
    'Kaplan-Meier curve per level with Greenwood pointwise 95% confidence limits (`ci_type` log-log default, log or plain), the number-at-risk ' +
    'table, the median survival with its 95% CI (Brookmeyer-Crowley) and the quartiles, and the log-rank and Wilcoxon (Gehan-Breslow) tests ' +
    'between groups. `time_points` gives the survival with CIs at chosen times, `hazard` the Nelson-Aalen cumulative hazard. `cox: true` fits ' +
    'Cox proportional hazards (`ties` efron by default, or breslow, the convention of Stata and SAS defaults and of many papers; exact ties are not offered) for `covariates` (continuous or nominal; nominal columns use treatment contrasts against the first ' +
    'sorted level; with a group and no covariates the group is the covariate): hazard ratios with 95% CIs, Wald tests, the likelihood ratio, ' +
    'score and Wald whole-model tests, the baseline survival and a survival-by-covariate plot, Schoenfeld residuals and the ' +
    'proportional-hazards test (Grambsch-Therneau). Competing risks are not supported. Call after load_table.',
  ext: '.slsurv',
  mime: 'application/x-stemleaf-survival',
  ui: 'survival.html',
  promptHint: 'Open a Survival report with the survival tool (dataset="ds_1", time="months", event="status", event_value="dead", group="arm", cox=true, covariates=["age"], filename="os_by_arm"): Kaplan-Meier curves, median survival, log-rank test and Cox hazard ratios.',
  contextNumbers: ['median_survival', 'log_rank_p'],
  input: {
    time: z.string().max(80).optional().describe('Follow-up time column (numeric, >= 0). Omitted: the first continuous column'),
    event: z.string().max(80).optional().describe('Censor indicator column. Omitted: every row is an event'),
    event_value: z.union([z.string().max(80), z.number()]).optional().describe('The value of the event column that means the event happened (default: a level named event, dead, yes or TRUE, else 1); everything else is censored'),
    group: z.string().max(80).optional().describe('Optional nominal column: one Kaplan-Meier curve per level'),
    covariates: z.array(z.string().max(80)).max(12).optional().describe('Cox covariates (continuous or nominal). Nominal columns use treatment contrasts against the first sorted level'),
    nominal_covariates: z.array(z.string().max(80)).max(12).optional().describe('Covariates to treat as nominal even when numeric'),
    ci: z.boolean().optional().describe('Show the pointwise 95% confidence band (default true)'),
    ci_type: z.enum(['log-log', 'log', 'plain']).optional().describe('Kaplan-Meier confidence limits: log-log (default, survfit conf.type), log or plain'),
    show_censor_marks: z.boolean().optional().describe('Draw a tick at every censored time (default true)'),
    risk_table: z.boolean().optional().describe('Number-at-risk table under the time axis (default true)'),
    log_rank: z.boolean().optional().describe('Log-rank and Wilcoxon tests between groups (default true when there are 2 or more groups)'),
    quantiles: z.boolean().optional().describe('Show the quartile times with the median (default true)'),
    km_table: z.boolean().optional().describe('Show the Product-Limit Survival Fit table'),
    time_points: z.array(z.number().min(0)).max(20).optional().describe('Times at which to report the survival with its CI'),
    hazard: z.boolean().optional().describe('Nelson-Aalen cumulative hazard table and plot'),
    ties: z.enum(['efron', 'breslow']).optional().describe('Cox tie handling: efron (default, the survival package default) or breslow (the Stata default). Only changes results when event times are tied; the exact method is not offered.'),
    cox: z.boolean().optional().describe('Fit the Cox proportional hazards model for covariates (or the group)'),
  },
  async run(spec, ctx) {
    const { ds } = ctx;
    const meta = (n) => {
      const m = ds.meta.find((c) => c.name === n);
      if (!m) throw new Error(`unknown column '${n}'; columns are: ${ds.names.join(', ')}`);
      return m;
    };
    const time = spec.time ?? ds.meta.find((c) => c.type === 'continuous')?.name;
    if (!time) throw new Error('time is required (a numeric follow-up time column)');
    if (meta(time).type !== 'continuous') throw new Error(`time '${time}' is not numeric; the follow-up time must be a continuous column`);
    const event = spec.event || null, group = spec.group || null;
    if (event && event === time) throw new Error('time and event must be different columns');
    if (group && (group === time || group === event)) throw new Error('group must differ from time and event');
    if (group) {
      meta(group);
      const lv = new Set(ds.columns[group].filter((v) => v != null && v !== '')).size;
      if (lv > MAX_LEVELS) throw new Error(`'${group}' has more than ${MAX_LEVELS} distinct levels; pick a column with fewer levels`);
    }
    const eventValue = event ? resolveEvent(ds, event, spec.event_value) : null;
    const covariates = [...new Set(spec.covariates ?? [])];
    for (const c of covariates) {
      meta(c);
      if (c === time || c === event) throw new Error(`covariate '${c}' is the time or event column`);
      if (meta(c).type !== 'continuous' || (spec.nominal_covariates ?? []).includes(c)) {
        if (new Set(ds.columns[c].filter((v) => v != null && v !== '')).size > MAX_LEVELS) throw new Error(`covariate '${c}' has more than ${MAX_LEVELS} distinct levels`);
      }
    }
    const nominal = covariates.filter((c) => meta(c).type !== 'continuous' || (spec.nominal_covariates ?? []).includes(c));
    const names = [time, ...(event ? [event] : []), ...(group ? [group] : []), ...covariates];
    const args = { time, event, event_value: eventValue, group, ci_type: spec.ci_type ?? 'log-log', log_rank: spec.log_rank !== false,
      time_points: spec.time_points ?? [], hazard: !!spec.hazard, cox: !!spec.cox, covariates, nominal, ties: spec.ties ?? 'efron' };
    checkMagnitude(ds, names);
    if (spec.cox) {
      const lv = (c) => new Set(ds.columns[c].filter((v) => v != null && v !== '')).size;
      const coefs = (group ? Math.max(0, lv(group) - 1) : 0) + covariates.reduce((a, c) => a + (nominal.includes(c) ? Math.max(0, lv(c) - 1) : 1), 0);
      const rowsOk = ds.columns[time].filter((v) => typeof v === 'number').length;
      if (rowsOk < coefs + 2) throw new Error(`a Cox model with ${coefs} coefficient${coefs === 1 ? '' : 's'} needs at least ${coefs + 2} rows with a time; found ${rowsOk}`);
    }
    const r = await ctx.runR('survival', ctx.columnsOf(ds, [...new Set(names)]), args, { timeoutMs: 300_000 }); // the Cox fit in R takes about 35 to 50 s for 100,000 rows with many ties
    if (r.error) throw new Error(r.error);
    const head = `Survival: ${time}${event ? ` (event ${event} = ${eventValue})` : ' (no event column, every row an event)'}${group ? ` by ${group}` : ''}`;
    let text = survivalText(r, spec, head);
    if (ds.filtered) text += ` Data Filter: ${ds.nrow} of ${ds.nrow_total} rows used.`;
    if (r.n < ds.nrow) text += ` ${ds.nrow - r.n} row(s) with a missing time, event or group were dropped.`;
    return {
      text,
      spec: { ...spec, time, event: event ?? undefined, event_value: eventValue ?? undefined },
      structuredContent: { ...r, columns: ds.meta.map((m) => ({ name: m.name, type: m.type })) },
    };
  },
  async checks(call, ctx) {
    const out = [];
    const { runR } = await import('../lib/r.mjs');
    // Synthetic data built here: Weibull/exponential survival with a known rate, independent exponential censoring.
    const rng = (seed) => () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const synth = (n, seed, { rate = 0.1, hr = 1, groups = null, cens = 0.04, round = 0, miss = false } = {}) => {
      const r = rng(seed), time = [], status = [], grp = [], x = [];
      for (let i = 0; i < n; i++) {
        const gi = groups ? (r() < 0.5 ? 0 : 1) : 0, xi = (r() + r() + r() - 1.5) * 2;
        const lam = rate * (gi ? hr : 1) * Math.exp(0.5 * xi), ev = -Math.log(r() || 1e-12) / lam, cc = -Math.log(r() || 1e-12) / cens;
        let t = Math.min(ev, cc); if (round) t = Math.max(round, Math.round(t / round) * round);
        time.push(miss && i % 15 === 4 ? null : +t.toFixed(5)); status.push(ev <= cc ? 1 : 0); grp.push(groups ? groups[gi] : 'all'); x.push(+xi.toFixed(4));
      }
      return { time, status, grp, x };
    };
    const mkds = (cols) => ({ columns: cols, names: Object.keys(cols), meta: Object.entries(cols).map(([name, v]) => ({ name, type: v.every((q) => q == null || typeof q === 'number') ? 'continuous' : 'nominal' })), nrow: Object.values(cols)[0].length });
    const columnsOf = (ds, names) => Object.fromEntries(names.map((nm) => [nm, ds.columns[nm]]));
    const run = async (cols, spec) => { const o = await this.run({ ...spec }, { ds: mkds(cols), runR, columnsOf, log() {} }); return o; };
    const sc = (o) => o.structuredContent;

    const a = synth(300, 11, { rate: 0.1 });
    const A = await run(a, { time: 'time', event: 'status', time_points: [10], hazard: true });
    const c0 = sc(A).curves[0], st = c0.steps;
    out.push({ label: 'survival KM step function starts at S(0) = 1 with Greenwood SE 0 and is monotone nonincreasing', ok: st.time[0] === 0 && st.surv[0] === 1 && st.se[0] === 0 && st.surv.every((v, i) => i === 0 || v <= st.surv[i - 1] + 1e-15) && st.time.every((v, i) => i === 0 || v > st.time[i - 1]) && st.lower.every((v, i) => v == null || v <= st.surv[i] + 1e-12) && st.upper.every((v, i) => v == null || v >= st.surv[i] - 1e-12), detail: `${st.time.length} steps` });
    const med = medianOf(c0);
    const crossing = st.time[st.surv.findIndex((v) => v <= 0.5)];
    out.push({ label: 'survival median equals the time where the curve first falls to 0.5, inside its CI, near ln 2 / rate for exponential data', ok: Math.abs(med.time - crossing) < 1e-9 && med.lower <= med.time && med.time <= med.upper && Math.abs(med.time - Math.LN2 / 0.1) < 2.5 * (Math.LN2 / 0.1) / Math.sqrt(sc(A).events), detail: `median ${sig(med.time, 4)}, CI ${sig(med.lower, 4)} to ${sig(med.upper, 4)}, true ${sig(Math.LN2 / 0.1, 4)}` });
    const tp = sc(A).time_points[0], sTrue = Math.exp(-0.1 * 10);
    out.push({ label: 'survival at t = 10 matches the exponential truth within 2.5 SE and the CI brackets it', ok: Math.abs(tp.surv - sTrue) < 2.5 * tp.se && tp.lower <= tp.surv && tp.surv <= tp.upper, detail: `S(10) ${sig(tp.surv, 4)} (SE ${sig(tp.se, 3)}), true ${sig(sTrue, 4)}` });
    const hz = sc(A).hazard[0];
    const mi_ = st.surv.findIndex((v) => v <= 0.5), hm = hz.cumhaz[hz.time.indexOf(st.time[mi_])];
    out.push({ label: 'survival Nelson-Aalen hazard increases from 0 and equals about -log S at the median', ok: hz.cumhaz[0] === 0 && hz.cumhaz.every((v, i) => i === 0 || v >= hz.cumhaz[i - 1]) && Math.abs(hm + Math.log(st.surv[mi_])) < 0.08, detail: `H at the median ${sig(hm, 4)}, -log S ${sig(-Math.log(st.surv[mi_]), 4)}` });
    const bounds = [];
    for (const ci_type of ['log-log', 'log', 'plain']) { const o = await run(a, { time: 'time', event: 'status', ci_type }); const t = sc(o).curves[0].table; bounds.push(t.surv.every((s, i) => (t.lower[i] == null || t.lower[i] <= s + 1e-12) && (t.upper[i] == null || t.upper[i] >= s - 1e-12) && (t.lower[i] == null || t.lower[i] >= 0) && (t.upper[i] == null || t.upper[i] <= 1))); }
    out.push({ label: 'survival confidence limits bracket S inside [0, 1] for log-log, log and plain', ok: bounds.every(Boolean), detail: bounds.join() });

    const b = synth(400, 12, { rate: 0.08, hr: 2, groups: ['ctrl', 'trt'] });
    const B = sc(await run(b, { time: 'time', event: 'status', group: 'grp', cox: true }));
    const same = synth(400, 13, { rate: 0.08, groups: ['x', 'y'], hr: 1 });
    const Sm = sc(await run(same, { time: 'time', event: 'status', group: 'grp' }));
    out.push({ label: 'survival log-rank and Wilcoxon p are small for groups with hazard ratio 2 and large for identical groups', ok: B.tests[0].prob < 1e-3 && B.tests[1].prob < 0.01 && Sm.tests[0].prob > 0.01 && Sm.tests[1].prob > 0.01 && B.tests[0].df === 1, detail: `separated ${pTxt(B.tests[0].prob)}, identical ${pTxt(Sm.tests[0].prob)}` });
    const cp = B.cox.terms[0];
    out.push({ label: 'survival Cox recovers log(HR) = log 2 within 2 SE and names the coefficient with the treatment contrast', ok: cp.term === 'grp[trt]' && Math.abs(cp.estimate - Math.log(2)) < 2 * cp.std_error && cp.hr_lower < cp.hazard_ratio && cp.hazard_ratio < cp.hr_upper && B.cox.converged === true, detail: `log HR ${sig(cp.estimate, 4)} (SE ${sig(cp.std_error, 3)}), HR ${sig(cp.hazard_ratio, 4)}` });
    out.push({ label: 'survival Cox whole-model tests agree in size (likelihood ratio, score, Wald) and the baseline survival is a decreasing curve', ok: B.cox.whole_model.df === 1 && Math.abs(B.cox.whole_model.lr_chisq - B.cox.whole_model.wald_chisq) < 0.35 * B.cox.whole_model.lr_chisq && Math.abs(B.cox.whole_model.lr_chisq - B.cox.whole_model.score_chisq) < 0.35 * B.cox.whole_model.lr_chisq && B.cox.baseline.surv.every((v, i) => i === 0 || v <= B.cox.baseline.surv[i - 1]), detail: `LR ${sig(B.cox.whole_model.lr_chisq, 4)}, score ${sig(B.cox.whole_model.score_chisq, 4)}, Wald ${sig(B.cox.whole_model.wald_chisq, 4)}` });
    out.push({ label: 'survival proportional hazards test has a GLOBAL row and one Schoenfeld residual per event; the per-row risk scores match the rows used', ok: B.cox.ph.rows.at(-1).term === 'GLOBAL' && B.cox.schoenfeld.time.length === B.cox.events && B.cox.schoenfeld.residuals[0].length === B.cox.events && B.rows.risk.filter((v) => v != null).length === B.cox.used.length && B.cox.ph.rows[0].prob > 0.001, detail: `PH p ${pTxt(B.cox.ph.rows[0].prob)}` });

    const m3 = { ...synth(300, 14, { rate: 0.1 }), tier: null }; m3.tier = m3.x.map((v) => (v < -0.5 ? 'low' : v < 0.7 ? 'mid' : 'high'));
    const M3 = sc(await run(m3, { time: 'time', event: 'status', cox: true, covariates: ['tier', 'x'] }));
    out.push({ label: 'survival Cox nominal covariate with three levels gives two terms against the first sorted level, plus the continuous covariate, with Wald effect tests', ok: M3.cox.terms.map((p) => p.term).join() === 'tier[low],tier[mid],x' && M3.cox.coding[0].reference === 'high' && M3.cox.effects[0].df === 2 && M3.cox.effects.length === 2 && M3.cox.terms[2].estimate > 0, detail: M3.cox.terms.map((p) => `${p.term} ${sig(p.estimate, 3)}`).join('; ') });
    const T = sc(await run(synth(300, 15, { rate: 0.1, groups: ['a', 'b'], hr: 1.5, round: 2 }), { time: 'time', event: 'status', group: 'grp', cox: true, covariates: ['x'] }));
    const ties = T.curves[0].table.n_event.filter((v) => v > 1).length;
    out.push({ label: 'survival with ties in the event times (times rounded to 2): several tied events per time, Efron Cox converges, events add up', ok: ties > 5 && T.curves.reduce((s, c) => s + c.events, 0) === T.events && T.cox.converged === true && T.cox.iterations <= 20, detail: `${ties} tied time points, ${T.cox.iterations} iterations` });
    const tdata = synth(300, 15, { rate: 0.1, groups: ['a', 'b'], hr: 1.5, round: 2 });
    const Bres = await run(tdata, { time: 'time', event: 'status', group: 'grp', cox: true, covariates: ['x'], ties: 'breslow' });
    const BB = sc(Bres), hrE = T.cox.terms.map((p) => p.hazard_ratio), hrB = BB.cox.terms.map((p) => p.hazard_ratio);
    out.push({ label: 'survival ties breslow: the fit says so, converges, differs from Efron on tied times (by less than 15 percent), and the text names the method; the default is Efron', ok: T.cox.ties === 'efron' && BB.cox.ties === 'breslow' && BB.cox.converged === true && hrB.some((v, i) => Math.abs(v - hrE[i]) > 1e-6) && hrB.every((v, i) => Math.abs(v / hrE[i] - 1) < 0.15) && /Breslow ties/.test(Bres.text) && /Efron ties/.test((await run(tdata, { time: 'time', event: 'status', group: 'grp', cox: true, covariates: ['x'] })).text), detail: `HR Efron ${hrE.map((v) => v.toFixed(4))}, Breslow ${hrB.map((v) => v.toFixed(4))}` });
    const ne = { time: [2, 3, 4, 5, 6, 7, 8, 9, 3.5, 4.5, 5.5, 8.5, 9.5], status: [1, 0, 1, 1, 0, 1, 1, 1, 0, 0, 0, 0, 0], grp: ['a', 'a', 'a', 'a', 'a', 'a', 'a', 'a', 'b', 'b', 'b', 'b', 'b'] };
    const NE = sc(await run(ne, { time: 'time', event: 'status', group: 'grp' }));
    out.push({ label: 'survival a group with no events stays at S = 1 with no median and the log-rank test still runs', ok: NE.curves[1].events === 0 && NE.curves[1].table.surv.every((v) => v === 1) && medianOf(NE.curves[1]).time == null && NE.tests[0].df === 1 && NE.tests[0].prob > 0, detail: `median b ${medianOf(NE.curves[1]).time}` });
    const mi = await run(synth(150, 16, { rate: 0.1, miss: true }), { time: 'time', event: 'status' });
    out.push({ label: 'survival drops rows with a missing time and says so', ok: sc(mi).n === 150 - 10 && sc(mi).n_total === 150 && /10 row\(s\)/.test(mi.text), detail: `n ${sc(mi).n}` });
    const neg = await run({ time: [1, -2, 3, 4], status: [1, 0, 1, 1] }, { time: 'time', event: 'status' }).then(() => null, (e) => e.message);
    const one = await run({ time: [1, 2, 3, 4], status: [1, 1, 1, 1] }, { time: 'time', event: 'status' }).then(() => null, (e) => e.message);
    out.push({ label: 'survival errors on negative times and on an event column with a single value', ok: /negative/.test(neg ?? '') && /only one value/.test(one ?? ''), detail: `${(neg ?? '').slice(0, 50)} | ${(one ?? '').slice(0, 50)}` });
    const ev1 = await run({ time: [1, 2, 3, 4, 5, 6], st: ['alive', 'dead', 'alive', 'dead', 'dead', 'alive'] }, { time: 'time', event: 'st' });
    out.push({ label: 'survival picks the level named dead as the event when event_value is not given', ok: sc(ev1).event_value === 'dead' && sc(ev1).events === 3 && /median survival/i.test(ev1.text), detail: `event_value ${sc(ev1).event_value}` });
    const rt = B.risk_table;
    out.push({ label: 'survival number-at-risk table starts at the group sizes and never increases', ok: rt.times[0] === 0 && rt.groups.every((g, i) => g.n_risk[0] === B.curves[i].n && g.n_risk.every((v, j) => j === 0 || v <= g.n_risk[j - 1])) && B.rows.time.length === B.n && B.rows.g.length === B.n && B.rows.surv.length === B.n, detail: `ticks ${rt.times.join(',')}` });
    const tx = (await run(b, { time: 'time', event: 'status', group: 'grp', cox: true })).text;
    out.push({ label: 'survival text carries the median survival with CI, the log-rank p and the hazard ratios', ok: /Median survival [(]95% CI[)]/.test(tx) && /Log-Rank ChiSquare/.test(tx) && /HR /.test(tx), detail: tx.slice(0, 80) });

    // through the server: measures (qc = fail as the event), the Data Filter and the defaults
    const sv = await call({ dataset: ctx.dataset2, filename: 'chk_surv', time: 'score', event: 'qc', event_value: 'fail', group: 'group', hazard: true, time_points: [55] });
    const S = sv.structuredContent ?? {};
    out.push({ label: 'survival through the server on measures: three groups, log-rank DF 2, curves with steps and censor marks', ok: S.curves?.length === 3 && S.tests?.[0]?.df === 2 && S.curves.every((c) => c.steps.time.length >= 1) && S.n === 120 && Array.isArray(S._table?.names) && S.columns?.length === 8, detail: sv.content?.[0]?.text?.slice(0, 90) });
    const sf = await call({ dataset: ctx.dataset2, filename: 'chk_surv', time: 'score', event: 'qc', event_value: 'fail', group: 'group', filter: [{ column: 'group', in: ['ctrl', 'high'] }] });
    out.push({ label: 'survival Data Filter keeps two groups: log-rank DF 1 and fewer rows', ok: sf.structuredContent?.curves?.length === 2 && sf.structuredContent?.tests?.[0]?.df === 1 && sf.structuredContent?._nrow < 120 && /rows used/.test(sf.content?.[0]?.text ?? ''), detail: `n ${sf.structuredContent?.n}` });
    const sd = await call({ dataset: ctx.dataset, filename: 'chk_surv' });
    out.push({ label: 'survival with no arguments falls back to the first continuous column with every row an event', ok: !sd.isError && sd.structuredContent?.time === 'age' && sd.structuredContent?.events === 48, detail: sd.content?.[0]?.text?.slice(0, 80) });
    const sb = await call({ dataset: ctx.dataset2, filename: 'chk_surv', time: 'score', event: 'qc', event_value: 'maybe' });
    out.push({ label: 'survival event_value that is not in the event column is an error naming the values', ok: sb.isError === true && /does not occur/.test(sb.content?.[0]?.text ?? ''), detail: sb.content?.[0]?.text?.slice(0, 80) });
    return out;
  },
};
