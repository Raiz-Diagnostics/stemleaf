import { z } from 'zod';

const MAX_LEVELS = 60;
const MAX_Y = 10000;
const DETAIL_TOP = 100; // columns for which the result carries the raw values (the frame's dot plot) and the per-group summary
const TESTS = ['t', 'welch', 'anova', 'wilcoxon', 'kruskal', 'correlation', 'spearman'];
const NOMINAL_TESTS = ['t', 'welch', 'anova', 'wilcoxon', 'kruskal'];
const FDR_METHODS = ['BH', 'BY', 'bonferroni', 'holm'];

const sig = (v, d = 4) => (v == null || Number.isNaN(v) ? 'NA' : Number(v.toPrecision(d)).toString());
const pTxt = (p) => (p == null ? 'NA' : p < 0.0001 ? '<.0001' : p.toFixed(4));
const str = (v) => (v == null ? null : String(v));

function effectLabel(r) {
  const [a, b] = r.levels ?? [];
  switch (r.effect_kind) {
    case 'difference': return `difference of means (${b} minus ${a})`;
    case 'log2_fold_change': return `log2 fold change, log2(mean ${b} / mean ${a})`;
    case 'range': return 'range of the group means (largest minus smallest)';
    case 'log2_range': return 'log2 of the largest group mean over the smallest';
    default: return `${r.test_used === 'spearman' ? 'Spearman rho' : 'Pearson r'}`;
  }
}

// Values near the limits of double precision overflow or underflow in sums of squares and in axis arithmetic: say so.
function checkMagnitude(ds, names) {
  for (const n of names) {
    const v = ds.columns[n]; if (!v || ds.meta.find((c) => c.name === n)?.type !== 'continuous') continue;
    let mx = 0, mn = Infinity;
    for (const x of v) { if (typeof x !== 'number' || !Number.isFinite(x) || x === 0) continue; const a = Math.abs(x); if (a > mx) mx = a; if (a < mn) mn = a; }
    if (mx > 1e100 || mn < 1e-100) throw new Error(`'${n}' holds values beyond 1e100 or below 1e-100 in size; rescale the column (for example divide by a constant in a formula column) before analyzing it`);
  }
}

