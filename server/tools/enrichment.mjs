import { z } from 'zod';

// Limits of one enrichment call (the gene sets are copied into the saved document, so they are capped harder than the store).
const MAX_FEATURES = 25_000;
const MAX_SETS = 1_500;
const MAX_MEMBERSHIPS = 100_000;
const MAX_PERMUTATIONS = 10_000;
const EN_NOTE = 'The enrichment score follows the running-sum definition (the largest deviation from zero of a weighted running sum down the ranked list). The normalized score (the score divided by the mean absolute value of the null scores of the same sign), the p-value (plus-one: (1 + same-sign null scores at least as extreme) / (1 + same-sign null scores)) and the FDR (the pooled same-sign null of normalized scores, followed by a monotone step so that a larger |normalized score| never has a larger FDR) follow the conventions written in this report and are not the output of the GSEA software, so they will not match it exactly. Permuting feature labels ignores the correlation between genes.';
const MAX_SET_PERMUTATIONS = 100_000;   // tested sets x permutations (the R side runs about 3,500 of these per second, about 30 s at the limit; the R call times out at 60 s)
const MAX_RANK_WORK = 25_000_000;       // features x permutations
const TRUE_RE = /^(1|y|yes|true|t|sig|significant|hit|flagged|up|down|de|deg|positive|pos)$/i;
const FALSE_RE = /^(0|n|no|false|f|ns|not[ _]?significant|nonsignificant|none|neg|negative|-|no[ _]?call)$/i;

const sig = (v, d = 3) => (v == null || Number.isNaN(v) ? 'NA' : Number(Number(v).toPrecision(d)).toString());
const pTxt = (p) => (p == null ? 'NA' : p < 0.0001 ? '<.0001' : p.toFixed(4));
const nf = (x) => Number(x).toLocaleString('en-US');
const fold = (x) => x.replace(/[a-z]/g, (c) => c.toUpperCase());

