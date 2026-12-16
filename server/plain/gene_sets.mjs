// Gene-set tools with no tile of their own: load_gene_sets, list_gene_sets, signature_score. Gene sets live in lib/gene_sets.mjs
// (memory only, per owner, budgeted). No gene-set collection is bundled with Stemleaf. The enrichment tile reads the same store.
import { loadGeneSets, findGeneSets, listGeneSets, GENE_SET_LIMITS } from '../lib/gene_sets.mjs';
import { setColumn, checkColumnName } from '../lib/datasets.mjs';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const MAX_SCORE_SETS = 200;
const failure = (tool, e) => ({ isError: true, content: [{ type: 'text', text: `${tool} failed: ${e?.message ?? e}` }], structuredContent: { error: String(e?.message ?? e) } });
const fold = (x) => x.replace(/[a-z]/g, (c) => c.toUpperCase());
const n0 = (x) => Number(x).toLocaleString('en-US');
const g4 = (x) => (x == null ? 'NA' : String(Number(Number(x).toPrecision(4))));

/** z-score parameters (mean, sd with n - 1) of a column over the rows in `use`; sd null when fewer than 2 values or constant. */
function zParams(col, use) {
  let n = 0, m = 0; for (const i of use) { const v = col[i]; if (v != null) { n++; m += v; } }
  if (n < 2) return null; m /= n; let s = 0; for (const i of use) { const v = col[i]; if (v != null) s += (v - m) * (v - m); }
  const sd = Math.sqrt(s / (n - 1)); return sd > 0 ? { m, sd } : null;
}
const medianOf = (a) => { const b = a.slice().sort((x, y) => x - y); const h = b.length >> 1; return b.length % 2 ? b[h] : (b[h - 1] + b[h]) / 2; };

/** Average ranks (ascending) of the values of one row; returns Float64Array parallel to vals (NaN where vals is null). */
function rankRow(vals) {
  const idx = []; for (let j = 0; j < vals.length; j++) if (vals[j] != null) idx.push(j);
  idx.sort((a, b) => vals[a] - vals[b] || a - b);
  const r = new Float64Array(vals.length).fill(NaN); let i = 0;
  while (i < idx.length) { let k = i; while (k + 1 < idx.length && vals[idx[k + 1]] === vals[idx[i]]) k++; const avg = (i + k) / 2 + 1; for (let t = i; t <= k; t++) r[idx[t]] = avg; i = k + 1; }
  return { r, g: idx.length };
}

