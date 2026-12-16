// Tables tools (table reshaping and formula columns), all in Node on the in-memory tables; no R.
//   add_column (formula language, lib/formula.mjs), column_info, stack, split, join, concatenate, sort, summary.
// Tools that make a table answer like load_table: id, shape, five-row preview and suggested analyses.
import { evalFormula, renameInFormula, formulaMentions, FormulaError } from '../lib/formula.mjs';
import { createFromColumns, setColumn, dropColumn, renameColumn, checkColumnName, checkShape, LIMITS } from '../lib/datasets.mjs';

const MAX_COLUMNS = 500;
const MAX_ROWS = 200_000;
const NUM_TEXT = /^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/;

const FORMULA_HELP =
  'Formula language (own parser, never eval). Columns by bare name or [name with spaces]; numbers; text in "double" or \'single\' quotes; null, true, false, pi. ' +
  'Operators from tightest: ^ (right to left), unary - + !, * / %, + - (+ also joins text), < <= > >= == !=, &, |. Comparisons and & | ! give 1 or 0. ' +
  'if(cond, a, b). Row-wise: log log10 log2 exp sqrt abs round(x, digits) floor ceil min(a,b,...) max(a,b,...) is_missing coalesce(a,b,...) concat(a,b,...) ' +
  'substr(s, start, len) upper lower to_number to_string match(x, "a", "A", "b", "B", else) cut(x, b1, b2, ...) row() n(). ' +
  'Whole-column (one value per row computed from the entire column, missing values ignored): zscore rank lag(x, k) dif(x, k) cumsum col_mean col_sd col_median col_min col_max col_sum. ' +
  'By group: group_mean(x, g) group_sd group_n group_median group_zscore(x, g). Missing values propagate as null; division by zero, log of a non-positive number and sqrt of a negative give null. ' +
  'Whole-column functions use every row of the table, including rows excluded with row_states.';

const fmtCell = (v) => (v == null ? '.' : typeof v === 'number' ? String(Number(v.toPrecision(6))) : v.length > 18 ? `${v.slice(0, 17)}~` : v);
const fmtNum = (x) => (x == null ? 'missing' : String(Number(x.toPrecision(6))));

function previewOf(ds, n = 5) {
  const names = ds.names.slice(0, 12); const k = Math.min(n, ds.nrow);
  const rows = Array.from({ length: k }, (_, i) => names.map((c) => ds.columns[c][i]));
  const cells = [names.map((c) => (c.length > 18 ? `${c.slice(0, 17)}~` : c)), ...rows.map((r) => r.map(fmtCell))];
  const w = names.map((_, j) => Math.max(...cells.map((r) => r[j].length)));
  const text = cells.map((r) => r.map((c, j) => c.padEnd(w[j])).join('  ').trimEnd()).join('\n') + (ds.names.length > 12 ? `\n(+${ds.names.length - 12} more columns)` : '');
  return { text, columns: names, rows };
}

/** One answer shape for every tool that makes or changes a table: headline, summary line, five-row preview, suggested analyses. */
function answer(api, ds, headline, extra = {}) {
  const preview = previewOf(ds);
  const suggestions = api.Platforms.suggest(api.filterColumns(ds), { max: 5, nrow: ds.nrow });
  const sugText = suggestions.length ? `\nSuggested next (show these to the user as choices; each is a tool call on ${ds.id}):\n` + suggestions.map((s, i) => `  ${i + 1}. ${s.say}: ${s.tool} ${JSON.stringify(s.args)}`).join('\n') : '';
  return {
    content: [{ type: 'text', text: `${headline}\n${api.summaryText(ds)}\nFirst ${Math.min(5, ds.nrow)} rows:\n${preview.text}${sugText}` }],
    structuredContent: { id: ds.id, name: ds.name, nrow: ds.nrow, columns: ds.meta, preview: { columns: preview.columns, rows: preview.rows }, ...extra, suggestions: suggestions.map((s) => ({ tool: s.tool, label: s.label, args: s.args, why: s.why })) },
  };
}
const failure = (tool, e) => ({ isError: true, content: [{ type: 'text', text: `${tool} failed: ${e.message}` }], structuredContent: { error: e.message, ...(e instanceof FormulaError ? { position: e.pos + 1 } : {}) } });

const needCols = (ds, list, what) => {
  for (const c of list) if (!ds.names.includes(c)) throw new Error(`${what}: unknown column '${c}'; columns are: ${ds.names.join(', ')}`);
};
const uniq = (list) => [...new Set(list)];
const keyOf = (vals) => vals.map((v) => (v == null ? '\u0000' : typeof v === 'number' ? `n${v}` : `s${v}`)).join('\u0001');
const typeOf = (ds, c) => ds.meta[ds.names.indexOf(c)].type;
const asText = (v) => (v == null ? null : typeof v === 'number' ? String(v) : v);
function cmpValues(a, b) {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  const x = String(a), y = String(b); const lx = x.toLowerCase(), ly = y.toLowerCase();
  return lx < ly ? -1 : lx > ly ? 1 : x < y ? -1 : x > y ? 1 : 0;
}

// ---------------------------------------------------------------------------------------------- summary statistics
const STATS = {
  n: { label: 'N', f: (v) => v.length },
  mean: { label: 'Mean', f: (v) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : null) },
  sd: { label: 'Std Dev', f: (v) => sdOf(v) },
  sem: { label: 'Std Err', f: (v) => { const s = sdOf(v); return s == null ? null : s / Math.sqrt(v.length); } },
  cv: { label: 'CV', f: (v) => { const s = sdOf(v); const m = v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; return s == null || !m ? null : (100 * s) / Math.abs(m); } },
  min: { label: 'Min', f: (v) => (v.length ? v.reduce((a, b) => (b < a ? b : a)) : null) },
  max: { label: 'Max', f: (v) => (v.length ? v.reduce((a, b) => (b > a ? b : a)) : null) },
  median: { label: 'Median', f: (v) => { if (!v.length) return null; const b = v.slice().sort((x, y) => x - y); const h = b.length >> 1; return b.length % 2 ? b[h] : (b[h - 1] + b[h]) / 2; } },
  sum: { label: 'Sum', f: (v) => (v.length ? v.reduce((a, b) => a + b, 0) : null) },
};
function sdOf(v) { if (v.length < 2) return null; const m = v.reduce((a, b) => a + b, 0) / v.length; let s = 0; for (const x of v) s += (x - m) * (x - m); return Math.sqrt(s / (v.length - 1)); }
const STAT_NAMES = [...Object.keys(STATS), 'n_missing'];

