import { z } from 'zod';

const MAX_COLUMNS = 2000; // the frame draws only the strongest loading vectors when there are many variables
const MAX_POINTS = 1500; // score rows shipped to the frame; eigenvalues always use every complete row

function pickColumns(ds, requested) {
  const continuous = ds.meta.filter((m) => m.type === 'continuous').map((m) => m.name);
  const cols = requested?.length ? [...new Set(requested)] : continuous;
  for (const c of cols) {
    const m = ds.meta.find((x) => x.name === c);
    if (!m) throw new Error(`unknown column '${c}'; columns are: ${ds.names.join(', ')}`);
    if (m.type !== 'continuous') throw new Error(`column '${c}' is nominal; Principal Components needs continuous columns`);
  }
  if (cols.length < 2) throw new Error('need at least 2 continuous columns (pass columns, or load a table with 2 or more numeric columns)');
  if (cols.length > MAX_COLUMNS) throw new Error(`at most ${MAX_COLUMNS} columns; got ${cols.length}`);
  return cols;
}

function thinIndex(n) {
  if (n <= MAX_POINTS) return null;
  return Array.from({ length: MAX_POINTS }, (_, k) => Math.floor((k * n) / MAX_POINTS));
}

// Degenerate inputs get a plain message before R or the JavaScript port can fail in their own words.
function checkMulti(ds, cols, what, minRows, needVariation) {
  const keep = [];
  for (let i = 0; i < ds.nrow; i++) if (cols.every((c) => typeof ds.columns[c][i] === 'number' && Number.isFinite(ds.columns[c][i]))) keep.push(i);
  if (keep.length < minRows) throw new Error(`${what} needs at least ${minRows} rows with a value in every chosen column; found ${keep.length}`);
  if (!needVariation) return;
  for (const c of cols) {
    let mn = Infinity, mx = -Infinity, small = Infinity;
    for (const i of keep) { const v = ds.columns[c][i]; if (v < mn) mn = v; if (v > mx) mx = v; const a = Math.abs(v); if (a > 0 && a < small) small = a; }
    if (mn === mx) throw new Error(`'${c}' is constant (${mn}) among the ${keep.length} complete rows; ${what} needs every column to vary`);
    if (Math.max(Math.abs(mn), Math.abs(mx)) > 1e100 || small < 1e-100) throw new Error(`'${c}' holds values beyond 1e100 or below 1e-100 in size; rescale the column (for example divide by a constant in a formula column) before ${what}`);
  }
}

