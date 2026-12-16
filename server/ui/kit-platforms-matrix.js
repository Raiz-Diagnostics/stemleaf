/* Stemleaf catalogue add-on: Matrix Profile (plain/matrix.mjs). There is no tile; the entry exists so load_table and the platforms tool
   can say "this looks like a feature by sample matrix: profile it". StemleafPlatforms.add takes a suggester only together with a catalogue
   entry, so the plain tool is listed under Tables. Rule: a text column that is unique in every row (the feature identifier), at least six
   continuous columns, at least 100 rows, and at least five times as many rows as continuous columns. A tidy table of lab values with a sample id has few rows per column, which is the difference. */
StemleafPlatforms.add({
  tool: 'matrix_profile', label: 'Matrix Profile', group: 'Tables',
  when: 'An expression-style table with one row per feature (gene, protein, probe) and one numeric column per sample: finds the identifier and value columns, labels the values (count-like, intensity-like, log-like, normalized) and suggests preprocessing chains for matrix_transform. Advisory; no tile. Then matrix_transform, transpose and matrix_to_long.',
  roles: [], args: () => StemleafPlatforms.strip({}),
}, {
  suggest(columns, h) {
    const nrow = h.nrow || 0; const cont = columns.filter((c) => c.type === 'continuous');
    const id = columns.find((c) => c.type !== 'continuous' && c.n_levels != null && c.n_levels === nrow);
    if (!id || nrow < 100 || cont.length < 6 || nrow < 5 * cont.length) return [];
    return [{ score: 80, args: {}, why: `${id.name} is unique in every row and ${cont.length} numeric columns follow`, say: `This looks like a feature by sample matrix (${nrow} features x ${cont.length} numeric columns): profile it` }];
  },
});
