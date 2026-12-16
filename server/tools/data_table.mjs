import { z } from 'zod';

const MAX_ROWS = 1000;
const MAX_CELLS = 60000; // rows shown times columns shown; hosts refuse a tool result above 1 MB
const MIN_COLS = 20;

export default {
  name: 'data_table',
  title: 'Data Table',
  description: 'Open a dataset in a data table tile: row numbers, column headers with modeling-type ' +
    'glyphs, sortable columns, a filter box. Shows up to 1000 rows. Call after load_table.',
  ext: '.sltable',
  mime: 'application/x-stemleaf-table',
  ui: 'data_table.html',
  promptHint: 'Show a loaded dataset as a data table with the data_table tool (dataset="ds_1", filename="my_table").',
  contextNumbers: ['nrow', 'ncol'],
  input: {
    columns: z.array(z.string().max(80)).max(200).optional().describe('Subset of columns to show, in order (default: all)'),
    sort_by: z.string().max(80).optional().describe('Column to sort by'),
    descending: z.boolean().optional(),
  },
  async run(spec, { ds, columnsOf }) {
    const cols = columnsOf(ds, spec.columns);
    const allNames = Object.keys(cols);
    // A wide table (expression data: a thousand columns) shows its first columns; name others under `columns`. A sort column is kept.
    const maxCols = Math.max(MIN_COLS, Math.floor(MAX_CELLS / Math.max(1, Math.min(ds.nrow, MAX_ROWS))));
    let names = allNames;
    if (allNames.length > maxCols) { names = allNames.slice(0, maxCols); if (spec.sort_by && spec.sort_by in cols && !names.includes(spec.sort_by)) names[names.length - 1] = spec.sort_by; }
    const moreCols = allNames.length - names.length;
    let idx = [...Array(ds.nrow).keys()];
    if (spec.sort_by) {
      if (!(spec.sort_by in cols)) throw new Error(`unknown sort column '${spec.sort_by}'`);
      const v = cols[spec.sort_by]; const dir = spec.descending ? -1 : 1;
      idx.sort((a, b) => { const x = v[a], y = v[b]; if (x == null) return 1; if (y == null) return -1; return (x < y ? -1 : x > y ? 1 : 0) * dir; });
    }
    const shown = idx.slice(0, MAX_ROWS);
    const rows = shown.map((i) => names.map((n) => cols[n][i]));
    const meta = names.map((n) => ds.meta.find((m) => m.name === n));
    const text = `Data table ${ds.id} "${ds.name}": ${ds.nrow} rows x ${allNames.length} columns` +
      `${moreCols ? ` (tile shows the first ${names.length} columns; pass columns=[...] to see others, up to ${maxCols} at a time)` : ''}` +
      `${rows.length < ds.nrow ? ` (tile shows the first ${rows.length})` : ''}. Columns: ` +
      meta.map((m) => `${m.name} (${m.type === 'continuous' ? 'continuous' : 'nominal'}${m.missing ? `, ${m.missing} missing` : ''})`).join(', ') + '.';
    return { text, structuredContent: { dataset: ds.id, name: ds.name, nrow: ds.nrow, ncol: names.length, ncol_total: allNames.length, more_columns: moreCols, columns: meta, row_index: shown.map((i) => i + 1), rows, truncated: rows.length < ds.nrow, sort_by: spec.sort_by ?? null, descending: !!spec.descending } };
  },
  async checks(call, ctx) {
    const r = await call({ dataset: ctx.dataset, filename: 'chk_table' });
    const sc = r.structuredContent ?? {};
    const s = await call({ dataset: ctx.dataset, filename: 'chk_table', sort_by: 'height', descending: true });
    const first = s.structuredContent?.rows?.[0]; const hi = s.structuredContent?.columns?.findIndex((c) => c.name === 'height');
    return [
      { label: 'data_table returns rows and columns', ok: Array.isArray(sc.rows) && sc.rows.length === 48 && sc.columns?.length === 5, detail: `${sc.rows?.length} rows` },
      { label: 'data_table sorts descending by height', ok: !!first && first[hi] === Math.max(...s.structuredContent.rows.map((row) => row[hi])) },
      { label: 'data_table text names the dataset', ok: /48 rows x 5 columns/.test(r.content?.[0]?.text ?? '') },
    ];
  },
};
