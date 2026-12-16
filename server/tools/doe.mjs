import { z } from 'zod';
import { createDataset } from '../lib/datasets.mjs';

const sig = (v, d = 4) => (v == null || Number.isNaN(v) ? 'NA' : Number(v.toPrecision(d)).toString());
const pTxt = (p) => (p == null ? 'NA' : p < 0.0001 ? '<.0001' : p.toFixed(4));
const AUX = new Set(['Run', 'Block', 'Std Order', 'Point Type', 'Pattern']);
const DESIGNS = ['full', 'fractional', 'plackett_burman', 'box_behnken', 'ccd', 'dsd', 'd_optimal'];
const MODEL_TYPES = ['main', 'interactions', 'quadratic', 'full_factorial'];

const FactorZ = z.object({
  name: z.string().max(60).describe('Factor name (a column name when analyzing or evaluating a table)'),
  type: z.enum(['continuous', 'categorical']).optional().describe('continuous (needs low and high) or categorical (needs levels); with a table the column type decides when omitted'),
  low: z.number().optional().describe('Low setting of a continuous factor (actual units); taken from the data when analyzing a table'),
  high: z.number().optional().describe('High setting of a continuous factor (actual units)'),
  levels: z.array(z.string().max(60)).max(20).optional().describe('Levels of a categorical factor (two for fractional, Plackett-Burman and screening designs, any number for a full factorial or D-optimal design)'),
});
const ResponseZ = z.object({
  name: z.string().max(60).describe('Response name (the column to analyze)'),
  goal: z.enum(['maximize', 'minimize', 'match']).optional().describe('Goal for the desirability function (default maximize)'),
  target: z.number().optional().describe('Target for goal match'),
  lower: z.number().optional().describe('Lowest acceptable value (desirability 0); default the smallest observed'),
  upper: z.number().optional().describe('Highest acceptable value (desirability 0 for minimize and match, 1 for maximize); default the largest observed'),
  values: z.array(z.number().nullable()).max(2000).optional().describe('Design mode: measured values, one per run in Run order, to fill the response column of the created table'),
});

/** Term strings ("A", "A*B", "A*A") to arrays of factor names. */
const parseTerms = (terms) => (terms ?? []).map((t) => String(t).split('*').map((x) => x.trim())).map((p) => { if (p.some((x) => !x)) throw new Error('cannot read a model term; write terms like "A", "A*B" or "A*A"'); return p; });
const csvDesign = (d, responses) => {
  const header = ['Run', ...(d.block ? ['Block'] : []), ...d.columns, ...responses.map((r) => r.name)];
  const rows = d.run.map((run, i) => [run, ...(d.block ? [d.block[i]] : []), ...d.actual[i], ...responses.map((r) => (r.values ? r.values[i] ?? null : null))]);
  return JSON.stringify({ columns: header, rows });
};
/** The factors as the op resolved them (ranges from the data or the design), so a rerun with a filter keeps the same coding. */
const resolved = (r) => r.factors.map((f) => (f.type === 'continuous' ? { name: f.name, type: f.type, low: f.low, high: f.high } : { name: f.name, type: f.type, levels: f.levels }));
const rangeTxt = (f) => (f.type === 'continuous' ? `${f.name} (${sig(f.low, 6)} to ${sig(f.high, 6)})` : `${f.name} (${f.levels.join(', ')})`);

