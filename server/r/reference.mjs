// Independent reference validation. For every case, runs our op (lib/r.mjs, the same R process the server uses) and a
// reference script from r/reference/*.R on the same data, and compares every number the reference produces.
//   node r/reference.mjs                  every case
//   node r/reference.mjs oneway           cases whose analysis, op or label contains that text
//   node r/reference.mjs --md             print the validation matrix as a markdown table (docs/validation.md is built from it)
//   node r/reference.mjs --json out.json  write every case's result (counts, worst difference, differing quantities)
//   node r/reference.mjs --packages       which optional R packages the references could use here
// The references never call our ops. They use R's own functions, packages that are already installed (checked with
// requireNamespace; nothing is installed), or textbook formulas written separately; each analysis script says which.
// A case file (r/reference/cases/*.mjs) exports `cases`: [{ platform, label, op, ref, columns, args, ref_args?, known?,
// tol?, slack?, expectError? }]. The reference returns a list shaped like our result but holding only the quantities it can
// compute independently; every number in it is compared with the number at the same path in our result.
// Agreement: relative difference at most 1e-8 (tol overrides), or absolute difference at most 1e-12 for values near zero.
// `known` lists { path: RegExp, note, kind? } for differences that have been classified: kind 'convention' (the default; both
// conventions are stated in the note), 'reference' (a limitation of the reference) or 'defect' (ours is wrong; ops are never edited
// here, so the finding stays in the matrix). Classified differences are reported separately and do not fail the run
// (--strict makes defects fail it); anything unclassified is a failure. `slack: { tol, note }` classifies every difference up to
// that relative size as a convention difference (used where the op's documented stopping rule leaves a known slack).
import { execFile } from 'node:child_process';
import { readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runR, rscriptPath } from '../lib/r.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const RUN = join(here, 'reference', 'run.R');
const REL = 1e-8, ABS = 1e-12;

export function runRef(ref, columns, args = {}) {
  return new Promise((resolve, reject) => {
    const child = execFile(rscriptPath(), [RUN], { maxBuffer: 256 * 1024 * 1024, timeout: 180_000, windowsHide: true }, (err, stdout, stderr) => {
      if (err && !stdout) return reject(new Error(`reference ${ref}: ${(stderr || err.message).toString().slice(0, 400)}`));
      try { resolve(JSON.parse(stdout.toString())); } catch { reject(new Error(`reference ${ref} returned non-JSON: ${stdout.toString().slice(0, 200)} ${stderr?.toString().slice(0, 300) ?? ''}`)); }
    });
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify({ ref, columns, args }));
  });
}

/** Walks the reference tree against ours. Returns { n, worst, worstPath, bad: [{path, ref, ours, rel}] } (n counts numeric quantities). */
export function compareTrees(ref, ours, tol = REL, tols = []) {
  const out = { n: 0, worst: 0, worstPath: '', bad: [] };
  const note = (path, a, b, rel) => { out.bad.push({ path, ref: a, ours: b, rel }); };
  const walk = (a, b, path) => {
    if (a === null || a === undefined) return;
    if (typeof a === 'number') {
      out.n++;
      if (Array.isArray(b) && b.length === 1) b = b[0];
      if (typeof b !== 'number') return note(path, a, b === undefined ? 'missing' : b, Infinity);
      const d = Math.abs(a - b), rel = d / Math.max(Math.abs(a), Math.abs(b), 1e-300), tl = tols.find((t) => t.path.test(path))?.tol ?? tol;
      if (rel > out.worst && d > 0 && Math.max(Math.abs(a), Math.abs(b)) > 1e-10) { out.worst = rel; out.worstPath = path; }
      if (d > ABS && rel > tl) note(path, a, b, rel);
      return;
    }
    if (Array.isArray(a)) {
      const bb = Array.isArray(b) ? b : (b === undefined || b === null ? undefined : [b]);
      if (bb === undefined) { out.n += countNumbers(a); return note(path, 'array of ' + a.length, 'missing', Infinity); }
      if (a.length !== bb.length) { out.n += countNumbers(a); return note(path, `length ${a.length}`, `length ${bb.length}`, Infinity); }
      for (let i = 0; i < a.length; i++) walk(a[i], bb[i], `${path}[${i}]`);
      return;
    }
    if (typeof a === 'object') {
      if (b === null || typeof b !== 'object') { out.n += countNumbers(a); return note(path, 'object', b === undefined ? 'missing' : b, Infinity); }
      for (const k of Object.keys(a)) walk(a[k], b[k], path ? `${path}.${k}` : k);
      return;
    }
    // strings and booleans: exact; these are labels and flags, not counted as quantities
    const same = Array.isArray(b) && b.length === 1 ? b[0] === a : b === a;
    if (!same) note(path, a, b, Infinity);
  };
  walk(ref, ours, '');
  return out;
}
function countNumbers(v) { if (typeof v === 'number') return 1; if (Array.isArray(v)) return v.reduce((s, x) => s + countNumbers(x), 0); if (v && typeof v === 'object') return Object.values(v).reduce((s, x) => s + countNumbers(x), 0); return 0; }

