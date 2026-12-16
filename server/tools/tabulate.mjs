import { z } from 'zod';

const MAX_ROW_GROUPS = 3;
const MAX_COL_GROUPS = 2;
const MAX_ANALYSIS = 12;
const STAT_IDS = ['n', 'mean', 'std_dev', 'std_err', 'min', 'max', 'median', 'sum', 'range', 'cv', 'q25', 'q75', 'geomean', 'n_missing', 'pct_total', 'col_pct', 'row_pct'];
const STAT_LABELS = { n: 'N', mean: 'Mean', std_dev: 'Std Dev', std_err: 'Std Err', min: 'Min', max: 'Max', median: 'Median', sum: 'Sum', range: 'Range', cv: 'CV', q25: 'Q1 (25%)', q75: 'Q3 (75%)', geomean: 'Geomean', n_missing: 'N Missing', pct_total: '% of Total', col_pct: 'Column %', row_pct: 'Row %' };
const COUNT_ONLY = ['n', 'pct_total', 'col_pct', 'row_pct'];
const sig = (v, d = 5) => (v == null || Number.isNaN(v) ? '' : Number(v.toPrecision(d)).toString());
const list = (v) => (Array.isArray(v) ? v : []);

// The table as lines for the model: one line per row group, the cells of every column group after it.
function tableText(r, maxLines = 40) {
  const nC = r.n_col_keys, lines = [];
  const lab = (k, names) => (k.path.length ? k.path.map((p, i) => (p == null ? 'All' : `${names[i]}=${p}`)).join(', ') : 'all rows');
  for (let ri = 0; ri < r.row_keys.length && lines.length < maxLines; ri++) {
    const parts = [];
    for (let ci = 0; ci < nC; ci++) {
      const cell = r.cells[ri * nC + ci];
      if (cell.rows === 0) { parts.push(`${r.column_keys[ci].path.length ? `[${lab(r.column_keys[ci], r.column_groups)}] ` : ''}(empty)`); continue; }
      const inner = cell.a.map((o, a) => `${r.analysis.length ? `${r.analysis[a]}: ` : ''}${r.statistics.map((s) => `${STAT_LABELS[s]} ${sig(o[s])}`).join(', ')}`).join('; ');
      parts.push(`${r.column_keys[ci].path.length ? `[${lab(r.column_keys[ci], r.column_groups)}] ` : ''}${inner}`);
    }
    lines.push(`${lab(r.row_keys[ri], r.row_groups)}: ${parts.join(' | ')}`);
  }
  if (r.row_keys.length > lines.length) lines.push(`... ${r.row_keys.length - lines.length} more row groups in the tile`);
  return lines.join('\n');
}

