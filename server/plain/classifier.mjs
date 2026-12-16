// Classifier plain tools: `predict_classes` applies a locked classifier model to a table, `lock_classifier` fits and locks one and
// keeps it with the table (the Classifier tile itself is tools/classifier.mjs). Also the Classifier's checks that need its own
// demo tables (testdata/classifier_demo.csv, the hard one with overlapping classes and a batch effect partly confounded with class D, and
// testdata/classifier_demo_easy.csv, the original easy one), since a tile's `checks` cannot load a table of its own.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createFromColumns } from '../lib/datasets.mjs';
import { runR } from '../lib/r.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const MAX_MODELS = 20;
const sig = (v, d = 4) => (v == null || Number.isNaN(v) ? 'NA' : Number(Number(v).toPrecision(d)).toString());
const pct = (v, d = 1) => (v == null || Number.isNaN(v) ? 'NA' : `${(100 * v).toFixed(d)}%`);
const fail = (tool, e) => ({ isError: true, content: [{ type: 'text', text: `${tool} failed: ${e.message}` }], structuredContent: { error: e.message } });

function parseModel(m) {
  if (m == null) return null;
  let o = m;
  if (typeof m === 'string') { try { o = JSON.parse(m); } catch { throw new Error('model is not valid JSON; pass the model object (or its JSON text) that lock_classifier returned'); } }
  if (!o || typeof o !== 'object' || !['stemleaf-classifier-model', 'raiz-classifier-model' /* the kind used before the rename: models saved then still load */].includes(o.kind)) throw new Error('model must be a locked classifier model (an object with kind "stemleaf-classifier-model"), as returned by lock_classifier or the classifier tool with lock true');
  return o;
}

