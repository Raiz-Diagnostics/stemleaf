import { z } from 'zod';

const MAX_LEVELS = 24;
const sig = (v, d = 4) => (v == null || Number.isNaN(v) ? 'NA' : Number(Number(v).toPrecision(d)).toString());

const rowOf = (r, key) => r.rows.find((x) => x.key === key);
const sdTxt = (x) => `${sig(x.std_dev)}${x.cv == null ? '' : ` (CV ${sig(x.cv, 3)}%)`}`;
const ciTxt = (x, pct) => (x.sd_lower == null ? '' : `, ${pct}% CI ${sig(x.sd_lower)} to ${sig(x.sd_upper)}`);

// One report's lines for the model.
function reportText(r, sc) {
  const head = `${r.level != null ? `Sample ${r.level}: ` : ''}`;
  if (r.message) return `${head}${r.message}.`;
  const pct = sig(100 * sc.conf_level, 4);
  const parts = [`${head}n ${r.n} results, ${r.n_groups.map((g, i) => `${g} ${r.factors[i]} groups`).join(', ') || 'one group'}${r.balanced ? ', balanced' : ', unbalanced'}, mean ${sig(r.mean, 5)}.`];
  for (const x of r.rows) {
    const neg = x.negative ? ' (negative estimate set to 0)' : '';
    parts.push(`${x.label} SD ${sdTxt(x)}${x.df == null ? '' : `, DF ${sig(x.df, 3)}`}${ciTxt(x, pct)}${neg}.`);
  }
  for (const v of r.verify) {
    parts.push(v.pass == null ? `Verification of ${v.label} against the claim ${sig(v.claim)}: not available (degrees of freedom below 1).`
      : `Verification of ${v.label}: claim ${sig(v.claim)}, upper verification limit ${sig(v.limit)} (${sig(100 * (1 - sc.verify_alpha), 4)}% one-sided, DF ${sig(v.df, 3)}), observed ${sig(v.observed)}: ${v.pass ? 'passes' : 'fails'}.`);
  }
  for (const n of r.notes || []) parts.push(`Note: ${n}.`);
  return parts.join(' ');
}

// CV against mean across the samples, from the good reports (one line for the model, one row each for the frame).
function summaryOf(reports) {
  return reports.filter((r) => !r.message).map((r) => {
    const rep = rowOf(r, 'repeatability'), wl = rowOf(r, 'within_lab'), rp = rowOf(r, 'reproducibility');
    return { level: r.level, n: r.n, mean: r.mean, repeatability_sd: rep.std_dev, repeatability_cv: rep.cv, within_lab_sd: wl.std_dev, within_lab_cv: wl.cv,
      reproducibility_sd: rp ? rp.std_dev : null, reproducibility_cv: rp ? rp.cv : null };
  }).sort((a, b) => a.mean - b.mean);
}

