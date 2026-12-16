// Checks for the Stability tile that need its own table (testdata/stability_demo.csv). A tile's `checks` cannot call
// load_table, a plain module's can, so the study checks live here; the module registers no tools.
// Expected numbers come from R, run when the demo table was generated: lm(potency ~ month) per lot with confint(),
// anova(lm(potency ~ lot + month), lm(potency ~ lot * month)) for the slopes, anova(lm(potency ~ month),
// lm(potency ~ lot + month)) for the intercepts, and uniroot() on predict(se.fit) for the one-sided 95 percent lower
// bound against 90 (tolerance 1e-12).
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const close = (a, b, tol = 1e-8) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b));

export default {
  name: 'stability_checks',
  register() { /* no tools: the checks below only exercise load_table, platforms and stability */ },
  async checks(call, ctx) {
    const out = [];
    const csv = readFileSync(join(here, '..', 'testdata', 'stability_demo.csv'), 'utf8');
    const loaded = await call('load_table', { content: csv, name: 'stability_demo' });
    const id = loaded.structuredContent?.id;
    out.push({ label: 'stability demo table loads (36 rows) and load_table suggests Stability with month, potency and lot', ok: !!id && loaded.structuredContent.nrow === 36 && /stability \{[^}]*"time":"month"[^}]*"y":"potency"[^}]*"lot":"lot"/.test(loaded.content?.[0]?.text ?? ''), detail: (loaded.content?.[0]?.text ?? '').split('\n').find((l) => /stability/.test(l))?.slice(0, 140) });
    if (!id) return out;
    const res = await call('stability', { dataset: id, filename: 'chk_stab_demo', time: 'month', y: 'potency', lot: 'lot', lower: 90 });
    const sc = res.structuredContent ?? {}; const [A, B, C] = sc.lots ?? [];
    out.push({ label: 'stability demo gives three lots of 12 rows, Lot C degrading fastest', ok: sc.n_lots === 3 && A?.lot === 'Lot A' && C?.lot === 'Lot C' && A.n === 12 && C.n === 12 && C.slope < B.slope && B.slope < A.slope && sc.n === 36 });
    out.push({ label: 'stability Lot A matches R lm: intercept 100.320714286, slope -0.236547619048, RMSE 0.435495202532, p 5.90127265778e-07, R2 0.925325101449', ok: close(A?.intercept, 100.320714286, 1e-9) && close(A?.slope, -0.236547619048, 1e-9) && close(A?.rmse, 0.435495202532, 1e-9) && close(A?.prob_t, 5.90127265778e-07, 1e-8) && close(A?.r2, 0.925325101449, 1e-9) });
    out.push({ label: 'stability Lot C matches R lm and confint: slope -0.699142857143, 95 percent interval -0.752741737627 to -0.645543976658', ok: close(C?.slope, -0.699142857143, 1e-9) && close(C?.slope_lower, -0.752741737627, 1e-9) && close(C?.slope_upper, -0.645543976658, 1e-9) });
    const p = sc.poolability;
    out.push({ label: 'stability poolability matches R anova: slopes F 117.810074919 (p 6.20731179281e-15), intercepts F 23.2840611394 (p 5.73399975415e-07); the lots do not pool', ok: close(p?.slopes.f_ratio, 117.810074919, 1e-9) && close(p?.slopes.prob_f, 6.20731179281e-15, 1e-7) && close(p?.intercepts.f_ratio, 23.2840611394, 1e-9) && close(p?.intercepts.prob_f, 5.73399975415e-07, 1e-7) && sc.decision === 'separate' && sc.model_used === 'separate' });
    const lines = sc.models?.separate?.lines ?? [];
    out.push({ label: 'stability shelf life against a lower limit of 90 matches uniroot on the one-sided 95 percent bound: Lot C 14.0448703503 (inside the data), Lot A 38.5620921195 (extrapolated)', ok: close(lines[2]?.shelf_time, 14.0448703503, 1e-9) && lines[2].shelf_extrapolated === false && close(lines[0]?.shelf_time, 38.5620921195, 1e-9) && lines[0].shelf_extrapolated === true && sc.limiting === 'Lot C' && close(sc.shelf_time, 14.0448703503, 1e-9), detail: `C ${lines[2]?.shelf_time}` });
    out.push({ label: 'stability text names the limiting lot, the extrapolation and the poolability decision', ok: /Shortest: 14\.04\d* \(Lot C\)/.test(res.content?.[0]?.text ?? '') && /extrapolated/.test(res.content?.[0]?.text ?? '') && /separate lines per lot/.test(res.content?.[0]?.text ?? '') });
    // forcing the pooled model gives one line and a shelf life from all 36 rows
    const pooled = await call('stability', { dataset: id, filename: 'chk_stab_demo', time: 'month', y: 'potency', lot: 'lot', lower: 90, model: 'pooled' });
    const pl = pooled.structuredContent?.models?.pooled;
    out.push({ label: 'stability model pooled gives one line on 34 error DF and notes that the tests point to separate lines', ok: !pooled.isError && pl?.lines?.length === 1 && pl.df === 34 && pooled.structuredContent.curves.length === 1 && /point to 'separate'/.test((pooled.structuredContent.notes ?? []).join(' ')) });
    // filter drops rows and the Rows linkage keeps their numbers
    const filt = await call('stability', { dataset: id, filename: 'chk_stab_demo', time: 'month', y: 'potency', lot: 'lot', lower: 90, filter: [{ column: 'month', max: 12 }] });
    out.push({ label: 'stability with a Data Filter (month up to 12) uses 30 rows and every point carries its row number', ok: !filt.isError && filt.structuredContent?.n === 30 && filt.structuredContent.points.row.length === 30 && filt.structuredContent.points.row.every(Number.isInteger) });
    // log scale
    const lg = await call('stability', { dataset: id, filename: 'chk_stab_demo', time: 'month', y: 'potency', lot: 'lot', lower: 90, log: true });
    out.push({ label: 'stability on the log scale reports the limit on the original scale and a percent-per-unit slope', ok: !lg.isError && lg.structuredContent?.log === true && close(lg.structuredContent.models.separate.lines[0].lower.limit, 90) && lg.structuredContent.lots[0].slope_pct < 0 });
    return out;
  },
};
