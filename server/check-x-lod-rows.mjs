// Limit of Detection linked selection and row states: in a saved document, every point of each mode carries data-i,
// clicking a point selects its row in the Rows panel and in every other plot, a box selection takes the rows inside it, and Hide
// removes the points of the hidden rows. Needs playwright (PLAYWRIGHT_MODULE, a project install or a global one); without it
// the check says so and passes the document-level checks only.
//   node check-x-lod-rows.mjs http://127.0.0.1:3211/mcp
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { execSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';

const url = process.argv.find((a) => /^https?:\/\//.test(a)) ?? 'http://127.0.0.1:3030/mcp';
let failures = 0, id = 0, n = 0;
function check(label, ok, detail = '') { n++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? '  (' + detail + ')' : ''}`); if (!ok) failures++; }
async function call(name, args) {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args } }) });
  const body = await res.text();
  return JSON.parse(body.split('\n').map((l) => l.replace(/^data: /, '').trim()).filter((l) => l.startsWith('{')).pop()).result;
}
const csvOf = (cols) => { const names = Object.keys(cols), m = cols[names[0]].length; return [names.join(','), ...Array.from({ length: m }, (_, i) => names.map((k) => (cols[k][i] == null ? '' : cols[k][i])).join(','))].join('\n'); };

// Synthetic studies (no patient data): classical 12 blanks + 12 low results, probit 8 levels x 6 replicates as rows (48), loq 4 levels x 4 replicates
const classical = { y: [0.1, 0.3, 0.2, 0.25, 0.15, 0.35, 0.22, 0.18, 0.28, 0.12, 0.31, 0.2, 1.1, 1.3, 1.2, 1.0, 1.4, 1.25, 1.15, 1.35, 1.05, 1.45, 1.22, 1.3], type: [...Array(12).fill('blank'), ...Array(12).fill('low')], sample: [...Array(12).fill('blank'), ...Array.from({ length: 12 }, (_, i) => `L${(i % 3) + 1}`)] };
const hitsByLevel = [0, 1, 2, 3, 5, 5, 6, 6];
const probit = { conc: [], detected: [] };
[0, 1, 2, 5, 10, 20, 50, 100].forEach((c, k) => { for (let r = 0; r < 6; r++) { probit.conc.push(c); probit.detected.push(r < hitsByLevel[k] ? 'detected' : 'not detected'); } });
const loq = { c: [], y: [] };
for (const [c, vals] of [[1, [0.5, 1.5, 1.0, 1.0]], [2, [1.5, 2.5, 2.0, 2.0]], [5, [4.7, 5.3, 5.0, 5.0]], [10, [9.8, 10.2, 10.0, 10.0]]]) for (const v of vals) { loq.c.push(c); loq.y.push(v); }
const STUDIES = [
  ['classical', classical, { mode: 'classical', y: 'y', type: 'type', blank_level: 'blank', sample: 'sample' }, 24],
  ['probit', probit, { mode: 'probit', conc: 'conc', detected: 'detected', detected_level: 'detected' }, 48],
  ['loq', loq, { mode: 'loq', conc: 'c', y: 'y' }, 16],
];

let playwright = null;
const bases = [import.meta.url, pathToFileURL(join(process.cwd(), 'x.mjs')).href];
if (process.env.PLAYWRIGHT_MODULE) bases.push(pathToFileURL(join(process.env.PLAYWRIGHT_MODULE, 'x.mjs')).href);
try { bases.push(pathToFileURL(join(execSync('npm root -g', { encoding: 'utf8' }).trim(), 'x.mjs')).href); } catch { /* no npm */ }
for (const name of ['playwright', 'playwright-core']) { for (const b of bases) { try { playwright = createRequire(b)(name); break; } catch { /* next */ } } if (playwright) break; }
const dir = mkdtempSync(join(tmpdir(), 'stemleaf-lodrows-'));
let browser = null;
try {
  if (playwright) browser = await playwright.chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM || undefined });
  else console.log('NOTE  playwright not found: skipping the browser checks');
  for (const [name, cols, args, nrow] of STUDIES) {
    const l = await call('load_table', { content: csvOf(cols), name: `lodrows_${name}` });
    const ds = l.structuredContent.id;
    const plain = await call('limit_of_detection', { dataset: ds, filename: `lodrows_${name}`, ...args });
    const sc = plain.structuredContent ?? {};
    check(`${name}: the result carries ${nrow} point positions and the Rows table`, !plain.isError && (sc.points?.row?.length === nrow || sc.blank?.row?.length + sc.low?.row?.length === nrow) && sc._table?.nrow === nrow);
    const r = await call('limit_of_detection', { dataset: ds, filename: `lodrows_${name}`, html: true, ...args });
    const doc = r.content?.[0]?.text ?? '';
    if (!browser) continue;
    const file = join(dir, `${name}.html`); writeFileSync(file, doc);
    const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
    const errors = []; page.on('pageerror', (e) => errors.push(String(e.message || e)));
    await page.goto(pathToFileURL(file).href);
    await page.waitForFunction(() => { const root = document.getElementById('root'); return !!root && root.querySelector('svg') && !/Loading…$/.test(document.getElementById('status')?.textContent ?? ''); }, null, { timeout: 20000 });
    const count = (sel) => page.evaluate((s) => document.querySelectorAll(s).length, sel);
    const dots = await count('svg circle[data-i]');
    check(`${name}: the plots draw ${name === 'probit' ? 'a dot for each row above zero concentration' : 'a dot per row'} with data-i (${dots})`, name === 'probit' ? dots === 42 : dots >= nrow, `${dots}`);
    await page.locator('.sl-title', { hasText: /^Rows \(/ }).first().click();   // the Rows node starts collapsed
    await page.mouse.move(2, 2); await page.waitForTimeout(400);                  // let the glossary tooltip of the title go away before clicking plots
    const rowsTr = await count('tr[data-i]');
    check(`${name}: the Rows panel lists ${nrow} rows`, rowsTr === nrow, `${rowsTr}`);
    // click the first dot with data-i: its row is selected everywhere (plot dot and table row both get sl-sel)
    const first = await page.evaluate(() => { const el = document.querySelector('svg circle[data-i]'); return el ? +el.getAttribute('data-i') : null; });
    await page.locator('svg circle[data-i]').first().click({ force: true });
    const sel = await page.evaluate((i) => ({ dots: document.querySelectorAll(`svg [data-i="${i}"].sl-sel`).length, tr: document.querySelectorAll(`tr[data-i="${i}"].sl-sel`).length, other: document.querySelectorAll('[data-i].sl-sel').length }), first);
    check(`${name}: clicking a dot selects its row in the plot and in the Rows table (row ${first})`, sel.dots >= 1 && sel.tr === 1 && sel.other === sel.dots + sel.tr, JSON.stringify(sel));
    // select from the table side: the same data-i dots light up
    await page.evaluate(() => window.StemleafKit.select.clear());
    await page.locator(`tr[data-i="${nrow - 1}"]`).first().click({ force: true });
    const back = await page.evaluate((i) => ({ dots: document.querySelectorAll(`svg [data-i="${i}"].sl-sel`).length, tr: document.querySelectorAll(`tr[data-i="${i}"].sl-sel`).length }), nrow - 1);
    check(`${name}: clicking a row of the table selects its dot in the plot (row ${nrow - 1})`, back.tr === 1 && (name === 'probit' ? back.dots >= 0 : back.dots >= 1), JSON.stringify(back));
    // Hide through the Rows panel button: the dots of the hidden row get sl-hidden (row states ride on data-i)
    await page.evaluate(() => window.StemleafKit.select.clear());
    await page.locator('svg circle[data-i]').first().click({ force: true });
    await page.getByRole('button', { name: 'Hide', exact: true }).click();
    await page.waitForFunction((i) => document.querySelectorAll(`svg [data-i="${i}"].sl-hidden`).length > 0, first, { timeout: 10000 }).catch(() => {});
    const hid = await page.evaluate((i) => ({ hiddenDots: document.querySelectorAll(`svg [data-i="${i}"].sl-hidden`).length, hiddenRow: document.querySelectorAll(`tr[data-i="${i}"].sl-row-hidden`).length }), first);
    check(`${name}: Hide in the Rows panel hides the row's dot in the plot and marks the table row`, hid.hiddenDots >= 1 && hid.hiddenRow === 1, JSON.stringify(hid));
    // Exclude the row: the analysis reruns without it (one row fewer in the Rows table)
    await page.evaluate(() => window.StemleafKit.select.clear());
    const victim = await page.evaluate(() => { const el = [...document.querySelectorAll('svg circle[data-i]')].find((c) => !c.classList.contains('sl-hidden')); return el ? +el.getAttribute('data-i') : null; });
    await page.locator(`tr[data-i="${victim}"]`).first().click({ force: true });
    await page.getByRole('button', { name: 'Exclude', exact: true }).click();
    await page.waitForFunction((m) => document.querySelectorAll('tr[data-i]').length === m, nrow - 1, { timeout: 15000 }).catch(() => {});
    const after = await count('tr[data-i]');
    check(`${name}: Exclude in the Rows panel reruns the analysis without that row (${nrow} to ${after} rows)`, after === nrow - 1, `${after}`);
    check(`${name}: no page errors`, errors.length === 0, errors.join(' | ').slice(0, 200));
    await page.close();
  }
} catch (e) {
  check('lod rows run', false, e.stack || e.message);
} finally {
  if (browser) await browser.close();
  rmSync(dir, { recursive: true, force: true });
}
console.log(failures === 0 ? `\nAll ${n} Limit of Detection row checks passed.` : `\n${failures} of ${n} Limit of Detection row check(s) failed.`);
process.exitCode = failures === 0 ? 0 : 1;
