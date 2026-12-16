// Node tests for the gene-set tools (load_gene_sets, list_gene_sets, signature_score) and the enrichment tile's use of them. They run in
// this process against the same modules the server uses, so two owners can be told apart without OAuth (the way check-security.mjs part 5
// tests tables): per-owner isolation, limits, parsing, and signature scores checked against hand-computed values.
//   node test-gene-sets.mjs
import { buildServer } from './server.mjs';
import { parseGeneSets, GENE_SET_LIMITS } from './lib/gene_sets.mjs';

let failures = 0, total = 0;
const check = (label, ok, detail = '') => { total++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${!ok && detail ? '  (' + String(detail).slice(0, 240).replace(/\s+/g, ' ') + ')' : ''}`); if (!ok) failures++; };
const srv = buildServer(); const tools = srv._registeredTools;
const as = (sub) => ({ authInfo: { extra: { sub } } });
const A = as('alice'), B = as('bob');
const run = async (name, args, extra) => { try { return await tools[name].handler(args, extra); } catch (e) { return { isError: true, content: [{ type: 'text', text: `threw: ${e.message}` }] }; } };
const txt = (r) => r?.content?.[0]?.text ?? ''; const sc = (r) => r?.structuredContent ?? {}; const jr = (r) => JSON.stringify(r);
const near = (a, b, t = 1e-9) => Math.abs(a - b) <= t * Math.max(1, Math.abs(a), Math.abs(b));

console.log('--- parsing');
{
  const g = parseGeneSets('S1\tdesc one\tA\tB\tC\tA\nS2\tdesc\tD\n#comment\n\nS3\tempty\n');
  check('GMT: members de-duplicated, comment and blank lines skipped, a set with no members dropped with a warning', g.format === 'gmt' && g.sets.length === 2 && g.sets[0].members.join() === 'A,B,C' && g.warnings.length === 1, jr(g));
  const crlf = parseGeneSets('S1\td\tA\tB\r\nS2\td\tC\r\n');
  check('GMT with Windows line endings', crlf.sets.length === 2 && crlf.sets[1].members[0] === 'C');
  const t1 = parseGeneSets('set;gene\nX;a\nX;b\nY;c\n'); const t2 = parseGeneSets('X\ta\nX\tb\nY\tc\n'); const t3 = parseGeneSets('"X","a"\n"X","b"\n"Y","c"');
  check('two-column tables: semicolon with header, tab without header, quoted commas', [t1, t2, t3].every((t) => t.format === 'table' && t.sets.length === 2 && t.sets[0].members.length === 2), jr([t1, t2, t3]));
  const proto = parseGeneSets('__proto__\td\ta\tb\nconstructor\td\tc\n');
  check('set names such as __proto__ and constructor are ordinary names', proto.sets[0].name === '__proto__' && proto.sets[1].name === 'constructor');
  const ctl = parseGeneSets('S\td\tA\u0007B\tC\n');
  check('control characters in names are replaced by spaces', ctl.sets[0].members[0] === 'A B', jr(ctl));
  let e1 = null; try { parseGeneSets('X\td\ta\nX\td\tb\n'); } catch (e) { e1 = e.message; }
  check('a duplicate set name is an error with both line numbers', /line 2.*line 1/.test(e1 ?? ''), e1);
  let e2 = null; try { parseGeneSets('just one column\nof words\n'); } catch (e) { e2 = e.message; }
  check('text that is neither GMT nor two columns is an error that explains both formats', /could not tell the format/.test(e2 ?? ''), e2);
  let e3 = null; try { parseGeneSets('X\td\t' + Array.from({ length: GENE_SET_LIMITS.MAX_MEMBERS_PER_SET + 1 }, (_, i) => `g${i}`).join('\t')); } catch (e) { e3 = e.message; }
  check('a set with more members than the limit is refused', /members; the limit is/.test(e3 ?? ''), e3);
  let e4 = null; try { parseGeneSets('X\td\ta\n'.repeat(1) + Array.from({ length: GENE_SET_LIMITS.MAX_SETS + 1 }, (_, i) => `S${i}\td\ta`).join('\n')); } catch (e) { e4 = e.message; }
  check('more sets than the limit is refused', /more than .* sets/.test(e4 ?? ''), e4);
}

console.log('--- per-owner isolation');
{
  const MARK = 'SECRET_ALICE_SET';
  const la = await run('load_gene_sets', { content: `${MARK}\td\tSECRET_G1\tSECRET_G2\tSECRET_G3\n`, name: `${MARK} collection` }, A); const idA = sc(la).id;
  const lb = await run('load_gene_sets', { content: 'BOBSET\td\tb1\tb2\n', name: 'bob sets' }, B); const idB = sc(lb).id;
  check('each owner gets a collection id', /^gs_\d+$/.test(idA) && /^gs_\d+$/.test(idB) && idA !== idB);
  const listA = await run('list_gene_sets', {}, A), listB = await run('list_gene_sets', {}, B);
  check('list_gene_sets shows each owner only its own collections', jr(listA).includes(MARK) && !jr(listB).includes(MARK) && jr(listB).includes('bob sets') && !jr(listA).includes('bob sets'), jr(listB));
  const peek = await run('list_gene_sets', { collection: idA }, B), peekName = await run('list_gene_sets', { collection: `${MARK} collection` }, B);
  check('owner B cannot list the sets of A\'s collection by id or by name, and nothing leaks', peek.isError && peekName.isError && /not loaded/.test(jr(peek)) && !jr(peek).includes('SECRET') && !jr(peekName).includes('SECRET_G'), jr(peek));
  // a table of B and a table of A
  const tabA = await run('load_table', { content: 'sample,SECRET_G1,SECRET_G2,SECRET_G3\ns1,1,2,3\ns2,2,3,4\ns3,3,5,4', name: 'alice samples' }, A);
  const tabB = await run('load_table', { content: 'sample,b1,b2\ns1,1,2\ns2,2,1\ns3,3,5', name: 'bob samples' }, B);
  const usesA = await run('signature_score', { dataset: sc(tabB).id, collection: idA, min_features: 1 }, B);
  check('owner B cannot score its table with A\'s collection', usesA.isError && /not loaded/.test(jr(usesA)) && !jr(usesA).includes('SECRET_G'), jr(usesA));
  const usesTab = await run('signature_score', { dataset: sc(tabA).id, collection: idB, min_features: 1 }, B);
  check('owner B cannot score A\'s table', usesTab.isError && /not loaded/.test(jr(usesTab)), jr(usesTab));
  const enr = await run('enrichment', { dataset: sc(tabB).id, feature: 'sample', stat: 'b1', collection: idA }, B);
  check('owner B cannot use A\'s collection in the enrichment tile', enr.isError && /not loaded/.test(jr(enr)) && !jr(enr).includes('SECRET_G'), jr(enr).slice(0, 200));
  const own = await run('signature_score', { dataset: sc(tabA).id, collection: idA, min_features: 1 }, A);
  check('owner A can still use its own collection and table', !own.isError && sc(own).columns_added?.length === 1, txt(own));
  // every registered tool, probed as B with A's collection id
  let probed = 0, leaked = 0;
  for (const name of Object.keys(tools)) {
    const r = await run(name, { collection: idA, dataset: sc(tabA).id, id: idA, name: 'probe', filename: 'probe' }, B); probed++;
    if (jr(r).includes('SECRET_G') || jr(r).includes(MARK)) { leaked++; console.log(`  leak via ${name}: ${jr(r).slice(0, 160)}`); }
  }
  check(`every one of the ${probed} registered tools, called as owner B with A's ids, leaks nothing`, leaked === 0);
  const bad = await run('load_gene_sets', { content: undefined }, A), bad2 = await run('signature_score', {}, A), bad3 = await run('list_gene_sets', { collection: 7 }, A);
  check('missing arguments are clear errors, not crashes', bad.isError && bad2.isError && bad3.isError, txt(bad) + txt(bad2) + txt(bad3));
}

