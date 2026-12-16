// Fixtures for the predict-mode harness cases: one locked model per method, fitted by the R op on a small seeded table
// (3 classes, 8 features; synthetic). Run after changing the op's model format:
//   node testdata/make_classifier_models.mjs     rewrites classifier_models.json next to this file
// The harness (r/compare-cases/classifier.mjs) feeds these models to both R and the JavaScript port.
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runR } from '../lib/r.mjs';
import { synth } from '../r/compare-cases/classifier-data.mjs';

const t = synth({ counts: [10, 10, 10], p: 8, sig: 5, shift: 1.6, seed: 71 });
const features = Object.keys(t).filter((k) => /^f\d+$/.test(k));
const out = {};
for (const method of ['centroids', 'lps', 'dlda', 'knn', 'logistic']) {
  const r = await runR('classifier', t, { class: 'class', features, method, folds: 3, seed: 5, lock: true, threshold: 0.5, n_lambda: 6, k_grid: [1, 3, 5] }, { timeoutMs: 300000 });
  if (r.error) throw new Error(`${method}: ${r.error}`);
  out[method] = r.model;
}
writeFileSync(join(dirname(fileURLToPath(import.meta.url)), 'classifier_models.json'), JSON.stringify(out));
console.log('wrote models for', Object.keys(out).join(', '));
