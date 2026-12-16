// Curate the eLife source data of Guo et al. 2019 (Figure 1, source data 2 and 3) into one table with a cohort column.
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readXlsx, toCsv } from '../lib/xlsx.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const out = [];
for (const [file, cohort] of [['elife-44310-fig1-data2.xlsx', 'training'], ['elife-44310-fig1-data3.xlsx', 'validation']]) {
  const rows = readXlsx(join(here, 'raw', file)).sheets[0].rows;
  const head = rows[0].map((h) => String(h ?? '').trim());
  const col = (name) => { const i = head.indexOf(name); if (i < 0) throw new Error(`${file}: missing column ${name}`); return i; };
  for (const r of rows.slice(1)) {
    if (r[col('Sample')] == null) continue;
    out.push({
      sample: r[col('Sample')],
      cohort,
      os_days: r[col('time')],
      status: r[col('status')], // 1 = dead, 0 = alive (the authors' code: "status: 1 for dead and 0 for alive")
      risk_group: r[col('group')], // low-risk / high-risk, split at the training median score
      risk_score: r[col('Four-DNA methylation')],
    });
  }
}
writeFileSync(join(here, 'table.csv'), toCsv(out, ['sample', 'cohort', 'os_days', 'status', 'risk_group', 'risk_score']));
console.log(`table.csv: ${out.length} rows`);
