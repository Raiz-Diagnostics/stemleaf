// Seeded generator for testdata/lod_demo.csv: a synthetic detection-capability study with three blocks in one table,
// so every mode of the Limit of Detection tile has data. No patient data; every number is simulated.
//   node testdata/make_lod_demo.mjs        rewrites testdata/lod_demo.csv (the same bytes every time)
// Columns: study (classical, probit, loq), lot, sample, type (blank or low), conc (copies/mL), result (signal),
// detected (detected / not detected), assigned (the reference value of a quantitation level).
// Each mode uses the columns it needs and drops rows where they are empty, so one table serves all three.
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SEED = 20261109;
let s = SEED;
function rng() { s |= 0; s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }
function normal(m = 0, sd = 1) { const u = rng() || 1e-12, v = rng(); return m + sd * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }
const pnorm = (z) => { // Abramowitz and Stegun 26.2.17, error below 7.5e-8, plenty for a simulation
  const t = 1 / (1 + 0.2316419 * Math.abs(z)), d = 0.3989422804014327 * Math.exp(-z * z / 2);
  const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return z > 0 ? 1 - p : p;
};
const rows = [];
const add = (r) => rows.push({ study: '', lot: '', sample: '', type: '', conc: '', result: '', detected: '', assigned: '', ...r });
const r3 = (v) => (Math.round(v * 1000) / 1000).toFixed(3);

// Block 1: classical LoB and LoD. 20 blanks per lot, five low-level samples with 12 results each (4 per lot).
const lots = ['A', 'B', 'C'], lotShift = { A: 0, B: 0.012, C: -0.006 };
for (const lot of lots) for (let i = 0; i < 20; i++) add({ study: 'classical', lot, sample: "blank", type: 'blank', result: r3(Math.max(0, normal(0.1 + lotShift[lot], 0.04))) });
const lowMeans = { low1: 0.2, low2: 0.21, low3: 0.23, low4: 0.25, low5: 0.22 };
for (const [name, m] of Object.entries(lowMeans)) for (const lot of lots) for (let i = 0; i < 4; i++) add({ study: 'classical', lot, sample: name, type: 'low', result: r3(Math.max(0, normal(m + lotShift[lot], 0.05))) });

// Block 2: hit rate. 20 replicates per level; the true curve is probit in log10 concentration (median 8 copies/mL,
// scale 0.5 log10), plus a 1 percent false-positive rate at zero.
for (const c of [0, 2, 5, 10, 20, 40, 80, 160]) for (let i = 0; i < 20; i++) {
  const p = c === 0 ? 0.01 : pnorm((Math.log10(c) - Math.log10(8)) / 0.5);
  add({ study: 'probit', conc: c, detected: rng() < p ? 'detected' : 'not detected' });
}

// Block 3: quantitation. Eight replicates per level; mean 2 percent above the assigned value, SD = sqrt(1.5^2 + (0.06 conc)^2).
for (const c of [2, 5, 10, 20, 50, 100, 200]) for (let i = 0; i < 8; i++)
  add({ study: 'loq', conc: c, assigned: c, result: (Math.round(normal(1.02 * c, Math.sqrt(1.5 ** 2 + (0.06 * c) ** 2)) * 100) / 100).toFixed(2) });

const cols = ['study', 'lot', 'sample', 'type', 'conc', 'result', 'detected', 'assigned'];
const csv = [cols.join(','), ...rows.map((r) => cols.map((c) => r[c]).join(','))].join('\n') + '\n';
writeFileSync(join(dirname(fileURLToPath(import.meta.url)), 'lod_demo.csv'), csv);
console.log(`lod_demo.csv: ${rows.length} rows`);
