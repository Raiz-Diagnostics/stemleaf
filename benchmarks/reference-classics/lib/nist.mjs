// Read a NIST StRD .dat file (linear regression or ANOVA) and write its data block as CSV.
// The numbers are copied as text, digit for digit, so nothing is lost or reformatted.
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

export function curateNist(datPath, csvPath, rename = {}) {
  const lines = readFileSync(datPath, 'latin1').split(/\r?\n/);
  // The data header is the last line that starts with "Data:" followed by column names.
  let h = -1;
  for (let i = 0; i < lines.length; i++) if (/^\s*Data:\s+[A-Za-z]/.test(lines[i]) && !/Response Variable|Factor|Predictor/.test(lines[i])) h = i;
  if (h < 0) throw new Error('no data header');
  const names = lines[h].replace(/^\s*Data:\s*/, '').trim().split(/\s+/).map((n) => rename[n] ?? n);
  const rows = [];
  for (const l of lines.slice(h + 1)) {
    const t = l.trim();
    if (!t) continue;
    const f = t.split(/\s+/);
    if (f.length !== names.length || !f.every((x) => /^[-+]?\d*\.?\d+(?:[eE][-+]?\d+)?$/.test(x))) throw new Error(`unexpected data line: ${l}`);
    rows.push(f.join(','));
  }
  const csv = names.join(',') + '\n' + rows.join('\n') + '\n';
  writeFileSync(csvPath, csv);
  return { n: rows.length, names, sha256: createHash('sha256').update(csv).digest('hex') };
}
