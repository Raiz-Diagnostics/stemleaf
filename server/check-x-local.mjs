// Local mode end to end: a server started the way Claude Desktop starts it (node server.mjs --stdio), spoken to over stdin/stdout.
// Covers what only local mode has: load_table from a file path (CSV, gzip, Excel, SAS/SPSS/Stata when the R package haven is there),
// autosave of tables that hold work, and restore_session after the server was closed and started again.
//   node check-x-local.mjs          (the URL verify.mjs passes is ignored: this script starts its own two servers)
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { readXlsx } from './lib/xlsx.mjs';

const here = dirname(fileURLToPath(import.meta.url));
let failures = 0, n = 0;
function check(label, ok, detail = '') { n++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? '  (' + String(detail).slice(0, 300) + ')' : ''}`); if (!ok) failures++; }
const work = mkdtempSync(join(tmpdir(), 'stemleaf-local-')); const autosaveDir = join(work, 'autosave');

/** A stdio server and a call function; close() ends it the way closing Claude Desktop does (stdin closes, then the process is killed). */
function start() {
  const child = spawn(process.execPath, ['server.mjs', '--stdio'], { cwd: here, env: { ...process.env, STEMLEAF_AUTOSAVE_DIR: autosaveDir, STEMLEAF_AUTOSAVE_DELAY_MS: '200' }, stdio: ['pipe', 'pipe', 'pipe'] });
  let buf = '', id = 0; const waiting = new Map(); let log = '';
  child.stderr.on('data', (d) => { log += d; });
  child.stdout.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (!line) continue; try { const m = JSON.parse(line); if (m.id != null && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); } } catch { /* not protocol */ } } });
  const rpc = (method, params) => new Promise((resolve, reject) => { const my = ++id; const t = setTimeout(() => { waiting.delete(my); reject(new Error(`${method} timed out; server log: ${log.slice(-400)}`)); }, 120000); waiting.set(my, (m) => { clearTimeout(t); m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result); }); child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: my, method, params }) + '\n'); });
  const ready = rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'check-x-local', version: '1' } }).then(() => { child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n'); });
  return {
    ready, call: (name, args) => rpc('tools/call', { name, arguments: args }), log: () => log,
    endInput: () => child.stdin.end(), alive: () => child.exitCode === null && child.signalCode === null, exited: new Promise((resolve) => child.once('exit', resolve)),
    close: (hard) => new Promise((resolve) => { child.once('exit', resolve); if (hard) child.kill('SIGKILL'); else { child.stdin.end(); setTimeout(() => child.kill(), 3000).unref(); } }),
  };
}
const txt = (r) => (r?.content ?? []).map((c) => c.text).join('\n'); const sc = (r) => r?.structuredContent ?? {};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

try {
  // ---- the Excel reader by itself
  const demo = join(here, 'testdata', 'import_demo.xlsx');
  const x = readXlsx(readFileSync(demo));
  check('xlsx: the first sheet with cells is read, header from row 1', x.sheet === 'Assay' && x.header.join() === 'sample,group,conc,signal,run date,passed,note,ratio' && x.rows.length === 4, JSON.stringify(x.header));
  check('xlsx: numbers stay numbers, an empty cell is missing, text keeps its characters', x.rows[0][2] === 0.5 && x.rows[0][3] === 101.25 && x.rows[2][3] === null && x.rows[0][6] === 'a & b <ok>' && x.rows[2][6] === 'café', JSON.stringify(x.rows[0]));
  check('xlsx: a date cell is ISO text, with the time when it has one', x.rows[0][4] === '2026-03-01' && x.rows[2][4] === '2026-03-03 14:30:00', `${x.rows[0][4]} | ${x.rows[2][4]}`);
  check('xlsx: true/false cells are read', x.rows[0][5] === true && x.rows[2][5] === false);
  check('xlsx: a formula with no saved value is missing, and the notes say so', x.rows[0][7] === null && x.notes.some((s) => /no calculated value/.test(s)), x.notes.join(' | '));
  check('xlsx: another sheet by name (any case) or by number', readXlsx(readFileSync(demo), { sheet: 'plate 2' }).rows.length === 2 && readXlsx(readFileSync(demo), { sheet: 2 }).header.join() === 'well,od');
  let e1 = ''; try { readXlsx(readFileSync(demo), { sheet: 'Nope' }); } catch (e) { e1 = e.message; }
  check('xlsx: an unknown sheet names the sheets there are', /Assay, Plate 2, Empty/.test(e1), e1);
  let e2 = ''; try { readXlsx(Buffer.from('a,b\n1,2\n' + ' '.repeat(40))); } catch (e) { e2 = e.message; }
  check('xlsx: a file that is not a workbook is refused in plain words', /not an \.xlsx file/.test(e2), e2);
  let e3 = ''; try { readXlsx(readFileSync(demo), { maxRows: 2 }); } catch (e) { e3 = e.message; }
  check('xlsx: the row limit is enforced', /more than 2 rows/.test(e3), e3);

  // ---- a local server: load by path
  let S = start(); await S.ready;
  const csvPath = join(work, 'plate one.csv'); writeFileSync(csvPath, 'well,group,od\nA1,ctrl,0.11\nA2,ctrl,0.13\nB1,trt,0.52\nB2,trt,0.49\nC1,trt,0.61\n');
  const a = await S.call('load_table', { path: csvPath });
  const dsCsv = sc(a).id;
  check('load_table path: a CSV file loads and is named after the file', !a.isError && sc(a).nrow === 5 && sc(a).name === 'plate one', txt(a));
  const gzPath = join(work, 'counts.tsv.gz'); writeFileSync(gzPath, gzipSync('gene\ts1\ts2\nA\t10\t20\nB\t30\t40\n'));
  const g = await S.call('load_table', { path: gzPath });
  check('load_table path: a gzipped TSV loads, named without .tsv.gz', !g.isError && sc(g).nrow === 2 && sc(g).columns.length === 3 && sc(g).name === 'counts' && /gzip/.test(txt(g)), txt(g));
  const xl = await S.call('load_table', { path: demo });
  check('load_table path: an Excel workbook loads its first sheet and says which and what else there is', !xl.isError && sc(xl).nrow === 4 && sc(xl).columns.length === 8 && /sheet 'Assay'/.test(txt(xl)) && /Plate 2/.test(txt(xl)), txt(xl));
  check('load_table path: Excel numbers are continuous and text nominal', sc(xl).columns.find((c) => c.name === 'conc')?.type === 'continuous' && sc(xl).columns.find((c) => c.name === 'group')?.type === 'nominal');
  const xl2 = await S.call('load_table', { path: demo, sheet: 'Plate 2' });
  check('load_table path: sheet picks another sheet', !xl2.isError && sc(xl2).nrow === 2 && sc(xl2).columns.map((c) => c.name).join() === 'well,od', txt(xl2));
  const noSheet = await S.call('load_table', { path: csvPath, sheet: 'x' });
  check('load_table path: sheet on a file that is not a workbook is refused', noSheet.isError === true && /Excel workbooks only/.test(txt(noSheet)), txt(noSheet));
  const jmpPath = join(work, 't.jmp'); writeFileSync(jmpPath, 'x');
  const jm = await S.call('load_table', { path: jmpPath });
  check('load_table path: a .jmp file is refused with how to export it', jm.isError === true && /Export/.test(txt(jm)), txt(jm));
  const xlsPath = join(work, 'old.xls'); writeFileSync(xlsPath, 'x');
  const xo = await S.call('load_table', { path: xlsPath });
  check('load_table path: an old .xls file is refused with what to do', xo.isError === true && /save it as \.xlsx/.test(txt(xo)), txt(xo));
  const sasPath = join(work, 'bad.sas7bdat'); writeFileSync(sasPath, 'not a sas file');
  const sa = await S.call('load_table', { path: sasPath });
  check('load_table path: a SAS file either asks for the haven package or reports that this file cannot be read', sa.isError === true && (/install\.packages\("haven"\)/.test(txt(sa)) || /could not be read/.test(txt(sa))), txt(sa));

  // ---- autosave
  await sleep(1200);
  const saved0 = existsSync(autosaveDir) ? readdirSync(autosaveDir).filter((f) => f.endsWith('.stemleaf.json')) : [];
  check('autosave: tables loaded from files and not changed are not written again', saved0.length === 0, saved0.join());
  await S.call('row_states', { dataset: dsCsv, excluded: { rows: [0, 1] } });
  await S.call('add_column', { dataset: dsCsv, name: 'od2', formula: 'od * 2' });
  const pasted = await S.call('load_table', { content: 'a,b\n1,2\n3,4\n', name: 'pasted' });
  await sleep(1500);
  const saved1 = readdirSync(autosaveDir).filter((f) => f.endsWith('.stemleaf.json'));
  check('autosave: a changed table and a pasted table are written within seconds', saved1.length === 2 && saved1.some((f) => f.startsWith('plate_one--')) && saved1.some((f) => f.startsWith('pasted--')), saved1.join());
  const lst = await S.call('restore_session', {});
  check('restore_session: lists this session\'s files as already loaded', !lst.isError && sc(lst).autosaves?.length === 2 && sc(lst).autosaves.every((f) => f.this_session) && /already loaded/.test(txt(lst)), txt(lst));
  await S.call('row_states', { dataset: dsCsv, excluded: { rows: [4] } });
  await S.close(true); // killed with no warning 0 ms after the last change: the debounce has not run
  await sleep(300);

  // ---- a new server: what came back
  S = start(); await S.ready;
  const first = await S.call('list_datasets', {});
  check('after a restart nothing is in memory, and the first result says autosaved tables are waiting', (sc(first).datasets ?? []).length === 0 && /autosaved table/.test(txt(first)) && /restore_session/.test(txt(first)), txt(first));
  const lst2 = await S.call('restore_session', {});
  check('restore_session: lists the earlier session\'s tables', sc(lst2).autosaves?.length === 2 && sc(lst2).autosaves.every((f) => !f.this_session), txt(lst2));
  const back = await S.call('restore_session', { all: true });
  const plate = (sc(back).restored ?? []).find((r) => r.name === 'plate one');
  check('restore_session all: both tables come back with new ids', !back.isError && sc(back).restored?.length === 2 && !!plate, txt(back));
  check('the restored table has its excluded rows and its computed column (the change made in the last instant before the kill may be missing)', !!plate && plate.excluded >= 2 && plate.columns === 4, JSON.stringify(plate));
  const info = plate ? await S.call('column_info', { dataset: plate.id, column: 'od2' }) : null;
  check('the computed column kept its formula', !!info && !info.isError && /od \* 2/.test(txt(info)), info ? txt(info) : '');
  const d = plate ? await S.call('distribution', { dataset: plate.id, columns: ['od'] }) : null;
  check('an analysis on the restored table runs and leaves the excluded rows out', !!d && !d.isError && sc(d)._nrow === 5 - plate.excluded, d ? `${sc(d)._nrow}` : '');
  await sleep(1200);
  check('a restored table continues in its own file (no second copy)', readdirSync(autosaveDir).filter((f) => f.endsWith('.stemleaf.json')).length === 2, readdirSync(autosaveDir).join());
  const badName = await S.call('restore_session', { file: '..\\..\\x.stemleaf.json' });
  check('restore_session: a file name with a path is refused', badName.isError === true, txt(badName));
  const rm = await S.call('discard_autosave', { file: sc(lst2).autosaves[0].file });
  check('discard_autosave: removes the named file', !rm.isError && sc(rm).removed === 1 && readdirSync(autosaveDir).filter((f) => f.endsWith('.stemleaf.json')).length === 1, txt(rm));
  await S.close(false);
  check('pasted table id was returned (sanity)', !!sc(pasted).id);

  // ---- two local copies at once (a host may start two, and send a tile's calls to the other one)
  const A = start(); await A.ready; const B = start(); await B.ready;
  const viaB = await B.call('load_table', { content: 'months,status,arm\n3,1,a\n5,0,a\n8,1,b\n9,1,b\n12,0,a\n14,1,b\n', name: 'shared trial' });
  const shared = sc(viaB).id;
  const listA = await A.call('list_datasets', {});
  check('two local copies share one table store: a table loaded through one is listed by the other', !viaB.isError && !!shared && (sc(listA).datasets ?? []).some((d) => d.id === shared && d.name === 'shared trial'), txt(listA).slice(0, 160));
  const tileA = await A.call('distribution', { dataset: shared, columns: ['months'] });
  const tileB = await B.call('distribution', { dataset: shared, columns: ['months'] });
  check('an analysis on the shared table runs from either copy with the same numbers', !tileA.isError && !tileB.isError && sc(tileA)._nrow === 6 && sc(tileB)._nrow === 6 && sc(tileA)._provenance?.table?.sha256 === sc(tileB)._provenance?.table?.sha256, txt(tileA).slice(0, 120));
  const exA = await A.call('row_states', { dataset: shared, excluded: { rows: [0] } });
  const afterB = await B.call('distribution', { dataset: shared, columns: ['months'] });
  check('rows excluded through one copy are excluded for the other', !exA.isError && !afterB.isError && sc(afterB)._nrow === 5, `${sc(afterB)._nrow}`);
  check('both copies name the same version, so the forwarding copy adds no two-versions note', /Stemleaf \d+\.\d+\.\d+/.test(A.log()) && (A.log().match(/Stemleaf \d+\.\d+\.\d+[^\n]*/) || ['a'])[0] === (B.log().match(/Stemleaf \d+\.\d+\.\d+[^\n]*/) || ['b'])[0] && !/two versions of Stemleaf/.test(txt(tileB)) && !/holds the tables is build/.test(B.log()));
  check('the logs say which copy holds the tables', /local share: primary/.test(A.log()) && /local share: secondary/.test(B.log()), (A.log().match(/local share:[^\n]*/) || [''])[0] + ' | ' + (B.log().match(/local share:[^\n]*/) || [''])[0]);
  A.endInput(); await sleep(1500);
  const stillB = await B.call('list_datasets', {});
  check('the copy that holds the tables stays up while another copy still uses them, after its own host has closed', A.alive() && (sc(stillB).datasets ?? []).some((d) => d.id === shared), txt(stillB).slice(0, 120));
  B.endInput();
  const bothGone = await Promise.race([Promise.all([A.exited, B.exited]).then(() => true), sleep(8000).then(() => false)]);
  check('both copies stop once the last host has closed', bothGone);
  if (!bothGone) { await A.close(true).catch(() => {}); await B.close(true).catch(() => {}); }
  // a copy that was forwarding takes over with an empty store when the holder is killed
  const C = start(); await C.ready; const D = start(); await D.ready;
  const viaD = await D.call('load_table', { content: 'x,y\n1,2\n3,4\n', name: 'held by C' });
  await C.close(true); await sleep(800);
  const gone = await D.call('distribution', { dataset: sc(viaD).id, columns: ['x'] });
  const again = await D.call('load_table', { content: 'x,y\n1,2\n3,4\n', name: 'after takeover' });
  check('when the holder is killed, the other copy says the table is not loaded and then works on its own', gone.isError === true && /not loaded|stopped/.test(txt(gone)) && !again.isError && sc(again).nrow === 2 && /now primary/.test(D.log()), txt(gone).slice(0, 160));
  await D.close(false);
  // ---- print_view: a live tile cannot open the print dialog, so the server writes a printable copy (not opened here)
  process.env.STEMLEAF_NO_OPEN = '1';
  const P = start(); await P.ready;
  const pt = await P.call('load_table', { content: 'x,y\n1,2\n2,4.1\n3,5.9\n4,8.2\n5,9.8\n', name: 'print check' });
  const pv = await P.call('print_view', { tool: 'fit_y_by_x', args: { dataset: sc(pt).id, y: 'y', x: 'x' } });
  const pdoc = sc(pv).path && existsSync(sc(pv).path) ? readFileSync(sc(pv).path, 'utf8') : '';
  check('print_view writes a saved HTML view that opens the print dialog itself', !pv.isError && /-print-\d{8}-\d{6}\.html$/.test(sc(pv).path || '') && /^<!doctype html/i.test(pdoc) && pdoc.includes('"print_at_open":true') && sc(pv).opened === false, txt(pv));
  if (sc(pv).path) rmSync(sc(pv).path, { force: true });
  const pn = await P.call('print_view', { tool: 'load_table', args: {} });
  check('print_view refuses a tool that is not a tile', pn.isError === true && /not a tile/.test(txt(pn)), txt(pn));
  await P.close(false);
} catch (e) {
  check('the local checks ran to the end', false, e.stack || e.message);
} finally {
  try { rmSync(work, { recursive: true, force: true }); } catch { /* leave it */ }
}
console.log(`\n${n - failures} of ${n} checks passed`);
process.exit(failures ? 1 : 0);
