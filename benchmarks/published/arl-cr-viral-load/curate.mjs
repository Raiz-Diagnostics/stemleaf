// Curate raw/pone.0272282.s001.zip (S1 Data of Rapiti et al. 2022, PLoS One) into table.csv for the 2 x 2 table of
// viral load by complete remission (Table 1 of the paper). Deterministic; reads only raw/.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { unzip, toCsv } from '../lib/xlsx.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const text = unzip(readFileSync(join(here, 'raw', 'pone.0272282.s001.zip'))).get('S1_Data')();
function parseLine(l) { const o = []; let c = '', q = false; for (const ch of l) { if (ch === '"') q = !q; else if (ch === ',' && !q) { o.push(c); c = ''; } else c += ch; } o.push(c); return o; }
const lines = text.trim().split(/\r?\n/);
const head = parseLine(lines[0]).map((h) => h.trim());
const col = (name) => { const i = head.findIndex((h) => h.startsWith(name)); if (i < 0) throw new Error('missing column ' + name); return i; };
const rows = [];
for (const r of lines.slice(1).map(parseLine)) {
  const vl = r[col('Viral load')].trim(); // 0 = undetectable or < 50 copies/ml, 1 = >= 50; blank = not measured (37 patients)
  if (vl === '') continue; // the paper: "only 65 patients had information" on viral load
  rows.push({
    patient: r[col('Patient Number')],
    viral_load: vl === '0' ? 'undetectable or <50' : '>=50',
    complete_remission: r[col('Complete remission')].trim() === '1' ? 'CR' : 'no CR',
  });
}
writeFileSync(join(here, 'table.csv'), toCsv(rows, ['patient', 'viral_load', 'complete_remission']));
console.log(`table.csv: ${rows.length} rows`);
