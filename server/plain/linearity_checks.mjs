// Checks for the Linearity tile that need its own table (testdata/linearity_demo.csv). A tile's `checks` cannot call
// load_table, a plain module's can, so the study checks live here; the module registers no tools.
// Expected numbers come from R (lm(measured ~ poly(assigned, d, raw = TRUE)) on each analyte's rows, tapply for the
// level means and SDs, anova(line, factor(assigned)) for the lack of fit), run when the demo table was generated.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const close = (a, b, tol = 1e-8) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b));

export default {
  name: 'linearity_checks',
  register() { /* no tools: the checks below only exercise load_table, platforms and linearity */ },
  async checks(call, ctx) {
    const out = [];
    const csv = readFileSync(join(here, '..', 'testdata', 'linearity_demo.csv'), 'utf8');
    const loaded = await call('load_table', { content: csv, name: 'linearity_demo' });
    const id = loaded.structuredContent?.id;
    out.push({ label: 'linearity demo table loads (48 rows) and load_table suggests Linearity with assigned and measured', ok: !!id && loaded.structuredContent.nrow === 48 && /linearity \{[^}]*"x":"assigned"[^}]*"y":"measured"/.test(loaded.content?.[0]?.text ?? ''), detail: (loaded.content?.[0]?.text ?? '').split('\n').find((l) => /linearity/.test(l))?.slice(0, 120) });
    if (!id) return out;
    const res = await call('linearity', { dataset: id, filename: 'chk_lin_demo', x: 'assigned', y: 'measured', by: 'analyte', goal_cv: 4 });
    const sc = res.structuredContent ?? {}; const [A, B] = sc.reports ?? [];
    out.push({ label: 'linearity demo by analyte gives one report per analyte (A linear, B bends), 24 rows and 8 levels each', ok: sc.reports?.length === 2 && A?.level === 'Analyte A' && B?.level === 'Analyte B' && A.n === 24 && B.n === 24 && A.n_levels === 8 });
    out.push({ label: 'linearity Analyte A line matches R lm: slope 1.011817460317, SE of regression 1.61825809786', ok: close(A?.fits[0].terms[1].estimate, 1.011817460317, 1e-9) && close(A?.fits[0].se_regression, 1.61825809786, 1e-9) && close(A?.fits[0].terms[0].estimate, 0.822261904762, 1e-9) });
    out.push({ label: 'linearity Analyte A cubic matches R lm (x^3 coefficient 9.34343434343e-07, t 0.1865285, p 0.8539094)', ok: close(A?.fits[2].terms[3].estimate, 9.34343434343e-07, 1e-8) && close(A?.fits[2].terms[3].t_ratio, 0.1865285, 1e-6) && close(A?.fits[2].terms[3].prob_t, 0.8539094, 1e-6) });
    out.push({ label: 'linearity Analyte A: no nonlinear coefficient significant, line is best by SE of regression, every level passes 5 percent, linear over the whole range', ok: A?.nonlinear_significant === false && A.best_degree === 1 && A.verdict.linear === true && A.range?.from === 20 && A.range?.to === 160 && A.range?.all === true, detail: `best ${A?.best_degree}` });
    out.push({ label: 'linearity Analyte B quadratic term matches R lm: t -10.057227, Prob > |t| 1.753018e-09', ok: close(B?.fits[1].terms[2].t_ratio, -10.057227, 1e-6) && close(B?.fits[1].terms[2].prob_t, 1.753018e-09, 1e-5) && B?.nonlinear_significant === true });
    out.push({ label: 'linearity Analyte B best fit is the cubic (SE 2.07672441343 against 2.20347581752 for the quadratic and 5.19206120776 for the line)', ok: B?.best_degree === 3 && close(B.fits[2].se_regression, 2.07672441343, 1e-9) && close(B.fits[1].se_regression, 2.20347581752, 1e-9) && close(B.fits[0].se_regression, 5.19206120776, 1e-9) && B.fits[2].best === true && B.fits[0].best === false });
    const l160 = B?.levels.find((l) => l.x === 160);
    out.push({ label: 'linearity Analyte B deviation at 160 equals R predict(cubic) - predict(line) = -7.89560606061, about -5.5 percent, which fails the 5 percent limit', ok: close(l160?.deviation, -7.89560606061, 1e-9) && l160?.pass === false && l160?.deviation_pct < -5 && B?.verdict.linear === false && B.verdict.failing.includes(160) });
    out.push({ label: 'linearity Analyte B linear range, refit on the levels 20 to 100 (five levels), is stated in the text and stops before the bend', ok: B?.range?.from === 20 && B.range.to === 100 && B.range.n_levels === 5 && B.range.all === false && /Linear from 20 to 100 within 5%/.test(res.content?.[0]?.text ?? '') && A.range.all === true, detail: `range ${B?.range?.from} to ${B?.range?.to}` });
    out.push({ label: 'linearity pooled SD equals R sqrt(mean(level variances)): A 1.6719960626, B 1.4634605108, and the goal CV flag follows the pooled CV', ok: close(A?.repeatability.pooled_sd, 1.6719960626, 1e-9) && close(B?.repeatability.pooled_sd, 1.4634605108, 1e-9) && A.repeatability.df === 16 && A.repeatability.exceeds_goal === (A.repeatability.pooled_cv > 4) });
    out.push({ label: 'linearity lack of fit of the line from replicates matches R anova: A F 0.768094210629 (not significant), B F 43.4851734361 (significant)', ok: close(A?.fits[0].lack_of_fit.f_ratio, 0.768094210629, 1e-8) && A.fits[0].lack_of_fit.prob_f > 0.05 && close(B?.fits[0].lack_of_fit.f_ratio, 43.4851734361, 1e-8) && B.fits[0].lack_of_fit.prob_f < 0.001 && A.fits[0].lack_of_fit.pe_df === 16 });
    out.push({ label: 'linearity recovery at the first level of A equals 100 x mean / assigned = 105.933333333 with an interval that is symmetric about it', ok: close(A?.levels[0].recovery, 105.933333333, 1e-9) && close(A.levels[0].recovery - A.levels[0].recovery_lower, A.levels[0].recovery_upper - A.levels[0].recovery, 1e-9) && A.levels[0].n === 3 });
    // options
    const tight = await call('linearity', { dataset: id, filename: 'chk_lin_demo', x: 'assigned', y: 'measured', by: 'analyte', allowable_pct: 1, allowable_abs: 3 });
    const tB = tight.structuredContent?.reports?.[1];
    out.push({ label: 'linearity allowable_abs is a floor: with 1 percent and a floor of 3 each level limit is max(1% of the line, 3)', ok: tB?.levels.every((l) => close(l.allowable, Math.max(0.01 * Math.abs(l.line), 3))) && tB.levels[0].allowable === 3 });
    const wt = await call('linearity', { dataset: id, filename: 'chk_lin_demo', x: 'assigned', y: 'measured', by: 'analyte', weighted: true });
    out.push({ label: 'linearity weighted (1/x^2) refit changes the line but not the level means or the pooled SD', ok: wt.structuredContent?.reports?.[1]?.weighted === true && !close(wt.structuredContent.reports[1].fits[0].terms[1].estimate, B?.fits[0].terms[1].estimate, 1e-6) && close(wt.structuredContent.reports[1].levels[0].mean, B?.levels[0].mean) && close(wt.structuredContent.reports[1].repeatability.pooled_sd, B?.repeatability.pooled_sd) });
    const filtered = await call('linearity', { dataset: id, filename: 'chk_lin_demo', x: 'assigned', y: 'measured', by: 'analyte', filter: [{ column: 'assigned', max: 100 }] });
    out.push({ label: 'linearity Data Filter keeps the five lowest levels, reports rows used and the points carry row numbers', ok: filtered.structuredContent?.reports?.[0]?.n_levels === 5 && filtered.structuredContent?._nrow === 30 && filtered.structuredContent?._nrow_total === 48 && /30 of 48 rows/.test(filtered.content?.[0]?.text ?? '') && Math.max(...filtered.structuredContent.reports[0].points.row) < 30 });
    const html = await call('linearity', { dataset: id, filename: 'chk_lin_demo', x: 'assigned', y: 'measured', by: 'analyte', html: true });
    out.push({ label: 'linearity html=true returns a standalone document that embeds the tool and the engine', ok: /^<!DOCTYPE html>/.test(html.content?.[0]?.text ?? '') && (html.content?.[0]?.text ?? '').includes('window.__STEMLEAF_TOOL') && (html.content?.[0]?.text ?? '').includes('R.ops.linearity') });
    return out;
  },
};
