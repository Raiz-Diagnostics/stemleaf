import { z } from 'zod';
// No Node imports at module level: this module is also embedded in saved documents and in the Workbench (lib/ui.mjs toolSource
// skips a module that imports from 'node:'). The checks below load what they need with a dynamic import when they run.

// Chart Builder tile: the server ships the raw columns (capped) plus the initial zone assignment; every plot
// (points, lowess smoother, line of fit, bars, box plots, histograms, trellis splits, pages) is computed in the
// frame, so interactions never round-trip. R is not used.

export const MAX_ROWS = 5000;
export const ZONES = ['x', 'y', 'group_x', 'group_y', 'wrap', 'page', 'color', 'overlay'];
export const ZONE_LABEL = { x: 'X', y: 'Y', group_x: 'Group X', group_y: 'Group Y', wrap: 'Wrap', page: 'Page', color: 'Color', overlay: 'Overlay' };
export const ELEMENTS = ['points', 'smoother', 'fit', 'bar', 'box', 'histogram', 'caption'];
const ELEMENT_ALIAS = {
  point: 'points', scatter: 'points', smooth: 'smoother', lowess: 'smoother', loess: 'smoother', spline: 'smoother',
  line_of_fit: 'fit', lineoffit: 'fit', fit_line: 'fit', regression: 'fit', linear: 'fit', line: 'fit',
  bars: 'bar', mean: 'bar', boxplot: 'box', box_plot: 'box', hist: 'histogram', caption_box: 'caption', captionbox: 'caption', summary: 'caption',
};

const col = (what) => z.string().max(80).optional().describe(what);

/** Default element for the modeling types in X and Y ('c' continuous, 'n' nominal, null empty). */

// Values near the limits of double precision overflow or underflow in sums of squares and in axis arithmetic: say so.
function checkMagnitude(ds, names) {
  for (const n of names) {
    const v = ds.columns[n]; if (!v || ds.meta.find((c) => c.name === n)?.type !== 'continuous') continue;
    let mx = 0, mn = Infinity;
    for (const x of v) { if (typeof x !== 'number' || !Number.isFinite(x) || x === 0) continue; const a = Math.abs(x); if (a > mx) mx = a; if (a < mn) mn = a; }
    if (mx > 1e100 || mn < 1e-100) throw new Error(`'${n}' holds values beyond 1e100 or below 1e-100 in size; rescale the column (for example divide by a constant in a formula column) before analyzing it`);
  }
}

export function defaultElement(xt, yt) {
  if (xt === 'c' && yt === 'c') return 'points+smoother';
  if (xt === 'c' && !yt) return 'histogram';
  if (yt === 'c' && !xt) return 'points';
  if ((xt === 'n' && yt === 'c') || (yt === 'n' && xt === 'c')) return 'points';
  if ((xt === 'n' && !yt) || (yt === 'n' && !xt)) return 'bar';
  if (xt === 'n' && yt === 'n') return 'points';
  return '';
}

/** Normalizes "Points + Smoother", "points,smoother", "line of fit" ... to the canonical "a+b" form. */
export function parseElement(s) {
  if (s == null || String(s).trim() === '') return '';
  const out = [];
  for (const raw of String(s).toLowerCase().split(/[+,;|]/)) {
    const tok = raw.trim().replace(/\s+/g, '_');
    if (!tok) continue;
    const key = ELEMENTS.includes(tok) ? tok : ELEMENT_ALIAS[tok];
    if (!key) throw new Error(`unknown element '${raw.trim()}'; valid elements are ${ELEMENTS.join(', ')} (combine with +)`);
    if (!out.includes(key)) out.push(key);
  }
  return out.join('+');
}

/** First `cap` rows of the named columns. */
export function sliceColumns(columns, names, nrow, cap = MAX_ROWS) {
  const n = Math.min(nrow, cap);
  const data = {};
  for (const name of names) data[name] = columns[name].length > n ? columns[name].slice(0, n) : columns[name];
  return { data, n, truncated: n < nrow };
}

