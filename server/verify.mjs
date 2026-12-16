// One-command verification of Stemleaf.
//   node verify.mjs                run every suite that exists, in order, against a server it starts itself
//   node verify.mjs --quick        skip the slow suites (R comparison, browser checks, reference runs)
//   node verify.mjs --only check   run only the suites whose name contains that text (repeatable)
//   node verify.mjs --list         list the suites and what would run
//   node verify.mjs --keep-logs    keep the per-suite log folder (its path is printed either way on a failure)
//
// What it does: picks a free port, starts `node server.mjs` there with STEMLEAF_MAX_TABLES=400, waits for /health, runs the
// suites one after another (a failing suite does not stop the run), prints one summary table, stops the server and exits
// non-zero when any suite failed. Suites that do not exist yet are skipped silently, so packages can add check-edge.mjs,
// check-security.mjs, check-mobile.mjs, r/reference.mjs and so on without touching this file: every check-x-*.mjs is
// discovered. A suite that needs the server gets its URL as the first argument and in STEMLEAF_URL; a suite that is
// self-contained gets neither as an argument (STEMLEAF_URL is still in its environment).
// Works on Windows, macOS and Linux. Needs Node 20 or newer and Rscript; the browser suites need playwright or
// playwright-core plus a Chrome, Chromium or Edge (see browser-find.mjs; no environment variables when they are installed).
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, createWriteStream } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const flag = (n) => argv.includes(n);
const quick = flag('--quick'), keepLogs = flag('--keep-logs');
const only = argv.flatMap((a, i) => (a === '--only' && argv[i + 1] ? [argv[i + 1].toLowerCase()] : []));

// ------------------------------------------------------------------ the suites
// name: shown in the table; file: relative to server/; slow: skipped by --quick; server: needs the running server (also found
// by looking for a URL in the file when a discovered suite does not say); timeout in minutes.
const FIXED_BEFORE = [
  { file: 'check-public.mjs', server: false },                    // optional pre-release check; runs only where the file is present
  { file: 'test-formula.mjs', server: false },
  { file: 'check.mjs', server: true },
  { file: 'check-x-icons.mjs', server: false },                 // the icon set, in Node: quick
  { file: 'check-x-home.mjs', server: true, slow: true },        // the Home tile in a browser against a fake host
  { file: 'r/compare.mjs', server: false, slow: true, minutes: 40 },
  { file: 'check-standalone.mjs', server: true, slow: true },
];
const FIXED_AFTER = [
  { file: 'r/lod-reference.mjs', server: false, slow: true },
  { file: 'check-edge.mjs', server: true, slow: true, minutes: 70 },
  { file: 'check-security.mjs', server: true },
  { file: 'check-mobile.mjs', server: true, slow: true },
  { file: 'r/reference.mjs', server: false, slow: true, minutes: 40 },
  { file: 'test-matrix.mjs', server: null },
  { file: 'r/matrix-reference.mjs', server: false, slow: true },
  { file: 'test-auth.mjs', server: false },
];
function discover() {
  const list = [];
  const seen = new Set();
  const add = (s) => { if (!seen.has(s.file) && existsSync(join(here, s.file))) { seen.add(s.file); list.push(s); } };
  FIXED_BEFORE.forEach(add);
  readdirSync(here).filter((f) => /^check-x-.+\.mjs$/.test(f)).sort().forEach((f) => add({ file: f, server: true, slow: true }));
  FIXED_AFTER.forEach(add);
  for (const s of list) {
    s.name = s.file.replace(/\.mjs$/, '');
    if (s.server === null) { // unknown: look for a server URL in the source
      const src = readFileSync(join(here, s.file), 'utf8');
      s.server = /127\.0\.0\.1:3030|\/mcp|STEMLEAF_URL/.test(src);
    }
  }
  return list;
}

