// Cases for ops fit_bivariate, fit_oneway, fit_contingency (and the base bivariate, oneway, contingency) in
// ui/kit-r-fit.js against r/ops.R and r/op_fit_extra.R. The smoothing spline is not ported (it comes back as an error
// item), so no case asks for it.
import { students, measures, col, normals, rng, round1 } from '../compare-lib.mjs';

export const cases = [];
const add = (label, op, columns, args) => cases.push({ label, op, columns, args });
const S = col(students, 'age', 'height', 'weight', 'sex'), M = col(measures, 'group', 'gene_a', 'gene_b', 'score', 'qc');
const BIV = (extra) => ({ x: 'height', y: 'weight', log_x: false, log_y: false, degree: 1, options: [], fits: ['fit_line'], lambda: 1, ellipses: [], nonpar: false, ...extra });

add('bivariate height weight line', 'fit_bivariate', S, BIV({}));
add('bivariate degree 2', 'fit_bivariate', S, BIV({ degree: 2, fits: ['poly2'] }));
add('bivariate degree 3 with all polynomial fits and mean', 'fit_bivariate', S, BIV({ degree: 3, fits: ['fit_mean', 'fit_line', 'poly2', 'poly3'] }));
add('bivariate log_x', 'fit_bivariate', S, BIV({ log_x: true }));
add('bivariate log_y degree 2', 'fit_bivariate', S, BIV({ log_y: true, degree: 2, fits: ['poly2', 'fit_line'] }));
add('bivariate ellipses and nonparametric', 'fit_bivariate', S, BIV({ ellipses: [0.9, 0.95, 0.99], nonpar: true }));
add('bivariate orthogonal fit', 'fit_bivariate', S, BIV({ fits: ['fit_line', 'orthogonal'] }));
add('bivariate age (replicated x, lack of fit) weight', 'fit_bivariate', S, BIV({ x: 'age', y: 'weight', fits: ['fit_line', 'poly2'], degree: 2 }));
add('bivariate measures gene_a gene_b', 'fit_bivariate', M, BIV({ x: 'gene_a', y: 'gene_b', nonpar: true, ellipses: [0.95] }));
add('bivariate score by gene_a degree 3', 'fit_bivariate', M, BIV({ x: 'gene_a', y: 'score', degree: 3, fits: ['poly3', 'fit_mean'] }));
const withNA = { ...S, height: S.height.map((v, i) => (i % 9 === 4 ? null : v)) };
add('bivariate missing values', 'fit_bivariate', withNA, BIV({}));
add('bivariate negative x values (log_x drops them)', 'fit_bivariate', { x: normals(40, 50, 0, 3), y: normals(40, 51, 5, 2) }, BIV({ x: 'x', y: 'y', log_x: true }));
add('bivariate tiny magnitudes (%g formatting)', 'fit_bivariate', { x: normals(30, 52, 0.00002, 0.00001), y: normals(30, 53, 3e6, 1e5) }, BIV({ x: 'x', y: 'y', degree: 2, fits: ['fit_line', 'poly2'] }));
add('bivariate too few pairs', 'fit_bivariate', { x: [1, 2], y: [3, 4] }, BIV({ x: 'x', y: 'y' }));
add('bivariate spline comes back as a message item (R numbers differ by design)', 'bivariate', S, { x: 'height', y: 'weight', degree: 1 });