console.log('--- budgets');
{
  const C = as('carol');
  for (let i = 0; i < GENE_SET_LIMITS.PER_OWNER + 3; i++) await run('load_gene_sets', { content: `S\td\tg${i}\tg2\n`, name: `c${i}` }, C);
  const l = sc(await run('list_gene_sets', {}, C)).collections;
  check(`an owner keeps at most ${GENE_SET_LIMITS.PER_OWNER} collections (the oldest is dropped)`, l.length === GENE_SET_LIMITS.PER_OWNER && !l.some((c) => c.name === 'c0') && l.some((c) => c.name === `c${GENE_SET_LIMITS.PER_OWNER + 2}`), l.map((c) => c.name).join());
  const D = as('dave'); const d1 = await run('load_gene_sets', { content: 'S\td\ta\tb\n', name: 'same' }, D), d2 = await run('load_gene_sets', { content: 'T\td\tc\td\n', name: 'same' }, D);
  const ld = sc(await run('list_gene_sets', {}, D)).collections;
  check('a collection with the same name replaces the earlier one', sc(d2).replaced === sc(d1).id && ld.length === 1 && ld[0].id === sc(d2).id);
}

console.log('--- signature scores against hand-computed values');
{
  const E = as('erin');
  const lg = await run('load_gene_sets', { content: 'SIG\td\tx1\tx2\tx3\tmissing_gene\n', name: 'sig' }, E); const id = sc(lg).id;
  // 4 rows; x1 = 1,2,3,4 ; x2 = 2,4,6,8 ; x3 = 4,3,2,1 ; plus 9 filler columns so that the rank method has a universe
  const fill = Array.from({ length: 9 }, (_, k) => `f${k + 1}`);
  const rows = [[1, 2, 4], [2, 4, 3], [3, 6, 2], [4, 8, 1]].map((r, i) => ['s' + (i + 1), ...r, ...fill.map((_, k) => (i * 7 + k * 3) % 11 + 0.5)].join(','));
  const t = await run('load_table', { content: ['sample,x1,x2,x3,' + fill.join(','), ...rows].join('\n'), name: 'hand' }, E); const ds = sc(t).id;
  const zs = (v) => { const m = v.reduce((a, b) => a + b, 0) / v.length; const sd = Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / (v.length - 1)); return v.map((x) => (x - m) / sd); };
  const z1 = zs([1, 2, 3, 4]), z2 = zs([2, 4, 6, 8]), z3 = zs([4, 3, 2, 1]);
  const get = async (name) => { const e = await run('export_table', { dataset: ds, save: false, format: 'csv' }, E); const csv = sc(e).files.find((f) => f.type === 'text/csv').text.split(/\r?\n/); const h = csv[0].split(','); const j = h.indexOf(name); return csv.slice(1).filter(Boolean).map((l) => Number(l.split(',')[j])); };
  const r1 = await run('signature_score', { dataset: ds, collection: id, method: 'mean_z', min_features: 3 }, E);
  const s1 = await get('score_SIG');
  check('mean_z equals the mean of the member z-scores (one member of the set is not a column and is reported)', !r1.isError && s1.every((v, i) => near(v, (z1[i] + z2[i] + z3[i]) / 3)) && /1 not in the table/.test(txt(r1)), `${s1} ${txt(r1)}`);
  await run('signature_score', { dataset: ds, collection: id, method: 'median_z', replace: true }, E);
  check('median_z equals the median of the member z-scores', (await get('score_SIG')).every((v, i) => near(v, [z1[i], z2[i], z3[i]].sort((a, b) => a - b)[1])));
  await run('signature_score', { dataset: ds, method: 'weighted', weights: { x1: 2, x3: -1 }, name: 'lp' }, E);
  check('weighted equals the sum of weight x value on the values as given', (await get('lp')).every((v, i) => near(v, 2 * [1, 2, 3, 4][i] - [4, 3, 2, 1][i])));
  await run('signature_score', { dataset: ds, method: 'weighted', standardize: true, weights: { x1: 2, x3: -1 }, name: 'lpz' }, E);
  check('weighted with standardize uses the z-scores', (await get('lpz')).every((v, i) => near(v, 2 * z1[i] - z3[i])));
  // rank: universe = all 12 continuous columns; row 1 values
  await run('signature_score', { dataset: ds, collection: id, method: 'rank', column_prefix: 'rk_', min_features: 3 }, E);
  const rk = await get('rk_SIG');
  const exp = [0, 1, 2, 3].map((i) => { const vals = [[1, 2, 4][0] + 0, 0, 0]; void vals; const base = [[1, 2, 4], [2, 4, 3], [3, 6, 2], [4, 8, 1]][i]; const all = [...base, ...fill.map((_, k) => (i * 7 + k * 3) % 11 + 0.5)];
    const rankOf = (x) => { const less = all.filter((v) => v < x).length, eq = all.filter((v) => v === x).length; return less + (eq + 1) / 2; };
    const mr = base.reduce((a, x) => a + rankOf(x), 0) / 3; return (mr - 2) / (12 - 3) - 0.5; });
  check('rank equals (mean rank - (n+1)/2) / (G - n) - 0.5 with ties averaged', rk.every((v, i) => near(v, exp[i])), `${rk} vs ${exp}`);
  // excluded rows do not enter the z-score parameters
  await run('row_states', { dataset: ds, excluded: { rows: [3] } }, E);
  await run('signature_score', { dataset: ds, collection: id, method: 'mean_z', replace: true }, E);
  const z1b = zs([1, 2, 3]); const m1 = [1, 2, 3, 4].map((v) => (v - 2) / (z1b.length ? Math.sqrt(1) : 1));
  const s4 = await get('score_SIG');
  check('an excluded row is still scored but does not enter the mean and sd of the z-scores', near(s4[0], (m1[0] + (2 - 4) / 2 + (4 - 3) / 1) / 3), `${s4}`);
  const few = await run('signature_score', { dataset: ds, collection: id, min_features: 4, replace: true }, E);
  check('a set with fewer present members than min_features is not scored and the error says why', few.isError && /3 of 4 members usable/.test(txt(few)), txt(few));
  const clash = await run('signature_score', { dataset: ds, features: ['x1', 'x2'], name: 'sample' }, E);
  check('a score may not overwrite an existing column unless replace is true', clash.isError && /already exists/.test(txt(clash)), txt(clash));
}
console.log(failures ? `\n${failures} of ${total} gene-set tests failed.` : `\nAll ${total} gene-set tests passed.`);
process.exit(failures ? 1 : 0);
