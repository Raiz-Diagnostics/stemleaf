// Curate raw/pone.0277981.s002.xlsx (S1 Dataset of Dintshi et al. 2022, PLoS One; fetched by fetch.mjs, not committed)
// into table.csv (committed; CC BY 4.0 allows redistribution of this derived table).
import { writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readXlsx, toCsv } from '../lib/xlsx.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const file = join(here, 'raw', 'pone.0277981.s002.xlsx');
if (!existsSync(file)) { console.error('raw file missing: run node fetch.mjs first'); process.exit(1); }
const rows = readXlsx(file).sheets[0].rows; // sheet "Filtered Data"
const head = rows[0].map((h) => String(h ?? '').trim());
const col = (name) => { const i = head.indexOf(name); if (i < 0) throw new Error('missing column ' + name); return i; };
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const out = [];
for (const r of rows.slice(1)) {
  const rec = {
    age: num(r[col('AGE_TESTED_YEARS')]),
    tc: num(r[col('TOTAL_CHOLESTEROL (mmol/L)')]),
    tg: num(r[col('TRIGLYCERIDE (mmol/L)')]),
    hdl: num(r[col('HDL (mmol/L)')]),
    ldl_measured: num(r[col('LDL CHOLESTEROL (mmol/L)')]),
    ldl_friedewald: num(r[col('Friedewald SI')]), // computed by the authors: TC - HDL - TG/2.2 (checked on the first row)
    ldl_martin: num(r[col('Martin SI')]), // computed by the authors with the Johns Hopkins spreadsheet
  };
  if (Object.values(rec).every((v) => v == null)) continue; // empty formatted rows below the data
  if ([rec.tg, rec.ldl_measured, rec.ldl_friedewald, rec.ldl_martin].some((v) => v == null)) continue; // incomplete row (1)
  rec.tg_group = rec.tg < 1.7 ? 'TG < 1.7' : 'TG >= 1.7';
  out.push(rec);
}
// Reading named in advance (not the primary): the paper excluded 54 of 1301 results by "the Tukey test" without naming
// the variable; this flags Tukey fences (1.5 IQR beyond the quartiles, quantile type 7) on triglycerides.
const q = (xs, p) => { const s = [...xs].sort((a, b) => a - b); const h = (s.length - 1) * p, lo = Math.floor(h); return s[lo] + (h - lo) * (s[lo + 1 === s.length ? lo : lo + 1] - s[lo]); };
const tgs = out.map((r) => r.tg), q1 = q(tgs, 0.25), q3 = q(tgs, 0.75), iqr = q3 - q1;
for (const r of out) r.tukey_tg = r.tg < q1 - 1.5 * iqr || r.tg > q3 + 1.5 * iqr ? 'outlier' : 'kept';
const cols = ['age', 'tc', 'tg', 'hdl', 'ldl_measured', 'ldl_friedewald', 'ldl_martin', 'tg_group', 'tukey_tg'];
writeFileSync(join(here, 'table.csv'), toCsv(out, cols));
console.log(`table.csv: ${out.length} rows; TG < 1.7: ${out.filter((r) => r.tg < 1.7).length}; Tukey TG outliers: ${out.filter((r) => r.tukey_tg === 'outlier').length}`);
