// set_column: put a column of values you already have into a loaded table, in place (no formula). The tile write-backs (Heatmap and
// Consensus Clustering cluster columns) use it, so they are not limited by the length of a formula. Same name rules, table limits
// and answer shape as add_column in plain/tables.mjs.
import { setColumn, checkColumnName, LIMITS } from '../lib/datasets.mjs';

const NUM_TEXT = /^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/;
const MAX_STRING = 500;
const fmtCell = (v) => (v == null ? '.' : typeof v === 'number' ? String(Number(v.toPrecision(6))) : v.length > 18 ? `${v.slice(0, 17)}~` : v);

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
const failure = (e) => ({ isError: true, content: [{ type: 'text', text: `set_column failed: ${e.message}` }], structuredContent: { error: e.message } });

/** Validate and convert the values; returns { data, type, inferred }. */
export function prepareValues(values, declared) {
  if (!Array.isArray(values)) throw new Error('values must be a list with one value per row of the table');
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v === null || v === undefined) continue;
    if (typeof v === 'number') { if (!Number.isFinite(v)) throw new Error(`value ${i + 1} is not a finite number; use null for a missing value`); continue; }
    if (typeof v === 'string') { if (v.length > MAX_STRING) throw new Error(`value ${i + 1} is longer than ${MAX_STRING} characters`); continue; }
    throw new Error(`value ${i + 1} is a ${typeof v}; values must be numbers, strings or null`);
  }
  const present = values.filter((v) => v != null);
  const type = declared ?? (present.length && present.every((v) => typeof v === 'number') ? 'continuous' : 'nominal');
  if (type === 'continuous') {
    const bad = [];
    const data = values.map((v, i) => {
      if (v == null) return null;
      if (typeof v === 'number') return v;
      const s = v.trim().replace(/,/g, '');
      if (NUM_TEXT.test(s)) return Number(s);
      bad.push(`row ${i + 1}: "${v.slice(0, 20)}"`); return null;
    });
    if (bad.length) throw new Error(`type continuous needs every present value to be a number; ${bad.length} are not (${bad.slice(0, 5).join(', ')})`);
    return { data, type, inferred: declared == null };
  }
  return { data: values.map((v) => (v == null ? null : String(v))), type, inferred: declared == null };
}

