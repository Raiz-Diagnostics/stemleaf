// Seeded generator for testdata/class_demo.csv (synthetic; no real people).
//   node testdata/make_class_demo.mjs        rewrites class_demo.csv next to this file
// A small teaching table: 48 invented pupils with a made-up id (K01 to K48), age (11 to 16), sex (F or M, 24 each), height in
// centimeters and weight in kilograms. Height grows about 5.5 cm a year from 135 cm at age 11 with a small shift for M and
// normal noise (SD 6); weight follows height (0.52 kg per cm) with normal noise (SD 5). All values are simulated.
// mulberry32 seed 20261112.
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

function rng(seed) { return () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const r = rng(20261112);
const normal = () => { const u = r() || 1e-12, v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
const rows = [['id', 'age', 'sex', 'height', 'weight']];
for (let i = 0; i < 48; i++) {
  const sex = i % 2 === 0 ? 'F' : 'M';
  const age = 11 + Math.floor(r() * 6);
  const height = 135 + 5.5 * (age - 11) + (sex === 'M' ? 1.5 : 0) + 6 * normal();
  const weight = 0.52 * height - 38 + 5 * normal();
  rows.push([`K${String(i + 1).padStart(2, '0')}`, age, sex, height.toFixed(1), weight.toFixed(1)]);
}
writeFileSync(join(dirname(fileURLToPath(import.meta.url)), 'class_demo.csv'), rows.map((x) => x.join(',')).join('\n') + '\n');
console.log(`wrote ${rows.length - 1} rows`);
