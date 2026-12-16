// Cases for op diagnostic (ROC curves, cutoff performance, likelihood ratios, kappa, McNemar, calibration) in
// ui/kit-r-diagnostic.js against r/op_diagnostic.R.
import { measures, col, normals, rng, round1 } from '../compare-lib.mjs';

export const cases = [];
const add = (label, columns, args) => cases.push({ label, op: 'diagnostic', columns, args });
const M = col(measures, 'group', 'gene_a', 'gene_b', 'score', 'qc');
const D = (extra) => ({ truth: 'qc', scores: ['gene_a'], direction: 'higher', youden: true, ci_method: 'wilson', compare: false, calibration: false, ...extra });

add('diagnostic measures qc by gene_a', M, D({}));
add('diagnostic measures qc by score', M, D({ scores: ['score'] }));
add('diagnostic measures qc by gene_a and score overlaid with DeLong comparison', M, D({ scores: ['gene_a', 'score'], compare: true }));
add('diagnostic measures three scores, all pairs compared, Clopper-Pearson', M, D({ scores: ['gene_a', 'gene_b', 'score'], compare: true, ci_method: 'clopper_pearson' }));

// perfect separation: AUC 1, zero DeLong variance
const perfect = { t: Array.from({ length: 40 }, (_, i) => (i < 20 ? 'neg' : 'pos')), s: [...normals(20, 81, 0, 1), ...normals(20, 82, 10, 1)] };
add('diagnostic perfect separation (AUC 1, DeLong variance 0)', perfect, D({ truth: 't', scores: ['s'] }));
// random scores: AUC near 0.5
const noise = { t: Array.from({ length: 200 }, (_, i) => (i % 2 ? 'pos' : 'neg')), a: normals(200, 83, 0, 1), b: normals(200, 84, 0, 1) };
add('diagnostic random scores (AUC near 0.5) with comparison', noise, D({ truth: 't', scores: ['a', 'b'], compare: true }));
// heavy ties: scores rounded to whole numbers, a plateau of identical values
const r = rng(85);
const tied = { t: Array.from({ length: 90 }, (_, i) => (i < 40 ? 'neg' : 'pos')), s: Array.from({ length: 90 }, (_, i) => Math.round((i < 40 ? 3 : 5) + 3 * (r() - 0.5) * 2)), u: Array.from({ length: 90 }, (_, i) => Math.round(4 + (i < 40 ? 0 : 1) + 4 * (r() - 0.5))) };
add('diagnostic ties in scores (integer values) with comparison', tied, D({ truth: 't', scores: ['s', 'u'], compare: true }));
add('diagnostic reversed direction (lower score is positive)', M, D({ scores: ['score', 'gene_a'], direction: 'lower', compare: true }));
add('diagnostic positive level named, closest-to-(0,1) default cutoff', M, D({ scores: ['gene_a'], positive: 'fail', youden: false }));
add('diagnostic given cutoff and prevalence (Wilson)', M, D({ scores: ['gene_a', 'score'], cutoff: 8.5, prevalence: 0.15 }));
add('diagnostic given cutoff and prevalence (Clopper-Pearson, lower direction)', M, D({ scores: ['score'], direction: 'lower', cutoff: 50, prevalence: 0.3, ci_method: 'clopper_pearson' }));
add('diagnostic cutoff at an extreme (empty cells: undefined ratios)', M, D({ scores: ['gene_a'], cutoff: 100 }));

// predicted columns: a rule on gene_a, and a second rule on score, for kappa and McNemar
const pred1 = measures.columns.gene_a.map((v) => (v > 8.5 ? 'pass' : 'fail'));
const pred2 = measures.columns.score.map((v) => (v > 55 ? 'pass' : 'fail'));
add('diagnostic predicted column with kappa', { ...M, p1: pred1 }, D({ scores: [], predicted: ['p1'], prevalence: 0.2 }));
add('diagnostic two predicted columns, McNemar and kappa, plus a score', { ...M, p1: pred1, p2: pred2 }, D({ scores: ['gene_a'], predicted: ['p1', 'p2'] }));
add('diagnostic predicted with a value that is not a truth level (error)', { ...M, p1: pred1.map((v, i) => (i === 3 ? 'maybe' : v)) }, D({ scores: [], predicted: ['p1'] }));
const perfectPred = { t: ['a', 'a', 'a', 'b', 'b', 'b', 'a', 'b'], p: ['a', 'a', 'a', 'b', 'b', 'b', 'a', 'b'] };
add('diagnostic perfect agreement (kappa 1, SE 0)', perfectPred, D({ truth: 't', scores: [], predicted: ['p'] }));

// calibration on probabilities
const lin = normals(150, 86, 0, 1.5); const rc = rng(87);
const probs = lin.map((v) => 1 / (1 + Math.exp(-v)));
const cal = { t: probs.map((p) => (rc() < Math.min(0.97, p * 0.85 + 0.05) ? 'yes' : 'no')), p: probs, q: probs.map((p) => Math.min(1, p * p * 1.3)) };
add('diagnostic calibration by deciles (two probability scores)', cal, D({ truth: 't', scores: ['p', 'q'], calibration: true, compare: true }));
add('diagnostic calibration with 30 rows (6 groups)', { t: cal.t.slice(0, 30), p: cal.p.slice(0, 30) }, D({ truth: 't', scores: ['p'], calibration: true }));
add('diagnostic calibration of a score outside [0, 1] (error item)', M, D({ scores: ['gene_a'], calibration: true }));

// subgroups
add('diagnostic by group (three levels) with comparison', M, D({ scores: ['gene_a', 'score'], by: 'group', compare: true }));
const two = { ...M, g2: measures.columns.gene_c.map((v) => (v > 5.5 ? 'hi' : 'lo')) };
add('diagnostic by a two-level column, given cutoff', two, D({ by: 'g2', cutoff: 8.5 }));
add('diagnostic by group with one class missing in a group (skipped)', { t: ['a', 'a', 'b', 'b', 'a', 'a', 'a', 'a', 'a', 'b', 'a', 'b'], s: [1, 2, 3, 4, 2, 5, 3, 6, 1, 4, 2, 5], g: ['x', 'x', 'x', 'x', 'y', 'y', 'y', 'y', 'z', 'z', 'z', 'z'] }, D({ truth: 't', scores: ['s'], by: 'g' }));

// missing values
const na = { ...M, gene_a: M.gene_a.map((v, i) => (i % 11 === 3 ? null : v)), score: M.score.map((v, i) => (i % 13 === 5 ? null : v)), qc: M.qc.map((v, i) => (i % 17 === 7 ? null : v)) };
add('diagnostic missing values (complete rows only)', na, D({ scores: ['gene_a', 'score'], compare: true, by: 'group' }));

// errors
add('diagnostic one truth level (error)', { t: ['a', 'a', 'a', 'a'], s: [1, 2, 3, 4] }, D({ truth: 't', scores: ['s'] }));
add('diagnostic three truth levels (error)', M, D({ truth: 'group', scores: ['gene_a'] }));
add('diagnostic nominal score (error)', M, D({ scores: ['group'] }));
add('diagnostic positive level not in truth (error)', M, D({ positive: 'maybe' }));
add('diagnostic constant score (skipped, error)', { t: ['a', 'b', 'a', 'b'], s: [1, 1, 1, 1] }, D({ truth: 't', scores: ['s'] }));
add('diagnostic prevalence outside (0, 1) (error)', M, D({ prevalence: 1.5 }));
