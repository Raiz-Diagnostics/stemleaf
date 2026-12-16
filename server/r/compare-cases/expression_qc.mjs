// Cases for op expression_qc (ui/kit-r-expression_qc.js) against r/op_expression_qc.R: per-sample summaries and RLE,
// density curves, correlation and its clustering, principal components from the samples-by-samples cross-product,
// association with metadata and every advice rule (the advice text must agree exactly).
import { rng, normals } from '../compare-lib.mjs';

export const cases = [];
const add = (label, columns, args) => cases.push({ label, op: 'expression_qc', columns, args });

/** A seeded expression table, samples in rows. opts: classes, batches, signal (class effect), batchShift, outlier (row), counts, tpm, ... */
function table(n, p, seed, o = {}) {
  const r = rng(seed); const nz = () => { const u = r() || 1e-12, v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
  const nc = o.classes ?? 3, nb = o.batches ?? 2; const mean = Array.from({ length: p }, () => 7 + 1.5 * nz());
  const cols = { sample: [], class: [], batch: [], rin: [] };
  const rows = [];
  for (let i = 0; i < n; i++) {
    const cl = o.classOf ? o.classOf(i) : i % nc, ba = o.batchOf ? o.batchOf(i) : (i * 5 + Math.floor(i / nc)) % nb;
    cols.sample.push(`S${String(i + 1).padStart(3, '0')}`); cols.class.push(`C${cl + 1}`); cols.batch.push(`B${ba + 1}`); cols.rin.push(Math.round((6 + 3 * r()) * 10) / 10);
    const off = 0.2 * nz(); const x = [];
    for (let j = 0; j < p; j++) {
      let v = mean[j] + off + 0.4 * nz();
      if (j < (o.signalFeatures ?? 20)) v += (o.signal ?? 0.9) * (((j + cl) % nc) - (nc - 1) / 2);
      if (j >= 40 && j < 40 + (o.batchFeatures ?? 40)) v += (o.batchShift ?? 0) * (ba - (nb - 1) / 2);
      x.push(v);
    }
    if (o.outlier != null && (Array.isArray(o.outlier) ? o.outlier : [o.outlier]).includes(i)) for (let j = 0; j < p; j++) x[j] = mean[j] + (o.outlierSd ?? 2.2) * nz();
    if (o.shiftRow != null && i === o.shiftRow) for (let j = 0; j < p; j++) x[j] += o.shiftBy ?? 2.5;
    rows.push(x);
  }
  if (o.counts) for (const x of rows) for (let j = 0; j < p; j++) x[j] = Math.max(0, Math.round(Math.pow(2, x[j] - 1) * (o.depth ? 1 : 1)));
  if (o.tpm) for (const x of rows) for (let j = 0; j < p; j++) x[j] = Math.round(Math.pow(2, x[j]) * 100) / 100;
  if (o.depthRow != null) for (let j = 0; j < p; j++) rows[o.depthRow][j] = Math.round(rows[o.depthRow][j] * (o.depthFactor ?? 0.2));
  if (o.lowDetect != null) for (let j = 0; j < p; j++) if (j % 3 !== 0) rows[o.lowDetect][j] = 0;
  if (o.round) for (const x of rows) for (let j = 0; j < p; j++) x[j] = Math.round(x[j] * o.round) / o.round;
  if (o.missing) for (const [i, j] of o.missing) rows[i][j] = null;
  for (let j = 0; j < p; j++) cols[`g${String(j + 1).padStart(3, '0')}`] = rows.map((x) => x[j]);
  return cols;
}
const feats = (cols) => Object.keys(cols).filter((k) => /^g\d+$/.test(k));
const base = (cols, extra = {}) => ({ features: feats(cols), class: 'class', batch: 'batch', sample: 'sample', metadata: ['class', 'batch'], metadata_types: ['nominal', 'nominal'], ...extra });

const T1 = table(24, 40, 101); add('eqc basic n=24 p=40 class and batch', T1, base(T1));
add('eqc spearman', T1, base(T1, { cor_method: 'spearman' }));
add('eqc scaled components (correlation PCA)', T1, base(T1, { scale: true }));
add('eqc n_components 2', T1, base(T1, { n_components: 2 }));
add('eqc n_components 10', table(30, 60, 102), base(table(30, 60, 102), { n_components: 10 }));
add('eqc outlier_mads 2', T1, base(T1, { outlier_mads: 2 }));
add('eqc outlier_mads 5', T1, base(T1, { outlier_mads: 5 }));
const T2 = table(30, 80, 103, { outlier: 11 }); add('eqc one outlier sample named in the advice', T2, base(T2));
const T3 = table(36, 80, 104, { outlier: [5, 20], outlierSd: 2.6 }); add('eqc two outlier samples', T3, base(T3));
add('eqc outlier with spearman', T2, base(T2, { cor_method: 'spearman' }));
const T4 = table(30, 100, 105, { batchShift: 2.5, batchFeatures: 50, signal: 0.5 }); add('eqc batch explains a leading component more than class', T4, base(T4));
const T5 = table(30, 100, 106, { signal: 1.6, signalFeatures: 40, batchShift: 0 }); add('eqc class explains PC1, batch does not', T5, base(T5));
const T6 = table(30, 60, 107, { signal: 0.0, batchShift: 0 }); add('eqc class explains nothing (pure noise structure)', T6, base(T6));
const T7 = table(36, 60, 108, { classOf: (i) => Math.floor(i / 12), batchOf: (i) => Math.floor(i / 12), batchShift: 1.5, classes: 3, batches: 3 }); add('eqc class and batch confounded (Cramer V 1)', T7, base(T7));
const T8 = table(40, 50, 109, { classOf: (i) => (i < 30 ? 0 : 1), batchOf: (i) => (i % 3 === 0 ? 0 : i < 30 ? 1 : 0) }); add('eqc unequal class sizes, partial overlap', T8, base(T8));
add('eqc no roles at all', T1, { features: feats(T1), sample: 'sample' });
add('eqc class only', T1, { features: feats(T1), class: 'class', metadata: ['class'], metadata_types: ['nominal'] });
add('eqc batch only (no class: association is a note)', T4, { features: feats(T4), batch: 'batch', metadata: ['batch'], metadata_types: ['nominal'] });
add('eqc continuous metadata column', T4, base(T4, { metadata: ['class', 'batch', 'rin'], metadata_types: ['nominal', 'nominal', 'continuous'] }));
const T9 = table(24, 40, 110); T9.site = T9.sample.map((s) => s); add('eqc metadata with a level per sample is skipped', T9, base(T9, { metadata: ['class', 'batch', 'site'], metadata_types: ['nominal', 'nominal', 'nominal'] }));
const T10 = table(24, 40, 111); T10.run = T10.sample.map(() => 'R1'); T10.const_rin = T10.sample.map(() => 7);
add('eqc one-level and constant metadata skipped', T10, base(T10, { metadata: ['class', 'run', 'const_rin'], metadata_types: ['nominal', 'nominal', 'continuous'] }));
const T11 = table(24, 40, 112); T11.batch[3] = null; T11.batch[9] = ''; T11.rin[4] = null; add('eqc missing metadata values', T11, base(T11, { metadata: ['class', 'batch', 'rin'], metadata_types: ['nominal', 'nominal', 'continuous'] }));
const T12 = table(24, 40, 113, { missing: [[2, 3], [7, 3], [10, 8], [20, 39]] }); add('eqc missing feature values (features with gaps leave the correlation and components)', T12, base(T12));
const T13 = table(24, 40, 114); T13.g005 = T13.g005.map(() => 5); add('eqc constant feature dropped from correlation and components', T13, base(T13));
const T14 = table(20, 30, 115); T14.sample[3] = ''; T14.sample[8] = null; add('eqc blank sample labels become row numbers', T14, base(T14));
const T15 = table(24, 40, 116); add('eqc no sample column', T15, { features: feats(T15), class: 'class', batch: 'batch', metadata: ['class', 'batch'], metadata_types: ['nominal', 'nominal'] });
const C1 = table(30, 60, 117, { counts: true }); add('eqc raw counts: caution with the log2 option', C1, base(C1));
add('eqc raw counts shown on log2(x + 1)', C1, base(C1, { log2: true }));
const C2 = table(30, 60, 118, { counts: true, depthRow: 4, depthFactor: 0.15 }); add('eqc counts with one low-depth sample (library sizes)', C2, base(C2));
const C3 = table(30, 60, 119, { counts: true, depthRow: 4, depthFactor: 0.15 }); add('eqc counts low-depth sample on log2', C3, base(C3, { log2: true }));
const L1 = table(30, 60, 120, { tpm: true }); add('eqc TPM-like linear values: note with the log2 option', L1, base(L1));
add('eqc TPM-like on log2(x + 1)', L1, base(L1, { log2: true }));
add('eqc detect threshold 5 on log-scale values', T1, base(T1, { detect: 5 }));
const D1 = table(30, 90, 121, { lowDetect: 6 }); for (let j = 0; j < 90; j++) { const k = `g${String(j + 1).padStart(3, '0')}`; if (j % 3 !== 0) D1[k][6] = 0; }
add('eqc a sample with few detected features', D1, base(D1, { detect: 0.5 }));
const R1 = table(30, 80, 122, { shiftRow: 8, shiftBy: 3 }); add('eqc a whole-sample shift (RLE median far from the others)', R1, base(R1));
const N1 = table(24, 40, 123); for (const k of feats(N1)) N1[k] = N1[k].map((v) => v - 7); add('eqc negative values (centered, log-like)', N1, base(N1));
const N2 = table(24, 40, 124); for (const k of feats(N2)) N2[k] = N2[k].map((v) => v - 7); add('eqc log2 refused with negative values', N2, base(N2, { log2: true }));
const Z1 = table(24, 40, 125, { round: 1 }); add('eqc ties from rounded values with spearman', Z1, base(Z1, { cor_method: 'spearman' }));
const M1 = table(4, 12, 126); add('eqc minimum n=4', M1, base(M1, { metadata: ['class'], metadata_types: ['nominal'], batch: undefined }));
const M2 = table(8, 3, 127); add('eqc minimum p=3', M2, base(M2));
const B1 = table(60, 300, 128, { classes: 4, batches: 3, signal: 0.9, signalFeatures: 40, batchShift: 1.3, batchFeatures: 120, outlier: 36, outlierSd: 2.4 }); add('eqc demo-like n=60 p=300 four classes, three batches, one outlier', B1, base(B1, { metadata: ['class', 'batch', 'rin'], metadata_types: ['nominal', 'nominal', 'continuous'] }));
const B2 = table(120, 500, 129, { classes: 4, batches: 3, signal: 0.5, batchShift: 0.8, outlier: [17, 90] }); add('eqc n=120 p=500 with two outliers', B2, base(B2));
const B3 = table(30, 60, 130); add('eqc numbers stored as text in features', Object.fromEntries(Object.entries(B3).map(([k, v]) => [k, /^g\d+$/.test(k) ? v.map((x) => String(x)) : v])), base(B3));
const K1 = table(12, 40, 131); for (const k of feats(K1)) K1[k] = K1[k].map((v, i) => 5 + 0.3 * K1.rin[i] + 0.0 * v + (k === 'g001' ? 0.001 * i : 0)); add('eqc nearly rank-one data (components drop)', K1, base(K1, { n_components: 6 }));

// errors
const E0 = table(3, 10, 140); add('eqc error: three samples', E0, base(E0));
const E1 = table(10, 2, 141); add('eqc error: two features', E1, base(E1));
const E2 = table(10, 10, 142); for (const k of feats(E2)) E2[k] = E2[k].map(() => null); add('eqc error: every value missing', E2, base(E2));
const E3 = table(10, 10, 143); for (const k of feats(E3)) E3[k][2] = 4; add('eqc error: a sample with the same value in every feature', E3, base(E3));
add('eqc error: unknown correlation method', T1, base(T1, { cor_method: 'kendall' }));
add('eqc error: outlier_mads not above 0', T1, base(T1, { outlier_mads: 0 }));
const E4 = table(10, 10, 144); for (const k of feats(E4)) E4[k] = E4[k].map((v, i) => (i % 2 ? null : v)); add('eqc error: no feature complete in every sample', E4, base(E4));
add('eqc error: unknown feature column', T1, base(T1, { features: ['g001', 'g002', 'nope'] }));
add('eqc error: metadata length mismatch', T1, base(T1, { metadata_types: ['nominal'] }));
