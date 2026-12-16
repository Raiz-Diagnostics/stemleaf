/* Stemleaf catalogue add-on: Tabulate. Inlined after kit-platforms.js; StemleafPlatforms is in scope. */
StemleafPlatforms.add({
  tool: 'tabulate', label: 'Tabulate', group: 'Tables',
  when: 'An interactive summary table: nested row groups and column groups against one or more continuous columns, with N, mean, SD, quartiles, percentages and "All" margins, ready to read or to turn into a new table.',
  roles: [
    { key: 'row_groups', label: 'Group, Rows (up to 3)', types: StemleafPlatforms.ANY, multiple: true, required: true },
    { key: 'column_groups', label: 'Group, Columns (up to 2)', types: StemleafPlatforms.ANY, multiple: true },
    { key: 'analysis', label: 'Analysis Columns', types: StemleafPlatforms.CONT, multiple: true },
  ],
  args: (v) => StemleafPlatforms.strip({
    row_groups: StemleafPlatforms.many(v, 'row_groups') && v.row_groups.slice(0, 3),
    column_groups: StemleafPlatforms.many(v, 'column_groups') && v.column_groups.slice(0, 2),
    analysis: StemleafPlatforms.many(v, 'analysis'),
    statistics: v.analysis && v.analysis.length ? ['n', 'mean', 'std_dev'] : ['n'],
    all_rows: true,
  }),
}, {
  suggest(columns, h) {
    const grp = h.nom.find((c) => { const k = h.nomLv(c); return k == null || (k >= 2 && k <= 12); });
    if (!grp || !h.meas.length) return [];
    const ys = h.meas.slice(0, 3);
    return [{ score: 50, args: { row_groups: [grp.name], analysis: ys.map((c) => c.name), statistics: ['n', 'mean', 'std_dev'], all_rows: true },
      why: `${grp.name} has ${h.nomLv(grp) || 'a few'} levels and ${h.listNames(ys, 3)} ${ys.length === 1 ? 'is' : 'are'} continuous`,
      say: `Tabulate ${h.listNames(ys, 3)} by ${grp.name} (N, mean, SD)` }];
  },
});
