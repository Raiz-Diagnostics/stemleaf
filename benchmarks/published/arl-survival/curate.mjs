// Curate raw/pone.0272282.s001.zip (S1 Data of Rapiti et al. 2022, PLoS One) into table.csv for the survival analysis.
// Run from anywhere: node curate.mjs. Deterministic; reads only raw/.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { unzip, toCsv } from '../lib/xlsx.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const text = unzip(readFileSync(join(here, 'raw', 'pone.0272282.s001.zip'))).get('S1_Data')();
function parseLine(l) { const o = []; let c = '', q = false; for (const ch of l) { if (ch === '"') q = !q; else if (ch === ',' && !q) { o.push(c); c = ''; } else c += ch; } o.push(c); return o; }
const lines = text.trim().split(/\r?\n/);
const head = parseLine(lines[0]).map((h) => h.trim());
const col = (name) => { const i = head.indexOf(name); if (i < 0) throw new Error('missing column ' + name); return i; };
const rows = lines.slice(1).map(parseLine).map((r) => {
  const os = Number(r[col('Overall survival (months)')]);
  const status = r[col('Died/Lost to follow-up')].trim(); // "", "Died" or "LTFU"
  const cycles = r[col('Number of cehmotherapy cycles')].trim(); // "<6" or "8" (the paper's "6-8" group)
  return {
    patient: r[col('Patient Number')],
    os_months: os,
    // Primary reading: the deposited outcome column combines death and loss to follow-up; both are counted as the event.
    event_died_or_ltfu: status === '' ? 0 : 1,
    // Reading named in advance: deaths only (losses to follow-up censored).
    event_died: status === 'Died' ? 1 : 0,
    // Reading named in advance: the paper speaks of 4-year OS; administrative censoring at 48 months.
    os_months_48: Math.min(os, 48),
    event_died_or_ltfu_48: status !== '' && os <= 48 ? 1 : 0,
    ipi: r[col('IPI')].trim(),
    aaipi: r[col('Age-adjusted IPI')].trim(),
    stage: r[col('Ann Arbor Stage')].trim(), // "Early stage" (reference) or "Late stage"
    // Relabelled so that the sorted first level (Stemleaf's Cox reference) is the paper's reference "<6".
    cycles: cycles === '<6' ? 'a fewer than 6' : cycles === '8' ? 'b 6 to 8' : '',
  };
});
const cols = ['patient', 'os_months', 'event_died_or_ltfu', 'event_died', 'os_months_48', 'event_died_or_ltfu_48', 'ipi', 'aaipi', 'stage', 'cycles'];
writeFileSync(join(here, 'table.csv'), toCsv(rows, cols));
console.log(`table.csv: ${rows.length} rows`);
