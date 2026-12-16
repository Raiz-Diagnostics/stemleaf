// Tests for the matrix tools (plain/matrix.mjs) through a running server: hand-computed small tables, the profile rules,
// every error path, row states, replay, the size limits, and the guarantee that no transform changes its source table.
// The numbers of the methods themselves are compared with R in r/matrix-reference.mjs.
//   node test-matrix.mjs http://127.0.0.1:3212/mcp
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const url = process.argv[2] ?? 'http://127.0.0.1:3212/mcp';
const here = dirname(fileURLToPath(import.meta.url));
let failures = 0, total = 0, id = 0;
const ok = (label, cond, detail = '') => { total++; console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${!cond && detail ? '  (' + String(detail).slice(0, 300) + ')' : ''}`); if (!cond) failures++; };
async function rpc(method, params = {}) {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) });
  const body = await res.text(); const line = body.split('\n').map((l) => l.replace(/^data: /, '').trim()).filter((l) => l.startsWith('{')).pop();
  if (!line) throw new Error(`no JSON (HTTP ${res.status}): ${body.slice(0, 200)}`); const msg = JSON.parse(line); if (msg.error) throw new Error(`${method} -> ${JSON.stringify(msg.error)}`); return msg.result;
}
const call = (name, args) => rpc('tools/call', { name, arguments: args });
const sc = (r) => r?.structuredContent ?? {}; const txt = (r) => r?.content?.[0]?.text ?? '';
const near = (a, b, tol = 1e-9) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));
const load = async (csv, name) => sc(await call('load_table', { content: csv, name })).id;
const splitCsv = (l) => l.split(',');
const csvOf = async (dsid) => { const r = await call('export_table', { dataset: dsid, format: 'csv', save: false }); const t = (sc(r).files?.[0]?.text ?? '').replace(/\r/g, '').trim().split('\n'); return { header: splitCsv(t[0]), rows: t.slice(1).map(splitCsv) }; };
function rng(seed) { return () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const table = (names, rows) => [names.join(','), ...rows.map((r) => r.join(','))].join('\n');
const synth = (n, m, f, seed = 5, idName = 'gene') => { const r = rng(seed); return table([idName, ...Array.from({ length: m }, (_, j) => `s${j + 1}`)], Array.from({ length: n }, (_, i) => [`g${i + 1}`, ...Array.from({ length: m }, (_, j) => f(i, j, r))])); };

try {
  // ---------------------------------------------------------------------------------------------- hand-computed table
  const tiny = await load('id,a,b,c\ng1,10,20,30\ng2,30,20,10\ng3,60,60,60', 'tiny');
  const t = async (steps, extra = {}) => call('matrix_transform', { dataset: tiny, steps, ...extra });
  const cpm = await csvOf(sc(await t([{ op: 'cpm' }])).id);
  ok('cpm by hand: every library is 100, so 10 becomes 100000', cpm.header.join() === 'id,a,b,c' && cpm.rows[0].slice(1).join() === '100000,200000,300000' && cpm.rows[2][1] === '600000', cpm.rows[0].join());
  const lc = await csvOf(sc(await t([{ op: 'log_cpm' }])).id);
  ok('log_cpm by hand: log2((10 + 0.5) / ((100 + 1) / 1e6))', near(Number(lc.rows[0][1]), Math.log2(10.5 / (101 / 1e6)), 1e-9), lc.rows[0][1]);
  const l2 = await csvOf(sc(await t([{ op: 'log2', pseudocount: 0.5 }])).id);
  ok('log2 with pseudocount 0.5', near(Number(l2.rows[1][1]), Math.log2(30.5), 1e-12));
  const zs = await csvOf(sc(await t([{ op: 'zscore_rows' }])).id);
  ok('zscore_rows by hand: (10, 20, 30) becomes (-1, 0, 1); a constant row has no spread and becomes missing', zs.rows[0].slice(1).join() === '-1,0,1' && zs.rows[2].slice(1).join() === ',,', zs.rows[2].join());
  const cr = await csvOf(sc(await t([{ op: 'center_rows', by: 'median' }])).id);
  ok('center_rows by median: (10, 20, 30) becomes (-10, 0, 10)', cr.rows[0].slice(1).join() === '-10,0,10');
  const qn = await csvOf(sc(await t([{ op: 'quantile' }])).id);
  const m1 = (10 + 20 + 10) / 3, m2 = (30 + 20 + 30) / 3;
  ok('quantile by hand: the reference quantiles are (13.33, 26.67, 60); a tie takes the average of the two (20)', near(Number(qn.rows[0][1]), m1) && near(Number(qn.rows[1][1]), m2) && near(Number(qn.rows[0][2]), (m1 + m2) / 2) && near(Number(qn.rows[1][2]), (m1 + m2) / 2) && near(Number(qn.rows[2][2]), 60), qn.rows.map((r) => r.join('/')).join(' '));
  const fl = await csvOf(sc(await t([{ op: 'filter', min_count: 25, min_samples: 2 }])).id);
  ok('filter by hand: only g3 has two values of at least 25 (g1 and g2 have one each)', fl.rows.map((r) => r[0]).join() === 'g3', fl.rows.map((r) => r[0]).join());
  const tv = await csvOf(sc(await t([{ op: 'filter', top_variance: 1 }])).id);
  ok('top_variance keeps the feature with the largest sample variance (g1 and g2 tie at 100; the earlier row wins; g3 has 0)', tv.rows.length === 1 && tv.rows[0][0] === 'g1', tv.rows.map((r) => r[0]).join());
  const mr = await call('matrix_transform', { dataset: tiny, steps: [{ op: 'median_ratio' }] });
  const gm = [Math.cbrt(10 * 20 * 30), Math.cbrt(30 * 20 * 10), 60]; const medOf = (a) => a.slice().sort((x, y) => x - y)[1];
  const sfA = Math.exp(medOf([Math.log(10 / gm[0]), Math.log(30 / gm[1]), Math.log(60 / gm[2])]));
  ok('median_ratio by hand for sample a', near(sc(mr).normalization?.factors[0], sfA, 1e-12), JSON.stringify(sc(mr).normalization));
  const wm = await load('id,a,b,c\ng1,1,,3\ng2,2,4,6\ng3,5,5,', 'tiny with missing');
  const imp = await csvOf(sc(await call('matrix_transform', { dataset: wm, steps: [{ op: 'impute', method: 'median' }] })).id);
  ok('impute median fills the missing value with the feature median (2 for g1, 5 for g3)', imp.rows[0][2] === '2' && imp.rows[2][3] === '5');
  const impc = await csvOf(sc(await call('matrix_transform', { dataset: wm, steps: [{ op: 'impute', method: 'constant', value: 0 }] })).id);
  ok('impute constant 0', impc.rows[0][2] === '0' && impc.rows[2][3] === '0');
  const mm = await csvOf(sc(await call('matrix_transform', { dataset: wm, steps: [{ op: 'filter', max_missing: 0.2 }] })).id);
  ok('filter max_missing 0.2 keeps only the feature with no missing value', mm.rows.length === 1 && mm.rows[0][0] === 'g2');

  // ---------------------------------------------------------------------------------------------- errors
  const err = async (steps, re, label, ds = tiny) => { const r = await call('matrix_transform', { dataset: ds, steps }); ok(label, r.isError === true && re.test(txt(r)) && !/undefined|NaN/.test(txt(r)), txt(r)); };
  await err([{ op: 'tmm' }], /missing values are not allowed/, 'tmm on a table with missing values says to impute or filter first', wm);
  await err([{ op: 'cpm' }, { op: 'cpm' }], /already turned them into CPM/, 'cpm twice is refused');
  await err([{ op: 'filter', min_count: 1, top_variance: 2 }], /exactly one of/, 'a filter with two criteria is refused');
  await err([{ op: 'filter' }], /exactly one of/, 'a filter with none is refused');
  await err([{ op: 'filter', top_variance: 2, min_samples: 2 }], /min_samples goes with/, 'min_samples with top_variance is refused');
  await err([{ op: 'impute', method: 'constant' }], /needs value/, 'impute constant without a value is refused');
  await err([{ op: 'log2', pseudocount: -1 }], /between 0 and/, 'a negative pseudocount is refused');
  await err([{ op: 'log2', pseudocount: 0 }, { op: 'center_rows' }, { op: 'log2', pseudocount: 0 }], /not positive/, 'log2 of a value that is not positive names the sample and the pseudocount');
  await err([{ op: 'median_ratio', type: 'x' }], /one of ratio, poscounts/, 'an unknown median_ratio type lists the choices');
  await err([{ op: 'tmm', ref_sample: 'zzz' }], /not a sample/, 'an unknown ref_sample is an error');
  await err([{ op: 'filter', min_count: 1000, min_samples: 1 }], /remove every feature/, 'a filter that removes every feature is an error');
  await err([{ op: 'quantile' }], /at least 2 per sample/, 'quantile with a sample holding one value is refused', await load('id,a,b\ng1,1,\ng2,2,\ng3,3,5', 'one value'));
  await err([{ op: 'median_ratio' }], /at least one zero/, 'median_ratio when every feature has a zero says to filter or use poscounts', await load('id,a,b\ng1,0,5\ng2,3,0\ng3,0,1', 'zeros'));
  await err([{ op: 'cpm' }], /negative/, 'cpm of negative values says the step needs counts', await load('id,a,b\ng1,-1,5\ng2,3,2\ng3,4,1', 'negatives'));
  const noSteps = await call('matrix_transform', { dataset: tiny, steps: [] }); ok('an empty chain is an error', noSteps.isError === true && /at least one step/.test(txt(noSteps)));
  const both = await call('matrix_transform', { dataset: tiny, steps: [{ op: 'cpm' }], replay_from: tiny }); ok('steps and replay_from together are refused', both.isError === true);
  const notMt = await call('matrix_transform', { dataset: tiny, replay_from: tiny }); ok('replay_from a table that was not made by matrix_transform is refused', notMt.isError === true && /no recorded steps/.test(txt(notMt)));
  const unk = await call('matrix_profile', { dataset: 'ds_99999' }); ok('an unknown dataset is a plain error', unk.isError === true && /not loaded/.test(txt(unk)));
  const nom = await call('matrix_profile', { dataset: tiny, value_columns: ['id'] }); ok('a nominal value column is refused with the fix', nom.isError === true && /nominal/.test(txt(nom)));
  const nov = await call('matrix_profile', { dataset: await load('name,kind\na,x\nb,y', 'no values') }); ok('a table with no numeric columns says what a matrix needs', nov.isError === true && /continuous value columns/.test(txt(nov)));

  // ---------------------------------------------------------------------------------------------- the chain and its record
  const demo = readFileSync(join(here, 'testdata', 'matrix_demo.csv'), 'utf8'); const dem = await load(demo, 'matrix demo');
  const before = await csvOf(dem);
  const chain = [{ op: 'filter', min_cpm: 5, min_samples: 4 }, { op: 'tmm' }, { op: 'log_cpm', prior_count: 0.5 }];
  const c1 = await call('matrix_transform', { dataset: dem, steps: chain }); const nid = sc(c1).id;
  ok('chain result echoes every step with its defaults filled in', sc(c1).steps?.[1].op === 'tmm' && sc(c1).steps[1].log_ratio_trim === 0.3 && sc(c1).steps[1].weighting === true && sc(c1).steps[0].min_samples === 4, JSON.stringify(sc(c1).steps));
  const filteredCsv = await csvOf(sc(await call('matrix_transform', { dataset: dem, steps: [chain[0]] })).id);
  const libs = Array.from({ length: 12 }, (_, j) => filteredCsv.rows.reduce((a, r) => a + Number(r[3 + j]), 0));
  ok('a CPM filter before tmm: the library sizes used are the column sums of the filtered table (edgeR keep.lib.sizes = FALSE)', sc(c1).normalization.library_sizes.every((v, j) => near(v, libs[j], 1e-9)), `${sc(c1).normalization.library_sizes[0]} vs ${libs[0]}`);
  const prof = await call('matrix_profile', { dataset: nid });
  ok('profile of a derived table uses the roles and steps recorded in it, and says the values are log-like', sc(prof).roles.id_column === 'gene_id' && sc(prof).roles.value_columns.length === 12 && sc(prof).recorded_steps?.length === 3 && sc(prof).label === 'log-like', `${sc(prof).label} ${sc(prof).label_rule}`);
  const rep = await call('matrix_transform', { dataset: dem, replay_from: nid }); ok('replay_from reruns the recorded steps to identical values', JSON.stringify((await csvOf(sc(rep).id)).rows) === JSON.stringify((await csvOf(nid)).rows));
  const small = await load(demo.split('\n').slice(0, 800).join('\n'), 'demo head'); const rep2 = await call('matrix_transform', { dataset: small, replay_from: nid });
  ok('the same steps replay on another table of the same kind', !rep2.isError && sc(rep2).steps.length === 3 && sc(rep2).nrow < 799, txt(rep2).slice(0, 200));
  ok('every transform above left the source table untouched', JSON.stringify(await csvOf(dem)) === JSON.stringify(before) && sc(await call('list_datasets', {})).datasets.find((d) => d.id === dem).nrow === 2000);
  const tmmRef = await call('matrix_transform', { dataset: dem, steps: [{ op: 'filter', min_count: 5, min_samples: 4 }, { op: 'tmm', ref_sample: 'trtB_2' }] });
  ok('tmm with ref_sample names that sample in its note', !tmmRef.isError && /reference sample trtB_2/.test(txt(tmmRef)), txt(tmmRef).slice(0, 300));
  const poscn = await call('matrix_transform', { dataset: dem, steps: [{ op: 'upper_quartile' }] });
  ok('upper_quartile runs on the demo and its factors multiply to one', !poscn.isError && near(sc(poscn).normalization.factors.reduce((a, b) => a * b, 1), 1, 1e-12), txt(poscn).slice(0, 200));
  const uq0 = await call('matrix_transform', { dataset: await load(synth(150, 12, (i, j, r) => (r() < 0.9 ? 0 : 5)), 'sparse'), steps: [{ op: 'upper_quartile' }] });
  ok('upper_quartile with a zero percentile is an error that says what to do', uq0.isError === true && /percentile is zero/.test(txt(uq0)), txt(uq0));
  const allText = [txt(c1), txt(prof), txt(rep)].join('\n'); ok('no output text contains undefined or NaN', !/undefined|NaN/.test(allText));

  // ---------------------------------------------------------------------------------------------- row states and annotations
  await call('row_states', { dataset: dem, hidden: { rows: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] }, excluded: { rows: [2000 - 1] } });
  const kept = await call('matrix_transform', { dataset: dem, steps: [{ op: 'filter', min_count: 1, min_samples: 1 }] }); const keptCsv = await csvOf(sc(kept).id);
  const hdr = keptCsv.header; const hi = hdr.indexOf('_hidden'); const origIdx = new Map(before.rows.map((r, i) => [r[0], i]));
  const expectHidden = keptCsv.rows.filter((r) => origIdx.get(r[0]) < 10).length;
  ok('row states follow their features through a filter (the hidden features that survive stay hidden, no others become hidden)', hi > 0 && expectHidden > 0 && keptCsv.rows.every((r) => (r[hi] === '1') === (origIdx.get(r[0]) < 10)), `${expectHidden} hidden expected; header ${hdr.slice(0, 4).join()}`);
  await call('row_states', { dataset: dem, clear: ['all'] });
  ok('annotation columns are carried and keep their types', sc(kept).columns.find((c) => c.name === 'biotype')?.type === 'nominal' && sc(kept).columns.find((c) => c.name === 'length')?.type === 'continuous' && sc(kept).columns.find((c) => c.name === 'ctrl_1')?.role === 'value');

  // ---------------------------------------------------------------------------------------------- the profile rules
  const lab = async (csv, name, opt = {}) => sc(await call('matrix_profile', { dataset: await load(csv, name), ...opt }));
  const logLike = await lab(synth(120, 6, (i, j, r) => (6 + 2 * Math.sin(i) + 0.5 * j + r()).toFixed(3), 3), 'log-like');
  ok('profile rule: non-integer values with a maximum of 50 or less and no strong skew are log-like', logLike.label === 'log-like' && /largest at most 50/.test(logLike.label_rule), logLike.label_rule);
  const inten = await lab(synth(120, 6, (i, j, r) => (Math.exp(2 + 5 * r() + 0.1 * j)).toFixed(3), 4), 'intensity');
  ok('profile rule: non-negative non-integer values with a maximum above 50 are intensity-like, with a log2 and quantile chain', inten.label === 'intensity-like' && inten.chains.some((c) => c.steps.map((s) => s.op).join() === 'log2,quantile'), `${inten.label} ${inten.label_rule}`);
  const zrows = []; { const r = rng(9); for (let i = 0; i < 100; i++) { const v = Array.from({ length: 6 }, () => r()); const m = v.reduce((a, b) => a + b, 0) / 6; const sd = Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / 5); zrows.push([`g${i}`, ...v.map((x) => ((x - m) / sd).toFixed(12))]); } }
  const norm = await lab(table(['gene', ...Array.from({ length: 6 }, (_, j) => `s${j}`)], zrows), 'zscored');
  ok('profile rule: nearly every feature with mean 0 and sd 1 is normalized, and no chain is suggested beyond "no further preprocessing"', norm.label === 'normalized' && /z-scored/.test(norm.label_rule) && norm.chains.length === 1 && norm.chains[0].steps.length === 0, `${norm.label} ${norm.label_rule}`);
  const miss = await lab(synth(120, 6, (i, j, r) => (r() < 0.1 ? '' : Math.round(r() * 5000)), 6), 'counts with missing');
  ok('profile rule: missing values add the handle-missing chain first, then the count chains', miss.label === 'count-like' && miss.chains[0].name === 'Handle missing values' && miss.chains.some((c) => c.steps.some((s) => s.op === 'tmm')) && miss.profile.missing > 0, miss.chains?.map((c) => c.name).join(' | '));
  const small2 = await lab(synth(120, 6, (i, j, r) => Math.floor(r() * 5), 7), 'small integers');
  ok('profile rule: integers with a maximum below 20 are not called counts', small2.label !== 'count-like', `${small2.label} ${small2.label_rule}`);
  const named = await lab(synth(120, 6, (i, j, r) => Math.floor(r() * 500), 8, 'probe'), 'probe ids', { value_columns: ['s1', 's2', 's3'] });
  ok('value_columns and id_column overrides are honored', named.roles.value_columns.join() === 's1,s2,s3' && named.roles.id_column === 'probe' && named.roles.annotation_columns.join() === 's4,s5,s6', JSON.stringify(named.roles));
  ok('every suggested chain is a valid matrix_transform step list (the demo chains all run)', await (async () => { const p = sc(await call('matrix_profile', { dataset: dem })); for (const c of p.chains) { if (!c.steps.length) continue; const r = await call('matrix_transform', { dataset: dem, steps: c.steps }); if (r.isError) return false; } return p.chains.length >= 3; })());

  // ---------------------------------------------------------------------------------------------- suggestions on load_table and platforms
  const ld = await call('load_table', { content: demo, name: 'demo suggestion' });
  ok('load_table suggests profiling the matrix, with the rule in the reason', /feature by sample matrix \(2000 features x 13 numeric columns\): profile it: matrix_profile/.test(txt(ld)) && sc(ld).suggestions.some((s) => s.tool === 'matrix_profile' && /unique in every row/.test(s.why)), (txt(ld).match(/matrix_profile[^\n]*/) ?? [''])[0]);
  const shortTbl = await load(synth(25, 8, (i, j, r) => Math.floor(r() * 900)), 'only 25 rows');
  ok('a table with fewer than 100 rows is not offered as a matrix', !sc(await call('platforms', { dataset: shortTbl })).suggestions.some((s) => s.tool === 'matrix_profile'));
  const pl = await call('platforms', {}); ok('the platforms catalogue lists Matrix Profile under Tables', sc(pl).platforms.some((p) => p.tool === 'matrix_profile' && p.group === 'Tables'));
  const wide = await load(synth(40, 30, (i, j, r) => Math.floor(r() * 900), 12), 'wide'); // 40 features x 30 samples: rows < 3 x columns
  ok('a table with fewer than five times as many rows as numeric columns is not offered as a matrix', !sc(await call('platforms', { dataset: wide })).suggestions.some((s) => s.tool === 'matrix_profile'));

  // ---------------------------------------------------------------------------------------------- transpose and long form
  const smp = await load(readFileSync(join(here, 'testdata', 'matrix_demo_samples.csv'), 'utf8'), 'samples');
  const tp = await call('transpose', { dataset: dem, metadata: smp }); const tps = sc(tp);
  ok('transpose with metadata: 12 rows; sample, group, batch, rin, then 2,000 genes', !tp.isError && tps.nrow === 12 && tps.columns.length === 2004 && tps.columns.slice(0, 5).map((c) => c.name).join() === 'sample,group,batch,rin,GENE0001', txt(tp).slice(0, 300));
  const tcsv = await csvOf(tps.id); const dcsv = before; const gcol = tcsv.header.indexOf('GENE0003'); const drow = dcsv.rows.findIndex((r) => r[0] === 'GENE0003');
  ok('transposed values equal the source values (GENE0003 in all 12 samples) and the group of each sample is joined', tcsv.rows.every((r, j) => r[gcol] === dcsv.rows[drow][3 + j]) && tcsv.rows[5][1] === 'trtA' && tcsv.rows[0][0] === 'ctrl_1');
  const tpp = await call('transpose', { dataset: dem }); ok('transpose without metadata has sample then the genes', sc(tpp).columns.length === 2001);
  const dupId = await call('transpose', { id_column: 'id', dataset: await load('id,a,b\nx,1,2\nx,3,4\ny,5,6', 'dup ids') }); ok('transpose with duplicate feature names says which rows', dupId.isError === true && /'x' appears in rows 1 and 2/.test(txt(dupId)), txt(dupId));
  const many = await load(synth(30000, 3, (i, j, r) => Math.floor(r() * 100)), '30000 features'); const tmany = await call('transpose', { dataset: many });
  ok('transpose refuses more than 29,900 features and says to filter first', tmany.isError === true && /limit 29,900/.test(txt(tmany)) && /top_variance/.test(txt(tmany)), txt(tmany));
  const longBad = await call('matrix_to_long', { dataset: await load(synth(70000, 3, (i, j, r) => Math.floor(r() * 100), 2), '70000 features'), value_columns: ['s1', 's2', 's3'] });
  ok('matrix_to_long refuses more than 200,000 rows before building anything', longBad.isError === true && /more than the limit of 200,000/.test(txt(longBad)), txt(longBad));
  const noMatch = await call('transpose', { dataset: dem, metadata: await load('who,group\nnobody,x\nsomeone,y', 'no match') }); ok('metadata that matches no sample is an error', noMatch.isError === true && /sample_key|none of/.test(txt(noMatch)), txt(noMatch));
  const dupMeta = await call('matrix_to_long', { dataset: tiny, metadata: await load('sample,grp\na,x\na,y\nb,z\nc,z', 'dup meta') }); ok('metadata with a sample twice is an error naming it', dupMeta.isError === true && /'a' appears twice/.test(txt(dupMeta)), txt(dupMeta));
  const partial = await call('matrix_to_long', { dataset: tiny, metadata: await load('sample,grp\na,x\nb,y', 'partial meta') }); const pc = await csvOf(sc(partial).id);
  ok('metadata missing for one sample leaves its group missing and says so', !partial.isError && /1 sample\(s\) have no metadata row \(c\)/.test(txt(partial)) && pc.rows[2][pc.header.indexOf('grp')] === '', pc.rows.map((r) => r.join('/')).join(' '));
  const lg = await csvOf(sc(await call('matrix_to_long', { dataset: tiny, metadata: await load('sample,grp,n\na,x,1\nb,y,2\nc,z,3', 'meta ok'), drop_missing: true })).id);
  ok('matrix_to_long of the tiny table: g1 a, g1 b, g1 c, g2 a ... with value and the joined columns', lg.header.join() === 'feature,sample,value,grp,n' && lg.rows.length === 9 && lg.rows[4].join() === 'g2,b,20,y,2', lg.rows[4]?.join());
  const sk = await call('matrix_to_long', { dataset: tiny, metadata: await load('x,sample_name,grp\n1,a,p\n2,b,q\n3,c,r', 'key meta'), sample_key: 'sample_name' }); ok('sample_key names the metadata column that holds the sample names', !sk.isError && sc(sk).columns.some((c) => c.name === 'grp'), txt(sk));
  ok('Response Screening runs on a transposed table with its group joined (features as Y, group as X)', !(await call('response_screening', { dataset: tps.id, y: tps.columns.slice(4, 24).map((c) => c.name), x: 'group', filename: 'chk_matrix_rs' })).isError);
  ok('after the source rows are replaced the original table is still 2,000 rows', sc(await call('list_datasets', {})).datasets.find((d) => d.id === dem).nrow === 2000);
} catch (e) { ok(`request to ${url}`, false, e.stack); }
console.log(failures === 0 ? `\nAll ${total} matrix tests passed.` : `\n${failures} of ${total} matrix test(s) failed.`);
process.exitCode = failures === 0 ? 0 : 1;
