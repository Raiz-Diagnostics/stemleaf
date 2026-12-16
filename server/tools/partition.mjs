import { z } from 'zod';

const MAX_FACTORS = 40;
const MAX_LEVELS = 100;
const MAX_SPLITS = 100;
const sig = (v, d = 5) => (v == null || Number.isNaN(v) ? 'NA' : Number(v.toPrecision(d)).toString());

/** One side of a split as text: "weight < 89.7", "age >= 15 or missing", "group in {ctrl, low}". */
function condText(s, side) {
  if (s.type === 'continuous') {
    const left = side === 'left';
    const miss = s.missing_side === side ? ' or missing' : '';
    return `${s.column} ${left ? '<' : '>='} ${sig(s.cut, 6)}${miss}`;
  }
  const lv = [].concat(side === 'left' ? s.left_levels : s.right_levels);
  return `${s.column} in {${lv.join(', ')}}`;
}
/** The rule that leads to a node: its conditions from the root, joined with "and". */
function ruleOf(r, id) {
  const parts = [];
  for (let n = r.nodes[id]; n && n.parent != null; n = r.nodes[n.parent]) parts.unshift(condText(r.splits[r.nodes[n.parent].split - 1], n.side));
  return parts.length ? parts.join(' and ') : 'all rows';
}

function reportText(r, spec) {
  const resp = r.response, cont = resp.type === 'continuous';
  const head = `Partition of ${resp.name} (${cont ? 'continuous, sum of squares' : `nominal, likelihood-ratio G2; ${resp.levels.length} levels`}) by ${r.factors.map((f) => f.name).join(', ')}: ` +
    `n ${r.n}, ${r.n_splits} split${r.n_splits === 1 ? '' : 's'}, ${r.n_leaves} leaves, ` +
    (cont ? `RSquare ${sig(r.rsquare, 4)}, RMSE ${sig(r.rmse, 5)}.` : `RSquare ${sig(r.rsquare, 4)} (entropy), misclassification rate ${sig(r.misclassification_rate, 4)}.`);
  const parts = [head];
  if (r.splits.length) {
    parts.push('Splits (score -log10(p)' + (r.adjust ? ' adjusted for the number of candidate cuts' : ' unadjusted') + '): ' +
      r.splits.slice(0, 12).map((s) => `${s.index}. node ${s.node} on ${condText(s, 'left')} | ${condText(s, 'right')} (n ${s.n_left} | ${s.n_right}, ${cont ? 'SS reduction' : 'G2'} ${sig(s.gain, 5)}, -log10(p) ${sig(s.logworth, 4)})`).join('; ') +
      (r.splits.length > 12 ? `; and ${r.splits.length - 12} more` : '') + '.');
    const leaves = r.nodes.filter((n) => n.leaf);
    parts.push('Leaves: ' + leaves.slice(0, 12).map((n) => `node ${n.id} [${ruleOf(r, n.id)}] n ${n.n}, ` +
      (cont ? `mean ${sig(n.mean, 5)}${n.sd != null ? ` (SD ${sig(n.sd, 4)})` : ''}` : `${resp.levels.map((l, i) => `${l} ${n.counts[i]}`).join(' ')}, predicts ${n.predicted}`)).join('; ') + (leaves.length > 12 ? `; and ${leaves.length - 12} more` : '') + '.');
    const used = r.contributions.filter((c) => c.n_splits > 0).sort((a, b) => b.gain - a.gain);
    if (used.length) parts.push('Column contributions (portion of the total ' + (cont ? 'SS' : 'G2') + '): ' + used.map((c) => `${c.column} ${sig(100 * c.portion, 3)}% in ${c.n_splits} split${c.n_splits === 1 ? '' : 's'}`).join(', ') + '.');
  } else {
    const root = r.nodes[0];
    parts.push(cont ? `No split yet: the root has mean ${sig(root.mean, 6)} and SD ${sig(root.sd, 5)}.` : `No split yet: the root predicts ${root.predicted} (${resp.levels.map((l, i) => `${l} ${root.counts[i]}`).join(', ')}).`);
  }
  if (r.stopped === 'min_split') parts.push(`Growth stopped: no leaf has ${r.min_split} or more rows.`);
  else if (r.stopped === 'no_gain') parts.push('Growth stopped: no leaf of the minimum size has a split that reduces the criterion.');
  else if (r.stopped === 'cap') parts.push(`Growth stopped at the cap of ${MAX_SPLITS} splits.`);
  if (r.next_split) parts.push(`The best split now is node ${r.next_split.node} on ${r.next_split.column} (-log10(p) ${sig(r.next_split.logworth, 4)}).`);
  if (spec.notes) parts.push(spec.notes);
  return parts.join(' ');
}