const ONE = (extra) => ({ x: 'sex', y: 'height', log_y: false, options: [], ...extra });
const ALLONE = ['means_sd', 'student', 'tukey', 'unequal_var', 'wilcoxon', 'densities'];
add('oneway height by sex', 'fit_oneway', S, ONE({}));
add('oneway height by sex all options', 'fit_oneway', S, ONE({ options: ALLONE }));
add('oneway weight by sex log_y all options', 'fit_oneway', S, ONE({ y: 'weight', log_y: true, options: ALLONE }));
add('oneway score by group (3+ levels) all options', 'fit_oneway', M, ONE({ x: 'group', y: 'score', options: ALLONE }));
add('oneway gene_a by qc all options', 'fit_oneway', M, ONE({ x: 'qc', y: 'gene_a', options: ALLONE }));
const tied = { g: Array.from({ length: 36 }, (_, i) => ['a', 'b', 'c', 'd'][i % 4]), y: round1(normals(36, 60, 10, 1)) };
add('oneway ties four levels all options', 'fit_oneway', tied, ONE({ x: 'g', y: 'y', options: ALLONE }));
const unbalanced = { g: Array.from({ length: 25 }, (_, i) => (i < 3 ? 'small' : i < 10 ? 'mid' : 'large')), y: normals(25, 61, 0, 1).map((v, i) => v + (i < 3 ? 2 : 0)) };
add('oneway unbalanced groups all options', 'fit_oneway', unbalanced, ONE({ x: 'g', y: 'y', options: ALLONE }));
const singleton = { g: ['one', 'two', 'two', 'two', 'two', 'three', 'three', 'three'], y: [5, 1, 2, 3, 2.5, 7, 8, 7.5] };
add('oneway a level with one observation', 'fit_oneway', singleton, ONE({ x: 'g', y: 'y', options: ALLONE }));
const constantGroup = { g: ['a', 'a', 'a', 'b', 'b', 'b', 'c', 'c', 'c'], y: [2, 2, 2, 1, 3, 2, 5, 4, 6] };
add('oneway a constant group (zero variance)', 'fit_oneway', constantGroup, ONE({ x: 'g', y: 'y', options: ALLONE }));
add('oneway one level error', 'fit_oneway', { g: ['a', 'a', 'a'], y: [1, 2, 3] }, ONE({ x: 'g', y: 'y' }));
add('oneway missing values', 'fit_oneway', { ...S, height: S.height.map((v, i) => (i % 5 === 0 ? null : v)) }, ONE({ options: ['means_sd', 'student', 'wilcoxon'] }));

const CON = (extra) => ({ x: 'sex', y: 'qc', options: [], ...extra });
const sexQc = { sex: students.columns.sex.concat(students.columns.sex, students.columns.sex).slice(0, 120), qc: measures.columns.qc };
add('contingency sex by qc (2x2) all extras', 'fit_contingency', sexQc, CON({ options: ['fisher', 'relrisk', 'oddsratio'] }));
add('contingency sex by qc plain', 'fit_contingency', sexQc, CON({}));
add('contingency group by qc (not 2x2) with extras', 'fit_contingency', M, CON({ x: 'group', y: 'qc', options: ['fisher'] }));
const zeroCell = { a: ['u', 'u', 'u', 'u', 'v', 'v', 'v', 'v', 'v'], b: ['p', 'p', 'p', 'p', 'p', 'q', 'q', 'q', 'q'] };
add('contingency zero cell (corrected odds ratio, missing relative risk)', 'fit_contingency', zeroCell, CON({ x: 'a', y: 'b', options: ['fisher', 'relrisk', 'oddsratio'] }));
const r = rng(70); const big2 = { a: Array.from({ length: 200 }, () => (r() < 0.45 ? 'x' : 'y')), b: Array.from({ length: 200 }, () => (r() < 0.6 ? 'yes' : 'no')) };
add('contingency 200 rows 2x2 extras', 'fit_contingency', big2, CON({ x: 'a', y: 'b', options: ['fisher', 'relrisk', 'oddsratio'] }));
const strong = { a: Array.from({ length: 60 }, (_, i) => (i < 30 ? 'A' : 'B')), b: Array.from({ length: 60 }, (_, i) => (i < 27 || i >= 55 ? 'hit' : 'miss')) };
add('contingency strong association extras', 'fit_contingency', strong, CON({ x: 'a', y: 'b', options: ['fisher', 'relrisk', 'oddsratio'] }));
add('contingency one level error', 'fit_contingency', { a: ['u', 'u', 'u'], b: ['p', 'q', 'p'] }, CON({ x: 'a', y: 'b' }));