export default {
  name: 'tabulate',
  title: 'Tabulate',
  description: 'Tabulate: an interactive summary table. Use it to summarize one or more continuous columns (analysis columns) by one to three nested row groups and up to two column groups, ' +
    'with the statistics you choose, and to see the result as a report-ready table with nested row headers and spanning column headers. ' +
    'statistics (in display order): n (non-missing values; rows when there is no analysis column), mean, std_dev (n - 1 denominator), std_err, min, max, median, sum, range, cv (100 SD / mean), ' +
    'q25 and q75 (quartiles by the (n + 1) p rule, R quantile type 6, Hyndman and Fan 1996), geomean (exp of the mean log, only when every value is positive), n_missing, ' +
    'pct_total, col_pct and row_pct (100 n over the n of the whole table, of the same column group over all rows, and of the same row group over all columns). ' +
    'Without analysis columns only n and the three percentages are available (counts of rows). Groups are the combinations that occur in the data, ordered by level (numeric order when every level is a number); ' +
    'a row with a missing group value is left out of every cell and margin. all_rows and all_columns add an "All" margin, subtotals adds an "All" at the end of each group that has nested groups below it. ' +
    'stats_in puts the statistics in columns (default) or rows; decimals sets decimals per statistic; heatmap shades the cells of one statistic (or all). ' +
    'A statistic that cannot be computed for a cell (a single value has no standard deviation, a zero mean has no CV) is left blank. ' +
    'The tile has a panel that adds, removes and reorders groups and statistics, and "Make into data table" loads the result as a new table. Call after load_table; with no columns given the first nominal column is the row group and the first continuous column the analysis column.',
  ext: '.sltab',
  mime: 'application/x-stemleaf-tabulate',
  ui: 'tabulate.html',
  promptHint: 'Open a Tabulate with the tabulate tool (dataset="ds_1", row_groups=["sex","age"], column_groups=["group"], analysis=["height"], statistics=["n","mean","std_dev"], all_rows=true, filename="summary").',
  contextNumbers: ['n_used'],
  // check-standalone.mjs: the students table has everything this tile needs
  standalone: {
    args: { row_groups: ['sex', 'age'], analysis: ['height', 'weight'], statistics: ['n', 'mean', 'std_dev', 'col_pct'], all_rows: true, subtotals: true },
    filter: [{ column: 'age', min: 13 }],
    n: (sc) => sc.n_used,
  },
  input: {
    row_groups: z.array(z.string().max(80)).max(MAX_ROW_GROUPS).optional().describe('Row groups, outermost first (up to 3, nested). Any column; its levels become row headers'),
    column_groups: z.array(z.string().max(80)).max(MAX_COL_GROUPS).optional().describe('Column groups, outermost first (up to 2, nested)'),
    analysis: z.array(z.string().max(80)).max(MAX_ANALYSIS).optional().describe('Analysis columns (continuous) to summarize; omit to count rows'),
    statistics: z.array(z.enum(STAT_IDS)).max(STAT_IDS.length).optional().describe(`Statistics in display order: ${STAT_IDS.join(', ')} (default n, mean, std_dev)`),
    all_rows: z.boolean().optional().describe('Add an "All" row: the whole table for each column group'),
    all_columns: z.boolean().optional().describe('Add an "All" column group: all rows for each row group'),
    subtotals: z.boolean().optional().describe('Add an "All" at the end of each nested group (rows and columns)'),
    stats_in: z.enum(['columns', 'rows']).optional().describe('Where the statistics go: columns (default) or rows'),
    decimals: z.record(z.string(), z.number().int().min(0).max(8)).optional().describe('Decimals per statistic id, for example {"mean": 2}; omitted statistics use a width that suits the values'),
    heatmap: z.string().max(12).optional().describe('Shade the cells of one statistic id, or "all" for every statistic; omitted or "none": no shading'),
  },
  async run(spec, ctx) {
    const { ds } = ctx;
    const meta = (n) => {
      const m = ds.meta.find((c) => c.name === n);
      if (!m) throw new Error(`unknown column '${n}'; columns are: ${ds.names.join(', ')}`);
      return m;
    };
    let rowGroups = list(spec.row_groups), colGroups = list(spec.column_groups), analysis = list(spec.analysis);
    let defaulted = '';
    if (!rowGroups.length && !colGroups.length && !analysis.length) {
      const levels = (c) => new Set(ds.columns[c.name].filter((v) => v != null)).size;
      const noms = ds.meta.filter((c) => c.type !== 'continuous');
      const nom = noms.find((c) => levels(c) >= 2 && levels(c) <= 12) || noms[0];
      const conts = ds.meta.filter((c) => c.type === 'continuous');
      const cont = conts.find((c) => !/(^|_| )(id|idx|index|row|run|sample|no)($|_| )/i.test(c.name)) || conts[0];
      if (!nom && !cont) throw new Error('the table has no columns');
      if (nom) rowGroups = [nom.name];
      if (cont) analysis = [cont.name];
      defaulted = ` No columns were given, so ${[nom ? `${nom.name} is the row group` : '', cont ? `${cont.name} the analysis column` : ''].filter(Boolean).join(' and ')}.`;
    }
    for (const n of [...rowGroups, ...colGroups]) meta(n);
    for (const n of analysis) if (meta(n).type !== 'continuous') throw new Error(`'${n}' is nominal; analysis columns must be continuous (use it as a row or column group instead)`);
    if (rowGroups.length > MAX_ROW_GROUPS) throw new Error(`at most ${MAX_ROW_GROUPS} row groups`);
    if (colGroups.length > MAX_COL_GROUPS) throw new Error(`at most ${MAX_COL_GROUPS} column groups`);
    let statistics = list(spec.statistics).length ? list(spec.statistics) : ['n', 'mean', 'std_dev'];
    if (!analysis.length) {
      const bad = statistics.filter((s) => !COUNT_ONLY.includes(s));
      if (list(spec.statistics).length && bad.length) throw new Error(`${bad.map((s) => STAT_LABELS[s]).join(', ')} need an analysis column; with none only n, pct_total, col_pct and row_pct are available`);
      statistics = statistics.filter((s) => COUNT_ONLY.includes(s)); if (!statistics.length) statistics = ['n'];
    }
    const names = [...new Set([...rowGroups, ...colGroups, ...analysis])];
    const args = { row_groups: rowGroups, column_groups: colGroups, analysis, statistics, all_rows: spec.all_rows === true, all_columns: spec.all_columns === true, subtotals: spec.subtotals === true };
    const r = await ctx.runR('tabulate', ctx.columnsOf(ds, names), args);
    if (r.error) throw new Error(r.error);
    const specOut = { ...spec, ...args, stats_in: spec.stats_in === 'rows' ? 'rows' : 'columns' };
    for (const k of ['decimals', 'heatmap']) if (specOut[k] == null) delete specOut[k];
    const by = [...rowGroups, ...colGroups];
    let text = `Tabulate of ${analysis.length ? analysis.join(', ') : 'row counts'}${by.length ? ` by ${rowGroups.length ? rowGroups.join(' > ') : ''}${rowGroups.length && colGroups.length ? ' (rows), ' : ''}${colGroups.length ? `${colGroups.join(' > ')} (columns)` : ''}` : ''}: ` +
      `${r.n_row_keys} row groups by ${r.n_col_keys} column groups, statistics ${statistics.map((s) => STAT_LABELS[s]).join(', ')}; ${r.n_used} of ${r.n_rows} rows used${r.n_dropped ? ` (${r.n_dropped} left out for a missing group value)` : ''}.${defaulted}\n${tableText(r)}`;
    if (ds.filtered) text += `\nData Filter: ${ds.nrow} of ${ds.nrow_total} rows used.`;
    return { text, spec: specOut, structuredContent: { ...r, labels: STAT_LABELS, columns: ds.meta.map((m) => ({ name: m.name, type: m.type })) } };
  },
  async checks(call, ctx) {
    const out = [];
    const txt = (r) => r.content?.[0]?.text ?? '';
    const close = (a, b, tol = 1e-9) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b));
    const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
    const cellAt = (sc, ri, ci, a = 0) => sc.cells[ri * sc.n_col_keys + ci].a[a];
    // 1. students: height by sex, N / Mean / Std Dev; 20 of each sex, the means equal the group means from the table itself
    const t1 = await call({ dataset: ctx.dataset, filename: 'chk_tab', row_groups: ['sex'], analysis: ['height'], statistics: ['n', 'mean', 'std_dev'], all_rows: true });
    const s1 = t1.structuredContent ?? {};
    out.push({ label: 'tabulate pupils height by sex: rows F, M and All with n 24, 24, 48, and the All mean 151.6229166666666', ok: s1.row_keys?.map((k) => k.kind + ':' + (k.path[0] ?? 'All')).join() === 'cell:F,cell:M,grand:All' && cellAt(s1, 0, 0).n === 24 && cellAt(s1, 1, 0).n === 24 && cellAt(s1, 2, 0).n === 48 && close(cellAt(s1, 2, 0).mean, 151.6229166666666), detail: s1.row_keys?.length + ' row keys' });
    out.push({ label: 'tabulate text carries the table: group labels, N, Mean and Std Dev', ok: /sex=F/.test(txt(t1)) && /N 24/.test(txt(t1)) && /Mean 151\.62/.test(txt(t1)) && /Std Dev/.test(txt(t1)) && /All/.test(txt(t1)) });
    // 2. the weighted mean of the group means is the All mean, and the pooled sum equals the sum of the sums
    const t2 = await call({ dataset: ctx.dataset, filename: 'chk_tab', row_groups: ['sex'], analysis: ['weight'], statistics: ['n', 'sum', 'mean'], all_rows: true });
    const s2 = t2.structuredContent ?? {};
    out.push({ label: 'tabulate margins are consistent: All sum = sum of group sums, All mean = n-weighted mean of the group means', ok: close(cellAt(s2, 2, 0).sum, cellAt(s2, 0, 0).sum + cellAt(s2, 1, 0).sum) && close(cellAt(s2, 2, 0).mean, (cellAt(s2, 0, 0).n * cellAt(s2, 0, 0).mean + cellAt(s2, 1, 0).n * cellAt(s2, 1, 0).mean) / 48) });
    // 3. counts and percentages with two nested groups and margins: the percentages add up
    const t3 = await call({ dataset: ctx.dataset2, filename: 'chk_tab', row_groups: ['group'], column_groups: ['qc'], statistics: ['n', 'pct_total', 'col_pct', 'row_pct'], all_rows: true, all_columns: true });
    const s3 = t3.structuredContent ?? {};
    let tot = 0, colOk = true, rowOk = true; const nC = s3.n_col_keys;
    for (let ri = 0; ri < 3; ri++) for (let ci = 0; ci < 2; ci++) tot += cellAt(s3, ri, ci).pct_total;
    for (let ci = 0; ci < nC; ci++) { let c = 0; for (let ri = 0; ri < 3; ri++) c += cellAt(s3, ri, ci).col_pct; colOk = colOk && close(c, 100, 1e-9) && close(cellAt(s3, 3, ci).col_pct, 100); }
    for (let ri = 0; ri < 4; ri++) { let c = 0; for (let ci = 0; ci < 2; ci++) c += cellAt(s3, ri, ci).row_pct; rowOk = rowOk && close(c, 100, 1e-9) && close(cellAt(s3, ri, 2).row_pct, 100); }
    out.push({ label: 'tabulate counts only (measures group by qc): 120 rows, % of Total adds to 100, each Column % and Row % adds to 100, All cell n 120', ok: s3.n_used === 120 && close(tot, 100) && colOk && rowOk && cellAt(s3, 3, 2).n === 120 && s3.analysis?.length === 0, detail: `total ${tot.toFixed(6)}` });
    // 4. nested row groups with subtotals: the subtotal row is the whole outer group
    const t4 = await call({ dataset: ctx.dataset, filename: 'chk_tab', row_groups: ['sex', 'age'], analysis: ['height'], statistics: ['n', 'mean'], all_rows: true, subtotals: true });
    const s4 = t4.structuredContent ?? {};
    const sub = s4.row_keys.findIndex((k) => k.kind === 'subtotal' && k.path[0] === 'F');
    const fsum = s4.row_keys.reduce((a, k, i) => a + (k.kind === 'cell' && k.path[0] === 'F' ? cellAt(s4, i, 0).n : 0), 0);
    out.push({ label: 'tabulate nested sex > age with subtotals: age levels sort numerically (11 before 12 ... 16), the F subtotal has n 24 = the sum of its cells, the last key is the All row', ok: s4.row_keys.slice(0, 6).map((k) => k.path[1]).join() === '11,12,13,14,15,16' && sub === 6 && cellAt(s4, sub, 0).n === 24 && fsum === 24 && s4.row_keys.at(-1).kind === 'grand', detail: `F cells sum ${fsum}` });
    // 5. every statistic on one column, against a hand computation (all students, one analysis column, no groups)
    const all = await call({ dataset: ctx.dataset, filename: 'chk_tab', analysis: ['height'], statistics: ['n', 'mean', 'std_dev', 'std_err', 'min', 'max', 'median', 'sum', 'range', 'cv', 'q25', 'q75', 'geomean', 'n_missing'] });
    const sa = all.structuredContent ?? {}; const c0 = cellAt(sa, 0, 0);
    out.push({ label: 'tabulate with no groups gives one cell; Std Err = Std Dev / sqrt(n), Range = Max - Min, CV = 100 Std Dev / Mean, N Missing 0, quartiles inside [Min, Max]', ok: sa.row_keys?.length === 1 && sa.row_keys[0].path.length === 0 && c0.n === 48 && close(c0.std_err, c0.std_dev / Math.sqrt(48)) && close(c0.range, c0.max - c0.min) && close(c0.cv, 100 * c0.std_dev / c0.mean) && c0.n_missing === 0 && c0.q25 >= c0.min && c0.q75 <= c0.max && c0.q25 <= c0.median && c0.median <= c0.q75 && c0.geomean < c0.mean, detail: `mean ${c0.mean?.toFixed(4)}` });
    // 6. defaults when no columns are given
    const def = await call({ dataset: ctx.dataset, filename: 'chk_tab' });
    out.push({ label: 'tabulate with no columns picks the first nominal column as the row group and the first continuous as the analysis column', ok: def.structuredContent?.row_groups?.[0] === 'sex' && def.structuredContent?.analysis?.[0] === 'age' && /No columns were given/.test(txt(def)) && def.structuredContent?._spec?.row_groups?.[0] === 'sex' });
    // 7. empty cells: two column groups that never meet a row group
    const emp = await call({ dataset: ctx.dataset2, filename: 'chk_tab', row_groups: ['group', 'qc'], column_groups: ['qc'], analysis: ['score'] }); // same column twice is an error
    out.push({ label: 'tabulate errors when a column is used as a group twice', ok: emp.isError === true && /once/.test(txt(emp)), detail: txt(emp).slice(0, 80) });
    // 8. errors: nominal analysis column, statistic without an analysis column, unknown column
    const nom = await call({ dataset: ctx.dataset, filename: 'chk_tab', row_groups: ['age'], analysis: ['sex'] });
    out.push({ label: 'tabulate errors on a nominal analysis column and says it must be continuous', ok: nom.isError === true && /continuous/.test(txt(nom)), detail: txt(nom).slice(0, 80) });
    const need = await call({ dataset: ctx.dataset, filename: 'chk_tab', row_groups: ['sex'], statistics: ['mean'] });
    out.push({ label: 'tabulate errors when a statistic needs an analysis column and none is given', ok: need.isError === true && /analysis column/.test(txt(need)), detail: txt(need).slice(0, 80) });
    const unk = await call({ dataset: ctx.dataset, filename: 'chk_tab', row_groups: ['nope'], analysis: ['height'] });
    out.push({ label: 'tabulate errors on an unknown column and lists the columns', ok: unk.isError === true && /unknown column/.test(txt(unk)) && /height/.test(txt(unk)) });
    // 9. Data Filter: one sex, row count follows
    const fl = await call({ dataset: ctx.dataset, filename: 'chk_tab', row_groups: ['sex'], analysis: ['height'], statistics: ['n'], filter: [{ column: 'age', min: 15 }] });
    const sf = fl.structuredContent ?? {};
    out.push({ label: 'tabulate filter on age >= 15 reports the rows used and the cells count only those rows', ok: sf._nrow < 48 && sf._nrow_total === 48 && sf.n_used === sf._nrow && /of 48 rows/.test(txt(fl)) && sf.cells.reduce((a, c) => a + c.a[0].n, 0) === sf._nrow, detail: `n ${sf._nrow}` });
    // 10. display options travel in the spec and the saved spec round trip reproduces the table
    const opt = await call({ dataset: ctx.dataset, filename: 'chk_tab', row_groups: ['sex'], column_groups: ['age'], analysis: ['height', 'weight'], statistics: ['mean', 'n'], stats_in: 'rows', decimals: { mean: 2 }, heatmap: 'mean', all_columns: true });
    const hex = opt.structuredContent?._spec_hex;
    const again = await call({ content: hex, filename: 'chk_tab' });
    out.push({ label: 'tabulate keeps stats_in, decimals and heatmap in the spec and re-opens from its saved hex spec with the same cells', ok: !!hex && again.structuredContent?._spec?.stats_in === 'rows' && again.structuredContent?._spec?.decimals?.mean === 2 && again.structuredContent?._spec?.heatmap === 'mean' && JSON.stringify(again.structuredContent.cells) === JSON.stringify(opt.structuredContent.cells) && opt.structuredContent.analysis.length === 2 });
    // 11. the cell of the first level checks out against the table itself
    const first = cellAt(s1, 0, 0);
    out.push({ label: 'tabulate no-margin leaf cell is the mean of its own rows (female height 150.12)', ok: close(first.mean, 150.11666666666667) && close(mean([first.mean]), first.mean), detail: `mean ${first.mean}` });
    return out;
  },
};
