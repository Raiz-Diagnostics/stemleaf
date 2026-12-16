// Cases for the response_screening op (ui/kit-r-response_screening.js against r/op_response_screening.R): the gene_
// columns of testdata/measures.csv by group and by qc with every test, the pattern selection tools/response_screening.mjs
// does, seeded synthetic tables of 200 columns (20 with a shift) under each FDR method, paired data, a continuous X
// (Pearson and Spearman), ties, missing values, constant and empty columns, the detail block and the errors.
import { measures, col, normals, rng, round1 } from '../compare-lib.mjs';

export const cases = [];
const add = (label, columns, args) => cases.push({ label, op: 'response_screening', columns, args });
const M = col(measures, 'group', 'qc', 'score', 'gene_a', 'gene_b', 'gene_c', 'gene_d');
const GENES = Object.keys(M).filter((n) => /^gene_/.test(n)); // y_pattern "^gene_", as the tool resolves it
const NOM = (extra) => ({ x_type: 'nominal', fdr_method: 'BH', alpha: 0.05, fc_threshold: 1, log2_data: true, ...extra });

// measures.csv: group has three levels (ctrl, high, low), qc two (fail, pass)
for (const test of ['anova', 'kruskal', 'welch', 't', 'wilcoxon']) add(`measures gene_ by group, test ${test} (three levels: t, welch and wilcoxon fall back)`, M, NOM({ x: 'group', y: GENES, test }));
for (const test of ['welch', 't', 'wilcoxon', 'anova', 'kruskal']) add(`measures gene_ by qc, test ${test}`, M, NOM({ x: 'qc', y: GENES, test }));
add('measures gene_ by qc, default test, fold change of means (log2_data false), detail for 2 columns', M, NOM({ x: 'qc', y: GENES, log2_data: false, detail_top: 2, alpha: 0.2, fc_threshold: 0.05 }));
add('measures gene_ and score by group, detail for 3 columns, Bonferroni', M, NOM({ x: 'group', y: [...GENES, 'score'], fdr_method: 'bonferroni', detail_top: 3, log2_data: false }));

// synthetic: 60 rows, two groups of 30, 200 columns, the first 20 shifted by 1.3 (sd 1)
function synth(seed, nrow = 60, ncol = 200, nshift = 20, shift = 1.3, groups = 2) {
  const x = Array.from({ length: nrow }, (_, i) => `g${(i % groups) + 1}`);
  const columns = { grp: x };
  for (let j = 0; j < ncol; j++) {
    const v = normals(nrow, seed * 1000 + j, 10, 1);
    columns[`gene_${String(j + 1).padStart(3, '0')}`] = v.map((q, i) => q + (j < nshift && x[i] !== 'g1' ? shift * (x[i] === 'g2' ? 1 : 2) : 0));
  }
  return columns;
}
const S2 = synth(1), S2names = Object.keys(S2).filter((n) => /^gene_/.test(n));
for (const m of ['BH', 'BY', 'bonferroni', 'holm']) add(`synthetic 200 columns, 20 shifted, Welch, FDR ${m}`, S2, NOM({ x: 'grp', y: S2names, fdr_method: m, alpha: 0.05, fc_threshold: 0.5 }));
add('synthetic 200 columns, Student t, alpha 0.1', S2, NOM({ x: 'grp', y: S2names, test: 't', alpha: 0.1, fc_threshold: 0.5, detail_top: 25 }));
add('synthetic 200 columns, Wilcoxon, log2_data false (ratio of means)', S2, NOM({ x: 'grp', y: S2names, test: 'wilcoxon', log2_data: false, fc_threshold: 0.05 }));
const S3 = synth(2, 90, 150, 15, 1, 3), S3names = Object.keys(S3).filter((n) => /^gene_/.test(n));
for (const test of ['anova', 'kruskal']) add(`synthetic 150 columns, three groups, ${test}, Holm`, S3, NOM({ x: 'grp', y: S3names, test, fdr_method: 'holm', fc_threshold: 0.5, detail_top: 10 }));

