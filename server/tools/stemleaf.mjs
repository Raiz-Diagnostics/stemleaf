import { z } from 'zod';

// Values for the example stem-and-leaf display when no table is loaded (made up for illustration, not data from anyone).
const DEMO_VALUES = [61.2, 62.5, 63.1, 63.8, 64.2, 64.6, 65.0, 65.3, 65.7, 66.1, 66.4, 66.8, 67.0, 67.3, 67.7, 68.0, 68.4, 68.9, 69.2, 69.5, 70.1, 70.6, 71.0, 71.8, 72.3, 73.4, 74.0, 76.5];
const DEMO_MAX = 1000;
const PROFILE_COLS = 8, PROFILE_BINS = 10, PROFILE_LEVELS = 6;

/** A small picture of each column of the chosen table for the Home card: bin counts for a continuous column, the most
 * frequent levels for a nominal one. The first PROFILE_COLS columns only; `ncol` says how many there are. */
function profileOf(ds) {
  const cols = [];
  for (const m of ds.meta.slice(0, PROFILE_COLS)) {
    const raw = ds.columns[m.name] || [];
    const missing = raw.filter((v) => v == null || v === '' || (typeof v === 'number' && !Number.isFinite(v))).length;
    if (m.type === 'continuous') {
      const v = raw.filter((x) => typeof x === 'number' && Number.isFinite(x));
      let lo = Infinity, hi = -Infinity; for (const x of v) { if (x < lo) lo = x; if (x > hi) hi = x; }
      const bins = new Array(PROFILE_BINS).fill(0);
      if (v.length) { const w = (hi - lo) || 1; for (const x of v) bins[Math.min(PROFILE_BINS - 1, Math.floor(((x - lo) / w) * PROFILE_BINS))]++; }
      cols.push({ name: m.name, type: 'continuous', n: v.length, missing, min: v.length ? lo : null, max: v.length ? hi : null, bins });
    } else {
      const counts = new Map();
      for (const x of raw) { if (x == null || x === '') continue; const k = String(x); counts.set(k, (counts.get(k) || 0) + 1); }
      const levels = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, PROFILE_LEVELS).map(([level, count]) => ({ level, count }));
      cols.push({ name: m.name, type: 'nominal', n: raw.length - missing, missing, n_levels: counts.size, levels });
    }
  }
  return { id: ds.id, ncol: ds.meta.length, columns: cols };
}

