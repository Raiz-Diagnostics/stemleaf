// Cases for op classifier (multi-class prediction with nested cross-validation, locked model, predict mode) in
// ui/kit-r-classifier.js against r/op_classifier.R. Every number, the fold assignment of every repeat, the tuning curve and the
// model object must agree to 1e-9. Tables are seeded and synthetic (classifier-data.mjs); the predict cases use the locked
// models in testdata/classifier_models.json (made by testdata/make_classifier_models.mjs from the R op).
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { rng } from '../compare-lib.mjs';
import { synth, noise, featuresOf } from './classifier-data.mjs';

export const cases = [];
const here = dirname(fileURLToPath(import.meta.url));
const models = JSON.parse(readFileSync(join(here, '..', '..', 'testdata', 'classifier_models.json'), 'utf8'));
const add = (label, columns, args, extra = {}) => cases.push({ label: `classifier ${label}`, op: 'classifier', columns, args: { class: 'class', features: featuresOf(columns), ...args }, ...extra });

const T3 = synth({ counts: [12, 12, 12], p: 8, sig: 5, shift: 1.6, seed: 1 });           // 36 samples, 3 classes
const T2 = synth({ counts: [15, 15], p: 8, sig: 4, shift: 1.2, seed: 2 });                // two classes
const T5 = synth({ counts: [8, 8, 8, 8, 8], p: 12, sig: 8, shift: 1.8, seed: 3 });       // five classes
const TU = synth({ counts: [20, 9, 5], p: 8, sig: 5, shift: 1.6, seed: 4 });              // unbalanced
const TW = synth({ counts: [10, 10, 10], p: 60, sig: 6, shift: 1.4, seed: 5 });           // more features than samples
const TM = synth({ counts: [12, 12, 12, 12], p: 10, sig: 6, shift: 1.3, seed: 6 });       // 48 samples, four classes
const small = { folds: 3, n_lambda: 6 };

// ---- shrunken centroids ----
add('centroids default (tuned threshold, nested)', T3, { method: 'centroids' });
add('centroids fixed threshold 0.3', T3, { method: 'centroids', tune: false, param: 0.3 });
add('centroids no shrinkage (fraction 0)', T3, { method: 'centroids', tune: false });
add('centroids two classes', T2, { method: 'centroids' });
add('centroids five classes, 10 thresholds', T5, { method: 'centroids', n_thresholds: 10, folds: 4 });
add('centroids top 4 by F inside the folds', T3, { method: 'centroids', select: 'f', n_select: 4 });
add('centroids top 5 by variance inside the folds', T3, { method: 'centroids', select: 'variance', n_select: 5 });
add('centroids repeated 3 times with seed 11', T3, { method: 'centroids', repeats: 3, seed: 11 });
add('centroids leave-one-out, fixed threshold', T3, { method: 'centroids', loo: true, tune: false, param: 0.2 });
add('centroids grouped by replicate pairs', T3, { method: 'centroids', group: 'grp', folds: 4 });
add('centroids equal priors on unbalanced classes', TU, { method: 'centroids', priors: 'equal' });
add('centroids proportional priors on unbalanced classes', TU, { method: 'centroids' });
add('centroids indeterminate threshold 0.8', T3, { method: 'centroids', threshold: 0.8 });
add('centroids lock', T3, { method: 'centroids', lock: true, threshold: 0.6 });
add('centroids learning curve', T3, { method: 'centroids', learning_curve: true, folds: 3 });
add('centroids more features than samples', TW, { method: 'centroids', folds: 4 });
add('centroids four classes, F selection 6, repeated twice', TM, { method: 'centroids', select: 'f', n_select: 6, repeats: 2, seed: 3 });
{
  const t = synth({ counts: [12, 12, 12], p: 8, sig: 5, shift: 1.6, seed: 8 });
  t.f9 = t.f1.slice(); t.f10 = t.f2.map(() => 4); // a duplicated feature and a constant one
  add('centroids duplicated and constant features', t, { method: 'centroids', select: 'f', n_select: 5 });
}
{
  const t = synth({ counts: [12, 12, 12], p: 8, sig: 5, shift: 1.6, seed: 9 });
  t.class = t.class.map((v, i) => (i % 9 === 4 ? null : v));
  add('centroids rows with a missing class are dropped', t, { method: 'centroids' });
}
{
  const t = synth({ counts: [12, 12, 12], p: 6, sig: 4, shift: 1.6, seed: 10 });
  for (const k of Object.keys(t)) if (/^f\d+$/.test(k)) t[k] = t[k].map((v) => Math.round(Math.exp(v) * 30));
  add('centroids raw-count-like values are flagged', t, { method: 'centroids', tune: false, param: 0.2 });
}

