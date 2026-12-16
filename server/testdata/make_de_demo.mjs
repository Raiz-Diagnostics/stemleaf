// Seeded generator for testdata/de_demo.csv (synthetic; no patient or real expression data).
//   node testdata/make_de_demo.mjs        rewrites de_demo.csv next to this file
// A made-up expression study for the Differential Expression tile: 90 samples in three classes (class_A, class_B, class_C, 30 each),
// three batches (b1 to b3, mixed across the classes), an age covariate, and 300 genes on a log2-like scale.
//   gene_001 to gene_030: class signal. Genes 1 to 10 are higher in class_B than in class_A by 1.5 (log2 units), genes 11 to 20
//                         are lower in class_C than in class_A by 1.2, genes 21 to 30 differ in both ways (B +1.0, C +0.8).
//   gene_031 to gene_060: batch effect (b2 +0.9, b3 -0.7), so that a batch term in the model matters.
//   gene_061 to gene_070: follow age (0.03 per year), so that a covariate matters.
//   gene_071 to gene_300: noise only. Gene means run from 3 to 12; the residual sd falls as the mean rises (about 0.9 at the
//                         bottom, 0.3 at the top) times a gene-specific factor exp(0.3 z), which is a mean-variance trend with scatter
//                         around it, so the moderated test estimates a finite number of prior degrees of freedom (about 10 to 20).
//   About 1 percent of the values are missing (not at random), in genes 101 to 300 only.
// Normal noise from mulberry32 (seed 20261110), the generator used everywhere in this repository.
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

function rng(seed) { return () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const r = rng(20261110);
const normal = () => { const u = r() || 1e-12, v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
const N = 90, G = 300;
const classes = ['class_A', 'class_B', 'class_C'];
const samples = Array.from({ length: N }, (_, i) => ({ id: `S${String(i + 1).padStart(3, '0')}`, cls: classes[Math.floor(i / 30)], batch: `b${(i * 7 + Math.floor(i / 3)) % 3 + 1}`, age: Math.round(45 + 11 * normal()) }));
const genes = Array.from({ length: G }, (_, j) => { const mean = 3 + 9 * (((j * 37) % 100) / 99); return { name: `gene_${String(j + 1).padStart(3, '0')}`, mean, sd: (0.9 - 0.6 * (mean - 3) / 9) * Math.exp(0.3 * normal()) }; });
const header = ['sample_id', 'class', 'batch', 'age', ...genes.map((g) => g.name)];
const rows = [header];
for (const s of samples) {
  const row = [s.id, s.cls, s.batch, s.age];
  genes.forEach((g, j) => {
    const k = j + 1; let v = g.mean + g.sd * normal();
    if (k <= 10) v += s.cls === 'class_B' ? 1.5 : 0;
    else if (k <= 20) v += s.cls === 'class_C' ? -1.2 : 0;
    else if (k <= 30) v += (s.cls === 'class_B' ? 1.0 : 0) + (s.cls === 'class_C' ? 0.8 : 0);
    else if (k <= 60) v += s.batch === 'b2' ? 0.9 : s.batch === 'b3' ? -0.7 : 0;
    else if (k <= 70) v += 0.03 * (s.age - 45);
    row.push(k > 100 && r() < 0.01 ? '' : v.toFixed(3));
  });
  rows.push(row);
}
writeFileSync(join(dirname(fileURLToPath(import.meta.url)), 'de_demo.csv'), rows.map((x) => x.join(',')).join('\n') + '\n');
console.log(`wrote ${rows.length - 1} samples by ${G} genes`);
