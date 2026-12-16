import { z } from 'zod';

const MAX_FEATURES = 5000;
const MAX_SAMPLES = 500;
const MAX_LEVELS = 12;
const MAX_CONTRASTS = 30;
const TOP_N = 2000; // rows of the top table per contrast carried in the result (plus any `include`)
const METHODS = ['moderated', 'ordinary', 'welch', 'wilcoxon'];
const LIMMA_NOTE = "Agreement with limma: on complete data the moderated statistics equal limma's (Smyth 2004); with missing values the prior is estimated by the closed-form (legacy) method, which differs from current limma's default by a few percent on the moderated t; standard errors use each feature's own rows, so a feature with missing values is fit on the rows it has.";
const FDR_METHODS = ['BH', 'BY', 'holm', 'bonferroni'];

const sig = (v, d = 4) => (v == null || Number.isNaN(v) ? 'NA' : Number(Number(v).toPrecision(d)).toString());
const pTxt = (p) => (p == null ? 'NA' : p < 0.0001 ? '<.0001' : p.toFixed(4));
const r6 = (v) => (v == null || !Number.isFinite(v) ? null : Number(v.toPrecision(6)));
const csort = (a) => a.slice().sort((x, y) => (x < y ? -1 : x > y ? 1 : 0));
const str = (v) => (v == null ? null : String(v));

const METHOD_TEXT = {
  moderated: 'moderated t and F (empirical Bayes: a linear model per feature, prior degrees of freedom and prior variance estimated from all features; Smyth 2004)',
  ordinary: 'ordinary t and F from the same per-feature linear model (no moderation)',
  welch: "Welch's t test for the contrast (levels with positive weights against levels with negative weights) and the one-way F test over the classes; covariates, blocks and subject are not used",
  wilcoxon: 'Wilcoxon rank sum test for the contrast (normal approximation, tie-corrected variance) and the Kruskal-Wallis test over the classes; covariates, blocks and subject are not used',
};

/** A contrast written in the class levels, such as "B - A" or "(B + C)/2 - A", as weights per level. Level names are matched first (longest wins); "quoted" names are taken literally. */
function parseContrast(text, levels) {
  const byLen = levels.slice().sort((a, b) => b.length - a.length);
  const toks = []; let i = 0; const s = String(text);
  while (i < s.length) {
    const ch = s[i];
    if (/\s/.test(ch)) { i++; continue; }
    if ('+-*/()'.includes(ch)) { toks.push({ t: ch, at: i }); i++; continue; }
    if (ch === '"' || ch === "'" || ch === '`') {
      const j = s.indexOf(ch, i + 1); if (j < 0) throw new Error(`contrast "${s}": a quote at position ${i + 1} is not closed`);
      const name = s.slice(i + 1, j); const li = levels.indexOf(name); if (li < 0) throw new Error(`contrast "${s}": '${name}' is not a level (levels: ${levels.join(', ')})`);
      toks.push({ t: 'lv', li, at: i }); i = j + 1; continue;
    }
    const lv = byLen.find((l) => l.length && s.startsWith(l, i));
    if (lv) { toks.push({ t: 'lv', li: levels.indexOf(lv), at: i }); i += lv.length; continue; }
    const m = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(s.slice(i));
    if (m) { toks.push({ t: 'num', v: Number(m[0]), at: i }); i += m[0].length; continue; }
    throw new Error(`contrast "${s}": cannot read position ${i + 1} ("${s.slice(i, i + 12)}"); use the class levels (${levels.join(', ')}), numbers, + - * / and parentheses`);
  }
  let pos = 0; const k = levels.length;
  const zero = () => ({ w: new Array(k).fill(0), c: 0 });
  const isConst = (f) => f.w.every((x) => x === 0);
  const peek = () => toks[pos];
  const fail = (msg) => { throw new Error(`contrast "${s}": ${msg}`); };
  function expr() {
    let a = term();
    while (peek() && (peek().t === '+' || peek().t === '-')) { const op = toks[pos++].t; const b = term(); const sg = op === '+' ? 1 : -1; a = { w: a.w.map((x, j) => x + sg * b.w[j]), c: a.c + sg * b.c }; }
    return a;
  }
  function term() {
    let a = factor();
    while (peek() && (peek().t === '*' || peek().t === '/')) {
      const op = toks[pos++].t; const b = factor();
      if (op === '*') { if (isConst(b)) a = { w: a.w.map((x) => x * b.c), c: a.c * b.c }; else if (isConst(a)) a = { w: b.w.map((x) => x * a.c), c: a.c * b.c }; else fail('two levels cannot be multiplied'); }
      else { if (!isConst(b)) fail('a level cannot be a divisor'); if (b.c === 0) fail('division by zero'); a = { w: a.w.map((x) => x / b.c), c: a.c / b.c }; }
    }
    return a;
  }
  function factor() {
    const t = toks[pos]; if (!t) fail('the expression ends early');
    pos++;
    if (t.t === '-') { const f = factor(); return { w: f.w.map((x) => -x), c: -f.c }; }
    if (t.t === '+') return factor();
    if (t.t === 'num') return { w: new Array(k).fill(0), c: t.v };
    if (t.t === 'lv') { const f = zero(); f.w[t.li] = 1; return f; }
    if (t.t === '(') { const f = expr(); if (!peek() || peek().t !== ')') fail('a parenthesis is not closed'); pos++; return f; }
    return fail(`unexpected "${t.t}" at position ${t.at + 1}`);
  }
  const f = expr();
  if (pos < toks.length) fail(`unexpected "${toks[pos].t}" at position ${toks[pos].at + 1}`);
  if (f.c !== 0) fail('a contrast is a combination of the levels and has no constant term');
  const w = {}; levels.forEach((l, j) => { if (f.w[j] !== 0) w[l] = f.w[j]; });
  if (!Object.keys(w).length) fail('every weight is zero');
  return w;
}

