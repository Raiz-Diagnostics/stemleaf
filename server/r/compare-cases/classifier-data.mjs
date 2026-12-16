// Seeded synthetic tables for the classifier harness cases and the predict fixtures.
import { normals } from '../compare-lib.mjs';

export const cases = []; // compare.mjs loads every file here and reads `cases`

const r3 = (v) => Math.round(v * 1000) / 1000;
/** counts per class, p features of which `sig` carry a shift of `shift` SD in one class (feature j raises class j mod K). */
export function synth({ counts = [12, 12, 12], p = 8, sig = 4, shift = 1.5, seed = 1, names = null } = {}) {
  const K = counts.length, cls = [], kOf = [];
  counts.forEach((c, k) => { for (let i = 0; i < c; i++) { cls.push(names ? names[k] : String.fromCharCode(65 + k)); kOf.push(k); } });
  const n = cls.length, t = { class: cls };
  for (let j = 0; j < p; j++) { const v = normals(n, seed * 1000 + j, 5 + j * 0.1, 1); if (j < sig) for (let i = 0; i < n; i++) if (kOf[i] === j % K) v[i] += shift; t[`f${j + 1}`] = v.map(r3); }
  t.batch = cls.map((_, i) => `b${(i % 3) + 1}`);
  t.grp = cls.map((_, i) => `g${Math.floor(i / 2)}`);
  return t;
}
/** the same table with random class labels (a permutation by a seeded sort) so no feature carries signal. */
export function noise({ n = 120, K = 4, p = 200, seed = 7 } = {}) {
  const t = { class: [] };
  const u = normals(n, seed * 31 + 5, 0, 1);
  const order = u.map((v, i) => [v, i]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
  const lab = new Array(n); order.forEach((i, rank) => { lab[i] = String.fromCharCode(65 + (rank % K)); });
  t.class = lab;
  for (let j = 0; j < p; j++) t[`f${j + 1}`] = normals(n, seed * 1000 + j, 8, 1.5).map(r3);
  return t;
}
export const featuresOf = (t) => Object.keys(t).filter((k) => /^f\d+$/.test(k));