export default {
  name: 'columns',
  register(server, api) {
    const { z } = api;
    server.registerTool('set_column', {
      title: 'Set column (values)',
      description: 'Add a column to a loaded table from a list of values, or with replace: true overwrite an existing column, in place and with no formula. `values` has exactly one entry per row of the UNFILTERED table ' +
        '(including rows excluded or hidden with row_states; the list length must equal the row count shown by list_datasets), each a number, a string or null (missing). ' +
        'Use it to write results back to a table: cluster labels, predicted classes, scores computed elsewhere, or a batch label you typed in. For a column computed from other columns use add_column (formula) instead. ' +
        'The type is inferred (all present values are numbers: continuous; otherwise nominal, so a list of cluster labels such as "C1", or numbers written as strings, is a nominal factor) unless you declare `type`. ' +
        'A declared continuous type converts numeric text ("3.5") to numbers and refuses anything else; a declared nominal type converts numbers to text, so the levels are the plain values. ' +
        `Name rules, the cell limit (${LIMITS.MAX_CELLS.toLocaleString('en-US')}) and the answer shape are those of add_column; the column limit is the table limit of ${LIMITS.MAX_COLUMNS} columns. An existing name needs replace: true; a replaced column loses any formula it had.`,
      inputSchema: {
        dataset: z.string().max(40).describe('Dataset id (ds_N)'),
        name: z.string().min(1).max(80).describe('Name of the column to add (or replace)'),
        values: z.array(z.union([z.number(), z.string().max(MAX_STRING), z.null()])).max(LIMITS.MAX_ROWS).describe('One value per row of the unfiltered table, in row order; null for missing'),
        type: z.enum(['continuous', 'nominal']).optional().describe('Declare the modeling type (default: inferred)'),
        replace: z.boolean().optional().describe('Replace an existing column of this name (keeps its position)'),
      },
    }, async ({ dataset, name, values, type, replace }, extra) => {
      try {
        const ds = api.getDataset(dataset, api.ownerOf(extra));
        checkColumnName(name);
        const exists = ds.names.includes(name);
        if (exists && !replace) throw new Error(`a column named '${name}' already exists; pass replace: true to overwrite it, or choose another name`);
        if (!exists && ds.names.length >= LIMITS.MAX_COLUMNS) throw new Error(`a table can have at most ${LIMITS.MAX_COLUMNS} columns`);
        if (values.length !== ds.nrow) throw new Error(`values has ${values.length} entries but ${ds.id} has ${ds.nrow} rows; give one value per row of the unfiltered table (null for a missing value)`);
        const r = prepareValues(values, type);
        const m = setColumn(ds, name, r.data, r.type);
        api.touch(ds);
        api.log(`set_column ds=${ds.id} ${name} ${r.type} missing=${m.missing}`);
        const sample = ds.columns[name].slice(0, 5).map(fmtCell).join(', ');
        return answer(api, ds, `${exists ? 'Replaced' : 'Added'} column '${name}' (${r.type}${r.inferred ? ', inferred' : ', as declared'}) in ${ds.id} from ${values.length} values.\n${m.missing} of ${ds.nrow} values are missing. First values: ${sample}.`, { column: m });
      } catch (e) { return failure(e); }
    });
  },

  async checks(call, ctx) {
    const R = []; const ok = (label, cond, detail = '') => R.push({ label, ok: !!cond, detail: cond ? '' : String(detail).slice(0, 300) });
    const sc = (r) => r?.structuredContent ?? {}; const txt = (r) => r?.content?.[0]?.text ?? '';
    const load = async (csv, name) => sc(await call('load_table', { content: csv, name })).id;
    const csv = 'id,g\n' + Array.from({ length: 8 }, (_, i) => `r${i + 1},${i + 1}.5`).join('\n');
    const ds = await load(csv, 'set_column checks');
    const col = async (id, n) => { const r = await call('export_table', { dataset: id, format: 'csv', save: false }); const t = (sc(r).files?.[0]?.text ?? '').replace(/\r/g, '').trim().split('\n'); const h = t[0].split(','); return t.slice(1).map((l) => l.split(',')[h.indexOf(n)]); };
    const a = await call('set_column', { dataset: ds, name: 'cluster', values: ['C1', 'C2', 'C1', 'C2', 'C1', 'C2', 'C1', null] });
    ok('set_column adds a nominal column from strings in place and answers like add_column', !a.isError && sc(a).columns?.find((c) => c.name === 'cluster')?.type === 'nominal' && sc(a).columns.find((c) => c.name === 'cluster').missing === 1 && /First 5 rows/.test(txt(a)) && Array.isArray(sc(a).suggestions), txt(a));
    ok('the values are stored in row order', (await col(ds, 'cluster')).join() === 'C1,C2,C1,C2,C1,C2,C1,', (await col(ds, 'cluster')).join());
    const n = await call('set_column', { dataset: ds, name: 'score', values: [1, 2, 3, 4, 5, 6, 7, 8.25] });
    ok('numbers infer continuous', sc(n).columns?.find((c) => c.name === 'score')?.type === 'continuous', txt(n));
    const nn = await call('set_column', { dataset: ds, name: 'k', values: [1, 2, 1, 2, 1, 2, 1, 2], type: 'nominal' });
    ok('a declared nominal type turns numbers into text levels', sc(nn).columns?.find((c) => c.name === 'k')?.type === 'nominal' && (await col(ds, 'k')).join() === '1,2,1,2,1,2,1,2', txt(nn));
    const cn = await call('set_column', { dataset: ds, name: 'num_text', values: ['1', '2.5', null, '4', '5', '6', '7', '1e2'], type: 'continuous' });
    ok('a declared continuous type converts numeric text and counts the missing value', !cn.isError && sc(cn).columns?.find((c) => c.name === 'num_text')?.type === 'continuous' && sc(cn).column?.missing === 1, txt(cn));
    const cb = await call('set_column', { dataset: ds, name: 'num_bad', values: ['1', 'x', '3', '4', '5', '6', '7', '8'], type: 'continuous' });
    ok('a declared continuous type with text that is not a number is refused, names the row and adds nothing', cb.isError === true && /row 2: "x"/.test(txt(cb)) && (await call('column_info', { dataset: ds, column: 'num_bad' })).isError === true, txt(cb));
    const st = await call('set_column', { dataset: ds, name: 'string_nums', values: ['1', '2', '3', '4', '5', '6', '7', '8'] });
    ok('numbers written as strings infer nominal (a factor)', sc(st).columns?.find((c) => c.name === 'string_nums')?.type === 'nominal', txt(st));
    const dup = await call('set_column', { dataset: ds, name: 'cluster', values: ['a', 'a', 'a', 'a', 'a', 'a', 'a', 'a'] });
    ok('an existing name is refused without replace', dup.isError === true && /replace: true/.test(txt(dup)), txt(dup));
    const before = sc(a).columns.length;
    const rep = await call('set_column', { dataset: ds, name: 'cluster', values: ['a', 'a', 'a', 'a', 'a', 'a', 'a', 'b'], replace: true });
    ok('replace overwrites in place and keeps the position and column count', !rep.isError && sc(rep).columns.findIndex((c) => c.name === 'cluster') === 2 && sc(rep).columns.length === before + 4 && (await col(ds, 'cluster')).join() === 'a,a,a,a,a,a,a,b', `${sc(rep).columns?.length} vs ${before}; ${txt(rep)}`);
    const short = await call('set_column', { dataset: ds, name: 'short', values: [1, 2, 3] });
    ok('a list of the wrong length is refused with both counts', short.isError === true && /3 entries/.test(txt(short)) && /8 rows/.test(txt(short)), txt(short));
    const long = await call('set_column', { dataset: ds, name: 'long', values: Array(9).fill(1) });
    ok('a list that is too long is refused', long.isError === true && /9 entries/.test(txt(long)), txt(long));
    const names = [['', 'empty'], [' ', 'blank'], ['x'.repeat(81), 'long'], ['_excluded', 'reserved'], ['_subset:a', 'reserved'], ['__proto__', 'proto']];
    const nameOk = [];
    for (const [nm, what] of names) {
      const r = await call('set_column', { dataset: ds, name: nm, values: Array(8).fill(1) });
      nameOk.push(`${what}:${r.isError === true}`);
    }
    ok('bad names are refused (empty, blank, over 80 characters, reserved row-state names, __proto__)', nameOk.every((s) => s.endsWith('true')), nameOk.join(' '));
    const obj = await call('set_column', { dataset: ds, name: 'o', values: [1, 2, 3, 4, 5, 6, 7, true] });
    ok('a boolean value is refused', obj.isError === true, txt(obj));
    const unk = await call('set_column', { dataset: 'ds_999999', name: 'u', values: [1] });
    ok('an unknown dataset is a clean error', unk.isError === true && /not loaded/.test(txt(unk)), txt(unk));
    // an expression-sized table: 600 columns is past add_column's own 500-column cap but inside the table limit, so set_column must work on it
    {
      const wide = 'id,' + Array.from({ length: 600 }, (_, j) => `g${j}`).join(',') + '\n' + Array.from({ length: 4 }, (_, i) => `r${i},` + Array.from({ length: 600 }, (_, j) => (i + j) % 7).join(',')).join('\n');
      const wid = await load(wide, 'set_column wide table');
      const w = await call('set_column', { dataset: wid, name: 'cluster', values: ['C1', 'C2', 'C1', 'C2'], type: 'nominal' });
      ok('set_column works on a 600-column table (the table limit applies, not the 500-column cap of add_column)', !w.isError && sc(w).columns?.length === 602, txt(w).slice(0, 200));
    }
    // Heatmap: Exclude removes samples, Hide does not (hidden samples are still drawn and clustered, and the answer counts them)
    {
      const hm = 'id,g1,g2,g3,g4\n' + Array.from({ length: 12 }, (_, i) => `s${i},${Math.sin(i)},${Math.cos(i * 1.3)},${(i * 7) % 5},${(i * 3) % 4}`).join('\n');
      const hid = await load(hm, 'heatmap hide check');
      const hrs = await call('row_states', { dataset: hid, hidden: { rows: [1, 2] }, excluded: { rows: [3] } });
      const hmap = await call('heatmap', { dataset: hid, features: ['g1', 'g2', 'g3', 'g4'], filename: 'chk_hm_hide' });
      ok('heatmap: Exclude drops a sample (11 of 12 drawn) while the 2 hidden samples are still drawn, and the answer says so', hrs.isError !== true && sc(hmap).n === 11 && sc(hmap).hidden_drawn === 2 && /2 samples are hidden in the table \(Hide\) but still drawn and clustered/.test(txt(hmap)), txt(hmap).slice(-300));
    }
    // per-owner isolation, in this process (two owners cannot be told apart over the unauthenticated HTTP endpoint)
    const { buildServer } = await import('../server.mjs');
    const tools = buildServer()._registeredTools; const as = (sub) => ({ authInfo: { extra: { sub } } });
    const run = async (nm, args, extra) => { try { return await tools[nm].handler(args, extra); } catch (e) { return { isError: true, content: [{ type: 'text', text: `threw: ${e.message}` }] }; } };
    const A = as('alice'), B = as('bob');
    const idA = sc(await run('load_table', { content: 'x\n1\n2\n3', name: 'alice table' }, A)).id;
    const idB = sc(await run('load_table', { content: 'x\n1\n2\n3', name: 'bob table' }, B)).id;
    const wb = await run('set_column', { dataset: idA, name: 'stolen', values: [1, 2, 3] }, B);
    ok('owner B cannot write a column into the table of owner A', wb.isError === true && /not loaded/.test(txt(wb)) && (await run('column_info', { dataset: idA, column: 'stolen' }, A)).isError === true, txt(wb));
    const wa = await run('set_column', { dataset: idA, name: 'mine', values: ['p', 'q', 'r'] }, A);
    ok('owner A writes its own table and B\'s table is unchanged', !wa.isError && (await run('column_info', { dataset: idB, column: 'mine' }, B)).isError === true && (await run('column_info', { dataset: idA, column: 'mine' }, A)).isError !== true, txt(wa));
    return R;
  },
};