function compactSpec(spec) {
  const out = {};
  for (const [k, v] of Object.entries(spec)) if (v !== undefined && v !== null && v !== '') out[k] = v;
  return out;
}

export default {
  name: 'graph_builder',
  title: 'Chart Builder',
  description: 'Open a Chart Builder tile: a drag-and-drop canvas with the drop zones X, Y, Group X, Group Y, ' +
    'Wrap, Page, Color and Overlay around the graph, and the elements Points, Smoother, Line of Fit, Bar, Box Plot and ' +
    'Histogram. Continuous X and Y default to points plus a smoother; nominal X gives jittered points, bars of means ' +
    'or box plots; Group X / Group Y / Wrap trellis the graph by a nominal column; Page steps through the levels of a ' +
    'column one at a time; Overlay draws one colored series per level. The user rearranges everything in the tile ' +
    'without further calls; pass x/y (and any zones) to open with a layout. Call after load_table. Ships at most ' +
    `${MAX_ROWS} rows to the tile.`,
  ext: '.slgraph',
  mime: 'application/x-stemleaf-graph',
  ui: 'graph_builder.html',
  promptHint: 'Open a Chart Builder (drag-and-drop zones, trellis, pages) with the graph_builder tool (dataset="ds_1", filename="my_graph", x="height", y="weight").',
  contextNumbers: ['nrow', 'npanels'],
  input: {
    x: col('Column for the X zone (horizontal axis)'),
    y: col('Column for the Y zone (vertical axis)'),
    group_x: col('Nominal column for the Group X zone: one panel column per level'),
    group_y: col('Nominal column for the Group Y zone: one panel row per level'),
    wrap: col('Nominal column for the Wrap zone: one panel per level laid out in a grid (replaces Group X)'),
    page: col('Column for the Page zone: the tile shows one level at a time with a page selector'),
    color: col('Column for the Color zone: nominal gives a categorical palette, continuous a blue-to-red gradient'),
    overlay: col('Nominal column for the Overlay zone: a separate colored series per level with a legend'),
    element: z.string().max(80).optional().describe('Elements to draw, joined with +: points, smoother, fit, bar, box, histogram, caption (a Caption Box with summaries of the continuous variable). Default depends on the X/Y types (points+smoother for two continuous columns).'),
    page_level: z.string().max(200).optional().describe('Level of the Page column to show first'),
    bandwidth: z.number().min(0.1).max(1).optional().describe('Smoother span (fraction of points per local fit), default 0.5'),
    fit_band: z.boolean().optional().describe('Draw the 95% confidence band with the line of fit (default true)'),
    bar_stat: z.enum(['mean', 'sum', 'median', 'count']).optional().describe('Bar summary statistic (default mean)'),
    error_bars: z.enum(['none', 'sem', 'sd', 'ci']).optional().describe('Error bars on bars of means (default none)'),
    outliers: z.boolean().optional().describe('Show box plot outliers (default true)'),
    bins: z.number().int().min(2).max(200).optional().describe('Histogram bin count (default chosen from n)'),
    jitter: z.enum(['auto', 'none']).optional().describe('Jitter points on a nominal axis (default auto)'),
    marker_size: z.number().min(0).max(8).optional().describe('Point marker radius in pixels; 0 or omitted chooses by row count'),
    marker_shape: z.enum(['circle', 'square', 'triangle']).optional().describe('Point marker shape (default circle)'),
    transparency: z.number().min(0).max(0.9).optional().describe('Point transparency from 0 (opaque) to 0.9 (default 0.18)'),
    jitter_amount: z.number().min(0).max(1).optional().describe('How far jittered points spread within a level, 0 to 1 (default 0.6)'),
    smoother_band: z.boolean().optional().describe('Draw an approximate 95% confidence band with the smoother (default false)'),
    fit_degree: z.number().int().min(1).max(3).optional().describe('Line of fit polynomial degree: 1 linear, 2 quadratic, 3 cubic (default 1)'),
    box_style: z.enum(['outlier', 'quantile']).optional().describe('Box plot style: outlier (1.5 IQR whiskers, outliers drawn) or quantile (whiskers at the 10th and 90th percentiles)'),
    box_mean: z.boolean().optional().describe('Mark the mean on box plots with a diamond (default false)'),
    hist_stat: z.enum(['count', 'density']).optional().describe('Histogram scale: counts or density (default counts)'),
    caption_stats: z.string().max(40).optional().describe('Caption Box summaries of the continuous variable, comma separated from mean, median, n, sd (default mean)'),
    caption_pos: z.enum(['tl', 'tr', 'bl', 'br']).optional().describe('Caption Box corner: tl, tr, bl or br (default tr)'),
    palette: z.enum(['default', 'pastel']).optional().describe('Color theme for Overlay and nominal Color: default or pastel'),
    lock_scales: z.boolean().optional().describe('Keep the axes fixed when the filter or page changes (default false)'),
    done: z.boolean().optional().describe('Open in presentation mode (control panel hidden)'),
  },
  async run(spec, { ds }) {
    const zones = {};
    for (const zn of ZONES) {
      const v = spec[zn];
      if (v == null || v === '') { zones[zn] = null; continue; }
      if (!Object.prototype.hasOwnProperty.call(ds.columns, v)) throw new Error(`unknown column '${v}' for ${ZONE_LABEL[zn]}; columns are: ${ds.names.join(', ')}`);
      zones[zn] = v;
    }
    checkMagnitude(ds, Object.values(zones).filter(Boolean));
    if (zones.wrap && zones.group_x) zones.group_x = null; // Wrap replaces Group X
    const typeOf = (name) => (name ? (ds.meta.find((m) => m.name === name)?.type === 'continuous' ? 'c' : 'n') : null);
    const element = spec.element != null && spec.element !== '' ? parseElement(spec.element) : defaultElement(typeOf(zones.x), typeOf(zones.y));
    const { data, n, truncated } = sliceColumns(ds.columns, ds.names, ds.nrow);
    // Page level: nominal levels sort the way the frame sorts them (numeric-aware), so page 1 is the first one the
    // user sees. A continuous Page column is split into intervals in the frame, which picks its own first page.
    let pageLevel = null;
    if (zones.page) {
      const nominal = typeOf(zones.page) === 'n';
      const levels = nominal ? [...new Set(data[zones.page].filter((v) => v != null).map(String))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })) : [];
      const want = spec.page_level != null ? String(spec.page_level) : null;
      pageLevel = want != null && (!nominal || levels.includes(want)) ? want : (levels[0] ?? null);
    }
    const outSpec = compactSpec({ ...spec, ...zones, element, page_level: pageLevel });
    const assigned = ZONES.filter((zn) => zones[zn]).map((zn) => `${ZONE_LABEL[zn]}=${zones[zn]}`);
    const text = `Chart Builder: ${ds.id} ${ds.name}, ${n} rows` +
      (ds.filtered ? ` (filtered from ${ds.nrow_total})` : '') +
      (truncated ? ` (the tile shows only the first ${MAX_ROWS} of ${ds.nrow})` : '') + '; ' +
      (assigned.length ? `${assigned.join(', ')}${pageLevel != null ? ` (page ${pageLevel})` : ''}, element=${element || 'none'}.`
        : 'no variables assigned yet; the user can drag columns onto the zones in the tile.');
    return {
      text,
      spec: outSpec,
      structuredContent: {
        dataset: ds.id, name: ds.name, nrow: n, nrow_total: ds.nrow, truncated, max_rows: MAX_ROWS,
        columns: ds.meta, data, zones, element, page_level: pageLevel,
      },
    };
  },
  async checks(call, ctx) {
    const out = [];
    const a = await call({ dataset: ctx.dataset, filename: 'chk_gb', x: 'height', y: 'weight' });
    const sa = a.structuredContent ?? {};
    out.push({ label: 'graph_builder returns column meta and raw columns', ok: sa.columns?.length === 5 && sa.data?.height?.length === 48 && sa.data?.sex?.[0] === 'F' && sa.nrow === 48, detail: `${sa.columns?.length} columns, ${sa.data?.height?.length} rows` });
    out.push({ label: 'graph_builder honors x/y and defaults to points+smoother', ok: sa.zones?.x === 'height' && sa.zones?.y === 'weight' && sa.element === 'points+smoother' && /X=height, Y=weight/.test(a.content?.[0]?.text ?? ''), detail: a.content?.[0]?.text?.slice(0, 90) });
    // The server-side Data Filter narrows the rows that are shipped (the tile can also filter further, client side).
    const filt = await call({ dataset: ctx.dataset, filename: 'chk_gb', x: 'height', y: 'weight', filter: [{ column: 'sex', in: ['F'] }] });
    const sf = filt.structuredContent ?? {}; const nF = (sa.data?.sex ?? []).filter((s) => s === 'F').length;
    out.push({ label: 'graph_builder filter argument reduces the shipped rows', ok: nF > 0 && nF < 48 && sf.nrow === nF && sf.data?.sex?.every((s) => s === 'F') && sf._nrow === nF && sf._nrow_total === 48 && /filtered from 48/.test(filt.content?.[0]?.text ?? ''), detail: `${sf.nrow} of ${sf._nrow_total} rows` });
    const hist = await call({ dataset: ctx.dataset, filename: 'chk_gb', x: 'height' });
    out.push({ label: 'graph_builder defaults to a histogram when only a continuous X is assigned', ok: hist.structuredContent?.element === 'histogram' });
    const alias = await call({ dataset: ctx.dataset, filename: 'chk_gb', x: 'sex', y: 'height', element: 'Points + Box Plot' });
    out.push({ label: 'graph_builder parses element names (Points + Box Plot -> points+box)', ok: alias.structuredContent?.element === 'points+box' });
    const bad = await call({ dataset: ctx.dataset, filename: 'chk_gb', x: 'nope' });
    out.push({ label: 'graph_builder rejects an unknown column and lists the real ones', ok: bad.isError === true && /unknown column 'nope'/.test(bad.content?.[0]?.text ?? '') && /height/.test(bad.content?.[0]?.text ?? '') });
    // Row cap: call run() directly on a synthetic 6000-row dataset (a tile check cannot reach load_table).
    const big = 6000; const v = Array.from({ length: big }, (_, i) => i);
    const fake = { id: 'ds_fake', name: 'big', nrow: big, names: ['v', 'g'], columns: { v, g: v.map((i) => (i % 2 ? 'a' : 'b')) }, meta: [{ name: 'v', type: 'continuous', missing: 0 }, { name: 'g', type: 'nominal', missing: 0 }] };
    const capped = await this.run({ dataset: 'ds_fake', x: 'g', y: 'v' }, { ds: fake });
    out.push({ label: `graph_builder caps the shipped rows at ${MAX_ROWS} and says so`, ok: capped.structuredContent.data.v.length === MAX_ROWS && capped.structuredContent.truncated === true && new RegExp(`first ${MAX_ROWS} of ${big}`).test(capped.text), detail: capped.text.slice(0, 80) });
    // Saved-spec round trip with page and group zones (dataset2 = measures.csv).
    if (ctx.dataset2) {
      const first = await call({ dataset: ctx.dataset2, filename: 'chk_gb2', x: 'gene_a', y: 'score', group_x: 'group', page: 'qc', page_level: 'fail', overlay: 'group' });
      const hex = first.structuredContent?._spec_hex;
      const again = await call({ content: hex, filename: 'chk_gb2' });
      const s2 = again.structuredContent ?? {};
      out.push({ label: 'graph_builder reopens from a saved spec with page and group zones', ok: !!hex && s2.zones?.group_x === 'group' && s2.zones?.page === 'qc' && s2.page_level === 'fail' && s2.zones?.overlay === 'group' && s2.data?.score?.length === 120, detail: `spec ${hex?.length ?? 0} hex chars` });
      const wrapped = await call({ dataset: ctx.dataset2, filename: 'chk_gb2', x: 'gene_a', y: 'score', group_x: 'group', wrap: 'qc' });
      out.push({ label: 'graph_builder lets Wrap replace Group X', ok: wrapped.structuredContent?.zones?.wrap === 'qc' && wrapped.structuredContent?.zones?.group_x === null });
    }
    // Element properties (the left-side options) are part of the spec: they survive the hex round trip.
    const props = { marker_shape: 'square', marker_size: 4, transparency: 0.4, jitter_amount: 0.3, smoother_band: true, fit_degree: 2, box_style: 'quantile', box_mean: true, hist_stat: 'density', caption_stats: 'mean,n', caption_pos: 'bl', palette: 'pastel', lock_scales: true, bar_stat: 'median', error_bars: 'sd', bins: 8 };
    const pr1 = await call({ dataset: ctx.dataset, filename: 'chk_gb_props', x: 'height', y: 'weight', element: 'points+fit+caption', ...props });
    const pr2 = await call({ content: pr1.structuredContent?._spec_hex, filename: 'chk_gb_props' });
    const sp2 = pr2.structuredContent?._spec ?? {};
    const missing = Object.entries(props).filter(([k, v]) => sp2[k] !== v).map(([k]) => k);
    out.push({ label: 'graph_builder element properties round-trip through the saved spec', ok: pr1.isError !== true && missing.length === 0 && pr2.structuredContent?.element === 'points+fit+caption', detail: missing.length ? `lost: ${missing.join(', ')}` : `${Object.keys(props).length} properties kept` });
    // The frame computes everything, so load its numerics block (marked GB-NUMERICS) here and test the code that draws the bars.
    try {
      const { readFileSync, existsSync } = await import('node:fs'); const { dirname, join } = await import('node:path');
      // run from server/ or from the repository root, or next to the script that runs the checks (no import.meta: the module is embedded in pages)
      const file = [join(dirname(process.argv[1] || 'check.mjs'), 'ui', 'graph_builder.html'), 'ui/graph_builder.html', 'server/ui/graph_builder.html'].find((f) => existsSync(f));
      if (!file) throw new Error('ui/graph_builder.html not found');
      const html = readFileSync(file, 'utf8');
      const a0 = html.indexOf('// GB-NUMERICS-BEGIN'), a1 = html.indexOf('// GB-NUMERICS-END'); if (a0 < 0 || a1 < a0) throw new Error('numerics block markers not found in graph_builder.html');
      const N = new Function(`${html.slice(a0, a1)}; return { barStat, polyFit };`)();
      const w = sa.data.weight.filter((_, i) => sa.data.sex[i] === 'F');
      const h = Object.fromEntries(['mean', 'median', 'sum', 'count'].map((s) => [s, N.barStat(w, s)])); const sorted = [...w].sort((p, q) => p - q), mid = sorted.length >> 1;
      const wantMedian = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
      out.push({ label: 'graph_builder bar summary statistic changes the bar heights (mean, median, sum, N differ and are correct)', ok: new Set(Object.values(h).map((v) => +v.toFixed(6))).size === 4 && h.count === w.length && Math.abs(h.sum - h.mean * w.length) < 1e-9 && Math.abs(h.median - wantMedian) < 1e-12, detail: Object.entries(h).map(([k, v]) => `${k}=${+v.toFixed(2)}`).join(' ') });
      const qx = Array.from({ length: 12 }, (_, i) => i), cu = N.polyFit(qx, qx.map((x) => 3 - x + 0.2 * x ** 3), 3, 12), qd = N.polyFit(qx, qx.map((x) => 1 + 2 * x - 0.5 * x * x), 2, 12);
      out.push({ label: 'graph_builder polynomial fit recovers an exact quadratic and cubic', ok: !!cu && !!qd && Math.max(...cu.x.map((x, i) => Math.abs(cu.y[i] - (3 - x + 0.2 * x ** 3)))) < 1e-8 && Math.max(...qd.x.map((x, i) => Math.abs(qd.y[i] - (1 + 2 * x - 0.5 * x * x)))) < 1e-8 });
    } catch (e) { out.push({ label: 'graph_builder frame numerics load in node', ok: false, detail: e.message }); }
    return out;
  },
};

