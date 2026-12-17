// Security and resource-limit checks. Every case here either probes an input that is untrusted (a formula, a
// table, a column or level name, a workspace file, an owner id) or proves a bound (time, rows, columns, cells, text).
//   node check-security.mjs                      -> http://127.0.0.1:3203/mcp
//   node check-security.mjs http://127.0.0.1:3203/mcp
// Part 1 to 4 and 6 talk to a running server over HTTP. Part 5 (two owners) and parts of 7 run in this process against the
// same modules the server uses (no OAuth is needed to give two callers two owners). The browser part needs playwright
// (PLAYWRIGHT_MODULE=<dir>, PLAYWRIGHT_CHROMIUM=<chrome.exe>); without it only the document-level checks run.
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import { buildServer } from './server.mjs';
import { parseTable, checkShape, LIMITS } from './lib/datasets.mjs';
import { renderNarrative } from './plain/journal.mjs';

const url = process.argv[2] ?? 'http://127.0.0.1:3203/mcp';
let failures = 0, id = 0, total = 0;
function check(label, ok, detail = '') { total++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? '  (' + String(detail).slice(0, 240).replace(/\s+/g, ' ') + ')' : ''}`); if (!ok) failures++; }
async function rpcRaw(method, params = {}) {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) });
  const body = await res.text();
  const line = body.split('\n').map((l) => l.replace(/^data: /, '').trim()).filter((l) => l.startsWith('{')).pop();
  if (!line) return { error: { message: `HTTP ${res.status}: ${body.slice(0, 200)}` } };
  return JSON.parse(line);
}
/** Calls a tool; a protocol-level rejection (input validation) comes back as an isError result so cases can treat both alike. */
async function call(name, args) {
  const msg = await rpcRaw('tools/call', { name, arguments: args });
  if (msg.error) return { isError: true, content: [{ type: 'text', text: msg.error.message ?? JSON.stringify(msg.error) }], structuredContent: {} };
  return msg.result;
}
const txt = (r) => r?.content?.[0]?.text ?? '';
const sc = (r) => r?.structuredContent ?? {};
const timed = async (f) => { const t = Date.now(); const r = await f(); return [r, Date.now() - t]; };
const q = (s) => `"${String(s).replace(/"/g, '""')}"`;
const csvOf = (header, rows) => [header.map(q).join(','), ...rows.map((r) => r.map((v) => (typeof v === 'number' ? String(v) : q(v))).join(','))].join('\n');
const load = async (content, name = 'sec') => { const r = await call('load_table', { content, name }); return { r, id: sc(r).id }; };
const nDatasets = async () => (sc(await call('list_datasets', {})).datasets ?? []).length;