export default {
  name: 'classifier_tools',
  register(server, api) {
    const { z } = api;
    const tile = () => api.tiles().find((t) => t.name === 'classifier');

    server.registerTool('predict_classes', {
      title: 'Predict classes (locked classifier model)',
      description: 'Apply a locked classifier model (from lock_classifier, or the classifier tile with lock true) to a table whose rows are samples. ' +
        'Checks that every feature the model uses is a column of the table (the error lists the missing ones), then returns a NEW table with the original non-feature columns plus `predicted_class` (the most probable class), ' +
        '`call` (the predicted class, or empty when the top probability is below the model\'s indeterminate threshold, which `threshold` overrides), `max_probability`, and one `prob_<class>` column per class. ' +
        'Rows excluded with row_states (Exclude) are skipped by default and the answer says how many; pass include_excluded: true to predict them too (the new table then keeps their excluded state). ' +
        'A row with a missing feature value gets no prediction. The model is applied exactly as locked: centering, scaling, centroids, coefficients and priors come from the model, never from this table. ' +
        'When the table has the true class (a column named like the model\'s class column) the answer suggests Classification Performance for agreement with the reference. If `model` is omitted, the most recent model locked on this table is used.',
      inputSchema: {
        dataset: z.string().max(40).describe('Dataset id (ds_N) of the table to predict'),
        model: z.union([z.string().max(8_000_000), z.record(z.string(), z.any())]).optional().describe('The locked model object (or its JSON text); default: the latest model locked on this table'),
        threshold: z.number().min(0).max(1).optional().describe('Override the model\'s indeterminate threshold: a top probability below it gives no call'),
        include_excluded: z.boolean().optional().describe('Also predict rows excluded with row_states (default false: they are skipped and counted)'),
        name: z.string().max(80).optional().describe('Name for the new table'),
      },
    }, async (args, extra) => {
      try {
        const owner = api.ownerOf(extra); const full = api.getDataset(args.dataset, owner);
        const view = args.include_excluded ? full : api.applyFilter(full, []); // applyFilter drops the excluded rows first
        const keepRows = view.rows ?? Array.from({ length: full.nrow }, (_, i) => i);
        const skipped = full.nrow - keepRows.length;
        const ds = view; // the rows that are predicted
        const model = parseModel(args.model) ?? (full.models && full.models[full.models.length - 1]);
        if (!model) throw new Error(`no model given and none is locked on ${full.id}; pass model, or call lock_classifier first`);
        const feats = model.features.map(String);
        const missing = feats.filter((f) => !ds.names.includes(f));
        if (missing.length) throw new Error(`${missing.length} model feature(s) are missing from ${ds.id}: ${missing.slice(0, 10).join(', ')}${missing.length > 10 ? ` (and ${missing.length - 10} more)` : ''}`);
        const bad = feats.filter((f) => ds.meta[ds.names.indexOf(f)].type !== 'continuous');
        if (bad.length) throw new Error(`model feature(s) ${bad.slice(0, 5).join(', ')} are not continuous in ${ds.id}`);
        const r = await runR('classifier', api.columnsOf(ds, feats), { mode: 'predict', model, threshold: args.threshold }, { timeoutMs: 600000 });
        if (r.error) throw new Error(r.error);
        const featSet = new Set(feats); const keep = ds.names.filter((n) => !featSet.has(n));
        const names = [...keep]; const cols = {}; for (const n of keep) cols[n] = ds.columns[n];
        const add = (nm, vals, type) => { let u = nm, i = 2; while (names.includes(u)) u = `${nm}_${i++}`; names.push(u); cols[u] = vals; types[u] = type; return u; };
        const types = Object.fromEntries(keep.map((n) => [n, ds.meta[ds.names.indexOf(n)].type]));
        add('predicted_class', r.predicted, 'nominal'); add('call', r.call, 'nominal'); add('max_probability', r.max_prob, 'continuous');
        r.classes.forEach((c, k) => add(`prob_${c}`, r.probs.map((p) => (p == null ? null : p[k])), 'continuous'));
        const out = createFromColumns(names, cols, args.name ?? `${ds.name} predicted`, owner, { types, carry: { src: full, rows: keepRows }, derived_from: { dataset: full.id, op: 'predict_classes' } });
        const tally = {}; for (const c of r.call) tally[c ?? 'no call'] = (tally[c ?? 'no call'] || 0) + 1;
        const cc = model.class_column;
        const truthCol = cc && ds.names.includes(cc) && ds.columns[cc].every((v) => v == null || model.classes.includes(String(v))) ? cc : null;
        let acc = '';
        if (truthCol) { let ok = 0, n = 0; ds.columns[truthCol].forEach((v, i) => { if (v != null && r.predicted[i] != null) { n++; if (String(v) === r.predicted[i]) ok++; } }); acc = ` The table has the reference column '${truthCol}': ${ok} of ${n} predicted classes agree with it (${pct(n ? ok / n : NaN)}). Use Classification Performance on '${truthCol}' and 'call' (per-class rates with intervals, indeterminate calls) for a proper report.`; }
        const text = `Applied the locked ${model.method} model (${model.classes.length} classes, ${feats.length} features, threshold ${sig(r.threshold, 3)}) to ${ds.id}: new table ${out.id} with ${out.nrow} rows and the columns predicted_class, call, max_probability and ${r.classes.map((c) => `prob_${c}`).join(', ')}. ` +
          `${skipped ? `${skipped} excluded row${skipped === 1 ? ' was' : 's were'} skipped (pass include_excluded: true to predict ${skipped === 1 ? 'it' : 'them'} too). ` : ''}Calls: ${Object.entries(tally).map(([k, v]) => `${k} ${v}`).join(', ')}.${r.n_missing ? ` ${r.n_missing} row(s) have a missing feature value and no prediction.` : ''}${acc} ` +
          `Model cross-validated accuracy when locked: ${pct(model.cv_performance?.accuracy)} (${model.cv_performance?.nested ? 'nested' : 'plain'} cross-validation on ${model.cv_performance?.n} samples${model.trained_on?.table?.sha256 ? `; trained on table ${model.trained_on.table.name}, SHA-256 ${model.trained_on.table.sha256.slice(0, 12)}...` : ''}); ` +
          'predictions on new samples are only a performance estimate once an independent reference is compared (research use, no claim of clinical validity).';
        api.log(`predict_classes ${full.id} -> ${out.id} rows=${out.nrow} skipped_excluded=${skipped}`);
        return { content: [{ type: 'text', text: `${text}\n${api.summaryText(out)}` }], structuredContent: { id: out.id, name: out.name, nrow: out.nrow, columns: out.meta, classes: r.classes, calls: tally, n_missing: r.n_missing, truth_column: truthCol, from: full.id, n_skipped_excluded: skipped, n_predicted: ds.nrow } };
      } catch (e) { return fail('predict_classes', e); }
    });

    const T = tile();
    const { lock: _lock, ...analysisInput } = (T && T.input) || {};
    server.registerTool('lock_classifier', {
      title: 'Lock classifier model',
      description: 'Run the Classifier analysis (same arguments as the classifier tool: class, features or feature_pattern, method, select, folds, repeats, seed, threshold, ...) and then fit the chosen method on all included samples with the settings tuned by cross-validation, ' +
        'and keep the locked model with the table. The model object holds the method, class labels, the features it uses, centering and scaling constants, centroids or coefficients, priors, the indeterminate threshold, the seed, ' +
        'the cross-validated performance, and the SHA-256 of the training table; it is also stored with the table (kept in workspace exports) and returned as JSON for you to save. Apply it to another table with predict_classes. ' +
        'Research and assay-development use: the cross-validated performance is an estimate on these samples; a locked model must be evaluated on independent samples.',
      inputSchema: { dataset: z.string().max(40).describe('Dataset id (ds_N) of the training table'), filter: api.FILTER_SCHEMA, ...analysisInput },
    }, async (args, extra) => {
      try {
        const owner = api.ownerOf(extra); const full = api.getDataset(args.dataset, owner);
        const res = await api.runTile(tile(), { ...args, lock: true }, owner, { quiet: true });
        if (res.isError) return res;
        const sc = res.structuredContent; const model = sc.model;
        if (!model) throw new Error('the classifier returned no model');
        model.class_column = sc._spec?.class ?? args.class ?? model.class_column;
        model.trained_on = { table: sc._provenance?.table ?? null, rows_used: sc.n, rows_total: full.nrow, filter: args.filter ?? null, tool: 'classifier', server: sc._provenance?.server ?? null, r: sc._provenance?.r ?? null, at: sc._served_at, spec: sc._spec };
        (full.models ||= []).push(model); if (full.models.length > MAX_MODELS) full.models.shift();
        full.views = [...(full.views || []).filter((v) => v.tool !== 'classifier'), { tool: 'classifier', spec: { ...sc._spec, locked_model: model } }].slice(-50);
        const json = JSON.stringify(model);
        api.log(`lock_classifier ${full.id} method=${model.method} features=${model.features.length}`);
        return {
          content: [{ type: 'text', text: `${res.content[0].text}\n\nLocked model kept with ${full.id} (${full.models.length} model(s) on the table; it is included in export_table workspace files). SHA-256 of the training table: ${model.trained_on.table?.sha256 ?? 'n/a'}. Save the JSON below as <name>.model.json; apply it with predict_classes.` },
            { type: 'text', text: `----- classifier model JSON (${json.length} bytes) -----\n${json}` }],
          structuredContent: { id: full.id, model, summary: { method: model.method, n_features: model.features.length, classes: model.classes, accuracy: sc.accuracy?.estimate, threshold: model.threshold } },
        };
      } catch (e) { return fail('lock_classifier', e); }
    });
  },

  async checks(call, ctx) {
    const out = [];
    const ok = (label, cond, detail) => out.push({ label, ok: !!cond, detail });
    const T = (r) => r.content?.[0]?.text ?? '';
    const close = (a, b, tol = 1e-9) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b));
    const csv = readFileSync(join(here, '..', 'testdata', 'classifier_demo.csv'), 'utf8');
    const loaded = await call('load_table', { content: csv, name: 'classifier_demo' });
    const id = loaded.structuredContent?.id;
    const plat = id ? await call('platforms', { dataset: id }) : null;
    ok('hard classifier demo table loads (120 rows, 200 genes) and the platforms list offers the Classifier for it', !!id && loaded.structuredContent.nrow === 120 && loaded.structuredContent.columns?.length === 203 && /Classifier \[classifier\]/.test(T(plat)), T(plat).slice(0, 100));
    if (!id) return out;
    {
      // the five suggestions load_table makes for a samples-in-rows expression table with a class column must include Expression QC,
      // Differential Expression and the Classifier (the Classifier's score has to outrank Matched Pairs, Heatmap and the like)
      const want = ['expression_qc', 'differential_expression', 'classifier'];
      const sugOf = (r) => (r.structuredContent?.suggestions ?? []).map((s) => s.tool);
      const forDemo = [['classifier_demo.csv', sugOf(loaded)]];
      for (const f of ['expression_qc_demo.csv', 'de_demo.csv']) { const r = await call('load_table', { content: readFileSync(join(here, '..', 'testdata', f), 'utf8'), name: f }); forDemo.push([f, sugOf(r)]); }
      for (const [f, sug] of forDemo) ok(`load_table suggestions for ${f} (five) include Expression QC, Differential Expression and the Classifier`, sug.length <= 5 && want.every((t) => sug.includes(t)), sug.join(', '));
    }
    const base = { dataset: id, filename: 'chk_clf', class: 'class', feature_pattern: 'G*', seed: 3 };
    const cen = await call('classifier', base); const C = cen.structuredContent ?? {};
    ok('classifier default (shrunken centroids, 5-fold, nested tuning) on the hard demo: 120 samples, 4 classes, 200 features, cross-validated accuracy between 0.80 and 0.90', C.n === 120 && C.classes?.length === 4 && C.p === 200 && C.accuracy?.estimate >= 0.8 && C.accuracy.estimate <= 0.9 && C.tuned === true, `accuracy ${C.accuracy?.estimate}`);
    ok('hard demo: the classes overlap (every class has some samples predicted as another class) and the indeterminate curve and calibration have real content', C.confusion?.every((row, i) => row.slice(0, 4).some((v, j) => j !== i && v > 0)) && C.indeterminate && C.calibration, JSON.stringify(C.confusion));
    {
      const lines = csv.trim().split('\n'); const h = lines[0].split(','); const ci = h.indexOf('class'), bi = h.indexOf('batch');
      const tab = {}; for (const l of lines.slice(1)) { const f = l.split(','); (tab[f[ci]] ||= {})[f[bi]] = ((tab[f[ci]] ||= {})[f[bi]] || 0) + 1; }
      ok('hard demo: batch b3 is partly confounded with class D (at least half of D, at most 30% of each other class)', tab.D.b3 / 30 >= 0.5 && ['A', 'B', 'C'].every((c) => (tab[c].b3 || 0) / 30 <= 0.3), JSON.stringify(tab));
    }
    const easyCsv = readFileSync(join(here, '..', 'testdata', 'classifier_demo_easy.csv'), 'utf8');
    const easy = (await call('load_table', { content: easyCsv, name: 'classifier_demo_easy' })).structuredContent?.id;
    const E = (await call('classifier', { dataset: easy, filename: 'chk_clf_easy', class: 'class', feature_pattern: 'G*', seed: 3 })).structuredContent ?? {};
    ok('easy demo: shrunken centroids reach accuracy above 0.9 (the hard demo is the harder of the two)', E.accuracy?.estimate > 0.9 && E.accuracy.estimate > C.accuracy.estimate, `easy ${E.accuracy?.estimate} hard ${C.accuracy?.estimate}`);
    ok('classifier text states what is done inside the folds, the nested design and the honest footer', /inside every training fold/.test(T(cen)) && /nested cross-validation/.test(T(cen)) && /not a claim of clinical validity/.test(T(cen)) && /independent samples/.test(T(cen)));
    ok('classifier confusion matrix adds up to n and each row to its class size', C.confusion?.flat().reduce((a, b) => a + b, 0) === 120 && C.confusion.every((row, i) => row.reduce((a, b) => a + b, 0) === C.class_counts[i]));
    ok('classifier per-class sensitivity is the diagonal over the row total and sits inside its Wilson interval', C.per_class?.every((q, i) => close(q.sensitivity.estimate, C.confusion[i][i] / C.class_counts[i]) && q.sensitivity.lower <= q.sensitivity.estimate && q.sensitivity.estimate <= q.sensitivity.upper));
    ok('classifier one-against-rest AUC and Hand and Till M are in (0.5, 1] on the demo', C.per_class?.every((q) => q.auc > 0.5 && q.auc <= 1) && C.hand_till_auc > 0.5 && C.hand_till_auc <= 1, `M ${C.hand_till_auc?.toFixed(4)}`);
    ok('classifier probabilities are rows that sum to 1; the tuning curve has one error per grid value and one chosen value per outer fold', C.probs?.length === 120 && C.probs.every((r) => Math.abs(r.reduce((a, b) => a + b, 0) - 1) < 1e-9) && C.tuning?.values?.length === C.tuning?.inner_error?.length && C.tuning.chosen.length === 5);
    ok('classifier feature stability puts the signal genes first on the easy demo (G001 to G030 are at least 14 of the top 20)', E.stability?.feature?.slice(0, 20).filter((f) => Number(f.slice(1)) <= 30).length >= 14, (E.stability?.feature ?? []).slice(0, 5).join(','));
    ok('classifier feature stability on the hard demo lists features with their frequencies', C.stability?.n_ever > 0 && C.stability.feature.length === C.stability.frequency.length, `${C.stability?.n_ever} features used`);
    ok('classifier stratifies the folds: every fold holds every class', (() => { const f = C.folds_assignment?.[0]; if (!f) return false; return [1, 2, 3, 4, 5].every((k) => new Set(f.map((v, i) => (v === k ? C.y[i] : null)).filter((v) => v != null)).size === 4); })());
    const again = await call('classifier', base);
    ok('classifier is reproducible: the same seed gives identical probabilities and fold assignments', JSON.stringify(again.structuredContent?.probs) === JSON.stringify(C.probs) && JSON.stringify(again.structuredContent?.folds_assignment) === JSON.stringify(C.folds_assignment));
    const other = await call('classifier', { ...base, seed: 4 });
    ok('classifier a different seed changes the fold assignment', JSON.stringify(other.structuredContent?.folds_assignment) !== JSON.stringify(C.folds_assignment));
    for (const m of ['dlda', 'lps', 'knn']) {
      const r = await call('classifier', { ...base, method: m, select: m === 'dlda' ? 'f' : 'none', n_select: 40, folds: 4 });
      ok(`classifier ${m} runs on the hard demo with accuracy above 0.6 and below 0.95`, r.isError !== true && r.structuredContent?.accuracy?.estimate > 0.6 && r.structuredContent.accuracy.estimate < 0.95, `accuracy ${r.structuredContent?.accuracy?.estimate?.toFixed(3)}`);
    }
    const lg = await call('classifier', { ...base, method: 'logistic', select: 'f', n_select: 20, folds: 3, n_lambda: 6 });
    ok('classifier penalized multinomial regression runs on the hard demo with accuracy above 0.6 and a tuning curve of 6 values', lg.structuredContent?.accuracy?.estimate > 0.6 && lg.structuredContent?.tuning?.values?.length === 6, `accuracy ${lg.structuredContent?.accuracy?.estimate?.toFixed(3)}`);

    // no leakage: noise features with labels unrelated to them, features chosen by F inside the folds, must give chance accuracy
    {
      let s = 424242; const rnd = () => { s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff; return s / 0x7fffffff; };
      const gauss = () => Math.sqrt(-2 * Math.log(rnd() || 1e-9)) * Math.cos(2 * Math.PI * rnd());
      const n = 100, cols = { class: Array.from({ length: n }, (_, i) => 'ABCD'[i % 4]) };
      for (let j = 0; j < 150; j++) cols[`f${j}`] = Array.from({ length: n }, () => gauss());
      const feats = Object.keys(cols).filter((k) => k !== 'class');
      for (const method of ['centroids', 'dlda', 'knn']) {
        const r = await runR('classifier', cols, { class: 'class', features: feats, method, select: 'f', n_select: 10, repeats: 2, seed: 9 });
        ok(`classifier NO LEAKAGE: ${method} on 150 pure-noise features, top 10 chosen by F inside the folds, gives accuracy near chance 0.25`, r.accuracy && Math.abs(r.accuracy.estimate - 0.25) < 0.14 && r.accuracy.lower < 0.33, `accuracy ${r.accuracy?.estimate?.toFixed(3)}`);
      }
    }

    const grp = await call('classifier', { ...base, group: 'batch', folds: 3 });
    const GA = grp.structuredContent;
    ok('classifier with a group column never splits a group between training and test (all samples of a batch value sit in one fold)', grp.isError !== true && GA?.n_groups === 3 && (() => {
      const batch = csv.trim().split('\n').slice(1).map((l) => l.split(',')[2]); const fold = {};
      GA.folds_assignment[0].forEach((f, i) => { const b = batch[GA.rows[i]]; if (fold[b] != null && fold[b] !== f) fold[b] = -1; else if (fold[b] == null) fold[b] = f; });
      return Object.values(fold).length === 3 && Object.values(fold).every((f) => f > 0);
    })(), `groups ${GA?.n_groups}`);
    const thr = await call('classifier', { ...base, threshold: 0.5 });
    ok('classifier indeterminate threshold 0.5 on the hard demo leaves a real share uncalled (20% to 80% called) and the called samples are clearly more accurate', thr.structuredContent?.fraction_called > 0.2 && thr.structuredContent.fraction_called < 0.8 && thr.structuredContent.accuracy_called >= thr.structuredContent.accuracy.estimate + 0.05 && /Indeterminate zone/.test(T(thr)), `called ${thr.structuredContent?.fraction_called?.toFixed(3)}, accuracy among called ${thr.structuredContent?.accuracy_called?.toFixed(3)}`);
    const f1 = await call('classifier', { ...base, filter: [{ column: 'batch', in: ['b1', 'b2'] }], folds: 3 });
    ok('classifier honors the Data Filter (rows kept)', f1.isError !== true && f1.structuredContent?.n < 120 && /Data Filter/.test(T(f1)), `n ${f1.structuredContent?.n}`);

    // lock and predict
    const lk = await call('lock_classifier', { ...base, threshold: 0.6 });
    const M = lk.structuredContent?.model;
    ok('lock_classifier returns a model with method, classes, 200 features, seed, threshold, the cross-validated performance and the training table SHA-256', M?.kind === 'stemleaf-classifier-model' && M.method === 'centroids' && M.classes.length === 4 && M.features.length === 200 && M.seed === 3 && M.threshold === 0.6 && close(M.cv_performance.accuracy, lk.structuredContent.summary.accuracy) && M.cv_performance.nested === true && /^[0-9a-f]{64}$/.test(M.trained_on?.table?.sha256 ?? ''), `${M?.features?.length} features`);
    ok('lock_classifier also returns the JSON text of the model to save', /----- classifier model JSON/.test(lk.content?.[1]?.text ?? '') && JSON.parse((lk.content?.[1]?.text ?? '').split('\n').slice(1).join('\n')).kind === 'stemleaf-classifier-model');
    const pr = await call('predict_classes', { dataset: id });
    const PS = pr.structuredContent;
    ok('predict_classes with no model uses the one locked on the table and makes a new table with predicted_class, call, max_probability and four probability columns', pr.isError !== true && PS?.nrow === 120 && PS.columns.some((c) => c.name === 'predicted_class') && PS.columns.some((c) => c.name === 'call') && PS.columns.some((c) => c.name === 'prob_A') && PS.columns.filter((c) => /^prob_/.test(c.name)).length === 4 && !PS.columns.some((c) => c.name === 'G001'), T(pr).slice(0, 80));
    ok('predict_classes names the reference column and suggests Classification Performance', PS?.truth_column === 'class' && /Classification Performance/.test(T(pr)));
    const rows = await call('export_table', { dataset: PS.id, format: 'csv', save: false });
    const lines = (rows.content?.[1]?.text ?? '').split('\n').slice(1);
    ok('predict_classes table exports with the original sample columns and the calls', /sample_id/.test(lines[0] ?? '') && /predicted_class/.test(lines[0] ?? '') && lines.length > 100, (lines[0] ?? '').slice(0, 90));
    const pm = await call('predict_classes', { dataset: id, model: M, threshold: 0.99 });
    ok('predict_classes accepts the model object, and a stricter threshold gives no call for more samples', pm.isError !== true && (pm.structuredContent?.calls?.['no call'] ?? 0) >= (PS?.calls?.['no call'] ?? 0), JSON.stringify(pm.structuredContent?.calls));
    const pj = await call('predict_classes', { dataset: id, model: JSON.stringify(M) });
    ok('predict_classes accepts the model as JSON text', pj.isError !== true && pj.structuredContent?.nrow === 120);
    const oldKind = await call('predict_classes', { dataset: id, model: { ...M, kind: 'raiz-classifier-model' } });
    const newKind = await call('predict_classes', { dataset: id, model: M });
    ok('predict_classes still accepts a model saved under the old kind raiz-classifier-model and gives the same calls', oldKind.isError !== true && JSON.stringify(oldKind.structuredContent?.calls) === JSON.stringify(newKind.structuredContent?.calls), JSON.stringify(oldKind.structuredContent?.calls));
    const narrow = await call('subset_table', { dataset: id, filter: [{ rows: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] }] });
    const dropCols = await call('column_info', { dataset: narrow.structuredContent?.id, column: 'G007', delete: true });
    const bad = await call('predict_classes', { dataset: narrow.structuredContent?.id, model: M });
    ok('predict_classes with a feature missing from the table errors and lists it', dropCols.isError !== true && bad.isError === true && /1 model feature\(s\) are missing/.test(T(bad)) && /G007/.test(T(bad)), T(bad).slice(0, 90));
    const nomodel = await call('predict_classes', { dataset: narrow.structuredContent?.id });
    ok('predict_classes with no model on a table without one errors clearly', nomodel.isError === true && /lock_classifier/.test(T(nomodel)), T(nomodel).slice(0, 90));
    const notmodel = await call('predict_classes', { dataset: id, model: { kind: 'x' } });
    ok('predict_classes rejects something that is not a model', notmodel.isError === true && /locked classifier model/.test(T(notmodel)));
    const ex = await call('export_table', { dataset: id, format: 'json', save: false });
    ok('the locked model travels in the workspace export of the training table (as the classifier view)', /locked_model/.test(ex.content?.[1]?.text ?? '') && /stemleaf-classifier-model/.test(ex.content?.[1]?.text ?? ''));

    // predict_classes skips excluded rows by default, says how many, and can include them
    const ids = (await call('load_table', { content: csv, name: 'classifier_demo (exclude test)' })).structuredContent?.id;
    const exr = await call('row_states', { dataset: ids, excluded: { rows: [0, 5, 9] } });
    const p1 = await call('predict_classes', { dataset: ids, model: M });
    ok('predict_classes skips excluded rows by default (117 of 120 predicted) and the answer says how many were skipped', exr.isError !== true && p1.isError !== true && p1.structuredContent?.nrow === 117 && p1.structuredContent?.n_skipped_excluded === 3 && /3 excluded rows were skipped/.test(T(p1)), T(p1).slice(0, 160));
    const p2 = await call('predict_classes', { dataset: ids, model: M, include_excluded: true });
    ok('predict_classes with include_excluded predicts all 120 rows and reports no skipped rows', p2.isError !== true && p2.structuredContent?.nrow === 120 && p2.structuredContent?.n_skipped_excluded === 0 && !/skipped/.test(T(p2)), T(p2).slice(0, 160));
    const p1csv = await call('export_table', { dataset: p1.structuredContent?.id, format: 'csv', save: false });
    const sampleIds = (p1csv.structuredContent?.files?.[0]?.text ?? '').split('\n').slice(1).map((l) => l.split(',')[0]);
    ok('the skipped samples (S-ids of rows 1, 6 and 10 of the file) are absent from the prediction table and the others keep their order', sampleIds.length >= 117 && (() => { const all = csv.trim().split('\n').slice(1).map((l) => l.split(',')[0]); const want = all.filter((_, i) => ![0, 5, 9].includes(i)); return want.every((s, i) => sampleIds[i] === s); })());

    // missing feature values in training: a clear error that names the features and points to matrix_transform impute
    {
      const lines = csv.trim().split('\n'); const hdr = lines[0].split(',');
      const gi = ['G003', 'G040', 'G150'].map((g) => hdr.indexOf(g));
      const holes = lines.map((l, i) => { if (i === 0) return l; const f = l.split(','); if (i % 7 === 1) f[gi[0]] = ''; if (i === 3 || i === 4) f[gi[1]] = 'NA'; if (i === 10) f[gi[2]] = ''; return f.join(','); }).join('\n');
      const mid = (await call('load_table', { content: holes, name: 'classifier_demo (missing values)' })).structuredContent?.id;
      const mr = await call('classifier', { dataset: mid, filename: 'chk_clf_missing', class: 'class', feature_pattern: 'G*', seed: 3 });
      ok('classifier training with missing feature values names the features with their counts and suggests matrix_transform impute', mr.isError === true && /3 features have missing or non-finite values among the 120 samples used/.test(T(mr)) && /G003: 18/.test(T(mr)) && /G040: 2/.test(T(mr)) && /G150: 1/.test(T(mr)) && /matrix_transform/.test(T(mr)) && /impute/.test(T(mr)), T(mr).slice(0, 260));
      const ml = await call('lock_classifier', { dataset: mid, class: 'class', feature_pattern: 'G*', seed: 3 });
      ok('lock_classifier gives the same clear error', ml.isError === true && /matrix_transform/.test(T(ml)) && /G003/.test(T(ml)), T(ml).slice(0, 120));
    }
    return out;
  },
};