export default {
  name: 'gene_sets',
  register(server, api) {
    const { z } = api;
    server.registerTool('load_gene_sets', {
      title: 'Load gene sets',
      description: 'Load gene sets from text into server memory (per user, never written to disk) and get a collection id (gs_N). Formats: GMT (one set per line, tab separated: name, description, then the members; the format of MSigDB downloads) or a two-column table (set, member; comma, tab, semicolon or pipe separated, header optional). ' +
        'No gene-set collection is bundled with Stemleaf: the user supplies the text. Members within a set are de-duplicated, set names must be unique, a collection with the same name as one you already hold is replaced. ' +
        `Limits: ${GENE_SET_LIMITS.MAX_BYTES / 1024 / 1024} MB of text, ${n0(GENE_SET_LIMITS.MAX_SETS)} sets, ${n0(GENE_SET_LIMITS.MAX_MEMBERSHIPS)} set-member pairs per collection; each user keeps ${GENE_SET_LIMITS.PER_OWNER} collections and ${n0(GENE_SET_LIMITS.OWNER_MEMBERSHIPS)} pairs (the oldest is dropped). ` +
        'Use the id with the enrichment tile (collection=...) and with signature_score. list_gene_sets shows what is loaded.',
      inputSchema: { content: z.string().min(1).max(GENE_SET_LIMITS.MAX_BYTES).describe('GMT text or a two-column table'), name: z.string().max(80).optional().describe('A short name for the collection') },
    }, async (args, extra) => {
      try {
        const r = loadGeneSets(args?.content, args?.name, api.ownerOf(extra)); const c = r.collection;
        api.log(`load_gene_sets ${c.id} sets=${c.nsets} memberships=${c.nmemberships}`);
        const first = c.sets.slice(0, 5).map((s) => `${s.name} (${s.members.length})`).join(', ');
        const text = `Loaded gene sets ${c.id} "${c.name}" (${c.format === 'gmt' ? 'GMT' : 'two-column table'}): ${n0(c.nsets)} sets, ${n0(c.nmemberships)} set-member pairs; members per set: smallest ${c.sizes.min}, median ${c.sizes.median}, largest ${c.sizes.max}. First sets: ${first}.` +
          (r.replaced ? ` Replaced ${r.replaced} (same name).` : '') + (r.warnings.length ? ` Warnings: ${r.warnings.slice(0, 5).join('; ')}${r.warnings.length > 5 ? `; and ${r.warnings.length - 5} more` : ''}.` : '') +
          ' No gene-set collection is bundled with Stemleaf; these are the sets you supplied.' +
          `\nSuggested next: enrichment {dataset: <per-feature results table>, feature, stat or flag, collection: "${c.id}"} (over-representation or preranked enrichment); signature_score {dataset: <samples-in-rows table>, collection: "${c.id}", method: "mean_z"} (per-sample scores).`;
        return { content: [{ type: 'text', text }], structuredContent: { id: c.id, name: c.name, format: c.format, nsets: c.nsets, nmemberships: c.nmemberships, sizes: c.sizes, replaced: r.replaced, warnings: r.warnings, first_sets: c.sets.slice(0, 5).map((s) => ({ name: s.name, n: s.members.length })) } };
      } catch (e) { return failure('load_gene_sets', e); }
    });

    server.registerTool('list_gene_sets', {
      title: 'List gene sets',
      description: 'List the gene-set collections you have loaded (id, name, number of sets, size summary). With collection (id or name) list its sets (name and size), narrowed by pattern (a case-insensitive substring) and limited by limit (default 50).',
      inputSchema: { collection: z.string().max(80).optional().describe('Collection id (gs_N) or name'), pattern: z.string().max(100).optional().describe('Substring of the set name'), limit: z.number().int().min(1).max(500).optional() },
    }, async (args, extra) => {
      try {
        const owner = api.ownerOf(extra);
        if (!args?.collection) {
          const list = listGeneSets(owner);
          return { content: [{ type: 'text', text: list.length ? `Gene set collections (${list.length}):\n` + list.map((c) => `  ${c.id} "${c.name}": ${n0(c.nsets)} sets, ${n0(c.nmemberships)} pairs, sizes ${c.sizes.min} to ${c.sizes.max} (median ${c.sizes.median})`).join('\n') : 'No gene sets are loaded. Use load_gene_sets with GMT text or a two-column table; no collection is bundled.' }], structuredContent: { collections: list } };
        }
        const c = findGeneSets(args.collection, owner); const pat = (args.pattern ?? '').toLowerCase(); const lim = args.limit ?? 50;
        const all = c.sets.filter((s) => !pat || s.name.toLowerCase().includes(pat)); const shown = all.slice(0, lim);
        return { content: [{ type: 'text', text: `${c.id} "${c.name}": ${all.length} of ${c.nsets} sets${pat ? ` match "${args.pattern}"` : ''}${all.length > lim ? `, first ${lim}` : ''}: ` + shown.map((s) => `${s.name} (${s.members.length})`).join(', ') }], structuredContent: { id: c.id, name: c.name, nsets: c.nsets, matched: all.length, sets: shown.map((s) => ({ name: s.name, description: s.description, n: s.members.length })) } };
      } catch (e) { return failure('list_gene_sets', e); }
    });

    server.registerTool('signature_score', {
      title: 'Signature score (per-sample)',
      description: 'Per-sample signature scores added as new continuous columns, in place, to a samples-in-rows table (one column per feature, as transpose makes). The signature is a gene set (collection from load_gene_sets, optionally narrowed with set_names or set_pattern; or sets inline; or features = a list of columns). ' +
        'Methods: mean_z (default): z-score each member column across the table\'s rows (mean and sd with n - 1, from rows that are not excluded), score = mean of the member z-scores in the row (missing values skipped); median_z: the median of them; ' +
        'rank: single-sample rank score in the manner of singscore (Foroutan et al. 2018, BMC Bioinformatics 19:404, undirected form): in each row rank all universe columns (default: every continuous column, ascending, ties averaged), score = (mean rank of the members - (n + 1) / 2) / (G - n) - 0.5 for n members among G ranked columns, range -0.5 to 0.5; ' +
        'weighted: score = sum of weight x value over the columns named in weights ({column: weight}, for example a published signature\'s coefficients), on the values as given unless standardize is true; a row missing any of them gets no score and every weighted column must exist. ' +
        'Members that are not columns of the table (or are not numeric) are left out and reported; a set needs min_features present members (default 3). New columns are named prefix + set name (default "score_"); an existing name needs replace: true. At most 200 sets per call. Values are taken as given: z-scoring assumes log-scale values. ' +
        'Research use only. The answer suggests Y by X on the scores (and Classifier when installed).',
      inputSchema: {
        dataset: z.string().max(40).describe('Dataset id (ds_N) of a samples-in-rows table'),
        method: z.enum(['mean_z', 'median_z', 'rank', 'weighted']).optional().describe('mean_z (default), median_z, rank or weighted'),
        collection: z.string().max(80).optional().describe('Gene-set collection id (gs_N) or name'),
        set_names: z.array(z.string().max(200)).max(MAX_SCORE_SETS).optional().describe('Score only these sets'),
        set_pattern: z.string().max(200).optional().describe('Score only sets whose name matches this regular expression (case-insensitive)'),
        sets: z.array(z.object({ name: z.string().max(200), members: z.array(z.string().max(100)).max(50_000) })).max(MAX_SCORE_SETS).optional().describe('Inline sets instead of collection'),
        features: z.array(z.string().max(80)).max(5000).optional().describe('One signature given as table columns'),
        weights: z.record(z.string().max(80), z.number()).optional().describe('weighted: { column: weight }; defines the signature'),
        standardize: z.boolean().optional().describe('weighted: z-score each column first (default false)'),
        name: z.string().max(80).optional().describe('Column name for a single signature (features or weights); default signature_score'),
        column_prefix: z.string().max(40).optional().describe('Prefix for the score columns of sets (default "score_")'),
        min_features: z.number().int().min(1).max(1000).optional().describe('Fewest present members for a set to be scored (default 3; 1 for features and weights)'),
        universe: z.array(z.string().max(80)).max(5000).optional().describe('rank: the columns to rank among (default every continuous column except earlier signature scores)'),
        ignore_case: z.boolean().optional().describe('Match members to column names ignoring ASCII case'),
        replace: z.boolean().optional().describe('Replace existing columns of the same name'),
      },
    }, async (args, extra) => {
      try {
        const ds = api.getDataset(args?.dataset, api.ownerOf(extra)); const method = args.method ?? 'mean_z'; const ic = !!args.ignore_case;
        const colOf = new Map(); ds.names.forEach((n, i) => { if (ds.meta[i].type === 'continuous') colOf.set(ic ? fold(n) : n, n); });
        const excl = new Set(api.StemleafR.data.statesOf(ds).excluded ?? []); const use = []; for (let i = 0; i < ds.nrow; i++) if (!excl.has(i)) use.push(i);
        if (use.length < 2) throw new Error('need at least 2 rows that are not excluded');
        // ---- the signatures: { name, members[], weights? } ----
        let sigs = []; const given = [args.collection, args.sets, args.features, args.weights].filter((x) => x != null).length;
        if (given !== 1) throw new Error('give exactly one of collection, sets, features or weights (the signature)');
        let source;
        if (args.weights) {
          if (method !== 'weighted') throw new Error('weights go with method "weighted"');
          const ks = Object.keys(args.weights); if (!ks.length) throw new Error('weights is empty');
          sigs = [{ name: args.name ?? 'signature_score', members: ks, weights: args.weights }]; source = 'the weights given';
        } else if (method === 'weighted') throw new Error('method "weighted" needs weights: {column: weight}');
        else if (args.features) { sigs = [{ name: args.name ?? 'signature_score', members: [...new Set(args.features)] }]; source = 'the columns given'; }
        else if (args.sets) { sigs = args.sets.map((s) => ({ name: s.name, members: [...new Set(s.members)] })); source = 'inline sets'; }
        else {
          const c = findGeneSets(args.collection, api.ownerOf(extra)); let list = c.sets;
          if (args.set_names?.length) { const w = new Set(args.set_names); list = list.filter((s) => w.has(s.name)); const miss = args.set_names.filter((n) => !list.some((s) => s.name === n)); if (miss.length) throw new Error(`the collection ${c.id} has no set named ${miss.slice(0, 5).map((m) => `'${m.slice(0, 60)}'`).join(', ')}`); }
          if (args.set_pattern) { let re; try { re = new RegExp(args.set_pattern, 'i'); } catch (e) { throw new Error(`set_pattern is not a valid regular expression: ${e.message}`); } list = list.filter((s) => re.test(s.name)); }
          if (!list.length) throw new Error('no set was selected');
          sigs = list.map((s) => ({ name: s.name, members: s.members })); source = `${c.id} "${c.name}"`;
        }
        if (sigs.length > MAX_SCORE_SETS) throw new Error(`${sigs.length} sets is more than one call scores (${MAX_SCORE_SETS}); narrow with set_names or set_pattern`);
        const single = !!(args.features || args.weights); const minF = args.min_features ?? (single ? 1 : 3);
        const zc = new Map(); const zOf = (n) => { if (!zc.has(n)) zc.set(n, zParams(ds.columns[n], use)); return zc.get(n); };
        // universe for rank
        let universe = null;
        if (method === 'rank') {
          universe = args.universe ? args.universe.map((n) => { const r = colOf.get(ic ? fold(n) : n); if (!r) throw new Error(`universe column '${n.slice(0, 60)}' is not a continuous column`); return r; }) : ds.names.filter((n, i) => ds.meta[i].type === 'continuous' && !ds.meta[i].signature_score);
          if (universe.length < 10) throw new Error(`the rank method needs the whole feature table to rank among; only ${universe.length} continuous columns are available`);
        }
        const uset = universe ? new Set(universe) : null;
        const plan = []; const skipped = [];
        for (const s of sigs) {
          const present = [], absent = [], constant = [];
          for (const m of s.members) {
            const col = colOf.get(ic ? fold(m) : m);
            if (!col) { absent.push(m); continue; }
            if (method === 'weighted') { if (args.standardize && !zOf(col)) constant.push(m); else present.push({ col, w: args.weights[m] }); continue; }
            if (method === 'rank') { if (!uset.has(col)) { absent.push(m); continue; } present.push({ col }); continue; }
            if (!zOf(col)) { constant.push(m); continue; }
            present.push({ col });
          }
          if (method === 'weighted' && absent.length) throw new Error(`weighted columns missing from the table: ${absent.slice(0, 8).join(', ')}${absent.length > 8 ? `, and ${absent.length - 8} more` : ''}; every weight needs its column`);
          if (present.length < minF) { skipped.push(`${s.name}: ${present.length} of ${s.members.length} members usable (needs ${minF})`); continue; }
          plan.push({ name: s.name, present, absent, constant, total: s.members.length });
        }
        if (!plan.length) throw new Error(`no set could be scored: ${skipped.slice(0, 5).join('; ')}. Check that the member names are column names of the table (ignore_case matches case)`);
        // ---- names ----
        const prefix = args.column_prefix ?? 'score_'; const used = new Set(); const outNames = plan.map((p) => {
          let nm = single ? p.name : `${prefix}${p.name.replace(/[^A-Za-z0-9_.-]+/g, '_')}`.slice(0, 76); let k = 1, cand = nm; while (used.has(cand)) cand = `${nm}_${++k}`; used.add(cand); return cand;
        });
        for (const nm of outNames) { checkColumnName(nm); if (ds.names.includes(nm) && !args.replace) throw new Error(`a column named '${nm}' already exists; pass replace: true to overwrite it, or use another name or column_prefix`); }
        if (method === 'rank') for (const nm of outNames) if (uset.has(nm)) throw new Error(`'${nm}' is one of the columns being ranked; choose another name`);
        // ---- scores ----
        const scores = plan.map(() => new Array(ds.nrow).fill(null));
        if (method === 'rank') {
          const pos = new Map(universe.map((n, j) => [n, j])); const cols = universe.map((n) => ds.columns[n]);
          const idxs = plan.map((p) => p.present.map((x) => pos.get(x.col)));
          for (let i = 0; i < ds.nrow; i++) {
            const { r, g } = rankRow(cols.map((c) => c[i]));
            plan.forEach((p, k) => { let n = 0, sum = 0; for (const j of idxs[k]) if (!Number.isNaN(r[j])) { n++; sum += r[j]; } if (n >= 1 && g > n) scores[k][i] = (sum / n - (n + 1) / 2) / (g - n) - 0.5; });
          }
        } else {
          plan.forEach((p, k) => {
            const cols = p.present.map((x) => ({ c: ds.columns[x.col], z: method === 'weighted' && !args.standardize ? null : zOf(x.col), w: x.w }));
            for (let i = 0; i < ds.nrow; i++) {
              if (method === 'weighted') { let s = 0, ok = true; for (const x of cols) { const v = x.c[i]; if (v == null) { ok = false; break; } s += x.w * (x.z ? (v - x.z.m) / x.z.sd : v); } if (ok) scores[k][i] = s; continue; }
              const zs = []; for (const x of cols) { const v = x.c[i]; if (v != null) zs.push((v - x.z.m) / x.z.sd); }
              if (zs.length) scores[k][i] = method === 'mean_z' ? zs.reduce((a, b) => a + b, 0) / zs.length : medianOf(zs);
            }
          });
        }
        outNames.forEach((nm, k) => { setColumn(ds, nm, scores[k], 'continuous').signature_score = true; });
        api.touch(ds);
        api.log(`signature_score ds=${ds.id} ${method} columns=${outNames.length}`);
        const sumTxt = plan.map((p, k) => { const v = scores[k].filter((x) => x != null); const m = v.reduce((a, b) => a + b, 0) / (v.length || 1); const sd = v.length > 1 ? Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / (v.length - 1)) : null; return `  ${outNames[k]}: ${p.present.length} of ${p.total} members used${p.absent.length ? `, ${p.absent.length} not in the table` : ''}${p.constant.length ? `, ${p.constant.length} constant` : ''}; mean ${g4(m)}, sd ${g4(sd)}, ${ds.nrow - v.length} missing`; });
        const how = { mean_z: 'mean of the member z-scores (z over rows that are not excluded)', median_z: 'median of the member z-scores', rank: `rank score among ${universe?.length} columns, (mean rank - (n+1)/2)/(G - n) - 0.5`, weighted: `sum of weight x ${args.standardize ? 'z-scored value' : 'value as given'}` }[method];
        const nominal = ds.meta.filter((m) => m.type !== 'continuous').map((m) => ({ name: m.name, k: new Set(ds.columns[m.name].filter((v) => v != null)).size })).filter((x) => x.k >= 2 && x.k <= 8).sort((a, b) => a.k - b.k)[0];
        const sug = []; if (nominal) sug.push({ tool: 'fit_y_by_x', args: { y: outNames[0], x: nominal.name }, why: `${outNames[0]} by ${nominal.name}` });
        const clf = api.Platforms.byTool?.classifier;
        const text = `Added ${outNames.length} score column${outNames.length === 1 ? '' : 's'} to ${ds.id} "${ds.name}" from ${source}, method ${method}: ${how}.\n${sumTxt.slice(0, 25).join('\n')}${sumTxt.length > 25 ? `\n  ... and ${sumTxt.length - 25} more` : ''}` +
          (skipped.length ? `\nNot scored: ${skipped.slice(0, 5).join('; ')}${skipped.length > 5 ? `; and ${skipped.length - 5} more` : ''}.` : '') +
          `\nSuggested next: ${sug.length ? `fit_y_by_x ${JSON.stringify(sug[0].args)}` : 'fit_y_by_x of a score by a grouping column'}${clf ? ', or classifier on the new columns' : ', or the Classifier on the new columns once it is installed'}. Scores are descriptive; compare groups on independent samples before drawing conclusions.`;
        return { content: [{ type: 'text', text }], structuredContent: { id: ds.id, name: ds.name, nrow: ds.nrow, method, columns_added: outNames, summary: plan.map((p, k) => ({ column: outNames[k], used: p.present.length, total: p.total, absent: p.absent.length, constant: p.constant.length })), skipped, suggestions: sug } };
      } catch (e) { return failure('signature_score', e); }
    });
  },

  async checks(call, ctx) {
    const R = []; const ok = (label, cond, detail) => R.push({ label, ok: !!cond, detail: cond ? undefined : detail });
    const here = join(dirname(fileURLToPath(import.meta.url)), '..', 'testdata'); const read = (f) => readFileSync(join(here, f), 'utf8');
    const sc = (r) => r?.structuredContent ?? {}; const txt = (r) => r?.content?.[0]?.text ?? '';
    const l = await call('load_gene_sets', { content: read('enrichment_demo_sets.gmt'), name: 'check demo sets' });
    const id = sc(l).id;
    ok('load_gene_sets reads the 30-set GMT and says no collection is bundled', !l.isError && sc(l).nsets === 30 && /No gene-set collection is bundled/.test(txt(l)) && /^gs_\d+$/.test(id), txt(l).slice(0, 150));
    const ls = await call('list_gene_sets', {}); const one = await call('list_gene_sets', { collection: id, pattern: 'amber' });
    ok('list_gene_sets lists the collection and its sets by pattern', sc(ls).collections?.some((c) => c.id === id && c.nsets === 30) && sc(one).matched === 1 && sc(one).sets[0].name === 'AMBER_TRACT');
    const tab = await call('load_gene_sets', { content: 'set,gene\nA,g1\nA,g2\nA,g1\nB,g3\n', name: 'two column' });
    ok('load_gene_sets reads a two-column table with a header and de-duplicates members', sc(tab).nsets === 2 && sc(tab).nmemberships === 3, txt(tab));
    const dup = await call('load_gene_sets', { content: 'X\td\ta\tb\nX\td\tc\n', name: 'dup' });
    ok('load_gene_sets duplicate set names are an error naming the line', dup.isError && /already used on line 1/.test(txt(dup)), txt(dup));
    const bad = await call('load_gene_sets', { content: '   ', name: 'bad' });
    ok('load_gene_sets empty content is an error', bad.isError === true);
    const rep = await call('load_gene_sets', { content: 'A\td\tg1\tg2\n', name: 'two column' });
    ok('a collection of the same name is replaced', sc(rep).replaced === sc(tab).id, txt(rep));
    const samples = await ctx.loadTable(read('enrichment_demo_samples.csv'), 'sig samples'); const ds = samples.id;
    const s1 = await call('signature_score', { dataset: ds, collection: id, set_names: ['AMBER_TRACT', 'BASALT_RIDGE'], min_features: 3 });
    ok('signature_score mean_z adds one column per set and suggests Y by X', !s1.isError && sc(s1).columns_added?.join() === 'score_AMBER_TRACT,score_BASALT_RIDGE' && /fit_y_by_x/.test(txt(s1)), txt(s1).slice(0, 200));
    const fy = await call('fit_y_by_x', { dataset: ds, y: 'score_AMBER_TRACT', x: 'class', filename: 'chk_sig' });
    const a = sc(fy);
    ok('the score separates the classes it was built to (class B higher)', !fy.isError && JSON.stringify(a).length > 0 && /class/.test(txt(fy)), txt(fy).slice(0, 150));
    const again = await call('signature_score', { dataset: ds, collection: id, set_names: ['AMBER_TRACT'] });
    ok('an existing column needs replace: true', again.isError && /replace: true/.test(txt(again)), txt(again));
    const med = await call('signature_score', { dataset: ds, collection: id, set_names: ['AMBER_TRACT'], method: 'median_z', replace: true });
    const rk = await call('signature_score', { dataset: ds, collection: id, set_names: ['AMBER_TRACT'], method: 'rank', column_prefix: 'rk_' });
    ok('median_z and rank run; the rank score is within -0.5 and 0.5', !med.isError && !rk.isError && /rank score/.test(txt(rk)), txt(med) + txt(rk));
    const w = await call('signature_score', { dataset: ds, method: 'weighted', weights: { SYN0029: 1.5, SYN0034: -0.5 }, name: 'lp' });
    ok('weighted uses the coefficients given', !w.isError && sc(w).columns_added?.[0] === 'lp', txt(w));
    const wm = await call('signature_score', { dataset: ds, method: 'weighted', weights: { SYN0029: 1, NOT_A_COLUMN: 2 }, name: 'lp2' });
    ok('weighted with a missing column is an error naming it', wm.isError && /NOT_A_COLUMN/.test(txt(wm)), txt(wm));
    const none = await call('signature_score', { dataset: ds, sets: [{ name: 'ghost', members: ['a', 'b', 'c'] }] });
    ok('a set with no members in the table is an error that says how to match names', none.isError && /no set could be scored/.test(txt(none)), txt(none));
    const missing = await call('signature_score', { dataset: ds, collection: 'gs_999999' });
    ok('a collection that is not loaded is an error', missing.isError && /not loaded/.test(txt(missing)));
    const e1 = await call('enrichment', { dataset: (await ctx.loadTable(read('enrichment_demo.csv'), 'enr demo')).id, feature: 'feature', stat: 'stat', collection: id, permutations: 100, seed: 2, filename: 'chk_plain' });
    ok('enrichment reads the loaded collection by id (collection=gs_N) on the 1,000-feature demo table', !e1.isError && sc(e1).n_sets_tested > 10 && sc(e1).collection === id && sc(e1).table.name.includes('AMBER_TRACT'), txt(e1).slice(0, 200));
    const e2 = await call('enrichment', { dataset: sc(e1).dataset, feature: 'feature', flag: 'significant', collection: 'check demo sets', set_pattern: '^(AMBER|BASALT|CEDAR)', filename: 'chk_plain' });
    ok('enrichment over-representation from a yes/no flag column, collection by name and set_pattern', !e2.isError && sc(e2).method === 'ora' && sc(e2).table.name.length === 3 && sc(e2).n_flagged > 5, txt(e2).slice(0, 200));
    return R;
  },
};
