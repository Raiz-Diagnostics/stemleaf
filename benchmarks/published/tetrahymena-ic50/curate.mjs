// Curate raw/pone.0284309.s005.zip (S1 File of Harpel et al. 2023, PLoS One: "IC50 and Growth Curve Data - <analog>.txt")
// into one long table: analog, condition (strain and temperature), replicate column, concentration (mM), growth (OD).
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { unzip, toCsv } from '../lib/xlsx.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const files = unzip(readFileSync(join(here, 'raw', 'pone.0284309.s005.zip')));
const analogs = [['5-FU', '5-fluorouracil'], ['Floxuridine', 'floxuridine'], ['5-deoxy-5-fluorouridine', "5'-deoxy-5-fluorouridine"], ['5-fluorouridine', '5-fluorouridine'], ['Gemcitabine', 'gemcitabine']];
const condName = { '428 RT': 'CU428 RT', 'NP1 RT': 'NP1 RT', '428 38C': 'CU428 37C', 'NP1 38C': 'NP1 37C' }; // the files say 38C; the paper says 37 degrees C
const out = [];
for (const [fileKey, analog] of analogs) {
  const text = files.get(`IC50 and Growth Curve Data - ${fileKey}.txt`)();
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== '');
  const head = lines[0].split('\t').map((h) => h.replace(/"/g, '').trim());
  const repCount = {};
  const colInfo = head.map((h, j) => { if (j === 0) return null; repCount[h] = (repCount[h] ?? 0) + 1; return { condition: condName[h], rep: repCount[h] }; });
  for (const l of lines.slice(1)) {
    const cells = l.split('\t');
    const conc = Number(cells[0]);
    // Concentration 0 (two control rows) cannot enter a fit on log concentration: excluded, as Prism's log(inhibitor) model does.
    if (!(conc > 0)) continue;
    for (let j = 1; j < head.length; j++) {
      const v = (cells[j] ?? '').trim();
      if (v === '') continue; // blank cell: no measurement in that replicate column
      out.push({ analog, condition: colInfo[j].condition, replicate: `rep${colInfo[j].rep}`, series: `${analog} | ${colInfo[j].condition} | rep${colInfo[j].rep}`, conc_mm: conc, od: Number(v) });
    }
  }
}
writeFileSync(join(here, 'table.csv'), toCsv(out, ['analog', 'condition', 'replicate', 'series', 'conc_mm', 'od']));
console.log(`table.csv: ${out.length} rows`);