// ================================================================================================================ 1. formula language
console.log('--- 1. formula language: time, memory, names');
{
  const N = 100_000;
  const big = csvOf(['x', 'g', 's'], Array.from({ length: N }, (_, i) => [(i * 7919) % 1013 + 0.5, `g${i % 50}`, `text${i % 977}x`]));
  const { id: big1 } = await load(big, 'sec big');
  check('a 100,000-row table loads', !!big1);
  const add = (dataset, name, formula) => call('add_column', { dataset, name, formula, replace: true });

  const chain = Array(1300).fill('x').join('+');
  const [rc, tc] = await timed(() => add(big1, 'c1', chain));
  check('a long chain over 100,000 rows is refused before it runs (work limit), in under 2 s', rc.isError && /more work than one formula/.test(txt(rc)) && tc < 2000, `${tc} ms: ${txt(rc).slice(0, 100)}`);
  const [ro, to] = await timed(() => add(big1, 'c2', 'rank(x) + cumsum(x) + group_zscore(x, g) + zscore(x)'));
  check('rank, cumsum, group_zscore and zscore on 100,000 rows finish in under 5 s', !ro.isError && to < 5000, `${to} ms ${ro.isError ? txt(ro).slice(0, 100) : ''}`);
  const [rt, tt] = await timed(() => add(big1, 'c3', Array(16).fill('s').join(' + ')));
  check('repeated text concatenation over 100,000 rows is stopped by the text budget, quickly', rt.isError && /text this formula builds is too large/.test(txt(rt)) && tt < 5000, `${tt} ms: ${txt(rt).slice(0, 100)}`);

  const { id: wide } = await load(csvOf(['s'], [['a'.repeat(300_000)], ['b'], ['c']]), 'sec wide text');
  const rw = await add(wide, 'w', 'concat(s, s, s, s)');
  check('one text value over 1,000,000 characters is refused (concat)', rw.isError && /too large/.test(txt(rw)), txt(rw).slice(0, 120));
  const rw2 = await add(wide, 'w', 's + s + s + s');
  check('one text value over 1,000,000 characters is refused (+)', rw2.isError && /too large/.test(txt(rw2)), txt(rw2).slice(0, 120));
  const rw3 = await add(wide, 'w', 'concat(s, s)');
  check('a text value under the limit still works', !rw3.isError, txt(rw3).slice(0, 120));

  const { id: small } = await load(csvOf(['a', 'b'], [[1, 2], [3, 4], [5, 6]]), 'sec small');
  for (const [label, f, want] of [
    ['__proto__', '__proto__', /unknown column/], ['[__proto__]', '[__proto__] + 1', /unknown column/], ['constructor', 'constructor', /unknown column/],
    ['toString as a column', 'toString + 1', /unknown column/], ['hasOwnProperty()', 'hasOwnProperty("a")', /unknown function/],
    ['valueOf()', 'valueOf(a)', /unknown function/], ['__proto__()', '__proto__(a)', /unknown function/], ['constructor.constructor', 'constructor.constructor("return 1")()', /unknown function|unknown column|unexpected/],
    ['this', 'this', /unknown column/], ['process', 'process', /unknown column/], ['globalThis', 'globalThis', /unknown column/],
    ['import()', 'import("fs")', /unknown function/], ['require()', 'require("fs")', /unknown function/], ['Function()', 'Function("return 1")()', /unknown function|unexpected/],
  ]) {
    const r = await add(small, 'p', f);
    check(`formula ${label} is not reachable (clear error, no value)`, r.isError && want.test(txt(r)) && !/native code|\[object|function \w+\(\)/.test(txt(r)), txt(r).split('\n')[0].slice(0, 120));
  }
  const protoCsv = await load('a,__proto__\n1,2\n3,4', 'sec proto csv');
  check('a column named __proto__ in a CSV is refused with a clear message', protoCsv.r.isError && /__proto__/.test(txt(protoCsv.r)), txt(protoCsv.r));
  const protoJson = await load('[{"a":1,"__proto__":2},{"a":3,"__proto__":4}]', 'sec proto json');
  check('a key __proto__ in a JSON table is refused with a clear message', protoJson.r.isError && /__proto__/.test(txt(protoJson.r)), txt(protoJson.r));
  const names = await load(csvOf(['constructor', 'toString', 'hasOwnProperty'], [[1, 2, 3], [4, 5, 6], [7, 8, 9]]), 'sec proto names');
  const useNames = await add(names.id, 'sum', 'constructor + toString + hasOwnProperty');
  check('columns named like Object.prototype members are ordinary columns', !useNames.isError, txt(useNames).slice(0, 160));
  const spec = await call('distribution', { dataset: names.id, columns: ['constructor', 'toString'] });
  check('and a tile runs on them', !spec.isError, txt(spec).slice(0, 160));

  const probes = { 'brackets': '[' + ']]'.repeat(1990) + ']', 'quotes': '"' + '\\\\'.repeat(1990) + '"', 'dots': '.'.repeat(3990), 'exponent': '1' + 'e'.repeat(3990), 'idents': 'a'.repeat(3990), 'open parens': '('.repeat(3990), 'unary': '-'.repeat(3990) + 'a', 'spaces': ' '.repeat(3990) + 'a', 'unterminated bracket': '[' + 'a '.repeat(1990), 'operators': 'a' + ' +'.repeat(1990) };
  for (const [label, f] of Object.entries(probes)) {
    const [r, ms] = await timed(() => add(small, 'z', f));
    check(`tokenizer and parser: ${label} (about 4,000 characters) answer fast with a result or a clear error`, ms < 1000 && (!r.isError || /formula|column|nested|character|missing|expected|unexpected/i.test(txt(r))) && !/RangeError|Maximum call stack|undefined|NaN/.test(txt(r)), `${ms} ms: ${txt(r).split('\n')[0].slice(0, 100)}`);
  }
  const [rn, tn] = await timed(() => add(small, 'deep', '-'.repeat(79) + 'a'));
  check('unary chains at the depth limit evaluate; one more is refused', !rn.isError && (await add(small, 'deep', '-'.repeat(200) + 'a')).isError, `${tn} ms`);
  const manyNames = await load(csvOf(Array.from({ length: 1200 }, (_, i) => `${'n'.repeat(3990)}${String(i).padStart(4, '0')}`.slice(0, 3999)), [Array.from({ length: 1200 }, () => 1)]), 'sec long names');
  if (manyNames.id) {
    const [rl, tl] = await timed(() => add(manyNames.id, 'q', 'm'.repeat(3990)));
    check('an unknown name against 1,200 columns with 4,000-character names answers fast (no edit-distance blow-up) and does not quote the names in full', rl.isError && tl < 2000 && txt(rl).length < 6000, `${tl} ms, ${txt(rl).length} chars`);
  } else check('1,200 columns with very long names load or are refused', true, txt(manyNames.r).slice(0, 100));
}

// ================================================================================================================ 2. Tables tools: sizes
console.log('--- 2. Tables tools: output size is capped before it is built');
{
  const keyed = (n, key = () => 'k') => csvOf(['key', 'v'], Array.from({ length: n }, (_, i) => [key(i), i]));
  const A = await load(keyed(1000), 'sec A'), B = await load(keyed(1000), 'sec B');
  const before = await nDatasets();
  const [rj, tj] = await timed(() => call('join', { dataset: A.id, right: B.id, by: 'key' }));
  check('a many-to-many join (1,000 x 1,000 rows on one key = 1,000,000 rows) is refused with a clear message, in under 3 s', rj.isError && /more than 200000 rows/.test(txt(rj)) && /multiplies/.test(txt(rj)) && tj < 3000, `${tj} ms: ${txt(rj).slice(0, 140)}`);
  check('and no table was created by the refused join', (await nDatasets()) === before);
  const rjf = await call('join', { dataset: A.id, right: B.id, by: 'key', type: 'full' });
  check('a full join of the same tables is refused as well', rjf.isError && /more than 200000 rows/.test(txt(rjf)));
  const Asmall = await load(keyed(300), 'sec A300'), Bsmall = await load(keyed(300), 'sec B300');
  const rjs = await call('join', { dataset: Asmall.id, right: Bsmall.id, by: 'key' });
  check('a many-to-many join under the cap (300 x 300 = 90,000 rows) still works', !rjs.isError && sc(rjs).nrow === 90_000, txt(rjs).slice(0, 100));

  const P = [], T = [];
  for (let k = 0; k < 3; k++) T.push((await load(csvOf(['a'], Array.from({ length: 100_000 }, (_, i) => [i])), `sec P${k}`)).id);
  const rcat = await call('concatenate', { datasets: T });
  check('concatenate over 200,000 rows is refused', rcat.isError && /300000 rows|limit is 200000/.test(txt(rcat)), txt(rcat).slice(0, 120));

  const L = await load(csvOf(['id', 'lev', 'val'], Array.from({ length: 100_000 }, (_, i) => [`r${i}`, `L${i % 400}`, i])), 'sec long');
  const [rs, ts] = await timed(() => call('split', { dataset: L.id, split: 'val', by: 'lev' }));
  check('split whose result is over the cell limit (100,000 rows x 401 columns) is refused with the cell count, quickly', rs.isError && /cells; the limit is 10,000,000/.test(txt(rs)) && ts < 5000, `${ts} ms: ${txt(rs).slice(0, 140)}`);
  const L2 = await load(csvOf(['id', 'lev', 'val'], Array.from({ length: 2000 }, (_, i) => [`r${i}`, `L${i}`, i])), 'sec many levels');
  const rs2 = await call('split', { dataset: L2.id, split: 'val', by: 'lev' });
  check('split by a column with more levels than the column limit is refused as soon as the limit is passed', rs2.isError && /distinct values/.test(txt(rs2)) && /500/.test(txt(rs2)), txt(rs2).slice(0, 160));
  const W = await load(csvOf(Array.from({ length: 101 }, (_, i) => `c${i}`), [Array.from({ length: 101 }, (_, i) => i), Array.from({ length: 101 }, (_, i) => i + 1)]), 'sec wide');
  const rsum = await call('summary', { dataset: W.id, statistics: ['n', 'mean', 'sd', 'min', 'max', 'median', 'sum', 'sem', 'cv', 'n_missing'] });
  check('summary asking for over 500 result columns is refused', rsum.isError && /limit is 500/.test(txt(rsum)), txt(rsum).slice(0, 140));
  const S = await load(csvOf(['a', 'b'], Array.from({ length: 110_000 }, (_, i) => [i, i])), 'sec stack');
  const rst = await call('stack', { dataset: S.id, columns: ['a', 'b'] });
  check('stack over 200,000 rows is refused', rst.isError && /more than 200000/.test(txt(rst)), txt(rst).slice(0, 140));
  check('checkShape refuses 200,000 rows x 100 columns and allows 100,000 x 100', (() => { let a = false; try { checkShape(200_000, 100); } catch { a = true; } let b = true; try { checkShape(100_000, 100); } catch { b = false; } return a && b; })(), `limit ${LIMITS.MAX_CELLS}`);
}

// ================================================================================================================ 3. load_table limits and import
console.log('--- 3. load_table and workspace import');
{
  const r1 = await load('a\n' + '1\n'.repeat(200_001), 'sec rows');
  check('200,001 rows are refused with the row limit (they used to be cut off silently)', r1.r.isError && /limit is 200000/.test(txt(r1.r)), txt(r1.r));
  const r2 = await load('a\n' + '1\n'.repeat(200_000), 'sec rows ok');
  check('200,000 rows load', !r2.r.isError && sc(r2.r).nrow === 200_000, txt(r2.r).slice(0, 80));
  const r3 = await load(Array.from({ length: 30001 }, (_, i) => `c${i}`).join(',') + '\n' + Array(30001).fill(1).join(','), 'sec cols');
  check('30,001 columns are refused with the column limit', r3.r.isError && /columns; the limit is 30000/.test(txt(r3.r)), txt(r3.r).slice(0, 200));
  const r3b = await load(Array.from({ length: 20000 }, (_, i) => `c${i}`).join(',') + '\n' + Array(20000).fill(1).join(','), 'sec cols wide');
  check('20,000 columns load, and the summary names the first columns and counts the rest', !r3b.r.isError && sc(r3b.r).columns_total === 20000 && sc(r3b.r).columns?.length === 2500 && Buffer.byteLength(JSON.stringify(r3b.r)) < 400000 && /more continuous \(the last is c19999\)/.test(txt(r3b.r)) && txt(r3b.r).length < 6000, `${txt(r3b.r).length} characters`);
  const r4 = await load(Array.from({ length: 2000 }, (_, i) => `c${i}`).join(',') + '\n' + Array(2000).fill(1).join(','), 'sec 2000');
  check('a 2,000-column table loads', !r4.r.isError && sc(r4.r).columns?.length === 2000, txt(r4.r).slice(0, 80));
  const r5 = await call('load_table', { content: 'a\n' + '1'.repeat(5 * 1024 * 1024 + 10), name: 'too big' });
  check('content over 5 MB is refused', r5.isError && /5242880|too_big|exceeds|5 MB|Too big|too long/i.test(txt(r5)), txt(r5).slice(0, 140));
  const big = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_datasets', arguments: { pad: 'x'.repeat(7 * 1024 * 1024) } } }) });
  check('a request body over 6 MB is refused by the HTTP layer (413)', big.status === 413, `HTTP ${big.status}`);
  const r6 = await load('[{"a":1},null,{"a":2}]', 'sec nonobject');
  check('a JSON array with a non-object item is refused with the item number', r6.r.isError && /item 2 is not an object/.test(txt(r6.r)), txt(r6.r));
  const r7 = await load('{"columns":[null,"b"],"rows":[[1,2]]}', 'sec nullcol');
  check('a JSON table with a null column entry loads with a placeholder name or is refused, never a stack trace', /Column 1|failed/.test(txt(r7.r)) && !/Cannot read|TypeError|undefined/.test(txt(r7.r)), txt(r7.r).slice(0, 120));

  // CSV and workspace files
  const inj = await load('label,v\n\'=1+1,1\n\'+SUM(A1),2\n\'-2+3,3\n\'@x,4\n\'plain,5\n=1+1,6', 'sec formula cells');
  const lv = await call('column_info', { dataset: inj.id, column: 'label' });
  const levels = (txt(lv).match(/levels?: (.*?)\.? ?(?:Suggested|$)/s)?.[1] ?? txt(lv));
  check('a text cell marked with a leading apostrophe before = + - @ is read back without the marker; other apostrophes stay', /=1\+1/.test(levels) && !/'=1\+1/.test(levels) && /'plain/.test(levels) && !/'\+SUM/.test(levels) && !/'@x/.test(levels), levels.slice(0, 200));
  const ws = JSON.stringify({ format: 'stemleaf/workspace', columns: [{ name: 'a', type: 'continuous' }, 'b'], rows: [[1, 'x'], [2, 'y'], [3, 'z']], states: JSON.parse('{"excluded":[0],"colors":{"__proto__":"#ff0000","1":"#00ff00","constructor":"#000000"},"markers":{"__proto__":"circle"},"__proto__":{"polluted":1}}'), subsets: JSON.parse('{"__proto__":[0,1],"ok":[1,2]}'), views: [JSON.parse('{"tool":"distribution","spec":{"__proto__":{"polluted":2}}}')] });
  const wr = await load(ws, 'sec workspace');
  check('a workspace file with __proto__ keys in states, colors, markers, subsets and views loads and keeps the valid parts', !wr.r.isError && sc(wr.r).states?.excluded === 1 && Object.keys(sc(wr.r).subsets ?? {}).join() === 'ok', txt(wr.r).slice(0, 200));
  const polluted = parseTable(ws);
  check('and parsing it does not pollute Object.prototype or the subsets object', ({}).polluted === undefined && Object.getPrototypeOf(polluted.subsets) === Object.prototype && !Object.hasOwn(polluted.subsets, '__proto__') && !Object.hasOwn(polluted.states.colors, '__proto__'));
  const wsBad = await load(JSON.stringify({ format: 'stemleaf/workspace', columns: ['a', '__proto__'], rows: [[1, 2]] }), 'sec ws proto col');
  check('a workspace column named __proto__ is refused', wsBad.r.isError && /__proto__/.test(txt(wsBad.r)));
  const rowsNotArrays = await load('{"columns":["a","b"],"rows":[null,[1,2]]}', 'sec null row');
  check('a JSON table with a null row loads with missing values or is refused, never a stack trace', !/Cannot read|TypeError/.test(txt(rowsNotArrays.r)), txt(rowsNotArrays.r).slice(0, 120));

  const exp = await call('export_table', { dataset: inj.id, format: 'csv', filename: '../../..\\windows\\evil<>:"|?*.csv', save: false });
  const fn = sc(exp).files?.[0]?.name ?? '';
  check('export_table turns a path-like file name into a plain file name', !!fn && !/[\\/:*?"<>|]/.test(fn) && !fn.includes('..\\') && !fn.includes('../'), fn);
}

// Memory budgets: a separate copy of the dataset store with small limits, so the eviction rules can be seen at function level.
{
  const keep = { t: process.env.STEMLEAF_MAX_TABLES, o: process.env.STEMLEAF_MAX_OWNER_CELLS, g: process.env.STEMLEAF_MAX_TOTAL_CELLS };
  process.env.STEMLEAF_MAX_TABLES = '10'; process.env.STEMLEAF_MAX_OWNER_CELLS = '20'; process.env.STEMLEAF_MAX_TOTAL_CELLS = '30';
  const S = await import('./lib/datasets.mjs?budgets'); const S2 = await import('./lib/datasets.mjs?budgets-total');
  for (const [k, v] of [['STEMLEAF_MAX_TABLES', keep.t], ['STEMLEAF_MAX_OWNER_CELLS', keep.o], ['STEMLEAF_MAX_TOTAL_CELLS', keep.g]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  const csv = (rows) => 'a,b\n' + Array.from({ length: rows }, (_, i) => `${i},${i}`).join('\n'); // rows x 2 cells
  S.createDataset(csv(6), 'm1', 'A'); S.createDataset(csv(3), 's1', 'A');
  check('per-user cell budget: two tables of 12 and 6 cells fit in 20', S.listDatasets('A').length === 2);
  S.createDataset(csv(3), 's2', 'A');
  check('per-user cell budget: a third table (6 cells, 24 in all) drops the oldest of that user, not the newest', S.listDatasets('A').map((d) => d.name).join() === 's1,s2', S.listDatasets('A').map((d) => d.name).join());
  S2.createDataset(csv(6), 'a1', 'A'); S2.createDataset(csv(6), 'b1', 'B');
  S2.createDataset(csv(6), 'c1', 'C');
  const left = ['A', 'B', 'C'].flatMap((o) => S2.listDatasets(o).map((d) => d.name));
  check('total cell budget: when everyone together would hold over 30 cells the oldest table of anyone is dropped first, and the new one is kept', left.join() === 'b1,c1', left.join());
  let refused = false; try { S2.createFromColumns(['a'], { a: Array.from({ length: 21 }, (_, i) => i) }, 'too big for one user', 'D'); } catch { refused = true; }
  check('a derived table over the per-user budget still goes in (it drops the user\'s older tables) but never over the per-table cell limit', !refused && S2.listDatasets('D').length === 1);
  let capped = false; try { S2.createFromColumns(['a'], { a: Array.from({ length: LIMITS.MAX_ROWS + 1 }, (_, i) => i) }, 'rows', 'D'); } catch (e) { capped = /rows/.test(e.message); }
  check('createFromColumns refuses more rows than the table limit', capped);
  // Least recently used goes first, and the user is told (2026-11-12): a table still in use survives newer ones.
  process.env.STEMLEAF_MAX_TABLES = '10';
  const S3 = await import('./lib/datasets.mjs?budgets-lru');
  if (keep.t === undefined) delete process.env.STEMLEAF_MAX_TABLES; else process.env.STEMLEAF_MAX_TABLES = keep.t;
  const one = 'a\n1';
  const first = S3.createDataset(one, 'main', 'L'); S3.takeNotice('L');
  for (let i = 2; i <= 8; i++) S3.createDataset(one, 't' + i, 'L');
  check('no note while the share is under 90% full', S3.takeNotice('L') === null);
  const second = S3.listDatasets('L')[1];
  S3.createDataset(one, 't9', 'L');
  const warn = S3.takeNotice('L');
  check('at 9 of 10 tables the result warns and names the table that would go next', /Nearly full: 9 of 10 tables/.test(warn || '') && (warn || '').includes(`${first.id} "main"`), warn || 'no note');
  check('the note is said once', S3.takeNotice('L') === null);
  S3.getDataset(first.id, 'L'); // the user goes back to the first table
  S3.createDataset(one, 't10', 'L'); S3.takeNotice('L');
  S3.createDataset(one, 't11', 'L');
  const note = S3.takeNotice('L'); const names = S3.listDatasets('L').map((d) => d.name);
  check('the 11th table drops the table unused the longest, not the first one loaded (it was just used)', names.length === 10 && names.includes('main') && !names.includes('t2'), names.join());
  check('the result that caused the drop says which table went', /dropped the table/.test(note || '') && (note || '').includes(`${second.id} "t2"`), note || 'no note');
  let gone = ''; try { S3.getDataset(second.id, 'L'); } catch (e) { gone = e.message; }
  check('asking for a dropped table says it was dropped and why, not only that it is missing', /not loaded any more/.test(gone) && /"t2"/.test(gone) && /10 tables per user/.test(gone), gone);
  let other = ''; try { S3.getDataset(second.id, 'someone else'); } catch (e) { other = e.message; }
  check('another user asking for that id learns nothing about it', !/t2|dropped/.test(other) && /not loaded/.test(other), other);
  // Limits from the memory available (2026-11-12): nothing set means a budget of half of what the process can use.
  const kc = { o: process.env.STEMLEAF_MAX_OWNER_CELLS, g: process.env.STEMLEAF_MAX_TOTAL_CELLS, m: process.env.STEMLEAF_MEMORY_MB };
  delete process.env.STEMLEAF_MAX_OWNER_CELLS; delete process.env.STEMLEAF_MAX_TOTAL_CELLS; delete process.env.STEMLEAF_MEMORY_MB;
  const S4 = await import('./lib/datasets.mjs?budgets-auto');
  process.env.STEMLEAF_MEMORY_MB = '1';
  const S5 = await import('./lib/datasets.mjs?budgets-1mb');
  for (const [k, v] of [['STEMLEAF_MAX_OWNER_CELLS', kc.o], ['STEMLEAF_MAX_TOTAL_CELLS', kc.g], ['STEMLEAF_MEMORY_MB', kc.m]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  const L4 = S4.storeLimits();
  check('with nothing set the budget is half of the memory the process can use, and there is no cell limit', L4.max_total_mb > 0 && Math.abs(L4.max_total_mb - L4.memory_ceiling_mb / 2) <= 1 && L4.max_owner_cells === null && L4.max_total_cells === null, JSON.stringify(L4));
  check('a single-user server gives the one user the whole budget and 1000 tables (unless set)', L4.max_owner_mb === L4.max_total_mb && (keep.t !== undefined || L4.max_tables === 1000), JSON.stringify(L4));
  const L4s = S4.configureStore({ shared: true });
  check('a server where users sign in gives one user half the budget', Math.abs(L4s.max_owner_mb - L4s.max_total_mb / 2) <= 1 && L4s.shared === true, JSON.stringify(L4s));
  S4.configureStore({ shared: false });
  // 1 MB budget: 40,000 number cells with nothing missing take 320 KB, the same cells with missing values 960 KB.
  const numCsv = (rows, miss) => 'a,b\n' + Array.from({ length: rows }, (_, i) => `${miss && i % 7 === 0 ? '' : i},${miss && i % 5 === 0 ? '' : i * 2}`).join('\n');
  S5.createDataset(numCsv(20000, false), 'n1', 'M'); S5.createDataset(numCsv(20000, false), 'n2', 'M'); S5.createDataset(numCsv(20000, false), 'n3', 'M');
  check('memory budget: three clean number tables (960 KB estimated) fit in 1 MB', S5.listDatasets('M').length === 3 && S5.storeStatus('M').bytes === 960000, JSON.stringify(S5.storeStatus('M')));
  S5.takeNotice('M');
  S5.createDataset(numCsv(20000, true), 'gaps', 'M');
  const mnote = S5.takeNotice('M'); const mleft = S5.listDatasets('M').map((d) => d.name).join();
  check('memory budget: a table with missing values costs three times as much and drops the least recently used tables to fit', mleft === 'gaps' || mleft === 'n3,gaps', mleft);
  check('the note gives memory as the reason', /of this server's memory/.test(mnote || ''), mnote || 'no note');
  check('storeStatus reports the share and the next table to go', (() => { const s = S3.storeStatus('L'); return s.tables === 10 && s.max_tables === 10 && s.next_to_drop && s.next_to_drop.name === 't3'; })(), JSON.stringify(S3.storeStatus('L')));
}

// ================================================================================================================ 4. renaming rewrites formulas
console.log('--- 4. renaming a column rewrites the formulas that use it');
{
  const { id: t } = await load(csvOf(['a', 'b', 'a.b'], [[1, 2, 5], [3, 4, 6], [5, 6, 7]]), 'sec rename');
  await call('add_column', { dataset: t, name: 'c', formula: 'a + [b] * 2' });
  await call('add_column', { dataset: t, name: 'd', formula: 'concat("a", a, \'a\')' });
  await call('add_column', { dataset: t, name: 'e', formula: 'log(a) + col_mean(a) + [a.b]' });
  const before = (await call('export_table', { dataset: t, format: 'csv', save: false })).structuredContent.files[0].text;
  const ren = await call('column_info', { dataset: t, column: 'a', rename: 'new name' });
  const cols = Object.fromEntries((sc(ren).columns ?? []).map((c) => [c.name, c.formula]));
  check('rename rewrites bare and bracketed references, not text literals or other columns', cols.c === '[new name] + [b] * 2' && cols.d === 'concat("a", [new name], \'a\')' && cols.e === 'log([new name]) + col_mean([new name]) + [a.b]', JSON.stringify(cols));
  check('and says which formulas it rewrote', /Rewrote the formula of 'c', 'd', 'e'/.test(txt(ren)), txt(ren).slice(0, 200));
  const re = await call('add_column', { dataset: t, name: 'c', formula: cols.c, replace: true });
  const again = (await call('export_table', { dataset: t, format: 'csv', save: false })).structuredContent.files[0].text;
  const cIdx = (s) => { const ls = s.trim().split(/\r?\n/); const h = ls[0].split(','); return ls.slice(1).map((l) => l.split(',')[h.indexOf('c')]).join('|'); };
  check('the rewritten formula still gives the same values', !re.isError && cIdx(before) === cIdx(again), `${cIdx(before)} vs ${cIdx(again)}`);
  const ren2 = await call('column_info', { dataset: t, column: 'b', rename: 'x]y' });
  const c2 = Object.fromEntries((sc(ren2).columns ?? []).map((c) => [c.name, c.formula]));
  check('a new name with a closing bracket is written in brackets with the bracket doubled', c2.c === '[new name] + [x]]y] * 2', c2.c);
  const ren3 = await call('column_info', { dataset: t, column: 'a.b', rename: 'dotted' });
  check('a column named a.b is renamed in the formulas that use it', Object.fromEntries((sc(ren3).columns ?? []).map((c) => [c.name, c.formula])).e === 'log([new name]) + col_mean([new name]) + dotted');
  const del = await call('column_info', { dataset: t, column: 'new name', delete: true });
  check('delete names the formula columns that used the column (tokenizer, not a pattern built from the name)', /Formula column\(s\) c, d, e/.test(txt(del)), txt(del).slice(0, 200));
  const evilName = '(a+b)*.?[x]\\^$|';
  const { id: t2 } = await load(csvOf([evilName, 'z'], [[1, 2], [3, 4]]), 'sec regex name');
  await call('add_column', { dataset: t2, name: 'w', formula: `[${evilName.replace(/\]/g, ']]')}] + z` });
  const del2 = await call('column_info', { dataset: t2, column: evilName, delete: true });
  check('a column name full of regular-expression characters can be deleted and its dependents found', !del2.isError && /Formula column\(s\) w/.test(txt(del2)), txt(del2).slice(0, 160));
}

// ================================================================================================================ 5. owners (in this process)
console.log('--- 5. per-user isolation: two owners, every tool');
{
  const srv = buildServer(); const tools = srv._registeredTools;
  const as = (sub) => ({ authInfo: { extra: { sub } } });
  const A = as('alice'), B = as('bob'); const MARK = 'SECRET_ALICE_MARKER';
  const run = async (name, args, extra) => { try { return await tools[name].handler(args, extra); } catch (e) { return { isError: true, content: [{ type: 'text', text: `threw: ${e.message}` }] }; } };
  const jr = (r) => JSON.stringify(r);
  const loaded = await run('load_table', { content: csvOf([`${MARK}_x`, `${MARK}_g`], Array.from({ length: 20 }, (_, i) => [i * 1.5 + (i % 3), `${MARK}_${i % 2}`])), name: `${MARK} table` }, A);
  const idA = loaded.structuredContent.id;
  const sorted = await run('sort', { dataset: idA, by: [`${MARK}_x`] }, A); const idA2 = sorted.structuredContent?.id;
  await run('distribution', { dataset: idA, columns: [`${MARK}_x`] }, A);
  // A also owns a gene-set collection. The probe below passes its id, because list_gene_sets without a collection answers with the caller's own (empty) list, which is correct and not a refusal.
  const gsA = (await run('load_gene_sets', { content: `${MARK}_SET\td\t${MARK}_g1\t${MARK}_g2\n`, name: `${MARK} sets` }, A)).structuredContent?.id;
  const own = await run('list_datasets', {}, A);
  check('owner A sees the table it loaded and the one it derived', !!idA && !!idA2 && jr(own).includes(MARK) && own.structuredContent.datasets.length >= 2);
  const loadedB = await run('load_table', { content: 'u,v\n1,2\n3,4\n5,6', name: 'bob table' }, B); const idB = loadedB.structuredContent.id;
  const listB = await run('list_datasets', {}, B);
  check('owner B lists only its own table', listB.structuredContent.datasets.length === 1 && listB.structuredContent.datasets[0].id === idB && !jr(listB).includes(MARK), jr(listB).slice(0, 160));
  let probed = 0;
  for (const name of Object.keys(tools)) {
    for (const ds of [idA, idA2]) {
      const args = { dataset: ds, collection: gsA, right: ds, datasets: [idB, ds], from_history: ds, id: ds, y: 'x', x: 'g', columns: ['x', 'g'], column: 'x', by: 'g', split: 'x', name: 'probe', filename: 'probe', html: true,
        sections: [{ heading: 'p', tool: 'distribution', dataset: ds, arguments: { columns: ['x'] } }, { tool: 'fit_y_by_x', dataset: ds }], title: 'probe', subset: 'none', filter: [{ column: 'x', min: 0 }] };
      const r = await run(name, args, B); probed++;
      const leaked = jr(r).includes(MARK);
      const refused = r.isError === true || (name === 'journal' && (r.structuredContent?.sections ?? []).every((s) => s.ok === false || s.tool == null));
      if (leaked || !(refused || name === 'list_datasets')) check(`owner B cannot use ${name} on owner A's table ${ds}`, false, jr(r).slice(0, 200));
    }
  }
  const gsListB = await run('list_gene_sets', {}, B);
  check('owner B lists no gene-set collection of owner A, and A\'s collection by id is not found for B', !!gsA && !jr(gsListB).includes(MARK) && (gsListB.structuredContent?.collections ?? []).length === 0, jr(gsListB).slice(0, 200));
  check(`every one of the ${Object.keys(tools).length} registered tools refuses owner B on owner A's tables (${probed} calls) and leaks nothing`, true);
  const hist = await run('history', { dataset: idA }, B), jh = await run('journal', { title: 't', from_history: idA }, B), ex = await run('export_table', { dataset: idA, save: false }, B);
  check('history, journal(from_history) and export_table say the table is not loaded', [hist, jh, ex].every((r) => r.isError && /not loaded/.test(jr(r)) && !jr(r).includes(MARK)));
  const join = await run('join', { dataset: idB, right: idA, by: 'u' }, B), cat = await run('concatenate', { datasets: [idB, idA] }, B);
  check('join and concatenate refuse a table of another owner on either side', join.isError && cat.isError && /not loaded/.test(jr(join) + jr(cat)));
  const aStill = await run('history', { dataset: idA }, A), aJ = await run('journal', { title: 't', from_history: idA }, A);
  check('owner A still can use all of it (the refusals above are about the owner, not a broken table)', !aStill.isError && !aJ.isError && jr(aJ).includes('distribution'));
  const row = await run('row_states', { dataset: idA, excluded: { rows: [0] } }, B);
  check('owner B cannot change the row states of A\'s table', row.isError && /not loaded/.test(jr(row)), jr(row).slice(0, 100));
  const seenByA = await run('row_states', { dataset: idA }, A);
  check('and A\'s table is unchanged by the attempt', seenByA.structuredContent.counts.excluded === 0, jr(seenByA.structuredContent.counts));
}

// ================================================================================================================ 6/7. HTML we emit
console.log('--- 6. HTML we emit: names and values that look like markup, script ends, comments, CDATA ends, U+2028');
const EVIL = {
  n1: '</script><img src=x onerror="window.__pwned=1">', n2: 'a"b\'c<!--x]]>', n3: 'z\u2028<b>bold</b>\u2029&amp;',
  g: '<svg onload=window.__pwned=7>grp', l1: '</script><svg onload=window.__pwned=2>', l2: '"><img src=x onerror=window.__pwned=3>', l3: ']]><!-- <script>window.__pwned=4</script>',
  title: '</script><img src=x onerror=window.__pwned=5> <!-- title', table: '<b onclick=window.__pwned=6>table</b></script>',
};
const evilCsv = csvOf([EVIL.n1, EVIL.n2, EVIL.n3, EVIL.g], Array.from({ length: 30 }, (_, i) => [(i * 1.3) + (i % 7), Math.sin(i) * 5 + i, (i * i) % 11 + 0.25 * (i % 3), [EVIL.l1, EVIL.l2, EVIL.l3][i % 3]]));
const hostile = await load(evilCsv, EVIL.table);
check('a table whose column names, level names and table name look like markup loads', !!hostile.id, txt(hostile.r).slice(0, 100));
const scriptBodies = (doc) => [...doc.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
const docChecks = (label, doc) => {
  const bodies = scriptBodies(doc);
  check(`${label}: no script body contains a script end, an HTML comment start or a raw U+2028/U+2029`, bodies.length >= 1 && bodies.every((b) => !/<\/script/i.test(b) && !/<!--/.test(b) && !/[\u2028\u2029]/.test(b)), `${bodies.length} scripts`);
  check(`${label}: no injected element in the markup outside scripts`, !/<img src=x/i.test(doc.replace(/<script\b[\s\S]*?<\/script>/g, '')) && !/<svg onload/i.test(doc.replace(/<script\b[\s\S]*?<\/script>/g, '')) && !/<b onclick/i.test(doc.replace(/<script\b[\s\S]*?<\/script>/g, '')));
};

const calls = [
  ['distribution', { columns: [EVIL.n1, EVIL.g] }], ['fit_y_by_x', { y: EVIL.n1, x: EVIL.n2 }], ['fit_y_by_x', { y: EVIL.n1, x: EVIL.g }], ['data_table', {}],
  ['graph_builder', { x: EVIL.n2, y: EVIL.n1, overlay: EVIL.g }], ['multivariate', { columns: [EVIL.n1, EVIL.n2, EVIL.n3] }], ['variability', { y: EVIL.n1, x: [EVIL.g] }],
];
const docs = [];
for (const [tool, args] of calls) {
  const r = await call(tool, { dataset: hostile.id, filename: `<evil>${tool}`, html: true, ...args });
  const doc = txt(r);
  const ok = !r.isError && doc.startsWith('<!DOCTYPE html>');
  check(`${tool} html=true on the hostile table returns a document`, ok, ok ? `${(doc.length / 1024).toFixed(0)} KB` : doc.slice(0, 200));
  if (ok) { docs.push({ label: `${tool} (${Object.values(args).flat().length} args)`, doc }); docChecks(`${tool} document`, doc); }
}
const jour = await call('journal', { title: EVIL.title, author: EVIL.title, sections: [
  { heading: EVIL.title, text: `${EVIL.title}\n\n- ${EVIL.n1}\n- **${EVIL.l2}**\n\n1. ${EVIL.l3}\n2. \`${EVIL.n2}\` ${EVIL.n3}` },
  { heading: EVIL.n1, tool: 'distribution', dataset: hostile.id, arguments: { columns: [EVIL.n1, EVIL.g] } },
  { heading: EVIL.l1, tool: 'fit_y_by_x', arguments: { y: EVIL.n1, x: EVIL.g } },
  { heading: 'bad column', tool: 'distribution', arguments: { columns: [EVIL.l2] } },
  { heading: EVIL.l2, tool: `</script><x>`, dataset: hostile.id },
] });
const jdoc = txt(jour);
check('journal on the hostile table returns a document', !jour.isError && jdoc.startsWith('<!DOCTYPE html>') && sc(jour)._html === true, jdoc.slice(0, 200));
docChecks('journal document', jdoc);
check('journal: the section error for an unknown tool with a markup name is escaped in the markup', !jdoc.includes('<x>') && /Unknown tool &quot;&lt;\/script&gt;&lt;x&gt;&quot;/.test(jdoc), '');
check('journal: the provenance row shows the table name as escaped text', jdoc.includes('&lt;b onclick=window.__pwned=6&gt;table&lt;/b&gt;&lt;/script&gt;'), '');
check('journal: the title element and the byline are escaped', /<title>&lt;\/script&gt;&lt;img src=x onerror=window\.__pwned=5&gt; &lt;!-- title<\/title>/.test(jdoc));
check('journal: the table of contents entries are escaped', !/<li><a href="#sec-\d+">[^<]*<(img|svg|b|x)\b/i.test(jdoc));
check('journal: the data block is JSON with every "<" escaped, so it parses back to the exact names', (() => { const m = jdoc.match(/<script type="application\/json" id="jr-data">([\s\S]*?)<\/script>/); if (!m) return false; const d = JSON.parse(m[1]); return !m[1].includes('<') && Object.values(d.tables)[0].names.includes(EVIL.n1) && Object.values(d.tables)[0].names.includes(EVIL.n3); })());

// narrative: function level, no server
const narr = renderNarrative(`${EVIL.title}\n\n- ${EVIL.n1} **bold** *it*\n- \`${EVIL.n2}\`\n\n1. ${EVIL.l2}\n\n<a href="javascript:alert(1)">x</a> [link](javascript:alert(2)) ![i](x) ${EVIL.n3}`);
const withoutOwnTags = narr.replace(/<\/?(p|ul|ol|li|strong|em|code|br)>/g, '');
check('narrative: after removing the tags the renderer itself writes, no "<" or raw quote-attribute breakout is left', !withoutOwnTags.includes('<') && !/<a |<img|<svg|javascript:alert\(1\)">/.test(narr) && narr.includes('&lt;/script&gt;'), narr.slice(0, 200));
check('narrative: links and images are not turned into elements', !/<a\b|<img\b/.test(narr));

// browser
let playwright = null;
const bases = [import.meta.url, pathToFileURL(join(process.cwd(), 'x.mjs')).href];
if (process.env.PLAYWRIGHT_MODULE) bases.push(pathToFileURL(join(process.env.PLAYWRIGHT_MODULE, 'x.mjs')).href);
try { bases.push(pathToFileURL(join(execSync('npm root -g', { encoding: 'utf8' }).trim(), 'x.mjs')).href); } catch { /* no npm */ }
for (const name of ['playwright', 'playwright-core']) { for (const b of bases) { try { playwright = createRequire(b)(name); break; } catch { /* next */ } } if (playwright) break; }
if (!playwright) console.log('NOTE  playwright not found: the browser part (documents opened in Chromium) is skipped');
else {
  console.log('--- 7. the same documents opened in Chromium');
  const dir = mkdtempSync(join(tmpdir(), 'stemleaf-security-'));
  const browser = await playwright.chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM || undefined });
  /** Opens a document and returns what an injection would leave behind: window.__pwned in any frame, any on* attribute, dialogs, and the visible text. */
  async function inspect(label, doc, { frames = 0 } = {}) {
    const file = join(dir, `${label.replace(/\W+/g, '_')}.html`); writeFileSync(file, doc);
    const page = await browser.newPage({ viewport: { width: 1100, height: 800 } });
    const dialogs = []; page.on('dialog', async (d) => { dialogs.push(d.message()); await d.dismiss(); });
    await page.goto(pathToFileURL(file).href);
    try {
      if (frames) await page.waitForFunction((n) => [...document.querySelectorAll('iframe.jr-frame')].filter((f) => { try { const r = f.contentDocument?.getElementById('root'); return r && r.children.length > 0; } catch { return false; } }).length >= n, frames, { timeout: 30000 });
      else await page.waitForFunction(() => { const r = document.getElementById('root'); return !!r && r.children.length > 0; }, null, { timeout: 20000 });
    } catch { /* inspected anyway; the render check below reports it */ }
    await page.waitForTimeout(800);
    const found = [];
    let text = '';
    for (const f of page.frames()) {
      const r = await f.evaluate(() => ({ pwned: window.__pwned ?? null, on: [...document.querySelectorAll('*')].filter((e) => [...e.attributes].some((a) => /^on/i.test(a.name))).map((e) => e.tagName), injected: document.querySelectorAll('img[src="x"], svg[onload], b[onclick], x').length, text: document.body ? document.body.innerText : '' })).catch(() => null);
      if (!r) continue;
      if (r.pwned != null) found.push(`window.__pwned=${r.pwned}`);
      if (r.on.length) found.push(`on* attribute on ${r.on.join(',')}`);
      if (r.injected) found.push(`${r.injected} injected element(s)`);
      text += '\n' + r.text;
    }
    await page.close();
    return { problems: [...found, ...dialogs.map((d) => `dialog: ${d}`)], text };
  }
  for (const d of docs) {
    const r = await inspect(d.label, d.doc);
    check(`${d.label}: opened in Chromium, nothing runs and nothing is injected`, r.problems.length === 0, r.problems.join('; '));
    check(`${d.label}: the hostile names are visible as plain text (the page really drew them)`, /<\/script><img src=x onerror=/.test(r.text) || /a"b'c<!--x\]\]>/.test(r.text) || /<svg onload=window\.__pwned=2>/.test(r.text), r.text.slice(0, 120).replace(/\n/g, ' '));
  }
  const rj = await inspect('journal', jdoc, { frames: 2 });
  check('journal: opened in Chromium, nothing runs and nothing is injected (title, headings, narrative, tiles)', rj.problems.length === 0, rj.problems.join('; '));
  check('journal: the title and the hostile column names are visible as plain text', rj.text.includes(EVIL.title) && rj.text.includes(EVIL.n1) && rj.text.includes(EVIL.n3.replace(/[\u2028\u2029]/g, '')) || rj.text.includes('window.__pwned=5'), rj.text.slice(0, 160).replace(/\n/g, ' '));
  // Canaries: the same checks must catch a document whose escaping is broken, or they prove nothing.
  const broken = jdoc.replace(/\\u003c/g, '<');
  const rb = await inspect('journal_broken', broken, { frames: 0 });
  check('canary: the journal with its "<" escaping removed from the data block is caught (a script runs or an element is injected)', rb.problems.length > 0, rb.problems.join('; ') || 'not detected');
  const tileDoc = docs.find((d) => d.label.startsWith('distribution')).doc;
  const brokenTile = tileDoc.replace(/\\u003c/g, '<');
  const rbt = await inspect('tile_broken', brokenTile);
  check('canary: a tile document with its "<" escaping removed is caught', rbt.problems.length > 0, rbt.problems.join('; ') || 'not detected');
  const brokenNarr = jdoc.replace(/<h2>&lt;\/script&gt;&lt;img src=x onerror=window\.__pwned=5&gt;/, '<h2></script><img src=x onerror=window.__pwned=5>');
  const rbn = await inspect('journal_narr_broken', brokenNarr, { frames: 0 });
  check('canary: the journal with the heading text unescaped is caught', rbn.problems.length > 0, rbn.problems.join('; ') || 'not detected');
  await browser.close();
  rmSync(dir, { recursive: true, force: true });
}

console.log(`\n${total - failures} of ${total} checks passed${failures ? `, ${failures} FAILED` : ''}`);
process.exit(failures ? 1 : 0);
