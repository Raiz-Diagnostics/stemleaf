// Matrix tools for omics tables (feature by sample), all in Node on the in-memory tables; no R, no tile.
//   matrix_profile, matrix_transform, transpose, matrix_to_long. The numerics live in lib/matrix.mjs; r/matrix-reference.mjs checks
//   them against R. Every tool that makes a table answers like load_table (id, shape, five-row preview, suggested analyses), and
//   none of them changes the table it reads.
import { createFromColumns, checkColumnName } from '../lib/datasets.mjs';
import * as X from '../lib/matrix.mjs';

const fmtCell = (v) => (v == null ? '.' : typeof v === 'number' ? String(Number(v.toPrecision(6))) : v.length > 18 ? `${v.slice(0, 17)}~` : v);
const fmt = (x, d = 4) => (x == null || Number.isNaN(x) ? 'n/a' : String(Number(Number(x).toPrecision(d))));
const pct = (x) => `${(100 * x).toFixed(x > 0 && x < 0.001 ? 3 : 1)}%`;
const n0 = (x) => Number(x).toLocaleString('en-US');

function previewOf(ds, n = 5) {
  const names = ds.names.slice(0, 12); const k = Math.min(n, ds.nrow);
  const rows = Array.from({ length: k }, (_, i) => names.map((c) => ds.columns[c][i]));
  const cells = [names.map((c) => (c.length > 18 ? `${c.slice(0, 17)}~` : c)), ...rows.map((r) => r.map(fmtCell))];
  const w = names.map((_, j) => Math.max(...cells.map((r) => r[j].length)));
  const text = cells.map((r) => r.map((c, j) => c.padEnd(w[j])).join('  ').trimEnd()).join('\n') + (ds.names.length > 12 ? `\n(+${ds.names.length - 12} more columns)` : '');
  return { text, columns: names, rows };
}
function answer(api, ds, headline, extra = {}) {
  const preview = previewOf(ds);
  const suggestions = api.Platforms.suggest(api.filterColumns(ds), { max: 5, nrow: ds.nrow });
  const sugText = suggestions.length ? `\nSuggested next (show these to the user as choices; each is a tool call on ${ds.id}):\n` + suggestions.map((s, i) => `  ${i + 1}. ${s.say}: ${s.tool} ${JSON.stringify(s.args)}`).join('\n') : '';
  return {
    content: [{ type: 'text', text: `${headline}\n${api.summaryText(ds)}\nFirst ${Math.min(5, ds.nrow)} rows:\n${preview.text}${sugText}` }],
    structuredContent: { id: ds.id, name: ds.name, nrow: ds.nrow, columns: ds.meta, preview: { columns: preview.columns, rows: preview.rows }, ...extra, suggestions: suggestions.map((s) => ({ tool: s.tool, label: s.label, args: s.args, why: s.why })) },
  };
}
const failure = (tool, e) => ({ isError: true, content: [{ type: 'text', text: `${tool} failed: ${e.message}` }], structuredContent: { error: e.message } });

const STEP_HELP =
  'Steps (an ordered chain, each an object with op and its parameters; every step is recorded in the new table so it can be replayed): ' +
  '{op:"filter", min_count:10, min_samples:3} keeps features with at least min_count in at least min_samples samples (default 1); {op:"filter", min_cpm:1, min_samples:3} the same on counts per million; ' +
  '{op:"filter", top_variance:500} the n features with the largest sample variance on the current scale (ties keep the earlier row); {op:"filter", max_missing:0.2} features missing in at most that fraction of samples. ' +
  '{op:"cpm"} counts per million (library size = column sum). {op:"log2", pseudocount:1} log2(x + pseudocount). ' +
  '{op:"log_cpm", prior_count:0.5} edgeR cpm(log = TRUE): log2((count + prior scaled by library size) / ((library size + 2 * scaled prior) / 1e6)), using library sizes times normalization factors when a normalization step came first. ' +
  '{op:"tmm"} edgeR trimmed mean of M-values (Robinson and Oshlack 2010; options log_ratio_trim 0.3, sum_trim 0.05, a_cutoff -1e10, weighting true, ref_sample), values divided by the factor. ' +
  '{op:"median_ratio", type:"ratio"|"poscounts"} DESeq2 size factors (Anders and Huber 2010), values divided by the size factor. {op:"upper_quartile", p:0.75} edgeR upper-quartile factors, values divided by the factor. ' +
  '{op:"quantile"} limma normalizeQuantiles with ties averaged. {op:"zscore_rows"} (x - mean) / sd per feature. {op:"center_rows", by:"mean"|"median"}. ' +
  '{op:"impute", method:"median"} or {op:"impute", method:"constant", value:0}. Count steps (tmm, median_ratio, upper_quartile, cpm, log_cpm, filter min_cpm) need counts: no missing values, none negative, and nothing that changed the scale before them. ' +
  'Library sizes are the column sums at the first step that needs them; a filter recomputes them while no normalization has run.';

