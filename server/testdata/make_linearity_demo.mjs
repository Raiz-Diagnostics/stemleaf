// Seeded generator for testdata/linearity_demo.csv (synthetic; no patient data).
//   node testdata/make_linearity_demo.mjs        rewrites linearity_demo.csv next to this file
// A reportable-range study of two analytes at eight equally spaced assigned values (20 to 160) in triplicate:
//   Analyte A answers linearly (measured = 1 + 1.01 x), Analyte B compresses above 80 (about 16 percent low at 160).
// Noise is normal with SD 0.4 + 1.5 percent of the assigned value. mulberry32 seed 20261109.
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

function rng(seed) { return () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const r = rng(20261109);
const normal = () => { const u = r() || 1e-12, v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
const truth = { 'Analyte A': (x) => 1 + 1.01 * x, 'Analyte B': (x) => x - 0.004 * Math.max(0, x - 80) ** 2 };
const rows = [['sample_id', 'analyte', 'level', 'assigned', 'replicate', 'measured']];
let id = 1;
for (const analyte of Object.keys(truth)) {
  for (let lv = 1; lv <= 8; lv++) {
    const assigned = 20 * lv;
    for (let rep = 1; rep <= 3; rep++) {
      const y = truth[analyte](assigned) + normal() * (0.4 + 0.015 * assigned);
      rows.push([`L${String(id++).padStart(3, '0')}`, analyte, lv, assigned, rep, y.toFixed(2)]);
    }
  }
}
writeFileSync(join(dirname(fileURLToPath(import.meta.url)), 'linearity_demo.csv'), rows.map((x) => x.join(',')).join('\n') + '\n');
console.log(`wrote ${rows.length - 1} rows`);
