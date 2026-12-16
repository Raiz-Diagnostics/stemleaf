// Seeded generator for testdata/reference_interval_demo.csv (synthetic; no patient data).
//   node testdata/make_reference_interval_demo.mjs        rewrites reference_interval_demo.csv next to this file
// A made-up healthy-subject study of 240 adults (120 female, 120 male), mulberry32 seed 20261109:
//   creatinine_mg_dl  normal, mean 0.72 (F) or 0.95 (M), SD 0.11 / 0.13: the sexes differ enough that partitioning is recommended
//   alt_u_l           right-skewed (log-normal, median 20 F / 24 M): the log or Box-Cox transform fits better than the raw scale
//   hemoglobin_g_dl   normal, mean 13.4 F / 14.9 M but with one planted outlier on each side (rows 17 and 203) so the outlier flags have something to show
// The values are invented; they do not describe any real population.
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

function rng(seed) { return () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const r = rng(20261109);
const normal = () => { const u = r() || 1e-12, v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
const rows = [['subject_id', 'sex', 'age', 'creatinine_mg_dl', 'alt_u_l', 'hemoglobin_g_dl']];
for (let i = 0; i < 240; i++) {
  const female = i % 2 === 0;
  const age = 20 + Math.floor(r() * 50);
  const crea = (female ? 0.72 : 0.95) + normal() * (female ? 0.11 : 0.13);
  const alt = Math.exp(Math.log(female ? 20 : 24) + normal() * 0.38);
  let hb = (female ? 13.4 : 14.9) + normal() * (female ? 0.9 : 0.95);
  if (i === 17) hb = 17.9;
  if (i === 203) hb = 8.9;
  rows.push([`S${String(i + 1).padStart(3, '0')}`, female ? 'F' : 'M', age, crea.toFixed(2), alt.toFixed(1), hb.toFixed(1)]);
}
writeFileSync(join(dirname(fileURLToPath(import.meta.url)), 'reference_interval_demo.csv'), rows.map((x) => x.join(',')).join('\n') + '\n');
console.log(`wrote ${rows.length - 1} rows`);