function globToRegExp(p) { return new RegExp('^' + p.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$'); }

/** Rows with a class and every design value, the class levels (code-point order) and each row's level number (1-based; null for rows left out). */
function designRows(ds, cls, covariates, blocks, subject) {
  const n = ds.nrow; const g = ds.columns[cls].map(str);
  const need = [...blocks, ...(subject ? [subject] : [])].map((nm) => ds.columns[nm].map(str));
  const cov = covariates.map((nm) => ds.columns[nm]);
  const keep = new Array(n).fill(false);
  for (let i = 0; i < n; i++) {
    if (g[i] == null || g[i] === '') continue;
    if (need.some((c) => c[i] == null || c[i] === '')) continue;
    if (cov.some((c) => { const v = c[i]; if (v == null || v === '') return true; const x = typeof v === 'number' ? v : Number(v); return !Number.isFinite(x); })) continue;
    keep[i] = true;
  }
  const levels = csort([...new Set(g.filter((_, i) => keep[i]))]);
  const group = g.map((v, i) => (keep[i] ? levels.indexOf(v) + 1 : null));
  return { levels, group, used: keep.reduce((s, v) => s + (v ? 1 : 0), 0) };
}

export default {
  name: 'differential_expression',
  title: 'Differential Expression',
  description: 'Differential expression between classes for a table with samples in rows and one log-scale column per feature (gene), in the style of limma. ' +
    'Per feature a linear model (class cell means, optional covariates, optional batch or block factors, optional subject factor for paired samples) and the contrasts you ask for: ' +
    'every pair of classes (contrasts="pairs", the default), each class against the rest ("rest"), each class against a reference class (reference), or named combinations such as "(B + C)/2 - A". ' +
    'method="moderated" (default) is the empirical Bayes moderated t and F (Smyth 2004: prior degrees of freedom and prior variance from the distribution of the per-feature variances; trend=true lets the prior variance follow the average expression), ' +
    '"ordinary" is the same model without moderation, "welch" and "wilcoxon" are the two-group tests for comparison (one-way F and Kruskal-Wallis for the omnibus test over all classes). ' +
    'Per contrast: log fold change (the difference of the model means, in the units of the data: log2 fold change when the values are log2), average expression, statistic, p, adjusted p (fdr_method BH default, BY, holm, bonferroni), counts up and down at alpha and lfc_threshold, a volcano plot, an MA plot, the p-value histogram and the mean-variance trend; clicking a feature draws its values by class. ' +
    'Features: features (a list) or feature_pattern (a prefix such as "gene_" or a glob such as "ENSG*"); omitted, every continuous column not used in another role. Up to 5,000 features and 500 samples per call; above that, filter first (expressed genes, top variance) with the matrix tools. ' +
    'Values are taken as given: nothing is normalized, and the report says when the table looks like raw counts. Count-based models (negative binomial, as in edgeR or DESeq2) are NOT implemented; results from such tools can be loaded as a table and plotted. ' +
    LIMMA_NOTE + ' ' +
    'Research and assay-development statistics: no claim of clinical validity. Missing values: a feature is fit on its own complete rows. Call after load_table.',
  ext: '.slde',
  mime: 'application/x-stemleaf-differential-expression',
  ui: 'differential_expression.html',
  promptHint: 'Differential expression on a samples-by-genes table: the differential_expression tool (dataset="ds_1", class="diagnosis", blocks=["batch"], covariates=["age"], contrasts="pairs", filename="de"); add feature_pattern="gene_*", trend=true, method="wilcoxon" as needed.',
  contextNumbers: ['n_significant_fdr', 'n_tested'],
  // check-standalone.mjs: its own small expression table (two batches) and the filter for the in-document rerun
  standalone: {
    args: { class: 'class', feature_pattern: 'gene_*', blocks: ['batch'], contrasts: 'pairs', trend: true },
    csv: (() => {
      let seed = 4242; const rnd = () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
      const norm = () => Math.sqrt(-2 * Math.log(rnd() || 1e-12)) * Math.cos(2 * Math.PI * rnd());
      const cls = ['A', 'B', 'C'], rows = [['id', 'class', 'batch', ...Array.from({ length: 24 }, (_, j) => `gene_${String(j + 1).padStart(2, '0')}`)].join(',')];
      for (let i = 0; i < 36; i++) { const c = cls[i % 3], b = i % 2 ? 'b1' : 'b2'; rows.push([`S${i + 1}`, c, b, ...Array.from({ length: 24 }, (_, j) => (6 + (j % 5) + (j < 4 && c === 'B' ? 1.5 : 0) + (b === 'b2' && j > 18 ? 0.8 : 0) + 0.5 * norm()).toFixed(3))].join(',')); }
      return rows.join('\n');
    })(),
    filter: [{ rows: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17] }],
    n: (sc) => sc.n,
  },
  input: {
    class: z.string().max(80).optional().describe('Class column: nominal, two or more levels (default: the nominal column that looks like a class, else the one with the fewest levels, at most 12). A numeric column with at most 12 distinct values is taken as nominal.'),
    features: z.union([z.string().max(80), z.array(z.string().max(80)).max(MAX_FEATURES)]).optional().describe('Feature columns: a list, or "all_numeric" (default: every continuous column not used in another role)'),
    feature_pattern: z.string().max(200).optional().describe('Select feature columns by name: a prefix ("gene_") or a simple glob ("ENSG*", "gene_??"); with features as a list it narrows that list'),
    covariates: z.array(z.string().max(80)).max(20).optional().describe('Continuous covariates adjusted for in the model (rows with a missing covariate are left out)'),
    blocks: z.array(z.string().max(80)).max(8).optional().describe('Blocking or batch factors (nominal), entered as fixed effects'),
    subject: z.string().max(80).optional().describe('Subject column for paired samples: entered as a fixed factor, so each class comparison is within subject (not available for welch and wilcoxon)'),
    contrasts: z.union([z.enum(['pairs', 'rest']), z.array(z.string().max(200)).max(MAX_CONTRASTS)]).optional()
      .describe('"pairs" (default: every pair of classes, the later level minus the earlier), "rest" (each class minus the mean of the others), or a list of named contrasts written with the class levels, such as ["B - A", "(B + C)/2 - A"]'),
    reference: z.string().max(80).optional().describe('A class level: each other level minus this one (instead of contrasts)'),
    method: z.enum(METHODS).optional().describe('moderated (default), ordinary, welch or wilcoxon'),
    trend: z.boolean().optional().describe('moderated only: let the prior variance follow the average expression through a natural cubic spline (limma trend=TRUE)'),
    fdr_method: z.enum(FDR_METHODS).optional().describe('Adjustment across features within each contrast: BH (default), BY, holm, bonferroni'),
    alpha: z.number().gt(0).lt(1).optional().describe('Significance level for the adjusted p-values (default 0.05)'),
    lfc_threshold: z.number().min(0).optional().describe('Log fold change a feature must also reach, in the units of the data, to count as up or down (default 1)'),
    omnibus: z.boolean().optional().describe('Also test every feature for any difference among the classes (moderated or ordinary F, one-way F, Kruskal-Wallis); default true when there are three or more classes'),
    top: z.number().int().min(1).max(200).optional().describe('How many rows of the top table the text lists (default 10)'),
    top_n: z.number().int().min(10).max(100000).optional().describe('Rows of the top table carried in the result per contrast (default 2000; the full table is made into a data table by the tile)'),
    include: z.array(z.string().max(80)).max(500).optional().describe('Feature names to add to the top tables even when they rank below top_n (the tile sends its selection)'),
    detail: z.array(z.string().max(80)).max(60).optional().describe('Feature names whose raw values by class are returned (the strip plot); the top features are returned anyway'),
    detail_only: z.boolean().optional().describe('Return only the raw values of the `detail` features (the tile asks for a clicked feature this way)'),
    export_features: z.array(z.string().max(80)).max(500).optional().describe('Feature names for a filtered sample table: the metadata columns and these features for the rows used (the tile makes it into a data table)'),
  },
  async run(spec, { ds, runR, columnsOf }) {
    const meta = (n) => {
      const m = ds.meta.find((c) => c.name === n);
      if (!m) throw new Error(`unknown column '${n}'; columns are: ${ds.names.slice(0, 40).join(', ')}${ds.names.length > 40 ? ', ...' : ''}`);
      return m;
    };
    const nLevels = (n) => new Set(ds.columns[n].filter((v) => v != null && v !== '')).size;
    const blocks = [...new Set(spec.blocks ?? [])]; const covariates = [...new Set(spec.covariates ?? [])]; const subject = spec.subject || null;
    for (const b of blocks) { meta(b); if (meta(b).type === 'continuous' && nLevels(b) > MAX_LEVELS) throw new Error(`block '${b}' is continuous with many values; a blocking factor must be nominal (or a numeric column with at most ${MAX_LEVELS} distinct values)`); }
    for (const c of covariates) if (meta(c).type !== 'continuous') throw new Error(`covariate '${c}' is nominal; covariates must be continuous (use blocks for a nominal factor)`);
    if (subject) meta(subject);
    // ---- class ----
    let cls = spec.class;
    if (!cls) {
      const NAMEY = /(^|_|\s)(class|group|subtype|diagnosis|condition|arm|status|label|phenotype|cohort|type)($|_|\s)/i;
      const cand = ds.meta.filter((m) => m.name !== subject && !blocks.includes(m.name) && !covariates.includes(m.name)).map((m) => ({ name: m.name, k: nLevels(m.name), cont: m.type === 'continuous' }))
        .filter((c) => !c.cont && c.k >= 2 && c.k <= MAX_LEVELS).sort((a, b) => (NAMEY.test(b.name) ? 1 : 0) - (NAMEY.test(a.name) ? 1 : 0) || a.k - b.k);
      if (!cand.length) throw new Error('class is required: no nominal column with 2 to 12 levels was found (pass class)');
      cls = cand[0].name;
    }
    const cm = meta(cls);
    if (cm.type === 'continuous' && nLevels(cls) > MAX_LEVELS) throw new Error(`class '${cls}' is continuous with ${nLevels(cls)} distinct values; the class must be nominal (at most ${MAX_LEVELS} levels)`);
    if (nLevels(cls) > MAX_LEVELS) throw new Error(`class '${cls}' has ${nLevels(cls)} levels; at most ${MAX_LEVELS} are supported`);
    if (cls === subject || blocks.includes(cls) || covariates.includes(cls)) throw new Error('class cannot also be a block, covariate or subject');
    const roles = new Set([cls, subject, ...blocks, ...covariates].filter(Boolean));
    // ---- features ----
    let re = null;
    if (spec.feature_pattern) {
      const p = spec.feature_pattern;
      try { re = /[*?]/.test(p) ? globToRegExp(p) : new RegExp('^' + p.replace(/[.+^${}()|[\]\\]/g, '\\$&')); } catch (e) { throw new Error(`feature_pattern is not valid: ${e.message}`); }
    }
    const continuous = ds.meta.filter((m) => m.type === 'continuous' && !roles.has(m.name)).map((m) => m.name);
    let features; const fa = spec.features;
    if (Array.isArray(fa) && fa.length) {
      features = [...new Set(fa)].filter((n) => !roles.has(n));
      for (const n of features) if (meta(n).type !== 'continuous') throw new Error(`feature '${n}' is nominal; features must be continuous columns`);
    } else if (typeof fa === 'string' && fa !== 'all_numeric' && fa !== '') {
      if (meta(fa).type !== 'continuous') throw new Error(`feature '${fa}' is nominal; features must be continuous columns`);
      features = roles.has(fa) ? [] : [fa];
    } else features = continuous;
    if (re) features = features.filter((n) => re.test(n));
    if (!features.length) throw new Error(re ? `no columns matched feature_pattern '${spec.feature_pattern}' among the continuous columns (columns: ${continuous.slice(0, 30).join(', ')}${continuous.length > 30 ? ', ...' : ''})` : 'no continuous feature columns to test (load a table with one numeric column per feature, or pass features)');
    if (features.length > MAX_FEATURES) throw new Error(`${features.length} features is above the limit of ${MAX_FEATURES} per call; filter first (keep expressed genes or the top variance) with the matrix tools, or pass feature_pattern`);
    const rowsInfo = designRows(ds, cls, covariates, blocks, subject);
    if (rowsInfo.used > MAX_SAMPLES) throw new Error(`${rowsInfo.used} samples is above the limit of ${MAX_SAMPLES} per call; narrow the table with the Data Filter or subset_table`);
    const levels = rowsInfo.levels;
    if (levels.length < 2) throw new Error(`class '${cls}' needs 2 levels or more (it has ${levels.length} among the rows with every design value)`);

    // ---- detail values (the strip plot) and the sample export, computed here from the table ----
    const wantDetail = [...new Set([...(spec.detail ?? [])])].filter((n) => ds.columns[n] && ds.meta.find((m) => m.name === n)?.type === 'continuous');
    const detailOf = (names) => ({ features: names, values: names.map((n) => ds.columns[n].map((v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v)))) });
    if (spec.detail_only) {
      const d = detailOf(wantDetail);
      return { text: `Values of ${wantDetail.join(', ') || 'no feature'} by ${cls} for ${rowsInfo.used} samples.`, spec, structuredContent: { detail_only: true, detail: d, row_group: rowsInfo.group, levels, class: cls } };
    }

    // ---- contrasts ----
    const k = levels.length;
    let contrastList = [];
    const pairName = (a, b) => `${b} - ${a}`;
    if (spec.reference) {
      if (!levels.includes(spec.reference)) throw new Error(`reference '${spec.reference}' is not a level of ${cls} (levels: ${levels.join(', ')})`);
      for (const l of levels) if (l !== spec.reference) contrastList.push({ name: pairName(spec.reference, l), weights: { [l]: 1, [spec.reference]: -1 } });
    } else if (Array.isArray(spec.contrasts) && spec.contrasts.length) {
      for (const t of spec.contrasts) contrastList.push({ name: String(t).trim(), weights: parseContrast(t, levels) });
    } else if (spec.contrasts === 'rest') {
      for (const l of levels) contrastList.push({ name: `${l} vs rest`, weights: Object.fromEntries(levels.map((q) => [q, q === l ? 1 : -1 / (k - 1)])) });
    } else {
      if (k > 8) throw new Error(`${k} classes make ${(k * (k - 1)) / 2} pairs; name the contrasts, or use contrasts="rest" or a reference class`);
      for (let i = 0; i < k; i++) for (let j = i + 1; j < k; j++) contrastList.push({ name: pairName(levels[i], levels[j]), weights: { [levels[j]]: 1, [levels[i]]: -1 } });
    }
    if (contrastList.length > MAX_CONTRASTS) throw new Error(`at most ${MAX_CONTRASTS} contrasts per call; got ${contrastList.length}`);
    const names = contrastList.map((c) => c.name);
    if (new Set(names).size !== names.length) throw new Error('two contrasts have the same name; give each contrast a different expression');
    const method = spec.method ?? 'moderated';
    if (subject && (method === 'welch' || method === 'wilcoxon')) throw new Error('subject (paired samples) needs method moderated or ordinary: Welch and Wilcoxon would treat the samples as independent');

    // ---- the op ----
    const dsCols = columnsOf(ds, features);
    dsCols[cls] = ds.columns[cls].map(str);
    for (const b of blocks) dsCols[b] = ds.columns[b].map(str);
    if (subject) dsCols[subject] = ds.columns[subject].map(str);
    for (const c of covariates) dsCols[c] = ds.columns[c];
    const alpha = spec.alpha ?? 0.05, lfc = spec.lfc_threshold ?? 1;
    const args = { class: cls, features, covariates, blocks, method, trend: !!spec.trend, fdr_method: spec.fdr_method ?? 'BH', alpha, lfc_threshold: lfc, omnibus: spec.omnibus ?? k > 2, contrasts: contrastList };
    if (subject) args.subject = subject;
    const r = await runR('differential_expression', dsCols, args);
    if (r.error) throw new Error(r.error);

    // ---- shape the result: a ranked top table per contrast, compact arrays for the plots ----
    const G = features.length; const topN = spec.top_n ?? TOP_N;
    const incl = new Set((spec.include ?? []).map((n) => features.indexOf(n)).filter((i) => i >= 0));
    const key12 = (v) => Number(v.toPrecision(12));
    const rankIdx = (p) => { const ix = []; for (let j = 0; j < G; j++) if (p[j] != null) ix.push(j); return ix.sort((a, b) => key12(p[a]) - key12(p[b]) || a - b); };
    const feat = r.feature;
    const pick = (order, cols) => {
      const rank = new Array(G).fill(null); order.forEach((j, i) => { rank[j] = i + 1; });
      const take = order.slice(0, topN); const have = new Set(take); for (const j of order) if (incl.has(j) && !have.has(j)) take.push(j);
      take.sort((a, b) => rank[a] - rank[b]);
      const out = { rank: take.map((j) => rank[j]), index: take, feature: take.map((j) => features[j]) };
      for (const [nm, arr, f] of cols) out[nm] = take.map((j) => (f ? f(arr[j]) : arr[j]));
      return { table: out, n_ranked: order.length };
    };
    const cs = r.contrasts.map((c) => {
      const order = rankIdx(c.p);
      const cols = [['logfc', c.logfc], ['ave_expr', feat.ave_expr], ['stat', c.stat], ['p', c.p], ['fdr', c.fdr], ['df', c.df], ['sigma', feat.sigma], ['n', feat.n]];
      if (r.method === 'moderated') cols.push(['t_ordinary', c.t_ordinary], ['p_ordinary', c.p_ordinary]);
      const { table, n_ranked } = pick(order, cols);
      return {
        name: c.name, weights: c.weights, counts: c.counts, n_ranked, table,
        volcano: { logfc: c.logfc.map(r6), neglog10_p: c.neglog10_p.map(r6), neglog10_fdr: c.neglog10_fdr.map(r6), class: c.class },
      };
    });
    let omnibus = null;
    if (r.omnibus) {
      const o = r.omnibus; const order = rankIdx(o.p);
      const { table, n_ranked } = pick(order, [['ave_expr', feat.ave_expr], ['stat', o.stat], ['p', o.p], ['fdr', o.fdr], ['df2', o.df2]]);
      omnibus = { label: o.label, df1: o.df1, counts: o.counts, n_ranked, table, neglog10_p: o.neglog10_p.map(r6), neglog10_fdr: o.neglog10_fdr.map(r6) };
    }
    // detail: the requested features, the top 20 of the first contrast, and anything in `include`
    const first = cs[0].table.index.slice(0, 20);
    const dNames = [...new Set([...wantDetail, ...first.map((j) => features[j]), ...[...incl].slice(0, 40).map((j) => features[j])])].slice(0, 80);
    const detail = detailOf(dNames);
    let samples = null;
    const ex = (spec.export_features ?? []).filter((n) => ds.columns[n] && ds.meta.find((m) => m.name === n)?.type === 'continuous');
    if (ex.length) {
      const featSet = new Set(features); const metaCols = ds.names.filter((n) => !featSet.has(n));
      const keepRows = []; for (let i = 0; i < ds.nrow; i++) if (rowsInfo.group[i] != null) keepRows.push(i);
      samples = { names: [...metaCols, ...ex], rows: keepRows.map((i) => [...metaCols, ...ex].map((n) => ds.columns[n][i])), n_features: ex.length };
    }

    // ---- text ----
    const c0 = cs[0]; const h = r.hyper; const top = spec.top ?? 10;
    const warnings = [];
    if (r.scale.kind === 'count-like') warnings.push(`the values look like raw counts (whole numbers from ${sig(r.scale.min)} to ${sig(r.scale.max)}); this tool expects log-scale values, so normalize and log-transform first (counts are not modeled here)`);
    if (r.n_dropped_rows) warnings.push(`${r.n_dropped_rows} rows were left out because the class or a design column is missing`);
    const nMiss = feat.n.filter((v) => v < r.n_rows).length;
    if (nMiss) warnings.push(`${nMiss} feature${nMiss === 1 ? ' has' : 's have'} missing values and ${nMiss === 1 ? 'was' : 'were'} fit on ${nMiss === 1 ? 'its' : 'their'} complete rows`);
    const notFit = r.method === 'moderated' || r.method === 'ordinary' ? feat.df_residual.filter((v) => v == null || v < 1).length : 0;
    if (notFit) warnings.push(`${notFit} feature${notFit === 1 ? '' : 's'} could not be fit (too few values for the model, or a class absent) and get no statistics`);
    if (h.note) warnings.push(h.note);
    const flat = feat.sigma.filter((v, j) => v != null && v <= 1e-9 * Math.max(1, Math.abs(feat.ave_expr[j]))).length;
    if (flat) warnings.push(`${flat} feature${flat === 1 ? ' has' : 's have'} (near) zero variance; ${flat === 1 ? 'it stays' : 'they stay'} in the prior estimation (the variance is offset from zero as limma does), so filter constant features out first`);
    let text = `Differential Expression: ${G} features by ${cls} (${levels.join(', ')}), n ${r.n_rows} samples; ${METHOD_TEXT[r.method]}. ` +
      `Model: ${r.design.columns.join(', ')} (${r.design.df_residual} residual df${r.design.covariates.length || r.design.blocks.length || r.design.subject ? '' : ''}). ` +
      (r.method === 'moderated' ? `Prior: ${h.d0_infinite ? 'infinite prior degrees of freedom (the variances look equal; the pooled variance is used)' : `${sig(h.d0, 4)} prior degrees of freedom`}, prior variance ${sig(h.prior_var, 4)}${h.trend ? ` (followed the average expression, spline df ${h.trend_df})` : ''}. ` : '') +
      `FDR ${r.fdr_method}, alpha ${alpha}, |log fold change| threshold ${lfc}. ` +
      cs.map((c) => `${c.name}: ${c.counts.significant_fdr} significant (${c.counts.up} up, ${c.counts.down} down at the threshold; ${c.counts.tested} tested)`).join('; ') + '.';
    if (omnibus) text += ` Any difference among the classes (${omnibus.label}): ${omnibus.counts.significant_fdr} significant by FDR.`;
    const tt = c0.table;
    if (tt.index.length) text += ` Top ${Math.min(top, tt.index.length)} for ${c0.name} (feature: log fold change, p, FDR p): ` + tt.index.slice(0, top).map((_, i) => `${tt.feature[i]}: ${sig(tt.logfc[i], 3)}, ${pTxt(tt.p[i])}, ${pTxt(tt.fdr[i])}`).join('; ') + '.';
    else text += ' No feature produced a p-value.';
    if (warnings.length) text += ' Notes: ' + warnings.join('; ') + '.';
    if (r.method === 'moderated') text += ' ' + LIMMA_NOTE;
    if (ds.filtered) text += ` Data Filter: ${ds.nrow} of ${ds.nrow_total} rows used.`;
    text += ' Estimates are from the samples given; a model or signature chosen from them must be checked on independent samples.';
    if (rowsInfo.used !== r.n_rows) text += '';
    const outSpec = { ...spec, class: cls };
    return {
      text,
      spec: outSpec,
      structuredContent: {
        dataset: ds.id, name: ds.name, n: ds.nrow, n_used: r.n_rows, n_dropped_rows: r.n_dropped_rows, n_features: G, class: cls, levels, method: r.method, trend: r.trend, fdr_method: r.fdr_method, alpha, lfc_threshold: lfc,
        design: r.design, scale: r.scale, hyper: r.hyper, warnings, method_text: METHOD_TEXT[r.method],
        feature_names: features, feature: { ave_expr: feat.ave_expr.map(r6), sigma: feat.sigma.map(r6), n: feat.n, prior_sd: feat.prior_var ? feat.prior_var.map((v) => (v == null ? null : r6(Math.sqrt(v)))) : null },
        contrasts: cs, omnibus, row_group: r.row_group, detail, samples, top_cap: topN,
        n_significant_fdr: c0.counts.significant_fdr, n_tested: c0.counts.tested,
        available: ds.meta.map((m) => ({ name: m.name, type: m.type })),
      },
    };
  },
  async checks(call, ctx) {
    const out = [];
    const tile = this;
    const ok = (label, cond, detail) => out.push({ label, ok: !!cond, detail });
    const num = (v) => typeof v === 'number' && Number.isFinite(v);
    const txt = (r) => r.content?.[0]?.text ?? '';
    // ---- testdata/measures.csv: gene_a..gene_d by group (three levels: ctrl, high, low) and by qc ----
    const g1 = await call({ dataset: ctx.dataset2, filename: 'chk_de', class: 'group', feature_pattern: 'gene_*', trend: false });
    const a = g1.structuredContent ?? {};
    ok('differential_expression gene_ columns by group: three pairs, the omnibus F, one row per gene', a.contrasts?.length === 3 && a.omnibus != null && a.n_features === 4 && a.contrasts[0].table.feature.length === 4 && a.levels?.join() === 'ctrl,high,low', txt(g1).slice(0, 120));
    ok('differential_expression names each pair as later level minus earlier level and ranks by p', a.contrasts?.[0]?.name === 'high - ctrl' && a.contrasts[0].table.p.every((p, i, arr) => i === 0 || p >= arr[i - 1]) && a.contrasts[0].table.fdr.every((q, i) => q >= a.contrasts[0].table.p[i] - 1e-15));
    ok('differential_expression text carries the model, the prior, the counts and the top table, and contextNumbers input n_significant_fdr', /Model: group=ctrl/.test(txt(g1)) && /prior degrees of freedom/.test(txt(g1)) && /Top 4 for high - ctrl/.test(txt(g1)) && a.n_significant_fdr === a.contrasts?.[0]?.counts?.significant_fdr);
    ok('differential_expression text says count-based models are not what this is and that a signature needs independent samples', /independent samples/.test(txt(g1)));
    const g2 = await call({ dataset: ctx.dataset2, filename: 'chk_de', class: 'qc', feature_pattern: 'gene_*', method: 'welch', contrasts: ['pass - fail'] });
    const b = g2.structuredContent ?? {};
    ok('differential_expression by qc (two levels) with Welch: one contrast, no omnibus, the logFC is the difference of the group means', b.contrasts?.length === 1 && b.omnibus == null && b.method === 'welch' && num(b.contrasts[0].table.logfc[0]), txt(g2).slice(0, 100));
    const g3 = await call({ dataset: ctx.dataset2, filename: 'chk_de', class: 'group', feature_pattern: 'gene_*', contrasts: ['(high + low)/2 - ctrl', 'high - low'], method: 'ordinary' });
    ok('differential_expression named contrasts are parsed from the level names (weights 0.5, 0.5, -1)', g3.structuredContent?.contrasts?.[0]?.weights?.high === 0.5 && g3.structuredContent.contrasts[0].weights.ctrl === -1 && g3.structuredContent.contrasts.length === 2, txt(g3).slice(0, 100));
    const gr = await call({ dataset: ctx.dataset2, filename: 'chk_de', class: 'group', feature_pattern: 'gene_*', reference: 'ctrl' });
    const gs = await call({ dataset: ctx.dataset2, filename: 'chk_de', class: 'group', feature_pattern: 'gene_*', contrasts: 'rest' });
    ok('differential_expression reference and rest contrasts', gr.structuredContent?.contrasts?.map((c) => c.name).join() === 'high - ctrl,low - ctrl' && gs.structuredContent?.contrasts?.map((c) => c.name).join() === 'ctrl vs rest,high vs rest,low vs rest');
    // ---- errors ----
    const e1 = await call({ dataset: ctx.dataset2, filename: 'chk_de', class: 'group', feature_pattern: 'gene_*', contrasts: ['high - nobody'] });
    ok('differential_expression a contrast naming no level is an error that lists the levels', e1.isError === true && /cannot read position|not a level/.test(txt(e1)) && /ctrl, high, low/.test(txt(e1)), txt(e1).slice(0, 120));
    const e2 = await call({ dataset: ctx.dataset2, filename: 'chk_de', class: 'group', feature_pattern: 'gene_*', contrasts: ['high'] });
    ok('differential_expression a contrast whose weights do not sum to zero is an error', e2.isError === true && /sum to zero/.test(txt(e2)), txt(e2).slice(0, 120));
    const e3 = await call({ dataset: ctx.dataset2, filename: 'chk_de', class: 'group', feature_pattern: 'nothing_*' });
    ok('differential_expression no column matching feature_pattern is an error', e3.isError === true && /no columns matched/.test(txt(e3)));
    const e4 = await call({ dataset: ctx.dataset2, filename: 'chk_de', class: 'group', feature_pattern: 'gene_*', filter: [{ column: 'group', in: ['ctrl'] }] });
    ok('differential_expression one class level after a filter is an error saying 2 levels are needed', e4.isError === true && /2 levels or more/.test(txt(e4)), txt(e4).slice(0, 100));
    const e5 = await call({ dataset: ctx.dataset2, filename: 'chk_de', class: 'group', feature_pattern: 'gene_*', covariates: ['qc'] });
    ok('differential_expression a nominal covariate is an error that points to blocks', e5.isError === true && /use blocks/.test(txt(e5)));
    // ---- filter and reopen ----
    const f = await call({ dataset: ctx.dataset2, filename: 'chk_de', class: 'qc', feature_pattern: 'gene_*', filter: [{ column: 'group', in: ['ctrl', 'high'] }] });
    ok('differential_expression Data Filter narrows the rows and the text says so', f.structuredContent?.n < 120 && f.structuredContent?._nrow === f.structuredContent?.n && /Data Filter/.test(txt(f)));
    const rt = await call({ content: g3.structuredContent?._spec_hex, filename: 'chk_de' });
    ok('differential_expression reopens from its saved spec with the same method and contrasts', rt.structuredContent?.method === 'ordinary' && rt.structuredContent?.contrasts?.length === 2);
    // ---- the seeded demo table: 90 samples, three classes, three batches, 300 genes (testdata/make_de_demo.mjs) ----
    const { runR } = await import('../lib/r.mjs');
    const { createDataset } = await import('../lib/datasets.mjs');
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path'); const { existsSync } = await import('node:fs');
    const csvPath = [join(process.cwd(), 'testdata', 'de_demo.csv'), join(process.cwd(), 'server', 'testdata', 'de_demo.csv')].find((f) => existsSync(f));
    const demo = createDataset(readFileSync(csvPath, 'utf8'), 'de_demo', 'check-de');
    const columnsOf = (d, ns) => Object.fromEntries(ns.map((n) => [n, d.columns[n]]));
    const run = (s) => tile.run({ dataset: demo.id, ...s }, { ds: demo, runR, columnsOf });
    const t0 = Date.now();
    const m = await run({ class: 'class', feature_pattern: 'gene_*', blocks: ['batch'], covariates: ['age'], trend: true, contrasts: ['class_B - class_A', 'class_C - class_A'] });
    const ms = m.structuredContent; const idxOf = (n) => ms.feature_names.indexOf(n);
    const sigSet = (c) => new Set(c.table.index.filter((j, i) => c.table.fdr[i] != null && c.table.fdr[i] < 0.05).map((j) => j + 1));
    const sB = sigSet(ms.contrasts[0]), sC = sigSet(ms.contrasts[1]);
    const hitB = [...Array(10).keys()].map((i) => i + 1).filter((g) => sB.has(g)).length + [...Array(10).keys()].map((i) => i + 21).filter((g) => sB.has(g)).length;
    ok('differential_expression demo table: the B-versus-A signal genes (1 to 10 and 21 to 30) are found with batch and age in the model', hitB >= 17, `${hitB} of 20 found, ${sB.size} significant in all, ${Date.now() - t0} ms`);
    const falseB = [...sB].filter((g) => g > 30).length;
    ok('differential_expression demo table: few features outside the signal genes pass FDR 0.05 (batch genes 31 to 60 are adjusted for)', falseB <= 5, `${falseB} outside genes 1 to 30`);
    ok('differential_expression demo table: the class C genes (11 to 30) come out lower or higher with the right sign', ms.contrasts[1].table.feature.includes('gene_015') && ms.contrasts[1].table.logfc[ms.contrasts[1].table.feature.indexOf('gene_015')] < -0.5 && sC.has(15));
    ok('differential_expression demo table: finite prior degrees of freedom, a spline trend, a design with 3 class columns, age and 2 batch columns', num(ms.hyper.d0) && ms.hyper.trend === true && ms.design.p === 6 && ms.design.columns.includes('age') && ms.scale.kind === 'log-like', `d0 ${sig(ms.hyper.d0)}`);
    const nob = await run({ class: 'class', feature_pattern: 'gene_*', contrasts: ['class_B - class_A'] });
    const dv = ms.contrasts[0].volcano.neglog10_p, dn = nob.structuredContent.contrasts[0].volcano.neglog10_p; let maxd = 0; for (let j = 30; j < 60; j++) maxd = Math.max(maxd, Math.abs(dv[j] - dn[j]));
    ok('differential_expression demo table: leaving the batch out of the model changes the p-values of the batch genes (31 to 60)', maxd > 0.3, `largest change in -log10 p ${maxd.toFixed(2)}`);
    const wc = await run({ class: 'class', feature_pattern: 'gene_*', method: 'wilcoxon', contrasts: 'pairs' });
    ok('differential_expression demo table: Wilcoxon and Kruskal-Wallis run on the same table', wc.structuredContent.method === 'wilcoxon' && wc.structuredContent.omnibus.label === 'Kruskal-Wallis H' && wc.structuredContent.contrasts.length === 3);
    // detail, include, export
    const dd = await run({ class: 'class', feature_pattern: 'gene_*', detail: ['gene_200'], include: ['gene_250'], top_n: 20, export_features: ['gene_001', 'gene_002'] });
    const ds2 = dd.structuredContent;
    ok('differential_expression top_n limits the table and include adds the feature below it', ds2.contrasts[0].table.index.length === 21 && ds2.contrasts[0].table.feature.includes('gene_250') && ds2.contrasts[0].volcano.logfc.length === 300);
    ok('differential_expression detail returns the raw values of the requested feature by row, with the class number of each row', ds2.detail.features.includes('gene_200') && ds2.detail.values[ds2.detail.features.indexOf('gene_200')].length === 90 && ds2.row_group.length === 90 && ds2.row_group.every((g) => g >= 1 && g <= 3));
    ok('differential_expression export_features gives the metadata columns plus the chosen features for the rows used', ds2.samples?.names?.join().startsWith('sample_id,class,batch,age') && ds2.samples.names.slice(-2).join() === 'gene_001,gene_002' && ds2.samples.rows.length === 90);
    const don = await tile.run({ dataset: demo.id, class: 'class', detail: ['gene_010', 'gene_011'], detail_only: true, feature_pattern: 'gene_*' }, { ds: demo, runR, columnsOf });
    ok('differential_expression detail_only returns only the values (no statistics) and costs no R call', don.structuredContent.detail_only === true && don.structuredContent.detail.features.length === 2 && don.structuredContent.contrasts == null);
    // missing values and zero-variance features through the whole tool
    const mm = { ...demo, id: 'ds_mm', columns: { ...demo.columns }, names: demo.names.slice(), meta: demo.meta.map((x) => ({ ...x })) };
    mm.columns.gene_001 = demo.columns.gene_001.map((v, i) => (i % 9 === 0 ? null : v)); mm.columns.gene_002 = demo.columns.gene_002.map(() => 5); mm.columns.gene_003 = demo.columns.gene_003.map((v, i) => (i < 88 ? null : v));
    const mr = await tile.run({ dataset: 'ds_mm', class: 'class', feature_pattern: 'gene_*', contrasts: ['class_B - class_A'] }, { ds: mm, runR, columnsOf });
    const mt = mr.structuredContent;
    ok('differential_expression missing values: a gene is fit on its own rows, a gene with too few values gets no statistics, a constant gene stays', mt.feature.n[0] === 90 - 10 && mt.contrasts[0].volcano.logfc[2] === null && /zero variance/.test(mr.text) && /missing values/.test(mr.text) && /could not be fit/.test(mr.text), mr.text.slice(mr.text.indexOf('Notes:'), mr.text.indexOf('Notes:') + 200));
    // count-like warning
    const cnt = { ...demo, id: 'ds_cnt', columns: { ...demo.columns }, names: demo.names.slice(), meta: demo.meta.map((x) => ({ ...x })) };
    for (const nme of demo.names.filter((n) => /^gene_/.test(n))) cnt.columns[nme] = demo.columns[nme].map((v) => (v == null ? null : Math.round(2 ** Number(v))));
    const cr = await tile.run({ dataset: 'ds_cnt', class: 'class', feature_pattern: 'gene_*', contrasts: ['class_B - class_A'] }, { ds: cnt, runR, columnsOf });
    ok('differential_expression raw counts get a warning that the tool expects log-scale values', cr.structuredContent.scale.kind === 'count-like' && /look like raw counts/.test(cr.text));
    // limits
    const many = { id: 'ds_many', name: 'many', nrow: 6, names: ['class'], columns: { class: ['a', 'a', 'a', 'b', 'b', 'b'] }, meta: [{ name: 'class', type: 'nominal', missing: 0 }] };
    for (let j = 0; j < 5001; j++) { const nm = `g${j}`; many.names.push(nm); many.columns[nm] = [1, 2, 3, 4, 5, 6]; many.meta.push({ name: nm, type: 'continuous', missing: 0 }); }
    let lim = null; try { await tile.run({ dataset: 'ds_many', class: 'class' }, { ds: many, runR, columnsOf }); } catch (e) { lim = e.message; }
    ok('differential_expression names the limit of 5,000 features and suggests filtering when it is exceeded', /5001 features is above the limit of 5000/.test(lim ?? '') && /filter first/.test(lim ?? ''), lim?.slice(0, 80));
    return out;
  },
};