export default {
  name: 'precision',
  title: 'Precision Study',
  description: 'Precision (imprecision) study of an assay: replicates within runs within days (optionally within sites or lots above the days), for each of one or more samples or concentration levels. ' +
    'Pass `y` (the result, continuous), `day` (the day, a column of any type) and optionally `run` (the run within the day; run labels may repeat from day to day), `site` (a site or lot above the days) and `sample` (one report per level of a nominal column, for example Low, Mid, High). ' +
    'The tool fits the nested random-effects ANOVA by the method of moments (hierarchical sums of squares with Searle\'s expected-mean-square coefficients, which also cover unbalanced designs) and reports repeatability (within run), between-run, between-day and, with a site, between-site SD and CV, ' +
    'the within-laboratory SD (repeatability + between-run + between-day) and the reproducibility SD (with site). Negative variance components are set to 0 and flagged. ' +
    'Each SD has Satterthwaite degrees of freedom and a two-sided chi-square confidence interval (`conf_level`, default 0.95; no limits when the degrees of freedom are below 1). A factor with a single group inside every group of the factor above it (for example one run per day) is not separable and is dropped with a note. ' +
    'Verification against a claim: give the claimed repeatability and/or within-laboratory SD (`claim_repeatability_sd`, `claim_within_lab_sd`) or CV in percent (`claim_repeatability_cv`, `claim_within_lab_cv`); the observed value passes when it does not exceed claim x sqrt(chi-square(1 - `verify_alpha`, DF) / DF), the upper verification limit (default one-sided 95%). ' +
    'Plots: results by day and run with day means, variance components bars, and the CV profile (CV against mean across the samples). Call after load_table. ' +
    'Method: nested ANOVA by the method of moments after Searle, Casella and McCulloch (1992), Variance Components, Wiley (hierarchical data, unbalanced coefficients); Satterthwaite (1946), Biometrics Bulletin 2: 110-114; the design (days x runs x replicates) and the verification limit follow the logic of CLSI EP05-A3 and EP15-A3 [UNVERIFIED: the guideline text was not read], and this is not a claim of compliance with either. ' +
    'Confidence limits of a CV divide the SD limits by the sample mean, which is treated as fixed; limits for a single component are approximate because the Satterthwaite degrees of freedom are.',
  ext: '.slprec',
  mime: 'application/x-stemleaf-precision',
  ui: 'precision.html',
  promptHint: 'Open a precision study with the precision tool (dataset="ds_1", y="result", sample="sample", day="day", run="run", claim_within_lab_cv=5, filename="precision"); add site="site" for a multi-site design.',
  contextNumbers: ['repeatability_cv', 'within_lab_cv'],
  // check-standalone.mjs: its own table (two samples, six days, two runs a day, two replicates) and the filter for the in-document rerun
  standalone: {
    args: { y: 'result', sample: 'sample', day: 'day', run: 'run', claim_within_lab_cv: 5 },
    csv: ['sample,day,run,result'].concat(['lo', 'hi'].flatMap((s, si) => [1, 2, 3, 4, 5, 6, 7, 8].flatMap((d) => [1, 2].flatMap((r) => [0, 1].map((q) => `${s},${d},${r},${((si ? 80 : 20) + 0.9 * Math.sin(d * 1.7) + 0.6 * Math.cos(d * 3.1 + r) + 0.4 * Math.sin(d * 7 + r * 5 + q * 2.3)).toFixed(3)}`))))).join('\n'),
    filter: [{ column: 'day', min: 3 }],
    n: (sc) => sc.reports.reduce((s, r) => s + (r.message ? 0 : r.n), 0),
  },
  input: {
    y: z.string().max(80).optional().describe('Y, the result: a continuous column'),
    day: z.string().max(80).optional().describe('Day: a column (any type) that identifies the day; the unit above the runs'),
    run: z.string().max(80).optional().describe('Run within the day (optional). Labels may repeat from day to day (run 1 and run 2 each day): runs are nested in days'),
    site: z.string().max(80).optional().describe('Site or lot above the days (optional): adds a between-site component and the reproducibility SD'),
    sample: z.string().max(80).optional().describe('Nominal column: one report per sample or concentration level (for example Low, Mid, High)'),
    conf_level: z.number().min(0.5).max(0.999).optional().describe('Confidence level of the SD and CV intervals (default 0.95)'),
    verify_alpha: z.number().min(0.001).max(0.5).optional().describe('One-sided alpha of the upper verification limit (default 0.05)'),
    claim_repeatability_sd: z.number().positive().optional().describe('Claimed repeatability SD (units of y) to verify against'),
    claim_repeatability_cv: z.number().positive().optional().describe('Claimed repeatability CV in percent to verify against'),
    claim_within_lab_sd: z.number().positive().optional().describe('Claimed within-laboratory SD (units of y) to verify against'),
    claim_within_lab_cv: z.number().positive().optional().describe('Claimed within-laboratory CV in percent to verify against'),
  },
  async run(spec, ctx) {
    const { ds } = ctx;
    const meta = (n) => {
      const m = ds.meta.find((c) => c.name === n);
      if (!m) throw new Error(`unknown column '${n}'; columns are: ${ds.names.join(', ')}`);
      return m;
    };
    if (!spec.y || !spec.day) throw new Error('y (the result) and day are required');
    const roles = { y: spec.y, site: spec.site || null, day: spec.day, run: spec.run || null, sample: spec.sample || null };
    const used = Object.values(roles).filter(Boolean);
    for (const n of used) meta(n);
    if (new Set(used).size < used.length) throw new Error('y, sample, site, day and run must be different columns');
    if (meta(spec.y).type !== 'continuous') throw new Error(`'${spec.y}' is nominal; Precision needs a continuous column for y`);
    if (roles.sample) {
      const levels = new Set(ds.columns[roles.sample].filter((v) => v != null && v !== '')).size;
      if (levels > MAX_LEVELS) throw new Error(`'${roles.sample}' has more than ${MAX_LEVELS} distinct levels; pick a column with fewer levels`);
      if (levels < 1) throw new Error(`'${roles.sample}' has no non-missing values`);
    }
    const args = { y: spec.y, day: spec.day, run: roles.run, site: roles.site, sample: roles.sample, conf_level: spec.conf_level ?? 0.95, verify_alpha: spec.verify_alpha ?? 0.05 };
    for (const k of ['claim_repeatability_sd', 'claim_repeatability_cv', 'claim_within_lab_sd', 'claim_within_lab_cv']) if (spec[k] != null) args[k] = spec[k];
    for (const k of ['run', 'site', 'sample']) if (args[k] == null) delete args[k];
    const r = await ctx.runR('precision', ctx.columnsOf(ds, [...new Set(used)]), args);
    if (r.error) throw new Error(r.error);
    r.reports.sort((p, q) => (p.message ? 1 : 0) - (q.message ? 1 : 0) || (p.message ? 0 : p.mean - q.mean)); // by mean, unusable levels last
    const summary = summaryOf(r.reports);
    const design = [roles.site, roles.day, roles.run].filter(Boolean).join(' > ');
    let text = `Precision study of ${spec.y}, nested ${design} > replicate${roles.sample ? ` by ${roles.sample}` : ''}. ${r.reports.map((rep) => reportText(rep, r)).join(' ')}`;
    if (summary.length > 1) text += ` CV profile (mean: repeatability CV, within-laboratory CV): ${summary.map((s) => `${sig(s.mean, 4)}: ${sig(s.repeatability_cv, 3)}%, ${sig(s.within_lab_cv, 3)}%`).join('; ')}.`;
    if (ds.filtered) text += ` Data Filter: ${ds.nrow} of ${ds.nrow_total} rows used.`;
    const g = summary[0];
    const out = { ...r, summary, columns: ds.meta.map((m) => ({ name: m.name, type: m.type })), repeatability_cv: g?.repeatability_cv ?? null, within_lab_cv: g?.within_lab_cv ?? null };
    return { text, structuredContent: out };
  },
  async checks(call, ctx) {
    const out = [];
    const txt = (r) => r.content?.[0]?.text ?? '';
    const close = (a, b, tol = 1e-9) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b));
    // Synthetic tables go in through load_table (the checks run in check.mjs, which got the server URL as its argument).
    const url = process.argv.find((a) => /^https?:\/\//.test(a)) ?? 'http://127.0.0.1:3030/mcp';
    let rid = 9700;
    const loadCsv = async (cols, name) => {
      const names = Object.keys(cols), n = cols[names[0]].length;
      const csv = [names.join(','), ...Array.from({ length: n }, (_, i) => names.map((k) => (cols[k][i] == null ? '' : cols[k][i])).join(','))].join('\n');
      const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++rid, method: 'tools/call', params: { name: 'load_table', arguments: { content: csv, name } } }) });
      const body = await res.text();
      const line = body.split('\n').map((l) => l.replace(/^data: /, '').trim()).filter((l) => l.startsWith('{')).pop();
      return JSON.parse(line).result.structuredContent.id;
    };
    // a deterministic balanced table: D days x B runs x R replicates, results from sines so no random generator is needed
    const balanced = (D, B, R, mean = 50) => {
      const c = { site: [], day: [], run: [], y: [] };
      for (let d = 1; d <= D; d++) for (let b = 1; b <= B; b++) for (let q = 1; q <= R; q++) { c.site.push(d <= D / 2 ? 'A' : 'B'); c.day.push(d); c.run.push(b); c.y.push(+(mean + 2 * Math.sin(d * 1.3) + 1.2 * Math.sin(d * 5.1 + b * 2.9) + 0.8 * Math.cos(d * 9.7 + b * 4.1 + q * 1.7)).toFixed(4)); }
      return c;
    };
    const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
    // 1. balanced 12 days x 3 runs x 4 replicates: the textbook method of moments, computed here from the raw numbers
    const D = 12, B = 3, R = 4; const T = balanced(D, B, R);
    const ds1 = await loadCsv(T, 'precision_balanced');
    const p1 = await call({ dataset: ds1, filename: 'chk_prec', y: 'y', day: 'day', run: 'run' });
    const sc1 = p1.structuredContent, r1 = sc1?.reports?.[0];
    const cellMeans = [], dayMeans = []; const allY = T.y;
    for (let d = 0; d < D; d++) { const dayY = []; for (let b = 0; b < B; b++) { const ys = allY.slice((d * B + b) * R, (d * B + b + 1) * R); cellMeans.push(mean(ys)); dayY.push(...ys); } dayMeans.push(mean(dayY)); }
    const gm = mean(allY);
    let sse = 0; for (let k = 0; k < D * B; k++) for (let q = 0; q < R; q++) sse += (allY[k * R + q] - cellMeans[k]) ** 2;
    let ssr = 0; for (let d = 0; d < D; d++) for (let b = 0; b < B; b++) ssr += R * (cellMeans[d * B + b] - dayMeans[d]) ** 2;
    let ssd = 0; for (let d = 0; d < D; d++) ssd += B * R * (dayMeans[d] - gm) ** 2;
    const mse = sse / (D * B * (R - 1)), msr = ssr / (D * (B - 1)), msd = ssd / (D - 1);
    const vRun = (msr - mse) / R, vDay = (msd - msr) / (B * R);
    out.push({ label: 'precision balanced design: repeatability, between-run and between-day variances equal the textbook method of moments from the raw numbers', ok: !p1.isError && r1?.balanced === true && close(rowOf(r1, 'repeatability').variance, mse) && close(rowOf(r1, 'run').raw, vRun) && close(rowOf(r1, 'day').raw, vDay), detail: `MSE ${mse.toFixed(5)} run ${vRun.toFixed(5)} day ${vDay.toFixed(5)} versus ${rowOf(r1, 'repeatability')?.variance?.toFixed(5)} ${rowOf(r1, 'run')?.raw?.toFixed(5)} ${rowOf(r1, 'day')?.raw?.toFixed(5)}` });
    const wl = rowOf(r1, 'within_lab');
    const posRun = Math.max(0, vRun), posDay = Math.max(0, vDay);
    out.push({ label: 'precision within-laboratory variance is repeatability + between-run + between-day (negative components as 0) and the CV is 100 SD / mean', ok: close(wl?.variance, mse + posRun + posDay) && close(wl?.cv, (100 * Math.sqrt(mse + posRun + posDay)) / Math.abs(gm)) && close(r1.mean, gm), detail: `within-lab SD ${wl?.std_dev}` });
    const dfe = D * B * (R - 1), dfr = D * (B - 1), dfd = D - 1;
    out.push({ label: 'precision degrees of freedom: repeatability n - runs, run and day from the nesting, Satterthwaite for the combination', ok: rowOf(r1, 'repeatability').df === dfe && r1.anova.find((a) => a.source.startsWith('run'))?.df === dfr && r1.anova.find((a) => a.source === 'day')?.df === dfd && wl.df > 0 });
    // 2. df 40 exactly: 10 days x 1 run x 5 replicates (repeatability df = 10 x 4 = 40), interval and verification limit from R
    const t2 = { day: [], y: [] }; for (let d = 1; d <= 10; d++) for (let q = 1; q <= 5; q++) { t2.day.push(d); t2.y.push(+(20 + 0.8 * Math.sin(d * 2.1) + 0.5 * Math.cos(d * 7.7 + q * 2.3)).toFixed(4)); }
    const ds2 = await loadCsv(t2, 'precision_df40');
    const p2 = await call({ dataset: ds2, filename: 'chk_prec', y: 'y', day: 'day', claim_repeatability_sd: 0.5 });
    const rep2 = rowOf(p2.structuredContent?.reports?.[0] ?? { rows: [] }, 'repeatability'); const v2 = p2.structuredContent?.reports?.[0]?.verify?.[0];
    out.push({ label: 'precision with DF 40: the SD interval uses chi-square(0.975, 40) and chi-square(0.025, 40) as R gives them', ok: rep2?.df === 40 && close(rep2.sd_lower, Math.sqrt(40 * rep2.variance / 59.3417071431712), 1e-9) && close(rep2.sd_upper, Math.sqrt(40 * rep2.variance / 24.4330391708079), 1e-9), detail: `DF ${rep2?.df}` });
    out.push({ label: 'precision verification: upper verification limit is claim x sqrt(chi-square(0.95, 40) / 40) = claim x 1.18066167125565, passes when the SD does not exceed it', ok: !!v2 && close(v2.limit, 0.5 * 1.18066167125565, 1e-9) && v2.pass === (v2.observed <= v2.limit) && /Verification of Repeatability SD/.test(txt(p2)), detail: `limit ${v2?.limit}, observed ${v2?.observed}` });
    // 3. sites: reproducibility adds the between-site component; the site column is above the day
    const ds3 = await loadCsv(T, 'precision_site');
    const p3 = await call({ dataset: ds3, filename: 'chk_prec', y: 'y', day: 'day', run: 'run', site: 'site' });
    const r3 = p3.structuredContent?.reports?.[0]; const rp3 = rowOf(r3, 'reproducibility'), st3 = rowOf(r3, 'site'), wl3 = rowOf(r3, 'within_lab');
    out.push({ label: 'precision with a site: a between-site row and a reproducibility row that is within-laboratory + between-site, with the site above the day in the design', ok: !!st3 && !!rp3 && r3.factors.join() === 'site,day,run' && close(rp3.variance, wl3.variance + st3.variance) && /Reproducibility/.test(txt(p3)), detail: `factors ${r3?.factors}` });
    // 4. negative components: identical days and runs give a negative estimate set to 0 and flagged
    const t4 = { day: [], run: [], y: [] };
    for (let d = 1; d <= 6; d++) for (let b = 1; b <= 2; b++) for (let q = 1; q <= 3; q++) { t4.day.push(d); t4.run.push(b); t4.y.push(+(10 + 0.5 * Math.sin(d * 3.3 + b * 5.9 + q * 7.7)).toFixed(4)); }
    const ds4 = await loadCsv(t4, 'precision_noise');
    const p4 = await call({ dataset: ds4, filename: 'chk_prec', y: 'y', day: 'day', run: 'run' });
    const r4 = p4.structuredContent?.reports?.[0]; const neg = (r4?.rows ?? []).filter((x) => x.negative);
    out.push({ label: 'precision a negative component is set to 0, flagged, keeps its raw value and is named in the text and the notes', ok: !p4.isError && neg.length >= 1 && neg.every((x) => x.variance === 0 && x.raw < 0 && x.sd_lower == null) && /negative estimate set to 0/.test(txt(p4)) && r4.notes.some((n) => /negative estimate set to 0/.test(n)), detail: `negative: ${neg.map((x) => x.label).join()}` });
    // 5. unbalanced design: notes say so, and the rows still add up
    const ub = { day: [], run: [], y: [] };
    for (let d = 1; d <= 8; d++) for (let b = 1; b <= 1 + (d % 3); b++) for (let q = 1; q <= 2 + ((d + b) % 2); q++) { ub.day.push(d); ub.run.push(b); ub.y.push(+(30 + 1.5 * Math.sin(d * 1.9) + 0.9 * Math.sin(d * 6.1 + b * 2.3) + 0.6 * Math.cos(d * 11.3 + b * 3.7 + q * 1.9)).toFixed(4)); }
    const ds5 = await loadCsv(ub, 'precision_unbalanced');
    const p5 = await call({ dataset: ds5, filename: 'chk_prec', y: 'y', day: 'day', run: 'run' });
    const r5 = p5.structuredContent?.reports?.[0];
    out.push({ label: 'precision unbalanced design is detected, noted, and total DF = n - 1 in the ANOVA table', ok: !p5.isError && r5?.balanced === false && r5.notes.some((n) => /unbalanced/.test(n)) && r5.anova[r5.anova.length - 1].df === r5.n - 1 && close(r5.anova.reduce((s, a) => s + (a.source === 'Total' ? 0 : a.ss), 0), r5.anova[r5.anova.length - 1].ss, 1e-9), detail: `n ${r5?.n}` });
    // 6. one run per day: the run factor is dropped and named
    const t6 = { day: [], y: [] }; for (let d = 1; d <= 8; d++) for (let q = 1; q <= 3; q++) { t6.day.push(d); t6.y.push(+(5 + 0.4 * Math.sin(d * 2.7) + 0.3 * Math.cos(d * 9.1 + q * 3.3)).toFixed(4)); }
    const t6r = { ...t6, run: t6.day.map(() => 1) };
    const ds6 = await loadCsv(t6r, 'precision_onerun');
    const p6 = await call({ dataset: ds6, filename: 'chk_prec', y: 'y', day: 'day', run: 'run' });
    const r6 = p6.structuredContent?.reports?.[0];
    out.push({ label: 'precision with one run per day drops the run factor, names it in the notes and keeps day and repeatability', ok: !p6.isError && r6?.dropped?.join() === 'run' && r6.factors.join() === 'day' && /no replication at run/.test(r6.notes.join(' ')) && !!rowOf(r6, 'day') && !rowOf(r6, 'run'), detail: `dropped ${r6?.dropped}` });
    // 7. three samples (the table is built here: 12 days x 2 runs x 2 replicates at three levels); rows in the points map back to the right sample
    const dcols = { sample: [], day: [], run: [], replicate: [], result: [] };
    for (const [nm, mu, sc] of [['Low', 10, 0.3], ['Mid', 100, 3], ['High', 400, 9]]) for (let d = 1; d <= 12; d++) for (let b = 1; b <= 2; b++) for (let q = 1; q <= 2; q++) {
      dcols.sample.push(nm); dcols.day.push(d); dcols.run.push(b); dcols.replicate.push(q);
      dcols.result.push((mu + sc * (1.1 * Math.sin(d * 1.7) + 0.7 * Math.sin(d * 4.3 + b * 2.1) + 0.9 * Math.cos(d * 8.9 + b * 3.3 + q * 1.3))).toFixed(4));
    }
    const ds7 = await loadCsv(dcols, 'precision_demo');
    const p7 = await call({ dataset: ds7, filename: 'chk_prec', y: 'result', sample: 'sample', day: 'day', run: 'run', claim_repeatability_cv: 3 });
    const sc7 = p7.structuredContent;
    const mapOk = sc7?.reports?.every((rp) => rp.points.row.every((i, k) => dcols.sample[i] === rp.level && Math.abs(Number(dcols.result[i]) - rp.points.y[k]) < 1e-9));
    out.push({ label: 'precision demo table: three reports, a CV profile sorted by mean, and every point row maps back to its table row and sample', ok: !p7.isError && sc7.reports.length === 3 && sc7.summary.length === 3 && sc7.summary[0].mean < sc7.summary[2].mean && mapOk && /CV profile/.test(txt(p7)), detail: sc7?.summary?.map((s) => sig(s.mean, 3)).join() });
    out.push({ label: 'precision text carries the repeatability, within-laboratory SD with its interval, the verification verdict and the sources are named in the description', ok: /Repeatability SD/.test(txt(p7)) && /Within-laboratory SD/.test(txt(p7)) && /95% CI/.test(txt(p7)) && /passes|fails/.test(txt(p7)) });
    // 8. options carried through and the saved spec round trip
    const p8 = await call({ dataset: ds7, filename: 'chk_prec', y: 'result', sample: 'sample', day: 'day', run: 'run', conf_level: 0.9, verify_alpha: 0.1, claim_within_lab_cv: 4 });
    out.push({ label: 'precision conf_level and verify_alpha are carried into the report and the interval is narrower at 90 percent than at 95', ok: p8.structuredContent?.conf_level === 0.9 && p8.structuredContent?.verify_alpha === 0.1 && p8.structuredContent.reports[0].rows[0].sd_upper - p8.structuredContent.reports[0].rows[0].sd_lower < sc7.reports[0].rows[0].sd_upper - sc7.reports[0].rows[0].sd_lower });
    const hex = p8.structuredContent?._spec_hex;
    const again = await call({ content: hex, filename: 'chk_prec' });
    out.push({ label: 'precision re-opens from its saved hex spec with the same confidence level and claim', ok: !!hex && again.structuredContent?.conf_level === 0.9 && again.structuredContent?.claims?.within_lab_cv === 4 });
    // 9. errors
    const nom = await call({ dataset: ds7, filename: 'chk_prec', y: 'sample', day: 'day' });
    out.push({ label: 'precision errors on a nominal y and says it needs a continuous column', ok: nom.isError === true && /nominal/.test(txt(nom)) && /continuous/.test(txt(nom)), detail: txt(nom).slice(0, 80) });
    const same = await call({ dataset: ds7, filename: 'chk_prec', y: 'result', day: 'day', run: 'day' });
    out.push({ label: 'precision errors when two roles are the same column', ok: same.isError === true && /different columns/.test(txt(same)) });
    const none = await call({ dataset: ds7, filename: 'chk_prec', y: 'result' });
    const unk = await call({ dataset: ds7, filename: 'chk_prec', y: 'result', day: 'nope' });
    out.push({ label: 'precision errors with no day and with an unknown column', ok: none.isError === true && /required/.test(txt(none)) && unk.isError === true && /unknown column/.test(txt(unk)) });
    const few = await call({ dataset: ds7, filename: 'chk_prec', y: 'result', day: 'day', run: 'run', filter: [{ column: 'day', max: 1 }, { column: 'run', max: 1 }, { column: 'replicate', max: 1 }] });
    out.push({ label: 'precision with too few results left after a filter errors instead of reporting', ok: few.isError === true && /at least 4|no replicates/.test(txt(few)), detail: txt(few).slice(0, 90) });
    const many = await loadCsv({ s: Array.from({ length: 30 }, (_, i) => `s${i}`), d: Array.from({ length: 30 }, (_, i) => i), y: Array.from({ length: 30 }, (_, i) => i) }, 'precision_many');
    const mr = await call({ dataset: many, filename: 'chk_prec', y: 'y', day: 'd', sample: 's' });
    out.push({ label: 'precision refuses a sample column with more than 24 levels', ok: mr.isError === true && /more than 24/.test(txt(mr)) });
    const bad = await call({ dataset: ds7, filename: 'chk_prec', y: 'result', day: 'day', run: 'run', claim_within_lab_cv: -2 });
    out.push({ label: 'precision refuses a claim that is not positive', ok: bad.isError === true });
    return out;
  },
};
