// Checks the matrix methods (lib/matrix.mjs) against R:
//   edgeR (cpm, calcNormFactors TMM and upper quartile), DESeq2 (estimateSizeFactorsForMatrix) and limma (normalizeQuantiles)
//   when installed (requireNamespace; this script never installs anything), otherwise a base R implementation of the published
//   definition in r/reference-matrix/reference.R, which shares no code with the Node side. The route each method took is printed.
// Tolerance: 1e-10 absolute or 1e-8 relative. A convention difference is documented, not tuned away.
//   node r/matrix-reference.mjs
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { rscriptPath } from '../lib/r.mjs';
import { parseTable } from '../lib/datasets.mjs';
import * as X from '../lib/matrix.mjs';

const here = dirname(fileURLToPath(import.meta.url));
function rng(seed) { return () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const poisson = (r, lam) => { const L = Math.exp(-lam); let k = 0, p = 1; do { k++; p *= r(); } while (p > L); return k - 1; };

// Test matrices: columns as arrays, null = missing.
const demo = parseTable(readFileSync(join(here, '..', 'testdata', 'matrix_demo.csv'), 'utf8'));
const roles = X.detectRoles(demo);
const demoCols = roles.value_columns.map((n) => demo.columns[n].slice());
const r1 = rng(7);
const ties = Array.from({ length: 6 }, (_, j) => Array.from({ length: 80 }, (_, i) => poisson(r1, [0.3, 1, 3, 8, 20][i % 5] * (0.7 + 0.15 * j))));
const r2 = rng(11);
const sparse = Array.from({ length: 10 }, (_, j) => Array.from({ length: 300 }, () => (r2() < 0.9 ? 0 : poisson(r2, 5 + 2 * (j % 4)) + 1)));
sparse.forEach((c, j) => { c[0] = 30 + 3 * j; }); // one feature seen everywhere so median ratio can also be tried
const r3 = rng(13);
const withMissing = Array.from({ length: 5 }, (_, j) => Array.from({ length: 60 }, (_, i) => (r3() < 0.08 ? null : Math.round((5 + 2 * j + 3 * Math.sin(i) + 4 * r3()) * 1000) / 1000)));
const tiny = [[1, 0, 5, 10, 2], [3, 3, 0, 8, 7], [2, 9, 4, 4, 1]];
const matrices = { demo: demoCols, ties, sparse, missing: withMissing, tiny };
const names = (m) => m.map((_, j) => `s${j + 1}`);
const toM = (cols) => { const nrow = cols[0].length; return { nrow, ncol: cols.length, cols: cols.map((c) => Float64Array.from(c, (v) => (v == null ? NaN : v))) }; };

const jobs = [
  ['demo', 'cpm', {}], ['demo', 'log_cpm', { prior: 0.5 }], ['demo', 'log_cpm', { prior: 2 }], ['demo', 'tmm', {}], ['demo', 'tmm', { ref: 3 }], ['demo', 'tmm', { weighting: false }],
  ['demo', 'upper_quartile', {}], ['demo', 'median_ratio', { type: 'ratio' }], ['demo', 'median_ratio', { type: 'poscounts' }], ['demo', 'quantile', {}],
  ['demo', 'zscore_rows', {}], ['demo', 'center_rows', { by: 'mean' }], ['demo', 'center_rows', { by: 'median' }], ['demo', 'top_variance', { n: 100 }],
  ['demo', 'chain_edger', { min_count: 10, k: 3 }], ['demo', 'chain_deseq', { min_count: 10, k: 3 }],
  ['ties', 'cpm', {}], ['ties', 'log_cpm', { prior: 0.5 }], ['ties', 'tmm', {}], ['ties', 'upper_quartile', {}], ['ties', 'median_ratio', { type: 'poscounts' }], ['ties', 'quantile', {}], ['ties', 'zscore_rows', {}],
  ['sparse', 'tmm', {}], ['sparse', 'median_ratio', { type: 'poscounts' }], ['sparse', 'quantile', {}], ['sparse', 'log_cpm', { prior: 0.5 }],
  ['missing', 'quantile', {}], ['missing', 'zscore_rows', {}], ['missing', 'center_rows', { by: 'mean' }], ['missing', 'center_rows', { by: 'median' }], ['missing', 'impute', {}], ['missing', 'top_variance', { n: 20 }],
  ['tiny', 'cpm', {}], ['tiny', 'log_cpm', { prior: 0.5 }], ['tiny', 'tmm', {}], ['tiny', 'quantile', {}], ['tiny', 'median_ratio', { type: 'poscounts' }],
].map(([matrix, op, args], i) => ({ id: `j${i}`, matrix, op, args }));

function runRScript(input) {
  return new Promise((resolve, reject) => {
    const child = execFile(rscriptPath(), [join(here, 'reference-matrix', 'reference.R')], { maxBuffer: 256 * 1024 * 1024, timeout: 180_000, windowsHide: true }, (err, stdout, stderr) => {
      if (err && !stdout) return reject(new Error(`Rscript failed: ${(stderr || err.message).toString().slice(0, 800)}`));
      try { resolve(JSON.parse(stdout.toString())); } catch { reject(new Error(`R returned non-JSON: ${stdout.toString().slice(0, 300)} ${stderr?.toString().slice(0, 300) ?? ''}`)); }
    });
    child.stdin.on('error', () => {}); child.stdin.end(JSON.stringify(input));
  });
}

const ref = await runRScript({ matrices, jobs });
console.log(`R: ${ref.versions.R}; edgeR ${typeof ref.versions.edgeR === 'string' ? ref.versions.edgeR : 'not installed'}; limma ${typeof ref.versions.limma === 'string' ? ref.versions.limma : 'not installed'}; DESeq2 ${typeof ref.versions.DESeq2 === 'string' ? ref.versions.DESeq2 : 'not installed'}`);
const used = [...new Set(jobs.map((j) => j.op))];
for (const op of used) console.log(`ROUTE  ${op}: ${ref.routes[op]}`);

const close = (a, b) => (Number.isNaN(a) || a == null) && (Number.isNaN(b) || b == null) ? true : Math.abs(a - b) <= Math.max(1e-10, 1e-8 * Math.abs(b));
function compareMatrix(mine, theirCols) { // mine: matrix; theirCols: array of columns (null = missing)
  let worst = 0, bad = null, n = 0;
  if (theirCols.length !== mine.ncol) return { ok: false, msg: `columns ${mine.ncol} vs ${theirCols.length}`, n };
  for (let j = 0; j < mine.ncol; j++) {
    const t = Array.isArray(theirCols[j]) ? theirCols[j] : [theirCols[j]];
    if (t.length !== mine.nrow) return { ok: false, msg: `rows ${mine.nrow} vs ${t.length}`, n };
    for (let i = 0; i < mine.nrow; i++) { const a = mine.cols[j][i], b = t[i] == null ? NaN : t[i]; n++; if (!close(a, b)) { if (!bad) bad = `[${i},${j}] mine ${a} R ${b}`; } else if (!Number.isNaN(a)) worst = Math.max(worst, Math.abs(a - b) / Math.max(1, Math.abs(b))); }
  }
  return { ok: !bad, msg: bad ?? `worst ${worst.toExponential(1)}`, n };
}
const vecOk = (a, b) => { const t = (Array.isArray(b) ? b : [b]); return a.length === t.length && a.every((v, i) => close(v, t[i])); };
const scaled = (M, f) => ({ nrow: M.nrow, ncol: M.ncol, cols: M.cols.map((c, j) => c.map((v) => v / f[j])) });

let bad = 0, total = 0, compared = 0;
const report = (label, ok, msg) => { total++; if (!ok) bad++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}  (${msg})`); };
for (const job of jobs) {
  const cols = matrices[job.matrix]; const M = toM(cols); const nm = names(cols); const R = ref.results[job.id]; const label = `${job.matrix} ${job.op}${Object.keys(job.args).length ? ' ' + JSON.stringify(job.args) : ''}`;
  try {
    if (job.op === 'cpm') { const r = X.runChain(M, [{ op: 'cpm' }], nm); const c = compareMatrix(r.M, R.length ? R : []); compared += c.n; report(label, c.ok, c.msg); }
    else if (job.op === 'log_cpm') { const r = X.runChain(M, [{ op: 'log_cpm', prior_count: job.args.prior }], nm); const c = compareMatrix(r.M, R); compared += c.n; report(label, c.ok, c.msg); }
    else if (job.op === 'tmm') {
      const lib = X.colSums(M); const o = { weighting: job.args.weighting ?? true, refSample: job.args.ref ?? null }; const f = X.tmmFactors(M, lib, o);
      const fk = vecOk(Array.from(f.factors), R.factors); const refOk = R.ref == null || f.ref + 1 === R.ref;
      const step = { op: 'tmm', weighting: o.weighting, ...(o.refSample != null ? { ref_sample: nm[o.refSample] } : {}) }; const r = X.runChain(M, [step], nm);
      const c = compareMatrix(r.M, scaled(M, R.factors).cols.map((x) => Array.from(x))); compared += c.n + f.factors.length;
      report(label, fk && refOk && c.ok, `factors ${fk ? 'agree' : 'DIFFER: ' + Array.from(f.factors).join(' ') + ' vs ' + [].concat(R.factors).join(' ')}; reference column ${f.ref + 1}${R.ref != null ? ` vs ${R.ref}` : ''}; values ${c.msg}`);
    } else if (job.op === 'upper_quartile') {
      const r = X.runChain(M, [{ op: 'upper_quartile' }], nm); const fk = vecOk(Array.from(r.ctx.factor), R.factors); const c = compareMatrix(r.M, scaled(M, [].concat(R.factors)).cols.map((x) => Array.from(x))); compared += c.n; report(label, fk && c.ok, `factors ${fk ? 'agree' : 'DIFFER'}; values ${c.msg}`);
    } else if (job.op === 'median_ratio') {
      const r = X.runChain(M, [{ op: 'median_ratio', type: job.args.type }], nm); const fk = vecOk(Array.from(r.ctx.factor), R.factors); const c = compareMatrix(r.M, scaled(M, [].concat(R.factors)).cols.map((x) => Array.from(x))); compared += c.n; report(label, fk && c.ok, `size factors ${fk ? 'agree' : 'DIFFER: ' + Array.from(r.ctx.factor).join(' ') + ' vs ' + [].concat(R.factors).join(' ')}; values ${c.msg}`);
    } else if (job.op === 'quantile' || job.op === 'zscore_rows' || job.op === 'center_rows' || job.op === 'impute') {
      const step = { op: job.op, ...job.args }; const r = X.runChain(M, [step], nm); const c = compareMatrix(r.M, R); compared += c.n; report(label, c.ok, c.msg);
    } else if (job.op === 'top_variance') {
      const r = X.runChain(M, [{ op: 'filter', top_variance: job.args.n }], nm); const keep = Array.from(r.rows).map((i) => i + 1); const same = keep.length === [].concat(R.keep).length && keep.every((v, i) => v === [].concat(R.keep)[i]); compared += keep.length; report(label, same, `${keep.length} features kept`);
    } else if (job.op === 'chain_edger') {
      const r = X.runChain(M, [{ op: 'filter', min_count: job.args.min_count, min_samples: job.args.k }, { op: 'tmm' }, { op: 'log_cpm', prior_count: 0.5 }], nm);
      const keepOk = Array.from(r.rows).map((i) => i + 1).join() === [].concat(R.keep).join(); const c = compareMatrix(r.M, R.values); compared += c.n; report(label, keepOk && c.ok, `${r.M.nrow} features kept (${keepOk ? 'same as R' : 'DIFFERENT'}); values ${c.msg}`);
    } else if (job.op === 'chain_deseq') {
      const r = X.runChain(M, [{ op: 'filter', min_count: job.args.min_count, min_samples: job.args.k }, { op: 'median_ratio' }, { op: 'log2', pseudocount: 1 }], nm);
      const keepOk = Array.from(r.rows).map((i) => i + 1).join() === [].concat(R.keep).join(); const c = compareMatrix(r.M, R.values); compared += c.n; report(label, keepOk && c.ok, `${r.M.nrow} features kept (${keepOk ? 'same as R' : 'DIFFERENT'}); values ${c.msg}`);
    }
  } catch (e) { report(label, false, `exception ${e.message}`); }
}
// The sparse matrix must reach edgeR's fallback reference column rule (median of the 75th percentiles is zero), and the comparison must be able to fail.
{
  const Ms = toM(sparse); const keep = []; for (let i = 0; i < Ms.nrow; i++) if (Ms.cols.some((c) => c[i] > 0)) keep.push(i);
  const q = Ms.cols.map((c) => X.quantile7(Float64Array.from(keep, (i) => c[i]), 0.75));
  report('sparse matrix reaches the fallback reference column rule (median of the 75th percentiles is 0)', X.median(q) < 1e-20, `median ${X.median(q)}`);
  const cpmJob = jobs.find((j) => j.matrix === 'demo' && j.op === 'cpm');
  const tweaked = ref.results[cpmJob.id].map((c) => c.map((v) => v * 1.000001));
  const t = compareMatrix(X.runChain(toM(demoCols), [{ op: 'cpm' }], names(demoCols)).M, tweaked);
  report('negative control: a 1e-6 relative change in the reference is detected', !t.ok, t.msg);
}
console.log(`\n${compared.toLocaleString('en-US')} numbers compared in ${total} comparisons.`);
console.log(bad ? `${bad} reference comparison(s) failed.` : 'All matrix reference comparisons passed.');
process.exit(bad ? 1 : 0);
