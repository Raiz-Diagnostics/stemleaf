// Curate raw/pone.0213551.s001.xlsx (S1 Dataset of Berzaczy et al. 2019, PLoS One) into table.csv.
// Shared by spleen-ct-diagnostic and spleen-ct-correlation (each folder carries its own copy of the raw file and this script).
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readXlsx, toCsv } from '../lib/xlsx.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const { sheets } = readXlsx(join(here, 'raw', 'pone.0213551.s001.xlsx'));
const rows = sheets[0].rows;
const head = rows[0].map((h) => String(h ?? '').trim());
const col = (name) => { const i = head.indexOf(name); if (i < 0) throw new Error('missing column ' + name); return i; };
const out = [];
for (const r of rows.slice(1)) {
  if (r[col('Patient number')] == null) continue;
  const liverMean = r[col('Liver SUVmean')], liverMax = r[col('LiverSUVmax')];
  const spleenMean = r[col('SpleenSUVmean')], spleenMax = r[col('SpleenSUVmax')];
  out.push({
    patient: r[col('Patient number')],
    spleen_cc_mm: r[col('SpleenCC')], // cranio-caudal diameter; values are in millimetres (for example 167)
    liver_suv_mean: liverMean,
    liver_suv_max: liverMax,
    spleen_suv_mean: spleenMean,
    spleen_suv_max: spleenMax,
    // Reference standard (paper): spleen uptake higher than liver uptake = involved. Primary reading: SUVmean.
    involved_suvmean: spleenMean > liverMean ? 'involved' : 'not involved',
    // Reading named in advance: SUVmax.
    involved_suvmax: spleenMax > liverMax ? 'involved' : 'not involved',
    ratio_suv_mean: spleenMean / liverMean,
    ratio_suv_max: spleenMax / liverMax,
  });
}
const cols = ['patient', 'spleen_cc_mm', 'liver_suv_mean', 'liver_suv_max', 'spleen_suv_mean', 'spleen_suv_max', 'involved_suvmean', 'involved_suvmax', 'ratio_suv_mean', 'ratio_suv_max'];
writeFileSync(join(here, 'table.csv'), toCsv(out, cols));
console.log(`table.csv: ${out.length} rows`);
