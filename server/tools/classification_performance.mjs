import { z } from 'zod';

const sig = (v, d = 4) => (v == null || Number.isNaN(v) ? 'NA' : Number(Number(v).toPrecision(d)).toString());
const pTxt = (p) => (p == null || Number.isNaN(p) ? 'NA' : p < 0.0001 ? '<.0001' : p.toFixed(4));
const names = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);
const level = (c) => `${sig(100 * c, 4)}%`;

// "x/n = p (Wilson l to u; exact l to u)" for one proportion object of the op.
function propText(p, withExact = true) {
  if (!p || !(p.n > 0)) return 'NA (0 samples)';
  let t = `${p.x}/${p.n} = ${sig(p.estimate, 3)} (Wilson ${sig(p.wilson_lower, 3)} to ${sig(p.wilson_upper, 3)}`;
  if (withExact) t += `; exact ${sig(p.exact_lower, 3)} to ${sig(p.exact_upper, 3)}`;
  return t + ')';
}
const kappaText = (k) => (k && Number.isFinite(k.kappa) ? `${sig(k.kappa, 3)} (SE ${sig(k.se, 3)}, ${sig(k.lower, 3)} to ${sig(k.upper, 3)}; z against no agreement ${sig(k.z, 3)}, Prob>|z| ${pTxt(k.prob)})` : 'NA (chance agreement is complete or there are no samples)');
const bootText = (b) => (b && Number.isFinite(b.lower) ? `${sig(b.estimate, 3)} (bootstrap ${sig(b.lower, 3)} to ${sig(b.upper, 3)})` : sig(b?.estimate, 3));

function viewText(v, label, cls, boot, ordered) {
  const out = [`${label}: n ${v.n}. Overall agreement (calls equal to the truth / samples) ${propText(v.overall)}. Cohen's kappa ${kappaText(v.kappa)}.`];
  if (v.weighted_kappa) out.push(`Weighted kappa (${v.weighted_kappa.weights}, classes in the order ${cls.join(' < ')}, called samples) ${kappaText(v.weighted_kappa)}.`);
  out.push(`Balanced accuracy (mean PPA over the classes with truth) ${bootText(boot?.balanced_accuracy ?? { estimate: v.balanced_accuracy })}, macro F1 ${bootText(boot?.macro_f1 ?? { estimate: v.macro_f1 })}.`);
  cls.forEach((c, k) => {
    const q = v.classes[k];
    if (!(q.n_truth > 0) && !(q.n_called > 0)) return;
    out.push(`${c}: PPA ${propText(q.ppa, false)}; NPA ${propText(q.npa, false)}; PPV ${propText(q.ppv, false)}; NPV ${propText(q.npv, false)}.`);
  });
  return out.join(' ');
}

