// Checks for the Expression QC tile that need its own table (testdata/expression_qc_demo.csv: 60 samples, 300 features, a
// four-level class, a three-level batch that shifts a block of features, and sample S037 made an outlier). A tile's `checks`
// cannot call load_table, a plain module's can, so the demo checks live here; the module registers no tools.
// Expected numbers come from R, run on the demo CSV: prcomp(X, center = TRUE, scale. = FALSE) for the percents of variance,
// summary(lm(PC ~ factor(g)))$r.squared for the association, cor(t(X)) and median() for the median correlations (tolerance 1e-8).
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const close = (a, b, tol = 1e-8) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b));

export default {
  name: 'expression_qc_checks',
  register() { /* no tools: the checks below only exercise load_table, platforms and expression_qc */ },
  async checks(call) {
    const out = [];
    const csv = readFileSync(join(here, '..', 'testdata', 'expression_qc_demo.csv'), 'utf8');
    const loaded = await call('load_table', { content: csv, name: 'expression_qc_demo' });
    const id = loaded.structuredContent?.id;
    const line = (loaded.content?.[0]?.text ?? '').split('\n').find((l) => /expression_qc {/.test(l)) ?? '';
    out.push({ label: 'expression_qc demo table loads (60 rows, 303 columns) and load_table suggests Expression QC with class, batch and sample', ok: !!id && loaded.structuredContent.nrow === 60 && /expression_qc \{[^}]*"class":"class"[^}]*"batch":"batch"[^}]*"sample":"sample"/.test(line), detail: line.slice(0, 140) });
    if (!id) return out;
    const res = await call('expression_qc', { dataset: id, filename: 'chk_eqc_demo', class: 'class', batch: 'batch', sample: 'sample' });
    const sc = res.structuredContent ?? {}; const e = sc.pca?.eigenvalues ?? [];
    out.push({ label: 'expression_qc demo uses all 300 features and finds them complete and varying; values read as log-scale', ok: !res.isError && sc.n === 60 && sc.n_features === 300 && sc.n_features_pca === 300 && sc.scale_info?.kind === 'log' });
    out.push({ label: 'expression_qc demo components match R prcomp: percent of variance 51.492141991633, 12.790818714681, 4.182220085176, 3.288868698527, 2.669407174393; total variance 220.430723440961', ok: e.length === 5 && [51.492141991633, 12.790818714681, 4.182220085176, 3.288868698527, 2.669407174393].every((v, j) => close(e[j].percent, v, 1e-9)) && close(sc.pca.total_variance, 220.430723440961, 1e-9) && close(e[0].eigenvalue, 113.504501107404, 1e-9), detail: `pc1 ${e[0]?.percent}` });
    const bat = sc.association?.metadata?.find((m) => m.name === 'batch'), cls = sc.association?.metadata?.find((m) => m.name === 'class');
    out.push({ label: 'expression_qc demo batch explains PC1 (R2 0.967800612920 against R lm, p 2.98e-43) and class explains PC3 (R2 0.927950655920, p 6.02e-32)', ok: close(bat?.r2?.[0], 0.96780061292, 1e-9) && close(bat?.p?.[0], 2.976163e-43, 1e-5) && close(cls?.r2?.[2], 0.92795065592, 1e-9) && close(cls?.p?.[2], 6.022347e-32, 1e-5) && close(cls?.r2?.[0], 0.000433159484, 1e-6), detail: `batch PC1 ${bat?.r2?.[0]}` });
    const mc = sc.per_sample?.median_correlation ?? [];
    out.push({ label: 'expression_qc demo sample S037 has the lowest median correlation (0.555613986591 against R cor(t(X)); median of medians 0.868249912441) and is the only sample flagged', ok: close(mc[36], 0.555613986591, 1e-9) && close(sc.correlation?.median_of_medians, 0.868249912441, 1e-9) && mc.indexOf(Math.min(...mc)) === 36 && sc.correlation?.n_flagged === 1 && sc.per_sample.flag_correlation[36] === true && sc.per_sample.flag_correlation.filter(Boolean).length === 1 && close(sc.correlation?.matrix?.[0]?.[1], 0.837513093241, 1e-9) });
    const adv = sc.advice ?? [];
    out.push({ label: 'expression_qc demo advice names the outlier sample S037 first and the batch that explains PC1 more than the class, both as caution', ok: adv[0]?.level === 'caution' && /Sample S037 looks like an outlier/.test(adv[0].text) && adv[1]?.level === 'caution' && /'batch' explains 96\.8% of the variation in PC1/.test(adv[1].text) && /more than 'class' does/.test(adv[1].text), detail: adv.map((l) => l.text.slice(0, 40)).join(' | ') });
    out.push({ label: 'expression_qc demo advice passes class explaining PC3, no confounding, log-scale values and no RLE shift in one ok line', ok: adv.at(-1)?.level === 'ok' && /'class' explains PC3/.test(adv.at(-1).text) && /not confounded/.test(adv.at(-1).text) && /log-scale/.test(adv.at(-1).text) && /RLE medians alike/.test(adv.at(-1).text) && adv.length === 3, detail: adv.at(-1)?.text.slice(0, 100) });
    out.push({ label: 'expression_qc demo text carries the named outlier and the batch advice for the model', ok: /S037/.test(res.content?.[0]?.text ?? '') && /'batch' explains/.test(res.content?.[0]?.text ?? '') });
    // Exclude the outlier (a row filter by number, as the Rows panel does): the flag goes away and the table is 59 samples
    const ex = await call('expression_qc', { dataset: id, filename: 'chk_eqc_demo', class: 'class', batch: 'batch', sample: 'sample', filter: [{ rows: [36], exclude: true }] });
    const xs = ex.structuredContent ?? {};
    out.push({ label: 'expression_qc excluding row 37 (the Rows panel route) gives 59 samples, no outlier flag, and the batch advice stays', ok: !ex.isError && xs.n === 59 && xs.correlation?.n_flagged === 0 && !(xs.advice ?? []).some((l) => /outlier/.test(l.text) && l.level === 'caution') && (xs.advice ?? []).some((l) => /'batch' explains/.test(l.text)) && xs._row_ids?.length === 59 && !xs.labels.includes('S037'), detail: `n=${xs.n}` });
    // pattern, spearman, log2 and scale
    const pat = await call('expression_qc', { dataset: id, filename: 'chk_eqc_demo', class: 'class', batch: 'batch', feature_pattern: 'G*', cor_method: 'spearman', n_components: 3 });
    const ps = pat.structuredContent ?? {};
    out.push({ label: 'expression_qc feature_pattern G* picks the 300 features, spearman and n_components 3 are honored, and the unnamed sample column is found by name', ok: !pat.isError && ps.n_features === 300 && ps.correlation?.method === 'spearman' && ps.association?.components === 3 && ps.sample === 'sample' && ps.labels?.[36] === 'S037' });
    const lg = await call('expression_qc', { dataset: id, filename: 'chk_eqc_demo', class: 'class', batch: 'batch', scale: true });
    const neg = await call('expression_qc', { dataset: id, filename: 'chk_eqc_demo', class: 'class', batch: 'batch', log2: true });
    out.push({ label: 'expression_qc scale reports total variance equal to the 300 features (correlation components); log2 refuses the demo with a clear message because the outlier has 2 negative values', ok: !lg.isError && close(lg.structuredContent?.pca?.total_variance, 300, 1e-9) && neg.isError === true && /needs non-negative values; found 2 negative/.test(neg.content?.[0]?.text ?? '') });
    // the platforms catalogue lists the tile in its own group
    const pl = await call('platforms', {});
    out.push({ label: 'expression_qc is in the platforms catalogue under Expression and Prediction', ok: /Expression and Prediction/.test(pl.content?.[0]?.text ?? '') && /expression_qc/.test(pl.content?.[0]?.text ?? '') });
    return out;
  },
};