export default {
  name: 'principal_components',
  title: 'Principal Components',
  description: 'Principal Components report for a loaded dataset: eigenvalue table with percent bars, score plot, ' +
    'loading plot with component selectors, scree plot, eigenvectors, 3D score and loading plots, a biplot and Outlier Analysis ' +
    '(Hotelling T-square and DModX). Pass columns (default: all continuous) and ' +
    'on_covariances=true for an analysis on covariances instead of correlations. The text result gives n, the columns and ' +
    'the first three eigenvalues with cumulative percent. Call after load_table.',
  ext: '.slpca',
  mime: 'application/x-stemleaf-pca',
  ui: 'principal_components.html',
  promptHint: 'PCA with score and loading plots: the principal_components tool (dataset="ds_1", columns=["a","b","c"], filename="my_pca").',
  contextNumbers: ['n_columns', 'pc1_percent', 'cum_percent_2', 'n_selected', 'n_outliers'],
  input: {
    columns: z.array(z.string().max(80)).max(MAX_COLUMNS).optional().describe('Continuous columns to analyze (Y, Columns); default: all continuous columns'),
    on_covariances: z.boolean().optional().describe('Extract components from the covariance matrix instead of the correlation matrix'),
    components: z.array(z.number().int().min(1).max(6)).max(3).optional().describe('Components on the three axes of the 3D score and loading plots (default 1, 2, 3)'),
    plane: z.array(z.number().int().min(1).max(6)).max(2).optional().describe('Components of the 2D score plot, loading plot and biplot (default 1, 2)'),
    color_by: z.string().max(80).optional().describe('Nominal column (at most 30 levels) that colors the score points'),
    outlier_k: z.number().int().min(1).max(6).optional().describe('Number of components used by Outlier Analysis (default 3, or fewer when there are fewer)'),
    show: z.array(z.enum(['scree', 'vectors', 's3d', 'l3d', 'biplot', 'outliers'])).max(8).optional().describe('Report nodes shown besides the eigenvalues and the 2D plots'),
  },
  async run(spec, { ds, runR, columnsOf }) {
    const cols = pickColumns(ds, spec.columns);
    checkMulti(ds, cols, 'Principal components', Math.max(4, cols.length + 1), true);
    const onCov = spec.on_covariances === true;
    const r = await runR('pca_ext', columnsOf(ds, cols), { columns: cols, on_covariances: onCov });
    if (r.error) throw new Error(r.error);
    const idx = thinIndex(r.n);
    const thin = (a) => (a && idx ? idx.map((i) => a[i]) : a);
    const scores = r.scores.map(thin);
    const e = r.eigenvalues;
    const o = r.outliers;
    const outliers = { alpha: o.alpha, k_max: o.k_max, t2: o.t2.map(thin), t2_ucl: o.t2_ucl, t2_over: o.t2_over, dmodx: o.dmodx.map(thin), dmodx_ucl: o.dmodx_ucl, dmodx_over: o.dmodx_over };
    // Nominal columns (2 to 30 levels) aligned with the complete-case rows, so the frame can color points without a round trip.
    const keep = [];
    for (let i = 0; i < ds.nrow; i++) if (cols.every((c) => ds.columns[c][i] != null)) keep.push(i);
    const groups = {};
    if (keep.length === r.n) {
      for (const m of ds.meta) {
        if (m.type !== 'nominal') continue;
        const vals = keep.map((i) => (ds.columns[m.name][i] == null ? '(missing)' : String(ds.columns[m.name][i])));
        const levels = new Set(vals);
        if (levels.size >= 2 && levels.size <= 30 && levels.size < vals.length) groups[m.name] = thin(vals);
      }
    }
    // Spec fields the frame keeps as the source of truth, sanitized so a saved spec never breaks on a different dataset.
    const m = Math.min(6, e.length);
    const valid = (a) => a.filter((c, j) => Number.isInteger(c) && c >= 1 && c <= m && a.indexOf(c) === j);
    const pickComps = (a, size, dflt) => (Array.isArray(a) && valid(a).length >= size ? valid(a).slice(0, size) : dflt);
    const extra = {};
    if (spec.components) extra.components = pickComps(spec.components, Math.min(3, m), [1, 2, 3].slice(0, m));
    if (spec.plane) extra.plane = pickComps(spec.plane, 2, [1, 2]);
    if (spec.color_by && groups[spec.color_by]) extra.color_by = spec.color_by;
    if (Number.isInteger(spec.outlier_k)) extra.outlier_k = Math.max(1, Math.min(o.k_max, spec.outlier_k));
    if (Array.isArray(spec.show)) extra.show = spec.show.slice(0, 8);
    const top = e.slice(0, 3).map((x) => `${x.number}) ${x.eigenvalue.toFixed(4)} (${x.percent.toFixed(1)}%, cum ${x.cum_percent.toFixed(1)}%)`);
    const rowsNote = ds.filtered ? `${ds.nrow} rows after the filter (of ${ds.nrow_total})` : `${ds.nrow}`;
    const text = `Principal Components on ${r.on}: n=${r.n} complete rows of ${rowsNote}, ${cols.length} columns (${cols.join(', ')}). ` +
      `Eigenvalues: ${top.join('; ')}.`;
    return {
      text,
      spec: { dataset: spec.dataset, columns: cols, on_covariances: onCov, ...(spec.filter?.length ? { filter: spec.filter } : {}), ...(spec.axes && typeof spec.axes === 'object' ? { axes: spec.axes } : {}), ...extra },
      structuredContent: {
        dataset: ds.id, name: ds.name, nrow_total: ds.nrow, n: r.n, columns: r.columns, on: r.on, on_covariances: onCov,
        eigenvalues: e, eigenvectors: r.eigenvectors, loadings: r.loadings, scores, points_shown: idx ? idx.length : r.n, row_index: idx,
        outliers, groups, available: ds.meta.map((mm) => ({ name: mm.name, type: mm.type })),
      },
    };
  },
  async checks(call, ctx) {
    const ds = ctx.dataset2; // measures.csv: 120 rows, five numeric columns, nominal group (3 levels), qc, sample
    const r = await call({ dataset: ds, filename: 'chk_pca' });
    const sc = r.structuredContent ?? {};
    const e = sc.eigenvalues ?? [];
    const last = e[e.length - 1];
    const sumEig = e.reduce((s, x) => s + x.eigenvalue, 0);
    const sumPct = e.reduce((s, x) => s + x.percent, 0);
    const sub = await call({ dataset: ds, columns: ['gene_a', 'gene_b', 'gene_c'], filename: 'chk_pca_sub' });
    const ss = sub.structuredContent ?? {};
    const cov = await call({ dataset: ds, on_covariances: true, filename: 'chk_pca_cov' });
    const cs = cov.structuredContent ?? {};
    const flt = await call({ dataset: ds, filter: [{ column: 'group', in: ['ctrl'] }], filename: 'chk_pca_filter' });
    const fs = flt.structuredContent ?? {};
    const spc = await call({ dataset: ds, components: [2, 3, 4], plane: [3, 1], color_by: 'group', outlier_k: 2, show: ['s3d', 'outliers'], filename: 'chk_pca_spec' });
    const sp = spc.structuredContent?._spec ?? {};
    const bad = await call({ dataset: ds, components: [1, 2, 6], plane: [2, 2], color_by: 'sample', outlier_k: 6, filename: 'chk_pca_spec_bad' });
    const bp = bad.structuredContent?._spec ?? {};
    const l0 = sc.loadings?.[0]?.[0]; const v0 = sc.eigenvectors?.[0]?.[0];
    const o = sc.outliers ?? {}; const n = sc.n;
    const finite3 = [0, 1, 2].every((j) => sc.scores?.[j]?.length === 120 && sc.scores[j].every(Number.isFinite)) && sc.loadings?.every((row) => row.length >= 3);
    const g = sc.groups ?? {};
    const text = r.content?.[0]?.text ?? '';
    return [
      { label: 'pca cumulative percent ends at 100', ok: !!last && Math.abs(last.cum_percent - 100) < 1e-6, detail: `${last?.cum_percent}` },
      { label: 'pca percents sum to 100 and eigenvalues sum to the column count (correlations)', ok: Math.abs(sumPct - 100) < 1e-6 && Math.abs(sumEig - 5) < 1e-6 && sc.on === 'Correlations', detail: `sum=${sumEig.toFixed(4)}` },
      { label: 'pca n equals the complete cases and scores cover them', ok: sc.n === 120 && sc.scores?.length === 5 && sc.scores?.[0]?.length === 120, detail: `n=${sc.n}` },
      { label: 'pca honors the column subset', ok: ss.columns?.join() === 'gene_a,gene_b,gene_c' && ss.eigenvalues?.length === 3 && ss.loadings?.length === 3 && ss.loadings?.[0]?.length === 3, detail: ss.columns?.join() },
      { label: 'pca on_covariances changes the eigenvalues', ok: cs.on === 'Covariances' && cs.eigenvalues?.[0]?.eigenvalue > 10 * e[0]?.eigenvalue && /on Covariances/.test(cov.content?.[0]?.text ?? ''), detail: `${cs.eigenvalues?.[0]?.eigenvalue?.toFixed?.(3)} vs ${e[0]?.eigenvalue?.toFixed?.(3)}` },
      { label: 'pca filter group in [ctrl] gives n=40 and keeps the filter in the spec', ok: fs.n === 40 && fs._nrow === 40 && fs._nrow_total === 120 && fs.scores?.[0]?.length === 40 && fs._spec?.filter?.[0]?.column === 'group', detail: `n=${fs.n}` },
      { label: 'pca ships what the 3D plots need: three finite score columns, loadings and group values aligned to the rows', ok: finite3 && g.group?.length === 120 && new Set(g.group).size === 3 && g.qc?.length === 120 && !('sample' in g), detail: `groups ${Object.keys(g).join(',')}` },
      { label: 'pca T-square has n values per component count, sums to k(n-1), DModX is undefined at k=p', ok: o.t2?.length === 5 && o.t2.every((v, k) => v.length === n && Math.abs(v.reduce((a, b) => a + b, 0) - (k + 1) * (n - 1)) < 1e-6) && o.t2_ucl?.every((u) => u > 0) && o.dmodx?.[0]?.length === n && o.dmodx?.[4] === null && Math.abs(o.t2[0][0] - sc.scores[0][0] ** 2 / e[0].eigenvalue) < 1e-9, detail: `ucl3=${o.t2_ucl?.[2]?.toFixed?.(3)} over=${o.t2_over?.[2]}` },
      { label: 'pca component selectors, color column, outlier count and shown nodes honor the spec; invalid ones fall back', ok: JSON.stringify(sp.components) === '[2,3,4]' && JSON.stringify(sp.plane) === '[3,1]' && sp.color_by === 'group' && sp.outlier_k === 2 && JSON.stringify(sp.show) === '["s3d","outliers"]' && JSON.stringify(bp.components) === '[1,2,3]' && JSON.stringify(bp.plane) === '[1,2]' && bp.color_by === undefined && bp.outlier_k === 5, detail: JSON.stringify(sp).slice(0, 90) },
      { label: 'pca loadings equal eigenvector times sqrt(eigenvalue)', ok: Math.abs(l0 - v0 * Math.sqrt(e[0].eigenvalue)) < 1e-9 },
      { label: 'pca text lists n, columns and three eigenvalues with cumulative percent', ok: /n=120/.test(text) && (text.match(/cum \d/g) ?? []).length === 3, detail: text.slice(0, 60) },
    ];
  },
};