export async function runCase(c) {
  const t0 = Date.now();
  let ours, ref;
  try {
    if (c.refFrom) {   // the reference needs something from our result (the design the op returned): run ours first
      ours = await runR(c.op, c.columns, c.args).catch((e) => ({ error: 'R runner: ' + e.message }));
      if (ours.error) return { ...c, status: 'FAIL', n: 0, worst: Infinity, bad: [{ path: 'error', ref: 'a result', ours: ours.error, rel: Infinity }], known: [], ms: Date.now() - t0 };
      const rin = await c.refFrom(ours);
      ref = await runRef(c.ref, rin.columns, rin.args).catch((e) => ({ '.error': e.message }));
    } else [ours, ref] = await Promise.all([
      runR(c.op, c.columns, c.args).catch((e) => ({ error: 'R runner: ' + e.message })),
      runRef(c.ref, c.columns, c.ref_args ?? c.args).catch((e) => ({ '.error': e.message })),
    ]);
  } catch (e) { return { ...c, status: 'ERROR', msg: e.message }; }
  if (ref['.error']) return { ...c, status: 'REF-ERROR', msg: ref['.error'] };
  if (c.expectError) {
    const ok = ours.error && (c.expectError === true || String(ours.error).includes(c.expectError));
    return { ...c, status: ok ? 'PASS' : 'FAIL', n: 1, worst: 0, bad: ok ? [] : [{ path: 'error', ref: 'an error', ours: JSON.stringify(ours).slice(0, 80), rel: Infinity }], known: [], ms: Date.now() - t0 };
  }
  if (ours.error && !ref.error) {   // ours refused an input the reference handles: a failure unless the case classifies it
    const k = (c.known ?? []).find((x) => x.path instanceof RegExp ? x.path.test('error') : 'error'.startsWith(x.path));
    const b = { path: 'error', ref: 'a result', ours: ours.error, rel: Infinity };
    return { ...c, status: k ? 'PASS' : 'FAIL', n: countNumbers(ref), worst: 0, bad: k ? [] : [b], known: k ? [{ ...b, note: k.note, kind: k.kind ?? 'convention' }] : [], ms: Date.now() - t0 };
  }
  if (c.map) ours = c.map(ours);
  const cmp = compareTrees(ref, ours, c.tol ?? REL, c.tols ?? []);
  const known = [], bad = [];
  for (const b of cmp.bad) {
    if (c.slack && Number.isFinite(b.rel) && b.rel <= c.slack.tol) { known.push({ ...b, note: c.slack.note, kind: c.slack.kind ?? 'convention' }); continue; }
    const k = (c.known ?? []).find((x) => (x.path instanceof RegExp ? x.path.test(b.path) : b.path.startsWith(x.path)));
    if (k) known.push({ ...b, note: k.note, kind: k.kind ?? 'convention' }); else bad.push(b);
  }
  // Worst difference over quantities that count as agreeing (convention differences excluded; they are listed apart).
  let worst = 0, worstPath = '';
  const walkWorst = () => { /* worst over agreeing numbers was tracked in compareTrees; recompute excluding known */ };
  walkWorst();
  worst = cmp.worst; worstPath = cmp.worstPath;
  if (known.length) { // exclude known-difference paths from the headline worst
    const exclude = new Set(known.map((k) => k.path));
    if (exclude.has(worstPath)) { worst = bad.reduce((m, b) => Math.max(m, b.rel === Infinity ? 0 : b.rel), 0); worstPath = ''; }
  }
  const worstKnown = known.filter((k) => k.kind === 'convention').reduce((m, k) => Math.max(m, Number.isFinite(k.rel) ? k.rel : 0), 0);
  return { ...c, status: bad.length ? 'FAIL' : 'PASS', n: cmp.n, worst, worstPath, worstKnown, bad, known, ms: Date.now() - t0 };
}