export default {
  name: 'response_screening',
  title: 'Response Screening',
  description: 'Response Screening for many responses at once: screen many genes ' +
    'or analytes (the Y columns) against one grouping or continuous column (X) and find which columns differ, with the false discovery ' +
    'rate (FDR) controlled across all of them. Use for differential expression, top hits among hundreds or thousands of genes, volcano ' +
    'plot, FDR p-values. Y: y="all_numeric" (default) or a list of column names, narrowed or selected in bulk by y_pattern, a regular ' +
    'expression such as "^gene_". X: nominal (two or more levels) or continuous. For each Y column the tool reports the group means, the ' +
    'effect (second level minus first, levels sorted; log2 fold change of the group means unless log2_data=true, then the difference), the ' +
    'test statistic, the raw p-value, the FDR-adjusted p-value (fdr_method BH default, BY, bonferroni, holm), the rank, and a significant ' +
    'flag. test: t, welch (default for two levels), anova (default for 3+ levels), wilcoxon, kruskal, correlation (Pearson, default for a ' +
    'continuous X), spearman; with two levels and paired_by (a pair id column, each id once per level) the paired t test or the signed ' +
    'rank test runs. alpha (0.05), fc_threshold (log2 fold change cut for the volcano, default 1), top (rows listed in the text). The tile ' +
    'draws the volcano plot (effect against -log10 p), the FDR p-value plot, the PValues table with bars, a column selection that can be ' +
    'sent back to Y by X, a Data Filter and a Rows panel. The Robust Fit option is not available. Call after load_table.',
  ext: '.slscr',
  mime: 'application/x-stemleaf-response-screening',
  ui: 'response_screening.html',
  promptHint: 'Screen many columns against a group with the volcano plot: the response_screening tool (dataset="ds_1", y_pattern="^gene_", x="group", filename="screen"); add test="wilcoxon", fdr_method="BY", paired_by="patient", log2_data=true, fc_threshold=1 as needed.',
  contextNumbers: ['n_significant_fdr'],
  input: {
    x: z.string().max(80).optional().describe('X, Factor: a nominal column with two or more levels, or a continuous column (default: the nominal column with the fewest levels, at least two)'),
    y: z.union([z.string().max(80), z.array(z.string().max(80)).max(MAX_Y)]).optional().describe('Y, Response columns: "all_numeric" (default) for every continuous column except X, or a list of column names'),
    y_pattern: z.string().max(200).optional().describe('Regular expression selecting Y columns by name among the continuous columns (for example "^gene_"); with y as a list it narrows that list'),
    paired_by: z.string().max(80).optional().describe('Pair id column for paired tests: X must have two levels and each id appears once per level (ids missing from one level are left out)'),
    test: z.enum(TESTS).optional().describe('t, welch (default for two levels), anova (default for 3+ levels), wilcoxon (rank sum), kruskal; correlation (default) or spearman when X is continuous. With 3+ levels t and welch run as anova and wilcoxon as kruskal.'),
    fdr_method: z.enum(FDR_METHODS).optional().describe('False discovery rate adjustment across all tested columns: BH (Benjamini-Hochberg, default), BY (Benjamini-Yekutieli), bonferroni, holm'),
    alpha: z.number().gt(0).lt(1).optional().describe('Significance level for the p-values and the FDR p-values (default 0.05)'),
    fc_threshold: z.number().min(0).optional().describe('Volcano plot effect threshold: log2 fold change (or difference of means when log2_data) a column must also reach to count as a hit (default 1; 0 with a continuous X, where the effect is the correlation r)'),
    log2_data: z.boolean().optional().describe('true when the values are already log2 (effect = difference of means); default false (effect = log2 of the ratio of group means, which needs positive means)'),
    robust: z.boolean().optional().describe('The Robust Fit option is not available here; true is accepted and ignored, and the text says so'),
    top: z.number().int().min(1).max(200).optional().describe('How many rows of the top hits table the text lists (default 10)'),
    x_nominal: z.boolean().optional().describe('Treat X as nominal even if it is numeric (for example a 0/1 coded group)'),
  },
  async run(spec, { ds, runR, columnsOf }) {
    const meta = (n) => {
      const m = ds.meta.find((c) => c.name === n);
      if (!m) throw new Error(`unknown column '${n}'; columns are: ${ds.names.slice(0, 40).join(', ')}${ds.names.length > 40 ? ', ...' : ''}`);
      return m;
    };
    const nLevels = (n) => new Set(ds.columns[n].filter((v) => v != null)).size;
    // ---- X (default: the nominal column with the fewest levels, two or more) ----
    let xname = spec.x;
    if (!xname) {
      const cand = ds.meta.filter((m) => m.type !== 'continuous').map((m) => ({ name: m.name, k: nLevels(m.name) })).filter((c) => c.k >= 2 && c.k <= MAX_LEVELS).sort((a, b) => a.k - b.k);
      if (!cand.length) throw new Error('x is required: no nominal column with two or more levels was found (pass x, a nominal or continuous column)');
      xname = cand[0].name;
    }
    const xm = meta(xname);
    const xtype = xm.type === 'continuous' && !spec.x_nominal ? 'continuous' : 'nominal';
    if (xtype === 'nominal' && nLevels(xname) > MAX_LEVELS) throw new Error(`'${xname}' has more than ${MAX_LEVELS} distinct levels; pick a column with fewer levels`);
    const pname = spec.paired_by || null;
    if (pname) { meta(pname); if (pname === xname) throw new Error('paired_by must differ from x'); }
    // ---- Y: a list, "all_numeric", and/or a name pattern; only continuous columns ----
    let re = null;
    if (spec.y_pattern) { try { re = new RegExp(spec.y_pattern); } catch (e) { throw new Error(`y_pattern is not a valid regular expression: ${e.message}`); } }
    const continuous = ds.meta.filter((m) => m.type === 'continuous' && m.name !== xname && m.name !== pname).map((m) => m.name);
    let ynames, skipped = 0;
    const yarg = spec.y;
    if (Array.isArray(yarg) && yarg.length) {
      ynames = [...new Set(yarg)].filter((n) => n !== xname && n !== pname);
      for (const n of ynames) if (meta(n).type !== 'continuous') throw new Error(`column '${n}' is nominal; Response Screening needs continuous Y columns`);
    } else if (typeof yarg === 'string' && yarg !== 'all_numeric' && yarg !== '') {
      if (meta(yarg).type !== 'continuous') throw new Error(`column '${yarg}' is nominal; Response Screening needs continuous Y columns`);
      ynames = yarg === xname || yarg === pname ? [] : [yarg];
    } else ynames = continuous;
    if (re) { const before = ynames.length; ynames = ynames.filter((n) => re.test(n)); skipped = before - ynames.length; }
    if (!ynames.length) throw new Error(re ? `no columns matched y_pattern /${spec.y_pattern}/ among the continuous columns${yarg && yarg !== 'all_numeric' ? ' of y' : ''} (columns: ${continuous.slice(0, 30).join(', ')}${continuous.length > 30 ? ', ...' : ''})` : 'no continuous Y columns to screen (load a table with numeric columns, or pass y)');
    if (ynames.length > MAX_Y) throw new Error(`at most ${MAX_Y} Y columns; got ${ynames.length}`);
    // ---- columns for R: X (and the pair id) as strings when nominal, so levels and ids read the same in both engines ----
    const cols = columnsOf(ds, ynames);
    cols[xname] = xtype === 'nominal' ? ds.columns[xname].map(str) : ds.columns[xname];
    if (pname) cols[pname] = ds.columns[pname].map(str);
    const args = { x: xname, x_type: xtype, y: ynames, fdr_method: spec.fdr_method ?? 'BH', alpha: spec.alpha ?? 0.05, fc_threshold: spec.fc_threshold ?? (xtype === 'continuous' ? 0 : 1), log2_data: !!spec.log2_data, detail_top: DETAIL_TOP };
    if (spec.test) args.test = spec.test;
    if (pname) args.paired_by = pname;
    checkMagnitude(ds, [xname, ...ynames]);
    const r = await runR('response_screening', cols, args);
    if (r.error) throw new Error(r.error);
    // ---- text ----
    const t = r.table, c = r.counts, top = spec.top ?? 10;
    const order = t.rank.map((rk, j) => [rk, j]).filter(([rk]) => rk != null).sort((a, b) => a[0] - b[0]).slice(0, top).map(([, j]) => j);
    const lv = r.levels ? ` (${r.levels.join(', ')})` : '';
    const pre = ynames.length > 6 ? `${ynames.slice(0, 4).join(', ')}, ... ${ynames[ynames.length - 1]}` : ynames.join(', ');
    let text = `Response Screening: ${ynames.length} Y column${ynames.length === 1 ? '' : 's'} (${pre}) by ${xname}${lv}${r.paired_by ? `, paired by ${r.paired_by}` : ''}, n ${r.n_rows} rows. ` +
      `Test: ${r.test_label}${r.note ? ` (${r.note})` : ''}. Effect = ${effectLabel(r)}. FDR method ${r.fdr_method}, alpha ${r.alpha}, effect threshold ${r.fc_threshold}. ` +
      `Tested ${c.tested} of ${ynames.length}; significant by raw p ${c.significant_raw}, by FDR p ${c.significant_fdr}, by FDR p and |effect| >= ${r.fc_threshold}: ${c.significant_both}` +
      (r.x_type === 'continuous' || (r.levels && r.levels.length > 2) ? '' : ` (${c.up} higher in ${r.levels[1]}, ${c.down} lower).`) + (r.x_type === 'continuous' || (r.levels && r.levels.length > 2) ? '.' : '');
    if (order.length) text += ` Top ${order.length} by p (column: effect, p, FDR p): ` + order.map((j) => `${t.column[j]}: ${sig(t.effect[j], 4)}, ${pTxt(t.p[j])}, ${pTxt(t.fdr_p[j])}${t.significant[j] ? '*' : ''}`).join('; ') + '. * = FDR p < alpha.';
    else text += ' No column produced a p-value (too few values, no variation or empty groups).';
    if (r.n_unpaired_dropped) text += ` ${r.n_unpaired_dropped} rows whose pair id is missing from the other level were left out.`;
    if (skipped && re) text += ` ${skipped} column${skipped === 1 ? '' : 's'} did not match y_pattern.`;
    if (spec.robust) text += ' Robust Fit is out of scope here: the standard test was used.';
    if (ds.filtered) text += ` Data Filter: ${ds.nrow} of ${ds.nrow_total} rows used.`;
    const outSpec = { ...spec, x: xname };
    return {
      text,
      spec: outSpec,
      structuredContent: {
        ...r, dataset: ds.id, n: r.n_rows, n_significant_fdr: c.significant_fdr, n_tested: c.tested, x_name: xname, y_names: ynames.length <= 50 ? ynames : undefined,
        robust_requested: !!spec.robust, available: ds.meta.map((m) => ({ name: m.name, type: m.type })), name: ds.name, top_columns: order.map((j) => t.column[j]),
      },
    };
  },
  async checks(call, ctx) {
    const out = [];
    const tile = this;
    const ok = (label, cond, detail) => out.push({ label, ok: !!cond, detail });
    const num = (v) => typeof v === 'number' && Number.isFinite(v);
    // ---- testdata/measures.csv: gene_a..gene_d by group (three levels) and by qc (two) ----
    const g1 = await call({ dataset: ctx.dataset2, filename: 'chk_rs', y_pattern: '^gene_', x: 'group' });
    const a = g1.structuredContent ?? {};
    ok('response_screening gene_ columns by group runs the F test and returns one row per gene with FDR p >= p', a.test_used === 'anova' && a.table?.column?.length === 4 && a.table.p.every((p, i) => num(p) && a.table.fdr_p[i] >= p - 1e-15 && a.table.fdr_p[i] <= 1), g1.content?.[0]?.text?.slice(0, 100));
    ok('response_screening group effects are non-negative ranges and gene_a differs strongly by group', a.effect_kind === 'log2_range' && a.table?.effect?.every((e) => e >= 0) && a.table.p[0] < 1e-10 && a.table.significant[0] === true, `p ${a.table?.p?.[0]}`);
    ok('response_screening text carries the counts, the top hits table and contextNumbers input n_significant_fdr', /Tested 4 of 4/.test(g1.content?.[0]?.text ?? '') && /Top 4 by p/.test(g1.content?.[0]?.text ?? '') && a.n_significant_fdr === a.counts?.significant_fdr && a.counts.significant_fdr >= 2);
    const g2 = await call({ dataset: ctx.dataset2, filename: 'chk_rs', y_pattern: '^gene_', x: 'qc', test: 'welch', log2_data: true });
    const b = g2.structuredContent ?? {};
    ok('response_screening by qc (two levels) is Welch with effect = pass minus fail, levels sorted', b.test_used === 'welch' && b.levels?.join() === 'fail,pass' && b.effect_kind === 'difference' && /pass minus fail/.test(g2.content?.[0]?.text ?? '') && b.table?.group_n?.length === 2 && b.table.group_n[0][0] + b.table.group_n[1][0] === 120);
    ok('response_screening difference equals the second group mean minus the first', Math.abs(b.table?.effect?.[0] - (b.table?.group_mean?.[1]?.[0] - b.table?.group_mean?.[0]?.[0])) < 1e-12, `effect ${b.table?.effect?.[0]}`);
    const gw = await call({ dataset: ctx.dataset2, filename: 'chk_rs', y: ['gene_a', 'gene_b'], x: 'group', test: 'kruskal', fdr_method: 'holm' });
    ok('response_screening kruskal with Holm on an explicit y list', gw.structuredContent?.test_used === 'kruskal' && gw.structuredContent?.table?.column?.join() === 'gene_a,gene_b' && gw.structuredContent?.fdr_method === 'holm' && gw.structuredContent.table.stat_df[0] === 2);
    // y_pattern selection
    const pat = await call({ dataset: ctx.dataset2, filename: 'chk_rs', y_pattern: '^gene_[ab]$', x: 'qc' });
    const all = await call({ dataset: ctx.dataset2, filename: 'chk_rs', y: 'all_numeric', x: 'qc' });
    ok('response_screening y_pattern picks the matching columns and all_numeric takes every continuous column except X', pat.structuredContent?.table?.column?.join() === 'gene_a,gene_b' && all.structuredContent?.table?.column?.join() === 'gene_a,gene_b,gene_c,gene_d,score', `${all.structuredContent?.table?.column?.join()}`);
    // continuous X
    const cor = await call({ dataset: ctx.dataset2, filename: 'chk_rs', y_pattern: '^gene_', x: 'score', test: 'spearman' });
    const co = cor.structuredContent ?? {};
    ok('response_screening continuous X runs Spearman with r in [-1, 1] as the effect', co.x_type === 'continuous' && co.test_used === 'spearman' && co.effect_kind === 'correlation' && co.table?.effect?.every((e) => Math.abs(e) <= 1) && co.table?.group_n == null, cor.content?.[0]?.text?.slice(0, 90));
    // ---- errors ----
    const e1 = await call({ dataset: ctx.dataset2, filename: 'chk_rs', y: ['gene_a', 'qc'], x: 'group' });
    ok('response_screening a nominal Y column is an error that names the column', e1.isError === true && /'qc' is nominal/.test(e1.content?.[0]?.text ?? ''), e1.content?.[0]?.text?.slice(0, 90));
    const e2 = await call({ dataset: ctx.dataset2, filename: 'chk_rs', y_pattern: '^gene_', x: 'group', filter: [{ column: 'group', in: ['ctrl'] }] });
    ok('response_screening X with one level (after a filter) is an error saying 2 levels are needed', e2.isError === true && /2 levels or more/.test(e2.content?.[0]?.text ?? ''), e2.content?.[0]?.text?.slice(0, 90));
    const e3 = await call({ dataset: ctx.dataset2, filename: 'chk_rs', y_pattern: '^nothing_', x: 'group' });
    ok('response_screening no column matching y_pattern is an error', e3.isError === true && /no columns matched/.test(e3.content?.[0]?.text ?? ''), e3.content?.[0]?.text?.slice(0, 90));
    const e4 = await call({ dataset: ctx.dataset2, filename: 'chk_rs', y_pattern: '^gene_', x: 'qc', test: 'correlation' });
    ok('response_screening correlation with a nominal X is an error', e4.isError === true && /needs a continuous X/.test(e4.content?.[0]?.text ?? ''));
    // ---- filter ----
    const f = await call({ dataset: ctx.dataset2, filename: 'chk_rs', y_pattern: '^gene_', x: 'qc', filter: [{ column: 'group', in: ['ctrl', 'high'] }] });
    ok('response_screening Data Filter on group narrows the rows and the text says so', f.structuredContent?.n < 120 && f.structuredContent?._nrow === f.structuredContent?.n && /Data Filter/.test(f.content?.[0]?.text ?? ''), `n ${f.structuredContent?.n}`);
    const rt = await call({ content: g2.structuredContent?._spec_hex, filename: 'chk_rs' });
    ok('response_screening reopens from its saved spec with the same test and column list', rt.structuredContent?.test_used === 'welch' && rt.structuredContent?.table?.column?.length === 4 && rt.structuredContent?.log2_data === true);
    // ---- synthetic: 200 columns, 20 with a known shift; run() called directly on an inline dataset ----
    const { runR } = await import('../lib/r.mjs');
    const columnsOf = (d, names) => Object.fromEntries(names.map((n) => [n, d.columns[n]]));
    const rng = (seed) => () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const gauss = (r) => Math.sqrt(-2 * Math.log(r() || 1e-12)) * Math.cos(2 * Math.PI * r());
    const mk = (nrow, extra = {}) => {
      const r = rng(2024); const grp = Array.from({ length: nrow }, (_, i) => (i % 2 ? 'treated' : 'control'));
      const columns = { grp, ...extra }; const names = ['grp', ...Object.keys(extra)];
      const meta = [{ name: 'grp', type: 'nominal', missing: 0 }, ...Object.keys(extra).map((n) => ({ name: n, type: n === 'pair' ? 'nominal' : 'continuous', missing: 0 }))];
      for (let j = 0; j < 200; j++) { const nm = `gene_${String(j + 1).padStart(3, '0')}`; columns[nm] = grp.map((g) => 8 + gauss(r) + (j < 20 && g === 'treated' ? 1.1 : 0)); names.push(nm); meta.push({ name: nm, type: 'continuous', missing: 0 }); }
      return { id: 'ds_syn', name: 'syn', nrow, names, columns, meta };
    };
    const syn = mk(60);
    const hit = (r) => r.table.significant.map((s, j) => (s ? j : -1)).filter((j) => j >= 0);
    const run = (d, s) => tile.run({ dataset: 'ds_syn', ...s }, { ds: d, runR, columnsOf });
    const bh = await run(syn, { x: 'grp', y_pattern: '^gene_', log2_data: true, fdr_method: 'BH' });
    const hbh = hit(bh.structuredContent), tp = hbh.filter((j) => j < 20).length, fp = hbh.length - tp;
    ok('response_screening synthetic 200 columns: the BH step recovers most of the 20 shifted columns with few false positives', tp >= 14 && fp <= 3, `${tp} of 20 recovered, ${fp} false positives`);
    const bon = await run(syn, { x: 'grp', y_pattern: '^gene_', log2_data: true, fdr_method: 'bonferroni' });
    const hol = await run(syn, { x: 'grp', y_pattern: '^gene_', log2_data: true, fdr_method: 'holm' });
    const nb = bon.structuredContent.counts.significant_fdr, nh = hol.structuredContent.counts.significant_fdr, nbh = bh.structuredContent.counts.significant_fdr;
    ok('response_screening Bonferroni is stricter than BH, and Holm is at least as strict as BH (and no stricter than Bonferroni)', nb < nbh && nh <= nbh && nh >= nb && nbh > 0, `BH ${nbh}, Holm ${nh}, Bonferroni ${nb}`);
    ok('response_screening adjusted p-values keep the order of the raw p-values and never fall below them', bh.structuredContent.table.p.every((p, i) => bh.structuredContent.table.fdr_p[i] >= p - 1e-15) && bon.structuredContent.table.fdr_p.every((p, i) => p >= bh.structuredContent.table.fdr_p[i] - 1e-12));
    // paired: 30 subjects measured twice, a per-subject offset that an unpaired test cannot remove
    const nP = 30; const ids = Array.from({ length: nP }, (_, i) => `p${i + 1}`); const r2 = rng(99); const off = ids.map(() => 3 * gauss(r2));
    const pd = mk(2 * nP, { pair: [...ids, ...ids] });
    pd.columns.grp = pd.columns.grp.map((_, i) => (i < nP ? 'pre' : 'post'));
    pd.names.filter((n) => /^gene_/.test(n)).forEach((n, j) => { pd.columns[n] = pd.columns[n].map((v, i) => 8 + off[i % nP] + (v - 8) * 0.4 + (j < 20 && i >= nP ? 0.7 : 0)); });
    const pr = await run(pd, { x: 'grp', paired_by: 'pair', y_pattern: '^gene_', log2_data: true });
    const un = await run(pd, { x: 'grp', y_pattern: '^gene_', log2_data: true });
    ok('response_screening paired t test on paired data finds the shifted columns that the unpaired test misses', pr.structuredContent.test_used === 'paired_t' && pr.structuredContent.counts.significant_fdr >= 12 && pr.structuredContent.counts.significant_fdr > un.structuredContent.counts.significant_fdr + 5, `paired ${pr.structuredContent.counts.significant_fdr}, unpaired ${un.structuredContent.counts.significant_fdr}`);
    // correlation with a continuous X on 200 columns: 20 follow x
    const cd = mk(60, { dose: Array.from({ length: 60 }, (_, i) => i / 6) });
    cd.names.filter((n) => /^gene_/.test(n)).forEach((n, j) => { cd.columns[n] = cd.columns[n].map((v, i) => v - (j < 20 && cd.columns.grp[i] === 'treated' ? 1.1 : 0) + (j < 20 ? 0.45 * cd.columns.dose[i] : 0)); });
    const cr = await run(cd, { x: 'dose', y_pattern: '^gene_' });
    const hc = hit(cr.structuredContent), tc = hc.filter((j) => j < 20).length;
    ok('response_screening correlation mode with a continuous X recovers the columns that follow X', cr.structuredContent.test_used === 'correlation' && tc >= 16 && hc.length - tc <= 3 && cr.structuredContent.table.effect.slice(0, 20).every((v) => v > 0), `${tc} of 20, ${hc.length - tc} extra`);
    // missing values: some cells empty, one column nearly empty, handled per column
    const md = mk(60);
    md.columns.gene_001 = md.columns.gene_001.map((v, i) => (i % 7 === 0 ? null : v)); md.columns.gene_002 = md.columns.gene_002.map((v, i) => (i < 58 ? null : v));
    const mr = await run(md, { x: 'grp', y_pattern: '^gene_', log2_data: true });
    const mt = mr.structuredContent.table;
    ok('response_screening missing values are dropped per column; a column with too few values gets no p-value and is left out of the FDR count', mt.n[0] === 60 - Math.ceil(60 / 7) && mt.p[1] === null && mt.fdr_p[1] === null && mr.structuredContent.counts.tested === 199 && mt.rank[1] === null, `n ${mt.n[0]}, p2 ${mt.p[1]}, tested ${mr.structuredContent.counts.tested}`);
    // robust is accepted and said to be out of scope
    const rb = await run(syn, { x: 'grp', y_pattern: '^gene_', robust: true });
    ok('response_screening robust=true is ignored and the text says Robust Fit is out of scope', /Robust Fit .*out of scope/.test(rb.text));
    return out;
  },
};