// ------------------------------------------------------------------ helpers
const fmtTime = (ms) => (ms < 1000 ? `${ms} ms` : ms < 60000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.floor(ms / 60000)} min ${Math.round((ms % 60000) / 1000)} s`);
function freePort() {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
  });
}
async function waitHealth(base, child, ms = 90000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (child.exitCode !== null) throw new Error(`server exited early with code ${child.exitCode}`);
    try { const r = await fetch(`${base}/health`); if (r.ok) { const j = await r.json(); if (j.ok) return j; } } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`server did not answer /health within ${ms / 1000} s`);
}
function stopTree(child) {
  return new Promise((resolve) => {
    if (!child || child.exitCode !== null) return resolve();
    child.once('exit', () => resolve());
    if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' });
    else child.kill('SIGTERM');
    setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* gone */ } resolve(); }, 5000);
  });
}
/** Counts what a suite printed: PASS/FAIL lines, or "N passed, M failed" style summaries. */
function counts(out) {
  let pass = 0, fail = 0;
  for (const line of out.split(/\r?\n/)) { if (/^PASS\b/.test(line)) pass++; else if (/^FAIL\b/.test(line)) fail++; }
  if (pass + fail === 0) {
    const m = out.match(/(\d+) passed, (\d+) failed/);
    if (m) { pass = Number(m[1]); fail = Number(m[2]); }
  }
  return { pass, fail };
}
function runSuite(s, url, logDir, env) {
  return new Promise((resolve) => {
    const args = [s.file, ...(s.server ? [url] : [])];
    const t0 = Date.now();
    const child = spawn(process.execPath, args, { cwd: here, env, stdio: ['ignore', 'pipe', 'pipe'] });
    const log = createWriteStream(join(logDir, `${s.name.replace(/[\\/]/g, '_')}.log`));
    let out = '';
    const onData = (d) => { const t = d.toString(); out += t; log.write(t); };
    child.stdout.on('data', onData); child.stderr.on('data', onData);
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; stopTree(child); }, (s.minutes ?? 20) * 60000);
    child.on('error', (e) => { out += `\nspawn error: ${e.message}\n`; });
    child.on('close', (code) => {
      clearTimeout(timer); log.end();
      const c = counts(out);
      let status = code === 0 ? 'PASS' : 'FAIL';
      let note = '';
      if (timedOut) { status = 'FAIL'; note = `timed out after ${s.minutes ?? 20} min`; }
      else if (code === 0 && c.fail > 0) { status = 'FAIL'; note = 'FAIL lines with exit code 0'; }
      else if (code !== 0) note = `exit code ${code}`;
      if (status === 'PASS' && /playwright not found|skipping the browser/i.test(out)) { status = 'FAIL'; note = 'browser checks did not run (playwright not found)'; }
      resolve({ ...s, status, ...c, ms: Date.now() - t0, note, out });
    });
  });
}

// ------------------------------------------------------------------ main
const suites = discover();
const chosen = suites.filter((s) => (!only.length || only.some((o) => s.name.toLowerCase().includes(o))));
if (flag('--list')) {
  for (const s of suites) console.log(`${chosen.includes(s) ? (quick && s.slow ? 'slow   ' : 'run    ') : 'skip   '}${s.name}${s.server ? '  (server)' : ''}`);
  process.exit(0);
}

const logDir = mkdtempSync(join(tmpdir(), 'stemleaf-verify-'));
const results = [];
let server = null, serverLog = null, fatal = null;
const t00 = Date.now();
const cleanup = async () => { await stopTree(server); };
process.on('SIGINT', async () => { await cleanup(); process.exit(130); });
process.on('SIGTERM', async () => { await cleanup(); process.exit(143); });

try {
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`, url = `${base}/mcp`;
  serverLog = createWriteStream(join(logDir, 'server.log'));
  server = spawn(process.execPath, ['server.mjs'], { cwd: here, env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', STEMLEAF_MAX_TABLES: '400' }, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout.pipe(serverLog, { end: false }); server.stderr.pipe(serverLog, { end: false });
  const health = await waitHealth(base, server);
  console.log(`server on ${url}  (${health.tiles?.length ?? '?'} tiles, ${health.plain?.length ?? '?'} plain tools, ${health.r ?? 'R NOT FOUND'})`);
  if (!health.r) throw new Error('Rscript was not found: install R or set RSCRIPT');
  console.log(`logs in ${logDir}\n`);
  const env = { ...process.env, STEMLEAF_URL: url, STEMLEAF_MAX_TABLES: '400' };
  for (const s of chosen) {
    if (quick && s.slow) { results.push({ ...s, status: 'SKIP', pass: 0, fail: 0, ms: 0, note: '--quick' }); continue; }
    process.stdout.write(`running ${s.name} ... `);
    const r = await runSuite(s, url, logDir, env);
    results.push(r);
    console.log(`${r.status}  ${fmtTime(r.ms)}${r.note ? '  ' + r.note : ''}`);
    if (r.status === 'FAIL') {
      const lines = r.out.split(/\r?\n/);
      const bad = lines.filter((l) => /^FAIL\b/.test(l)).slice(0, 8);
      for (const l of (bad.length ? bad : lines.filter(Boolean).slice(-8))) console.log('    ' + l.slice(0, 240));
    }
  }
} catch (e) {
  fatal = e;
  console.log(`\nverify could not complete: ${e.message}`);
} finally {
  await cleanup();
  if (serverLog) serverLog.end();
}

// ------------------------------------------------------------------ summary
const rows = results.map((r) => [r.name, r.status, r.status === 'SKIP' ? '-' : String(r.pass), r.status === 'SKIP' ? '-' : String(r.fail), r.status === 'SKIP' ? '-' : fmtTime(r.ms)]);
const head = ['suite', 'status', 'passed', 'failed', 'time'];
const widths = head.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i].length)));
const line = (r) => r.map((c, i) => (i === 0 || i === 1 ? c.padEnd(widths[i]) : c.padStart(widths[i]))).join('  ');
console.log('\n' + line(head)); console.log(widths.map((w) => '-'.repeat(w)).join('  '));
for (const r of rows) console.log(line(r));
const ran = results.filter((r) => r.status !== 'SKIP');
const failed = results.filter((r) => r.status === 'FAIL');
const totP = ran.reduce((a, r) => a + r.pass, 0), totF = ran.reduce((a, r) => a + r.fail, 0);
console.log(widths.map((w) => '-'.repeat(w)).join('  '));
console.log(line(['total', failed.length || fatal ? 'FAIL' : 'PASS', String(totP), String(totF), fmtTime(Date.now() - t00)]));
const skipped = results.filter((r) => r.status === 'SKIP').length;
console.log(`\n${ran.length} suite(s) run, ${skipped} skipped, ${failed.length} failed${quick ? ' (--quick)' : ''}.`);
if (failed.length || fatal) console.log(`Logs: ${logDir}`);
else if (!keepLogs) { try { rmSync(logDir, { recursive: true, force: true }); } catch { /* leave it */ } }
process.exit(failed.length || fatal ? 1 : 0);
