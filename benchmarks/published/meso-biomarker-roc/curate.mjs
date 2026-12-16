// Curate raw/pone.0275936.s005.xlsx (S1 Dataset of Jimenez-Ramirez et al. 2022, PLoS One) into table.csv.
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readXlsx, toCsv } from '../lib/xlsx.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const { sheets } = readXlsx(join(here, 'raw', 'pone.0275936.s005.xlsx'));
const rows = sheets[0].rows;
const head = rows[0].map((h) => String(h ?? '').trim());
const col = (prefix) => { const i = head.findIndex((h) => h.startsWith(prefix)); if (i < 0) throw new Error('missing column ' + prefix); return i; };
const out = [];
for (const r of rows.slice(1)) {
  if (r[col('ID')] == null) continue;
  const cc = r[col('CA_CO')], sex = r[col('Sex')];
  out.push({
    id: r[col('ID')],
    status: cc === 1 ? 'case' : cc === 0 ? 'control' : '', // 1 = MPM case, 0 = control
    sex: sex === 1 ? 'men' : sex === 2 ? 'women' : '',      // 1 = men, 2 = women (sheet header)
    age: r[col('Age')],
    mesothelin_nmol_l: r[col('Mesothelin')],
    calretinin_ng_ml: r[col('Calretinin')],
    mir103a3p: r[col('miR_103a3p')],
  });
}
writeFileSync(join(here, 'table.csv'), toCsv(out, ['id', 'status', 'sex', 'age', 'mesothelin_nmol_l', 'calretinin_ng_ml', 'mir103a3p']));
console.log(`table.csv: ${out.length} rows`);
