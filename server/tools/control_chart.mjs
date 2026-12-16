import { z } from 'zod';

const CHARTS = ['imr', 'xbar_r', 'xbar_s', 'levey_jennings', 'p', 'np', 'c', 'u', 'ewma', 'cusum'];
const CHART_TITLES = { imr: 'Individuals and Moving Range', xbar_r: 'XBar and R', xbar_s: 'XBar and S', levey_jennings: 'Levey-Jennings', p: 'P', np: 'NP', c: 'C', u: 'U', ewma: 'EWMA', cusum: 'CUSUM' };
const WESTGARD = ['1-2s', '1-3s', '2-2s', 'R-4s', '4-1s', '10-x'];
const sig = (v, d = 5) => (v == null || Number.isNaN(v) ? 'NA' : Number(Number(v).toPrecision(d)).toString());
const nums = (v) => (Array.isArray(v) ? v : v == null ? [] : [v]);
const pointList = (pts, max = 12) => { const p = nums(pts).map((i) => i + 1); return p.length <= max ? p.join(', ') : `${p.slice(0, max).join(', ')}, ... (${p.length} in all)`; };

function capabilityText(cap) {
  if (!cap) return '';
  if (cap.message) return ` Capability: ${cap.message}.`;
  return ' ' + nums(cap.phases).map((c) => {
    const head = c.phase ? `Capability, phase ${c.phase}` : 'Capability';
    if (c.message) return `${head}: ${c.message}.`;
    const idx = [`Cp ${sig(c.cp, 4)}`, `Cpk ${sig(c.cpk, 4)}`, `Pp ${sig(c.pp, 4)}`, `Ppk ${sig(c.ppk, 4)}`];
    if (c.cpm != null) idx.push(`Cpm ${sig(c.cpm, 4)}`);
    const ci = c.cp_ci && c.cpk_ci ? ` ${Math.round(c.level * 100)}% CI: Cp ${sig(c.cp_ci.lower, 3)} to ${sig(c.cp_ci.upper, 3)}, Cpk ${sig(c.cpk_ci.lower, 3)} to ${sig(c.cpk_ci.upper, 3)}.` : '';
    return `${head} (n ${c.n}, mean ${sig(c.mean, 5)}, within sigma ${sig(c.sigma_within, 4)}, overall sigma ${sig(c.sigma_overall, 4)}): ${idx.join(', ')}. ` +
      `Out of spec: observed ${c.observed.total} (${sig(c.observed.percent, 3)}%, ${sig(c.observed.ppm, 4)} PPM), expected overall ${sig(c.expected_overall.ppm, 4)} PPM.${ci}`;
  }).join(' ');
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
  name: 'control_chart',
  title: 'Control Chart',
  description: 'Control Charts and Process Capability for quality control and run acceptance. Call after load_table when asked for a QC chart, ' +
    'control limits, out-of-control points or runs, Levey-Jennings with Westgard rules (1-2s, 1-3s, 2-2s, R-4s, 4-1s, 10-x) for control materials, process capability (Cp, Cpk, Pp, Ppk, Cpm, percent and PPM out of spec), ' +
    'whether a process is stable, a shift or trend in assay performance, or run acceptance. y is the continuous column (the measurements, or counts for attribute charts); optional subgroup (a nominal ' +
    'or run/date column; without it the chart plots individuals), phase (separate limits per phase), time (labels for the x axis), sample_size (attribute charts). chart: imr (Individuals and Moving Range, ' +
    'the default without a subgroup), xbar_r (default with a subgroup), xbar_s, levey_jennings (mean and SD from a baseline of the first n points or a named phase, or given mean and sd, with each Westgard rule and its violations), ' +
    'p, np, c, u (attribute charts), ewma (lambda), cusum (k and h, tabular two-sided). tests lists the Nelson / Western Electric tests 1 to 8 for the Shewhart charts (default test 1, points beyond the limits). ' +
    'capability true with lsl, usl and optional target adds the capability report: within sigma from the chart (MR-bar/d2, R-bar/d2 or S-bar/c4), overall sigma, normal-fit histogram with the spec lines, 95% intervals for Cp and Cpk. ' +
    'limits {center, sigma} replace the computed ones; exclude_violations_from_limits recomputes the limits without the out-of-control points. The tile is interactive: chart type menu, zones, selection linked to the rows, Data Filter.',
  ext: '.slcc',
  mime: 'application/x-stemleaf-controlchart',
  ui: 'control_chart.html',
  promptHint: 'Show a control chart (Levey-Jennings with Westgard rules, Shewhart, EWMA, CUSUM, process capability) with the control_chart tool (dataset="ds_1", y="conc", chart="levey_jennings", baseline=20, filename="qc_chart").',
  contextNumbers: ['center', 'sigma'],
  input: {
    y: z.string().max(80).optional().describe('Y, Process: the continuous column to chart (counts for the attribute charts); default the first continuous column'),
    subgroup: z.string().max(80).optional().describe('Subgroup: a nominal, run or date column; each distinct value is one plotted point. Without it the chart is individuals'),
    phase: z.string().max(80).optional().describe('Phase: a column whose values split the chart into phases, each with its own limits, tests and capability'),
    time: z.string().max(80).optional().describe('Time: a column used for the x axis labels (the first row of each subgroup)'),
    sample_size: z.string().max(80).optional().describe('Sample Size: a numeric column with the number of items (p, np) or inspection units (u) in each row'),
    chart: z.enum(CHARTS).optional().describe('Chart type: imr, xbar_r, xbar_s, levey_jennings, p, np, c, u, ewma, cusum'),
    tests: z.array(z.number().int().min(1).max(8)).max(8).optional().describe('Nelson / Western Electric tests 1 to 8 on Shewhart charts (default [1]; Levey-Jennings has none unless asked, it uses the Westgard rules)'),
    westgard: z.array(z.enum(WESTGARD)).max(6).optional().describe('Levey-Jennings: Westgard rules to apply (default all six)'),
    baseline: z.union([z.number().int().min(2), z.string().max(80)]).optional().describe('Levey-Jennings: the baseline for mean and SD, the first n points (a number) or the name of a phase'),
    mean: z.number().optional().describe('Given center (Levey-Jennings mean, target mean, or the proportion/rate for attribute charts); replaces the computed one'),
    sd: z.number().positive().optional().describe('Given standard deviation of individual values (sigma)'),
    limits: z.object({ center: z.number().optional(), sigma: z.number().positive().optional() }).optional().describe('User-given center and sigma to use instead of the computed ones'),
    exclude_violations_from_limits: z.boolean().optional().describe('Recompute the center and sigma without the points that break the selected tests (repeats until none is new)'),
    sigma_mult: z.number().positive().max(10).optional().describe('Control limits at this many sigma (default 3)'),
    lambda: z.number().gt(0).max(1).optional().describe('EWMA weight (default 0.2)'),
    k: z.number().min(0).max(10).optional().describe('CUSUM reference value in sigma units (default 0.5)'),
    h: z.number().positive().max(50).optional().describe('CUSUM decision interval in sigma units (default 5)'),
    capability: z.boolean().optional().describe('Add the Process Capability report (needs lsl and/or usl)'),
    lsl: z.number().optional().describe('Lower specification limit'),
    usl: z.number().optional().describe('Upper specification limit'),
    target: z.number().optional().describe('Target for Cpm'),
    level: z.number().gt(0).lt(1).optional().describe('Confidence level of the capability intervals (default 0.95)'),
    zones: z.boolean().optional().describe('Shade the zones A, B and C (1 and 2 sigma lines) on the chart'),
    axes: z.record(z.string().max(20), z.record(z.string().max(20), z.any())).optional().describe('Axis settings by plot (chart, second, capability), set by zooming or Axis Settings in the tile'),
  },
  async run(spec, { ds, runR, columnsOf }) {
    if (!ds.nrow) throw new Error(ds.filtered ? 'no rows match the Data Filter; widen the filter' : 'the dataset has no rows');
    const y = spec.y || ds.meta.find((m) => m.type === 'continuous' && ![spec.subgroup, spec.phase, spec.time, spec.sample_size].includes(m.name))?.name;
    if (!y) throw new Error('y is required: name the continuous column to chart');
    const chart = spec.chart ?? (spec.subgroup ? 'xbar_r' : 'imr');
    const used = [...new Set([y, spec.subgroup, spec.phase, spec.time, spec.sample_size].filter(Boolean))];
    const cols = columnsOf(ds, used);
    checkMagnitude(ds, [y]);
    if (['imr', 'xbar_r', 'xbar_s', 'levey_jennings', 'ewma', 'cusum'].includes(chart) && spec.sd == null && spec.limits?.sigma == null) {
      const vals = new Set(); for (const v of ds.columns[y]) if (typeof v === 'number') vals.add(v);
      if (vals.size === 1) throw new Error(`'${y}' has a single value (${[...vals][0]}); the control limits would have no width. Give sd (or limits.sigma) to chart it against a known sigma`);
      if (!vals.size) throw new Error(`'${y}' has no numeric values to chart`);
    }
    const args = { y, chart };
    for (const k of ['subgroup', 'phase', 'time', 'sample_size']) if (spec[k]) args[k] = spec[k];
    for (const k of ['tests', 'westgard', 'baseline', 'mean', 'sd', 'limits', 'exclude_violations_from_limits', 'sigma_mult', 'lambda', 'k', 'h', 'capability', 'lsl', 'usl', 'target', 'level']) if (spec[k] !== undefined && spec[k] !== null) args[k] = spec[k];
    const r = await runR('control_chart', cols, args);
    if (r.error) throw new Error(r.error);
    const { _ms, ...rest } = r;

    const specOut = { dataset: ds.id, y, chart };
    for (const k of ['subgroup', 'phase', 'time', 'sample_size', 'tests', 'westgard', 'baseline', 'mean', 'sd', 'limits', 'exclude_violations_from_limits', 'sigma_mult', 'lambda', 'k', 'h', 'capability', 'lsl', 'usl', 'target', 'level', 'zones']) {
      if (spec[k] !== undefined && spec[k] !== null && spec[k] !== false) specOut[k] = spec[k];
    }
    if (Array.isArray(spec.filter) && spec.filter.length) specOut.filter = spec.filter; // applied by the server before run()
    if (spec.axes && Object.keys(spec.axes).length) specOut.axes = spec.axes;

    // The text the model reads: center, limits, violations by rule, capability.
    const phases = nums(rest.phases);
    const lines = [`Control chart (${CHART_TITLES[chart]}) of ${y} from ${ds.id} "${ds.name}": ${rest.n_points} point${rest.n_points === 1 ? '' : 's'} from ${rest.n_rows} rows` +
      `${rest.n_missing ? `, ${rest.n_missing} rows with missing values left out` : ''}${ds.filtered ? `, ${ds.nrow} of ${ds.nrow_total} rows after the Data Filter` : ''}.`];
    const estimate = { imr: 'MR-bar/d2', xbar_r: 'R-bar/d2', xbar_s: 'S-bar/c4', levey_jennings: 'SD', ewma: 'within sigma', cusum: 'within sigma' }[chart];
    for (const ph of phases) {
      const name = phases.length > 1 || ph.name ? `Phase ${ph.name || '1'}: ` : '';
      const limitsTxt = ph.balanced ? `, UCL ${sig(ph.ucl, 5)}, LCL ${sig(ph.lcl, 5)}` : ', limits vary with the subgroup size';
      if (['p', 'np', 'c', 'u'].includes(chart)) lines.push(`${name}center ${sig(ph.center, 5)}${limitsTxt}.`);
      else if (chart === 'cusum') lines.push(`${name}target ${sig(ph.center, 5)}, sigma ${sig(ph.sigma, 5)} (${estimate}); k ${sig(rest.cusum.k)}, h ${sig(rest.cusum.h)} sigma units.`);
      else lines.push(`${name}center ${sig(ph.center, 5)}, sigma ${sig(ph.sigma, 5)} (${estimate})${limitsTxt}${chart === 'ewma' ? ` (limits at the last point), lambda ${sig(rest.ewma.lambda)}` : ''}.`);
    }
    if (nums(rest.excluded).length) lines.push(`${nums(rest.excluded).length} point${nums(rest.excluded).length === 1 ? '' : 's'} left out of the limit calculation (${rest.exclude_iterations} pass${rest.exclude_iterations === 1 ? '' : 'es'}): ${pointList(rest.excluded)}.`);
    if (chart === 'levey_jennings') {
      const rules = nums(rest.westgard).map((w) => `${w.rule} ${w.count}`).join(', ');
      const rejected = nums(rest.westgard).filter((w) => w.type === 'reject' && w.count > 0).map((w) => `${w.rule} at point ${pointList(w.points, 6)}`);
      lines.push(`Westgard rule violations (points): ${rules}.${rejected.length ? ` Rejection rules broken: ${rejected.join('; ')}.` : ' No rejection rule is broken.'}`);
    }
    if (nums(rest.tests).length) {
      lines.push(`Tests (points): ${nums(rest.tests).map((t) => `Test ${t.test} ${t.count}${t.count ? ` (${pointList(t.points, 6)})` : ''}`).join('; ')}.`);
    }
    if (rest.secondary) lines.push(`${rest.secondary.label} chart: ${nums(rest.secondary.violations).length} point${nums(rest.secondary.violations).length === 1 ? '' : 's'} beyond the limits${nums(rest.secondary.violations).length ? ` (${pointList(rest.secondary.violations, 6)})` : ''}.`);
    if (rest.ewma) lines.push(`EWMA signals: ${nums(rest.ewma.signals).length}${nums(rest.ewma.signals).length ? ` (${pointList(rest.ewma.signals, 6)})` : ''}.`);
    if (rest.cusum) lines.push(`CUSUM signals: ${nums(rest.cusum.signals).length}${nums(rest.cusum.signals).length ? ` (first at point ${nums(rest.cusum.signals)[0] + 1})` : ''}.`);
    const cap = capabilityText(rest.capability).trim(); if (cap) lines.push(cap);
    return {
      text: lines.join(' '),
      spec: specOut,
      structuredContent: { dataset: ds.id, name: ds.name, nrow: ds.nrow, columns: ds.meta.map((m) => ({ name: m.name, type: m.type })), ...rest, n: rest.n_rows },
    };
  },
  async checks(call, ctx) {
    // Synthetic tables are loaded straight into the same server (the URL is the one check.mjs was given), so the
    // data behind each check is known exactly.
    const url = process.argv.find((a) => /^https?:\/\//.test(a)) ?? 'http://127.0.0.1:3030/mcp';
    let rid = 0;
    const rpc = async (method, params) => {
      const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++rid, method, params }) });
      const body = await res.text();
      const line = body.split('\n').map((l) => l.replace(/^data: /, '').trim()).filter((l) => l.startsWith('{')).pop();
      return JSON.parse(line).result;
    };
    const load = async (name, columns) => {
      const names = Object.keys(columns); const n = columns[names[0]].length;
      const csv = [names.join(','), ...Array.from({ length: n }, (_, i) => names.map((c) => columns[c][i] ?? '').join(','))].join('\n');
      const r = await rpc('tools/call', { name: 'load_table', arguments: { content: csv, name } });
      return r.structuredContent.id;
    };
    const run = (dataset, args) => call({ dataset, filename: 'chk_cc', ...args });
    const sc = (r) => r.structuredContent ?? {};
    const rep = (n, v) => Array.from({ length: n }, () => v);
    // a stable, mildly noisy series (a fixed pseudo-random sequence from a linear congruential generator)
    let seed = 20261022; const u = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
    const gauss = () => { let s = 0; for (let i = 0; i < 12; i++) s += u(); return s - 6; };
    const stable = Array.from({ length: 60 }, () => +(10 + gauss() * 0.5).toFixed(3));
    const out = [];
    const near = (a, b, tol) => typeof a === 'number' && Math.abs(a - b) <= tol;

    const idStable = await load('cc stable', { x: stable });
    const stab = await run(idStable, { y: 'x', tests: [1, 2, 3, 4, 5, 6, 7, 8] });
    out.push({ label: 'control_chart: a stable process has no violations on tests 1 to 8 and no point beyond the moving range limit', ok: !stab.isError && nums(sc(stab).tests).length === 8 && sc(stab).tests.every((t) => t.count === 0) && nums(sc(stab).secondary?.violations).length === 0, detail: `${sc(stab).n_points} points, center ${sig(sc(stab).phases?.[0]?.center, 5)}` });

    // an injected shift against given limits: test 1 (beyond 3 sigma) and test 2 (nine in a row on one side) fire
    const shift = [...Array.from({ length: 20 }, (_, i) => 10 + (i % 5 - 2) * 0.2), ...Array.from({ length: 12 }, (_, i) => 13.4 + (i % 3) * 0.1)];
    const idShift = await load('cc shift', { x: shift });
    const sh = await run(idShift, { y: 'x', limits: { center: 10, sigma: 1 }, tests: [1, 2] });
    const t1 = sc(sh).tests?.find((t) => t.test === 1), t2 = sc(sh).tests?.find((t) => t.test === 2);
    out.push({ label: 'control_chart: an injected shift triggers test 1 and test 2 from the first shifted point', ok: t1?.count === 12 && t1.points[0] === 20 && t2?.count >= 4 && /Test 1 12/.test(sh.content?.[0]?.text ?? ''), detail: `test 1 ${t1?.count}, test 2 ${t2?.count}` });

    const idLJ = await load('cc lj', { x: [...Array.from({ length: 20 }, (_, i) => 5 + (i % 4 - 1.5) * 0.1), 5.45, 5.5, 5.1, 4.9, 5.0, 4.5, 5.7, 5.0] });
    const lj = await run(idLJ, { y: 'x', chart: 'levey_jennings', mean: 5, sd: 0.2 });
    const w = (rule) => sc(lj).westgard?.find((q) => q.rule === rule);
    out.push({ label: 'control_chart: Levey-Jennings with a given mean and SD flags the 2-2s rule on two controls beyond +2 SD and R-4s on the swing from -2.5 to +3 SD', ok: w('2-2s')?.points?.join() === '21' && w('R-4s')?.points?.join() === '26' && w('1-3s')?.points?.join() === '26' && w('1-2s')?.count === 4 && /2-2s at point 22/.test(lj.content?.[0]?.text ?? ''), detail: `2-2s ${w('2-2s')?.points}, R-4s ${w('R-4s')?.points}, 1-3s ${w('1-3s')?.points}` });
    const ljb = await run(idLJ, { y: 'x', chart: 'levey_jennings', baseline: 20 });
    const ljv = sc(ljb);
    out.push({ label: 'control_chart: a Levey-Jennings baseline of the first 20 points sets the center and SD for all points', ok: ljv.n_points === 28 && near(ljv.center?.[0], 5, 0.1) && ljv.center?.[27] === ljv.center?.[0] && ljv.sigma_pt?.[0] === ljv.sigma_pt?.[27] && ljv.sigma_pt[0] < 0.2 && ljv.westgard?.length === 6, detail: `mean ${sig(ljv.center?.[0], 5)}, SD ${sig(ljv.sigma_pt?.[0], 4)}` });

    const idTrend = await load('cc trend', { x: [10.0, 10.2, 9.9, 10.1, 10.0, 10.2, 10.4, 10.6, 10.8, 11.0, 11.2, 10.1, 9.9, 10.0] });
    const tr = await run(idTrend, { y: 'x', tests: [3] });
    out.push({ label: 'control_chart: six points steadily increasing trigger test 3 at the sixth point of the rise', ok: sc(tr).tests?.[0]?.test === 3 && sc(tr).tests[0].points.join() === '9,10', detail: `points ${sc(tr).tests?.[0]?.points}` });

    // the constants are computed, not typed
    const kc = sc(sh).constants ?? {};
    out.push({ label: 'control_chart: d2 for n=2 is 1.128379 and d3 for n=2 is 0.852502 (numerical integration)', ok: near(kc.d2?.[0], 1.128379, 5e-7) && near(kc.d3?.[0], 0.852502, 5e-7) && kc.n?.[0] === 2 && kc.n?.length === 24 && near(kc.d2?.[3], 2.326, 5e-4), detail: `d2(2)=${sig(kc.d2?.[0], 8)}, d3(2)=${sig(kc.d3?.[0], 7)}` });
    out.push({ label: 'control_chart: c4 for n=5 is 0.9400 and the chart constants follow (A2, D3, D4, B3, B4 for n=5)', ok: near(kc.c4?.[3], 0.9400, 5e-5) && near(kc.A2?.[3], 0.577, 5e-4) && kc.D3?.[3] === 0 && near(kc.D4?.[3], 2.114, 2e-3) && kc.B3?.[3] === 0 && near(kc.B4?.[3], 2.089, 2e-3) && near(kc.D3?.[10], 0.283, 2e-3), detail: `c4(5)=${sig(kc.c4?.[3], 6)}, A2(5)=${sig(kc.A2?.[3], 5)}` });

    // Cpk from known mean, SD and specs: symmetric data around exactly 50, a given within sigma of 2
    const sym = Array.from({ length: 20 }, (_, i) => 48 + (i % 5));
    const idSym = await load('cc cap', { x: sym });
    const cap = await run(idSym, { y: 'x', limits: { sigma: 2 }, capability: true, lsl: 44, usl: 57, target: 50 });
    const c0 = sc(cap).capability?.phases?.[0] ?? {};
    const sdv = Math.sqrt(sym.reduce((a, v) => a + (v - 50) ** 2, 0) / 19);
    out.push({ label: 'control_chart: Cp, Cpk, Pp, Ppk and Cpm from a known mean (50), sigma (2), SD and specs (44, 57)', ok: near(c0.cp, 13 / 12, 1e-9) && near(c0.cpk, 1, 1e-9) && near(c0.pp, 13 / (6 * sdv), 1e-9) && near(c0.ppk, 6 / (3 * sdv), 1e-9) && near(c0.cpm, 13 / (6 * Math.sqrt(sdv ** 2)), 1e-9) && /Cpk 1/.test(cap.content?.[0]?.text ?? ''), detail: `Cp ${sig(c0.cp, 6)}, Cpk ${sig(c0.cpk, 6)}, Ppk ${sig(c0.ppk, 6)}` });
    out.push({ label: 'control_chart: capability has 95% intervals bracketing Cp and Cpk, the out-of-spec table and the normal-fit histogram', ok: c0.cp_ci?.lower < c0.cp && c0.cp < c0.cp_ci.upper && c0.cpk_ci?.lower < c0.cpk && c0.cpk < c0.cpk_ci.upper && c0.observed?.total === 0 && c0.expected_overall?.ppm > 0 && c0.histogram?.counts?.length > 2 && c0.level === 0.95, detail: `Cp ${sig(c0.cp_ci?.lower, 4)} to ${sig(c0.cp_ci?.upper, 4)}` });
    const capNoT = await run(idSym, { y: 'x', capability: true, usl: 52.5 });
    const cn = sc(capNoT).capability?.phases?.[0] ?? {};
    out.push({ label: 'control_chart: capability without a target or a lower spec gives Cpk and Ppk only, with the observed count above the USL', ok: cn.cpm == null && cn.cp == null && typeof cn.cpk === 'number' && cn.observed?.above === 0 && cn.observed.below == null, detail: `Cpk ${sig(cn.cpk, 5)}` });

    // attribute chart limits
    const dd = [4, 7, 5, 6, 3, 8, 5, 4, 6, 15, 5, 6, 4, 5, 7];
    const idP = await load('cc p', { d: dd, n: rep(15, 100) });
    const pc = await run(idP, { y: 'd', chart: 'p', sample_size: 'n' });
    const pbar = dd.reduce((a, b) => a + b, 0) / 1500, pu = pbar + 3 * Math.sqrt(pbar * (1 - pbar) / 100), pl = pbar - 3 * Math.sqrt(pbar * (1 - pbar) / 100);
    out.push({ label: 'control_chart: p chart limits are pbar plus and minus 3 sqrt(pbar (1 - pbar) / n)', ok: near(sc(pc).center?.[0], pbar, 1e-12) && near(sc(pc).ucl?.[0], pu, 1e-12) && near(sc(pc).lcl?.[0], Math.max(0, pl), 1e-12) && sc(pc).tests?.[0]?.count === 1 && sc(pc).tests[0].points[0] === 9, detail: `pbar ${sig(pbar, 5)}, UCL ${sig(pu, 5)}` });
    const idC = await load('cc c', { d: [3, 5, 2, 4, 6, 1, 3, 4, 4, 3] });
    const cc = await run(idC, { y: 'd', chart: 'c' });
    out.push({ label: 'control_chart: c chart limits are cbar plus and minus 3 sqrt(cbar) with the lower limit at zero', ok: near(sc(cc).center?.[0], 3.5, 1e-12) && near(sc(cc).ucl?.[0], 3.5 + 3 * Math.sqrt(3.5), 1e-12) && sc(cc).lcl?.[0] === 0 });

    // subgroups: Xbar-R limits use A2 Rbar for a balanced chart
    const sg = [], xs = [];
    for (let g = 0; g < 12; g++) for (let j = 0; j < 5; j++) { sg.push(`s${g + 1}`); xs.push(+(20 + Math.sin(g * 1.7 + j * 2.3) * 1.5 + j * 0.2).toFixed(3)); }
    const idX = await load('cc xbar', { x: xs, g: sg });
    const xr = await run(idX, { y: 'x', subgroup: 'g' });
    const xv = sc(xr);
    out.push({ label: 'control_chart: Xbar-R with a subgroup column (the default chart) has one point per subgroup and limits grand mean +/- A2 R-bar', ok: xv.chart === 'xbar_r' && xv.n_points === 12 && xv.rows?.[0]?.length === 5 && near(xv.ucl?.[0], xv.center[0] + 0.5768 * xv.phases[0].rbar, 5e-3 * xv.phases[0].rbar) && xv.secondary?.kind === 'r' && xv.secondary.stat.length === 12, detail: `R-bar ${sig(xv.phases?.[0]?.rbar, 5)}` });
    const xsr = await run(idX, { y: 'x', subgroup: 'g', chart: 'xbar_s' });
    out.push({ label: 'control_chart: Xbar-S limits use S-bar/c4 and the S chart limits B3 and B4', ok: sc(xsr).secondary?.kind === 's' && near(sc(xsr).phases?.[0]?.sigma, sc(xsr).phases[0].sbar / 0.94, 5e-4) && sc(xsr).secondary.lcl[0] === 0 && sc(xsr).secondary.ucl[0] > sc(xsr).secondary.center[0] });

    // phases
    const ph = [...rep(25, 'before'), ...rep(25, 'after')];
    const idPh = await load('cc phase', { x: [...stable.slice(0, 25), ...stable.slice(25, 50).map((v) => v + 2)], p: ph });
    const pr = await run(idPh, { y: 'x', phase: 'p' });
    const pv = sc(pr);
    out.push({ label: 'control_chart: phases produce two sets of limits, one per phase', ok: pv.phases?.length === 2 && pv.phases[0].name === 'before' && pv.phases[1].name === 'after' && Math.abs(pv.phases[1].center - pv.phases[0].center) > 1.5 && pv.center[0] !== pv.center[49] && pv.phase?.[24] === 0 && pv.phase?.[25] === 1 && /Phase after/.test(pr.content?.[0]?.text ?? ''), detail: `centers ${sig(pv.phases?.[0]?.center, 4)}, ${sig(pv.phases?.[1]?.center, 4)}` });

    // missing values
    const holes = stable.slice(0, 20).map((v, i) => (i % 5 === 2 ? '' : v));
    const idMiss = await load("cc missing", { x: holes, k: holes.map((_, i) => i) });
    const ms = await run(idMiss, { y: 'x' });
    out.push({ label: 'control_chart: missing values are left out and counted; point rows map back to the table rows', ok: sc(ms).n_points === 16 && sc(ms).n_missing === 4 && sc(ms).rows?.[2]?.[0] === 3 && sc(ms).row_data?.id?.length === 16 && /4 rows with missing values left out/.test(ms.content?.[0]?.text ?? ''), detail: `${sc(ms).n_points} points, ${sc(ms).n_missing} missing` });

    // Data Filter, EWMA, CUSUM, excluding violations, errors
    const idF = await load('cc filter', { x: [...stable.slice(0, 30), ...stable.slice(30, 60).map((v) => v + 5)], lot: [...rep(30, 'A'), ...rep(30, 'B')] });
    const fl = await run(idF, { y: 'x', filter: [{ column: 'lot', in: ['A'] }] });
    out.push({ label: 'control_chart: Data Filter keeps only lot A and reports the rows used', ok: sc(fl).n_points === 30 && sc(fl)._nrow === 30 && sc(fl)._nrow_total === 60 && near(sc(fl).phases?.[0]?.center, stable.slice(0, 30).reduce((a, b) => a + b, 0) / 30, 1e-9) && sc(fl)._spec?.filter?.[0]?.column === 'lot' && /30 of 60 rows/.test(fl.content?.[0]?.text ?? '') });
    const ew = await run(idShift, { y: 'x', chart: 'ewma', lambda: 0.3, mean: 10, sd: 0.3 });
    const cu = await run(idShift, { y: 'x', chart: 'cusum', mean: 10, sd: 0.3 });
    out.push({ label: 'control_chart: EWMA and CUSUM signal after the shift and not before it', ok: sc(ew).ewma?.signals?.[0] >= 20 && sc(ew).ewma.signals[0] < 24 && sc(ew).ucl.length === 32 && sc(cu).cusum?.signals?.[0] === 20 && sc(cu).cusum.plus.length === 32 && sc(cu).cusum.plus[19] < 5 && sc(cu).cusum.plus[22] > sc(cu).cusum.plus[21], detail: `EWMA first ${sc(ew).ewma?.signals?.[0] + 1}, CUSUM first ${sc(cu).cusum?.signals?.[0] + 1}` });
    const outl = [...stable.slice(0, 30)]; outl[14] = 14;
    const idOut = await load('cc outlier', { x: outl });
    const ex0 = await run(idOut, { y: 'x' }), ex1 = await run(idOut, { y: 'x', exclude_violations_from_limits: true });
    out.push({ label: 'control_chart: excluding violations from the limits narrows sigma and keeps the point plotted and flagged', ok: sc(ex1).phases?.[0]?.sigma < sc(ex0).phases?.[0]?.sigma && sc(ex1).excluded?.join() === '14' && sc(ex1).tests?.[0]?.points?.includes(14) && sc(ex1).stat?.[14] === 14 && /left out of the limit calculation/.test(ex1.content?.[0]?.text ?? ''), detail: `sigma ${sig(sc(ex0).phases?.[0]?.sigma, 4)} -> ${sig(sc(ex1).phases?.[0]?.sigma, 4)}` });
    const bad = await run(idStable, { y: 'nope' });
    const nonnum = await load('cc text', { lab: rep(6, 'a').map((v, i) => v + i) });
    const bad2 = await run(nonnum, { y: 'lab' });
    const bad3 = await run(idStable, { y: 'x', chart: 'xbar_r' });
    out.push({ label: 'control_chart: unknown column, a text Y and xbar_r without a subgroup are clean errors', ok: bad.isError === true && /unknown column/.test(bad.content?.[0]?.text ?? '') && bad2.isError === true && /numeric/.test(bad2.content?.[0]?.text ?? '') && bad3.isError === true && /needs a subgroup/.test(bad3.content?.[0]?.text ?? '') });
    const dflt = await call({ dataset: ctx.dataset, filename: 'chk_cc' });
    out.push({ label: 'control_chart: with only a dataset it charts the first continuous column as individuals and round-trips the spec', ok: sc(dflt).chart === 'imr' && sc(dflt).y === 'age' && sc(dflt).n_points === 48 && sc(dflt)._spec?.chart === 'imr' && sc(dflt)._table?.rows?.length === 48 && /Control chart \(Individuals and Moving Range\) of age/.test(dflt.content?.[0]?.text ?? ''), detail: `y=${sc(dflt).y}` });
    return out;
  },
};