// ---- diagonal LDA ----
add('dlda default', T3, { method: 'dlda' });
add('dlda two classes', T2, { method: 'dlda' });
add('dlda five classes', T5, { method: 'dlda', folds: 4 });
add('dlda equal priors, unbalanced', TU, { method: 'dlda', priors: 'equal' });
add('dlda top 5 by F inside the folds, repeated twice', T3, { method: 'dlda', select: 'f', n_select: 5, repeats: 2, seed: 4 });
add('dlda leave-one-out', T3, { method: 'dlda', loo: true });
add('dlda grouped, lock, threshold 0.7', T3, { method: 'dlda', group: 'grp', lock: true, threshold: 0.7 });
add('dlda more features than samples', TW, { method: 'dlda', select: 'variance', n_select: 20 });
add('dlda learning curve', T3, { method: 'dlda', learning_curve: true });

// ---- linear predictor score ----
add('lps two classes (single score)', T2, { method: 'lps', n_genes: 4 });
add('lps three classes (one against rest)', T3, { method: 'lps', n_genes: 4 });
add('lps all genes weighted (n_genes 0)', T3, { method: 'lps', n_genes: 0 });
add('lps five classes, 6 genes', T5, { method: 'lps', n_genes: 6, folds: 4 });
add('lps equal priors, unbalanced', TU, { method: 'lps', n_genes: 5, priors: 'equal', folds: 4 });
add('lps F selection then the score, repeated', T3, { method: 'lps', select: 'f', n_select: 6, n_genes: 3, repeats: 2, seed: 8 });
add('lps lock', T3, { method: 'lps', n_genes: 5, lock: true });
add('lps more features than samples', TW, { method: 'lps', n_genes: 25, folds: 4 });
add('lps class with fewer than 2 training samples (error)', synth({ counts: [6, 6, 2], p: 6, sig: 3, seed: 12 }), { method: 'lps', folds: 2 });

// ---- k nearest neighbors ----
add('knn default (k tuned, Euclidean, standardized)', T3, { method: 'knn' });
add('knn correlation distance', T3, { method: 'knn', distance: 'correlation' });
add('knn fixed k 3', T3, { method: 'knn', tune: false, param: 3 });
add('knn fixed k larger than the training set', T3, { method: 'knn', tune: false, k: 500 });
add('knn custom grid 1, 5, 25 and no scaling', T3, { method: 'knn', k_grid: [25, 1, 5], knn_scale: false });
add('knn two classes', T2, { method: 'knn' });
add('knn grouped', T3, { method: 'knn', group: 'grp', folds: 4 });
add('knn lock and learning curve', T3, { method: 'knn', lock: true, learning_curve: true, folds: 3 });
{
  const r = rng(77); const t = synth({ counts: [10, 10, 10], p: 6, sig: 4, shift: 1.5, seed: 13 });
  for (const k of Object.keys(t)) if (/^f\d+$/.test(k)) t[k] = t[k].map((v) => Math.round(v * 2) / 2 + (r() < 0 ? 1 : 0)); // heavy ties in the distances
  add('knn with ties in the data (rounded to halves)', t, { method: 'knn', k_grid: [1, 3, 5] });
}
add('knn leave-one-out with fixed k', T3, { method: 'knn', loo: true, tune: false, param: 5 });

// ---- penalized multinomial regression ----
add('logistic default (alpha 0.5, tuned penalty)', T3, { method: 'logistic', ...small });
add('logistic ridge (alpha 0)', T3, { method: 'logistic', alpha: 0, ...small });
add('logistic lasso (alpha 1)', T3, { method: 'logistic', alpha: 1, ...small });
add('logistic two classes', T2, { method: 'logistic', ...small });
add('logistic fixed penalty fraction 0.2', T3, { method: 'logistic', tune: false, param: 0.2, folds: 3 });
add('logistic unbalanced, F selection', TU, { method: 'logistic', select: 'f', n_select: 4, ...small });
add('logistic lock', T3, { method: 'logistic', lock: true, threshold: 0.6, ...small });
add('logistic four classes, grouped', TM, { method: 'logistic', group: 'grp', ...small });
add('logistic more features than samples', synth({ counts: [8, 8, 8], p: 30, sig: 5, shift: 1.5, seed: 14 }), { method: 'logistic', select: 'variance', n_select: 12, ...small });

