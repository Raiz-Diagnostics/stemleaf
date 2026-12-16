// Cases for op tabulate in ui/kit-r-tabulate.js against r/op_tabulate.R: nested row groups, column groups, every statistic,
// the "All" margins and subtotals, empty cells, missing values, one-level groups, numeric and text levels.
import { students, measures, col, normals, rng, round1 } from '../compare-lib.mjs';

export const cases = [];
const add = (label, columns, args) => cases.push({ label, op: 'tabulate', columns, args });
const S = col(students, 'age', 'sex', 'height', 'weight'), M = col(measures, 'group', 'qc', 'gene_a', 'gene_b', 'score');
const ALL = ['n', 'mean', 'std_dev', 'std_err', 'min', 'max', 'median', 'sum', 'range', 'cv', 'q25', 'q75', 'geomean', 'n_missing', 'pct_total', 'col_pct', 'row_pct'];

add('students height by sex, default statistics', S, { row_groups: ['sex'], analysis: ['height'] });
add('students height and weight by sex, every statistic', S, { row_groups: ['sex'], analysis: ['height', 'weight'], statistics: ALL });
add('students height by sex and age (nested rows) with All row and subtotals', S, { row_groups: ['sex', 'age'], analysis: ['height'], statistics: ['n', 'mean', 'std_dev', 'median'], all_rows: true, subtotals: true });
add('students height by age (numeric levels sort 12, 13, ..., not as text) in columns by sex', S, { row_groups: ['age'], column_groups: ['sex'], analysis: ['height', 'weight'], statistics: ['mean', 'std_err'], all_rows: true, all_columns: true });
add('students counts only: sex by age with the three percentages', S, { row_groups: ['sex'], column_groups: ['age'], statistics: ['n', 'pct_total', 'col_pct', 'row_pct'], all_rows: true, all_columns: true });
add('students counts only, no groups (the whole table)', S, { statistics: ['n'], analysis: [] , row_groups: ['sex'] });
add('students no groups at all, one analysis column', S, { analysis: ['height'], statistics: ['n', 'mean', 'min', 'max', 'q25', 'q75'] });

const MG = { ...M };
add('measures score by group and qc, all margins', MG, { row_groups: ['group'], column_groups: ['qc'], analysis: ['score'], statistics: ['n', 'mean', 'std_dev', 'cv'], all_rows: true, all_columns: true });
add('measures three analysis columns by group, geometric mean, range, sum', MG, { row_groups: ['group'], analysis: ['gene_a', 'gene_b', 'score'], statistics: ['geomean', 'range', 'sum', 'q25', 'q75'] });
add('measures two row groups and two column groups (group, qc rows; qc, group swapped to columns)', { ...MG, g2: measures.columns.group.map((v, i) => (i % 2 ? 'x' : 'y')), q2: measures.columns.qc }, { row_groups: ['group', 'g2'], column_groups: ['q2'], analysis: ['gene_a'], statistics: ['n', 'mean'], all_rows: true, all_columns: true, subtotals: true });

// Synthetic table: three row levels, two column levels, an empty cell, missing values, ties.
const N = 180; const r = rng(901);
const A = Array.from({ length: N }, (_, i) => ['north', 'south'][i % 2]);
const B = Array.from({ length: N }, (_, i) => ['red', 'green', 'blue'][Math.floor(i / 2) % 3]);
const Cc = Array.from({ length: N }, (_, i) => ['lo', 'hi'][Math.floor(i / 6) % 2]);
const D = Array.from({ length: N }, (_, i) => `v${(i * 7) % 4}`);
const y1 = round1(normals(N, 902, 50, 12)), y2 = normals(N, 903, 5, 2).map((v) => Math.abs(v) + 0.5);
const base = { A, B, C: Cc, D, y1, y2 };
add('three nested row groups, two column groups, subtotals and both margins', base, { row_groups: ['A', 'B', 'C'], column_groups: ['D'], analysis: ['y1', 'y2'], statistics: ['n', 'mean', 'std_dev', 'min', 'max'], all_rows: true, all_columns: true, subtotals: true });
add('two column groups with subtotals (columns A then D)', base, { row_groups: ['B'], column_groups: ['A', 'D'], analysis: ['y1'], statistics: ['n', 'mean'], all_columns: true, subtotals: true });
add('every statistic on a positive-valued column across nested groups', base, { row_groups: ['A', 'B'], column_groups: ['C'], analysis: ['y2'], statistics: ALL, all_rows: true, all_columns: true });

// Empty cells: combinations of row and column groups that never occur together.
const E = { r: ['a', 'a', 'a', 'b', 'b', 'c', 'c', 'c'], c: ['x', 'x', 'y', 'y', 'y', 'z', 'z', 'z'], y: [1, 2, 3, 4, 5, 6, 7, 9] };
add('empty cells (a row group and a column group that never meet)', E, { row_groups: ['r'], column_groups: ['c'], analysis: ['y'], statistics: ['n', 'mean', 'sum', 'pct_total', 'col_pct', 'row_pct'], all_rows: true, all_columns: true });
add('empty cells with counts only', E, { row_groups: ['r'], column_groups: ['c'], statistics: ['n', 'pct_total', 'col_pct', 'row_pct'], all_rows: true, all_columns: true });