/** A small seeded demo table (invented feature ids) used only for the saved-document check. */
function demoCsv() {
  let s = 20261109; const rnd = () => { s |= 0; s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const norm = () => Math.sqrt(-2 * Math.log(rnd() || 1e-12)) * Math.cos(2 * Math.PI * rnd());
  const rows = ['feature,stat'];
  for (let i = 1; i <= 240; i++) rows.push(`DEMO${String(i).padStart(3, '0')},${(norm() + (i <= 20 ? 1.4 : 0)).toFixed(4)}`);
  return rows.join('\n');
}
const demoSets = () => [
  { name: 'DEMO_UP', description: 'invented', members: Array.from({ length: 20 }, (_, i) => `DEMO${String(i + 1).padStart(3, '0')}`) },
  { name: 'DEMO_MIXED', description: 'invented', members: Array.from({ length: 24 }, (_, i) => `DEMO${String(i * 10 + 1).padStart(3, '0')}`) },
  { name: 'DEMO_LATE', description: 'invented', members: Array.from({ length: 15 }, (_, i) => `DEMO${String(200 + i).padStart(3, '0')}`) },
  { name: 'DEMO_SPREAD', description: 'invented', members: Array.from({ length: 30 }, (_, i) => `DEMO${String(i * 8 + 3).padStart(3, '0')}`) },
];

export default {
  name: 'enrichment',
  title: 'Gene Set Enrichment',
  description: 'Gene-set enrichment on a per-feature results table (one row per gene, protein or probe, for example the top table of a differential-expression run). ' +
    'Two methods. method="ora": over-representation by the hypergeometric test; the flagged features come from a flag column (flag, with flag_values for text levels) or from a statistic and a threshold (stat, threshold, direction), ' +
    'the background is every feature in the table that has a flag (background="table", default) or only the features that belong to at least one gene set ("annotated"), p = P(X >= k) for k flagged members of a set with K members in the background, ' +
    'fold enrichment (k / n) / (K / N), Benjamini-Hochberg FDR across the sets (Fisher 1922 for the test; Benjamini and Hochberg 1995 for the FDR). ' +
    'method="preranked": features ranked by stat from high to low, a weighted running-sum statistic per set (weight 1 by default), the enrichment score ES is the largest deviation of the running sum from zero, ' +
    'p and the normalized enrichment score NES come from seeded permutations of the feature labels (permutations, seed), FDR from the pooled normalized nulls, leading-edge members for the best set (Subramanian et al. 2005, PNAS 102:15545). ' +
    'The permutation scheme in full: each permutation assigns the ranked statistics to the features in a random order drawn from one seeded mulberry32 stream (rank of N uniform numbers), the same for every set; ' +
    'p = (1 + number of same-sign null scores at least as extreme) / (1 + number of same-sign null scores); permuting feature labels ignores the correlation between genes, so p-values are optimistic when genes in a set move together. ' +
    'Gene sets: collection = a collection id (gs_N) or name from load_gene_sets, optionally narrowed with set_names or set_pattern, or sets = [{name, description?, members}] inline. No gene-set collection is bundled with Stemleaf. ' +
    'Features are matched to members exactly (ignore_case matches ASCII letters in either case); a set is tested when between min_size (default 5) and max_size (default 500) of its members are in the table. ' +
    'Limits: 25,000 features, 1,500 tested sets, 100,000 set members, permutations up to 10,000 with tested sets x permutations at most 100,000 and features x permutations at most 25,000,000. ' +
    'The enrichment score follows the running-sum definition (the largest deviation from zero of a weighted running sum down the ranked list). The normalized score (the score divided by the mean absolute value of the null scores of the same sign), the p-value (plus-one: (1 + same-sign null scores at least as extreme) / (1 + same-sign null scores)) and the FDR (the pooled same-sign null of normalized scores, followed by a monotone step so that a larger |normalized score| never has a larger FDR) follow the conventions written in this report and are not the output of the GSEA software, so they will not match it exactly. Permuting feature labels ignores the correlation between genes. ' +
    'The tile shows the table of sets, a bar or dot plot of the top sets, the running-sum plot of a chosen set, its leading edge and the null distribution. These are research and assay-development results; they are not evidence of clinical validity. Call after load_table and load_gene_sets.',
  ext: '.slenr',
  mime: 'application/x-stemleaf-enrichment',
  ui: 'enrichment.html',
  promptHint: 'Open gene-set enrichment with the enrichment tool (dataset="ds_1", feature="gene", stat="t", collection="gs_1", filename="enrichment"); use flag="significant" for over-representation, add permutations=1000, seed=1 as needed.',
  contextNumbers: ['n_significant', 'n_sets'],
  // check-standalone.mjs: its own results table (240 invented features) and sets, and the filter for the in-document rerun
  standalone: {
    args: { feature: 'feature', stat: 'stat', method: 'preranked', permutations: 100, seed: 3, min_size: 5, sets: demoSets() },
    csv: demoCsv(),
    filter: [{ column: 'stat', min: -2 }],
    n: (sc) => sc.n_rows,
  },
  input: {
    feature: z.string().max(80).optional().describe('Feature column: the gene or protein identifier, one row per feature (default: the first text column named like feature, gene, symbol or id, else the first text column)'),
    method: z.enum(['ora', 'preranked']).optional().describe('ora = over-representation of flagged features; preranked = running-sum enrichment on a ranking statistic (default: preranked when stat is given, else ora)'),
    stat: z.string().max(80).optional().describe('Ranking statistic column (continuous): a moderated t, a signed -log10 p, a log fold change. Higher ranks first; use a signed statistic so up and down both show'),
    flag: z.string().max(80).optional().describe('ora: a column that flags the significant features (0/1, or text such as yes/no, TRUE/FALSE, significant/ns)'),
    flag_values: z.array(z.string().max(80)).max(20).optional().describe('ora: the text levels of flag that mean flagged (default: 1, yes, true, significant, up, down, hit ...)'),
    threshold: z.number().min(0).optional().describe('ora without a flag column: flag the features whose stat reaches this value (see direction)'),
    direction: z.enum(['both', 'up', 'down']).optional().describe('ora with threshold: both = |stat| >= threshold (default), up = stat >= threshold, down = stat <= -threshold'),
    collection: z.string().max(80).optional().describe('A gene-set collection loaded with load_gene_sets: its id (gs_N) or name'),
    set_names: z.array(z.string().max(200)).max(MAX_SETS).optional().describe('Use only these sets of the collection (exact names)'),
    set_pattern: z.string().max(200).optional().describe('Use only the sets of the collection whose name matches this regular expression (case-insensitive), for example "^HALLMARK_"'),
    sets: z.array(z.object({ name: z.string().max(200), description: z.string().max(500).optional(), members: z.array(z.string().max(100)).max(50_000), n_total: z.number().optional() })).max(MAX_SETS).optional()
      .describe('Gene sets given inline instead of collection: [{name, description?, members: [...]}]. A saved tile carries the sets it used in this field'),
    embedded: z.object({ min_size: z.number(), max_size: z.number(), ignore_case: z.boolean() }).optional().describe('Set by the tile in a saved document: the size limits and case rule the carried sets were filtered with'),
    background: z.enum(['table', 'annotated']).optional().describe('ora background: table = every feature with a flag (default); annotated = only features that belong to at least one gene set'),
    min_size: z.number().int().min(1).max(50_000).optional().describe('Smallest set tested, counting members found in the table (default 5)'),
    max_size: z.number().int().min(1).max(50_000).optional().describe('Largest set tested, counting members found in the table (default 500)'),
    ignore_case: z.boolean().optional().describe('Match features and members ignoring the case of ASCII letters (default false)'),
    permutations: z.number().int().min(10).max(MAX_PERMUTATIONS).optional().describe('preranked: number of permutations of the feature labels (default 1000)'),
    seed: z.number().int().min(0).max(4294967295).optional().describe('preranked: seed of the permutation stream (default 1); the same seed gives the same numbers in R and in a saved document'),
    weight: z.number().min(0).max(4).optional().describe('preranked: exponent of |stat| in the running sum (default 1; 0 is the unweighted Kolmogorov-Smirnov form)'),
    alpha: z.number().gt(0).lt(1).optional().describe('FDR level for the counts and the significant flag (default 0.05)'),
    curve_set: z.string().max(200).optional().describe('The set whose running-sum plot, members and null distribution are returned (default: the top set)'),
    top: z.number().int().min(1).max(200).optional().describe('How many sets the text lists (default 8)'),
  },
  async run(spec, ctx) {
    const { ds, runR } = ctx;
    const meta = (n) => {
      const m = ds.meta.find((c) => c.name === n);
      if (!m) throw new Error(`unknown column '${String(n).slice(0, 80)}'; columns are: ${ds.names.slice(0, 40).join(', ')}${ds.names.length > 40 ? ', ...' : ''}`);
      return m;
    };
    // ---- feature column ----
    let fname = spec.feature;
    if (!fname) {
      const nom = ds.meta.filter((m) => m.type !== 'continuous');
      const pick = nom.find((m) => /^(feature|features|gene|genes|symbol|gene_?symbol|gene_?id|id|probe|protein|name)$/i.test(m.name)) || nom[0];
      if (!pick) throw new Error('feature is required: no text column was found to hold the feature (gene) identifiers');
      fname = pick.name;
    }
    const fm = meta(fname);
    if (fm.type === 'continuous') throw new Error(`'${fname}' is numeric; the feature column must hold identifiers (text). If the identifiers are numbers, set the column's type to nominal with column_info first`);
    // ---- method and the columns it needs ----
    const method = spec.method || (spec.stat ? 'preranked' : 'ora');
    const alpha = spec.alpha ?? 0.05;
    const nrow = ds.nrow;
    if (nrow > MAX_FEATURES) throw new Error(`the table has ${nf(nrow)} rows; this tile takes at most ${nf(MAX_FEATURES)} features. Filter to the expressed or tested features first (a Data Filter, or matrix_transform filter on the source table)`);
    const featureCol = ds.columns[fname].map((v) => (v == null ? null : String(v)));
    const cols = { feature: featureCol };
    const args = { method, alpha, ignore_case: !!spec.ignore_case, background: spec.background ?? 'table', min_size: spec.min_size ?? 5, max_size: spec.max_size ?? 500 };
    if (args.max_size < args.min_size) throw new Error(`max_size (${args.max_size}) is smaller than min_size (${args.min_size})`);
    let flagNote = '';
    if (method === 'preranked') {
      if (!spec.stat) throw new Error('preranked needs stat: the continuous column to rank the features by');
      const sm = meta(spec.stat);
      if (sm.type !== 'continuous') throw new Error(`stat '${spec.stat}' is not numeric`);
      if (spec.stat === fname) throw new Error('stat and feature must be different columns');
      cols.stat = ds.columns[spec.stat].map((v) => (typeof v === 'number' && Number.isFinite(v) ? v : null));
      const B = spec.permutations ?? 1000;
      args.permutations = B; args.seed = spec.seed ?? 1; args.weight = spec.weight ?? 1;
      if (B * nrow > MAX_RANK_WORK) throw new Error(`${nf(nrow)} features x ${nf(B)} permutations is more than the limit of ${nf(MAX_RANK_WORK)}; lower permutations to ${Math.floor(MAX_RANK_WORK / nrow)} or filter the features`);
    } else {
      if (spec.flag) {
        const gm = meta(spec.flag);
        if (spec.flag === fname) throw new Error('flag and feature must be different columns');
        if (gm.type === 'continuous') {
          cols.hit = ds.columns[spec.flag].map((v) => (typeof v === 'number' && Number.isFinite(v) ? (v !== 0 ? 1 : 0) : null));
          flagNote = `flag ${spec.flag} (nonzero = flagged)`;
        } else {
          const levels = [...new Set(ds.columns[spec.flag].filter((v) => v != null).map(String))];
          if (levels.length > 20) throw new Error(`flag '${spec.flag}' has ${levels.length} levels; it should have two (flagged and not)`);
          const want = spec.flag_values ? new Set(spec.flag_values.map(String)) : null;
          const unread = want ? [] : levels.filter((l) => !TRUE_RE.test(l.trim()) && !FALSE_RE.test(l.trim()));
          if (unread.length) throw new Error(`cannot tell which levels of '${spec.flag}' mean flagged: ${unread.slice(0, 6).map((l) => `'${l}'`).join(', ')}; pass flag_values, the list of levels that mean flagged (levels are: ${levels.slice(0, 10).join(', ')})`);
          const isHit = (l) => (want ? want.has(l) : TRUE_RE.test(l.trim()));
          cols.hit = ds.columns[spec.flag].map((v) => (v == null ? null : isHit(String(v)) ? 1 : 0));
          flagNote = `flag ${spec.flag} (flagged: ${levels.filter(isHit).join(', ') || 'none'})`;
        }
      } else if (spec.stat && spec.threshold != null) {
        const sm = meta(spec.stat);
        if (sm.type !== 'continuous') throw new Error(`stat '${spec.stat}' is not numeric`);
        const dir = spec.direction ?? 'both', t = spec.threshold;
        cols.hit = ds.columns[spec.stat].map((v) => (typeof v === 'number' && Number.isFinite(v) ? (dir === 'up' ? (v >= t ? 1 : 0) : dir === 'down' ? (v <= -t ? 1 : 0) : (Math.abs(v) >= t ? 1 : 0)) : null));
        flagNote = dir === 'down' ? `${spec.stat} <= -${sig(t, 4)}` : dir === 'up' ? `${spec.stat} >= ${sig(t, 4)}` : `|${spec.stat}| >= ${sig(t, 4)}`;
      } else throw new Error('over-representation needs flag (a column that flags the significant features) or stat with threshold');
    }
    // ---- gene sets: inline (a saved tile carries them) or from the owner's collection ----
    let sets = null; let collectionName = null; let collectionId = null; let embeddedWiden = null;
    if (spec.sets && spec.sets.length) {
      sets = spec.sets;
      const e = spec.embedded;
      if (e && ((args.min_size < e.min_size) || (args.max_size > e.max_size) || (!e.ignore_case && args.ignore_case))) {
        embeddedWiden = `this view carries only the sets with ${e.min_size} to ${e.max_size} members in the table (case ${e.ignore_case ? 'ignored' : 'exact'}); to widen min_size, max_size or ignore_case ask Claude to run enrichment again with the collection`;
        throw new Error(embeddedWiden);
      }
      collectionName = spec.collection ?? null; collectionId = spec.collection ?? null;
    } else if (spec.collection) {
      let mod;
      try { mod = await import('../lib/gene_sets.mjs'); } catch { throw new Error('gene-set collections can be read only on the server; this saved view carries the sets it was made with (reopen it from the saved file, or ask Claude to run enrichment again)'); }
      const col = mod.findGeneSets(spec.collection, ctx.owner ?? 'local');
      collectionName = col.name; collectionId = col.id;
      let list = col.sets;
      if (spec.set_names && spec.set_names.length) {
        const want = new Set(spec.set_names); list = list.filter((s) => want.has(s.name));
        const missing = spec.set_names.filter((n) => !list.some((s) => s.name === n));
        if (missing.length) throw new Error(`the collection ${col.id} has no set named ${missing.slice(0, 5).map((m) => `'${m.slice(0, 60)}'`).join(', ')}${missing.length > 5 ? ` and ${missing.length - 5} more` : ''}`);
      }
      if (spec.set_pattern) {
        let re; try { re = new RegExp(spec.set_pattern, 'i'); } catch (e) { throw new Error(`set_pattern is not a valid regular expression: ${e.message}`); }
        list = list.filter((s) => re.test(s.name));
        if (!list.length) throw new Error(`no set of ${col.id} matches set_pattern /${spec.set_pattern}/`);
      }
      sets = list;
    } else throw new Error('gene sets are required: pass collection (an id from load_gene_sets, which loads GMT text or a two-column table; no collection is bundled) or sets (inline)');
    // Restrict the members to the features of this table (any row) and keep the sets that can be tested, so the saved spec stays small.
    const inTable = new Set(featureCol.filter((v) => v != null && v !== '').map((v) => (args.ignore_case ? fold(v) : v)));
    const seenNames = new Set(); const embedSets = []; let memberships = 0, tooSmall = 0, tooLarge = 0;
    for (const s of sets) {
      if (seenNames.has(s.name)) throw new Error(`gene set name '${String(s.name).slice(0, 60)}' appears twice; set names must be unique`);
      seenNames.add(s.name);
      const uniq = [...new Set(s.members)]; const total = s.n_total ?? uniq.length;
      const keep = uniq.filter((m) => inTable.has(args.ignore_case ? fold(m) : m));
      const K = args.ignore_case ? new Set(keep.map(fold)).size : keep.length;
      if (K < args.min_size) { tooSmall++; continue; }
      if (K > args.max_size) { tooLarge++; continue; }
      embedSets.push({ name: s.name, description: s.description ?? '', members: keep, n_total: total }); memberships += keep.length;
    }
    if (!embedSets.length) throw new Error(`no gene set has between ${args.min_size} and ${args.max_size} members among the ${nf(inTable.size)} features (${tooSmall} have fewer, ${tooLarge} have more); check that the feature names match the set members (case, version suffixes such as .1, or a different identifier type), or change min_size, max_size or ignore_case`);
    if (embedSets.length > MAX_SETS) throw new Error(`${nf(embedSets.length)} gene sets are more than one call carries (${nf(MAX_SETS)}); narrow the collection with set_names or set_pattern, or raise min_size`);
    if (memberships > MAX_MEMBERSHIPS) throw new Error(`the ${nf(embedSets.length)} sets hold ${nf(memberships)} members in this table, more than one call carries (${nf(MAX_MEMBERSHIPS)}); narrow with set_names or set_pattern, or raise min_size`);
    if (method === 'preranked' && embedSets.length * args.permutations > MAX_SET_PERMUTATIONS) throw new Error(`${nf(embedSets.length)} sets x ${nf(args.permutations)} permutations is more than the limit of ${nf(MAX_SET_PERMUTATIONS)}; lower permutations to ${Math.floor(MAX_SET_PERMUTATIONS / embedSets.length)} or narrow the sets`);
    args.sets = embedSets;
    if (spec.curve_set) args.curve_set = spec.curve_set;
    const r = await runR('enrichment', cols, args);
    if (r.error) throw new Error(r.error);
    r.n_too_small = tooSmall + (r.n_too_small || 0); r.n_too_large = tooLarge + (r.n_too_large || 0); r.n_sets_given = sets.length;
    // ---- text ----
    const t = r.table, c = r.counts, top = spec.top ?? 8;
    const order = t.rank.map((rk, j) => [rk, j]).sort((a, b) => a[0] - b[0]).slice(0, top).map(([, j]) => j);
    const src = collectionName ? `gene sets ${collectionId && collectionId !== collectionName ? `${collectionId} "${collectionName}"` : `"${collectionName}"`}` : 'inline gene sets';
    let text;
    if (method === 'ora') {
      text = `Over-representation: ${nf(r.n_features)} features${r.n_dropped ? ` (${r.n_dropped} rows without a name or flag left out)` : ''}, ${flagNote}: ${nf(r.n_flagged)} flagged of ${nf(r.background_size)} in the background (${r.background === 'table' ? 'every feature in the table with a flag' : 'features in at least one set'}). ` +
        `${src}: ${r.n_sets_tested} of ${r.n_sets_given} sets tested (${args.min_size} to ${args.max_size} members found in the table; ${r.n_too_small} too small, ${r.n_too_large} too large). ` +
        `Hypergeometric upper tail, BH FDR across the sets; ${c.significant_fdr} with FDR < ${alpha}, ${c.significant_raw} with p < ${alpha}. ` +
        `Top ${order.length} (set: flagged/size, fold, p, FDR): ` + order.map((j) => `${t.name[j]}: ${t.hits[j]}/${t.size[j]}, ${sig(t.fold[j], 3)}x, ${pTxt(t.p[j])}, ${pTxt(t.fdr[j])}${t.significant[j] ? '*' : ''}`).join('; ') + '. * = FDR < alpha.';
    } else {
      text = `Preranked enrichment: ${nf(r.n_features)} features ranked by ${spec.stat}${r.n_dropped ? ` (${r.n_dropped} rows without a name or value left out)` : ''}, weight ${r.weight}, ${nf(r.permutations)} permutations of the feature labels, seed ${r.seed}. ` +
        `${src}: ${r.n_sets_tested} of ${r.n_sets_given} sets tested (${args.min_size} to ${args.max_size} members found in the table; ${r.n_too_small} too small, ${r.n_too_large} too large${r.n_unscored ? `, ${r.n_unscored} could not be scored` : ''}). ` +
        `${c.significant_fdr} sets with FDR < ${alpha} (${c.up} positive NES, ${c.down} negative), ${c.significant_raw} with p < ${alpha}. ` +
        `Top ${order.length} (set: size, ES, NES, p, FDR): ` + order.map((j) => `${t.name[j]}: ${t.size[j]}, ${sig(t.es[j], 3)}, ${sig(t.nes[j], 3)}, ${pTxt(t.p[j])}, ${pTxt(t.fdr[j])}${t.significant[j] ? '*' : ''}`).join('; ') + '. * = FDR < alpha. ' +
        EN_NOTE + ' A pooled-null FDR of 0 means no permuted score reached it, so it is limited by the number of permutations.';
    }
    if (ds.filtered) text += ` Data Filter: ${ds.nrow} of ${ds.nrow_total} rows used.`;
    text += ' Research use: these are enrichment statistics for exploring a ranked list, not evidence of clinical validity.';
    const outSpec = { ...spec, feature: fname, method, sets: embedSets, embedded: { min_size: args.min_size, max_size: args.max_size, ignore_case: args.ignore_case } };
    return {
      text,
      spec: outSpec,
      structuredContent: {
        ...r, dataset: ds.id, n: r.n_features, n_sets: r.n_sets_tested, n_significant: c.significant_fdr, feature_name: fname, stat_name: method === 'preranked' ? spec.stat : (spec.stat ?? null), flag_name: spec.flag ?? null, flag_note: flagNote || null,
        collection: collectionId, collection_name: collectionName, available: ds.meta.map((m) => ({ name: m.name, type: m.type })), name: ds.name, top_sets: order.map((j) => t.name[j]),
        limits: { max_features: MAX_FEATURES, max_sets: MAX_SETS, max_memberships: MAX_MEMBERSHIPS, max_permutations: MAX_PERMUTATIONS },
      },
    };
  },
  async checks(call, ctx) {
    const out = [];
    const ok = (label, cond, detail) => out.push({ label, ok: !!cond, detail });
    const csv = demoCsv(); const sets = demoSets();
    const t = await ctx.loadTable(csv, 'enrichment check');
    const id = t.id;
    const pre = await call({ dataset: id, filename: 'chk_enr', feature: 'feature', stat: 'stat', sets, permutations: 200, seed: 5 });
    const a = pre.structuredContent ?? {};
    const txt = pre.content?.[0]?.text ?? '';
    ok('enrichment preranked on 240 invented features and 4 inline sets returns one row per set with ES, NES, p and FDR', !pre.isError && a.method === 'preranked' && a.table?.name?.length === 4 && a.table.es.every((v) => typeof v === 'number') && a.table.p.every((p) => p > 0 && p <= 1), txt.slice(0, 120));
    const up = a.table?.name?.indexOf('DEMO_UP');
    ok('enrichment the enriched set DEMO_UP has the largest positive NES, a small p and is the chosen set', up >= 0 && a.table.nes[up] > 1.5 && a.table.p[up] < 0.05 && a.chosen?.name === 'DEMO_UP' && a.chosen.ranks.length === 20, `NES ${a.table?.nes?.[up]}`);
    ok('enrichment the running sum has one before and after value per member and the leading edge is a prefix for a positive ES', a.chosen?.run_after?.length === 20 && a.chosen.positive === true && a.chosen.leading_edge.slice(0, a.chosen.leading_edge.indexOf(false) < 0 ? 20 : a.chosen.leading_edge.indexOf(false)).every(Boolean) && a.chosen.null_es.length === 200);
    ok('enrichment text names the method, permutations, seed and the permutation caveat', /Preranked enrichment/.test(txt) && /200 permutations/.test(txt) && /seed 5/.test(txt) && /ignores the correlation/.test(txt) && /not evidence of clinical validity/.test(txt));
    const again = await call({ dataset: id, filename: 'chk_enr', feature: 'feature', stat: 'stat', sets, permutations: 200, seed: 5 });
    const other = await call({ dataset: id, filename: 'chk_enr', feature: 'feature', stat: 'stat', sets, permutations: 200, seed: 6 });
    ok('enrichment the same seed gives the same numbers and another seed changes the permutation p-values', JSON.stringify(again.structuredContent?.table) === JSON.stringify(a.table) && JSON.stringify(other.structuredContent?.table?.p) !== JSON.stringify(a.table?.p));
    const rt = await call({ content: pre.structuredContent?._spec_hex, filename: 'chk_enr' });
    ok('enrichment reopens from its saved spec, which carries the gene sets (no collection needed)', JSON.stringify(rt.structuredContent?.table) === JSON.stringify(a.table) && rt.structuredContent?._spec?.sets?.length === 4);
    const ora = await call({ dataset: id, filename: 'chk_enr', feature: 'feature', stat: 'stat', method: 'ora', threshold: 2, direction: 'up', sets });
    const o = ora.structuredContent ?? {};
    ok('enrichment ora from a statistic and a threshold flags the features at or above it and tests every set', !ora.isError && o.method === 'ora' && o.n_flagged > 0 && o.table?.hits?.length === 4 && o.background === 'table' && o.background_size === 240 && /Hypergeometric/.test(ora.content?.[0]?.text ?? ''), ora.content?.[0]?.text?.slice(0, 100));
    const oraA = await call({ dataset: id, filename: 'chk_enr', feature: 'feature', stat: 'stat', method: 'ora', threshold: 2, direction: 'up', sets, background: 'annotated' });
    ok('enrichment ora with the annotated background has a smaller background than the table', oraA.structuredContent?.background === 'annotated' && oraA.structuredContent.background_size < 240 && oraA.structuredContent.background_size > 0);
    const noSets = await call({ dataset: id, filename: 'chk_enr', feature: 'feature', stat: 'stat' });
    ok('enrichment without gene sets is an error that says to load them', noSets.isError === true && /load_gene_sets/.test(noSets.content?.[0]?.text ?? ''), noSets.content?.[0]?.text?.slice(0, 100));
    const noCol = await call({ dataset: id, filename: 'chk_enr', feature: 'feature', stat: 'stat', collection: 'gs_99999' });
    ok('enrichment with a collection that is not loaded is an error that says so', noCol.isError === true && /not loaded/.test(noCol.content?.[0]?.text ?? ''));
    const noMatch = await call({ dataset: id, filename: 'chk_enr', feature: 'feature', stat: 'stat', sets: [{ name: 'X', members: ['NOPE1', 'NOPE2', 'NOPE3', 'NOPE4', 'NOPE5'] }] });
    ok('enrichment sets that match no feature are an error that suggests checking the names', noMatch.isError === true && /match the set members/.test(noMatch.content?.[0]?.text ?? ''), noMatch.content?.[0]?.text?.slice(0, 100));
    const tooMany = await call({ dataset: id, filename: 'chk_enr', feature: 'feature', stat: 'stat', sets, permutations: 10000, min_size: 5 });
    ok('enrichment 240 features x 10,000 permutations is inside the limits but a cap error names the limit when it is not', !tooMany.isError || /limit/.test(tooMany.content?.[0]?.text ?? ''));
    const badStat = await call({ dataset: id, filename: 'chk_enr', feature: 'stat', stat: 'stat', sets });
    ok('enrichment a numeric feature column is an error', badStat.isError === true && /is numeric/.test(badStat.content?.[0]?.text ?? ''));
    const widen = await call({ dataset: id, filename: 'chk_enr', feature: 'feature', stat: 'stat', sets, embedded: { min_size: 5, max_size: 20, ignore_case: false }, max_size: 50 });
    ok('enrichment a saved view refuses to widen the size limits beyond the sets it carries', widen.isError === true && /ask Claude/.test(widen.content?.[0]?.text ?? ''), widen.content?.[0]?.text?.slice(0, 100));
    return out;
  },
};