async function pool(items, size, fn) {
  const out = new Array(items.length); let next = 0;
  await Promise.all(Array.from({ length: size }, async () => { for (;;) { const i = next++; if (i >= items.length) return; out[i] = await fn(items[i]); } }));
  return out;
}

const fmt = (x) => (x === Infinity ? 'structure' : x === 0 ? '0' : x.toExponential(1));
export function matrix(results) {
  const byPlat = new Map();
  for (const r of results) { if (!byPlat.has(r.platform)) byPlat.set(r.platform, []); byPlat.get(r.platform).push(r); }
  const lines = ['| Analysis | Cases | Quantities compared | Worst difference, agreeing | Convention differences (worst size) | Reference limitations | Defects (ours) | Unclassified |', '|---|---:|---:|---:|---:|---:|---:|---:|'];
  let tc = 0, tq = 0, tk = 0, tr = 0, tdd = 0, td = 0;
  for (const [p, rs] of byPlat) {
    const q = rs.reduce((s, r) => s + (r.n || 0), 0), cnt = (kind) => rs.reduce((s, r) => s + (r.known?.filter((x) => x.kind === kind).length || 0), 0);
    const k = cnt('convention'), rl = cnt('reference'), df = cnt('defect');
    const bad = rs.filter((r) => r.status !== 'PASS').length;
    const w = rs.reduce((m, r) => Math.max(m, Number.isFinite(r.worst) ? r.worst : 0), 0);
    const wk = rs.reduce((m, r) => Math.max(m, r.worstKnown || 0), 0);
    lines.push(`| ${p} | ${rs.length} | ${q} | ${fmt(w)} | ${k}${wk ? ` (${fmt(wk)})` : ''} | ${rl} | ${df} | ${bad} |`);
    tc += rs.length; tq += q; tk += k; tr += rl; tdd += df; td += bad;
  }
  lines.push(`| **Total** | ${tc} | ${tq} | | ${tk} | ${tr} | ${tdd} | ${td} |`);
  return lines.join('\n');
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const argv = process.argv.slice(2);
  if (argv.includes('--packages')) { console.log(JSON.stringify(await runRef('packages', {}, {}), null, 1)); process.exit(0); }
  const md = argv.includes('--md');
  const ji = argv.indexOf('--json'); const jsonOut = ji >= 0 ? argv[ji + 1] : null;
  const filter = argv.find((a, i) => !a.startsWith('--') && argv[i - 1] !== '--json') || '';
  const cases = [];
  const dir = join(here, 'reference', 'cases');
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.mjs')).sort()) {
    const m = await import(pathToFileURL(join(dir, f)).href);
    for (const c of m.cases) if (!filter || `${c.platform} ${c.op} ${c.label}`.includes(filter)) cases.push(c);
  }
  const results = await pool(cases, 4, async (c) => {
    const r = await runCase(c);
    if (!md) {
      console.log(`${r.status}  [${r.platform}] ${r.label}  (${r.n ?? 0} quantities, worst ${r.worst === undefined ? '-' : fmt(r.worst)}${r.known?.length ? `, classified: ${['convention', 'reference', 'defect'].map((k) => [k, r.known.filter((x) => x.kind === k).length]).filter((x) => x[1]).map((x) => x[1] + ' ' + x[0]).join(', ')}` : ''})`);
      for (const b of (r.bad ?? []).slice(0, 6)) console.log(`      ${b.path}: reference ${JSON.stringify(b.ref)} vs ours ${JSON.stringify(b.ours)}`);
      if (r.msg) console.log('      ' + r.msg);
    }
    return r;
  });
  if (md) console.log(matrix(results));
  else console.log('\n' + matrix(results));
  if (jsonOut) writeFileSync(jsonOut, JSON.stringify(results.map(({ columns, map, ...r }) => ({ ...r, known: r.known?.map((k) => ({ ...k, path: String(k.path) })) })), (k, v) => (v instanceof RegExp ? String(v) : v === Infinity ? 'Infinity' : v), 1));
  const failed = results.filter((r) => r.status !== 'PASS' || (argv.includes('--strict') && r.known?.some((k) => k.kind === 'defect')));
  console.log(failed.length ? `\n${failed.length} of ${results.length} cases differ from the reference.` : `\nAll ${results.length} cases agree with the reference.`);
  process.exit(failed.length ? 1 : 0);
}
