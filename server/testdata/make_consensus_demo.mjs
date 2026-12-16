// Seeded generator for testdata/consensus_demo.csv (synthetic; no patient data, every number is simulated).
//   node testdata/make_consensus_demo.mjs        rewrites consensus_demo.csv next to this file
// Samples in rows: 80 samples in three true groups of unequal size (36, 28 and 16), a class column holding the truth
// (A, B, C), a batch column (b1, b2, assigned at random, so unrelated to class), and 120 expression-like features
// gene_001 .. gene_120 on a log-like scale (baseline 6 to 10, noise SD 1). Forty of the features separate the groups:
// each carries one of six patterns (one group raised, or one group lowered, by 1.3 to 2.1 SD), spread evenly over
// the three groups. Twenty more features carry a small batch shift of 0.4. The other 60 are noise.
// mulberry32 seed 20261110 (the same generator as ui/kit-r-doe.js).
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

function rng(seed) { return () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const r = rng(20261110);
const normal = () => { const u = r() || 1e-12, v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
const sizes = { A: 36, B: 28, C: 16 }, classes = Object.keys(sizes), P = 120, SIGNAL = 40, BATCHED = 20;
const PATTERNS = [[1, 0, 0], [0, 1, 0], [0, 0, 1], [-1, 0, 0], [0, -1, 0], [0, 0, -1]];
const base = Array.from({ length: P }, () => 6 + 4 * r());
const effect = Array.from({ length: P }, (_, g) => (g < SIGNAL ? PATTERNS[g % 6].map((v) => v * (1.3 + 0.8 * r())) : [0, 0, 0]));
const rows = [];
for (const [ci, cl] of classes.entries()) for (let i = 0; i < sizes[cl]; i++) rows.push({ cl, ci, batch: r() < 0.5 ? 'b1' : 'b2' });
// shuffle the sample order so the file is not sorted by class
for (let i = rows.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [rows[i], rows[j]] = [rows[j], rows[i]]; }
const header = ['sample', 'class', 'batch'].concat(Array.from({ length: P }, (_, g) => `gene_${String(g + 1).padStart(3, '0')}`));
const out = [header.join(',')];
rows.forEach((s, i) => {
  const vals = [];
  for (let g = 0; g < P; g++) {
    const batchShift = g >= SIGNAL && g < SIGNAL + BATCHED && s.batch === 'b2' ? 0.4 : 0;
    vals.push((base[g] + effect[g][s.ci] + batchShift + normal()).toFixed(3));
  }
  out.push([`S${String(i + 1).padStart(3, '0')}`, s.cl, s.batch, ...vals].join(','));
});
writeFileSync(join(dirname(fileURLToPath(import.meta.url)), 'consensus_demo.csv'), out.join('\n') + '\n');
console.log(`wrote ${rows.length} samples, ${P} features`);
