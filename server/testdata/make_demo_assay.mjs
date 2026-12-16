// Seeded generator for testdata/demo_assay.csv (synthetic; no patient data).
//   node testdata/make_demo_assay.mjs        rewrites demo_assay.csv next to this file
// A made-up assay run by three operators (Op1 to Op3) on two days, 10 samples per operator and day (60 rows, S001 to S060).
// conc_copies cycles through 1, 10, 100, 1000 and 10000; signal follows a four-parameter logistic in the concentration
// (top 2.45, midpoint 120, slope 1) with normal noise (SD 0.04, never below 0.01). Truth is positive for about 60 percent of
// samples (subtype A or B) and the rest are negative (subtype none). The two Ct columns sit near 22.4 (positive) or 24.3
// (negative), method B about 0.5 higher than method A; classifier_score is higher for positives on average; about one
// sample in 12 fails QC. Every value is simulated. mulberry32 seed 20261112.
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

function rng(seed) { return () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const r = rng(20261112);
const normal = () => { const u = r() || 1e-12, v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
const clip = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const rows = [['sample', 'operator', 'day', 'run', 'truth', 'subtype', 'conc_copies', 'signal', 'ct_method_a', 'ct_method_b', 'classifier_score', 'qc']];
const concs = [1, 10, 100, 1000, 10000];
let n = 0;
for (let op = 1; op <= 3; op++) {
  for (let day = 1; day <= 2; day++) {
    for (let k = 0; k < 10; k++) {
      n++;
      const conc = concs[k % 5];
      const pos = r() < 0.6;
      const subtype = pos ? (r() < 0.5 ? 'A' : 'B') : 'none';
      const signal = clip(2.45 / (1 + 120 / conc) + 0.04 * normal(), 0.01, 3);
      const ctA = (pos ? 22.4 : 24.3) + 0.5 * normal();
      const ctB = ctA + 0.5 + 0.4 * normal();
      const score = clip((pos ? 0.68 : 0.36) + 0.2 * normal(), 0.01, 0.999);
      rows.push([`S${String(n).padStart(3, '0')}`, `Op${op}`, day, n, pos ? 'positive' : 'negative', subtype, conc, signal.toFixed(3), ctA.toFixed(2), ctB.toFixed(2), score.toFixed(3), r() < 0.083 ? 'fail' : 'pass']);
    }
  }
}
writeFileSync(join(dirname(fileURLToPath(import.meta.url)), 'demo_assay.csv'), rows.map((x) => x.join(',')).join('\n') + '\n');
console.log(`wrote ${rows.length - 1} rows`);