export default {
  name: 'matrix',
  register(server, api) {
    const { z } = api;
    const DS = z.string().max(40).describe('Dataset id (ds_N)');
    const NAME = z.string().max(80).optional().describe('Name for the new table');
    const ROLE_ARGS = {
      id_column: z.string().max(80).optional().describe('The column that identifies the feature (default: found by the profile rules)'),
      value_columns: z.array(z.string().max(80)).max(2000).optional().describe('The columns that hold values, one per sample (default: every continuous column that is not an annotation)'),
      annotation_columns: z.array(z.string().max(80)).max(2000).optional().describe('Feature annotation columns carried along unchanged (default: text columns and numeric columns named like length, position, score)'),
    };
    const rolesOf = (ds, a) => X.detectRoles(ds, { id_column: a.id_column, value_columns: a.value_columns, annotation_columns: a.annotation_columns });
    const roleMeta = (ds, roles) => { for (const m of ds.meta) m.role = m.name === roles.id_column ? 'id' : roles.value_columns.includes(m.name) ? 'value' : 'annotation'; };

    // ------------------------------------------------------------------------------------------ matrix_profile
    server.registerTool('matrix_profile', {
      title: 'Matrix profile (feature by sample)',
      description: 'Profile an expression-style table whose rows are features (genes, proteins, probes) and whose numeric columns are samples. Finds the identifier column, the annotation columns and the value columns; reports shape, zeros, negatives, ' +
        'missing values, whether values are integers, per-sample totals and medians, skewness, and a label from fixed rules (count-like: all values non-negative integers with a maximum of 20 or more; intensity-like: non-negative, non-integer, maximum above 50; ' +
        'log-like: non-integer, maximum 50 or less, skewness 1 or less; normalized: nearly every feature has mean 0). Then suggests preprocessing chains as ready matrix_transform step lists, each with the rule that produced it. Advisory only: it changes nothing. ' +
        'Use matrix_transform to run a chain and transpose to put samples in rows for PCA, clustering and Y by X.',
      inputSchema: { dataset: DS, ...ROLE_ARGS },
    }, async (args, extra) => {
      try {
        const ds = api.getDataset(args.dataset, api.ownerOf(extra)); const roles = rolesOf(ds, args); const M = X.matrixOf(ds, roles); const p = X.profileMatrix(M, roles.value_columns);
        api.log(`matrix_profile ds=${ds.id} ${p.shape.features}x${p.shape.samples} ${p.label}`);
        const L = [];
        L.push(`Matrix profile of ${ds.id} "${ds.name}": ${n0(p.shape.features)} features x ${n0(p.shape.samples)} samples.`);
        L.push(`Identifier: ${roles.id_column ? `'${roles.id_column}'` : 'none (features are identified by row)'}. Annotation columns: ${roles.annotation_columns.length ? roles.annotation_columns.join(', ') : 'none'}. Value columns: ${roles.value_columns.length} (${roles.value_columns.slice(0, 6).join(', ')}${roles.value_columns.length > 6 ? ', ...' : ''}).`);
        L.push(`Label: ${p.label}. Rule: ${p.label_rule}.`);
        L.push(`Values: ${n0(p.values)} present; zeros ${pct(p.zero_fraction)}; negatives ${n0(p.negatives)}; missing ${n0(p.missing)} (${pct(p.missing_fraction)}); integers ${pct(p.integer_fraction)}; range ${fmt(p.min)} to ${fmt(p.max)}; skewness ${fmt(p.skewness, 3)}${p.skewness_log2_plus1 != null ? ` (of log2(x + 1): ${fmt(p.skewness_log2_plus1, 3)})` : ''}; features zero in every sample ${n0(p.features_all_zero)}; features with a missing value ${n0(p.features_with_missing)}.`);
        const t = p.samples.slice(0, 12).map((s) => `  ${s.sample}: total ${fmt(s.total, 6)}, median ${fmt(s.median, 5)}, zeros ${s.zeros}, missing ${s.missing}`).join('\n');
        L.push(`Per sample${p.samples.length > 12 ? ` (first 12 of ${p.samples.length})` : ''}${p.library_size_ratio ? `; largest total / smallest = ${fmt(p.library_size_ratio, 3)}` : ''}:\n${t}`);
        if (p.chains.length) L.push('Suggested preprocessing (advisory; each is a steps list for matrix_transform):\n' + p.chains.map((c, i) => `  ${i + 1}. ${c.name}: ${JSON.stringify(c.steps)}\n     rule: ${c.rule}`).join('\n'));
        const prior = ds.derived_from?.tool === 'matrix_transform' ? `This table was made by matrix_transform with steps ${JSON.stringify(ds.derived_from.steps)}.` : null; if (prior) L.push(prior);
        return { content: [{ type: 'text', text: L.join('\n') }], structuredContent: { id: ds.id, advisory: true, roles, profile: { ...p, samples: p.samples.slice(0, 500) }, label: p.label, label_rule: p.label_rule, chains: p.chains, recorded_steps: ds.derived_from?.tool === 'matrix_transform' ? ds.derived_from.steps : null } };
      } catch (e) { return failure('matrix_profile', e); }
    });

    // ------------------------------------------------------------------------------------------ matrix_transform
    server.registerTool('matrix_transform', {
      title: 'Matrix transform (filter, normalize, log, scale)',
      description: 'Run an ordered chain of steps on a feature by sample table and get a NEW table (the original is never changed): filter, cpm, log2, log_cpm, tmm, median_ratio, upper_quartile, quantile, zscore_rows, center_rows, impute. ' +
        'Identifier and annotation columns are carried along (rows follow their features; row states travel with them but do not change what a step computes: every row of the table is used, excluded or not). The chain is stored in the new table (derived_from.steps) and echoed in the result so it can be replayed on another table with replay_from. ' +
        'Methods: each step follows the published definition of TMM (Robinson and Oshlack 2010), median-ratio size factors (Anders and Huber 2010), upper-quartile scaling (Bullard et al. 2010) and quantile normalization (Bolstad et al. 2003). Quantile normalization was compared with limma normalizeQuantiles. The TMM, median-ratio and log-CPM steps have NOT yet been compared with the edgeR and DESeq2 packages themselves, only with an independent base-R implementation of the definitions. ' +
        'The default prior count of log_cpm is 0.5; the default of current edgeR is 2 (pass prior_count: 2 to match it). See the step list. ' + STEP_HELP,
      inputSchema: {
        dataset: DS,
        steps: z.array(z.object({ op: z.string().max(30) }).passthrough()).max(30).optional().describe('The chain, in order'),
        replay_from: z.string().max(40).optional().describe('Instead of steps: the id of a table made by matrix_transform; its recorded steps are run on this dataset'),
        ...ROLE_ARGS, name: NAME,
      },
    }, async (args, extra) => {
      try {
        const owner = api.ownerOf(extra); const src = api.getDataset(args.dataset, owner); let steps = args.steps;
        if (args.replay_from) {
          if (steps) throw new Error('give steps or replay_from, not both');
          const old = api.getDataset(args.replay_from, owner); if (old.derived_from?.tool !== 'matrix_transform') throw new Error(`'${args.replay_from}' was not made by matrix_transform, so it has no recorded steps`);
          steps = old.derived_from.steps;
        }
        if (!steps || !steps.length) throw new Error('give at least one step (see the tool description), or replay_from');
        const roles = rolesOf(src, args); const M = X.matrixOf(src, roles); X.checkCells(M.nrow * M.ncol, 'the matrix');
        const intFrac = (() => { let n = 0, k = 0; for (const c of M.cols) for (const v of c) if (!Number.isNaN(v)) { n++; if (Math.abs(v - Math.round(v)) < 1e-9) k++; } return n ? k / n : 1; })();
        const r = X.runChain(M, steps, roles.value_columns);
        const warnings = []; if (intFrac < 0.999 && steps.some((s) => ['tmm', 'median_ratio', 'upper_quartile', 'cpm', 'log_cpm'].includes(s.op) || s.min_cpm !== undefined)) warnings.push(`the values are not all integers (${pct(intFrac)} are); edgeR and DESeq2 methods are defined for counts, so check the table is not already normalized or logged (matrix_profile says what it looks like)`);
        const keep = Array.from(r.rows); const names = []; const cols = {}; const types = {};
        if (roles.id_column) { names.push(roles.id_column); cols[roles.id_column] = keep.map((i) => src.columns[roles.id_column][i]); types[roles.id_column] = src.meta[src.names.indexOf(roles.id_column)].type; }
        for (const a of roles.annotation_columns) { names.push(a); cols[a] = keep.map((i) => src.columns[a][i]); types[a] = src.meta[src.names.indexOf(a)].type; }
        roles.value_columns.forEach((v, j) => { names.push(v); cols[v] = X.toColumn(r.M.cols[j]); types[v] = 'continuous'; });
        const label = r.steps.map((s) => s.op).join(' > ');
        const ds = createFromColumns(names, cols, args.name ?? `${src.name} (${label})`, owner, { types, carry: { src, rows: keep }, derived_from: { dataset: src.id, tool: 'matrix_transform', steps: r.steps, id_column: roles.id_column, annotation_columns: roles.annotation_columns, value_columns: roles.value_columns, from_shape: { features: src.nrow, samples: roles.value_columns.length } } });
        roleMeta(ds, roles); api.touch(ds);
        api.log(`matrix_transform ds=${src.id} -> ${ds.id} ${r.steps.length} step(s) ${src.nrow}->${ds.nrow} features`);
        const norm = r.ctx.lib ? { library_sizes: Array.from(r.ctx.lib), factors: Array.from(r.ctx.factor), samples: roles.value_columns } : null;
        const head = `Ran ${r.steps.length} step(s) on ${src.id} (${n0(src.nrow)} features x ${roles.value_columns.length} samples) and made ${ds.id}: ${n0(ds.nrow)} features. ${src.id} is unchanged.\n` + r.notes.map((t, i) => `  ${i + 1}. ${t}`).join('\n') + (warnings.length ? `\nWarning: ${warnings.join(' ')}` : '') + `\nSteps recorded in the new table: ${JSON.stringify(r.steps)}\nTo replay them on another table: matrix_transform { dataset, replay_from: "${ds.id}" }.` + (ds.nrow && ds.names.length > 2 ? '\nTo analyze samples as rows (PCA, clustering, Y by X), call transpose on the new table.' : '');
        return answer(api, ds, head, { steps: r.steps, notes: r.notes, warnings, roles, from: src.id, normalization: norm, features_before: src.nrow, features_after: ds.nrow });
      } catch (e) { return failure('matrix_transform', e); }
    });

    // ------------------------------------------------------------------------------------------ transpose
    server.registerTool('transpose', {
      title: 'Transpose (samples become rows)',
      description: 'Turn a feature by sample table into a sample by feature table so PCA, clustering, Y by X and Response Screening apply: one row per sample (first column "sample"), one continuous column per feature, named by the identifier column. ' +
        'Annotation columns are not carried (they describe features). Optional metadata: a table with one row per sample (a column holding the sample names, sample_key) whose other columns are joined on, so a group column is ready for Color by or Response Screening. ' +
        'Needs unique feature names of 1 to 80 characters and at most 29,900 features (a table has up to 30,000 columns): filter first (matrix_transform with a filter or top_variance) for a bigger matrix. Returns a new table; the original is unchanged.',
      inputSchema: { dataset: DS, ...ROLE_ARGS, metadata: z.string().max(40).optional().describe('Dataset id of the sample metadata table'), sample_key: z.string().max(80).optional().describe('Column of the metadata table that holds the sample names (default: the column that matches most'), name: NAME },
    }, async (args, extra) => {
      try {
        const owner = api.ownerOf(extra); const src = api.getDataset(args.dataset, owner); const roles = rolesOf(src, { ...args, annotation_columns: args.annotation_columns });
        if (src.nrow > X.TRANSPOSE_COLUMN_LIMIT) throw new Error(`the table has ${n0(src.nrow)} features, and a transposed table gets one column per feature (limit ${n0(X.TRANSPOSE_COLUMN_LIMIT)}); filter first, for example matrix_transform with {op:"filter", top_variance:2000}`);
        X.checkCells(src.nrow * roles.value_columns.length, 'the transposed table');
        const fnames = roles.id_column ? src.columns[roles.id_column].map((v) => (v == null ? null : String(v))) : Array.from({ length: src.nrow }, (_, i) => `row ${i + 1}`);
        const miss = fnames.findIndex((v) => v == null); if (miss >= 0) throw new Error(`feature row ${miss + 1} has no identifier; feature names become column names`);
        const seen = new Map(); fnames.forEach((v, i) => { if (seen.has(v)) throw new Error(`the identifier '${v}' appears in rows ${seen.get(v) + 1} and ${i + 1}; feature names become column names and must be unique (use value_columns/id_column, or filter duplicates first)`); seen.set(v, i); });
        for (const v of fnames) checkColumnName(v);
        let sampleCol = 'sample'; while (seen.has(sampleCol)) sampleCol += '_';
        const names = [sampleCol]; const cols = { [sampleCol]: roles.value_columns.slice() }; const types = { [sampleCol]: 'nominal' }; let joined = '';
        if (args.metadata) {
          const md = api.getDataset(args.metadata, owner); const sn = new Set(roles.value_columns);
          const key = args.sample_key ?? (() => { let best = null, bk = 0; for (const n of md.names) { const k = md.columns[n].filter((v) => v != null && sn.has(String(v))).length; if (k > bk) { bk = k; best = n; } } return best; })();
          if (!key) throw new Error('no column of the metadata table holds sample names that match the value columns; name it with sample_key'); if (!md.names.includes(key)) throw new Error(`sample_key: unknown column '${key}' in ${md.id}`);
          const rowOf = new Map(); md.columns[key].forEach((v, i) => { if (v == null) return; const k = String(v); if (rowOf.has(k)) throw new Error(`the sample '${k}' appears twice in the metadata column '${key}'; the metadata needs one row per sample`); rowOf.set(k, i); });
          const none = roles.value_columns.filter((v) => !rowOf.has(v)); if (none.length === roles.value_columns.length) throw new Error(`none of the ${roles.value_columns.length} sample names appear in metadata column '${key}'`);
          for (const n of md.names) { if (n === key) continue; if (seen.has(n) || n === sampleCol) throw new Error(`the metadata column '${n}' has the same name as a feature; rename it first`); names.push(n); const t = md.meta[md.names.indexOf(n)].type; types[n] = t; cols[n] = roles.value_columns.map((v) => (rowOf.has(v) ? md.columns[n][rowOf.get(v)] : null)); }
          joined = ` Joined ${md.names.length - 1} metadata column(s) from ${md.id} on '${key}'${none.length ? `; ${none.length} sample(s) have no metadata row (${none.slice(0, 5).join(', ')}${none.length > 5 ? ', ...' : ''}) and are missing there` : ''}.`;
        }
        fnames.forEach((f, i) => { names.push(f); cols[f] = roles.value_columns.map((v) => src.columns[v][i]); types[f] = 'continuous'; });
        const ds = createFromColumns(names, cols, args.name ?? `${src.name} (transposed)`, owner, { types, derived_from: { dataset: src.id, tool: 'transpose', id_column: roles.id_column, value_columns: roles.value_columns } });
        api.log(`transpose ds=${src.id} -> ${ds.id} ${ds.nrow}x${ds.names.length}`);
        return answer(api, ds, `Transposed ${src.id}: ${roles.value_columns.length} samples are now rows and ${n0(fnames.length)} features are columns in ${ds.id}. Annotation columns were not carried.${joined} ${src.id} is unchanged.`, { roles, samples: roles.value_columns.length, features: fnames.length });
      } catch (e) { return failure('transpose', e); }
    });

    // ------------------------------------------------------------------------------------------ matrix_to_long
    server.registerTool('matrix_to_long', {
      title: 'Matrix to long (feature, sample, value)',
      description: 'Turn a feature by sample table into a long table: one row per feature and sample with columns feature (the identifier), the annotation columns, sample, value, and, when a metadata table is given, the sample metadata joined on the sample name. ' +
        'The long table suits Y by X and Fit Model of value on group and batch, and graphs of value by group, faceted by feature. For one test per feature against a group, use transpose with metadata and then Response Screening. ' +
        'Needs at most 200,000 rows in the result (features times samples). Returns a new table; the original is unchanged.',
      inputSchema: { dataset: DS, ...ROLE_ARGS, metadata: z.string().max(40).optional().describe('Dataset id of the sample metadata table (one row per sample)'), sample_key: z.string().max(80).optional().describe('Column of the metadata table that holds the sample names (default: the column that matches most)'),
        value_name: z.string().max(80).optional().describe('Name of the value column (default "value")'), drop_missing: z.boolean().optional().describe('Leave out rows whose value is missing'), name: NAME },
    }, async (args, extra) => {
      try {
        const owner = api.ownerOf(extra); const src = api.getDataset(args.dataset, owner); const roles = rolesOf(src, args); const ns = roles.value_columns.length;
        const total = src.nrow * ns; if (total > X.LONG_ROW_LIMIT) throw new Error(`the long table would have ${n0(total)} rows (${n0(src.nrow)} features x ${ns} samples), more than the limit of ${n0(X.LONG_ROW_LIMIT)}; filter features first (matrix_transform with top_variance)`);
        const valueName = args.value_name ?? 'value'; checkColumnName(valueName);
        const idName = 'feature'; const fixed = [idName, ...roles.annotation_columns.filter((a) => a !== idName), 'sample', valueName];
        const taken = new Set(fixed); const names = []; const cols = {}; const types = {};
        const featRows = []; const smp = []; for (let i = 0; i < src.nrow; i++) for (let j = 0; j < ns; j++) { if (args.drop_missing && src.columns[roles.value_columns[j]][i] == null) continue; featRows.push(i); smp.push(j); }
        const add = (nm, t, vals) => { names.push(nm); types[nm] = t; cols[nm] = vals; };
        add(idName, 'nominal', featRows.map((i) => (roles.id_column ? src.columns[roles.id_column][i] : `row ${i + 1}`)));
        for (const a of roles.annotation_columns) { if (a === idName) continue; add(a, src.meta[src.names.indexOf(a)].type, featRows.map((i) => src.columns[a][i])); }
        add('sample', 'nominal', smp.map((j) => roles.value_columns[j]));
        add(valueName, 'continuous', featRows.map((i, k) => src.columns[roles.value_columns[smp[k]]][i]));
        let joined = '';
        if (args.metadata) {
          const md = api.getDataset(args.metadata, owner); const sn = new Set(roles.value_columns);
          const key = args.sample_key ?? (() => { let best = null, bk = 0; for (const n of md.names) { const k = md.columns[n].filter((v) => v != null && sn.has(String(v))).length; if (k > bk) { bk = k; best = n; } } return best; })();
          if (!key) throw new Error('no column of the metadata table holds sample names that match the value columns; name it with sample_key'); if (!md.names.includes(key)) throw new Error(`sample_key: unknown column '${key}' in ${md.id}`);
          const rowOf = new Map(); md.columns[key].forEach((v, i) => { if (v == null) return; const k = String(v); if (rowOf.has(k)) throw new Error(`the sample '${k}' appears twice in the metadata column '${key}'; the metadata needs one row per sample`); rowOf.set(k, i); });
          const none = roles.value_columns.filter((v) => !rowOf.has(v)); if (none.length === ns) throw new Error(`none of the ${ns} sample names appear in metadata column '${key}'`);
          for (const n of md.names) { if (n === key) continue; let nm = n; while (taken.has(nm)) nm = `${nm} (metadata)`; taken.add(nm); const t = md.meta[md.names.indexOf(n)].type; add(nm, t, smp.map((j) => { const r = rowOf.get(roles.value_columns[j]); return r == null ? null : md.columns[n][r]; })); }
          joined = ` Joined ${md.names.length - 1} metadata column(s) from ${md.id} on '${key}'${none.length ? `; ${none.length} sample(s) have no metadata row (${none.slice(0, 5).join(', ')}${none.length > 5 ? ', ...' : ''})` : ''}.`;
        }
        const ds = createFromColumns(names, cols, args.name ?? `${src.name} (long)`, owner, { types, derived_from: { dataset: src.id, tool: 'matrix_to_long', id_column: roles.id_column, value_columns: roles.value_columns } });
        api.log(`matrix_to_long ds=${src.id} -> ${ds.id} ${ds.nrow} rows`);
        return answer(api, ds, `Made the long table ${ds.id} from ${src.id}: ${n0(featRows.length)} rows (${n0(src.nrow)} features x ${ns} samples${args.drop_missing ? ', missing values left out' : ''}).${joined} ${src.id} is unchanged.`, { roles, features: src.nrow, samples: ns });
      } catch (e) { return failure('matrix_to_long', e); }
    });
  },

  async checks(call, ctx) {
    const { readFileSync } = await import('node:fs');
    const R = []; const ok = (label, cond, detail = '') => R.push({ label, ok: !!cond, detail: cond ? '' : String(detail).slice(0, 300) });
    const sc = (r) => r?.structuredContent ?? {}; const txt = (r) => r?.content?.[0]?.text ?? '';
    const near = (a, b, tol = 1e-9) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));
    const read = (f) => readFileSync(new URL(`../testdata/${f}`, import.meta.url), 'utf8').replace(/\r/g, '');
    const csvOf = async (id) => { const r = await call('export_table', { dataset: id, format: 'csv', save: false }); const t = (sc(r).files?.[0]?.text ?? '').replace(/\r/g, '').trim().split('\n'); return { header: t[0].split(','), rows: t.slice(1).map((l) => l.split(',')) }; };
    const demoCsv = read('matrix_demo.csv'); const lines = demoCsv.trim().split('\n'); const head = lines[0].split(','); const body = lines.slice(1).map((l) => l.split(','));
    const vcols = head.slice(3); const val = (i, j) => Number(body[i][3 + j]);

    const loaded = await call('load_table', { content: demoCsv, name: 'matrix demo (checks)' }); const id = sc(loaded).id;
    ok('matrix demo loads (2,000 rows x 15 columns) and load_table says it looks like a feature by sample matrix', sc(loaded).nrow === 2000 && sc(loaded).columns.length === 15 && /matrix_profile/.test(txt(loaded)) && /feature by sample matrix/.test(txt(loaded)), (txt(loaded).match(/matrix[^\n]*/) ?? [''])[0]);
    const stud = await call('load_table', { content: read('class_demo.csv'), name: 'students (matrix checks)' }); const meas = await call('load_table', { content: read('measures.csv'), name: 'measures (matrix checks)' });
    ok('load_table does not call class_demo.csv or measures.csv a matrix', !/matrix_profile/.test(txt(stud)) && !/matrix_profile/.test(txt(meas)));
    const p = await call('matrix_profile', { dataset: id }); const pr = sc(p);
    ok('matrix_profile finds gene_id as the identifier, biotype and length as annotations, 12 value columns', pr.roles?.id_column === 'gene_id' && pr.roles.annotation_columns.join() === 'biotype,length' && pr.roles.value_columns.length === 12, JSON.stringify(pr.roles));
    ok('matrix_profile shape, integers, no negatives or missing, label count-like with its rule', pr.profile?.shape.features === 2000 && pr.profile.shape.samples === 12 && pr.profile.integer_fraction === 1 && pr.profile.negatives === 0 && pr.profile.missing === 0 && pr.label === 'count-like' && /non-negative integer/.test(pr.label_rule), pr.label);
    let zeros = 0, allz = 0; for (let i = 0; i < 2000; i++) { let z = 0; for (let j = 0; j < 12; j++) if (val(i, j) === 0) { zeros++; z++; } if (z === 12) allz++; }
    ok('matrix_profile counts zeros and all-zero features like a direct count of the CSV', pr.profile?.zeros === zeros && pr.profile.features_all_zero === allz, `${pr.profile?.zeros} vs ${zeros}; all-zero ${pr.profile?.features_all_zero} vs ${allz}`);
    const tot0 = Array.from({ length: 2000 }, (_, i) => val(i, 0)).reduce((a, b) => a + b, 0);
    ok('matrix_profile per-sample total matches the CSV', near(pr.profile?.samples[0].total, tot0), `${pr.profile?.samples[0].total} vs ${tot0}`);
    ok('matrix_profile advisory chains carry their rule and run as matrix_transform steps', pr.advisory === true && pr.chains?.length >= 2 && pr.chains.every((c) => c.rule && Array.isArray(c.steps)), JSON.stringify(pr.chains?.map((c) => c.name)));
    const before = await csvOf(id);

    const f1 = await call('matrix_transform', { dataset: id, steps: [{ op: 'filter', min_count: 10, min_samples: 3 }] });
    let keep = 0; for (let i = 0; i < 2000; i++) { let c = 0; for (let j = 0; j < 12; j++) if (val(i, j) >= 10) c++; if (c >= 3) keep++; }
    ok('filter min_count keeps the features a direct count says it should', !f1.isError && sc(f1).nrow === keep && sc(f1).features_after === keep, `${sc(f1).nrow} vs ${keep}`);
    ok('a transform answers like load_table (new id, preview, suggestions) and records its steps', sc(f1).id !== id && /First 5 rows/.test(txt(f1)) && sc(f1).steps?.[0].min_samples === 3 && /Steps recorded/.test(txt(f1)) && sc(f1).suggestions?.length > 0, txt(f1).slice(0, 200));
    const cpm = await call('matrix_transform', { dataset: id, steps: [{ op: 'cpm' }] }); const tc = await csvOf(sc(cpm).id);
    const sums = vcols.map((_, j) => tc.rows.reduce((a, r) => a + Number(r[3 + j]), 0));
    ok('cpm gives every sample a column sum of 1e6 and keeps identifier and annotations', sums.every((s) => near(s, 1e6, 1e-9)) && tc.header.slice(0, 3).join() === 'gene_id,biotype,length' && tc.rows[7][1] === body[7][1], sums.join());
    const lg = await call('matrix_transform', { dataset: id, steps: [{ op: 'log2', pseudocount: 1 }] }); const tl = await csvOf(sc(lg).id);
    ok('log2 with a pseudocount is log2(x + 1)', near(Number(tl.rows[3][5]), Math.log2(val(3, 2) + 1), 1e-12), tl.rows[3][5]);
    const chain = await call('matrix_transform', { dataset: id, steps: pr.chains[0].steps }); const rep = await call('matrix_transform', { dataset: id, replay_from: sc(chain).id });
    ok('the suggested edgeR style chain runs (filter, tmm, log_cpm) and its recorded steps replay to the same table', !chain.isError && !rep.isError && sc(chain).nrow === sc(rep).nrow && JSON.stringify((await csvOf(sc(chain).id)).rows) === JSON.stringify((await csvOf(sc(rep).id)).rows), txt(chain).slice(0, 200));
    ok('tmm records factors that multiply to one and library sizes', near(sc(chain).normalization.factors.reduce((a, b) => a * b, 1), 1, 1e-12) && sc(chain).normalization.library_sizes.length === 12);
    const mr = await call('matrix_transform', { dataset: id, steps: [{ op: 'filter', min_count: 1, min_samples: 12 }, { op: 'median_ratio' }, { op: 'log2' }] });
    ok('median_ratio after a filter that leaves no zeros runs; poscounts runs on the raw table', !mr.isError && !(await call('matrix_transform', { dataset: id, steps: [{ op: 'median_ratio', type: 'poscounts' }] })).isError, txt(mr));
    const noZero = await call('matrix_transform', { dataset: id, steps: [{ op: 'filter', min_count: 5000, min_samples: 12 }, { op: 'median_ratio' }] });
    ok('an over-strict filter is an error that says how many features it would remove', noZero.isError === true && /remove every feature/.test(txt(noZero)), txt(noZero));
    let sd = 12345; const rnd = () => { sd = (Math.imul(sd, 1103515245) + 12345) & 0x7fffffff; return sd / 0x7fffffff; };
    const noTies = ['id,a,b,c,d', ...Array.from({ length: 50 }, (_, i) => `f${i},${[0, 1, 2, 3].map((k) => (rnd() * (k + 2) * 10).toFixed(6)).join(',')}`)].join('\n');
    const q = await call('matrix_transform', { dataset: sc(await call('load_table', { content: noTies, name: 'no ties' })).id, steps: [{ op: 'quantile' }] }); const tq = await csvOf(sc(q).id);
    const sorted = (j) => tq.rows.map((r) => Number(r[1 + j])).sort((a, b) => a - b);
    ok('quantile normalization of values with no ties gives every sample the identical sorted values', !q.isError && [1, 2, 3].every((j) => sorted(j).every((v, i) => near(v, sorted(0)[i], 1e-9))), txt(q).slice(0, 200));
    const zr = await call('matrix_transform', { dataset: id, steps: [{ op: 'filter', min_count: 5, min_samples: 4 }, { op: 'log2' }, { op: 'zscore_rows' }] }); const tz = await csvOf(sc(zr).id);
    const rowz = tz.rows.map((r) => r.slice(3).map(Number)); const m0 = rowz[0].reduce((a, b) => a + b, 0) / 12; const sd0 = Math.sqrt(rowz[0].reduce((a, b) => a + (b - m0) ** 2, 0) / 11);
    ok('zscore_rows gives each feature mean 0 and standard deviation 1', near(m0, 0, 1e-9) && near(sd0, 1, 1e-9), `${m0} ${sd0}`);
    const after = await csvOf(id);
    ok('the original table is unchanged by every transform above', JSON.stringify(before) === JSON.stringify(after) && sc(await call('list_datasets', {})).datasets.find((d) => d.id === id).nrow === 2000);
    const bad = await call('matrix_transform', { dataset: id, steps: [{ op: 'log2' }, { op: 'tmm' }] });
    ok('a count step after log2 is refused with a message about the scale', bad.isError === true && /needs count-scale/.test(txt(bad)), txt(bad));
    const badOp = await call('matrix_transform', { dataset: id, steps: [{ op: 'normalise' }] }); const badPar = await call('matrix_transform', { dataset: id, steps: [{ op: 'log2', prior: 1 }] });
    ok('an unknown op and an unknown parameter are errors that list what is allowed', badOp.isError && /unknown op 'normalise'/.test(txt(badOp)) && badPar.isError && /unknown parameter 'prior'/.test(txt(badPar)), txt(badOp) + txt(badPar));

    const tp = await call('transpose', { dataset: id, name: 'demo transposed' }); const tt = sc(tp);
    ok('transpose makes 12 rows and 2,001 columns (sample, then one per gene), all genes continuous', !tp.isError && tt.nrow === 12 && tt.columns.length === 2001 && tt.columns[0].name === 'sample' && tt.columns[1].name === 'GENE0001' && tt.columns[1].type === 'continuous', txt(tp).slice(0, 200));
    const smp = await call('load_table', { content: read('matrix_demo_samples.csv'), name: 'matrix demo samples' });
    const tpm = await call('transpose', { dataset: sc(f1).id, metadata: sc(smp).id }); const tm = sc(tpm);
    ok('transpose with metadata joins group, batch and rin on the sample name (group nominal, rin continuous)', !tpm.isError && tm.columns.slice(0, 4).map((c) => c.name).join() === 'sample,group,batch,rin' && tm.columns[1].type === 'nominal' && tm.columns[3].type === 'continuous', txt(tpm).slice(0, 300));
    const tpt = await csvOf(sc(tpm).id);
    const firstGene = tpt.header[4]; const gi = body.findIndex((r) => r[0] === firstGene);
    ok('transposed values are the original values (sample 3, first retained feature)', gi >= 0 && Number(tpt.rows[2][4]) === val(gi, 2), `${firstGene} ${tpt.rows[2][4]}`);
    const lg2 = await call('matrix_to_long', { dataset: id, metadata: sc(smp).id }); const tg = sc(lg2);
    ok('matrix_to_long makes 24,000 rows with feature, biotype, length, sample, value, group, batch, rin', !lg2.isError && tg.nrow === 24000 && tg.columns.map((c) => c.name).join() === 'feature,biotype,length,sample,value,group,batch,rin', tg.columns?.map((c) => c.name).join());
    const tgc = await csvOf(sc(lg2).id);
    ok('matrix_to_long rows run feature by feature, sample by sample, with the metadata of that sample', tgc.rows[13][0] === 'GENE0002' && tgc.rows[13][3] === vcols[1] && Number(tgc.rows[13][4]) === val(1, 1) && tgc.rows[13][5] === (vcols[1].startsWith('ctrl') ? 'ctrl' : 'x'), tgc.rows[13].join());
    const big = await call('matrix_to_long', { dataset: id, value_columns: vcols });
    ok('matrix_to_long without metadata still runs', !big.isError && sc(big).columns.length === 5);
    ok('the long table can go straight into a tile (Y by X of value by group)', !(await call('fit_y_by_x', { dataset: sc(lg2).id, y: 'value', x: 'group', filename: 'chk_matrix_long' })).isError);
    ok('the transposed table goes into Principal Components', !(await call('principal_components', { dataset: sc(tpm).id, columns: tm.columns.slice(4, 14).map((c) => c.name), filename: 'chk_matrix_pca' })).isError);
    return R;
  },
};
