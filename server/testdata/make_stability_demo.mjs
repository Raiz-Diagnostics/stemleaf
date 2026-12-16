// Seeded generator for testdata/stability_demo.csv (synthetic; no patient data).
//   node testdata/make_stability_demo.mjs        rewrites stability_demo.csv next to this file
// A shelf-life study of a reagent: potency (percent of label claim) of three lots at 0, 3, 6, 9, 12 and 18 months, two
// vials per time. Lots A and B lose about 0.25 and 0.30 percentage points a month, Lot C degrades faster (about 0.70).
// Starting levels differ a little between lots. Noise is normal with SD 0.6. mulberry32 seed 20261109.
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

function rng(seed) { return () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const r = rng(20261109);
const normal = () => { const u = r() || 1e-12, v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
const lots = { 'Lot A': { start: 100.4, slope: -0.25 }, 'Lot B': { start: 99.6, slope: -0.30 }, 'Lot C': { start: 100.1, slope: -0.70 } };
const rows = [['sample_id', 'lot', 'month', 'vial', 'potency']];
let id = 1;
for (const [lot, p] of Object.entries(lots)) {
  for (const month of [0, 3, 6, 9, 12, 18]) {
    for (let vial = 1; vial <= 2; vial++) {
      rows.push([`S${String(id++).padStart(3, '0')}`, lot, month, vial, (p.start + p.slope * month + 0.6 * normal()).toFixed(2)]);
    }
  }
}
writeFileSync(join(dirname(fileURLToPath(import.meta.url)), 'stability_demo.csv'), rows.map((x) => x.join(',')).join('\n') + '\n');
console.log(`wrote ${rows.length - 1} rows`);