// ---- no leakage: pure noise features with random labels must give accuracy near chance (1/K) ----
const NZ = noise({ n: 80, K: 4, p: 120, seed: 21 });
const NZ2 = noise({ n: 60, K: 3, p: 40, seed: 22 });
const chance = (K, tol) => (r) => (Math.abs(r.accuracy.estimate - 1 / K) <= tol ? null : `accuracy ${r.accuracy.estimate} is not near chance ${1 / K}`);
add('NOISE centroids (80 samples, 120 features, 4 classes): accuracy near chance', NZ, { method: 'centroids', select: 'f', n_select: 10, repeats: 2 }, { base: { op: 'classifier', check: chance(4, 0.15) } });
add('NOISE dlda with F selection of 5 inside the folds: accuracy near chance', NZ, { method: 'dlda', select: 'f', n_select: 5, repeats: 2 }, { base: { op: 'classifier', check: chance(4, 0.15) } });
add('NOISE knn tuned: accuracy near chance', NZ, { method: 'knn' }, { base: { op: 'classifier', check: chance(4, 0.15) } });
add('NOISE lps with 10 genes: accuracy near chance', NZ, { method: 'lps', n_genes: 10, select: 'f', n_select: 30 }, { base: { op: 'classifier', check: chance(4, 0.15) } });
add('NOISE logistic (60 samples, 40 features, 3 classes): accuracy near chance', NZ2, { method: 'logistic', select: 'f', n_select: 8, ...small }, { base: { op: 'classifier', check: chance(3, 0.18) } });

// ---- predict mode (locked models from testdata/classifier_models.json) ----
{
  const P = synth({ counts: [6, 6, 6], p: 8, sig: 5, shift: 1.6, seed: 31 });
  for (const m of Object.keys(models)) add(`predict with the locked ${m} model`, P, { mode: 'predict', model: models[m], features: undefined });
  add('predict with a stricter threshold override (centroids)', P, { mode: 'predict', model: models.centroids, threshold: 0.99, features: undefined });
  const Pm = { ...P, f3: P.f3.map((v, i) => (i === 2 ? null : v)) };
  add('predict a table with one missing feature value (that row has no prediction)', Pm, { mode: 'predict', model: models.dlda, features: undefined });
  const lacking = { ...P }; delete lacking.f4; delete lacking.f6;
  add('predict when features are missing from the table (error)', lacking, { mode: 'predict', model: models.knn, features: undefined });
  add('predict with something that is not a model (error)', P, { mode: 'predict', model: { kind: 'other' }, features: undefined });
}

// ---- errors ----
add('error: unknown method', T3, { method: 'forest' });
add('error: a single feature', T3, { method: 'dlda', features: ['f1'] });
add('error: the class column is also a feature', T3, { method: 'dlda', features: ['class', 'f1', 'f2'] });
add('error: one class level', { class: ['a', 'a', 'a', 'a', 'a', 'a'], f1: [1, 2, 3, 4, 5, 6], f2: [2, 1, 4, 3, 6, 5] }, { method: 'dlda' });
add('error: a class with one sample', { class: ['a', 'a', 'a', 'b'], f1: [1, 2, 3, 4], f2: [2, 1, 4, 3] }, { method: 'dlda' });
add('error: folds more than the samples', T3, { method: 'dlda', folds: 40 });
add('error: a missing feature value in training', { ...T3, f2: T3.f2.map((v, i) => (i === 5 ? null : v)) }, { method: 'dlda' });
{
  // several features with holes: the error lists them with their counts (8 at most, then "and N more") and points to matrix_transform
  const t = synth({ counts: [12, 12, 12], p: 12, sig: 5, shift: 1.6, seed: 16 });
  for (let j = 1; j <= 10; j++) t[`f${j}`] = t[`f${j}`].map((v, i) => (i % (j + 3) === 0 ? null : v));
  add('error: missing values in ten features are listed with counts (and N more) and matrix_transform impute is suggested', t, { method: 'centroids' });
  const t1 = synth({ counts: [12, 12, 12], p: 6, sig: 3, shift: 1.6, seed: 17 }); t1.f3 = t1.f3.map((v, i) => (i === 2 ? null : v));
  add('error: missing value in one feature uses the singular wording', t1, { method: 'dlda' });
}
add('error: unknown feature column', T3, { method: 'dlda', features: ['f1', 'nope'] });
add('error: tuning impossible with two groups per class', synth({ counts: [4, 4, 4], p: 6, sig: 3, seed: 15 }), { method: 'knn', group: 'grp', folds: 2 });
add('error: threshold above 1', T3, { method: 'dlda', threshold: 1.5 });
add('error: more than 5000 features', Object.fromEntries([['class', ['a', 'a', 'b', 'b']], ...Array.from({ length: 5001 }, (_, j) => [`g${j}`, [1, 2, 3, 4]])]), { method: 'dlda', features: Array.from({ length: 5001 }, (_, j) => `g${j}`) });
add('error: more than 500 samples', { class: Array.from({ length: 501 }, (_, i) => (i % 2 ? 'a' : 'b')), f1: Array.from({ length: 501 }, (_, i) => i), f2: Array.from({ length: 501 }, (_, i) => i % 7) }, { method: 'dlda' });
