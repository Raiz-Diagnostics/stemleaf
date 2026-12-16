// Compares the JavaScript port of the R layer (ui/kit-r.js and ui/kit-r-*.js, used by saved html=true documents)
// with R itself, case by case.
//   node r/compare.mjs                 every case in r/compare-cases/*.mjs
//   node r/compare.mjs distribution    cases whose op or label contains that text
// Every number must agree with R to 1e-9 relative (1e-12 absolute); strings and shapes must match exactly.
// A case file exports `cases`: [{ label, op, columns: {name: values}, args }] and imports helpers from ../compare-lib.mjs.
import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runR as runRscript } from '../lib/r.mjs';
import { loadEngine, diff } from './compare-lib.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const StemleafR = loadEngine();
const filter = process.argv[2] || '';
const caseDir = join(here, 'compare-cases');
const cases = [];
for (const f of readdirSync(caseDir).filter((x) => x.endsWith('.mjs')).sort()) {
  const m = await import(pathToFileURL(join(caseDir, f)).href);
  for (const c of m.cases) if (!filter || c.op.includes(filter) || c.label.includes(filter)) cases.push(c);
}
let failures = 0;
for (const c of cases) {
  let r, j;
  try { r = await runRscript(c.op, c.columns, c.args); } catch (e) { r = { error: 'R runner: ' + e.message }; }
  try { j = await StemleafR.runR(c.op, c.columns, c.args); } catch (e) { j = { error: 'JS runner: ' + e.message }; }
  let d = diff(r, j);
  // Optional `base: { op, check(r, b) }`: the same arguments through an R-only op that calls base R's own function (power.t.test and
  // friends); check returns a message when the conventions disagree. Used to judge the numbers, not the port.
  if (!d && c.base) {
    try { const bb = await runRscript(c.base.op, c.columns, c.args); d = bb.error ? 'base R: ' + bb.error : (c.base.check(r, bb) || null); if (d) d = 'versus base R: ' + d; } catch (e) { d = 'base R runner: ' + e.message; }
  }
  if (d) failures++;
  console.log(`${d ? 'FAIL' : 'PASS'}  ${c.label}${d ? '  (' + d + ')' : ''}`);
}
console.log(failures ? `\n${failures} of ${cases.length} cases differ from R.` : `\nAll ${cases.length} cases match R.`);
process.exit(failures ? 1 : 0);