export default {
  name: 'tables',
  register(server, api) {
    const { z } = api;
    const DS = z.string().max(40).describe('Dataset id (ds_N)');
    const NAME = z.string().max(80).optional().describe('Name for the new table');

    // ------------------------------------------------------------------------------------------ add_column
    server.registerTool('add_column', {
      title: 'Add column (formula)',
      description: 'Add a computed column to a loaded table, in place. The formula is kept in the column\'s metadata. ' +
        'The new column type is inferred: text results are nominal, numbers (and comparisons, which give 1 or 0) are continuous; use column_info to change it. ' + FORMULA_HELP +
        ' Examples: log10(gene_a), weight / (height / 100) ^ 2, if(age >= 14, "teen", "young"), zscore(score), group_mean(score, group), cut(age, 13, 15), x - lag(x). ' +
        'Errors name the character position of the problem. An existing name needs replace: true. ' +
        'preview: true evaluates the formula and returns its type, the first values, the missing count and a summary without changing the table: use it to show the user what a formula gives before adding it.',
      inputSchema: {
        dataset: DS,
        name: z.string().min(1).max(80).describe('Name of the new column'),
        formula: z.string().min(1).max(4000).describe('The formula, for example log10(gene_a) or if(score > 60, "high", "low")'),
        replace: z.boolean().optional().describe('Replace an existing column of this name (keeps its position)'),
        preview: z.boolean().optional().describe('Evaluate only: return what the formula gives (type, first values, missing count, summary) and leave the table unchanged'),
      },
    }, async ({ dataset, name, formula, replace, preview }, extra) => {
      try {
        const ds = api.getDataset(dataset, api.ownerOf(extra));
        checkColumnName(name);
        if (preview) {
          // Evaluate only. Nothing is stored; the same formula through add_column without preview gives these values.
          const r = evalFormula(formula, ds); const v = r.values; const present = v.filter((e) => e != null);
          const pv = { name, formula, type: r.type, n: ds.nrow, missing: ds.nrow - present.length, exists: ds.names.includes(name), refs: r.refs || [],
            first: Array.from({ length: Math.min(8, ds.nrow) }, (_, i) => ({ row: i + 1, inputs: (r.refs || []).slice(0, 3).map((c) => ds.columns[c]?.[i] ?? null), value: v[i] ?? null })) };
          if (r.type === 'continuous') { if (present.length) { let lo = Infinity, hi = -Infinity, sum = 0; for (const e of present) { if (e < lo) lo = e; if (e > hi) hi = e; sum += e; } pv.min = lo; pv.max = hi; pv.mean = sum / present.length; } }
          else { const m = new Map(); for (const e of present) m.set(e, (m.get(e) || 0) + 1); const lv = [...m.entries()].sort((a, b) => b[1] - a[1]); pv.n_levels = lv.length; pv.levels = lv.slice(0, 12).map(([level, count]) => ({ level, count })); }
          const sum = r.type === 'continuous' ? (present.length ? `range ${fmtNum(pv.min)} to ${fmtNum(pv.max)}, mean ${fmtNum(pv.mean)}` : 'no values') : `${pv.n_levels} level(s): ${pv.levels.map((l) => `${l.level} (${l.count})`).join(', ')}${pv.n_levels > 12 ? ', …' : ''}`;
          return { content: [{ type: 'text', text: `Preview of '${name}' = ${formula} on ${ds.id} (nothing was changed): ${r.type}, ${pv.missing} of ${ds.nrow} values missing, ${sum}. First values: ${pv.first.map((f) => fmtCell(f.value)).join(', ')}.${pv.exists ? ` A column named '${name}' exists; adding needs replace: true.` : ''}` }], structuredContent: { dataset: ds.id, preview: pv } };
        }
        const exists = ds.names.includes(name);
        if (exists && !replace) throw new Error(`a column named '${name}' already exists; pass replace: true to overwrite it, or choose another name`);
        if (!exists && ds.names.length >= LIMITS.MAX_COLUMNS) throw new Error(`a table can have at most ${LIMITS.MAX_COLUMNS} columns`);
        const r = evalFormula(formula, ds);
        const m = setColumn(ds, name, r.values, r.type, { formula });
        api.touch(ds);
        api.log(`add_column ds=${ds.id} ${name} ${r.type} missing=${m.missing}`);
        const sample = ds.columns[name].slice(0, 5).map(fmtCell).join(', ');
        return answer(api, ds, `${exists ? 'Replaced' : 'Added'} column '${name}' (${r.type === 'continuous' ? 'continuous' : 'nominal'}) in ${ds.id}: ${formula}\n${m.missing} of ${ds.nrow} values are missing. First values: ${sample}.`, { column: m });
      } catch (e) { return failure('add_column', e); }
    });

    // ------------------------------------------------------------------------------------------ column_info
    server.registerTool('column_info', {
      title: 'Column info',
      description: 'Describe a column, or rename it, delete it, or set its modeling type (continuous or nominal), in place. With no change requested it returns the type, missing count, ' +
        'level count (nominal) or range and mean (continuous) and the formula if the column was computed. Setting a numeric column to nominal converts its values to text and declares the column nominal; every analysis, filter and saved document then treats it as a factor ' +
        'whose levels are the plain values (1, 2, 10). level_prefix adds a prefix to the labels if you want one. Setting a nominal column to continuous needs every present value to be a number. Renaming rewrites the formulas of other columns that refer to the column.',
      inputSchema: {
        dataset: DS,
        column: z.string().max(80).describe('Column name'),
        rename: z.string().min(1).max(80).optional().describe('New name'),
        type: z.enum(['continuous', 'nominal']).optional().describe('New modeling type'),
        delete: z.boolean().optional().describe('Delete the column'),
        level_prefix: z.string().max(40).optional().describe('Optional prefix for the text labels when a numeric column is set to nominal (default none: the declared type is honored without it)'),
      },
    }, async (args, extra) => {
      try {
        const ds = api.getDataset(args.dataset, api.ownerOf(extra));
        const col = args.column; needCols(ds, [col], 'column_info');
        const notes = [];
        if (args.delete) {
          if (args.rename || args.type) throw new Error('delete cannot be combined with rename or type');
          const dependents = ds.meta.filter((m) => m.formula && m.name !== col && formulaMentions(m.formula, col)).map((m) => m.name);
          dropColumn(ds, col); api.touch(ds);
          return answer(api, ds, `Deleted column '${col}' from ${ds.id}.${dependents.length ? ` Formula column(s) ${dependents.join(', ')} refer to it by name; their values are kept but the formulas can no longer be rerun.` : ''}`);
        }
        let cur = col;
        if (args.type) {
          const at = ds.names.indexOf(col); const meta = ds.meta[at]; const vals = ds.columns[col];
          if (args.type === meta.type) notes.push(`'${col}' is already ${meta.type}.`);
          else if (args.type === 'nominal') {
            let strs = vals.map((v) => (v == null ? null : String(v)));
            const prefix = args.level_prefix ?? '';
            const looksNumeric = api.StemleafR.stats.colType(strs) === 'continuous';
            if (looksNumeric && prefix) { strs = strs.map((v) => (v == null ? null : `${prefix}${v}`)); notes.push(`Values were converted to text and prefixed with "${prefix}" so the analyses treat '${col}' as a factor (they read plain "1", "2" as numbers).`); }
            else if (looksNumeric) notes.push(`Values were converted to text and '${col}' is declared nominal: the analyses treat it as a factor with its plain values as levels.`);
            else notes.push('Values were converted to text.');
            setColumn(ds, col, strs, 'nominal');
          } else {
            const bad = []; const nums = vals.map((v) => { if (v == null) return null; const s = String(v).trim().replace(/,/g, ''); if (NUM_TEXT.test(s)) return Number(s); bad.push(v); return null; });
            if (bad.length) throw new Error(`cannot make '${col}' continuous: ${bad.length} value(s) are not numbers (for example ${uniq(bad).slice(0, 5).map((b) => `"${b}"`).join(', ')})`);
            setColumn(ds, col, nums, 'continuous'); notes.push('Values were converted to numbers.');
          }
        }
        if (args.rename && args.rename !== col) {
          renameColumn(ds, col, args.rename); cur = args.rename; notes.push(`Renamed '${col}' to '${args.rename}'.`);
          // Other columns' formulas refer to the old name; rewrite them so they still name this column.
          const changed = [];
          ds.meta.forEach((m, k) => { if (!m.formula || m.name === args.rename) return; const r = renameInFormula(m.formula, col, args.rename); if (r.count) { ds.meta[k] = { ...m, formula: r.text }; changed.push(m.name); } });
          if (changed.length) notes.push(`Rewrote the formula of ${changed.map((c) => `'${c}'`).join(', ')} to use the new name.`);
        }
        api.touch(ds);
        const m = ds.meta[ds.names.indexOf(cur)]; const v = ds.columns[cur];
        let info;
        if (m.type === 'continuous') { const x = v.filter((e) => e != null); info = x.length ? `range ${fmtNum(Math.min(...x))} to ${fmtNum(Math.max(...x))}, mean ${fmtNum(x.reduce((a, b) => a + b, 0) / x.length)}` : 'no values'; }
        else { const lv = new Set(v.filter((e) => e != null)); info = `${lv.size} level(s)${lv.size <= 8 ? ': ' + [...lv].join(', ') : ''}`; }
        const head = `Column '${cur}' in ${ds.id}: ${m.type}, ${ds.nrow - m.missing} present and ${m.missing} missing values, ${info}${m.formula ? `; formula: ${m.formula}` : ''}.${notes.length ? ' ' + notes.join(' ') : ''}`;
        return answer(api, ds, head, { column: m });
      } catch (e) { return failure('column_info', e); }
    });

    // ------------------------------------------------------------------------------------------ stack
    server.registerTool('stack', {
      title: 'Stack (wide to long)',
      description: 'Stack several columns into one: every row becomes one row per stacked column, with a label column holding the original column name and a data column holding the value. ' +
        'Returns a new table. The other columns (all by default) are repeated on each row. If every stacked column is continuous the data column is continuous, otherwise values become text. ' +
        'Hidden, color, marker, label and excluded states follow their source row.',
      inputSchema: {
        dataset: DS,
        columns: z.array(z.string().max(80)).min(2).max(MAX_COLUMNS).describe('Columns to stack (two or more)'),
        id_columns: z.array(z.string().max(80)).max(MAX_COLUMNS).optional().describe('Columns to repeat on each row (default: every column not stacked)'),
        names_to: z.string().max(80).optional().describe('Name of the label column (default "Label")'),
        values_to: z.string().max(80).optional().describe('Name of the data column (default "Data")'),
        drop_missing: z.boolean().optional().describe('Leave out rows whose stacked value is missing (default false)'),
        name: NAME,
      },
    }, async (args, extra) => {
      try {
        const owner = api.ownerOf(extra); const src = api.getDataset(args.dataset, owner);
        const cols = uniq(args.columns); if (cols.length < 2) throw new Error('give two or more different columns to stack');
        needCols(src, cols, 'stack');
        const ids = args.id_columns ? uniq(args.id_columns) : src.names.filter((c) => !cols.includes(c)); needCols(src, ids, 'stack');
        const clash = ids.filter((c) => cols.includes(c)); if (clash.length) throw new Error(`'${clash[0]}' cannot be both stacked and repeated`);
        const labelName = args.names_to ?? 'Label', valueName = args.values_to ?? 'Data';
        if (labelName === valueName) throw new Error('names_to and values_to must differ');
        for (const nm of [labelName, valueName]) if (ids.includes(nm)) throw new Error(`'${nm}' is already a column that is repeated; choose a different names_to / values_to`);
        if (src.nrow * cols.length > MAX_ROWS) throw new Error(`stacking ${cols.length} columns of ${src.nrow} rows would give more than ${MAX_ROWS} rows`);
        checkShape(src.nrow * cols.length, ids.length + 2, 'the stacked table');
        const allNum = cols.every((c) => typeOf(src, c) === 'continuous');
        const out = {}; for (const c of ids) out[c] = []; out[labelName] = []; out[valueName] = []; const rows = [];
        for (let i = 0; i < src.nrow; i++) for (const c of cols) {
          const v = src.columns[c][i]; if (args.drop_missing && v == null) continue;
          for (const id of ids) out[id].push(src.columns[id][i]);
          out[labelName].push(c); out[valueName].push(allNum ? v : asText(v)); rows.push(i);
        }
        if (!rows.length) throw new Error('every stacked value is missing; nothing to stack');
        checkShape(rows.length, ids.length + 2, 'the stacked table');
        const types = { ...Object.fromEntries(ids.map((c) => [c, typeOf(src, c)])), [labelName]: 'nominal', [valueName]: allNum ? 'continuous' : 'nominal' };
        const ds = createFromColumns([...ids, labelName, valueName], out, args.name ?? `${src.name} stacked`, owner, { types, carry: { src, rows }, derived_from: { dataset: src.id, op: 'stack' } });
        api.log(`stack ${src.id} -> ${ds.id} rows=${ds.nrow}`);
        return answer(api, ds, `Stacked ${cols.length} columns (${cols.join(', ')}) of ${src.id} into ${ds.id}: label column '${labelName}', data column '${valueName}'. ${src.nrow} rows became ${ds.nrow}.`, { from: src.id });
      } catch (e) { return failure('stack', e); }
    });

    // ------------------------------------------------------------------------------------------ split
    server.registerTool('split', {
      title: 'Split (long to wide)',
      description: 'Spread a long table into a wide one (the inverse of stack): the levels of the `by` column become new columns holding the `split` column\'s values, and rows that share the same id columns are merged into one. ' +
        'Returns a new table. id_columns default to every column that is not split or by. New columns are named by the level (with several split columns, "<column> <level>"), in order of first appearance; combinations that do not occur are missing. ' +
        'Two rows with the same ids and the same level are an error (summarize or sort first). Rows whose `by` value is missing are left out.',
      inputSchema: {
        dataset: DS,
        split: z.union([z.string().max(80), z.array(z.string().max(80)).min(1).max(50)]).describe('Column (or columns) whose values are spread into new columns'),
        by: z.string().max(80).describe('Column whose levels name the new columns'),
        id_columns: z.array(z.string().max(80)).max(MAX_COLUMNS).optional().describe('Columns that identify a row of the result (default: every column not split or by)'),
        name: NAME,
      },
    }, async (args, extra) => {
      try {
        const owner = api.ownerOf(extra); const src = api.getDataset(args.dataset, owner);
        const sp = uniq([].concat(args.split)); needCols(src, [...sp, args.by], 'split');
        if (sp.includes(args.by)) throw new Error('the by column cannot also be split');
        const ids = args.id_columns ? uniq(args.id_columns) : src.names.filter((c) => !sp.includes(c) && c !== args.by); needCols(src, ids, 'split');
        if (ids.some((c) => sp.includes(c) || c === args.by)) throw new Error('id_columns cannot include the split or by columns');
        const groups = new Map(); const levels = []; const levelSet = new Map(); const first = []; const cell = []; let skipped = 0;
        for (let i = 0; i < src.nrow; i++) {
          const lv = src.columns[args.by][i]; if (lv == null) { skipped++; continue; }
          const L = String(lv); if (!levelSet.has(L)) { levelSet.set(L, levels.length); levels.push(L); if (ids.length + levels.length * sp.length > MAX_COLUMNS) throw new Error(`'${args.by}' has more than ${Math.floor((MAX_COLUMNS - ids.length) / sp.length)} distinct values, which would give more than ${MAX_COLUMNS} columns (the limit); split by a column with fewer levels`); }
          const key = keyOf(ids.map((c) => src.columns[c][i])); let g = groups.get(key);
          if (g === undefined) { g = first.length; groups.set(key, g); first.push(i); cell.push(new Map()); }
          if (cell[g].has(L)) throw new Error(`rows ${cell[g].get(L) + 1} and ${i + 1} have the same id columns and the same '${args.by}' (${L}); add id columns that tell them apart or summarize first`);
          cell[g].set(L, i);
        }
        if (!first.length) throw new Error(`'${args.by}' has no values; nothing to split`);
        const newNames = []; const spec = [];
        for (const c of sp) for (const L of levels) { newNames.push(sp.length === 1 ? L : `${c} ${L}`); spec.push([c, L]); }
        if (ids.length + newNames.length > MAX_COLUMNS) throw new Error(`the result would have ${ids.length + newNames.length} columns; the limit is ${MAX_COLUMNS}`);
        checkShape(first.length, ids.length + newNames.length, 'the split table');
        const taken = newNames.find((nm) => ids.includes(nm)); if (taken) throw new Error(`a new column '${taken}' has the same name as an id column; rename one with column_info`);
        const out = {}; for (const c of ids) out[c] = first.map((i) => src.columns[c][i]);
        const types = Object.fromEntries(ids.map((c) => [c, typeOf(src, c)]));
        newNames.forEach((nm, k) => { const [c, L] = spec[k]; out[nm] = cell.map((m) => (m.has(L) ? src.columns[c][m.get(L)] : null)); types[nm] = typeOf(src, c); });
        const ds = createFromColumns([...ids, ...newNames], out, args.name ?? `${src.name} split`, owner, { types, carry: { src, rows: first }, derived_from: { dataset: src.id, op: 'split' } });
        api.log(`split ${src.id} -> ${ds.id} rows=${ds.nrow} cols=${ds.names.length}`);
        return answer(api, ds, `Split ${sp.join(', ')} of ${src.id} by '${args.by}' into ${ds.id}: ${levels.length} level(s) gave ${newNames.length} new column(s); ${src.nrow - skipped} rows became ${ds.nrow}.${skipped ? ` ${skipped} row(s) with a missing '${args.by}' were left out.` : ''}`, { from: src.id });
      } catch (e) { return failure('split', e); }
    });

    // ------------------------------------------------------------------------------------------ join
    server.registerTool('join', {
      title: 'Join tables',
      description: 'Join two loaded tables on one or more key columns: inner (matching rows only, the default), left (every row of the first table), right, or full. Returns a new table with all columns of ' +
        'the first table followed by the other columns of the second; a second-table column whose name already exists gets the suffix (default " (right)"). Rows with a missing key never match. Keys are compared as exact values; ' +
        'both key columns must have the same modeling type. Row order follows the first table (several matches in the second table\'s order), then unmatched rows of the second table. States of the first table\'s rows carry over.',
      inputSchema: {
        dataset: DS.describe('First (left) dataset id'),
        right: DS.describe('Second (right) dataset id'),
        by: z.union([z.string().max(80), z.array(z.string().max(80)).min(1).max(10)]).describe('Key column(s) in the first table'),
        right_by: z.union([z.string().max(80), z.array(z.string().max(80)).min(1).max(10)]).optional().describe('Key column(s) in the second table when the names differ (same order as by)'),
        type: z.enum(['inner', 'left', 'right', 'full']).optional().describe('Which rows to keep (default inner)'),
        suffix: z.string().max(40).optional().describe('Added to second-table columns whose names clash (default " (right)")'),
        name: NAME,
      },
    }, async (args, extra) => {
      try {
        const owner = api.ownerOf(extra); const L = api.getDataset(args.dataset, owner), R = api.getDataset(args.right, owner);
        const by = [].concat(args.by), rby = args.right_by ? [].concat(args.right_by) : by;
        if (by.length !== rby.length) throw new Error('by and right_by must have the same number of columns');
        needCols(L, by, 'join (first table)'); needCols(R, rby, 'join (second table)');
        by.forEach((c, k) => { if (typeOf(L, c) !== typeOf(R, rby[k])) throw new Error(`key '${c}' is ${typeOf(L, c)} in the first table but '${rby[k]}' is ${typeOf(R, rby[k])} in the second; make them match with column_info`); });
        const type = args.type ?? 'inner', suffix = args.suffix ?? ' (right)';
        const rcols = R.names.filter((c) => !rby.includes(c));
        const rnames = rcols.map((c) => (L.names.includes(c) ? `${c}${suffix}` : c));
        if (new Set([...L.names, ...rnames]).size !== L.names.length + rnames.length) throw new Error('column names still clash after adding the suffix; pass a different suffix');
        const index = new Map(); const hasMissingKey = (t, cs, i) => cs.some((c) => t.columns[c][i] == null);
        for (let i = 0; i < R.nrow; i++) { if (hasMissingKey(R, rby, i)) continue; const k = keyOf(rby.map((c) => R.columns[c][i])); const l = index.get(k); if (l) l.push(i); else index.set(k, [i]); }
        const pairs = []; const usedRight = new Set();
        for (let i = 0; i < L.nrow; i++) {
          const m = hasMissingKey(L, by, i) ? null : index.get(keyOf(by.map((c) => L.columns[c][i])));
          if (m) { for (const j of m) { pairs.push([i, j]); usedRight.add(j); if (pairs.length > MAX_ROWS) throw new Error(`the join would have more than ${MAX_ROWS} rows (a key value that repeats in both tables multiplies their rows; summarize one table first, or join on more columns)`); } }
          else if (type === 'left' || type === 'full') pairs.push([i, null]);
        }
        if (type === 'right' || type === 'full') for (let j = 0; j < R.nrow; j++) if (!usedRight.has(j)) pairs.push([null, j]);
        if (pairs.length > MAX_ROWS) throw new Error(`the join would have more than ${MAX_ROWS} rows`);
        checkShape(pairs.length, L.names.length + rnames.length, 'the join');
        if (!pairs.length) throw new Error('no rows to keep: no key values match (check the key columns, or use a left or full join)');
        const out = {}; const types = {};
        for (const c of L.names) {
          const k = by.indexOf(c);
          out[c] = pairs.map(([i, j]) => (i != null ? L.columns[c][i] : k >= 0 ? R.columns[rby[k]][j] : null)); types[c] = typeOf(L, c);
        }
        rcols.forEach((c, k) => { out[rnames[k]] = pairs.map(([, j]) => (j == null ? null : R.columns[c][j])); types[rnames[k]] = typeOf(R, c); });
        const formulas = Object.fromEntries(L.meta.filter((m) => m.formula).map((m) => [m.name, m.formula]));
        const ds = createFromColumns([...L.names, ...rnames], out, args.name ?? `${L.name} + ${R.name}`, owner, { types, formulas, carry: { src: L, rows: pairs.map(([i]) => i) }, derived_from: { dataset: L.id, right: R.id, op: 'join' } });
        const matched = pairs.filter(([i, j]) => i != null && j != null).length;
        api.log(`join ${L.id} + ${R.id} ${type} -> ${ds.id} rows=${ds.nrow}`);
        return answer(api, ds, `${type[0].toUpperCase()}${type.slice(1)} join of ${L.id} (${L.nrow} rows) and ${R.id} (${R.nrow} rows) on ${by.join(', ')}${by.join() === rby.join() ? '' : ` = ${rby.join(', ')}`} gave ${ds.id}: ${ds.nrow} rows, ${matched} matched.`, { from: L.id, right: R.id, matched });
      } catch (e) { return failure('join', e); }
    });

    // ------------------------------------------------------------------------------------------ concatenate
    server.registerTool('concatenate', {
      title: 'Concatenate tables',
      description: 'Append the rows of two or more loaded tables. Columns are matched by exact name; a column missing from a table is missing for its rows. If a column is continuous in every table it stays continuous, ' +
        'otherwise its values become text. Adds a source column holding each row\'s table name (source_column "" leaves it out). Returns a new table; row states are not carried.',
      inputSchema: {
        datasets: z.array(DS).min(2).max(20).describe('Dataset ids, in the order to append'),
        source_column: z.string().max(80).optional().describe('Name of the column that records the source table (default "Source Table"; "" for none)'),
        name: NAME,
      },
    }, async (args, extra) => {
      try {
        const owner = api.ownerOf(extra); const parts = args.datasets.map((id) => api.getDataset(id, owner));
        const names = uniq(parts.flatMap((d) => d.names));
        const srcName = args.source_column ?? 'Source Table';
        if (srcName && names.includes(srcName)) throw new Error(`'${srcName}' is already a column; pass a different source_column`);
        if (names.length + (srcName ? 1 : 0) > MAX_COLUMNS) throw new Error(`the result would have more than ${MAX_COLUMNS} columns`);
        const total = parts.reduce((a, d) => a + d.nrow, 0); if (total > MAX_ROWS) throw new Error(`the result would have ${total} rows; the limit is ${MAX_ROWS}`);
        checkShape(total, names.length + (srcName ? 1 : 0), 'the concatenated table');
        const types = {}, out = {};
        for (const c of names) {
          const ts = parts.filter((d) => d.names.includes(c)).map((d) => typeOf(d, c)); types[c] = ts.every((t) => t === 'continuous') ? 'continuous' : 'nominal';
          out[c] = parts.flatMap((d) => (d.names.includes(c) ? d.columns[c].map((v) => (types[c] === 'nominal' ? asText(v) : v)) : Array(d.nrow).fill(null)));
        }
        const labels = parts.map((d, k) => (parts.filter((e) => e.name === d.name).length > 1 ? `${d.name} (${d.id})` : d.name));
        const outNames = [...names];
        if (srcName) { outNames.push(srcName); out[srcName] = parts.flatMap((d, k) => Array(d.nrow).fill(labels[k])); types[srcName] = 'nominal'; }
        const mixed = names.filter((c) => types[c] === 'nominal' && parts.some((d) => d.names.includes(c) && typeOf(d, c) === 'continuous'));
        const ds = createFromColumns(outNames, out, args.name ?? `${parts.map((d) => d.name).join(' + ')}`.slice(0, 80), owner, { types, derived_from: { datasets: parts.map((d) => d.id), op: 'concatenate' } });
        api.log(`concatenate ${parts.map((d) => d.id).join('+')} -> ${ds.id} rows=${ds.nrow}`);
        return answer(api, ds, `Concatenated ${parts.map((d) => `${d.id} (${d.nrow})`).join(', ')} into ${ds.id}: ${ds.nrow} rows, ${names.length} columns${srcName ? `, source in '${srcName}'` : ''}.${mixed.length ? ` Column(s) ${mixed.join(', ')} were numbers in some tables and text in others, so they are nominal.` : ''}`, { from: parts.map((d) => d.id) });
      } catch (e) { return failure('concatenate', e); }
    });

    // ------------------------------------------------------------------------------------------ sort
    server.registerTool('sort', {
      title: 'Sort table',
      description: 'A new table with the rows sorted by one or more columns. Stable; missing values go last in either direction; text sorts case-insensitively. ' +
        'Hidden, color, marker, label and excluded states and named subsets travel with their rows. Computed columns keep their formulas.',
      inputSchema: {
        dataset: DS,
        by: z.array(z.union([z.string().max(80), z.object({ column: z.string().max(80), descending: z.boolean().optional() })])).min(1).max(10).describe('Columns to sort by, most significant first (names, or {column, descending})'),
        descending: z.boolean().optional().describe('Default direction for columns given as plain names (default ascending)'),
        name: NAME,
      },
    }, async (args, extra) => {
      try {
        const owner = api.ownerOf(extra); const src = api.getDataset(args.dataset, owner);
        const keys = args.by.map((b) => (typeof b === 'string' ? { column: b, descending: !!args.descending } : { column: b.column, descending: b.descending ?? !!args.descending }));
        needCols(src, keys.map((k) => k.column), 'sort');
        const order = Array.from({ length: src.nrow }, (_, i) => i);
        order.sort((a, b) => {
          for (const k of keys) {
            const x = src.columns[k.column][a], y = src.columns[k.column][b];
            if (x == null || y == null) { if (x == null && y == null) continue; return x == null ? 1 : -1; }
            const c = cmpValues(x, y); if (c) return k.descending ? -c : c;
          }
          return a - b;
        });
        const columns = {}; for (const c of src.names) columns[c] = order.map((i) => src.columns[c][i]);
        const types = Object.fromEntries(src.meta.map((m) => [m.name, m.type])); const formulas = Object.fromEntries(src.meta.filter((m) => m.formula).map((m) => [m.name, m.formula]));
        const ds = createFromColumns(src.names, columns, args.name ?? `${src.name} sorted`, owner, { types, formulas, carry: { src, rows: order }, derived_from: { dataset: src.id, op: 'sort' } });
        api.log(`sort ${src.id} -> ${ds.id}`);
        return answer(api, ds, `Sorted ${src.id} by ${keys.map((k) => `${k.column}${k.descending ? ' (descending)' : ''}`).join(', ')} into ${ds.id}.`, { from: src.id });
      } catch (e) { return failure('sort', e); }
    });

    // ------------------------------------------------------------------------------------------ summary
    server.registerTool('summary', {
      title: 'Summary table',
      description: 'A summary table of statistics by groups. One row per combination of the `by` columns (one row overall without `by`; a missing group value is its own last group), with "N Rows" and, for every analysis column and statistic, ' +
        'a column such as "Mean(height)". Statistics: n (non-missing count), mean, sd (n-1), sem (sd/sqrt(n)), cv (100*sd/|mean|, in percent), min, max, median, sum, n_missing; default n, mean, sd. ' +
        'Statistics are missing where there are too few values (sd needs two). Excluded rows are left out, and an optional filter narrows the rows. Returns a new table; numeric statistics need continuous columns (nominal columns allow n and n_missing).',
      inputSchema: {
        dataset: DS,
        columns: z.array(z.string().max(80)).max(100).optional().describe('Analysis columns (default: every continuous column that is not in by)'),
        by: z.array(z.string().max(80)).max(6).optional().describe('Grouping columns'),
        statistics: z.array(z.enum(STAT_NAMES)).max(10).optional().describe('Statistics to compute (default n, mean, sd)'),
        filter: api.FILTER_SCHEMA,
        name: NAME,
      },
    }, async (args, extra) => {
      try {
        const owner = api.ownerOf(extra); const full = api.getDataset(args.dataset, owner); const src = api.applyFilter(full, args.filter);
        const by = uniq(args.by ?? []); needCols(full, by, 'summary');
        const stats = uniq(args.statistics?.length ? args.statistics : ['n', 'mean', 'sd']);
        const cols = args.columns ? uniq(args.columns) : full.meta.filter((m) => m.type === 'continuous' && !by.includes(m.name)).map((m) => m.name);
        needCols(full, cols, 'summary');
        if (!cols.length) throw new Error('no analysis columns: name them in columns, or the table has no continuous columns outside by');
        for (const c of cols) if (by.includes(c)) throw new Error(`'${c}' cannot be both a grouping and an analysis column`);
        const numericStats = stats.filter((s) => s !== 'n' && s !== 'n_missing');
        for (const c of cols) if (typeOf(full, c) !== 'continuous' && numericStats.length) throw new Error(`'${c}' is nominal; ${numericStats.join(', ')} need continuous columns (only n and n_missing work on a nominal column)`);
        const groups = new Map();
        for (let i = 0; i < src.nrow; i++) { const k = keyOf(by.map((c) => src.columns[c][i])); let g = groups.get(k); if (!g) groups.set(k, g = { first: i, rows: [] }); g.rows.push(i); }
        const list = [...groups.values()];
        list.sort((a, b) => {
          for (const c of by) { const x = src.columns[c][a.first], y = src.columns[c][b.first]; if (x == null || y == null) { if (x == null && y == null) continue; return x == null ? 1 : -1; } const r = cmpValues(x, y); if (r) return r; }
          return 0;
        });
        if (!list.length) throw new Error('no rows to summarize (every row is excluded or filtered out)');
        if (by.length + 1 + cols.length * stats.length > MAX_COLUMNS) throw new Error(`the summary would have ${by.length + 1 + cols.length * stats.length} columns; the limit is ${MAX_COLUMNS} (name fewer columns or statistics)`);
        checkShape(list.length, by.length + 1 + cols.length * stats.length, 'the summary');
        const out = {}, types = {}; const names = [];
        for (const c of by) { names.push(c); out[c] = list.map((g) => src.columns[c][g.first]); types[c] = typeOf(full, c); }
        names.push('N Rows'); out['N Rows'] = list.map((g) => g.rows.length); types['N Rows'] = 'continuous';
        for (const c of cols) for (const s of stats) {
          const nm = s === 'n_missing' ? `N Missing(${c})` : `${STATS[s].label}(${c})`;
          if (names.includes(nm)) throw new Error(`the result column '${nm}' would appear twice`);
          names.push(nm); types[nm] = 'continuous';
          out[nm] = list.map((g) => {
            const raw = g.rows.map((i) => src.columns[c][i]); if (s === 'n_missing') return raw.filter((v) => v == null).length;
            const v = raw.filter((e) => e != null); return s === 'n' ? v.length : STATS[s].f(v);
          });
        }
        const ds = createFromColumns(names, out, args.name ?? `${full.name} summary`, owner, { types, derived_from: { dataset: full.id, op: 'summary' } });
        api.log(`summary ${full.id} -> ${ds.id} groups=${ds.nrow}`);
        return answer(api, ds, `Summary of ${cols.join(', ')} (${stats.join(', ')}) by ${by.length ? by.join(', ') : '(no grouping)'} from ${full.id}: ${ds.nrow} group(s) over ${src.nrow} rows${src.nrow < full.nrow ? ` (${full.nrow - src.nrow} excluded or filtered out)` : ''}.`, { from: full.id, groups: ds.nrow });
      } catch (e) { return failure('summary', e); }
    });
  },

  async checks(call, ctx) {
    const { readFileSync } = await import('node:fs');
    const R = []; const ok = (label, cond, detail = '') => R.push({ label, ok: !!cond, detail: cond ? '' : String(detail).slice(0, 300) });
    const sc = (r) => r?.structuredContent ?? {};
    const txt = (r) => r?.content?.[0]?.text ?? '';
    const studentsCsv = readFileSync(new URL('../testdata/class_demo.csv', import.meta.url), 'utf8').replace(/\r/g, '');
    const lines = studentsCsv.trim().split('\n'); const header = lines[0].split(','); const body = lines.slice(1).map((l) => l.split(','));
    const col = (n) => body.map((r) => r[header.indexOf(n)]);
    const num = (n) => col(n).map(Number);
    const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
    const near = (a, b, tol = 1e-9) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));
    const load = async (content, name) => sc(await call('load_table', { content, name })).id;
    const splitCsv = (l) => { const out = []; let f = '', q = false; for (let i = 0; i < l.length; i++) { const c = l[i]; if (q) { if (c === '"') { if (l[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; } else if (c === '"') q = true; else if (c === ',') { out.push(f); f = ''; } else f += c; } out.push(f); return out; };
    const csvOf = async (id) => { const r = await call('export_table', { dataset: id, format: 'csv', save: false }); const t = sc(r).files?.[0]?.text ?? ''; const ls = t.replace(/\r/g, '').trim().split('\n'); return { header: splitCsv(ls[0]), rows: ls.slice(1).map(splitCsv) }; };
    const cell = (t, name, i) => t.rows[i][t.header.indexOf(name)];

    const st = await load(studentsCsv, 'students (tables checks)');
    const withExtra = await call('add_column', { dataset: st, name: 'bmi', formula: 'weight / height ^ 2 * 703' });
    ok('add_column adds a continuous formula column, answers like load_table (shape, preview, suggestions)', sc(withExtra).columns?.length === 6 && sc(withExtra).columns.find((c) => c.name === 'bmi')?.type === 'continuous' && /First 5 rows/.test(txt(withExtra)) && /Suggested next/.test(txt(withExtra)) && sc(withExtra).suggestions?.length > 0, txt(withExtra));
    const t1 = await csvOf(st);
    const h = num('height'), w = num('weight');
    ok('add_column values match the arithmetic', t1.rows.every((r, i) => near(Number(cell(t1, 'bmi', i)), (w[i] / (h[i] * h[i])) * 703, 1e-9)), `${cell(t1, 'bmi', 0)} vs ${(w[0] / (h[0] * h[0])) * 703}`);
    ok('the formula is kept in the column meta', sc(withExtra).columns.find((c) => c.name === 'bmi')?.formula === 'weight / height ^ 2 * 703' && sc(await call('list_datasets', {})).datasets.find((d) => d.id === st)?.columns.find((c) => c.name === 'bmi')?.formula === 'weight / height ^ 2 * 703');
    const nom = await call('add_column', { dataset: st, name: 'band', formula: 'if(age >= 14, "teen", "young")' });
    ok('a text formula gives a nominal column', sc(nom).columns.find((c) => c.name === 'band')?.type === 'nominal', txt(nom));
    const dup = await call('add_column', { dataset: st, name: 'band', formula: '1' });
    ok('an existing name is refused without replace', dup.isError === true && /replace: true/.test(txt(dup)), txt(dup));
    const rep = await call('add_column', { dataset: st, name: 'band', formula: 'cut(age, 13, 15)', replace: true });
    ok('replace overwrites in place and keeps the column count', !rep.isError && sc(rep).columns.length === 7 && sc(rep).columns.findIndex((c) => c.name === 'band') === 6, txt(rep));
    const bad = await call('add_column', { dataset: st, name: 'oops', formula: 'height +* 2' });
    ok('a formula error names the position and shows a caret', bad.isError === true && /character 9/.test(txt(bad)) && /\^/.test(txt(bad)) && sc(bad).position === 9, txt(bad));
    const unk = await call('add_column', { dataset: st, name: 'oops', formula: 'log(hieght)' });
    ok('an unknown column suggests the nearest name', unk.isError === true && /did you mean 'height'/.test(txt(unk)), txt(unk));
    const nofn = await call('add_column', { dataset: st, name: 'oops', formula: 'eval("1")' });
    ok('code is not evaluated: unknown function', nofn.isError === true && /unknown function 'eval'/.test(txt(nofn)), txt(nofn));
    const gm = await call('add_column', { dataset: st, name: 'sex_mean_h', formula: 'group_mean(height, sex)' });
    const t2 = await csvOf(st); const sx = col('sex');
    const mf = mean(h.filter((_, i) => sx[i] === 'F')), mm = mean(h.filter((_, i) => sx[i] === 'M'));
    ok('group_mean by a nominal column', !gm.isError && t2.rows.every((r, i) => near(Number(cell(t2, 'sex_mean_h', i)), sx[i] === 'F' ? mf : mm)), txt(gm));
    await call('add_column', { dataset: st, name: 'z_h', formula: 'zscore(height)' });
    const t3 = await csvOf(st); const zs = t3.rows.map((_, i) => Number(cell(t3, 'z_h', i)));
    const sdz = Math.sqrt(zs.reduce((a, b) => a + (b - mean(zs)) ** 2, 0) / (zs.length - 1));
    ok('zscore has mean 0 and sd 1', near(mean(zs), 0, 1e-9) && near(sdz, 1, 1e-9), `${mean(zs)} ${sdz}`);
    await call('add_column', { dataset: st, name: 'prev', formula: 'lag(height)' }); await call('add_column', { dataset: st, name: 'run', formula: 'cumsum(row())' });
    const t4 = await csvOf(st);
    ok('lag leaves the first row missing and shifts the rest; cumsum(row()) is triangular', cell(t4, 'prev', 0) === '' && near(Number(cell(t4, 'prev', 5)), h[4]) && Number(cell(t4, 'run', 9)) === 55, `${cell(t4, 'prev', 0)} ${cell(t4, 'run', 9)}`);
    await call('add_column', { dataset: st, name: 'nul', formula: 'height / 0' }); await call('add_column', { dataset: st, name: 'fill', formula: 'coalesce(nul, height - 60, 0)' });
    await call('add_column', { dataset: st, name: 'logz', formula: 'log(age - age)' });
    const tm = await csvOf(st);
    ok('missing values propagate as null (x / 0, log(0)); coalesce fills them', cell(tm, 'nul', 0) === '' && cell(tm, 'logz', 3) === '' && near(Number(cell(tm, 'fill', 0)), h[0] - 60));

    // column_info
    const ci = await call('column_info', { dataset: st, column: 'age' });
    ok('column_info describes a column (type, missing, range)', !ci.isError && /continuous/.test(txt(ci)) && /range \d+ to/.test(txt(ci)), txt(ci));
    const rn = await call('column_info', { dataset: st, column: 'z_h', rename: 'height_z' });
    const useRenamed = await call('add_column', { dataset: st, name: 'z2', formula: 'height_z * 2' });
    ok('column_info renames a column and formulas can use the new name', !rn.isError && sc(rn).columns.some((c) => c.name === 'height_z') && !sc(rn).columns.some((c) => c.name === 'z_h') && !useRenamed.isError, txt(rn) + txt(useRenamed));
    const setNom = await call('column_info', { dataset: st, column: 'age', type: 'nominal' });
    const t5 = await csvOf(st);
    const afterNom = await call('fit_y_by_x', { dataset: st, y: 'height', x: 'age', filename: 'chk_nominal_age' });
    ok('a numeric column set to nominal is a real factor downstream (text labels; Y by X runs it as a one-way analysis)', !setNom.isError && sc(setNom).columns.find((c) => c.name === 'age')?.type === 'nominal' && /^\d+$/.test(cell(t5, 'age', 0)) && /one-?way|anova/i.test(JSON.stringify(sc(afterNom)).slice(0, 4000)), txt(setNom) + ' ' + JSON.stringify(sc(afterNom)).slice(0, 200));
    const back = await call('column_info', { dataset: st, column: 'age', type: 'continuous' });
    ok('a numeric column declared nominal goes back to continuous with its values intact', !back.isError && sc(back).columns.find((c) => c.name === 'age')?.type === 'continuous', txt(back).slice(0, 200));
    const backText = await call('column_info', { dataset: st, column: 'sex', type: 'continuous' });
    ok('a nominal column with non-numeric text cannot become continuous', backText.isError === true && /not numbers/.test(txt(backText)), txt(backText).slice(0, 200));
    const sexNum = await call('column_info', { dataset: st, column: 'sex', type: 'continuous' });
    ok('type continuous on text with letters is refused with examples', sexNum.isError === true && /"F"|"M"/.test(txt(sexNum)), txt(sexNum));
    const del = await call('column_info', { dataset: st, column: 'z2', delete: true });
    ok('column_info deletes a column', !del.isError && !sc(del).columns.some((c) => c.name === 'z2'), txt(del));
    const nodel = await call('column_info', { dataset: st, column: 'nope', delete: true });
    ok('column_info names the columns when one is unknown', nodel.isError === true && /unknown column 'nope'/.test(txt(nodel)), txt(nodel));

    // add_column on a wide (expression-sized) table: the limit is the table limit, not the 500 of the reshaping tools
    {
      const wide = 600; const hdr = ['id', ...Array.from({ length: wide }, (_, i) => 'g' + i)];
      const rowsW = Array.from({ length: 4 }, (_, r) => ['s' + r, ...Array.from({ length: wide }, (_, i) => ((r + 1) * (i + 1)) % 17)]);
      const wid = await load([hdr.join(','), ...rowsW.map((r) => r.join(','))].join('\n'), 'wide 600 columns (add_column check)');
      const wr = await call('add_column', { dataset: wid, name: 'g_sum', formula: 'g0 + g1' });
      ok('add_column works on a 600-column table (the limit is the table limit of 30,000, not 500)', !wr.isError && sc(wr).columns?.length === wide + 2 && sc(wr).columns.some((c) => c.name === 'g_sum'), txt(wr));
    }

    // stack / split round trip
    const stc = await load(studentsCsv, 'students (stack checks)');
    const stk = await call('stack', { dataset: stc, columns: ['height', 'weight'] });
    const ts = await csvOf(sc(stk).id);
    ok('stack makes a new table: 96 rows, label and data columns, ids repeated, source untouched', !stk.isError && sc(stk).id !== stc && sc(stk).nrow === 96 && ts.header.join() === 'id,age,sex,Label,Data' && cell(ts, 'Label', 0) === 'height' && cell(ts, 'Label', 1) === 'weight' && near(Number(cell(ts, 'Data', 1)), w[0]) && sc(await call('list_datasets', {})).datasets.find((d) => d.id === stc).nrow === 48, txt(stk));
    ok('stack answers with preview and suggestions', /First 5 rows/.test(txt(stk)) && sc(stk).suggestions.length > 0);
    const spl = await call('split', { dataset: sc(stk).id, split: 'Data', by: 'Label' });
    const tsp = await csvOf(sc(spl).id); const orig = await csvOf(stc);
    ok('split after stack gives back the original table (48 rows, same columns, same values)', !spl.isError && sc(spl).nrow === 48 && tsp.header.join() === orig.header.join() && JSON.stringify(tsp.rows) === JSON.stringify(orig.rows), txt(spl) + tsp.header.join());
    const dupSplit = await call('split', { dataset: sc(stk).id, split: 'Data', by: 'Label', id_columns: ['sex'] });
    ok('split refuses ids that do not tell rows apart, naming the rows', dupSplit.isError === true && /same id columns/.test(txt(dupSplit)), txt(dupSplit));
    const oneCol = await call('stack', { dataset: stc, columns: ['height'] });
    ok('stack needs two columns', oneCol.isError === true, txt(oneCol));

    // join
    const colsCsv = (names) => [names.join(','), ...body.map((r) => names.map((n) => r[header.indexOf(n)]).join(','))].join('\n');
    const A = await load(colsCsv(['id', 'age', 'sex']), 'A'), B = await load(colsCsv(['id', 'height', 'weight']), 'B');
    const jn = await call('join', { dataset: A, right: B, by: 'id' });
    const tj = await csvOf(sc(jn).id);
    ok('join of two column halves reproduces the original table', !jn.isError && sc(jn).nrow === 48 && JSON.stringify(tj) === JSON.stringify(orig), txt(jn) + tj.header.join());
    // the second table: pupils 25 to 48 plus five ids the first table does not have
    const Bx = await load(['id,height,weight', ...body.slice(24).map((r) => [r[0], r[3], r[4]].join(',')), ...[1, 2, 3, 4, 5].map((k) => `Zed${k},60,100`)].join('\n'), 'Bx');
    const jc = {}, jid = {}; for (const t of ['inner', 'left', 'right', 'full']) { const r = await call('join', { dataset: A, right: Bx, by: ['id'], type: t }); jc[t] = sc(r).nrow; jid[t] = sc(r).id; }
    ok('inner, left, right and full joins keep 24, 48, 29 and 53 rows', jc.inner === 24 && jc.left === 48 && jc.right === 29 && jc.full === 53, JSON.stringify(jc));
    const tl = await csvOf(jid.left);
    ok('a left join leaves the unmatched second-table values missing', cell(tl, 'height', 0) === '' && near(Number(cell(tl, 'height', 25)), h[25]), tl.rows[0].join());
    const tr = await csvOf(jid.full);
    ok('a full join fills the key from the second table for its own rows', cell(tr, 'id', 52) === 'Zed5' && cell(tr, 'age', 52) === '' && cell(tr, 'height', 52) === '60', tr.rows[52].join());
    const self = await call('join', { dataset: A, right: stc, by: 'id' });
    ok('clashing column names get the suffix', !self.isError && sc(self).columns.some((c) => c.name === 'age (right)') && sc(self).nrow === 48, txt(self));
    const badKey = await call('join', { dataset: A, right: B, by: 'age', right_by: 'id' });
    ok('join refuses keys of different modeling types', badKey.isError === true && /continuous|nominal/.test(txt(badKey)), txt(badKey));

    // concatenate
    const cc = await call('concatenate', { datasets: [A, B] });
    const tcc = await csvOf(sc(cc).id);
    ok('concatenate unions columns by name, leaves the others missing and records the source table', !cc.isError && sc(cc).nrow === 96 && tcc.header.join() === 'id,age,sex,height,weight,Source Table' && cell(tcc, 'Source Table', 0) === 'A' && cell(tcc, 'Source Table', 95) === 'B' && cell(tcc, 'height', 0) === '' && cell(tcc, 'age', 95) === '' && near(Number(cell(tcc, 'height', 48)), h[0]), txt(cc));

    // summary
    const sm = await call('summary', { dataset: stc, columns: ['height'], by: ['sex'], statistics: ['n', 'mean', 'sd', 'min', 'max', 'median', 'sum', 'sem', 'cv', 'n_missing'] });
    const tsm = await csvOf(sc(sm).id);
    const fh = h.filter((_, i) => sx[i] === 'F'); const fsd = Math.sqrt(fh.reduce((a, b) => a + (b - mean(fh)) ** 2, 0) / (fh.length - 1));
    ok('summary by a nominal column: N Rows, mean, sd, sem, cv, sum agree with the data', !sm.isError && sc(sm).nrow === 2 && tsm.header.includes('Mean(height)') && cell(tsm, 'sex', 0) === 'F' && Number(cell(tsm, 'N Rows', 0)) === fh.length && near(Number(cell(tsm, 'Mean(height)', 0)), mean(fh)) && near(Number(cell(tsm, 'Std Dev(height)', 0)), fsd) && near(Number(cell(tsm, 'Std Err(height)', 0)), fsd / Math.sqrt(fh.length)) && near(Number(cell(tsm, 'CV(height)', 0)), (100 * fsd) / mean(fh)) && near(Number(cell(tsm, 'Sum(height)', 0)), fh.reduce((a, b) => a + b, 0)), tsm.rows[0].join());
    const sm0 = await call('summary', { dataset: stc });
    ok('summary without by gives one row over every continuous column', !sm0.isError && sc(sm0).nrow === 1 && sc(sm0).columns.some((c) => c.name === 'Mean(weight)') && sc(sm0).columns.some((c) => c.name === 'Std Dev(age)'), txt(sm0));
    const sm2 = await call('summary', { dataset: stc, columns: ['weight'], by: ['sex', 'age'], statistics: ['mean'] });
    const combos = new Set(body.map((r) => `${r[header.indexOf('sex')]}|${r[header.indexOf('age')]}`)).size;
    ok('summary by two columns has one row per combination present', !sm2.isError && sc(sm2).nrow === combos, `${sc(sm2).nrow} vs ${combos}`);
    const smDist = await call('distribution', { dataset: sc(sm).id, columns: ['Mean(height)'], filename: 'chk_summary' });
    ok('a summary table is an ordinary table: the tiles run on it', !smDist.isError && sc(smDist)._nrow === 2, txt(smDist).slice(0, 120));
    const smNom = await call('summary', { dataset: stc, columns: ['sex'], statistics: ['mean'] });
    ok('summary refuses numeric statistics on a nominal column', smNom.isError === true && /nominal/.test(txt(smNom)), txt(smNom));
    // sort with states (last: it changes the states of stc)
    await call('row_states', { dataset: stc, color: { rows: [0], value: '#c0392b' }, excluded: { rows: [1] } });
    const sorted = await call('sort', { dataset: stc, by: [{ column: 'sex' }, { column: 'height', descending: true }] });
    const tso = await csvOf(sc(sorted).id);
    const avery = tso.rows.findIndex((r) => r[0] === 'K01'), blake = tso.rows.findIndex((r) => r[0] === 'K02');
    const maxF = Math.max(...h.filter((_, i) => sx[i] === 'F')); const nF = sx.filter((s) => s === 'F').length;
    ok('sort with two keys, one descending: F first, tallest first, then M', !sorted.isError && cell(tso, 'sex', 0) === 'F' && Number(cell(tso, 'height', 0)) === maxF && cell(tso, 'sex', nF) === 'M' && tso.rows.slice(1, nF).every((r, i) => Number(r[tso.header.indexOf('height')]) <= Number(cell(tso, 'height', i))), txt(sorted));
    ok('row states travel with the rows when sorting (color, excluded)', cell(tso, '_color', avery) === '#c0392b' && cell(tso, '_excluded', blake) === '1' && cell(tso, '_excluded', avery) === '0', `avery ${avery} blake ${blake}`);
    const sorted2 = await call('sort', { dataset: st, by: ['age'], descending: true });
    ok('sort of a table with formula columns keeps the formulas', !sorted2.isError && sc(sorted2).columns.find((c) => c.name === 'bmi')?.formula === 'weight / height ^ 2 * 703', txt(sorted2).slice(0, 100));

    const unknownDs = await call('stack', { dataset: 'ds_99999', columns: ['a', 'b'] });
    ok('an unknown dataset gives an error that says to load the table', unknownDs.isError === true && /not loaded/.test(txt(unknownDs)), txt(unknownDs));
    return R;
  },
};
