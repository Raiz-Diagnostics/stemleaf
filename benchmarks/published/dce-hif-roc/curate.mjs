// Curate raw/pone.0221340.s001.xlsx (S1 Table of Lindgren et al. 2019, PLoS One) into table.csv.
// Shared by dce-hif-mannwhitney and dce-hif-roc (each folder carries its own copy of the raw file and this script).
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readXlsx, toCsv } from '../lib/xlsx.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const { sheets } = readXlsx(join(here, 'raw', 'pone.0221340.s001.xlsx'));
const rows = sheets[0].rows;
const head = rows[0].map((h) => String(h ?? '').trim());
const col = (name) => { const i = head.indexOf(name); if (i < 0) throw new Error('missing column ' + name); return i; };
const params = [['Ktrans L-ROI', 'ktrans_l'], ['Ktrans S-ROI', 'ktrans_s'], ['Kep L-ROI', 'kep_l'], ['Kep S-ROI', 'kep_s'], ['Ve L-ROI', 've_l'], ['Ve S-ROI', 've_s'], ['Vp L-ROI', 'vp_l'], ['Vp S-ROI', 'vp_s']];
const out = [];
for (const r of rows.slice(1)) {
  if (r[col('patient')] == null) continue;
  const hif = r[col('HIF-1α dic')]; // 1 = low, 2 = high (dichotomized at the median immunoreactive score)
  const o = { patient: r[col('patient')], hif1a: hif === 1 ? 'low' : hif === 2 ? 'high' : '' };
  for (const [src, dst] of params) o[dst] = r[col(src)];
  out.push(o);
}
writeFileSync(join(here, 'table.csv'), toCsv(out, ['patient', 'hif1a', ...params.map((p) => p[1])]));
console.log(`table.csv: ${out.length} rows`);
