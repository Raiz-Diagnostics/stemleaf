// Seeded generator for testdata/heatmap_demo.csv: a synthetic log2-scale expression table for the Clustered Heatmap, samples in rows.
// No patient data; every number is simulated.
//   node testdata/make_heatmap_demo.mjs                         rewrites heatmap_demo.csv (48 samples, 150 features; the same bytes every time)
//   node testdata/make_heatmap_demo.mjs --genes 2000 --samples 200 --out some/path.csv     a larger table for timing
// Columns: sample (unique id), class (class_A, class_B, class_C), batch (b1 to b3), rin (continuous quality score), then gene_001 ... gene_NNN.
// Model: gene mean mu_g between 6 and 10 (log2 scale), gene sd 0.5 to 1.2; 30 genes shift by 1.5 SD in one or two of the classes; 10 genes
// shift by 0.8 SD between batches; the rest are noise. Class sizes are equal; batch is partly confounded (b3 is mostly class_C).
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const argv = process.argv.slice(2);
const opt = (name, def) => { const i = argv.indexOf('--' + name); return i >= 0 ? argv[i + 1] : def; };
const G = Number(opt('genes', 150)), N = Number(opt('samples', 48)), SEED = 20261110;
let s = SEED;
function rng() { s |= 0; s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }
const normal = () => { const u = rng() || 1e-12, v = rng(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
const classes = ['class_A', 'class_B', 'class_C'];
const cls = Array.from({ length: N }, (_, i) => classes[Math.floor(i * 3 / N)]);
const batch = cls.map((c) => { const u = rng(); return c === 'class_C' ? (u < 0.6 ? 'b3' : u < 0.8 ? 'b2' : 'b1') : (u < 0.45 ? 'b1' : u < 0.9 ? 'b2' : 'b3'); });
const rin = cls.map(() => Math.round((5.5 + 4 * rng()) * 10) / 10);
const order = Array.from({ length: G }, (_, i) => i);
for (let i = G - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
const nSig = Math.min(30, Math.floor(G / 5)), nBatch = Math.min(10, Math.floor(G / 15));
const classShift = new Map(), batchShift = new Set();
order.slice(0, nSig).forEach((g, k) => { const sh = [0, 0, 0]; const a = k % 3, b = (k + 1) % 3; sh[a] = k % 2 === 0 ? 1.5 : -1.5; if (k % 5 === 0) sh[b] = -sh[a] * 0.8; classShift.set(g, sh); });
order.slice(nSig, nSig + nBatch).forEach((g) => batchShift.add(g));
const mu = Array.from({ length: G }, () => 6 + 4 * rng()), sdg = Array.from({ length: G }, () => 0.5 + 0.7 * rng());
const names = Array.from({ length: G }, (_, g) => 'gene_' + String(g + 1).padStart(G > 999 ? 4 : 3, '0'));
const header = ['sample', 'class', 'batch', 'rin', ...names];
const rows = [];
for (let i = 0; i < N; i++) {
  const ci = classes.indexOf(cls[i]), bi = Number(batch[i][1]) - 1;
  const vals = names.map((_, g) => {
    let m = mu[g]; const sh = classShift.get(g); if (sh) m += sh[ci] * sdg[g]; if (batchShift.has(g)) m += (bi - 1) * 0.8 * sdg[g];
    return (m + sdg[g] * normal()).toFixed(3);
  });
  rows.push([`S${String(i + 1).padStart(N > 99 ? 3 : 2, '0')}`, cls[i], batch[i], rin[i].toFixed(1), ...vals].join(','));
}
const here = dirname(fileURLToPath(import.meta.url));
const out = opt('out', join(here, 'heatmap_demo.csv'));
writeFileSync(out, [header.join(','), ...rows].join('\n') + '\n');
console.log(`wrote ${out} (${N} samples x ${G} genes)`);
