// Cases for declared column types: a column whose table declares it nominal is a factor in every op even when its
// values are numbers. The columns carry the declaration the way applyFilter marks them (StemleafR.data.declare): the JavaScript side
// reads the mark, the R side receives it through the JSON wrapper that analysis.R unwraps into attr(v, "declared").
import { students, measures, loadEngine } from '../compare-lib.mjs';

const { declare } = loadEngine().data;
const nominal = (a) => declare(a.slice(), 'nominal');
const pick = (o, ...names) => Object.fromEntries(names.map((n) => [n, o[n]]));
export const cases = [];
// expect(r) judges R's result (through the `base` hook, with the R-only op "describe" as a harmless second call) and returns a message
// when the declaration was not honored, so these cases fail if the declared type were ignored and both sides agreed on the wrong answer.
const add = (label, op, columns, args, expect) => cases.push({ label: `declared ${label}`, op, columns, args, ...(expect ? { base: { op: 'describe', check: (r) => expect(r) || null } } : {}) });
const err = (re) => (r) => (typeof r.error === 'string' && re.test(r.error) ? null : `expected an error matching ${re}, got ${JSON.stringify(r).slice(0, 120)}`);
const levels = (r) => (r.frequencies ? r.frequencies.map((f) => f.level).join() : null);

const ageNom = nominal(students.columns.age);                       // 12 to 17 declared nominal
const S = { age: ageNom, height: students.columns.height, weight: students.columns.weight, sex: students.columns.sex };
const batch = measures.columns.group.map((_, i) => (i * 7) % 4 + 1); // 1..4, one factor level per number
const M = { batch: nominal(batch), gene_a: measures.columns.gene_a, gene_b: measures.columns.gene_b, score: measures.columns.score, qc: measures.columns.qc, group: measures.columns.group };
const withGaps = nominal(students.columns.weight.map((v, i) => (i % 9 === 4 ? null : Math.round(v / 10))));

add('distribution of age is a frequency table', 'distribution', pick(S, 'age'), { column: 'age' }, (r) => (r.kind === 'nominal' ? null : 'a declared nominal column must give a frequency table'));
add('distribution of age with as_nominal and with a log option', 'distribution', pick(S, 'age'), { column: 'age', as_nominal: true, log: true }, (r) => (r.kind === 'nominal' ? null : 'expected a frequency table'));
add('distribution of a coded column with gaps', 'distribution', { code: withGaps }, { column: 'code' }, (r) => (r.kind === 'nominal' && r.n_levels > 2 ? null : 'expected a frequency table of the codes'));
add('distribution_extra of age gives intervals and test probabilities', 'distribution_extra', pick(S, 'age'), { column: 'age', want: ['ci', 'test_probs'] }, (r) => (r.kind === 'nominal' && r.ci && r.test_probs ? null : 'expected the nominal extras'));
add('oneway height by age', 'fit_oneway', pick(S, 'age', 'height'), { x: 'age', y: 'height', log_y: false, options: [] });
add('oneway height by age, every report', 'fit_oneway', pick(S, 'age', 'height'), { x: 'age', y: 'height', log_y: false, options: ['means_sd', 'student', 'tukey', 'unequal_var', 'wilcoxon', 'densities'] });
add('oneway extras (assumptions, effect sizes) height by age', 'oneway_extras', pick(S, 'age', 'height'), { x: 'age', y: 'height', log_y: false });
add('oneway weight by batch (measures)', 'fit_oneway', pick(M, 'batch', 'score'), { x: 'batch', y: 'score', log_y: false, options: [] });
add('contingency sex by age', 'fit_contingency', pick(S, 'age', 'sex'), { x: 'age', y: 'sex', options: [] });
add('contingency age by sex, extras', 'fit_contingency', pick(S, 'age', 'sex'), { x: 'sex', y: 'age', options: ['fisher'] });
add('tabulate height by age (levels sort as numbers)', 'tabulate', pick(S, 'age', 'sex', 'height'), { row_groups: ['age'], column_groups: ['sex'], analysis: ['height'], statistics: ['n', 'mean', 'std_dev'], all_rows: true });
add('tabulate counts of age by sex with percentages', 'tabulate', pick(S, 'age', 'sex'), { row_groups: ['age'], column_groups: ['sex'], statistics: ['n', 'pct_total', 'row_pct'], all_rows: true, all_columns: true });
add('correlations leave out the declared column', 'correlations', pick(S, 'age', 'height', 'weight'), {});
add('pca default columns leave out the declared column', 'pca', pick(S, 'age', 'height', 'weight'), {});
add('pca with the declared column named is still numeric when asked', 'pca', pick(S, 'age', 'height', 'weight'), { columns: ['height', 'weight'] });
add('response screening by a declared batch column', 'response_screening', pick(M, 'batch', 'gene_a', 'gene_b', 'score'), { x: 'batch', y: ['gene_a', 'gene_b', 'score'], fdr_method: 'BH', alpha: 0.05, fc_threshold: 1, log2_data: false }, (r) => (r.x_type === 'nominal' ? null : 'x must be nominal'));
add('hierarchical clustering refuses a declared column', 'hierarchical_cluster', pick(S, 'age', 'height', 'weight'), { columns: ['age', 'height', 'weight'] }, err(/nominal/));
add('variability refuses a declared Y', 'variability', pick(S, 'age', 'sex'), { y: 'age', x: ['sex'] }, err(/numeric/));
add('control chart refuses a declared Y', 'control_chart', pick(S, 'age', 'height'), { y: 'age', chart: 'imr' }, err(/numeric/));
add('control chart with a declared subgroup column', 'control_chart', pick(S, 'age', 'height'), { y: 'height', subgroup: 'age', chart: 'xbar_r' });
add('diagnostic refuses a declared score', 'diagnostic', pick(M, 'batch', 'qc'), { truth: 'qc', scores: ['batch'], direction: 'higher', youden: true, ci_method: 'wilson', compare: false, calibration: false }, err(/continuous/));
