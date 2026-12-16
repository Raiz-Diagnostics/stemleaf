// Seeded generator for testdata/classification_demo.csv (synthetic; no patient data, no real expression data).
//   node testdata/make_classification_demo.mjs        rewrites classification_demo.csv next to this file
// A four-class assay (Subtype_A 50, Subtype_B 30, Subtype_C 20, Subtype_D 40 samples) measured in three runs (two sites, three operators):
// each sample has its own margin for its true class and a confuser class it can drift toward; each run adds noise to the
// class scores; the call is the class with the largest softmax probability, and "Indeterminate" when that probability is
// below 0.5. About one sample in twelve was measured in only two runs. mulberry32 seed 20261110.
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

function rng(seed) { return () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const r = rng(20261110);
const normal = () => { const u = r() || 1e-12, v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
const classes = ['Subtype_A', 'Subtype_B', 'Subtype_C', 'Subtype_D'];
const counts = [50, 30, 20, 40];
const confuser = { Subtype_A: 'Subtype_B', Subtype_B: 'Subtype_A', Subtype_C: 'Subtype_A', Subtype_D: 'Subtype_B' };
const runs = [{ name: 'Run 1', site: 'Site A', operator: 'op1' }, { name: 'Run 2', site: 'Site A', operator: 'op2' }, { name: 'Run 3', site: 'Site B', operator: 'op3' }];
const samples = [];
let id = 1;
classes.forEach((c, k) => {
  for (let i = 0; i < counts[k]; i++) {
    samples.push({ id: `S${String(id++).padStart(3, '0')}`, truth: c, margin: 3.0 + 1.0 * normal(), drift: Math.abs(normal()) * 0.9, skip: r() < 1 / 12 ? Math.floor(r() * 3) : -1 });
  }
});
const rows = [['sample_id', 'run', 'site', 'operator', 'truth', 'call', ...classes.map((c) => `p_${c}`)]];
runs.forEach((run, ri) => {
  for (const s of samples) {
    if (s.skip === ri) continue;
    const z = classes.map((c) => (c === s.truth ? s.margin : 0) + (c === confuser[s.truth] ? s.drift : 0) + 0.6 * normal() + (run.name === 'Run 3' && c === 'Subtype_C' ? -0.3 : 0));
    const mx = Math.max(...z), e = z.map((v) => Math.exp(v - mx)), tot = e.reduce((a, b) => a + b, 0), p = e.map((v) => v / tot);
    const top = p.indexOf(Math.max(...p));
    const call = p[top] < 0.5 ? 'Indeterminate' : classes[top];
    rows.push([s.id, run.name, run.site, run.operator, s.truth, call, ...p.map((v) => v.toFixed(4))]);
  }
});
writeFileSync(join(dirname(fileURLToPath(import.meta.url)), 'classification_demo.csv'), rows.map((x) => x.join(',')).join('\n') + '\n');
console.log(`wrote ${rows.length - 1} rows`);