// the base oneway Welch t ratio carries the sign of its difference (no wrapper flip); intervals use the exact normal
// quantile (and honor a level); fmtG rounds an exact binary tie to even like C's %g.
add('base oneway Welch t ratio has the sign of the difference (height by sex)', 'oneway', S, ONE({}));
add('base oneway Welch t ratio, groups ordered the other way', 'oneway', { g: ['b', 'b', 'b', 'b', 'a', 'a', 'a', 'a', 'a'], y: [5, 6, 7.5, 6.5, 1, 2, 3.5, 2, 2.5] }, ONE({ x: 'g', y: 'y' }));
add('contingency odds ratio and relative risk at the 90 percent level', 'fit_contingency', big2, CON({ x: 'a', y: 'b', options: ['relrisk', 'oddsratio'], level: 0.9 }));
add('contingency odds ratio and relative risk at the 99 percent level', 'fit_contingency', strong, CON({ x: 'a', y: 'b', options: ['relrisk', 'oddsratio'], level: 0.99 }));
const FMT = (digits, values) => add(`fmtG ties and rounding, digits ${digits}`, 'fit_fmtg', {}, { digits, values });
FMT(3, [1.625, 1.375, 2.125, 0.125, 0.375, 1.5625, 12.5, 125, 1250, 0.0625, 9.995, 1.62500001, -1.625, 1e-5 * 1.5, 99.5, 999.5]);
FMT(1, [0.5, 1.5, 2.5, 3.5, 8.5, 9.5, 0.25, 0.35, 15, 25, 35]);
FMT(2, [0.125, 0.375, 0.625, 2.5, 3.5, 1.25, 1.35, 100, 1e20, 1.25e20, 1.35e20, 5e-5, 1.5e-5, 2.5e-5]);
FMT(7, [1.5, 0.1, 1 / 3, 123456.75, 1234567.5, 12345678, 0.00012345675, 1048577.5, 2 ** 40 + 1.5, 1e15, 1e-4, 1e-5]);
FMT(4, [1.00005, 1.00015, 100.25, 100.35, 99999.5, 0.99995, 0.5, 65536.5]);
// Numeric-looking levels sort numerically (1, 2, 10), in the oneway and contingency reports.
const numG = { g: Array.from({ length: 30 }, (_, i) => ['10', '2', '1'][i % 3]), y: round1(normals(30, 71, 5, 2)).map((v, i) => v + (i % 3) * 1.5), c: Array.from({ length: 30 }, (_, i) => (i % 5 < 2 ? '9' : '10')) };
add('oneway numeric-looking levels 1, 2, 10 in numeric order', 'fit_oneway', numG, ONE({ x: 'g', y: 'y', options: ALLONE }));
add('contingency numeric-looking levels in numeric order', 'fit_contingency', numG, CON({ x: 'g', y: 'c', options: ['fisher'] }));
add('contingency numeric-looking 2x2 levels with extras', 'fit_contingency', numG, CON({ x: 'c', y: 'g', options: ['fisher', 'relrisk', 'oddsratio'] }));

// An estimate that is zero to rounding is exactly 0 (round seven): the slope of y on x here is zero in exact arithmetic (both x groups
// have the mean y = 2), the floating-point slope is about 1e-15, and both layers print 0 with R square 0.
const zx = Array.from({ length: 24 }, (_, i) => (i % 4 < 2 ? 7 : 8)), zy = Array.from({ length: 24 }, (_, i) => (i % 3) + 1);
const zeroSlope = (r) => { const f = r.fit, pe = f.parameter_estimates; return pe[1].estimate === 0 && f.coefficients[1] === 0 && f.summary_of_fit.rsquare === 0 && f.equation === 'y = 2 + 0*x' ? null : `slope ${pe[1].estimate}, rsquare ${f.summary_of_fit.rsquare}, ${f.equation}`; };
add('bivariate an exactly zero slope is exactly 0 with R square 0', 'fit_bivariate', { x: zx, y: zy }, BIV({ x: 'x', y: 'y' }));
cases[cases.length - 1].base = { op: 'describe', check: zeroSlope };
add('bivariate zero slope by the base op prints 0 in the equation', 'bivariate', { x: zx, y: zy }, { x: 'x', y: 'y', degree: 1 });
cases[cases.length - 1].base = { op: 'describe', check: zeroSlope };
add('oneway equal group means: the level difference is exactly 0', 'fit_oneway', { g: zx.map(String), y: zy }, ONE({ x: 'g', y: 'y' }));
cases[cases.length - 1].base = { op: 'describe', check: (r) => (r.fit?.parameter_estimates?.[1]?.estimate === 0 ? null : JSON.stringify(r.fit?.parameter_estimates?.[1])) };
