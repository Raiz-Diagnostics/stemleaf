// Seeded generator for testdata/measures.csv (synthetic; no patient data).
//   node testdata/make_measures.mjs        rewrites measures.csv next to this file
// 120 invented samples S001 to S120 in three groups that repeat in turn (ctrl, low, high; 40 each): four log-scale
// gene-like measurements, a score and a QC flag. gene_a and gene_b rise with the group (a clear and a modest effect), gene_c
// and gene_d carry no group effect on the mean. The spread of gene_a and gene_c grows with the group (so
// variance tests and a residual-spread test have something to find). The score rises with the group; about one sample in seven fails QC. Values are
// simulated and describe no real analyte. mulberry32 seed 20261112.
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

function rng(seed) { return () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const r = rng(20261112);
const normal = () => { const u = r() || 1e-12, v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
const groups = ['ctrl', 'low', 'high'];
const shiftA = { ctrl: 0, low: 1.1, high: 2.4 }, shiftB = { ctrl: 0, low: 0.4, high: 0.9 }, shiftS = { ctrl: 0, low: 13, high: 19 };
const sdA = { ctrl: 0.7, low: 1.2, high: 2.0 }, sdC = { ctrl: 0.5, low: 1.0, high: 1.9 };
const rows = [['sample', 'group', 'gene_a', 'gene_b', 'gene_c', 'gene_d', 'score', 'qc']];
for (let i = 0; i < 120; i++) {
  const g = groups[i % 3];
  rows.push([
    `S${String(i + 1).padStart(3, '0')}`, g,
    (7.6 + shiftA[g] + sdA[g] * normal()).toFixed(3),
    (6.4 + shiftB[g] + 1.2 * normal()).toFixed(3),
    (5.0 + sdC[g] * normal()).toFixed(3),
    (6.5 + 1.6 * normal()).toFixed(3),
    (48 + shiftS[g] + 8 * normal()).toFixed(1),
    r() < 0.14 ? 'fail' : 'pass',
  ]);
}
writeFileSync(join(dirname(fileURLToPath(import.meta.url)), 'measures.csv'), rows.map((x) => x.join(',')).join('\n') + '\n');
console.log(`wrote ${rows.length - 1} rows`);
