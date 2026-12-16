import { z } from 'zod';

const MODES = ['classical', 'probit', 'loq'];
const sig = (v, d = 4) => (v == null || Number.isNaN(v) ? 'NA' : Number(Number(v).toPrecision(d)).toString());
const BLANK_RE = /^(blank|blanks|neg|negative|zero|nc|ntc|none|0)$/i;
const DETECTED_RE = /^(1|yes|y|true|t|detected|detect|positive|pos|hit|reactive)$/i;
const levelsOf = (ds, name) => [...new Set((ds.columns[name] ?? []).filter((v) => v != null && v !== '').map(String))].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

function classicalText(r) {
  const o = r.overall;
  let t = `Limit of Blank and Limit of Detection, classical (Armbruster and Pry 2008; not a claim of CLSI compliance), ${r.n} results: ` +
    `${o.n_blank} blanks, LoB ${sig(o.lob_nonparametric)} nonparametric (rank ${sig(o.lob_rank, 5)}) and ${sig(o.lob_parametric)} parametric (mean ${sig(o.blank_mean)} + ${r.z} SD ${sig(o.blank_sd)}); LoB used: ${r.lob_method}. `;
  if (o.message) return t + `LoD not computed: ${o.message}.`;
  t += `${o.n_low} low-level results in ${o.n_samples} samples, pooled SD ${sig(o.sd_pooled)} (${o.df} df), c_p ${sig(o.c_p, 5)}; LoD = LoB + c_p SD = ${sig(o.lod)} ` +
    `(${sig(o.lod_nonparametric)} with the nonparametric LoB, ${sig(o.lod_parametric)} with the parametric one). ${sig(100 * o.frac_low_at_or_below_lob, 3)}% of the low-level results are at or below the LoB.`;
  if (r.max_lot) t += ` By reagent lot ${r.lots.map((l) => `${l.lot} LoD ${sig(l.lod)}`).join(', ')}; the maximum is ${sig(r.max_lot.lod)} (lot ${r.max_lot.lot}).`;
  return t;
}
function probitText(r) {
  const f = r.fit;
  let t = `Limit of Detection by probit hit-rate regression on log10 ${r.conc} (${r.n} replicates, ${r.levels.length} levels, ${f.n_levels} above zero): ` +
    `probit(detection) = ${sig(f.intercept)} + ${sig(f.slope)} log10(conc) (std errors ${sig(f.se_intercept)}, ${sig(f.se_slope)}). `;
  if (r.lod_message) return t + `${r.lod_message}.`;
  t += r.lod.map((l) => `${sig(100 * l.level, 4)}% detection at ${sig(l.conc, 5)} (${sig(100 * (1 - r.alpha), 3)}% CI ${sig(l.lower, 4)} to ${sig(l.upper, 4)}, delta method on log10)`).join('; ') + '. ';
  t += f.df >= 1 ? `Deviance ${sig(f.deviance, 5)} on ${f.df} df (Prob > ChiSq ${sig(f.p_deviance, 3)}), Pearson ${sig(f.pearson, 5)} (Prob ${sig(f.p_pearson, 3)}).` : 'Too few levels for a goodness-of-fit test.';
  return t;
}
function loqText(r) {
  let t = `Precision profile and Limit of Quantitation (${r.n} results, ${r.levels.length} levels, CV target ${sig(r.cv_target)}%${r.bias_goal != null ? `, bias goal ${sig(r.bias_goal)}%` : ''}): `;
  t += r.loq ? `LoQ ${sig(r.loq.conc, 5)}${r.loq.all_higher_meet ? '' : ' (a higher level fails the goal)'}. ` : 'no level meets the goal. ';
  t += r.levels.map((l) => `${sig(l.conc, 4)}: CV ${l.cv == null ? 'NA' : sig(l.cv, 3) + '%'}${l.bias_pct == null ? '' : `, bias ${sig(l.bias_pct, 3)}%`}`).join('; ') + '.';
  if (r.power) t += ` Power fit CV% = ${sig(r.power.a, 4)} conc^${sig(r.power.b, 3)} (R2 ${sig(r.power.rsquare, 3)})${r.power.conc_at_target != null ? `, fitted CV reaches the target at ${sig(r.power.conc_at_target, 4)}${r.power.extrapolated ? ' (extrapolated)' : ''}` : ''}.`;
  return t;
}

