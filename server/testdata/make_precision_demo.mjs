// Seeded generator for testdata/precision_demo.csv (synthetic; no patient data).
//   node testdata/make_precision_demo.mjs        rewrites precision_demo.csv next to this file
// A precision experiment for one assay on three samples (Low about 20, Mid about 100, High about 400 units):
// 20 days, 2 runs per day (run numbers 1 and 2 repeat on every day, so run is nested in day), 2 replicates per run.
// True standard deviations as a percent of the sample mean: repeatability 4, 2 and 1.5; between-run 2.5, 1.2 and 0.8;
// between-day 3, 1.5 and 0 (the High sample has no day effect, so its estimate is often negative and is set to 0).
// Five results are then left out at random so the design is slightly unbalanced. mulberry32 seed 20261109.
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

function rng(seed) { return () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const r = rng(20261109);
const normal = () => { const u = r() || 1e-12, v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
const samples = [
  { name: 'Low', mean: 20, rep: 4, run: 2.5, day: 3 },
  { name: 'Mid', mean: 100, rep: 2, run: 1.2, day: 1.5 },
  { name: 'High', mean: 400, rep: 1.5, run: 0.8, day: 0 },
];
const rows = [];
for (const s of samples) {
  for (let day = 1; day <= 20; day++) {
    const dEff = normal() * s.mean * s.day / 100;
    for (let run = 1; run <= 2; run++) {
      const rEff = normal() * s.mean * s.run / 100;
      for (let rep = 1; rep <= 2; rep++) {
        const y = s.mean + dEff + rEff + normal() * s.mean * s.rep / 100;
        rows.push([s.name, day, run, rep, y]);
      }
    }
  }
}
// leave five results out (not the first of a cell, so every run keeps at least one result)
let dropped = 0;
while (dropped < 5) { const i = Math.floor(r() * rows.length); if (rows[i] && rows[i][3] === 2) { rows[i] = null; dropped++; } }
const out = [['result_id', 'sample', 'day', 'run', 'replicate', 'result']];
let id = 1;
for (const x of rows) if (x) out.push([`P${String(id++).padStart(3, '0')}`, x[0], x[1], x[2], x[3], x[4].toFixed(2)]);
writeFileSync(join(dirname(fileURLToPath(import.meta.url)), 'precision_demo.csv'), out.map((x) => x.join(',')).join('\n') + '\n');
console.log(`wrote ${out.length - 1} rows`);