// The Home tile: the chosen table at a glance, questions to ask in plain words, suggested analyses for that table, every
// analysis by category with a search, and a way to load a file from the laptop without pasting it into the chat. It needs
// no dataset. The catalogue comes from ui/kit-platforms.js through the `platforms` helper the server passes to run().
export default {
  name: 'stemleaf',
  title: 'Stemleaf Home',
  description: 'Open Stemleaf: the Home tile with the tables loaded so far, a picture of each column, suggested analyses for a table, ' +
    'every analysis by category with a search, and a file picker to load a CSV from the laptop. Call it when the user says "open Stemleaf", asks what it can ' +
    'do, or wants to pick an analysis from a menu; pass dataset to show suggestions for that table. Needs no dataset.',
  ext: '.slhome',
  mime: 'application/x-stemleaf-home',
  ui: 'stemleaf.html',
  noDataset: true,
  promptHint: 'Open the Stemleaf Home tile with the stemleaf tool.',
  contextNumbers: ['n_datasets'],
  input: {},
  async run(spec, { ds, datasets, platforms, runR }) {
    const P = platforms || (typeof window !== 'undefined' ? window.StemleafPlatforms : null);
    const list = typeof datasets === 'function' ? datasets() : (ds ? [{ id: ds.id, name: ds.name, nrow: ds.nrow, columns: ds.meta }] : []);
    const cols = ds ? ds.meta.map((m) => ({ name: m.name, type: m.type })) : null;
    const suggestions = P && ds ? P.suggest(cols, { max: 5, nrow: ds.nrow }) : [];
    const catalogue = P ? P.PLATFORMS.map((p) => ({ tool: p.tool, label: p.label, group: p.group, when: p.when, roles: p.roles })) : [];
    const groups = P ? P.GROUPS : [];
    let profile = null;
    try { profile = ds ? profileOf(ds) : null; } catch { profile = null; }
    // A live stem-and-leaf display: the first continuous column of the chosen table (its first 1000 rows), or the example values.
    let stem = null;
    try {
      const contCol = ds ? ds.meta.find((m) => m.type === 'continuous') : null;
      const raw = contCol ? ds.columns[contCol.name] : DEMO_VALUES;
      const vals = raw.filter((v) => typeof v === 'number' && Number.isFinite(v)).slice(0, DEMO_MAX);
      if (typeof runR === 'function' && vals.length >= 2) {
        const r = await runR('distribution_extra', { x: vals }, { column: 'x', want: ['stem'] });
        if (!r.error && Array.isArray(r.stem) && r.stem.length) stem = { column: contCol ? contCol.name : null, dataset: contCol ? ds.id : null, n: vals.length, example: !contCol, truncated: !!contCol && raw.length > DEMO_MAX, lines: r.stem };
      }
    } catch { stem = null; }
    const text = `Stemleaf Home. ${list.length ? `${list.length} table(s) loaded: ${list.map((d) => `${d.id} "${d.name}" (${d.nrow} rows, ${d.ncol ?? d.columns.length} columns)`).join('; ')}.` : 'No table is loaded yet: load a CSV with load_table, use the file picker in the tile, or try a sample table (load_sample_table).'}` +
      (suggestions.length ? ` Suggested for ${ds.id}: ${suggestions.map((s) => `${s.say} [${s.tool}]`).join('; ')}.` : '') +
      ` Analyses: ${catalogue.map((p) => `${p.label} [${p.tool}]`).join(', ')}. The tile lists them by category with a search and opens any of them with a launch dialog; the platforms tool gives the full catalogue text.`;
    return { text, structuredContent: { dataset: ds ? ds.id : null, datasets: list, n_datasets: list.length, suggestions: suggestions.map((s) => ({ tool: s.tool, label: s.label, args: s.args, why: s.why, say: s.say })), catalogue, groups, profile, stem } };
  },
  async checks(call, ctx) {
    const r0 = await call({ filename: 'chk_home' });
    const sc0 = r0.structuredContent ?? {};
    const r1 = await call({ dataset: ctx.dataset, filename: 'chk_home' });
    const sc1 = r1.structuredContent ?? {};
    // Every tile the server registers (except Home itself) is in the catalogue exactly once.
    let tiles = null;
    try { const base = String(ctx.url || '').replace(/\/mcp\/?$/, ''); const hj = await (await fetch(`${base}/health`)).json(); tiles = Array.isArray(hj.tiles) ? hj.tiles : null; } catch { tiles = null; }
    const catTools = (sc0.catalogue || []).map((p) => p.tool);
    const missing = tiles ? tiles.filter((t) => t !== 'stemleaf' && catTools.filter((x) => x === t).length !== 1) : ['(health unavailable)'];
    const pr = sc1.profile || {}; const pc = pr.columns || [];
    const cont = pc.filter((c) => c.type === 'continuous'); const nom = pc.filter((c) => c.type === 'nominal');
    return [
      { label: 'stemleaf runs without a dataset and lists the loaded tables and the catalogue', ok: !r0.isError && Array.isArray(sc0.datasets) && sc0.datasets.length >= 1 && sc0.catalogue.length >= 30 && sc0.profile === null, detail: `${sc0.datasets?.length} tables, ${sc0.catalogue?.length} analyses` },
      { label: 'stemleaf catalogue has every registered tile exactly once and no duplicate entries', ok: missing.length === 0 && new Set(catTools).size === catTools.length, detail: missing.length ? `missing or repeated: ${missing.join(', ')}` : `${catTools.length} entries` },
      { label: 'stemleaf with a dataset returns suggested analyses with tool arguments', ok: !r1.isError && Array.isArray(sc1.suggestions) && sc1.suggestions.length >= 3 && sc1.suggestions.every((s) => s.tool && s.args), detail: (sc1.suggestions || []).map((s) => s.tool).join(', ') },
      { label: 'stemleaf with a dataset returns a profile of up to 8 columns: bin counts that add up for continuous columns, top levels for nominal ones', ok: pr.id === ctx.dataset && pc.length >= 1 && pc.length <= 8 && pr.ncol >= pc.length && cont.length >= 1 && cont.every((c) => c.bins.length === 10 && c.bins.reduce((a, b) => a + b, 0) === c.n) && nom.every((c) => c.levels.length <= 6 && c.levels.reduce((a, l) => a + l.count, 0) <= c.n), detail: pc.map((c) => `${c.name}:${c.type === 'continuous' ? c.bins.join('/') : c.n_levels + ' levels'}`).join(' ') },
      { label: 'stemleaf shows an example stem-and-leaf display without a table, and one for the first continuous column with a table', ok: Array.isArray(sc0.stem?.lines) && sc0.stem.example === true && sc0.stem.lines.some((l) => l.includes('|')) && sc1.stem?.example === false && sc1.stem?.column != null && sc1.stem.lines.some((l) => l.includes('|')), detail: `${sc0.stem?.lines?.length} lines (example), ${sc1.stem?.lines?.length} lines (${sc1.stem?.column})` },
      { label: 'stemleaf text names the analyses with their tool names', ok: /\[fit_y_by_x\]/.test(r1.content?.[0]?.text ?? '') && /\[limit_of_detection\]/.test(r1.content?.[0]?.text ?? '') },
    ];
  },
};
