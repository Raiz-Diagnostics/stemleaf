// Digits of agreement with the certified values, as NIST StRD measures it: the log relative error
// LRE = -log10(|stemleaf - certified| / |certified|) (absolute error when the certified value is 0), capped at the number
// of significant digits printed. Reads each case's source.json and result.json and writes lre.json next to them.
//   node benchmarks/reference-classics/lre.mjs
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const sigDigits = (s) => s.replace(/^[-+]/, '').replace(/[eE].*$/, '').replace('.', '').replace(/^0+/, '').length;
for (const id of readdirSync(here).filter((d) => d.startsWith('nist-')).sort()) {
  const dir = join(here, id);
  if (!existsSync(join(dir, 'result.json'))) continue;
  const source = JSON.parse(readFileSync(join(dir, 'source.json'), 'utf8'));
  const result = JSON.parse(readFileSync(join(dir, 'result.json'), 'utf8'));
  const vals = result.runs.primary.values;
  const rows = source.published_values.map((pv) => {
    const x = vals[pv.key], c = pv.value, cap = sigDigits(pv.printed);
    const err = c === 0 ? Math.abs(x - c) : Math.abs(x - c) / Math.abs(c);
    const lre = err === 0 ? cap : Math.min(cap, -Math.log10(err));
    return { key: pv.key, certified: pv.printed, stemleaf: x, lre: Number(lre.toFixed(1)), digits_printed: cap };
  });
  const min = Math.min(...rows.map((r) => r.lre));
  writeFileSync(join(dir, 'lre.json'), JSON.stringify({ id, min_lre: min, note: 'LRE = -log10(relative error), capped at the printed significant digits', values: rows }, null, 2) + '\n');
  console.log(id.padEnd(14), 'min LRE', min.toFixed(1), rows.map((r) => `${r.key} ${r.lre}`).join(', '));
}
