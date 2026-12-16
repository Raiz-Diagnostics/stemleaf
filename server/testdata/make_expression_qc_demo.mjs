// Seeded generator for testdata/expression_qc_demo.csv (synthetic; no patient data, no real expression values).
//   node testdata/make_expression_qc_demo.mjs        rewrites expression_qc_demo.csv next to this file
// A made-up log2 expression table, samples in rows: 60 samples, a `class` column with four levels (Subtype_A, Subtype_B, Subtype_C,
// Subtype_D; 15 each), a `batch` column with three levels (B1, B2, B3), and 300 features G001 to G300.
//   Feature means are normal (mean 7, SD 1.6); every sample adds noise with SD 0.45 and a small sample offset (SD 0.15).
//   Class signal: features G001 to G040 differ by class (one of six fixed patterns of -1, 0 or +1, times 0.9).
//   Batch effect: features G101 to G220 (a block of 120) are shifted up by 1.3 in B2 and down by 1.0 in B3.
//   Outlier: sample S037 has its profile replaced by the feature means plus noise with SD 2.4 (much weaker agreement
//   with every other sample). Batches are not confounded with class (each class is spread over the three batches).
// mulberry32 seed 20261109 (the generator the other demo tables use).
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

function rng(seed) { return () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const r = rng(20261109);
const normal = () => { const u = r() || 1e-12, v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
const P = 300, CLASSES = ['Subtype_B', 'Subtype_A', 'Subtype_C', 'Subtype_D'], BATCHES = ['B1', 'B2', 'B3'];
const PATTERN = [[1, -1, 0, 0], [-1, 1, 0, 0], [0, 0, 1, -1], [0, 0, -1, 1], [1, 0, -1, 0], [0, 1, 0, -1]]; // one row per feature group
const mean = Array.from({ length: P }, () => 7 + 1.6 * normal());
const pat = Array.from({ length: P }, (_, j) => (j < 40 ? PATTERN[j % PATTERN.length] : null));
const OUT = 36; // zero-based row of sample S037
const rows = [];
for (let i = 0; i < 60; i++) {
  const cls = i % 4, batch = (i * 7 + Math.floor(i / 4)) % 3; // spreads every class over the batches
  const off = 0.15 * normal();
  const x = Array.from({ length: P }, (_, j) => {
    let v = mean[j] + off + 0.45 * normal();
    if (pat[j]) v += 0.9 * pat[j][cls];
    if (j >= 100 && j < 220) v += batch === 1 ? 1.3 : batch === 2 ? -1.0 : 0;
    return v;
  });
  if (i === OUT) for (let j = 0; j < P; j++) x[j] = mean[j] + 2.4 * normal();
  rows.push({ id: `S${String(i + 1).padStart(3, '0')}`, cls: CLASSES[cls], batch: BATCHES[batch], x });
}
const head = ['sample', 'class', 'batch', ...Array.from({ length: P }, (_, j) => `G${String(j + 1).padStart(3, '0')}`)];
const lines = [head.join(',')].concat(rows.map((q) => [q.id, q.cls, q.batch, ...q.x.map((v) => v.toFixed(3))].join(',')));
writeFileSync(join(dirname(fileURLToPath(import.meta.url)), 'expression_qc_demo.csv'), lines.join('\n') + '\n');
const tab = {}; for (const q of rows) tab[`${q.cls}/${q.batch}`] = (tab[`${q.cls}/${q.batch}`] || 0) + 1;
console.log(`wrote ${rows.length} samples, ${P} features`, tab);