const S2k = synth(3, 60, 2000, 100, 1.1), S2knames = Object.keys(S2k).filter((n) => /^gene_/.test(n));
add('synthetic 2000 columns by 60 rows, Welch, BH (the target size)', S2k, NOM({ x: 'grp', y: S2knames, fc_threshold: 0.5, detail_top: 20 }));

// ties: values rounded to one decimal, groups of unequal size
const tieX = Array.from({ length: 48 }, (_, i) => (i < 6 ? 'a' : i < 20 ? 'b' : i < 34 ? 'c' : 'd'));
const tied = { g: tieX };
for (let j = 0; j < 30; j++) tied[`t_${j}`] = round1(normals(48, 300 + j, 5, 1.2)).map((v, i) => (j % 3 === 0 && tieX[i] === 'd' ? Math.round(v + 1) : v));
const tiedNames = Object.keys(tied).filter((n) => n !== 'g');
for (const test of ['kruskal', 'anova', 'wilcoxon']) add(`ties four unequal groups, ${test}`, tied, NOM({ x: 'g', y: tiedNames, test, log2_data: false }));
const tied2 = { g: tieX.map((v) => (v === 'a' || v === 'b' ? 'lo' : 'hi')) };
for (let j = 0; j < 30; j++) tied2[`t_${j}`] = tied[`t_${j}`].map((v) => Math.round(v));
add('ties integers two groups, Wilcoxon and tie-heavy columns', tied2, NOM({ x: 'g', y: Object.keys(tied2).filter((n) => n !== 'g'), test: 'wilcoxon' }));

// missing values: scattered, plus a column that is mostly empty and one that is empty
const r1 = rng(41);
const miss = { g: Array.from({ length: 40 }, (_, i) => (i === 7 ? null : i % 2 ? 'x' : 'y')) };
for (let j = 0; j < 25; j++) miss[`m_${j}`] = normals(40, 500 + j, 3, 1).map((v, i) => (r1() < 0.12 ? null : v + (j < 4 && i % 2 ? 1.5 : 0)));
miss.sparse = Array.from({ length: 40 }, (_, i) => (i === 3 || i === 4 || i === 5 ? 1 + i / 10 : null));
miss.empty = Array.from({ length: 40 }, () => null);
miss.const = Array.from({ length: 40 }, () => 2);
miss.one_group = Array.from({ length: 40 }, (_, i) => (i % 2 ? 4 + i / 7 : null));
const missNames = Object.keys(miss).filter((n) => n !== 'g');
for (const test of ['welch', 't', 'anova', 'wilcoxon', 'kruskal']) add(`missing values and degenerate columns, ${test}`, miss, NOM({ x: 'g', y: missNames, test, detail_top: 5 }));
add('missing values, difference of means as log2 ratio with non-positive values', { g: ['a', 'a', 'a', 'b', 'b', 'b', 'a', 'b'], p: [1, 2, 3, 4, 5, 7, 2, 3], q: [-1, 2, 1, 3, 5, 4, 2, 2], z: [0, 0, 0, 1, 2, 3, 0, 1] }, NOM({ x: 'g', y: ['p', 'q', 'z'], log2_data: false }));

// paired: 24 subjects, each once per level (an extra subject only in one level, ids in scrambled order), a few missing
const rp = rng(77);
const ids = Array.from({ length: 24 }, (_, i) => `s${String(i + 1).padStart(2, '0')}`);
const pairedRows = [];
for (const lv of ['post', 'pre']) for (const id of rp() < 2 ? ids.slice().reverse() : ids) pairedRows.push({ id, lv });
pairedRows.push({ id: 's99', lv: 'pre' });
const subj = {};
for (let j = 0; j < 60; j++) { const base = {}; ids.forEach((id, i) => { base[id] = normals(1, 900 + i * 7 + j, 5, 1.5)[0]; });
  subj[`p_${j}`] = pairedRows.map((r, i) => (r.id === 's99' ? 5.5 : (rp() < 0.05 ? null : base[r.id] + (r.lv === 'post' && j < 8 ? 0.9 : 0) + normals(1, 1500 + i * 3 + j, 0, 0.5)[0]))); }