export default {
  name: 'limit_of_detection',
  title: 'Limit of Detection',
  description: 'The detection-capability study of a diagnostic assay in one tile with three modes (mode). ' +
    'CLASSICAL (mode "classical"): blank results give the Limit of Blank (LoB), both nonparametric (the 95th percentile at rank position 0.5 + 0.95 B with interpolation) and parametric (mean + 1.645 SD); ' +
    'low-level samples give the pooled SD and LoD = LoB + c_p SD_L with c_p = 1.645 / (1 - 1 / (4 (L - J))), L results in J samples (Armbruster and Pry 2008, Clin Biochem Rev 29 Suppl 1: S49-S52, give LoD = LoB + 1.645 SD; c_p is the usual small-sample correction of the pooled SD and tends to 1.645 as L - J grows). ' +
    'Roles: y (result), type (column that tells blanks from low-level samples) with blank_level (default: a level named blank, negative or zero), sample (low-level sample id; default each non-blank level of type is a sample), ' +
    'optional lot (reagent lot: LoB and LoD per lot and the maximum), lob_method (nonparametric default, or parametric: which LoB enters the LoD; both are shown). ' +
    'PROBIT (mode "probit"): hit rate by concentration from a detected column (detected, with detected_level; default a level such as 1, yes, detected or positive) or from hits and trials columns, plus conc: ' +
    'hit-rate table with Wilson intervals, probit regression of the detected fraction on log10 concentration by iteratively reweighted least squares (as R\'s glm with the probit link; concentration zero is shown but kept out of the fit), ' +
    'the concentration at 95% detection and at hit_level with a delta-method confidence interval on the log10 scale, deviance and Pearson goodness of fit, and the fitted curve with a pointwise band. ' +
    'LOQ (mode "loq"): conc and y (replicate results at each level), optional assigned (the reference value of each result) and bias_goal (percent): precision profile (CV by level, optional bias), ' +
    'cv_target (percent, default 20) and the lowest level meeting the goals (the LoQ), plus a power fit of CV on concentration (power_fit) and the concentration where the fitted CV reaches the target. ' +
    'These are the published methods named above, not a claim of compliance with a standard; the delta-method interval is symmetric on the log scale and an approximation, and the 1.645 constant is the rounded 95th normal percentile. ' +
    'Mode defaults from the roles given (detected or hits: probit; type: classical; conc with y: loq). Call after load_table.',
  ext: '.sllod',
  mime: 'application/x-stemleaf-lod',
  ui: 'limit_of_detection.html',
  promptHint: 'Open a detection-capability study with the limit_of_detection tool (dataset="ds_1", mode="probit", conc="copies", detected="call", detected_level="detected", filename="lod_study"); modes: classical (LoB and LoD from blanks and low samples), probit (hit rate), loq (precision profile).',
  contextNumbers: ['lob', 'lod', 'loq', 'slope'],
  // check-standalone.mjs: its own hit-rate table (replicates per concentration) and the filter for the in-document rerun
  standalone: {
    args: { mode: 'probit', conc: 'conc', detected: 'detected', detected_level: 'detected' },
    csv: ['conc,detected'].concat([0, 1, 2, 5, 10, 20, 50, 100].flatMap((c, i) => Array.from({ length: 10 }, (_, k) => `${c},${k < [0, 1, 3, 5, 7, 9, 10, 10][i] ? 'detected' : 'not detected'}`))).join('\n'),
    filter: [{ column: 'conc', min: 2 }],
    n: (sc) => sc.n,
  },
  input: {
    mode: z.enum(MODES).optional().describe('classical (LoB and LoD from blanks and low-level samples), probit (hit-rate regression) or loq (precision profile). Default from the roles given.'),
    y: z.string().max(80).optional().describe('Result column (continuous): classical and loq modes'),
    type: z.string().max(80).optional().describe('Classical: column that tells blank results from low-level samples'),
    blank_level: z.string().max(80).optional().describe('Classical: the value of the type column that marks a blank (default: a level named blank, negative, zero or none)'),
    sample: z.string().max(80).optional().describe('Classical: low-level sample id (the J samples of the pooled SD). Default: each non-blank level of type is a sample'),
    lot: z.string().max(80).optional().describe('Classical: reagent lot; LoB and LoD per lot and their maximum'),
    lob_method: z.enum(['nonparametric', 'parametric']).optional().describe('Classical: which LoB enters the LoD (default nonparametric); both are reported'),
    conc: z.string().max(80).optional().describe('Probit and loq: concentration column (continuous; probit keeps concentration 0 out of the fit)'),
    detected: z.string().max(80).optional().describe('Probit: detected / not detected column (two values)'),
    detected_level: z.string().max(80).optional().describe('Probit: the value of the detected column that counts as detected (default: 1, yes, true, detected, positive, hit or reactive)'),
    hits: z.string().max(80).optional().describe('Probit: column of detected counts per row (with trials), instead of detected'),
    trials: z.string().max(80).optional().describe('Probit: column of replicate counts per row (with hits)'),
    hit_level: z.number().gt(0.5).lt(1).optional().describe('Probit: detection level to report in addition to 0.95 (default 0.95)'),
    alpha: z.number().gt(0).lt(1).optional().describe('Probit: 1 - confidence level of the Wilson and delta-method intervals (default 0.05)'),
    assigned: z.string().max(80).optional().describe('Loq: column of assigned (reference) values, for bias'),
    cv_target: z.number().gt(0).max(1000).optional().describe('Loq: CV goal in percent (default 20, a common convention; set your own)'),
    bias_goal: z.number().gt(0).max(1000).optional().describe('Loq: bias goal in percent of the assigned value (needs assigned)'),
    power_fit: z.boolean().optional().describe('Loq: fit ln CV = ln a + b ln conc (default true; needs three levels with a CV)'),
  },
  async run(spec, ctx) {
    const { ds } = ctx;
    const meta = (n) => {
      const m = ds.meta.find((c) => c.name === n);
      if (!m) throw new Error(`unknown column '${n}'; columns are: ${ds.names.join(', ')}`);
      return m;
    };
    const cont = (n, role) => { if (meta(n).type !== 'continuous') throw new Error(`'${n}' is nominal; ${role} needs a continuous column`); };
    const mode = spec.mode || (spec.detected || spec.hits ? 'probit' : spec.type ? 'classical' : spec.conc && spec.y ? 'loq' : null);
    if (!mode) throw new Error('choose a mode and its columns: classical (y, type), probit (conc, detected or hits and trials) or loq (conc, y)');
    const out = { ...spec, mode };
    const args = { mode };
    let names = [], choices = {};
    if (mode === 'classical') {
      if (!spec.y || !spec.type) throw new Error('classical mode needs y (the result) and type (blank or low-level sample)');
      cont(spec.y, 'the result');
      meta(spec.type);
      const lv = levelsOf(ds, spec.type);
      const blank = spec.blank_level ?? lv.find((l) => BLANK_RE.test(l));
      if (blank == null) throw new Error(`name the blank level (blank_level): the values of '${spec.type}' are ${lv.slice(0, 12).join(', ')}`);
      if (spec.sample) meta(spec.sample);
      if (spec.lot) meta(spec.lot);
      Object.assign(args, { y: spec.y, type: spec.type, blank_level: blank, sample: spec.sample, lot: spec.lot, lob_method: spec.lob_method });
      out.blank_level = blank; choices = { type_levels: lv.slice(0, 60) };
      names = [spec.y, spec.type, ...(spec.sample ? [spec.sample] : []), ...(spec.lot ? [spec.lot] : [])];
    } else if (mode === 'probit') {
      if (!spec.conc) throw new Error('probit mode needs conc (the concentration column)');
      cont(spec.conc, 'the concentration');
      Object.assign(args, { conc: spec.conc, hit_level: spec.hit_level, alpha: spec.alpha });
      names = [spec.conc];
      if (spec.hits && spec.trials) {
        cont(spec.hits, 'hits'); cont(spec.trials, 'trials');
        Object.assign(args, { hits: spec.hits, trials: spec.trials }); names.push(spec.hits, spec.trials);
      } else if (spec.detected) {
        meta(spec.detected);
        const lv = levelsOf(ds, spec.detected);
        const det = spec.detected_level ?? lv.find((l) => DETECTED_RE.test(l));
        if (det == null) throw new Error(`name the detected level (detected_level): the values of '${spec.detected}' are ${lv.slice(0, 12).join(', ')}`);
        Object.assign(args, { detected: spec.detected, detected_level: det }); out.detected_level = det; names.push(spec.detected);
        choices = { detected_values: lv.slice(0, 60) };
      } else throw new Error('probit mode needs detected (and detected_level) or hits and trials');
    } else {
      if (!spec.conc || !spec.y) throw new Error('loq mode needs conc (concentration) and y (the replicate results)');
      cont(spec.conc, 'the concentration'); cont(spec.y, 'the result');
      if (spec.assigned) cont(spec.assigned, 'the assigned value');
      if (spec.bias_goal != null && !spec.assigned) throw new Error('a bias goal needs the assigned column');
      Object.assign(args, { conc: spec.conc, y: spec.y, assigned: spec.assigned, cv_target: spec.cv_target, bias_goal: spec.bias_goal, power_fit: spec.power_fit });
      names = [spec.conc, spec.y, ...(spec.assigned ? [spec.assigned] : [])];
    }
    const cols = ctx.columnsOf(ds, [...new Set(names)]);
    // Values beyond 1e100 or below 1e-100 in size make the probit and power fits overflow (infinite curve coordinates); refuse them in plain words.
    for (const nm of new Set(names)) {
      if (meta(nm).type !== 'continuous') continue;
      let mx = 0, mn = Infinity;
      for (const v of cols[nm] ?? []) { if (typeof v !== 'number' || !Number.isFinite(v)) continue; const a = Math.abs(v); if (a > mx) mx = a; if (a > 0 && a < mn) mn = a; }
      if (mx > 1e100 || mn < 1e-100) throw new Error(`'${nm}' holds values beyond 1e100 or below 1e-100 in size; rescale the column (for example divide by a constant in a formula column) before fitting`);
    }
    const r = await ctx.runR('limit_of_detection', cols, args);
    if (r.error) throw new Error(r.error);
    let text = mode === 'classical' ? classicalText(r) : mode === 'probit' ? probitText(r) : loqText(r);
    if (ds.filtered) text += ` Data Filter: ${ds.nrow} of ${ds.nrow_total} rows used.`;
    const nums = {};
    if (mode === 'classical') { nums.lob = r.overall.lob; nums.lod = r.overall.lod; }
    else if (mode === 'probit') { const l = r.lod.find((x) => Math.abs(x.level - 0.95) < 1e-12) ?? r.lod[0]; nums.lod = l.conc; nums.slope = r.fit.slope; }
    else if (r.loq) nums.loq = r.loq.conc;
    return { text, spec: out, structuredContent: { ...r, headline: nums, choices, columns: ds.meta.map((m) => ({ name: m.name, type: m.type })) } };
  },
  async checks(call, ctx) {
    const out = [];
    const txt = (r) => r.content?.[0]?.text ?? '';
    const close = (a, b, tol = 1e-9) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b));
    // Synthetic tables go in through load_table (the checks run in check.mjs, which got the server URL as its argument).
    const url = process.argv.find((a) => /^https?:\/\//.test(a)) ?? 'http://127.0.0.1:3030/mcp';
    let rid = 9500;
    const loadCsv = async (cols, name) => {
      const names = Object.keys(cols), n = cols[names[0]].length;
      const csv = [names.join(','), ...Array.from({ length: n }, (_, i) => names.map((k) => (cols[k][i] == null ? '' : cols[k][i])).join(','))].join('\n');
      const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++rid, method: 'tools/call', params: { name: 'load_table', arguments: { content: csv, name } } }) });
      const body = await res.text();
      const line = body.split('\n').map((l) => l.replace(/^data: /, '').trim()).filter((l) => l.startsWith('{')).pop();
      return JSON.parse(line).result.structuredContent.id;
    };
    const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
    const sd = (a) => { const m = mean(a); return Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / (a.length - 1)); };

    // 1. classical on a table whose answer is computed here: 20 blanks 1..20, 5 low samples of 4 results
    const blanks = Array.from({ length: 20 }, (_, i) => i + 1);
    const lows = [[10, 12, 14, 16], [11, 13, 15, 17], [12, 14, 16, 18], [9, 11, 13, 15], [13, 15, 17, 19]];
    const y = [...blanks, ...lows.flat()], type = [...blanks.map(() => 'blank'), ...lows.flat().map(() => 'low')];
    const sample = [...blanks.map(() => 'blank'), ...lows.flatMap((v, k) => v.map(() => `L${k + 1}`))];
    const lot = [...blanks.map((_, i) => (i % 2 ? 'A' : 'B')), ...lows.flatMap((v) => v.map((_, i) => (i % 2 ? 'A' : 'B')))];
    const cl = await loadCsv({ y, type, sample, lot }, 'lod_classical');
    const c1 = await call({ dataset: cl, filename: 'chk_lod', y: 'y', type: 'type', sample: 'sample' });
    const o = c1.structuredContent?.overall ?? {};
    const sdl = Math.sqrt(lows.reduce((s, v) => s + (v.length - 1) * sd(v) ** 2, 0) / (20 - 5)), cp = 1.645 / (1 - 1 / (4 * 15));
    out.push({ label: 'limit_of_detection classical: nonparametric LoB of the blanks 1..20 is the value at rank 19.5 = 19.5 and the parametric LoB is mean + 1.645 SD', ok: close(o.lob_nonparametric, 19.5) && close(o.lob_rank, 19.5) && close(o.lob_parametric, 10.5 + 1.645 * sd(blanks)) && c1.structuredContent?.blank_level === 'blank', detail: `LoB ${o.lob_nonparametric}, parametric ${o.lob_parametric?.toFixed(4)}` });
    out.push({ label: 'limit_of_detection classical: pooled SD over 5 samples (15 df), c_p = 1.645 / (1 - 1 / (4 x 15)) and LoD = LoB + c_p SD_L for both LoB choices', ok: close(o.sd_pooled, sdl) && close(o.c_p, cp) && o.df === 15 && o.n_samples === 5 && close(o.lod_nonparametric, 19.5 + cp * sdl) && close(o.lod_parametric, 10.5 + 1.645 * sd(blanks) + cp * sdl) && close(o.lod, o.lod_nonparametric), detail: `LoD ${o.lod?.toFixed(4)}` });
    out.push({ label: 'limit_of_detection classical text carries LoB, LoD, c_p and the source', ok: /LoB/.test(txt(c1)) && /LoD = LoB \+ c_p SD/.test(txt(c1)) && /Armbruster and Pry/.test(txt(c1)) });
    const c2 = await call({ dataset: cl, filename: 'chk_lod', y: 'y', type: 'type', sample: 'sample', lob_method: 'parametric' });
    out.push({ label: 'limit_of_detection classical lob_method parametric puts the parametric LoB into the LoD', ok: close(c2.structuredContent?.overall?.lod, c2.structuredContent?.overall?.lod_parametric) && c2.structuredContent?.lob_method === 'parametric' });
    const c3 = await call({ dataset: cl, filename: 'chk_lod', y: 'y', type: 'type', sample: 'sample', lot: 'lot' });
    const lots = c3.structuredContent?.lots ?? [];
    out.push({ label: 'limit_of_detection classical with a lot column reports each lot from its own results and the maximum', ok: lots.length === 2 && lots.map((l) => l.lot).join() === 'A,B' && lots.every((l) => l.n_blank === 10 && l.n_low === 10) && close(c3.structuredContent.max_lot.lod, Math.max(...lots.map((l) => l.lod))) && /maximum/.test(txt(c3)), detail: lots.map((l) => `${l.lot} ${l.lod?.toFixed(3)}`).join(', ') });
    // 2. probit: the numbers of this fixed table come from R's glm(cbind(hits, misses) ~ log10(conc), binomial(link = "probit")) and MASS::dose.p
    const P = { c: [1, 2, 5, 10, 20, 50, 100], h: [0, 2, 4, 9, 16, 19, 20], n: Array(7).fill(20) };
    const pr = await loadCsv({ conc: P.c, hits: P.h, trials: P.n }, 'lod_probit');
    const p1 = await call({ dataset: pr, filename: 'chk_lod', conc: 'conc', hits: 'hits', trials: 'trials' });
    const f = p1.structuredContent?.fit ?? {}, l95 = p1.structuredContent?.lod?.find((x) => close(x.level, 0.95)) ?? {};
    out.push({ label: 'limit_of_detection probit coefficients, standard errors and deviance equal R glm(probit) on this table (intercept -2.374920, slope 2.388077, SEs 0.369332 and 0.339575, deviance 2.110720 on 5 df)', ok: close(f.intercept, -2.37492044555684, 1e-8) && close(f.slope, 2.38807742743232, 1e-8) && close(f.se_intercept, 0.369331933931117, 1e-8) && close(f.se_slope, 0.339575367759032, 1e-8) && close(f.deviance, 2.11071966363814, 1e-8) && close(f.pearson, 2.01049299805929, 1e-8) && f.df === 5 && f.n_levels === 7 && p1.structuredContent?.mode === 'probit', detail: `b0 ${f.intercept?.toFixed(6)}, b1 ${f.slope?.toFixed(6)}` });
    out.push({ label: 'limit_of_detection probit LoD95 equals MASS::dose.p (log10 1.683268, SE 0.116081), the fitted probability there is 0.95 and the interval is estimate +/- 1.96 SE on log10', ok: l95.conc != null && close(l95.log10, 1.68326789840747, 1e-8) && close(l95.se_log10, 0.116081123956834, 1e-8) && close(0.5 * (1 + erf((f.intercept + f.slope * l95.log10) / Math.SQRT2)), 0.95, 1e-6) && close(l95.lower, 10 ** (1.68326789840747 - 1.959963984540054 * 0.116081123956834), 1e-8) && close(l95.upper, 10 ** (1.68326789840747 + 1.959963984540054 * 0.116081123956834), 1e-8), detail: `LoD95 ${l95.conc?.toPrecision(6)} (${l95.lower?.toPrecision(5)} to ${l95.upper?.toPrecision(5)})` });
    const tbl = p1.structuredContent?.levels ?? [];
    out.push({ label: 'limit_of_detection probit hit-rate table has a Wilson interval: 0 of 20 gives 0 to 0.1611 and 20 of 20 gives 0.8389 to 1', ok: tbl[0]?.hits === 0 && close(tbl[0].upper, 0.161125, 1e-4) && tbl[0].lower === 0 && close(tbl[6].lower, 0.838875, 1e-4) && tbl[6].upper === 1 && /Wilson|detection/.test(txt(p1)) });
    const det = await loadCsv({ conc: P.c.flatMap((c, i) => Array(P.n[i]).fill(c)), d: P.c.flatMap((c, i) => Array.from({ length: P.n[i] }, (_, k) => (k < P.h[i] ? 'yes' : 'no'))) }, 'lod_probit_rows');
    const p2 = await call({ dataset: det, filename: 'chk_lod', conc: 'conc', detected: 'd' });
    out.push({ label: 'limit_of_detection probit from a detected column (level yes found by name) equals the hits and trials form', ok: close(p2.structuredContent?.fit?.slope, f.slope, 1e-12) && close(p2.structuredContent?.lod?.[0]?.conc ?? 0, l95.conc, 1e-9) && p2.structuredContent?.n === 140 });
    const p3 = await call({ dataset: pr, filename: 'chk_lod', conc: 'conc', hits: 'hits', trials: 'trials', hit_level: 0.99, alpha: 0.1 });
    out.push({ label: 'limit_of_detection probit hit_level 0.99 adds a second limit above the 95% one, and alpha 0.1 narrows the interval', ok: p3.structuredContent?.lod?.length === 2 && p3.structuredContent.lod[1].conc > p3.structuredContent.lod[0].conc && (p3.structuredContent.lod[0].upper - p3.structuredContent.lod[0].lower) < (l95.upper - l95.lower) && /99%/.test(txt(p3)) });
    const sep = await loadCsv({ conc: [1, 2, 5, 10, 20, 50], hits: [0, 0, 0, 10, 10, 10], trials: Array(6).fill(10) }, 'lod_sep');
    const ps = await call({ dataset: sep, filename: 'chk_lod', conc: 'conc', hits: 'hits', trials: 'trials' });
    out.push({ label: 'limit_of_detection probit separated hit rates are an error that says what to add', ok: ps.isError === true && /separation/.test(txt(ps)) && /Add concentrations/.test(txt(ps)), detail: txt(ps).slice(0, 80) });
    // 3. quantitation
    const q = { c: [], y: [] };
    for (const [c, vals] of [[1, [0.5, 1.5, 1.0, 1.0]], [2, [1.5, 2.5, 2.0, 2.0]], [5, [4.7, 5.3, 5.0, 5.0]], [10, [9.8, 10.2, 10.0, 10.0]]]) for (const v of vals) { q.c.push(c); q.y.push(v); }
    const lq = await loadCsv({ c: q.c, y: q.y, a: q.c }, 'lod_loq');
    const l1 = await call({ dataset: lq, filename: 'chk_lod', mode: 'loq', conc: 'c', y: 'y', assigned: 'a', cv_target: 20, bias_goal: 5 });
    const lv = l1.structuredContent?.levels ?? [];
    out.push({ label: 'limit_of_detection loq: CV% by level is 100 SD / mean (level 1: 40.8%, level 2: 20.4%, level 5: 4.9%), bias 0, and the LoQ is the lowest level at or below 20%: 5', ok: lv.length === 4 && close(lv[0].cv, 100 * sd([0.5, 1.5, 1, 1]) / 1, 1e-9) && close(lv[1].cv, 100 * sd([1.5, 2.5, 2, 2]) / 2) && lv[0].bias_pct === 0 && l1.structuredContent?.loq?.conc === 5 && l1.structuredContent.loq.all_higher_meet === true && /LoQ 5/.test(txt(l1)), detail: lv.map((l) => l.cv?.toFixed(2)).join(', ') });
    out.push({ label: 'limit_of_detection loq power fit: CV falls with concentration (negative exponent) and the fitted curve reaches the target at a concentration between levels 2 and 5', ok: l1.structuredContent?.power?.b < 0 && l1.structuredContent.power.conc_at_target > 1 && l1.structuredContent.power.conc_at_target < 10 && l1.structuredContent.power.curve.conc.length === 60 });
    const l2 = await call({ dataset: lq, filename: 'chk_lod', mode: 'loq', conc: 'c', y: 'y', cv_target: 1 });
    out.push({ label: 'limit_of_detection loq with a target no level meets has no LoQ and says so', ok: l2.structuredContent?.loq == null && /no level meets/.test(txt(l2)) });
    // 4. errors, filters, spec round trip, mode inference
    const nom = await call({ dataset: ctx.dataset, filename: 'chk_lod', mode: 'probit', conc: 'sex', detected: 'sex' });
    out.push({ label: 'limit_of_detection errors on a nominal concentration column', ok: nom.isError === true && /nominal/.test(txt(nom)) && /continuous/.test(txt(nom)) });
    const none = await call({ dataset: ctx.dataset, filename: 'chk_lod' });
    const unk = await call({ dataset: ctx.dataset, filename: 'chk_lod', mode: 'loq', conc: 'height', y: 'nope' });
    out.push({ label: 'limit_of_detection errors with no roles and with an unknown column', ok: none.isError === true && /choose a mode/.test(txt(none)) && unk.isError === true && /unknown column/.test(txt(unk)) });
    const nb = await call({ dataset: cl, filename: 'chk_lod', mode: 'classical', y: 'y', type: 'sample', blank_level: 'nothing' });
    out.push({ label: 'limit_of_detection classical with a blank level that is not in the column errors with the values', ok: nb.isError === true && /blank level/.test(txt(nb)) && /L1/.test(txt(nb)) });
    const fl = await call({ dataset: pr, filename: 'chk_lod', conc: 'conc', hits: 'hits', trials: 'trials', filter: [{ column: 'conc', min: 2 }] });
    out.push({ label: 'limit_of_detection with a Data Filter drops the filtered level and reports rows used', ok: fl.structuredContent?._nrow === 6 && fl.structuredContent?.levels?.length === 6 && /6 of 7 rows/.test(txt(fl)), detail: `levels ${fl.structuredContent?.levels?.length}` });
    const hex = p3.structuredContent?._spec_hex;
    const again = await call({ content: hex, filename: 'chk_lod' });
    out.push({ label: 'limit_of_detection re-opens from its saved hex spec with the same level and alpha', ok: !!hex && again.structuredContent?.level === 0.99 && again.structuredContent?.alpha === 0.1 && again.structuredContent?.mode === 'probit' });
    const lm = await call({ dataset: lq, filename: 'chk_lod', conc: 'c', y: 'y' });
    out.push({ label: 'limit_of_detection infers loq mode from conc and y', ok: lm.structuredContent?.mode === 'loq' });
    // 5. linked selection and row states: every point carries the position of its row, the result carries _row_ids and _row_states
    const rpc = async (name, args) => {
      const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++rid, method: 'tools/call', params: { name, arguments: args } }) });
      const body = await res.text();
      return JSON.parse(body.split('\n').map((l) => l.replace(/^data: /, '').trim()).filter((l) => l.startsWith('{')).pop()).result;
    };
    const ptsOk = (p, n) => p && p.row.length === n && p.row.every((v, k) => Number.isInteger(v) && (k === 0 || v > p.row[k - 1]));
    out.push({ label: 'limit_of_detection loq returns one point per row (position, concentration, result) and the linked table', ok: ptsOk(l1.structuredContent?.points, 16) && l1.structuredContent.points.conc.length === 16 && l1.structuredContent.points.y.length === 16 && l1.structuredContent._table?.nrow === 16 && Array.isArray(l1.structuredContent._row_states?.hidden) });
    const bRows = c1.structuredContent?.blank?.row ?? [], lRows = c1.structuredContent?.low?.row ?? [];
    out.push({ label: 'limit_of_detection classical: blank rows are the first 20 positions and low rows the next 20, in table order', ok: bRows.length === 20 && lRows.length === 20 && bRows.every((v, k) => v === k) && lRows.every((v, k) => v === 20 + k) });
    out.push({ label: 'limit_of_detection probit: a point per row from a detected column and per level row from hits and trials', ok: ptsOk(p2.structuredContent?.points, 140) && p2.structuredContent.points.rate.every((v) => v === 0 || v === 1) && ptsOk(p1.structuredContent?.points, 7) && close(p1.structuredContent.points.rate[3], 0.45) });
    // a Data Filter: positions count the kept rows and _row_ids says which table row each is
    const ff = await call({ dataset: lq, filename: 'chk_lod', mode: 'loq', conc: 'c', y: 'y', filter: [{ column: 'c', min: 2 }] });
    const fp = ff.structuredContent?.points, fids = ff.structuredContent?._row_ids ?? [];
    out.push({ label: 'limit_of_detection under a filter: point positions count the kept rows and _row_ids maps them back to the table', ok: ptsOk(fp, 12) && fids.length === 12 && fp.row.every((v) => fids[v] === 4 + v) && fp.conc.every((v) => v >= 2), detail: `ids ${fids.slice(0, 3)}` });
    // Exclude a row with row_states: it leaves the analysis, and its neighbors keep consistent positions
    await rpc('row_states', { dataset: lq, excluded: { rows: [2], on: true } });
    const ex = await call({ dataset: lq, filename: 'chk_lod', mode: 'loq', conc: 'c', y: 'y' });
    const exr = ex.structuredContent ?? {};
    out.push({ label: 'limit_of_detection with an excluded row: 15 points, _row_ids skip the excluded row, and the level has one fewer result', ok: ptsOk(exr.points, 15) && exr.points.row.every((v) => exr._row_ids[v] !== 2) && exr._row_ids.length === 15 && exr.levels[0].n === 3 && exr._row_states?.excluded_rows?.includes(2), detail: `n at level 1 = ${exr.levels?.[0]?.n}` });
    await rpc('row_states', { dataset: lq, clear: ['all'] });
    // magnitude guard so the probit curve never carries infinite coordinates.
    const hugeProbit = await call({ dataset: await loadCsv({ conc: [1e150, 2e150, 4e150, 8e150, 1.6e151, 3.2e151], hits: [0, 2, 5, 8, 9, 10], trials: [10, 10, 10, 10, 10, 10] }, 'i1_lod_huge'), filename: 'chk_lod', mode: 'probit', conc: 'conc', hits: 'hits', trials: 'trials' });
    const tinyProbit = await call({ dataset: await loadCsv({ conc: [1e-150, 2e-150, 4e-150, 8e-150, 1.6e-149, 3.2e-149], hits: [0, 2, 5, 8, 9, 10], trials: [10, 10, 10, 10, 10, 10] }, 'i1_lod_tiny'), filename: 'chk_lod', mode: 'probit', conc: 'conc', hits: 'hits', trials: 'trials' });
    out.push({ label: 'limit_of_detection probit on concentrations beyond 1e100 or below 1e-100 is a plain error, not a curve with infinite coordinates', ok: hugeProbit.isError === true && /beyond 1e100/.test(txt(hugeProbit)) && tinyProbit.isError === true && /'conc'/.test(txt(tinyProbit)), detail: txt(hugeProbit).slice(0, 90) });
    const flat = await call({ dataset: await loadCsv({ conc: [1, 2, 4, 8, 16, 32, 64, 128], hits: [500, 501, 500, 502, 501, 503, 502, 504], trials: [1000, 1000, 1000, 1000, 1000, 1000, 1000, 1000] }, 'i1_lod_flat'), filename: 'chk_lod', mode: 'probit', conc: 'conc', hits: 'hits', trials: 'trials' });
    const fc = flat.structuredContent?.curve;
    out.push({ label: 'limit_of_detection probit on a nearly flat hit-rate fit says no limit can be placed and its curve has finite concentrations only', ok: flat.isError !== true && /no detection limit can be placed/.test(txt(flat)) && !!fc && fc.conc.every((v) => Number.isFinite(v)) && flat.structuredContent.lod.every((l) => l.conc == null), detail: txt(flat).slice(-120) });
    return out;
    function erf(x) { // Abramowitz and Stegun 7.1.26 is too coarse for 1e-6; use the series for |x| < 3 and the complement beyond
      let s = x, t = x; for (let n = 1; n < 60; n++) { t *= -x * x / n; s += t / (2 * n + 1); }
      return 2 / Math.sqrt(Math.PI) * s;
    }
  },
};
