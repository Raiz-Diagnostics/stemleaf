import { z } from 'zod';

const sig = (v, d = 4) => (v == null || Number.isNaN(v) ? 'NA' : Number(Number(v).toPrecision(d)).toString());
const pct = (v, d = 1) => (v == null || Number.isNaN(v) ? 'NA' : `${(100 * v).toFixed(d)}%`);
const ci = (m) => (m && m.lower != null && m.upper != null ? ` (95% Wilson ${pct(m.lower)} to ${pct(m.upper)})` : '');
const METHODS = ['centroids', 'lps', 'dlda', 'knn', 'logistic'];
const METHOD_LABEL = {
  centroids: 'nearest shrunken centroids', lps: 'linear predictor score', dlda: 'diagonal linear discriminant analysis', knn: 'k nearest neighbors',
  logistic: 'penalized multinomial regression (elastic net)',
};
const NAME_HINT = /^(class|label|subtype|diagnosis|group|type|status|target|truth|outcome)$/i;

/** Columns that match a prefix ("G_") or a simple glob ("G0*", "ENSG???"), case sensitive. */
function matchPattern(pattern, names) {
  const hasWild = /[*?]/.test(pattern);
  const re = hasWild ? new RegExp('^' + pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$') : null;
  return names.filter((n) => (re ? re.test(n) : n.startsWith(pattern)));
}

const WIDE_LOGISTIC = 1000, WIDE_LOGISTIC_KEEP = 500;
function designText(r) {
  const k = r.loo ? `leave-one-${r.group ? 'group' : 'sample'}-out` : `${r.folds}-fold stratified cross-validation${r.repeats > 1 ? ` repeated ${r.repeats} times` : ''}`;
  return `${k}${r.group ? ` with ${r.n_groups} groups of ${r.group} never split between training and test` : ''}, seed ${r.seed}`;
}
function insideText(r, method) {
  const parts = [];
  if (r.select === 'f') parts.push(`the top ${r.n_select} features by one-way F`);
  else if (r.select === 'variance') parts.push(`the top ${r.n_select} features by variance`);
  if (method === 'centroids') parts.push('the class centroids, pooled within-class standard deviations, offset s0 and class priors');
  else if (method === 'dlda') parts.push('the class centroids, pooled variances and class priors');
  else if (method === 'lps') parts.push('the t statistics, the gene choice and the score distributions of each class');
  else if (method === 'knn') parts.push('the centering and scaling constants (when scaling is on) and the set of training samples');
  else parts.push('the centering and scaling constants and the coefficients');
  if (r.tuned) parts.push(`the tuning parameter (chosen by an inner cross-validation of the training samples, with feature selection repeated in each inner fold)`);
  return parts.join('; ');
}

export default {
  name: 'classifier',
  title: 'Classifier',
  description: 'Multi-class prediction with honest performance estimates and a model you can lock. Samples are rows: a nominal `class` column (the true labels) and ' +
    'continuous feature columns (genes, markers; `features` or `feature_pattern`, default every continuous column not used in another role; up to 30,000 features, the width of a table; with more than 1,000 features `logistic` keeps the top 500 by one-way F inside each training fold unless `select` says otherwise). ' +
    'Methods, each hand-written identically in R and JavaScript: `centroids` (nearest shrunken centroids, soft-thresholded class centroids, threshold tuned by cross-validation), ' +
    '`lps` (a linear predictor score in the style of Wright et al. (2003) (the score is a weighted sum of the selected features whose weights are their t statistics; the class probability comes from normal densities of the score in each class; it does not reproduce the published method): one score for two classes, one against rest for more than two), `dlda` (diagonal linear discriminant analysis), ' +
    '`knn` (k nearest neighbors, Euclidean or correlation distance, k tuned), `logistic` (elastic net multinomial regression by coordinate descent, penalty tuned). ' +
    'No leakage: feature selection (`select` none, f = top n by one-way F, variance), centering and scaling, centroids, priors, and the tuning parameter are all chosen inside each training fold (nested cross-validation when anything is tuned); ' +
    'validation is stratified k-fold, repeated, seeded, with an optional `group` column so replicates of one subject never straddle training and test, or leave-one-out. ' +
    'The report has the confusion matrix, overall, balanced and per-class accuracy, sensitivity, specificity, PPV and NPV with Wilson intervals, macro F1, one-against-rest AUC and the Hand and Till average, ' +
    'per-sample class probabilities, calibration of the top probability, the tuning curve, feature stability (how often each feature was used across folds), an optional learning curve, ' +
    'and the accuracy among called samples against the fraction called across probability thresholds (the indeterminate zone: samples whose top probability is below `threshold` get no call). ' +
    'Class probabilities from shrunken centroids are typically under-confident (on the bundled hard demo the median top probability is about 0.47), so choose the indeterminate threshold from the curve of accuracy against fraction called, not as a familiar probability such as 0.9. ' +
    '`lock: true` also fits the chosen method on all samples and returns a model object (use lock_classifier to attach the table hash and keep it with the table; apply it to another table with predict_classes). ' +
    'Research and assay-development tool: performance is estimated by cross-validation on the samples given, makes no claim of clinical validity, and a locked model must be evaluated on independent samples (Classification Performance). ' +
    'Values are taken as given: the tool reports whether they look log-scale or like raw counts and does not normalize; methods assume roughly log-scale values. Call after load_table.',
  ext: '.slclf',
  mime: 'application/x-stemleaf-classifier',
  ui: 'classifier.html',
  promptHint: 'Open a classifier with the classifier tool (dataset="ds_1", class="subtype", feature_pattern="G*", method="centroids", folds=5, repeats=2, seed=1, filename="classifier"); lock_classifier keeps the locked model with the table.',
  contextNumbers: ['accuracy', 'balanced_accuracy', 'hand_till_auc', 'macro_f1'],
  // check-standalone.mjs: its own table (60 samples, 3 classes, 10 features, 3 batches) and the filter for the in-document rerun
  standalone: {
    args: { class: 'class', method: 'dlda', folds: 3, feature_pattern: 'f*' },
    csv: (() => {
      let s = 12345; const rnd = () => { s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff; return s / 0x7fffffff; };
      const gauss = () => Math.sqrt(-2 * Math.log(rnd() || 1e-9)) * Math.cos(2 * Math.PI * rnd());
      const head = ['class', 'batch', ...Array.from({ length: 10 }, (_, j) => `f${j + 1}`)].join(',');
      const rows = Array.from({ length: 60 }, (_, i) => { const k = i % 3; return [['A', 'B', 'C'][k], `b${(i % 3) + 1}`, ...Array.from({ length: 10 }, (_, j) => (6 + gauss() + (j < 6 && j % 3 === k ? 1.8 : 0)).toFixed(3))].join(','); });
      return [head, ...rows].join('\n');
    })(),
    filter: [{ column: 'batch', in: ['b1', 'b2'] }],
    n: (sc) => sc.n,
  },
  input: {
    class: z.string().max(80).optional().describe('Nominal column holding the true class of each sample (two or more levels, at least 2 samples each). Left out, the first nominal column named like class, label or subtype (else the first with 2 to 12 levels) is used.'),
    features: z.array(z.string().max(80)).max(30000).optional().describe('Feature columns (continuous). Default: every continuous column not used in another role, or the columns matching feature_pattern'),
    feature_pattern: z.string().max(80).optional().describe('A prefix ("G_") or a simple glob ("ENSG0*", "gene_??") selecting the feature columns by name; ignored when features is given'),
    group: z.string().max(80).optional().describe('Optional column identifying the subject or replicate group; all samples of a group stay on one side of every split (rows with a missing group are dropped)'),
    method: z.enum(['centroids', 'lps', 'dlda', 'knn', 'logistic']).optional().describe('centroids (default), lps, dlda, knn or logistic'),
    select: z.enum(['none', 'f', 'variance']).optional().describe('Feature selection inside each training fold: none (default; for logistic with more than 1,000 features the default is f with n_select 500), f (top n_select by one-way F against the classes), variance (top n_select by variance)'),
    n_select: z.number().int().min(1).max(30000).optional().describe('Features kept when select is f or variance (default 100)'),
    folds: z.number().int().min(2).max(100).optional().describe('Cross-validation folds (default 5); at most the number of samples (or groups)'),
    repeats: z.number().int().min(1).max(50).optional().describe('Repeats of the cross-validation with new seeded fold assignments (default 1); class probabilities are averaged over the repeats'),
    seed: z.number().int().min(0).max(1000000000).optional().describe('Seed of the fold generator (default 1); the same seed reproduces every number'),
    loo: z.boolean().optional().describe('Leave one sample (or one group) out instead of k folds; slow with tuning'),
    inner_folds: z.number().int().min(2).max(20).optional().describe('Folds of the inner cross-validation that tunes the parameter (default 5)'),
    tune: z.boolean().optional().describe('Tune the method\'s parameter by inner cross-validation (default true; centroids, knn and logistic). false uses param'),
    param: z.number().optional().describe('With tune false: centroids, the shrinkage threshold as a fraction of the largest standardized difference (default 0); knn, k (default k); logistic, the penalty as a fraction of the smallest penalty that zeroes every coefficient (default 0.1)'),
    priors: z.enum(['proportional', 'equal']).optional().describe('Class priors from the training class sizes (default) or equal'),
    n_thresholds: z.number().int().min(2).max(200).optional().describe('centroids: number of shrinkage thresholds tried (default 30)'),
    n_genes: z.number().int().min(0).max(30000).optional().describe('lps: number of features with the largest |t| in the score (default 50; 0 uses all)'),
    k: z.number().int().min(1).optional().describe('knn without tuning: number of neighbors (default 5)'),
    k_grid: z.array(z.number().int().min(1)).max(40).optional().describe('knn: the values of k tried when tuning (default 1, 3, ... 15)'),
    distance: z.enum(['euclidean', 'correlation']).optional().describe('knn: Euclidean or 1 minus Pearson correlation between samples (default euclidean)'),
    knn_scale: z.boolean().optional().describe('knn: standardize each feature with the training mean and SD (default true)'),
    alpha: z.number().min(0).max(1).optional().describe('logistic: elastic net mixing, 0 ridge, 1 lasso (default 0.5)'),
    n_lambda: z.number().int().min(2).max(200).optional().describe('logistic: length of the penalty path (default 20)'),
    lambda_ratio: z.number().gt(0).lt(1).optional().describe('logistic: smallest penalty as a fraction of the largest (default 0.01)'),
    threshold: z.number().min(0).max(1).optional().describe('Indeterminate zone: a sample whose top class probability is below this gets no call (default 0, every sample is called); part of the locked model'),
    learning_curve: z.boolean().optional().describe('Also estimate accuracy against training-set size (slow: refits the pipeline at 20, 40, 60 and 80 percent of each training set)'),
    lock: z.boolean().optional().describe('Also fit the chosen method on all included samples and return the model object (structuredContent.model); lock_classifier does this and also records the table hash'),
  },
  async run(spec, ctx) {
    const { ds } = ctx;
    const meta = (n) => ds.meta.find((m) => m.name === n);
    const levelsOf = (n) => new Set(ds.columns[n].filter((v) => v != null && v !== '')).size;
    let cls = spec.class;
    if (!cls) {
      const nom = ds.meta.filter((m) => m.type !== 'continuous' && levelsOf(m.name) >= 2 && levelsOf(m.name) <= 12);
      const c = nom.find((m) => NAME_HINT.test(m.name)) ?? nom[0];
      if (!c) throw new Error('class (the nominal column with the true class of each sample, 2 to 12 levels) is required, and no column here looks like one');
      cls = c.name; spec = { ...spec, class: cls };
    }
    if (!meta(cls)) throw new Error(`unknown column '${cls}'; columns are: ${ds.names.slice(0, 40).join(', ')}${ds.names.length > 40 ? ', ...' : ''}`);
    if (spec.group && !meta(spec.group)) throw new Error(`unknown group column '${spec.group}'`);
    if (spec.group && spec.group === cls) throw new Error('group must be a different column from class');
    let feats, rule;
    if (spec.features && spec.features.length) {
      for (const f of spec.features) { const m = meta(f); if (!m) throw new Error(`unknown feature column '${f}'`); if (m.type !== 'continuous') throw new Error(`feature '${f}' is not continuous`); }
      feats = spec.features; rule = 'listed';
    } else if (spec.feature_pattern) {
      feats = matchPattern(spec.feature_pattern, ds.names).filter((n) => meta(n).type === 'continuous' && n !== cls && n !== spec.group);
      rule = `matching "${spec.feature_pattern}"`;
      if (!feats.length) throw new Error(`no continuous column matches feature_pattern "${spec.feature_pattern}"`);
    } else {
      feats = ds.meta.filter((m) => m.type === 'continuous' && m.name !== cls && m.name !== spec.group).map((m) => m.name); rule = 'every continuous column not used in another role';
    }
    if (feats.length < 2) throw new Error(`the classifier needs at least 2 feature columns; ${feats.length} found (${rule})`);
    const method = spec.method ?? 'centroids';
    // Penalized regression by coordinate descent on thousands of features takes many minutes per fold. On a wide table it gets the
    // usual pre-filter (top features by one-way F, chosen inside each training fold) unless the caller chose a selection, and the text says so.
    let autoSelect = null;
    if (method === 'logistic' && spec.select === undefined && feats.length > WIDE_LOGISTIC) { autoSelect = { n: Math.min(spec.n_select ?? WIDE_LOGISTIC_KEEP, feats.length), of: feats.length }; spec = { ...spec, select: 'f', n_select: autoSelect.n }; }
    const args = {
      class: cls, features: feats, group: spec.group, method, select: spec.select ?? 'none', n_select: spec.n_select, folds: spec.folds, repeats: spec.repeats, seed: spec.seed ?? 1,
      loo: !!spec.loo, inner_folds: spec.inner_folds, tune: spec.tune !== false, param: spec.param, priors: spec.priors, n_thresholds: spec.n_thresholds, n_genes: spec.n_genes,
      k: spec.k, k_grid: spec.k_grid, distance: spec.distance, knn_scale: spec.knn_scale, alpha: spec.alpha, n_lambda: spec.n_lambda, lambda_ratio: spec.lambda_ratio,
      threshold: spec.threshold ?? 0, learning_curve: !!spec.learning_curve, lock: !!spec.lock,
    };
    for (const k of Object.keys(args)) if (args[k] === undefined) delete args[k];
    const used = [cls, ...(spec.group ? [spec.group] : []), ...feats];
    const r = await ctx.runR('classifier', ctx.columnsOf(ds, used), args, { timeoutMs: 900000 });
    if (r.error) throw new Error(r.error);

    const tuned = !!r.tuned;
    const parts = [];
    parts.push(`Classifier (${METHOD_LABEL[method]}): ${r.n} samples in ${r.classes.length} classes (${r.classes.map((c, i) => `${c} ${r.class_counts[i]}`).join(', ')}), ${r.p} features (${rule}).` +
      `${r.n_dropped ? ` ${r.n_dropped} rows with a missing class${r.group ? ' or group' : ''} were left out.` : ''}`);
    if (r.scale_rule === 'count-like') parts.push('WARNING: the feature values look like raw counts (non-negative integers up to 100 or more); these methods assume roughly log-scale values, so normalize and log-transform first (matrix tools). Values were used as given.');
    if (autoSelect) parts.push(`Feature selection was turned on because the table is wide: ${autoSelect.of} features is more than ${WIDE_LOGISTIC}, so penalized regression used the top ${autoSelect.n} by one-way F, chosen again inside every training fold (pass select="none" to use all of them, which can take many minutes, or set n_select).`);
    parts.push(`Validation: ${designText(r)}. Done inside every training fold, never before the split: ${insideText({ ...r, tuned }, method)}.`);
    parts.push(`Cross-validated performance (${r.repeats > 1 ? 'repeat-averaged out-of-fold probabilities' : 'out-of-fold probabilities'}): accuracy ${pct(r.accuracy.estimate)}${ci(r.accuracy)}, balanced accuracy ${pct(r.balanced_accuracy)}, macro F1 ${sig(r.macro_f1, 3)}, ` +
      `Hand and Till multi-class AUC ${sig(r.hand_till_auc, 4)}, Brier score ${sig(r.brier, 3)}.${r.repeats > 1 ? ` Accuracy by repeat: ${r.repeat_accuracy.map((v) => pct(v)).join(', ')}.` : ''}`);
    parts.push('Per class (sensitivity / specificity / PPV / NPV / AUC one against rest): ' + r.per_class.map((q) => `${q.class} ${pct(q.sensitivity.estimate, 0)} / ${pct(q.specificity.estimate, 0)} / ${pct(q.ppv.estimate, 0)} / ${pct(q.npv.estimate, 0)} / ${sig(q.auc, 3)}`).join('; ') + '.');
    parts.push('Confusion matrix (rows true, columns predicted in the order ' + r.classes.join(', ') + '): ' + r.confusion.map((row, i) => `${r.classes[i]}: ${row.slice(0, r.classes.length).join('/')}${r.threshold > 0 ? ` (no call ${row[r.classes.length]})` : ''}`).join('; ') + '.');
    if (r.threshold > 0) parts.push(`Indeterminate zone: top probability below ${sig(r.threshold, 3)} gives no call: ${pct(r.fraction_called)} of samples called, accuracy among called ${pct(r.accuracy_called)}.`);
    if (tuned && r.tuning) {
      const cs = r.tuning.chosen; const m = cs.reduce((a, b) => a + b, 0) / cs.length;
      parts.push(`Tuning (${r.tuning.label}): chosen in ${cs.length} outer fits, mean ${sig(m, 4)}, range ${sig(Math.min(...cs), 4)} to ${sig(Math.max(...cs), 4)}; the performance above comes only from samples that no tuning step saw (nested cross-validation).`);
    }
    if (r.stability.n_ever) {
      const top = r.stability.feature.slice(0, 8).map((f, i) => `${f} ${pct(r.stability.frequency[i], 0)}`).join(', ');
      parts.push(`Feature stability (share of the ${r.stability.n_fits} outer fits in which a feature was used): ${r.stability.n_ever} features used at least once; most stable: ${top}.`);
    }
    if (r.learning_curve) parts.push('Learning curve (training samples: accuracy): ' + r.learning_curve.n_train.map((n, i) => `${sig(n, 3)}: ${pct(r.learning_curve.accuracy[i])}`).join(', ') + '.');
    if (r.model) parts.push(`Locked model fitted on all ${r.n} samples (method ${r.method}, ${r.model.features.length} features, threshold ${sig(r.model.threshold, 3)}); it is in structuredContent.model. Apply it to another table with predict_classes; lock_classifier also records the table hash and keeps it with the table.`);
    if (ds.filtered) parts.push(`Data Filter: ${ds.nrow} of ${ds.nrow_total} rows used.`);
    parts.push('Methods: nearest shrunken centroids (Tibshirani, Hastie, Narasimhan and Chu 2002), a linear predictor score in the style of Wright et al. (2003) (the score is a weighted sum of the selected features whose weights are their t statistics; the class probability comes from normal densities of the score in each class; it does not reproduce the published method), diagonal LDA, k nearest neighbors, elastic net multinomial regression by coordinate descent (after Friedman, Hastie and Tibshirani 2010), Hand and Till (2001) multi-class AUC. ' +
    'Class probabilities from shrunken centroids are typically under-confident (on the bundled hard demo the median top probability is about 0.47), so choose the indeterminate threshold from the curve of accuracy against fraction called, not as a familiar probability such as 0.9. ' +
      'These are cross-validation estimates on the samples given; they are not a claim of clinical validity, and a locked model must be evaluated on independent samples.');
    const sc = { ...r, feature_rule: rule, columns: ds.meta.filter((m) => !feats.includes(m.name)).map((m) => ({ name: m.name, type: m.type })), n_feature_columns: feats.length };
    return { text: parts.join(' '), spec, structuredContent: sc };
  },
  async checks(call, ctx) {
    // The demo-table checks (4 classes, 200 genes) live in plain/classifier.mjs; here the small measures table.
    const out = [];
    const ok = (label, cond, detail) => out.push({ label, ok: !!cond, detail });
    const T = (r) => r.content?.[0]?.text ?? '';
    const base = { dataset: ctx.dataset2, filename: 'chk_clf', class: 'group', features: ['gene_a', 'gene_b', 'gene_c', 'gene_d'], seed: 3, folds: 4 };
    const r = await call(base);
    const C = r.structuredContent ?? {};
    ok('classifier on measures (group by four genes): 120 samples, 3 classes, nested tuned shrunken centroids, text names the design', C.n === 120 && C.classes?.length === 3 && C.tuned === true && /Classifier \(nearest shrunken centroids\)/.test(T(r)) && /not a claim of clinical validity/.test(T(r)), T(r).slice(0, 70));
    ok('classifier confusion matrix adds up to n and probabilities sum to 1', C.confusion?.flat().reduce((a, b) => a + b, 0) === 120 && C.probs?.every((p) => Math.abs(p.reduce((a, b) => a + b, 0) - 1) < 1e-9));
    const e1 = await call({ ...base, features: ['gene_a'] });
    ok('classifier with one feature errors clearly', e1.isError === true && /at least 2/.test(T(e1)), T(e1).slice(0, 80));
    const e2 = await call({ ...base, folds: 100, filter: [{ column: 'group', in: ['ctrl', 'low'] }] });
    ok('classifier with more folds than samples errors clearly', e2.isError === true && /more than the number of samples/.test(T(e2)), T(e2).slice(0, 90));
    const e3 = await call({ ...base, features: undefined, feature_pattern: 'zzz*' });
    ok('classifier with a pattern that matches nothing errors clearly', e3.isError === true && /no continuous column matches/.test(T(e3)), T(e3).slice(0, 90));
    const p = await call({ ...base, features: undefined, feature_pattern: 'gene_', method: 'dlda' });
    ok('classifier feature_pattern is a prefix: gene_ matches the four genes', p.structuredContent?.p === 4 && p.structuredContent.method === 'dlda', 'p ' + p.structuredContent?.p);
    return out;
  },
};