export default {
  name: 'classification_performance',
  title: 'Classification Performance',
  description: 'Accuracy and reproducibility of categorical calls against a reference, for any classifier or assay, including calls made outside this tool. ' +
    'Pass `truth` (the reference class) and `call` (the call), two or more classes; an optional `indeterminate` label that means "no call" (and `missing_is_indeterminate` to count blank calls as such); ' +
    'optional probability columns (`probabilities`, or `prob_prefix` for columns named prefix + class) for a multi-class AUC; optional `sample` and `run` (run, site, operator or replicate) columns for reproducibility. ' +
    'Report: the confusion matrix with row and column percentages; overall percent agreement with Wilson and exact (Clopper-Pearson) intervals; per class positive and negative percent agreement (PPA, NPA), PPV and NPV with intervals; ' +
    'Cohen\'s kappa with its standard error and interval and, for `ordered` classes, weighted kappa; balanced accuracy and macro F1 with percentile-bootstrap intervals from a seeded generator (resampling samples when `sample` is given); ' +
    'all of it twice when there are indeterminate calls: over all samples (an indeterminate call does not agree) and over called samples only; the indeterminate rate per true class with its interval; one-against-rest AUC per class and the Hand and Till multi-class AUC. ' +
    'Reproducibility for samples with two or more calls: pairwise agreement, the fraction of samples whose calls are all identical, Fleiss\' kappa (bootstrap interval), agreement between every pair of runs, and the list of discordant samples (selectable). ' +
    'An acceptance criterion (`criterion_measure` with `criterion_min`) is tested against the confidence limit of the rate, pass or fail with the interval; a note says how many samples per class the interval widths imply. ' +
    'Every rate states its numerator and denominator. Sources: Wilson 1927 and Clopper and Pearson 1934 intervals, Cohen 1960 and 1968 kappa with the standard errors of Fleiss, Cohen and Everitt 1969, Fleiss 1971, Hand and Till 2001, DeLong et al 1988. ' +
    'This is a research and assay-development tool: the estimates describe the samples given and are not a claim of clinical validity or of compliance with any guideline. Call after load_table.',
  ext: '.slcperf',
  mime: 'application/x-stemleaf-classification-performance',
  ui: 'classification_performance.html',
  promptHint: 'Open a classification performance report with the classification_performance tool (dataset="ds_1", truth="truth", call="call", indeterminate="Indeterminate", sample="sample_id", run="run", filename="performance"); clicking a confusion matrix cell selects its samples.',
  contextNumbers: ['n', 'overall_agreement', 'kappa'],
  // check-standalone.mjs: its own table and the filter for the in-document rerun
  standalone: {
    args: { truth: 'truth', call: 'call', indeterminate: 'Indeterminate', sample: 'sample', run: 'run', n_boot: 100 },
    csv: ['idx,sample,run,truth,call'].concat(Array.from({ length: 48 }, (_, i) => {
      const t = ['A', 'B', 'C'][i % 3], flip = i % 7 === 3, ind = i % 11 === 5;
      return `${i + 1},S${(i % 16) + 1},R${Math.floor(i / 16) + 1},${t},${ind ? 'Indeterminate' : flip ? ['B', 'C', 'A'][i % 3] : t}`;
    })).join('\n'),
    filter: [{ column: 'idx', min: 9 }],
    n: (sc) => sc.n,
  },
  input: {
    truth: z.string().max(80).optional().describe('The reference column (nominal): the true class of each row'),
    call: z.string().max(80).optional().describe('The column of calls (nominal): the class called for each row; levels are classes of truth, or the indeterminate label'),
    indeterminate: z.string().max(80).optional().describe('The call value that means "indeterminate / no call" (for example "Indeterminate"); it is not a class'),
    missing_is_indeterminate: z.boolean().optional().describe('Count a blank call as an indeterminate call (default false: such rows are left out and counted)'),
    probabilities: z.array(z.string().max(80)).max(30).optional().describe('One probability column per class, named after the class (or prefix + class when prob_prefix is given); gives one-against-rest and Hand and Till AUC'),
    prob_prefix: z.string().max(40).optional().describe('Prefix of the probability columns, for example "p_" for p_Subtype_A. Without `probabilities`, every column starting with it is used'),
    ordered: z.array(z.string().max(80)).max(30).optional().describe('The classes in their order (lowest to highest), every class once: adds weighted kappa on the called samples'),
    weights: z.enum(['linear', 'quadratic']).optional().describe('Disagreement weights for weighted kappa (default linear)'),
    sample: z.string().max(80).optional().describe('Sample id column: rows with the same id are repeated measurements of one sample (reproducibility, and the bootstrap resamples samples)'),
    run: z.string().max(80).optional().describe('Run, site, operator or replicate column (at most 24 levels): accuracy by run and agreement between every pair of runs'),
    conf_level: z.number().gt(0.5).lt(1).optional().describe('Confidence level of every interval (default 0.95)'),
    ci_method: z.enum(['wilson', 'clopper_pearson']).optional().describe('Interval shown for the rates and used by the acceptance criterion (default wilson); both are always in the result'),
    n_boot: z.number().int().min(0).max(5000).optional().describe('Bootstrap resamples for balanced accuracy, macro F1 and the reproducibility intervals (default 1000; 0 turns it off)'),
    seed: z.number().int().min(0).max(2147483647).optional().describe('Seed of the bootstrap generator (mulberry32, default 2026); the same seed gives the same intervals in R, in the server and in a saved document'),
    criterion_measure: z.enum(['overall_agreement', 'ppa', 'npa', 'ppv', 'npv', 'indeterminate_rate']).optional().describe('Rate to hold to an acceptance criterion; the lower confidence limit must reach criterion_min (the upper limit must stay at or below it for indeterminate_rate)'),
    criterion_min: z.number().gt(0).lt(1).optional().describe('The bound of the criterion, a proportion (for example 0.9)'),
    criterion_mode: z.enum(['all', 'called']).optional().describe('Test the rate over all samples (default) or over called samples only'),
    criterion_one_sided: z.boolean().optional().describe('Use a one-sided limit at the confidence level (default false: the limit of the two-sided interval)'),
    target_halfwidth: z.number().gt(0).lt(0.5).optional().describe('Target half-width of a Wilson interval for the sample-size note (default 0.05)'),
    repro_indeterminate: z.enum(['category', 'exclude']).optional().describe('Reproducibility: an indeterminate call is a category like any other (default) or is left out'),
  },
  async run(spec, ctx) {
    const { ds } = ctx;
    const meta = (n) => {
      const m = ds.meta.find((c) => c.name === n);
      if (!m) throw new Error(`unknown column '${n}'; columns are: ${ds.names.join(', ')}`);
      return m;
    };
    const levelsOf = (n) => new Set(ds.columns[n].filter((v) => v != null && v !== '').map(String));
    // Opened with no columns (the Select Columns launch): a column named like a reference and one named like a call.
    if (!spec.truth || !spec.call) {
      const nom = ds.meta.filter((m) => m.type !== 'continuous' && levelsOf(m.name).size >= 2 && levelsOf(m.name).size <= 30);
      const t = nom.find((m) => /^(truth|reference|ref|true|actual|gold|label|class)/i.test(m.name) || /(truth|reference|actual)/i.test(m.name));
      const c = nom.find((m) => m !== t && /^(call|called|predicted|pred|prediction|result|classification)/i.test(m.name) || /(call|predicted)/i.test(m.name));
      if (!spec.truth && t) spec = { ...spec, truth: t.name };
      if (!spec.call && (c || nom.length >= 2)) spec = { ...spec, call: (c ?? nom.find((m) => m.name !== spec.truth))?.name };
      if (!spec.truth || !spec.call) throw new Error('truth (the reference column) and call (the column of calls) are required');
    }
    if (spec.truth === spec.call) throw new Error('truth and call must be different columns');
    for (const n of [spec.truth, spec.call]) meta(n);
    for (const n of [spec.sample, spec.run]) if (n) meta(n);
    if (spec.sample && spec.run && spec.sample === spec.run) throw new Error('sample and run must be different columns');
    let probs = names(spec.probabilities);
    if (!probs.length && spec.prob_prefix) probs = ds.names.filter((n) => n.startsWith(spec.prob_prefix) && n !== spec.truth && n !== spec.call && meta(n).type === 'continuous');
    for (const p of probs) if (meta(p).type !== 'continuous') throw new Error(`probability column '${p}' is nominal; it must be numeric`);
    if (spec.ordered && spec.ordered.length < 2) throw new Error('ordered needs at least two classes');
    const used = [...new Set([spec.truth, spec.call, ...(spec.sample ? [spec.sample] : []), ...(spec.run ? [spec.run] : []), ...probs])];
    const args = {
      truth: spec.truth, call: spec.call, indeterminate: spec.indeterminate || null, missing_is_indeterminate: spec.missing_is_indeterminate === true,
      prob: probs, prob_prefix: spec.prob_prefix ?? '', ordered: spec.ordered ?? null, weights: spec.weights ?? 'linear',
      sample: spec.sample ?? null, run: spec.run ?? null, conf_level: spec.conf_level ?? 0.95, ci_method: spec.ci_method ?? 'wilson',
      n_boot: spec.n_boot ?? 1000, seed: spec.seed ?? 2026, target_halfwidth: spec.target_halfwidth ?? 0.05,
      repro_indeterminate: spec.repro_indeterminate ?? 'category',
    };
    if (spec.criterion_measure && spec.criterion_min != null) Object.assign(args, { criterion_measure: spec.criterion_measure, criterion_min: spec.criterion_min, criterion_mode: spec.criterion_mode ?? 'all', criterion_one_sided: spec.criterion_one_sided === true });
    const r = await ctx.runR('classification_performance', ctx.columnsOf(ds, used), args);
    if (r.error) throw new Error(r.error);
    const cls = names(r.classes);
    const P = [];
    P.push(`Classification performance: ${r.call} against the reference ${r.truth}, ${r.n} rows${r.n_samples != null ? ` (${r.n_samples} samples)` : ''}, ${cls.length} classes (${cls.join(', ')})` +
      `${r.n_missing_truth ? `; ${r.n_missing_truth} rows left out for a missing truth` : ''}${r.n_missing_call ? `; ${r.n_missing_call} rows left out for a blank call` : ''}. ` +
      `Intervals are ${level(r.conf_level)}, Wilson and exact (Clopper-Pearson). Each rate is written count/denominator: PPA = samples of the class called that class / samples of the class; NPA = samples not of the class that were not called it / samples not of the class; ` +
      `PPV = samples called the class that are of the class / samples called the class; NPV = samples not called the class that are not of the class / samples not called the class; overall agreement = calls equal to the truth / samples.`);
    if (r.has_indeterminate || r.indeterminate) {
      const ir = r.indeterminate_rates;
      P.push(`Indeterminate (${r.indeterminate ?? 'blank call'}): ${propText(ir.overall)} of all samples; by true class ${cls.map((c, k) => `${c} ${propText(ir.classes[k], false)}`).join('; ')}. ` +
        `In the all-samples view an indeterminate call counts as not agreeing (it is a missed call for its true class and counts among the samples not called any class); in the called-samples view indeterminate rows are removed from every numerator and denominator.`);
    }
    const bAll = r.bootstrap?.all, bCal = r.bootstrap?.called;
    P.push(viewText(r.all, r.has_indeterminate ? 'All samples' : 'Samples', cls, bAll, r.ordered));
    if (r.called) P.push(viewText(r.called, `Called samples only (${r.called.n} of ${r.all.n}; ${r.n_indeterminate} indeterminate removed)`, cls, bCal, r.ordered));
    if (r.bootstrap) P.push(`Bootstrap: ${r.bootstrap.n_boot} resamples of ${r.bootstrap.units} (${r.bootstrap.n_units} units), seed ${r.bootstrap.seed}, percentile intervals.`);
    if (r.auc) {
      const a = r.auc;
      P.push(`AUC from probabilities (${a.n} rows${a.n_dropped ? `, ${a.n_dropped} left out for a missing probability` : ''}): one against rest ${a.one_vs_rest.map((o) => `${o.class} ${sig(o.auc, 4)} (${sig(o.lower, 3)} to ${sig(o.upper, 3)}, ${o.n_pos} positive / ${o.n_neg} others)`).join('; ')}; macro average ${sig(a.macro, 4)}; Hand and Till ${sig(a.hand_till, 4)} over ${a.n_pairs} class pairs.`);
    }
    if (r.by_run) P.push(`By run (agreement over all samples of the run): ${r.by_run.map((b) => `${b.run} ${propText(b.agreement_all, false)}`).join('; ')}.`);
    const rp = r.reproducibility;
    if (rp) {
      if (!(rp.n_replicated > 0)) P.push(`Reproducibility: no sample has two or more calls (${rp.n_samples} samples).`);
      else {
        const f = rp.fleiss, bs = rp.bootstrap;
        P.push(`Reproducibility: ${rp.n_replicated} of ${rp.n_samples} samples have two or more calls (${rp.n_rows} rows; indeterminate ${rp.indeterminate_as === 'excluded' ? 'left out' : 'a category'}). ` +
          `Pairwise agreement within sample (mean over samples) ${sig(rp.pairwise_agreement, 3)}${bs?.pairwise && Number.isFinite(bs.pairwise.lower) ? ` (bootstrap ${sig(bs.pairwise.lower, 3)} to ${sig(bs.pairwise.upper, 3)})` : ''}, pooled over pairs ${sig(rp.pairwise_pooled, 3)}; ` +
          `all calls identical in ${propText(rp.all_identical)}; ` +
          `${f ? `Fleiss' kappa ${sig(f.kappa, 3)} on the ${f.n_samples} samples with ${f.m} calls each${bs?.fleiss && Number.isFinite(bs.fleiss.lower) ? ` (bootstrap ${sig(bs.fleiss.lower, 3)} to ${sig(bs.fleiss.upper, 3)})` : ''}, z against no agreement ${sig(f.z, 3)}, Prob>|z| ${pTxt(f.prob)}` : 'no Fleiss kappa (fewer than two samples with the same number of calls)'}. ` +
          `${rp.n_discordant} discordant samples${rp.n_discordant ? `: ${rp.discordant.slice(0, 8).map((d) => `${d.sample} (${d.calls.join(', ')})`).join('; ')}${rp.n_discordant > 8 ? '; ...' : ''}` : ''}.`);
        if (rp.run_pairs?.length) P.push(`Run pairs (samples with both calls, agreeing / samples): ${rp.run_pairs.map((q) => `${q.run_a} vs ${q.run_b} ${q.x}/${q.n}`).join('; ')}.`);
      }
    }
    if (r.criterion) {
      const c = r.criterion;
      P.push(`Acceptance criterion: ${c.measure.replace(/_/g, ' ')} ${c.upper ? 'at most' : 'at least'} ${sig(c.bound, 4)}, tested on the ${c.upper ? 'upper' : 'lower'} ${c.one_sided ? 'one-sided' : 'two-sided'} ${level(r.conf_level)} ${c.method === 'exact' ? 'exact' : 'Wilson'} limit, ${c.view === 'called' ? 'called samples only' : 'all samples'}: ` +
        `${c.rows.map((q) => `${q.label} ${q.x}/${q.n} = ${sig(q.estimate, 3)}, limit ${sig(q.limit, 3)}, ${q.pass ? 'PASS' : 'FAIL'}`).join('; ')}. ${c.all_pass == null ? '' : c.all_pass ? 'Every row passes.' : 'At least one row fails.'}`);
    }
    const ss = r.sample_size;
    P.push(`Sample size: PPA half-widths (Wilson) and the samples per class a half-width of ${sig(ss.target_halfwidth, 3)} would need at the observed rate: ${ss.classes.filter((q) => q.n_truth > 0).map((q) => `${q.class} n ${q.n_truth}, half-width ${sig(q.halfwidth, 3)}, needs ${q.n_needed}`).join('; ')}.` +
      `${Number.isFinite(ss.zero_fail_n) ? ` With every call agreeing, ${ss.zero_fail_n} samples per class are needed for the exact lower limit to reach ${sig(args.criterion_min, 4)}.` : ''} The Sample Size and Power tile plans this properly.`);
    P.push('These estimates describe the samples given; repeated rows of one sample are not independent, so binomial intervals on rows are optimistic when a sample column shows replicates (filter to one run, or read the bootstrap over samples). A research tool, not a claim of clinical validity.');
    if (ds.filtered) P.push(`Data Filter: ${ds.nrow} of ${ds.nrow_total} rows used.`);
    const out = { ...r, columns: ds.meta.map((m) => ({ name: m.name, type: m.type })), overall_agreement: r.all.overall.estimate, kappa: r.all.kappa.kappa };
    return { text: P.join(' '), spec, structuredContent: out };
  },
  async checks(call, ctx) {
    const out = [];
    const ok = (label, cond, detail) => out.push({ label, ok: !!cond, detail });
    const T = (r) => r.content?.[0]?.text ?? '';
    const tol = (a, b, e = 1e-9) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= e * Math.max(1, Math.abs(a), Math.abs(b));

    // the measures table (120 rows): qc (pass/fail) as the reference and group (ctrl/low/high) as the call share no classes, so the matrix has 5 classes
    const a = await call({ dataset: ctx.dataset2, filename: 'chk_cp', truth: 'qc', call: 'group', n_boot: 50 });
    const A = a.structuredContent ?? {};
    ok('classification_performance qc against group: 120 rows, five classes (the union), the matrix adds up to 120 and the text states the denominators', A.n === 120 && A.classes?.length === 5 && A.confusion?.flat().reduce((s, v) => s + v, 0) === 120 && A.all?.overall?.n === 120 && /PPA/.test(T(a)) && /NPV/.test(T(a)) && /\/120/.test(T(a)), T(a).slice(0, 100));
    const sel = await call({ dataset: ctx.dataset2, filename: 'chk_cp', truth: 'qc', call: 'group', n_boot: 0 });
    const G = sel.structuredContent ?? {};
    ok('classification_performance rows carry positions, truth index and call index; selecting a cell is recountable from them; n_boot 0 gives no bootstrap', G.rows?.i?.length === 120 && G.rows.i[0] === 0 && G.rows.truth.length === 120 && G.bootstrap == null && G.confusion[G.rows.truth[0]][G.rows.call[0]] === G.rows.i.filter((_, k) => G.rows.truth[k] === G.rows.truth[0] && G.rows.call[k] === G.rows.call[0]).length);
    const e1 = await call({ dataset: ctx.dataset2, filename: 'chk_cp', truth: 'qc', call: 'qc' });
    ok('classification_performance with truth and call the same column errors', e1.isError === true && /different columns/.test(T(e1)), T(e1).slice(0, 80));
    const e2 = await call({ dataset: ctx.dataset2, filename: 'chk_cp', truth: 'qc', call: 'group', ordered: ['pass'] });
    ok('classification_performance ordered with one class errors', e2.isError === true && /at least two/.test(T(e2)), T(e2).slice(0, 80));
    const e3 = await call({ dataset: ctx.dataset2, filename: 'chk_cp', truth: 'qc', call: 'nope' });
    ok('classification_performance with an unknown column errors and lists the columns', e3.isError === true && /unknown column/.test(T(e3)));
    const e4 = await call({ dataset: ctx.dataset2, filename: 'chk_cp', truth: 'qc', call: 'group', criterion_measure: 'overall_agreement', criterion_min: 0.5, n_boot: 0 });
    const C4 = e4.structuredContent?.criterion;
    ok('classification_performance acceptance criterion: one overall-agreement row with a limit, a bound and a PASS or FAIL in the text', C4?.rows?.length === 1 && typeof C4.rows[0].pass === 'boolean' && C4.rows[0].bound === 0.5 && /PASS|FAIL/.test(T(e4)), T(e4).slice(-160));
    const fl = await call({ dataset: ctx.dataset2, filename: 'chk_cp', truth: 'qc', call: 'group', filter: [{ column: 'group', in: ['ctrl'] }], n_boot: 0 });
    ok('classification_performance filter keeps 40 of 120 rows, uses them and says so', fl.structuredContent?.n === 40 && fl.structuredContent?._nrow_total === 120 && /40 of 120 rows/.test(T(fl)), `n ${fl.structuredContent?.n}`);
    const hex = a.structuredContent?._spec_hex;
    const again = await call({ content: hex, filename: 'chk_cp' });
    ok('classification_performance re-opens from its saved hex spec with the same columns and seed', !!hex && again.structuredContent?.truth === 'qc' && again.structuredContent?.call === 'group' && again.structuredContent?.rows?.i?.length === 120);

    // the demo table, through the module's own run() and R. Expected numbers come from base R on testdata/classification_demo.csv
    // (table(); prop.test(correct = FALSE) and binom.test for the intervals; kappa and its standard error by the delta method with numerical
    // derivatives and the multinomial covariance; Fleiss' kappa from explicit rater pairs; AUC from rank sums).
    try {
      const { runR } = await import('../lib/r.mjs');
      const { parseTable, columnsOf } = await import('../lib/datasets.mjs');
      const { readFileSync } = await import('node:fs');
      const { existsSync } = await import('node:fs');
      const file = ['testdata/classification_demo.csv', 'server/testdata/classification_demo.csv'].find((f) => existsSync(f)); // run from server/ (no import.meta: the module is also embedded in saved documents)
      const csv = readFileSync(file, 'utf8');
      const ds = parseTable(csv);
      const go = (spec, d = ds) => this.run({ dataset: 'demo', ...spec }, { ds: d, runR, columnsOf });
      const d = await go({ truth: 'truth', call: 'call', indeterminate: 'Indeterminate', sample: 'sample_id', run: 'run', prob_prefix: 'p_', n_boot: 200, seed: 2026 });
      const s = d.structuredContent;
      ok('classification_performance demo: 409 rows from 140 samples, four classes, matrix adds up, 32 indeterminate calls (R table)', s.n === 409 && s.n_samples === 140 && s.classes.length === 4 && s.confusion.flat().reduce((x, y) => x + y, 0) === 409 && s.n_indeterminate === 32 && s.confusion[0][0] === 129 && s.confusion[0][4] === 11 && s.confusion[2][3] === 0, `n ${s.n}, indeterminate ${s.n_indeterminate}`);
      const o = s.all.overall;
      ok('classification_performance demo: overall agreement 356/409 = 0.870416 with Wilson 0.834390 to 0.899548 and exact 0.833948 to 0.901405 (prop.test, binom.test)', o.x === 356 && o.n === 409 && tol(o.wilson_lower, 0.834389776401793, 1e-9) && tol(o.wilson_upper, 0.899548139779245, 1e-9) && tol(o.exact_lower, 0.833948314000269, 1e-9) && tol(o.exact_upper, 0.901404796096383, 1e-9), `${o.estimate}`);
      ok('classification_performance demo: called-samples view removes the 32 indeterminate rows (356/377) and the text says which view is which', s.called.overall.n === 377 && s.called.overall.x === 356 && /Called samples only \(377 of 409/.test(d.text) && /counts as not agreeing/.test(d.text));
      const p = s.all.classes[0].ppa;
      ok('classification_performance demo: Subtype_A PPA 129/147 with Wilson 0.814748 to 0.921124 and exact 0.813396 to 0.925789 (R)', p.x === 129 && p.n === 147 && tol(p.wilson_lower, 0.814747667704202) && tol(p.wilson_upper, 0.921124292616376) && tol(p.exact_lower, 0.813395531075011) && tol(p.exact_upper, 0.925788563673269));
      ok('classification_performance demo: Cohen\'s kappa 0.825889 with SE 0.0217234 (delta method in R)', tol(s.all.kappa.kappa, 0.825888948683143, 1e-9) && tol(s.all.kappa.se, 0.021723428879, 1e-6), `${s.all.kappa.kappa} (SE ${s.all.kappa.se})`);
      ok('classification_performance demo: indeterminate rate 32/409 overall and an interval per true class', s.indeterminate_rates.overall.x === 32 && s.indeterminate_rates.overall.n === 409 && s.indeterminate_rates.classes.length === 4 && s.indeterminate_rates.classes[0].x === 11 && s.indeterminate_rates.classes[0].n === 147);
      const rp = s.reproducibility;
      ok('classification_performance demo: Fleiss kappa 0.835552 on the 129 of 140 samples with three calls, pairwise agreement 0.871429, 115 of 140 samples identical (R)', rp.n_replicated === 140 && tol(rp.fleiss.kappa, 0.835552407932011) && rp.fleiss.n_samples === 129 && rp.fleiss.m === 3 && tol(rp.pairwise_agreement, 0.871428571428571) && rp.all_identical.x === 115 && rp.n_discordant === 25 && rp.discordant.length === 25 && rp.run_pairs.length === 3, `kappa ${rp.fleiss?.kappa}`);
      ok('classification_performance demo: Subtype_A one-against-rest AUC 0.981669 by rank sums (R), Hand and Till above 0.95, one row of AUC per class', tol(s.auc.one_vs_rest[0].auc, 0.981669003479254) && s.auc.one_vs_rest.length === 4 && s.auc.hand_till > 0.95);
      ok('classification_performance demo: bootstrap intervals bracket balanced accuracy and are reproducible from the seed', s.bootstrap.all.balanced_accuracy.lower < s.all.balanced_accuracy && s.all.balanced_accuracy < s.bootstrap.all.balanced_accuracy.upper && s.bootstrap.units === 'samples' && tol((await go({ truth: 'truth', call: 'call', indeterminate: 'Indeterminate', sample: 'sample_id', run: 'run', prob_prefix: 'p_', n_boot: 200, seed: 2026 })).structuredContent.bootstrap.all.macro_f1.lower, s.bootstrap.all.macro_f1.lower));
      const e = await go({ truth: 'truth', call: 'call', sample: 'sample_id', criterion_measure: 'indeterminate_rate', criterion_min: 0.5, n_boot: 0 });
      ok('classification_performance without an indeterminate label counts "Indeterminate" as an ordinary class (5 classes) and has no indeterminate rates', e.structuredContent.classes.length === 5 && e.structuredContent.indeterminate_rates == null && e.structuredContent.criterion?.rows?.length === 0);
      const cr = await go({ truth: 'truth', call: 'call', indeterminate: 'Indeterminate', criterion_measure: 'ppv', criterion_min: 0.9, criterion_mode: 'called', n_boot: 0 });
      const cc = cr.structuredContent.criterion;
      ok('classification_performance criterion PPV at least 0.9 on called samples: one row per class, limit is the Wilson lower limit and pass follows limit >= 0.9', cc.rows.length === 4 && cc.rows.every((q) => q.pass === (q.limit >= 0.9)) && cc.view === 'called' && /Acceptance criterion/.test(cr.text) && /(PASS|FAIL)/.test(cr.text));
      const perfect = parseTable('t,c\na,a\nb,b\nc,c\na,a\nb,b\nc,c\n');
      const pf = await go({ truth: 't', call: 'c' }, { ...perfect, meta: perfect.meta ?? [] });
      ok('classification_performance perfect agreement (t against an identical copy c): kappa 1 with SE 0, every PPA 1', pf.structuredContent.all.kappa.kappa === 1 && pf.structuredContent.all.kappa.se === 0 && pf.structuredContent.all.classes.every((q) => q.ppa.estimate === 1));
    } catch (err) { ok('classification_performance demo-table checks ran', false, err.message); }
    return out;
  },
};
