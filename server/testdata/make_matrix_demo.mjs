// Seeded generator for testdata/matrix_demo.csv and testdata/matrix_demo_samples.csv: a synthetic count-like expression
// matrix, 2,000 genes by 12 samples in three groups of four. No patient data; every number is simulated.
//   node testdata/make_matrix_demo.mjs      rewrites both files (the same bytes every time)
// Model: gene mean mu_g (log-normal), sample size factors (0.55 to 1.7, plus a composition bias in group B), a log2 fold change of
// +-1.5 on 120 genes per treated group, negative binomial counts (gamma-Poisson, dispersion 0.1), a few genes expressed at zero.
// matrix_demo.csv columns: gene_id, biotype (text), length (continuous annotation), then the 12 sample columns.
// matrix_demo_samples.csv columns: sample, group, batch, rin (the sample metadata for matrix_to_long and transpose).
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SEED = 20261109;
let s = SEED;
function rng() { s |= 0; s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }
const normal = () => { const u = rng() || 1e-12, v = rng(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
function gamma(shape) { // Marsaglia and Tsang (2000), shape >= 1 after the boost for shape < 1
  if (shape < 1) return gamma(shape + 1) * Math.pow(rng() || 1e-12, 1 / shape);
  const d = shape - 1 / 3, c = 1 / Math.sqrt(9 * d);
  for (;;) { let x, v; do { x = normal(); v = 1 + c * x; } while (v <= 0); v = v * v * v; const u = rng(); if (u < 1 - 0.0331 * x ** 4 || Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v; }
}
function poisson(lambda) { // Knuth below 30, a rounded normal approximation above (this is simulated data, not a sampler under test)
  if (lambda < 30) { const L = Math.exp(-lambda); let k = 0, p = 1; do { k++; p *= rng(); } while (p > L); return k - 1; }
  return Math.max(0, Math.round(lambda + Math.sqrt(lambda) * normal()));
}
const G = 2000, groups = ['ctrl', 'trtA', 'trtB'], per = 4, disp = 0.1;
const samples = []; for (const g of groups) for (let k = 1; k <= per; k++) samples.push({ name: `${g}_${k}`, group: g });
const sizeF = samples.map(() => 0.55 + 1.15 * rng());
const batch = samples.map((_, i) => (i % 2 === 0 ? 'b1' : 'b2'));
const rin = samples.map(() => Math.round((6 + 3.5 * rng()) * 10) / 10);
const mu = Array.from({ length: G }, () => Math.exp(3.2 + 1.9 * normal()));
const effect = groups.map(() => new Float64Array(G));
for (const gi of [1, 2]) { const pick = new Set(); while (pick.size < 120) pick.add(Math.floor(rng() * G)); for (const g of pick) effect[gi][g] = rng() < 0.5 ? 1.5 : -1.5; }
const biotypes = ['protein_coding', 'protein_coding', 'protein_coding', 'lncRNA', 'pseudogene'];
const rows = [];
for (let g = 0; g < G; g++) {
  const silent = g % 400 === 399; // five genes with no expression at all
  const counts = samples.map((sm, j) => {
    if (silent) return 0;
    const gi = groups.indexOf(sm.group); const m = mu[g] * sizeF[j] * Math.pow(2, effect[gi][g]) * (sm.group === 'trtB' && g < 150 ? 1.6 : 1);
    return poisson(gamma(1 / disp) * (m * disp));
  });
  rows.push([`GENE${String(g + 1).padStart(4, '0')}`, biotypes[Math.floor(rng() * biotypes.length)], String(300 + Math.floor(rng() * 9000)), ...counts.map(String)]);
}
const here = dirname(fileURLToPath(import.meta.url));
writeFileSync(join(here, 'matrix_demo.csv'), [['gene_id', 'biotype', 'length', ...samples.map((x) => x.name)].join(','), ...rows.map((r) => r.join(','))].join('\n') + '\n');
writeFileSync(join(here, 'matrix_demo_samples.csv'), ['sample,group,batch,rin', ...samples.map((x, i) => `${x.name},${x.group},${batch[i]},${rin[i]}`)].join('\n') + '\n');
console.log(`wrote matrix_demo.csv (${G} genes x ${samples.length} samples) and matrix_demo_samples.csv`);
