// Seeded generator for the two classifier demo tables (synthetic; no real expression data anywhere).
//   node testdata/make_classifier_demo.mjs        rewrites classifier_demo.csv (hard) and classifier_demo_easy.csv next to this file
//
// classifier_demo_easy.csv (the original demo): a made-up log-scale expression table with 4 classes (A to D, 30 samples each, 120
// samples) and 200 genes (G001 to G200), of which 30 carry class signal (genes G001 to G030, in blocks: 8 for class A, 8 for B, 7 for
// C, 7 for D, each raised in its own class by 1.0 to 2.0 within-class standard deviations, and class A and B share a small second
// block), and a batch column (b1 to b3) that shifts 40 other genes (G101 to G140) by up to 0.6, with the batch mix tilted a little by
// class. Noise is normal. mulberry32 seed 20261110. Cross-validated accuracy of the default method is above 0.9.
//
// classifier_demo.csv (the hard one, so that the indeterminate zone, the calibration plot and the confusion matrix show something
// real): the same layout (sample_id, class, batch, G001 to G200) with
//   - weaker, uneven class signal (shifts of 0.7 to 1.6 within-class standard deviations on the same 30 genes, the shifts of each gene
//     drawn separately), plus two shared blocks of 6 genes (G031 to G036 raised 1.0 in both A and B, G037 to G042 raised 1.0 in both C
//     and D) so neighboring classes are partly alike;
//   - sample-to-sample strength: each sample carries its class signal at a strength that varies around 1 (a few samples are weak),
//     and about one sample in nine is an atypical case whose signal is half its own class and half a neighboring class;
//   - a batch effect partly confounded with one class: each class draws its batch at random and class D draws b3 with probability 0.7 (the others 0.2 to 0.3; 17 of the 30 D samples and 4 to 8 of the 30 samples of each other class are in b3), and batch b3 shifts 40
//     genes (G101 to G140) up by 0.4 to 1.0 standard deviations (b2 shifts them by up to 0.5 either way), so a classifier that
//     uses those genes learns "b3" as "D" and the batch is part of what a cross-validation estimate cannot separate from biology.
// mulberry32 seed 20261111. Cross-validated accuracy of the default method (shrunken centroids, 5-fold, seed 3) is about 0.83; other
// methods give 0.72 (k nearest neighbors) to 0.89 (diagonal LDA); plain/classifier.mjs checks the range 0.80 to 0.90 for the default.
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
function rng(seed) { return () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const P = 200, PER = 30, classes = ['A', 'B', 'C', 'D'];
const geneName = (g) => 'G' + String(g + 1).padStart(3, '0');

// ---------------------------------------------------------------------------------------------------------------- the easy table
function easy() {
  const r = rng(20261110);
  const normal = () => { const u = r() || 1e-12, v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
  const base = Array.from({ length: P }, () => 7 + 1.5 * normal());
  const sd = Array.from({ length: P }, () => 0.5 + 0.5 * r());
  const shift = Array.from({ length: P }, () => [0, 0, 0, 0]);
  const blocks = [[0, 8, 0], [8, 16, 1], [16, 23, 2], [23, 30, 3]];
  for (const [a, b, c] of blocks) for (let g = a; g < b; g++) shift[g][c] = 1.0 + r();
  for (let g = 0; g < 4; g++) { shift[g][1] = 0.6; shift[g + 8][0] = 0.6; } // a small shared block
  const batchShift = Array.from({ length: P }, (_, g) => (g >= 100 && g < 140 ? [0, 0.6 * (r() - 0.5) * 2, 0.6 * (r() - 0.5) * 2] : [0, 0, 0]));
  const mix = [[0.5, 0.3, 0.2], [0.3, 0.4, 0.3], [0.2, 0.3, 0.5], [0.4, 0.3, 0.3]];
  const pickBatch = (c) => { const u = r(); let acc = 0; for (let b = 0; b < 3; b++) { acc += mix[c][b]; if (u < acc) return b; } return 2; };
  const rows = [['sample_id', 'class', 'batch', ...Array.from({ length: P }, (_, g) => geneName(g))]];
  let id = 1;
  const order = [];
  for (let c = 0; c < 4; c++) for (let i = 0; i < PER; i++) order.push(c);
  for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
  for (const c of order) {
    const b = pickBatch(c);
    const vals = Array.from({ length: P }, (_, g) => (base[g] + sd[g] * (shift[g][c] + normal()) + batchShift[g][b]).toFixed(3));
    rows.push([`S${String(id++).padStart(3, '0')}`, classes[c], `b${b + 1}`, ...vals]);
  }
  return rows;
}

// ---------------------------------------------------------------------------------------------------------------- the hard table
const HARD = { shift: 2, noiseSd: 1, atypical: 1 / 9 };
export function hard(opts = {}) {
  const o = { ...HARD, ...opts };
  const r = rng(20261111);
  const normal = () => { const u = r() || 1e-12, v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
  const base = Array.from({ length: P }, () => 7 + 1.5 * normal());
  const sd = Array.from({ length: P }, () => 0.5 + 0.5 * r());
  const shift = Array.from({ length: P }, () => [0, 0, 0, 0]);
  const blocks = [[0, 8, 0], [8, 16, 1], [16, 23, 2], [23, 30, 3]];
  for (const [a, b, c] of blocks) for (let g = a; g < b; g++) shift[g][c] = o.shift * (0.35 + 0.45 * r());
  for (let g = 30; g < 36; g++) { shift[g][0] = o.shift * 0.5; shift[g][1] = o.shift * 0.5; } // A and B overlap
  for (let g = 36; g < 42; g++) { shift[g][2] = o.shift * 0.5; shift[g][3] = o.shift * 0.5; } // C and D overlap
  const batchShift = Array.from({ length: P }, (_, g) => (g >= 100 && g < 140 ? [0, 0.5 * (r() - 0.5) * 2, 0.4 + 0.6 * r()] : [0, 0, 0]));
  // batch mix by class (b1, b2, b3): A mostly b1, B and C mostly b2, D mostly b3 (probability 0.7)
  const mix = [[0.5, 0.3, 0.2], [0.3, 0.5, 0.2], [0.3, 0.5, 0.2], [0.1, 0.2, 0.7]];
  const pickBatch = (c) => { const u = r(); let acc = 0; for (let b = 0; b < 3; b++) { acc += mix[c][b]; if (u < acc) return b; } return 2; };
  const neighbor = [1, 0, 3, 2];
  const rows = [['sample_id', 'class', 'batch', ...Array.from({ length: P }, (_, g) => geneName(g))]];
  let id = 1;
  const order = [];
  for (let c = 0; c < 4; c++) for (let i = 0; i < PER; i++) order.push(c);
  for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
  for (const c of order) {
    const b = pickBatch(c);
    const strength = Math.max(0.15, 1 + 0.35 * normal());
    const atyp = r() < o.atypical;
    const n2 = neighbor[c];
    const vals = Array.from({ length: P }, (_, g) => {
      const sig = atyp ? 0.5 * shift[g][c] + 0.5 * shift[g][n2] : shift[g][c];
      return (base[g] + sd[g] * (strength * sig + o.noiseSd * normal()) + batchShift[g][b]).toFixed(3);
    });
    rows.push([`S${String(id++).padStart(3, '0')}`, classes[c], `b${b + 1}`, ...vals]);
  }
  return rows;
}

const toCsv = (rows) => rows.map((x) => x.join(',')).join('\n') + '\n';
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  writeFileSync(join(dir, 'classifier_demo_easy.csv'), toCsv(easy()));
  const h = hard();
  writeFileSync(join(dir, 'classifier_demo.csv'), toCsv(h));
  console.log(`wrote ${h.length - 1} rows, ${P} genes, twice (classifier_demo_easy.csv, classifier_demo.csv)`);
}