// Missing values: in the analysis column, in a group column, empty strings as groups, a cell whose values are all missing.
const yMiss = base.y1.map((v, i) => (i % 9 === 4 ? null : v));
add('missing values in the analysis column (n and n_missing differ)', { ...base, y1: yMiss }, { row_groups: ['A'], column_groups: ['C'], analysis: ['y1'], statistics: ['n', 'n_missing', 'mean', 'std_dev', 'pct_total', 'col_pct'], all_rows: true, all_columns: true });
add('missing group values leave the row out of every cell and margin', { ...base, A: A.map((v, i) => (i % 13 === 0 ? null : i % 17 === 0 ? '' : v)) }, { row_groups: ['A', 'B'], analysis: ['y1'], statistics: ['n', 'mean'], all_rows: true, subtotals: true });
add('a cell whose analysis values are all missing', { g: ['p', 'p', 'q', 'q', 'q', 'r'], c: ['u', 'u', 'u', 'v', 'v', 'v'], y: [null, null, 4, 5, 6, null] }, { row_groups: ['g'], column_groups: ['c'], analysis: ['y'], statistics: ['n', 'n_missing', 'mean', 'std_dev', 'min', 'median', 'q25', 'geomean', 'pct_total', 'row_pct'], all_rows: true, all_columns: true });

// One-level groups and tiny cells.
add('a one-level row group', { g: Array(10).fill('only'), y: round1(normals(10, 910, 4, 1)) }, { row_groups: ['g'], analysis: ['y'], statistics: ALL, all_rows: true, all_columns: true });
add('a one-level column group beside a two-level row group', { g: ['a', 'b', 'a', 'b', 'a', 'b'], c: Array(6).fill('k'), y: [1, 2, 3, 4, 5, 6] }, { row_groups: ['g'], column_groups: ['c'], analysis: ['y'], statistics: ['n', 'mean', 'col_pct', 'row_pct'], all_rows: true, all_columns: true, subtotals: true });
add('cells with a single value (no standard deviation, error or CV)', { g: ['a', 'b', 'c', 'c'], y: [3, 4, 5, 7] }, { row_groups: ['g'], analysis: ['y'], statistics: ['n', 'mean', 'std_dev', 'std_err', 'cv', 'median', 'q25', 'q75', 'range'], all_rows: true });
add('zero mean has no CV, a non-positive value has no geometric mean', { g: ['a', 'a', 'b', 'b', 'c', 'c'], y: [-1, 1, 2, 3, 0, 5] }, { row_groups: ['g'], analysis: ['y'], statistics: ['mean', 'cv', 'geomean', 'min', 'sum'], all_rows: true });
add('constant values (zero spread)', { g: ['a', 'a', 'a', 'b', 'b'], y: [2.5, 2.5, 2.5, 7, 7] }, { row_groups: ['g'], analysis: ['y'], statistics: ['mean', 'std_dev', 'std_err', 'cv', 'range', 'q25', 'median', 'q75'], all_rows: true });

// Level ordering: numbers sort numerically, text by bytes (capitals before lower case), mixed levels as text.
const lv = ['10', '9', '100', '2', '1.5', '-3'];
add('numeric-looking levels sort by value', { g: lv.concat(lv), y: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] }, { row_groups: ['g'], analysis: ['y'], statistics: ['n', 'sum'], all_rows: true });
add('text levels sort by byte order (capitals first), mixed digits and text sort as text', { g: ['b', 'B', 'a', 'A', '10', '9', 'b', 'a'], y: [1, 2, 3, 4, 5, 6, 7, 8] }, { row_groups: ['g'], analysis: ['y'], statistics: ['n', 'mean'], all_rows: true });

// Large and wide.
add('large n (3000 rows) nested groups', { g: Array.from({ length: 3000 }, (_, i) => `g${i % 7}`), h: Array.from({ length: 3000 }, (_, i) => `h${(i * 3) % 5}`), y: normals(3000, 920, 10, 3) }, { row_groups: ['g'], column_groups: ['h'], analysis: ['y'], statistics: ['n', 'mean', 'std_dev', 'median', 'q25', 'q75', 'sum'], all_rows: true, all_columns: true });
add('statistics given in a custom order are returned in that order', S, { row_groups: ['sex'], analysis: ['weight'], statistics: ['q75', 'n', 'max', 'mean'] });

// Errors.
add('error: statistic needs an analysis column', S, { row_groups: ['sex'], statistics: ['mean'] });
add('error: unknown statistic', S, { row_groups: ['sex'], analysis: ['height'], statistics: ['mode'] });
add('error: too many row groups', { a: [1], b: [1], c: [1], d: [1], y: [1] }, { row_groups: ['a', 'b', 'c', 'd'], analysis: ['y'] });
add('error: a column used as a group twice', S, { row_groups: ['sex'], column_groups: ['sex'], analysis: ['height'] });
add('error: every row has a missing group value', { g: [null, null, ''], y: [1, 2, 3] }, { row_groups: ['g'], analysis: ['y'] });
add('error: nothing chosen', S, { statistics: ['n'] });