export default {
  name: 'partition',
  title: 'Partition',
  description: 'Partition: a decision tree grown one split at a time. `y` is the response (a continuous column splits by the reduction in the sum of squares, an F test on 1 and n - 2 DF; a nominal column, ' +
    'or one listed in `nominal`, splits by the likelihood-ratio chi-square G2 of the two-group by response-level table, K - 1 DF); `x` lists the factors (continuous or nominal). ' +
    'Every split divides one leaf in two by a single factor: a continuous factor by a cut value (left is below it, right is at or above it), a nominal factor by putting its levels in order of the response mean (or of the rate of `target`, ' +
    'default the first response level) and taking the best two-group cut of that order. Each candidate is scored by -log10 of its p-value multiplied by the number of candidate cuts of that column (a Bonferroni adjustment, ' +
    'capped at 1; `adjust: false` leaves it out), capped at 300. Within a leaf the factor with the largest -log10(p) is its best split; Split takes the leaf whose best split has the ' +
    'largest sum-of-squares reduction (or G2), and Go repeats that until no leaf with at least `min_split` rows (default 5) has a split that reduces the criterion, up to 100 splits. ' +
    'Ties go to the lower node, then the earlier factor, then the smaller cut. Missing response values drop the row; a missing nominal factor value is its own level, and for a continuous factor the missing rows join the side that fits better. ' +
    'The tree lives in the spec: `splits` is the list of {node, column} made so far (node 0 is the root; split s makes nodes 2s - 1 and 2s), and the cut is the best cut of that column in that node, so a saved tile reopens the same tree. ' +
    '`grow` makes that many further automatic splits (1 is the Split button, a large number is Go); the result carries the complete `splits` list. Pass a shorter list to prune. ' +
    'The report has the tree with the split and the count and mean (or the class counts) in every node, the split history (RSquare against the number of splits), the leaf report with the rule for each leaf, column contributions, ' +
    'and the candidate splits of any leaf; selecting a leaf selects its rows. This is a greedy tree with no pruning or cross-validation, so it overfits small tables; read these scores as a guide, not as tests. ' +
    'Methods: recursive binary partitioning (Breiman, Friedman, Olshen and Stone 1984, Classification and Regression Trees, Wadsworth); ordering the levels of a nominal factor by response mean gives the best two-group split for a continuous response (Fisher 1958, J Am Stat Assoc 53: 789-798). This tile computes greedy splits as described above; it does not claim to reproduce the CART software or any other implementation. Call after load_table.',
  ext: '.slpart',
  mime: 'application/x-stemleaf-partition',
  ui: 'partition.html',
  promptHint: 'Open a Partition tree with the partition tool (dataset="ds_1", y="response", x=["factor_a", "factor_b"], grow=3, filename="partition"); grow=100 is Go.',
  contextNumbers: ['rsquare', 'n_leaves'],
  // check-standalone.mjs: students (40 rows), weight by age, sex and height; the filter is height >= 68 as for the other tiles
  standalone: {
    args: { y: 'weight', x: ['age', 'sex', 'height'], grow: 3, min_split: 4 },
    n: (sc) => sc.n,
  },
  input: {
    y: z.string().max(80).optional().describe('Response (Y): a continuous column, or a nominal one for a classification tree'),
    x: z.array(z.string().max(80)).max(MAX_FACTORS).optional().describe('Factors (X): the columns the tree may split on, continuous or nominal; default is the other columns that can be split'),
    nominal: z.array(z.string().max(80)).max(MAX_FACTORS + 1).optional().describe('Numeric columns to treat as nominal (include y to grow a classification tree on a numeric code)'),
    min_split: z.number().int().min(2).max(100000).optional().describe('Minimum size split: a leaf needs at least this many rows for Split and Go to split it (default 5)'),
    adjust: z.boolean().optional().describe('Adjust each p-value for the number of candidate cuts, Bonferroni (default true); false gives the unadjusted -log10(p)'),
    target: z.string().max(80).optional().describe('Nominal response: the level whose rate orders the levels of a nominal factor (default the first level in text order)'),
    splits: z.array(z.object({ node: z.number().int().min(0).max(2 * MAX_SPLITS), column: z.string().max(80) })).max(MAX_SPLITS).optional().describe('The tree so far: the splits made, in order, each the node it divides and the column it uses (the cut is that column\'s best cut in that node)'),
    grow: z.number().int().min(0).max(MAX_SPLITS).optional().describe('Automatic splits to make after `splits`: 1 is Split, 100 is Go (default 0)'),
  },
  async run(spec, ctx) {
    const { ds } = ctx;
    const meta = (n) => {
      const m = ds.meta.find((c) => c.name === n);
      if (!m) throw new Error(`unknown column '${n}'; columns are: ${ds.names.join(', ')}`);
      return m;
    };
    if (!spec.y) throw new Error('y (the response column) is required');
    meta(spec.y);
    const nominalSet = new Set(spec.nominal ?? []);
    const isCont = (n) => meta(n).type === 'continuous' && !nominalSet.has(n);
    const yType = isCont(spec.y) ? 'continuous' : 'nominal';
    let note = '';
    let xs = (spec.x ?? []).map(String);
    if (!xs.length) {
      const levels = (n) => new Set(ds.columns[n].filter((v) => v != null && v !== '')).size;
      xs = ds.meta.filter((m) => m.name !== spec.y && (isCont(m.name) || levels(m.name) <= MAX_LEVELS) && (m.type === 'continuous' || levels(m.name) >= 2)).map((m) => m.name).slice(0, 12);
      if (!xs.length) throw new Error('x is required: name the factor columns, for example x=["age", "sex"]');
      note = `No x was given, so the columns ${xs.join(', ')} are the factors.`;
    }
    for (const x of xs) {
      meta(x);
      if (x === spec.y) throw new Error(`'${x}' is both the response and a factor`);
      if (!isCont(x)) { const nl = new Set(ds.columns[x].filter((v) => v != null && v !== '')).size; if (nl > MAX_LEVELS) throw new Error(`'${x}' has more than ${MAX_LEVELS} distinct levels; pick a column with fewer levels`); }
    }
    if (new Set(xs).size !== xs.length) throw new Error('a factor is listed twice');
    const factors = xs.map((n) => ({ name: n, type: isCont(n) ? 'continuous' : 'nominal' }));
    const names = [spec.y, ...xs];
    const cols = ctx.columnsOf(ds, names);
    // Nominal columns reach the op as text, so numeric codes sort and print the same on both sides.
    for (const f of [...factors, { name: spec.y, type: yType }]) if (f.type === 'nominal') cols[f.name] = cols[f.name].map((v) => (v == null ? null : String(v)));
    const args = { y: spec.y, y_type: yType, factors, min_split: spec.min_split ?? 5, adjust: spec.adjust !== false, splits: spec.splits ?? [], grow: spec.grow ?? 0 };
    if (yType === 'nominal' && spec.target != null) args.target = spec.target;
    const r = await ctx.runR('partition', cols, args);
    if (r.error) throw new Error(r.error);
    let text = reportText(r, { notes: note });
    if (ds.filtered) text += ` Data Filter: ${ds.nrow} of ${ds.nrow_total} rows used.`;
    // The complete tree goes back into the spec, so a saved tile reopens the same tree and the next call starts from it.
    const specOut = { ...spec, y: spec.y, splits: r.splits.map((s) => ({ node: s.node, column: s.column })) };
    delete specOut.grow;
    specOut.x = xs;
    return {
      text, spec: specOut,
      structuredContent: { ...r, y_name: spec.y, y_type: yType, x_names: xs, columns: ds.meta.map((m) => ({ name: m.name, type: m.type })), note },
    };
  },
  async checks(call, ctx) {
    const out = [];
    const C = (label, ok, detail) => out.push({ label, ok: !!ok, detail });
    const txt = (r) => r.content?.[0]?.text ?? '';
    const close = (a, b, tol = 1e-9) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b));
    // An exhaustive search for the first split of a continuous response over continuous factors, written here from the definition.
    const bestCut = (xv, yv) => {
      const idx = yv.map((_, i) => i).filter((i) => xv[i] != null && yv[i] != null);
      const n = idx.length, mean = idx.reduce((a, i) => a + yv[i], 0) / n; const sst = idx.reduce((a, i) => a + (yv[i] - mean) ** 2, 0);
      let best = null;
      for (const c of [...new Set(idx.map((i) => xv[i]))].sort((a, b) => a - b).slice(1)) {
        const L = idx.filter((i) => xv[i] < c), Rr = idx.filter((i) => xv[i] >= c);
        const mL = L.reduce((a, i) => a + yv[i], 0) / L.length, mR = Rr.reduce((a, i) => a + yv[i], 0) / Rr.length;
        const sse = L.reduce((a, i) => a + (yv[i] - mL) ** 2, 0) + Rr.reduce((a, i) => a + (yv[i] - mR) ** 2, 0);
        if (best == null || sst - sse > best.gain * (1 + 1e-10)) best = { cut: c, gain: sst - sse };
      }
      return best;
    };
    // 1. students: weight by age and height, one Split, against the exhaustive search
    const one = await call({ dataset: ctx.dataset, filename: 'chk_pt', y: 'weight', x: ['age', 'height'], grow: 1 });
    const A = one.structuredContent ?? {}; const s1 = A.splits?.[0];
    const tb = A._table; const ci = (n) => tb?.names.indexOf(n);
    const colv = (n) => tb?.rows?.map((r) => r[ci(n)]) ?? [];
    const ex = ['age', 'height'].map((n) => ({ n, ...bestCut(colv(n), colv('weight')) })).sort((a, b) => b.gain - a.gain)[0];
    C('partition students weight: the first Split makes node 0 into nodes 1 and 2, with the best cut of the exhaustive search on the winning column', !one.isError && A.n_splits === 1 && s1?.node === 0 && s1?.left_node === 1 && s1?.right_node === 2 && s1?.column === ex?.n && close(s1?.cut, ex?.cut) && close(s1?.gain, ex?.gain, 1e-8), JSON.stringify({ s1: s1 && { c: s1.column, cut: s1.cut, g: s1.gain }, ex }));
    C('partition RSquare after one split is the gain over the total sum of squares and the node counts add up', close(A.rsquare, s1?.gain / A.history?.[0]?.sse, 1e-9) && A.nodes?.[1]?.n + A.nodes?.[2]?.n === A.n && A.nodes?.[0]?.n === 48);
    C('partition leaf_of puts every row in a leaf and the leaf sizes match the nodes', A.leaf_of?.length === 48 && A.nodes.filter((n) => n.leaf).every((n) => A.leaf_of.filter((l) => l === n.id).length === n.n) && A.rows?.length === 48);
    C('partition text names the response, the split, RSquare and the leaves', /Partition of weight/.test(txt(one)) && /RSquare/.test(txt(one)) && /Leaves:/.test(txt(one)) && /node 0 on/.test(txt(one)), txt(one).slice(0, 120));
    // 2. Go, then the saved spec reopens the same tree and Prune (a shorter list) gives the earlier one
    const go = await call({ dataset: ctx.dataset, filename: 'chk_pt', y: 'weight', x: ['age', 'sex', 'height'], grow: 100, min_split: 4 });
    const G = go.structuredContent ?? {};
    C('partition Go splits until the minimum size or no gain, and history has one more row than there are splits with RSquare never falling', G.n_splits >= 3 && G.history?.length === G.n_splits + 1 && G.history.every((h, i, a) => i === 0 || h.rsquare >= a[i - 1].rsquare - 1e-12) && G.nodes.filter((n) => n.leaf).every((n) => n.n < 4 || !n.can_split) && !!G.stopped, `${G.n_splits} splits, stopped ${G.stopped}`);
    const hex = G._spec_hex;
    const again = await call({ content: hex, filename: 'chk_pt' });
    C('partition saved spec reopens the same tree (explicit splits, no grow)', !again.isError && again.structuredContent?.n_splits === G.n_splits && close(again.structuredContent?.rsquare, G.rsquare, 1e-12) && !('grow' in (again.structuredContent?._spec ?? {})), 'spec ' + JSON.stringify(again.structuredContent?._spec).slice(0, 120));
    const pr = await call({ dataset: ctx.dataset, filename: 'chk_pt', y: 'weight', x: ['age', 'sex', 'height'], min_split: 4, splits: G._spec?.splits?.slice(0, G.n_splits - 1) });
    C('partition Prune (the list one split shorter) gives the previous tree', pr.structuredContent?.n_splits === G.n_splits - 1 && close(pr.structuredContent?.rsquare, G.history?.[G.n_splits - 1]?.rsquare, 1e-9));
    const here = await call({ dataset: ctx.dataset, filename: 'chk_pt', y: 'weight', x: ['age', 'sex', 'height'], splits: [{ node: 0, column: 'sex' }] });
    const H = here.structuredContent ?? {};
    C('partition Split here on a chosen column uses that column (sex) at the root and lists candidates for both leaves', H.splits?.[0]?.column === 'sex' && H.nodes?.[1]?.candidates?.length === 3 && H.nodes?.[2]?.candidates?.length === 3 && H.splits?.[0]?.type === 'nominal');
    const root = await call({ dataset: ctx.dataset, filename: 'chk_pt', y: 'weight', x: ['age', 'sex'], min_split: 100, grow: 5 });
    C('partition with a minimum split above n leaves the root alone and says why', root.structuredContent?.n_splits === 0 && root.structuredContent?.stopped === 'min_split' && /Growth stopped/.test(txt(root)));
    // 3. nominal response: sex by height and weight, G2 of the first split from the 2 x 2 table
    const nm = await call({ dataset: ctx.dataset, filename: 'chk_pt', y: 'sex', x: ['height', 'weight'], grow: 1 });
    const N = nm.structuredContent ?? {}; const sn = N.splits?.[0];
    const sexv = N._table.rows.map((r) => r[N._table.names.indexOf('sex')]);
    let g2ok = false;
    if (sn) {
      const xv = N._table.rows.map((r) => r[N._table.names.indexOf(sn.column)]);
      const o = [[0, 0], [0, 0]]; xv.forEach((v, i) => { o[v < sn.cut ? 0 : 1][sexv[i] === 'F' ? 0 : 1]++; });
      const rs = o.map((r) => r[0] + r[1]), cs = [o[0][0] + o[1][0], o[0][1] + o[1][1]], tot = rs[0] + rs[1];
      let g = 0; for (let i = 0; i < 2; i++) for (let k = 0; k < 2; k++) if (o[i][k] > 0) g += 2 * o[i][k] * Math.log(o[i][k] * tot / (rs[i] * cs[k]));
      g2ok = close(sn.gain, g, 1e-9) && sn.n_left === rs[0];
    }
    C('partition nominal response: the first split G2 equals 2 sum O log(O / E) of the 2 x 2 table and node counts are class counts', N.response?.type === 'nominal' && g2ok && N.nodes?.[0]?.counts?.reduce((a, b) => a + b, 0) === 48, JSON.stringify(sn));
    C('partition nominal response reports RSquare (entropy), misclassification and predicted classes per leaf', typeof N.rsquare === 'number' && typeof N.misclassification_rate === 'number' && N.nodes.filter((n) => n.leaf).every((n) => typeof n.predicted === 'string') && /predicts/.test(txt(nm)));
    // 4. measures: default factors, adjustment off gives a larger -log10(p), column contributions add to 100 percent
    const adj = await call({ dataset: ctx.dataset2, filename: 'chk_pt', y: 'score', x: ['group', 'gene_a', 'gene_b', 'gene_c', 'gene_d'], grow: 3 });
    const raw = await call({ dataset: ctx.dataset2, filename: 'chk_pt', y: 'score', x: ['group', 'gene_a', 'gene_b', 'gene_c', 'gene_d'], grow: 3, adjust: false });
    const Aj = adj.structuredContent ?? {}, Rw = raw.structuredContent ?? {};
    C('partition adjusted -log10(p) is the unadjusted one minus log10 of the number of candidate cuts, and the p-value is the same', close(Aj.splits?.[0]?.logworth, Math.max(0, Rw.splits?.[0]?.logworth - Math.log10(Aj.splits?.[0]?.m)), 1e-9) || Aj.splits?.[0]?.logworth === 0 || Aj.splits?.[0]?.logworth === 300, `${Aj.splits?.[0]?.logworth} vs ${Rw.splits?.[0]?.logworth}`);
    C('partition column contributions: portions add to 1 and the gains add to the sum of the split gains', close(Aj.contributions?.reduce((a, c) => a + c.portion, 0), 1) && close(Aj.contributions?.reduce((a, c) => a + c.gain, 0), Aj.splits?.reduce((a, s) => a + s.gain, 0), 1e-12));
    const dflt = await call({ dataset: ctx.dataset2, filename: 'chk_pt', y: 'score', grow: 1 });
    C('partition with no x takes the other columns that can be split and says so', !dflt.isError && /No x was given/.test(txt(dflt)) && dflt.structuredContent?.n_splits === 1, txt(dflt).slice(0, 100));
    // 5. Data Filter and the rows panel
    const flt = await call({ dataset: ctx.dataset, filename: 'chk_pt', y: 'weight', x: ['age', 'sex'], grow: 2, filter: [{ column: 'height', min: 150 }] });
    const Fv = flt.structuredContent ?? {};
    C('partition respects a Data Filter (n is the kept rows, rows are positions in them)', !flt.isError && Fv.n === Fv._nrow && Fv._nrow < 48 && Fv.rows?.every((r, i) => r === i) && /Data Filter/.test(txt(flt)), `n ${Fv.n} of ${Fv._nrow_total}`);
    // 6. errors
    const e = async (args) => { const r = await call({ dataset: ctx.dataset, filename: 'chk_pt', ...args }); return [r.isError === true, txt(r)]; };
    let [bad, m] = await e({ x: ['age'] });
    C('partition errors without y', bad && /y \(the response column\) is required/.test(m), m.slice(0, 80));
    [bad, m] = await e({ y: 'nope', x: ['age'] });
    C('partition errors on an unknown column and lists the columns', bad && /unknown column 'nope'/.test(m) && /columns are/.test(m), m.slice(0, 80));
    [bad, m] = await e({ y: 'weight', x: ['weight'] });
    C('partition errors when the response is also a factor', bad && /both the response and a factor/.test(m), m.slice(0, 80));
    [bad, m] = await e({ y: 'weight', x: ['age'], splits: [{ node: 3, column: 'age' }] });
    C('partition errors on a split that names a node that does not exist', bad && /node 3, which does not exist/.test(m), m.slice(0, 80));
    [bad, m] = await e({ y: 'weight', x: ['age'], splits: [{ node: 0, column: 'height' }] });
    C('partition errors on a split that names a column that is not a factor', bad && /not one of the factors/.test(m), m.slice(0, 80));
    [bad, m] = await e({ y: 'weight', x: ['age'], filter: [{ column: 'height', min: 1000 }] });
    C('partition errors cleanly when the filter leaves no rows', bad, m.slice(0, 80));
    return out;
  },
};
