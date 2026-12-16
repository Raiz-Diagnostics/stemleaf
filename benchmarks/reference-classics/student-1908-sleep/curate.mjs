// Curation: read the sleep table of Student (1908), Section IX, Illustration I, from the Wikisource rendering saved in raw/.
// The table is the first <table> whose header row contains "1 (Dextro-)". Every cell's text is kept, including the
// hidden padding digits Wikisource uses for alignment (a hidden "0" before ".7" or after "-1"), so "+.7" reads +0.7,
// "-1" with a hidden ".0" reads -1.0 and the hidden "00." before "0" reads 0. The minus sign U+2212 becomes "-".
// Columns: patient, dextro (drug 1), laevo (drug 2), diff_printed (the printed difference 2 - 1, kept to check the
// transcription). The four summary rows (Mean, S. D.) are not data and are dropped.
import { readFileSync, writeFileSync } from 'node:fs';
const here = new URL('.', import.meta.url);
const html = readFileSync(new URL('raw/The_Probable_Error_of_a_Mean.render.html', here), 'utf8');
const at = html.indexOf('1 (Dextro-)');
if (at < 0) throw new Error('table not found');
const start = html.lastIndexOf('<table', at), end = html.indexOf('</table>', at);
const table = html.slice(start, end);
const cellText = (c) => c.replace(/<[^>]+>/g, '').replace(/&#160;|&nbsp;/g, '').replace(/−/g, '-').replace(/\s+/g, '');
const rows = [];
for (const tr of table.matchAll(/<tr[\s\S]*?<\/tr>/g)) {
  const cells = [...tr[0].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => cellText(m[1]));
  if (cells.length !== 4 || !/^\d+\.$/.test(cells[0])) continue;
  const num = (s) => { const v = Number(s); if (!Number.isFinite(v)) throw new Error(`not a number: ${s}`); return v; };
  rows.push({ patient: parseInt(cells[0], 10), dextro: num(cells[1]), laevo: num(cells[2]), diff_printed: num(cells[3]) });
}
if (rows.length !== 10) throw new Error(`expected 10 patients, found ${rows.length}`);
// One known inconsistency in the 1908 printing (checked on the scan, Biometrika 6(1) p. 20): patient 5's dextro value
// is printed "- 1", but the printed difference for patient 5 is 0 and the printed dextro mean is +.75, which both need
// -0.1 (with -1 the mean would be +.66). Patient 5's dextro value is therefore set to laevo - printed difference = -0.1.
// Every other row must satisfy laevo - dextro = printed difference exactly.
for (const r of rows) {
  if (r.patient === 5 && r.dextro === -1 && r.laevo === -0.1 && r.diff_printed === 0) { r.dextro = -0.1; r.corrected = true; }
  if (Math.abs(r.laevo - r.dextro - r.diff_printed) > 1e-9) throw new Error(`difference does not check for patient ${r.patient}`);
}
if (rows.filter((r) => r.corrected).length !== 1) throw new Error('expected exactly one corrected row (patient 5)');
const csv = 'patient,dextro,laevo,diff_printed\n' + rows.map((r) => [r.patient, r.dextro, r.laevo, r.diff_printed].join(',')).join('\n') + '\n';
writeFileSync(new URL('table.csv', here), csv);
console.log(csv);