const pairedCols = { lv: pairedRows.map((r) => r.lv), id: pairedRows.map((r) => r.id), ...subj };
const pairedNames = Object.keys(subj);
for (const test of ['t', 'welch', 'anova']) add(`paired data, paired t (test ${test})`, pairedCols, NOM({ x: 'lv', paired_by: 'id', y: pairedNames, test, fdr_method: 'BH', detail_top: 4 }));
add('paired data, signed rank (wilcoxon), ratio of means', pairedCols, NOM({ x: 'lv', paired_by: 'id', y: pairedNames, test: 'wilcoxon', log2_data: false, fc_threshold: 0.1 }));
const pairedTies = { ...pairedCols }; for (const n of pairedNames) pairedTies[n] = pairedCols[n].map((v) => (v == null ? null : Math.round(v)));
add('paired data with ties and zero differences, signed rank (kruskal alias)', pairedTies, NOM({ x: 'lv', paired_by: 'id', y: pairedNames, test: 'kruskal' }));

// continuous X
const cx = { dose: round1(normals(50, 11, 10, 3)) };
for (let j = 0; j < 40; j++) cx[`r_${j}`] = normals(50, 1200 + j, 2, 1).map((v, i) => v + (j < 6 ? 0.35 * cx.dose[i] : j < 9 ? -0.3 * cx.dose[i] : 0));
const cxNames = Object.keys(cx).filter((n) => n !== 'dose');
const CON = (extra) => ({ x: 'dose', x_type: 'continuous', y: cxNames, fdr_method: 'BH', alpha: 0.05, fc_threshold: 1, log2_data: true, ...extra });
add('continuous X, Pearson (default test)', cx, CON({ detail_top: 4 }));
add('continuous X, Pearson, BY', cx, CON({ test: 'correlation', fdr_method: 'BY' }));
add('continuous X, Spearman with ties in X', cx, CON({ test: 'spearman', detail_top: 3 }));
const cxMiss = { ...cx }; const r2 = rng(13);
for (const n of cxNames) cxMiss[n] = cx[n].map((v) => (r2() < 0.1 ? null : v));
cxMiss.dose = cx.dose.map((v, i) => (i % 11 === 5 ? null : v));
add('continuous X with missing values, Pearson', cxMiss, CON({}));
add('continuous X with missing values, Spearman, Holm', cxMiss, CON({ test: 'spearman', fdr_method: 'holm' }));
add('measures gene_ by score (continuous), Pearson', M, CON({ x: 'score', y: GENES }));
add('measures gene_ by score (continuous), Spearman', M, CON({ x: 'score', y: GENES, test: 'spearman' }));
add('continuous X, perfectly correlated and constant columns', { x: [1, 2, 3, 4, 5, 6], a: [2, 4, 6, 8, 10, 12], b: [3, 3, 3, 3, 3, 3], c: [1, 3, 2, 5, 4, 6] }, CON({ x: 'x', y: ['a', 'b', 'c'] }));

// errors
add('error: X with one level', { g: ['a', 'a', 'a', 'a'], y: [1, 2, 3, 4] }, NOM({ x: 'g', y: ['y'] }));
add('error: no response columns', { g: ['a', 'b', 'a', 'b'], y: [1, 2, 3, 4] }, NOM({ x: 'g', y: [] }));
add('error: correlation with a nominal X', M, NOM({ x: 'qc', y: GENES, test: 'correlation' }));
add('error: Welch with a continuous X', M, CON({ x: 'score', y: GENES, test: 'welch' }));
add('error: paired_by with three levels', { g: ['a', 'b', 'c', 'a', 'b', 'c'], id: ['1', '1', '1', '2', '2', '2'], y: [1, 2, 3, 4, 5, 6] }, NOM({ x: 'g', paired_by: 'id', y: ['y'] }));
add('error: a pair id twice within a level', { g: ['a', 'a', 'b', 'b'], id: ['1', '1', '1', '2'], y: [1, 2, 3, 4] }, NOM({ x: 'g', paired_by: 'id', y: ['y'] }));
add('error: unknown FDR method', M, NOM({ x: 'qc', y: GENES, fdr_method: 'fdr' }));