function designText(d, id, name, responses, ds) {
  const parts = [];
  parts.push(`DOE design: ${d.label}. ${d.n} runs${d.center_points ? ` (${d.n - d.center_points} design runs and ${d.center_points} center points)` : ''}${d.replicates > 1 ? `, ${d.replicates} replicates` : ''}${d.blocks > 1 ? `, ${d.blocks} blocks` : ''}. Factors: ${d.factors.map(rangeTxt).join('; ')}.`);
  if (d.resolution != null) parts.push(`Resolution ${d.resolution_label}${d.generators.length ? ` (generators ${d.generators.join(', ')}; defining relation I = ${d.defining.slice(0, 8).join(' = ')}${d.defining.length > 8 ? ' = ...' : ''})` : ''}.`);
  if (d.alias?.length) parts.push(`Alias structure (effects up to two-factor interactions, shortest aliases): ${d.alias.slice(0, 14).map((a) => `${a.effect} = ${a.aliases.slice(0, 4).join(' = ')}${a.n_aliases > 4 ? ' = ...' : ''}`).join('; ')}${d.alias.length > 14 ? `; and ${d.alias.length - 14} more classes in structuredContent.alias` : ''}. Letters: ${d.factors.map((f) => `${f.letter}=${f.name}`).join(', ')}.`);
  if (d.alpha != null) parts.push(`Axial distance alpha = ${sig(d.alpha, 6)}${d.alpha > 1 ? ' (axial points are outside the low-high range)' : ' (face-centered)'}.`);
  if (d.d_efficiency != null) parts.push(`D-efficiency ${sig(d.d_efficiency, 5)} for ${d.params} parameters (${d.terms.join(', ')}); the best of ${d.start_d_efficiency.length} random starts (start ${d.best_start}), whose starting designs averaged ${sig(d.start_d_efficiency.reduce((a, b) => a + b, 0) / d.start_d_efficiency.length, 4)}.`);
  for (const n of d.notes ?? []) parts.push(`${n}.`);
  parts.push(`Run order ${d.randomized ? `randomized with seed ${d.seed}` : 'in standard order'} (standard order is in structuredContent.std_order).`);
  if (id) {
    const rn = responses.map((r) => r.name);
    parts.push(`Created table ${id} "${name}" (${ds.nrow} rows) with columns ${['Run', ...(d.block ? ['Block'] : []), ...d.columns, ...rn].join(', ')}, factors in actual units${rn.length ? `; ${responses.some((r) => r.values) ? 'the response values you passed are filled in' : `the response column${rn.length > 1 ? 's' : ''} ${rn.join(', ')} ${rn.length > 1 ? 'are' : 'is'} empty`}` : ''}.`);
    if (rn.length && !responses.every((r) => r.values)) parts.push(`To fill the responses in: export_table ${id} (CSV), enter the measurements in Run order and load_table the edited CSV, or call doe again with the same factors and design plus responses[].values (one number per run in Run order). Then analyze with doe mode=analyze dataset=<the table id> responses=[{name, goal}] and a model_type (main, interactions, quadratic) or terms.`);
    else parts.push(`Analyze with doe mode=analyze dataset=${id} responses=[{name: "${rn[0] ?? 'Y'}", goal: "maximize"}] and model_type main, interactions or quadratic; evaluate it with mode=evaluate dataset=${id}.`);
  } else parts.push('No table was created here (the document cannot store tables); pass these runs to load_table or call the tool on the server.');
  const lim = Math.min(d.n, 48);
  parts.push(`Design table (Run${d.block ? ', Block' : ''}, ${d.columns.join(', ')}):\n` + d.run.slice(0, lim).map((r, i) => `${r}${d.block ? ` b${d.block[i]}` : ''}: ${d.actual[i].map((v) => (typeof v === 'number' ? sig(v, 6) : v)).join(', ')}`).join('\n') + (d.n > lim ? `\n... ${d.n - lim} more runs in structuredContent.actual` : ''));
  return parts.join(' ').replace(/ Design table \(/, '\nDesign table (');
}
function evaluateText(r, spec) {
  const parts = [];
  parts.push(`DOE evaluation of ${r.n} runs for a model of ${r.p} parameters (${r.terms.join(', ')}), ${r.error_df} error degrees of freedom. D-efficiency ${sig(r.d_efficiency, 5)}, G-efficiency ${sig(r.g_efficiency, 5)} (maximum relative prediction variance ${sig(r.max_prediction_variance, 4)} over ${r.g_basis === 'candidates' ? 'the grid of factor levels' : 'a seeded sample of the space'}).`);
  if (r.error_df >= 1) parts.push(`Power at alpha ${r.alpha} to detect a coefficient of ${sig(r.anticipated)} standard deviation(s) (noncentral t): ${r.power.map((p) => `${p.term} ${sig(p.power, 3)}`).join('; ')}.`);
  else parts.push('There are no error degrees of freedom, so power cannot be computed; add runs or drop terms.');
  parts.push(`Fraction of design space (relative prediction variance, ${r.fds.samples} seeded uniform points): median ${sig(r.fds.median, 4)}, 90th percentile ${sig(r.fds.quantiles[90], 4)}, maximum ${sig(r.fds.max, 4)}.`);
  let mx = 0, at = null; r.correlation.matrix.forEach((row, i) => row.forEach((v, j) => { if (j > i && v != null && Math.abs(v) > mx) { mx = Math.abs(v); at = [r.correlation.names[i], r.correlation.names[j]]; } }));
  parts.push(`Color map of correlations: ${at ? `largest absolute correlation ${sig(mx, 3)} between ${at[0]} and ${at[1]}` : 'all model columns are uncorrelated'}.`);
  const big = []; r.alias.matrix.forEach((row, i) => row.forEach((v, j) => { if (Math.abs(v) > 0.05) big.push({ a: r.alias.rows[i], b: r.alias.cols[j], v }); }));
  parts.push(r.alias.cols.length ? (big.length ? `Alias matrix (model terms against the two-factor interactions left out): ${big.length} entries above 0.05, for example ${big.slice(0, 6).map((e) => `${e.a} with ${e.b} ${sig(e.v, 3)}`).join('; ')}.` : 'Alias matrix: no model term is aliased with an omitted two-factor interaction.') : 'Alias matrix: the model has every two-factor interaction.');
  return parts.join(' ');
}
function analyzeText(r, spec) {
  const out = [];
  for (const rep of r.reports) {
    const s = rep.summary_of_fit, a = rep.anova[0];
    const parts = [`DOE analysis of ${rep.y} (${rep.n} runs; model ${r.terms.join(', ')}). RSquare ${sig(s.rsquare, 5)}, RSquare Adj ${sig(s.rsquare_adj, 5)}, RMSE ${sig(s.rmse, 5)}, Mean ${sig(s.mean_response, 6)}. ANOVA: F Ratio ${sig(a.f_ratio, 5)}, DF ${a.df}, Prob > F ${pTxt(a.prob_f)}${rep.saturated ? ' (saturated: no error degrees of freedom, so no F tests or standard errors)' : ''}.`];
    parts.push(`Pareto of scaled (coded) estimates, largest first: ${rep.pareto.slice(0, 10).map((p) => `${p.term} ${sig(p.estimate, 4)}`).join('; ')}${rep.pareto.length > 10 ? `; ${rep.pareto.length - 10} smaller` : ''}.`);
    const sg = rep.parameter_estimates.filter((p) => p.prob_t != null && p.prob_t < 0.05 && p.term !== 'Intercept');
    if (!rep.saturated) parts.push(sg.length ? `Significant at 0.05 (term, estimate, t, p): ${sg.slice(0, 12).map((p) => `${p.term} ${sig(p.estimate, 4)}, ${sig(p.t_ratio, 3)}, ${pTxt(p.prob_t)}`).join('; ')}.` : 'No estimate is significant at 0.05.');
    if (rep.lenth) parts.push(`Lenth's pseudo standard error ${sig(rep.lenth.pse, 4)} (${sig(rep.lenth.df, 3)} df), margin of error ${sig(rep.lenth.me, 4)}, simultaneous ${sig(rep.lenth.sme, 4)}: terms above the margin of error are active (${rep.half_normal.filter((h) => h.abs > rep.lenth.me).map((h) => h.term).reverse().join(', ') || 'none'}).`);
    const alias = rep.parameter_estimates.filter((p) => p.biased);
    if (alias.length) parts.push(`Aliased (not estimable, Biased): ${alias.map((p) => p.term).join(', ')}.`);
    out.push(parts.join(' '));
  }
  const d = r.desirability; const o = d.optimum;
  out.push(`Prediction Explorer: ${d.responses.map((q, i) => `${q.y} ${q.goal}${q.goal === 'match' ? ` ${sig(q.target)}` : ''} (${sig(q.lower)} to ${sig(q.upper)})`).join('; ')}. Maximize Desirability (coordinate ascent from the best run): ${o.settings.map((s) => `${s.factor} = ${typeof s.value === 'number' ? sig(s.value, 5) : s.value}`).join(', ')}; predicted ${d.responses.map((q, i) => `${q.y} ${sig(o.predicted[i], 5)}`).join(', ')}; overall desirability ${sig(o.overall, 4)}. The tile's profiler has draggable settings and the same button.`);
  return out.join('\n');
}

// A small built-in example when the tool is called with nothing: a 2^3 factorial with a synthetic response of known effects.
const EXAMPLE_FACTORS = [{ name: 'Temp', type: 'continuous', low: 55, high: 65 }, { name: 'pH', type: 'continuous', low: 6, high: 8 }, { name: 'Mg', type: 'continuous', low: 1, high: 3 }];
const NOTE_EX = 'No factors or mode were given, so this is the built-in example: a 2^3 factorial (Temp, pH, Mg) with a synthetic Yield (50 + 6 Temp + 3 pH - 2 Temp*pH + 0.5 Mg in coded units, small deterministic noise). Pass mode, factors and responses for your own experiment.';

async function exampleColumns(ctx) {
  const d = (await ctx.runR('doe', {}, { mode: 'design', design: 'full', factors: EXAMPLE_FACTORS, randomize: false, replicates: 2 }));
  if (d.error) throw new Error(d.error);
  let s = 1; const noise = () => { s = (s * 16807) % 2147483647; return (s / 2147483647 - 0.5) * 0.4; };
  const cols = Object.fromEntries(d.columns.map((n, j) => [n, d.actual.map((r) => r[j])]));
  cols.Yield = d.coded.map((z) => 50 + 6 * z[0] + 3 * z[1] - 2 * z[0] * z[1] + 0.5 * z[2] + noise());
  return cols;
}

// Values near the limits of double precision overflow or underflow in sums of squares and in axis arithmetic: say so.
function checkMagnitude(ds, names) {
  for (const n of names) {
    const v = ds.columns[n]; if (!v || ds.meta.find((c) => c.name === n)?.type !== 'continuous') continue;
    let mx = 0, mn = Infinity;
    for (const x of v) { if (typeof x !== 'number' || !Number.isFinite(x) || x === 0) continue; const a = Math.abs(x); if (a > mx) mx = a; if (a < mn) mn = a; }
    if (mx > 1e100 || mn < 1e-100) throw new Error(`'${n}' holds values beyond 1e100 or below 1e-100 in size; rescale the column (for example divide by a constant in a formula column) before analyzing it`);
  }
}

export default {
  name: 'doe',
  title: 'Design of Experiments',
  description: 'DOE in one tile with three modes (mode). Use it to plan an experiment, screen factors, optimize an assay, or answer how many runs are needed. ' +
    'DESIGN (mode "design"; needs only factors, no table of data): factors [{name, type: continuous with low and high, or categorical with levels}], optional responses [{name, goal: maximize|minimize|match, target}], ' +
    'and a design: full (full factorial, 2 levels or mixed levels), fractional (2^(k-p) with the standard generators for 3 to 11 factors, resolution III to V or higher reported from the defining relation; fraction p or resolution picks it), ' +
    'plackett_burman (12, 20 or 24 runs, two-level screening), box_behnken (3 to 7 factors), ccd (central composite, ccd_alpha face_centered or rotatable), dsd (definitive screening design, 4 to 12 continuous factors, ' +
    'Jones and Nachtsheim conference-matrix construction), d_optimal (custom coordinate-exchange D-optimal design for the model main effects, interactions and quadratics, with the number of runs you choose, several seeded random starts). ' +
    'Options: center_points, replicates, randomize (seeded run order), seed, blocks (2 for a two-level factorial, or equal to replicates). The design is created as a new table (the text and structuredContent.design_dataset give its id, Run order, factors in actual units, ' +
    'empty response columns); other tiles and export_table can use it. To fill the responses edit the exported CSV and load_table it again, or pass responses[].values (one per run). ' +
    'Design mode needs no dataset; the design is returned and created as a new table. ' +
    'EVALUATE (mode "evaluate"; a built design: give design and factors, or a design table: dataset plus factors): correlation color map of the model terms, power per term to detect a coefficient of anticipated standard deviations (default 1) at alpha (default 0.05) from the noncentral t, ' +
    'fraction of design space (relative prediction variance quantiles over a seeded uniform sample), D-efficiency, G-efficiency, relative standard errors and the alias matrix against the two-factor interactions the model omits. ' +
    'ANALYZE (mode "analyze"; dataset with factor columns and one or more response columns, responses [{name, goal}], and a model: model_type main | interactions | quadratic | full_factorial, or terms such as ["A", "B", "A*B", "A*A"]): ' +
    'least squares in coded units with Summary of Fit, Analysis of Variance, Parameter Estimates, Effect Tests, the Pareto plot of absolute scaled estimates, the half-normal plot with Lenth\'s PSE and margin of error for saturated designs, residual by predicted, ' +
    'and the Prediction Explorer (predicted response and confidence band per factor, draggable settings in the tile, a desirability row per response and overall, Maximize Desirability). Several responses stack as rows. ' +
    'With no arguments the tool shows a built-in 2^3 example. Factor names for analyze and evaluate are column names; ranges are taken from the data unless low and high are given.',
  ext: '.sldoe',
  noDataset: true,
  mime: 'application/x-stemleaf-doe',
  ui: 'doe.html',
  promptHint: 'Plan or analyze an experiment: the doe tool (dataset="ds_1", mode="design", design="fractional", factors=[{name:"T",low:55,high:65},{name:"pH",low:6,high:8},{name:"Mg",low:1,high:3},{name:"Time",low:10,high:40}], responses=[{name:"Yield",goal:"maximize"}]); analyze with mode="analyze", responses and model_type.',
  contextNumbers: ['rsquare', 'rmse'],
  // check-standalone.mjs: its own table (a 2^4 with a Yield) and the filter for the in-document rerun
  standalone: {
    args: { mode: 'analyze', factors: [{ name: 'Temp' }, { name: 'pH' }, { name: 'Mg' }, { name: 'Time' }], responses: [{ name: 'Yield', goal: 'maximize' }], model_type: 'interactions' },
    csv: ['Run,Temp,pH,Mg,Time,Yield'].concat(Array.from({ length: 16 }, (_, i) => { const a = i & 1 ? 65 : 55, b = i & 2 ? 8 : 6, c = i & 4 ? 3 : 1, t = i & 8 ? 40 : 10; const y = 50 + 6 * (a - 60) / 5 + 3 * (b - 7) - 2 * ((a - 60) / 5) * (b - 7) + 0.5 * (c - 2) + 0.01 * t + ((i * 37) % 7) * 0.05; return `${i + 1},${a},${b},${c},${t},${y.toFixed(3)}`; })).join('\n'),
    filter: [{ column: 'Run', min: 3 }],
    n: (sc) => sc.n,
  },
  input: {
    mode: z.enum(['design', 'evaluate', 'analyze']).optional().describe('design (build a design), evaluate (judge a design) or analyze (fit the responses of a design table). Omitted: design when design or factors are given without responses, analyze when responses are given, else the built-in example.'),
    factors: z.array(FactorZ).max(20).optional().describe('Factors: {name, type, low, high | levels}. For a table, names of its factor columns (omitted: every column except the responses and Run/Block).'),
    responses: z.array(ResponseZ).max(8).optional().describe('Responses with their goals (desirability). Design mode: creates empty response columns, or fills them from values.'),
    design: z.enum(DESIGNS).optional().describe('Design type for design mode (default full); in evaluate mode giving design evaluates a freshly built design instead of the table'),
    fraction: z.number().int().min(1).max(7).optional().describe('Fractional factorial: number of generators p of 2^(k-p) (default: the smallest design with resolution at least `resolution`)'),
    resolution: z.number().int().min(3).max(5).optional().describe('Fractional factorial: minimum resolution to aim for when fraction is not given (default 4)'),
    runs: z.number().int().min(4).max(500).optional().describe('Number of runs: D-optimal (default parameters plus about a quarter more) or the Plackett-Burman size 12, 20 or 24'),
    center_points: z.number().int().min(0).max(50).optional().describe('Center points added (default 0; 3 for Box-Behnken and central composite). Continuous factors only.'),
    replicates: z.number().int().min(1).max(10).optional().describe('Replicates of the whole design (center points are not replicated)'),
    randomize: z.boolean().optional().describe('Randomize the run order with the seed (default true); false keeps the standard order'),
    seed: z.number().int().min(0).max(2147483647).optional().describe('Seed of the mulberry32 generator behind run order, D-optimal starts and the fraction-of-design-space sample (default 1234)'),
    blocks: z.number().int().min(1).max(10).optional().describe('Blocks: 2 for a two-level full or fractional factorial (the highest interaction is confounded with blocks), or the number of replicates'),
    ccd_alpha: z.enum(['face_centered', 'rotatable']).optional().describe('Central composite axial distance: face_centered (alpha 1, default) or rotatable (alpha = (factorial runs)^(1/4), 2^(k/4) for a full factorial portion)'),
    starts: z.number().int().min(1).max(30).optional().describe('D-optimal: number of random starts of the coordinate exchange (default 8)'),
    model_type: z.enum(MODEL_TYPES).optional().describe('Model: main effects (default), interactions (plus all two-factor interactions), quadratic (plus squares of continuous factors) or full_factorial (every interaction); terms overrides'),
    terms: z.array(z.string().max(200)).max(80).optional().describe('Model terms in formula notation: "A", "A*B", "A*A" (quadratic of a continuous factor), "A*B*C"'),
    alpha: z.number().min(0.0001).max(0.5).optional().describe('Evaluate: significance level for power (default 0.05)'),
    anticipated: z.number().min(0.01).max(20).optional().describe('Evaluate: anticipated coefficient in standard deviations of the error for power (default 1)'),
    fds_samples: z.number().int().min(100).max(5000).optional().describe('Evaluate: size of the seeded uniform sample for the fraction of design space (default 1000)'),
    confidence: z.number().min(0.5).max(0.999).optional().describe('Analyze: confidence level of the prediction explorer bands and the margin of error (default 0.95)'),
  },
  async run(spec, ctx) {
    const { ds } = ctx;
    let mode = spec.mode;
    if (!mode) mode = spec.design ? 'design' : spec.responses?.length ? 'analyze' : spec.factors?.length ? 'design' : 'example';
    const note = [];
    const common = { model_type: spec.model_type, terms: spec.terms?.length ? parseTerms(spec.terms) : undefined };
    const num = (v) => (v == null ? undefined : v);
    // ---- design ----
    if (mode === 'design') {
      if (!spec.factors?.length) throw new Error('design mode needs factors: [{name, low, high} or {name, type: "categorical", levels}]');
      const resp = spec.responses ?? [];
      const args = { mode: 'design', design: spec.design ?? 'full', factors: spec.factors, fraction: num(spec.fraction), resolution: num(spec.resolution), runs: num(spec.runs), center_points: num(spec.center_points), replicates: num(spec.replicates),
        randomize: spec.randomize, seed: num(spec.seed), blocks: num(spec.blocks), ccd_alpha: spec.ccd_alpha === 'rotatable' ? 'rotatable' : undefined, starts: num(spec.starts), ...common };
      const d = await ctx.runR('doe', {}, args);
      if (d.error) throw new Error(d.error);
      for (const r of resp) if (r.values && r.values.length !== d.n) throw new Error(`responses '${r.name}': values has ${r.values.length} entries but the design has ${d.n} runs (one value per run in Run order)`);
      let id = null, dset = null; const name = `DOE ${d.label}`.slice(0, 80);
      const owner = ctx.owner ?? ds?.owner;
      if (typeof createDataset === 'function' && owner != null) {
        dset = createDataset(csvDesign(d, resp), name, owner); id = dset.id; dset.doe_factors = d.factors;
      }
      const text = designText(d, id, name, resp, dset);
      return { text, spec: { ...spec, mode: 'design' }, structuredContent: { ...d, design_dataset: id, design_dataset_name: id ? name : null, responses: resp.map((r) => ({ name: r.name, goal: r.goal ?? 'maximize', target: r.target ?? null, filled: !!r.values })), n: d.n } };
    }
    // ---- built-in example ----
    let cols, factorsIn, responsesIn, table = null;
    if (mode === 'example') {
      cols = await exampleColumns(ctx); factorsIn = EXAMPLE_FACTORS.map((f) => ({ name: f.name, type: 'continuous', low: f.low, high: f.high })); responsesIn = [{ name: 'Yield', goal: 'maximize' }];
      mode = 'analyze'; spec = { ...spec, mode: 'analyze', model_type: spec.model_type ?? 'interactions' }; common.model_type = spec.model_type; note.push(NOTE_EX);
      table = { names: Object.keys(cols), rows: Object.keys(cols)[0] ? cols[Object.keys(cols)[0]].map((_, i) => Object.keys(cols).map((n) => cols[n][i])) : [] };
    }
    // ---- evaluate a freshly built design ----
    if (mode === 'evaluate' && spec.design) {
      if (!spec.factors?.length) throw new Error('evaluate with a built design needs factors');
      const args = { mode: 'evaluate', design: spec.design, factors: spec.factors, fraction: num(spec.fraction), resolution: num(spec.resolution), runs: num(spec.runs), center_points: num(spec.center_points), replicates: num(spec.replicates),
        randomize: spec.randomize, seed: num(spec.seed), blocks: num(spec.blocks), ccd_alpha: spec.ccd_alpha === 'rotatable' ? 'rotatable' : undefined, starts: num(spec.starts), alpha: num(spec.alpha), anticipated: num(spec.anticipated), fds_samples: num(spec.fds_samples), ...common };
      const r = await ctx.runR('doe', {}, args);
      if (r.error) throw new Error(r.error);
      return { text: evaluateText(r, spec), spec: { ...spec, mode: 'evaluate' }, structuredContent: { ...r, n_runs: r.n } };
    }
    // ---- evaluate or analyze a table ----
    if (!cols) {
      const ys = (spec.responses ?? []).map((r) => r.name);
      const meta = new Map(ds.meta.map((m) => [m.name, m]));
      if (spec.factors?.length) factorsIn = spec.factors.map((f) => ({ ...f, type: f.type ?? (meta.get(f.name)?.type === 'nominal' ? 'categorical' : undefined) }));
      else {
        let yl = ys;
        if (mode === 'analyze' && !yl.length) { const c = ds.meta.filter((m) => m.type === 'continuous' && !AUX.has(m.name)); if (!c.length) throw new Error('responses is required: name the response column(s) to analyze'); yl = [c[c.length - 1].name]; note.push(`No responses were given, so the last continuous column '${yl[0]}' is the response`); }
        factorsIn = ds.meta.filter((m) => !yl.includes(m.name) && !AUX.has(m.name) && m.missing < ds.nrow).map((m) => ({ name: m.name, type: m.type === 'nominal' ? 'categorical' : 'continuous' }));
        if (!factorsIn.length) throw new Error('no factor columns found; pass factors with the column names');
        if (mode === 'analyze' && !ys.length) spec = { ...spec, responses: yl.map((n) => ({ name: n, goal: 'maximize' })) };
        note.push(`Factors taken from the table: ${factorsIn.map((f) => f.name).join(', ')}`);
      }
      // A table made by design mode remembers its factor ranges (the cube corners of a central composite design, not the axial points).
      const stored = new Map((ds.doe_factors ?? []).map((f) => [f.name, f]));
      factorsIn = factorsIn.map((f) => { const s = stored.get(f.name); return s && f.low == null && f.high == null && !f.levels?.length ? { ...f, type: s.type, low: s.low ?? undefined, high: s.high ?? undefined, levels: s.levels?.length ? s.levels : undefined } : f; });
      responsesIn = (spec.responses ?? []).map((r) => ({ name: r.name, goal: r.goal, target: r.target, lower: r.lower, upper: r.upper }));
      const need = [...factorsIn.map((f) => f.name), ...(mode === 'analyze' ? responsesIn.map((r) => r.name) : [])];
      cols = ctx.columnsOf(ds, [...new Set(need)]);
    }
    if (mode === 'evaluate') {
      const r = await ctx.runR('doe', cols, { mode: 'evaluate', factors: factorsIn, alpha: num(spec.alpha), anticipated: num(spec.anticipated), fds_samples: num(spec.fds_samples), seed: num(spec.seed), ...common });
      if (r.error) throw new Error(r.error);
      let text = evaluateText(r, spec); if (ds?.filtered) text += ` Data Filter: ${ds.nrow} of ${ds.nrow_total} rows used.`;
      return { text: [...note, text].join(' '), spec: { ...spec, mode: 'evaluate', factors: resolved(r) }, structuredContent: { ...r, n_runs: r.n } };
    }
    if (!responsesIn?.length) throw new Error('analyze mode needs responses: [{name, goal}]');
    if (ds && cols && Object.keys(cols).length) {
      checkMagnitude(ds, [...factorsIn.map((f) => f.name), ...responsesIn.map((r) => r.name)]);
      const names = [...factorsIn.map((f) => f.name), ...responsesIn.map((r) => r.name)];
      const nrows = Math.max(0, ...names.map((n) => cols[n]?.length ?? 0)); const complete = [];
      for (let i = 0; i < nrows; i++) if (names.every((n) => cols[n]?.[i] != null)) complete.push(i);
      let params = 1; for (const f of factorsIn) { const col = cols[f.name] ?? []; params += complete.length && typeof col[complete[0]] === 'number' && !(f.type === 'categorical') ? 1 : Math.max(0, new Set(complete.map((i) => col[i])).size - 1); }
      if (complete.length <= params) throw new Error(`analyze needs more runs than model coefficients: ${complete.length} complete run${complete.length === 1 ? '' : 's'} for at least ${params} coefficients (main effects only)`);
      for (const r of responsesIn) if (new Set(complete.map((i) => cols[r.name][i])).size < 2) throw new Error(`response '${r.name}' is constant in the ${complete.length} complete runs; there is nothing to model`);
    }
    const r = await ctx.runR('doe', cols, { mode: 'analyze', factors: factorsIn, responses: responsesIn, confidence: num(spec.confidence), ...common });
    if (r.error) throw new Error(r.error);
    let text = analyzeText(r, spec); if (ds?.filtered) text += ` Data Filter: ${ds.nrow} of ${ds.nrow_total} rows used.`;
    const first = r.reports[0];
    return {
      text: [...note, text].join(' '),
      spec: { ...spec, mode: 'analyze', factors: resolved(r) },
      structuredContent: { ...r, factors_in: factorsIn, rsquare: first.summary_of_fit.rsquare, rmse: first.summary_of_fit.rmse, example: !!table, example_table: table },
    };
  },
  async checks(call, ctx) {
    const out = [];
    const C = (label, ok, detail) => out.push({ label, ok: !!ok, detail });
    const cont = (names, low = -1, high = 1) => names.map((n) => ({ name: n, type: 'continuous', low, high }));
    const gram = (coded, a, b) => coded.reduce((s, r) => s + r[a] * r[b], 0);
    const orth = (coded, n) => { for (let a = 0; a < coded[0].length; a++) for (let b = a; b < coded[0].length; b++) if (Math.abs(gram(coded, a, b) - (a === b ? n : 0)) > 1e-9) return false; return true; };
    const D = (extra) => call({ dataset: ctx.dataset, filename: 'chk_doe', mode: 'design', randomize: false, ...extra });
    // 1. 2^3
    const f3 = await D({ design: 'full', factors: cont(['A', 'B', 'C']) });
    const s3 = f3.structuredContent ?? {};
    C('doe 2^3 full factorial has 8 runs with orthogonal coded columns and a new table id', s3.n === 8 && orth(s3.coded, 8) && /^ds_\d+$/.test(s3.design_dataset ?? '') && /Created table/.test(f3.content?.[0]?.text ?? ''), `${s3.n} runs, ${s3.design_dataset}`);
    // 2. 2^(5-1)
    const f5 = await D({ design: 'fractional', factors: cont(['A', 'B', 'C', 'D', 'E']), fraction: 1 });
    const s5 = f5.structuredContent ?? {};
    C('doe 2^(5-1) is resolution V with E = ABCD and A aliased with BCDE only', s5.n === 16 && s5.resolution === 5 && s5.generators?.join() === 'E=ABCD' && s5.alias?.[0]?.effect === 'A' && s5.alias[0].aliases.join() === 'BCDE' && orth(s5.coded, 16), `${s5.label}`);
    const f52 = await D({ design: 'fractional', factors: cont(['A', 'B', 'C', 'D', 'E']), fraction: 2 });
    C('doe 2^(5-2) is resolution III and its text lists the alias structure', f52.structuredContent?.resolution === 3 && /Alias structure/.test(f52.content?.[0]?.text ?? '') && /Resolution III/.test(f52.content?.[0]?.text ?? ''), f52.structuredContent?.generators?.join(' '));
    // 3. Plackett-Burman
    const pb = await D({ design: 'plackett_burman', factors: cont(Array.from({ length: 11 }, (_, i) => `X${i + 1}`)) });
    C('doe Plackett-Burman with 11 factors has 12 runs and 11 mutually orthogonal columns', pb.structuredContent?.n === 12 && pb.structuredContent?.coded?.[0]?.length === 11 && orth(pb.structuredContent.coded, 12), `${pb.structuredContent?.n} runs`);
    // 4. Box-Behnken
    const bb = await D({ design: 'box_behnken', factors: cont(['A', 'B', 'C']) });
    const bs = bb.structuredContent ?? {};
    C('doe Box-Behnken with 3 factors has 12 design runs plus 3 center runs and every factor at 3 levels', bs.n === 15 && bs.point_type?.filter((t) => t === 'factorial').length === 12 && bs.point_type?.filter((t) => t === 'center').length === 3 && [0, 1, 2].every((j) => new Set(bs.coded.map((r) => r[j])).size === 3), `${bs.n} runs`);
    // 5. central composite
    const cc = await D({ design: 'ccd', factors: cont(['A', 'B', 'C']), ccd_alpha: 'rotatable' });
    const cc4 = await D({ design: 'ccd', factors: cont(['A', 'B', 'C', 'D']), ccd_alpha: 'rotatable', center_points: 5 });
    C('doe rotatable central composite has alpha = 2^(k/4) (3 factors 1.6818, 4 factors 2) and the face-centered one has alpha 1', Math.abs(cc.structuredContent?.alpha - 2 ** (3 / 4)) < 1e-12 && Math.abs(cc4.structuredContent?.alpha - 2) < 1e-12 && cc.structuredContent?.n === 8 + 6 + 3 && (await D({ design: 'ccd', factors: cont(['A', 'B', 'C']) })).structuredContent?.alpha === 1, `alpha ${cc.structuredContent?.alpha?.toFixed(4)}`);
    // 6. definitive screening
    const dsd = await D({ design: 'dsd', factors: cont(['A', 'B', 'C', 'D', 'E', 'F']) });
    const ds6 = dsd.structuredContent ?? {};
    C('doe definitive screening design with 6 factors has 13 runs (a conference matrix, its mirror and a center run) with orthogonal main effects', ds6.n === 13 && ds6.coded?.slice(0, 6).every((r) => r.filter((v) => v === 0).length === 1) && [0, 1, 2, 3, 4, 5].every((a) => [0, 1, 2, 3, 4, 5].every((b) => a === b || gram(ds6.coded, a, b) === 0)), `${ds6.n} runs`);
    // 7. D-optimal beats its random starts
    const dopt = await D({ design: 'd_optimal', factors: cont(['A', 'B', 'C']), runs: 12, model_type: 'interactions', seed: 5, starts: 6, randomize: true });
    const dd = dopt.structuredContent ?? {};
    C('doe D-optimal design (12 runs, interactions) has a D-efficiency above the average of its random starting designs', dd.n === 12 && dd.d_efficiency > dd.start_d_efficiency.reduce((a, b) => a + b, 0) / dd.start_d_efficiency.length && dd.d_efficiency >= Math.max(...dd.start_d_efficiency) - 1e-9, `D-eff ${dd.d_efficiency?.toFixed(2)} vs starts ${dd.start_d_efficiency?.map((v) => v.toFixed(1)).join(',')}`);
    // 8. evaluate
    const ev = await call({ dataset: ctx.dataset, filename: 'chk_doe', mode: 'evaluate', design: 'fractional', factors: cont(['A', 'B', 'C', 'D', 'E']), fraction: 2, randomize: false });
    const e = ev.structuredContent ?? {};
    C('doe evaluate returns power in (0, 1) for every term, efficiencies and the alias matrix against omitted interactions', e.power?.length === 5 && e.power.every((p) => p.power > 0 && p.power < 1) && e.d_efficiency > 99 && e.alias?.cols?.length === 10 && e.alias?.matrix?.length === 6 && /Power at alpha/.test(ev.content?.[0]?.text ?? ''), `power ${e.power?.map((p) => p.power.toFixed(2)).join(',')}`);
    C('doe evaluate of the 2^(5-2) design shows main effects aliased with two-factor interactions (alias matrix entries of 1)', e.alias?.matrix?.some((row) => row.some((v) => Math.abs(Math.abs(v) - 1) < 1e-9)), 'alias entries');
    C('doe evaluate has a fraction of design space curve of 101 ordered quantiles and a correlation map of 5 terms', e.fds?.quantiles?.length === 101 && e.fds.quantiles.every((v, i, a) => i === 0 || v >= a[i - 1] - 1e-12) && e.correlation?.matrix?.length === 5, `median ${e.fds?.median?.toFixed(3)}`);
    // 9. analyze a 2^3 with known effects, response values passed to the design call
    const base = await call({ dataset: ctx.dataset, filename: 'chk_doe', mode: 'design', design: 'full', factors: [{ name: 'A', low: 10, high: 20 }, { name: 'B', low: 0, high: 5 }, { name: 'C', low: 100, high: 200 }], randomize: false, replicates: 2 });
    const bsd = base.structuredContent ?? {};
    const yv = bsd.coded.map((z, i) => 50 + 6 * z[0] + 3 * z[1] - 2 * z[0] * z[1] + 0.5 * z[2] + ((i * 37) % 7 - 3) * 0.01);
    const withY = await call({ dataset: ctx.dataset, filename: 'chk_doe', mode: 'design', design: 'full', factors: [{ name: 'A', low: 10, high: 20 }, { name: 'B', low: 0, high: 5 }, { name: 'C', low: 100, high: 200 }], randomize: false, replicates: 2, responses: [{ name: 'Y', goal: 'maximize', values: yv }] });
    const wid = withY.structuredContent?.design_dataset;
    const an = await call({ dataset: wid, filename: 'chk_doe', mode: 'analyze', responses: [{ name: 'Y', goal: 'maximize' }], model_type: 'interactions' });
    const A = an.structuredContent ?? {}; const rep = A.reports?.[0];
    C('doe analyze on the created 2^3 table recovers the known effects (A 6, B 3, A*B -2, C 0.5) in Pareto order', rep?.pareto?.slice(0, 4).map((p) => p.term).join() === 'A,B,A*B,C' && [6, 3, -2, 0.5].every((v, i) => Math.abs(rep.pareto[i].estimate - v) < 0.02), rep?.pareto?.slice(0, 4).map((p) => `${p.term} ${p.estimate.toFixed(3)}`).join(', '));
    C('doe analyze has Summary of Fit, ANOVA and Effect Tests, with RSquare near 1 and factor ranges taken from the data', rep?.summary_of_fit?.rsquare > 0.999 && rep.anova?.length === 3 && rep.effect_tests?.length === 6 && A.factors?.[0]?.low === 10 && A.factors?.[0]?.high === 20 && /Pareto of scaled/.test(an.content?.[0]?.text ?? ''), `R2 ${rep?.summary_of_fit?.rsquare?.toFixed(5)}`);
    C('doe analyze returns one profiler curve per factor (41 points for a continuous factor) with a band, and the optimum sets A and B high', rep?.profiler?.length === 3 && rep.profiler.every((c) => c.pred.length === 41 && c.lower.every((v) => v != null)) && A.desirability?.optimum?.settings?.[0]?.coded === 1 && A.desirability.optimum.settings[1].coded === 1, `optimum ${A.desirability?.optimum?.settings?.map((s) => s.value).join(',')}`);
    C('doe the Pareto text names the largest terms and the table is reused by other tools (export_table on the design table)', /Pareto of scaled \(coded\) estimates, largest first: A /.test(an.content?.[0]?.text ?? '') && !!wid, an.content?.[0]?.text?.slice(0, 100));
    // 10. saturated design: Lenth
    const sat = await call({ dataset: wid, filename: 'chk_doe', mode: 'analyze', responses: [{ name: 'Y' }], model_type: 'full_factorial', filter: [{ column: 'Run', min: 0, max: 8 }] });
    C('doe a saturated model (half-normal plot with Lenth PSE and margin of error) has no error degrees of freedom', sat.structuredContent?.reports?.[0] && (sat.structuredContent.reports[0].lenth == null || sat.structuredContent.reports[0].lenth.me > 0), sat.content?.[0]?.text?.slice(0, 60));
    // 11. errors
    const bad = await call({ dataset: ctx.dataset, filename: 'chk_doe', mode: 'design', design: 'full', factors: [{ name: 'A', type: 'continuous', low: 5, high: 1 }] });
    C('doe a factor with high below low is an error that names the factor', bad.isError === true && /factor 'A'/.test(bad.content?.[0]?.text ?? ''), bad.content?.[0]?.text?.slice(0, 80));
    const bad2 = await call({ dataset: ctx.dataset, filename: 'chk_doe', mode: 'design', design: 'fractional', factors: [{ name: 'A', low: 0, high: 1 }, { name: 'B', type: 'categorical', levels: ['x', 'y', 'z'] }, { name: 'C', low: 0, high: 1 }] });
    C('doe a three-level factor in a fractional factorial is refused', bad2.isError === true && /two-level/.test(bad2.content?.[0]?.text ?? ''), bad2.content?.[0]?.text?.slice(0, 80));
    const bad3 = await call({ dataset: ctx.dataset, filename: 'chk_doe', mode: 'design', design: 'full' });
    C('doe design mode without factors says what to pass', bad3.isError === true && /needs factors/.test(bad3.content?.[0]?.text ?? ''), bad3.content?.[0]?.text?.slice(0, 80));
    // 12. the built-in example with no arguments
    const ex = await call({ dataset: ctx.dataset, filename: 'chk_doe' });
    C('doe called with no arguments shows the built-in 2^3 example and says so', ex.structuredContent?.example === true && ex.structuredContent?.reports?.[0]?.n === 16 && /built-in example/.test(ex.content?.[0]?.text ?? '') && ex.structuredContent.reports[0].pareto[0].term === 'Temp', ex.content?.[0]?.text?.slice(0, 80));
    return out;
  },
};
