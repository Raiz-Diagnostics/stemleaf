// Browser check of the plot color themes (ui/kit-x-theme.js) and of the table setting behind them (row_states { theme }).
// A saved Fit Y by X document opens in headless Chromium: with the Default theme nothing is changed, a theme recolors points,
// the fit line and the confidence band, Default puts the first colors back, and the menu sits in the report. On the server the
// theme is kept with the table, comes back with every result and in a saved workspace, and a document saved from a themed
// table opens in that theme.
//   node check-x-theme.mjs                    -> http://127.0.0.1:3030/mcp
//   node check-x-theme.mjs http://127.0.0.1:3109/mcp
// Needs playwright (see check-standalone.mjs for how it is found); without it the check exits non-zero.
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadPlaywright, launchBrowser } from './browser-find.mjs';

const url = process.argv[2] ?? 'http://127.0.0.1:3030/mcp';
const here = dirname(fileURLToPath(import.meta.url));
let failures = 0, id = 0;
function check(label, ok, detail = '') { console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? '  (' + detail + ')' : ''}`); if (!ok) failures++; }
async function rpc(method, params = {}) {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) });
  const body = await res.text();
  const line = body.split('\n').map((l) => l.replace(/^data: /, '').trim()).filter((l) => l.startsWith('{')).pop();
  if (!line) throw new Error(`no JSON in response (HTTP ${res.status}): ${body.slice(0, 200)}`);
  const msg = JSON.parse(line);
  if (msg.error) throw new Error(`${method} -> ${JSON.stringify(msg.error)}`);
  return msg.result;
}
const callTool = (name, args) => rpc('tools/call', { name, arguments: args });

const playwright = loadPlaywright();
const dir = mkdtempSync(join(tmpdir(), 'stemleaf-theme-'));
let browser = null;
// the colors of the first point, the fit line and the confidence band, as the browser computes them
const colors = () => { const g = (sel, p) => { const e = document.querySelector('.sl-report svg ' + sel); return e ? getComputedStyle(e)[p] : null; };
  return { pt: g('.sl-pt', 'fill'), fit: g('.sl-fit', 'stroke'), band: g('.sl-band', 'fill'), on: document.documentElement.classList.contains('sl-th-on'), name: document.documentElement.getAttribute('data-sl-theme'), sheet: (document.getElementById('sl-theme-css') || {}).textContent || '' }; };
try {
  if (!playwright) { check('playwright is available', false, 'npm i -g playwright, or set PLAYWRIGHT_MODULE=<dir>'); throw new Error('playwright missing'); }
  browser = await launchBrowser(playwright);
  const csv = readFileSync(join(here, 'testdata', 'class_demo.csv'), 'utf8');
  const ds = (await callTool('load_table', { content: csv, name: 'theme_check' })).structuredContent?.id;
  check('load_table loads testdata/class_demo.csv', !!ds);
  const args = { dataset: ds, y: 'weight', x: 'height', options: ['fit_line'] };

  // ------------------------------------------------------------------ the table setting
  const first = await callTool('fit_y_by_x', args);
  check('a table starts in the Default theme', first.structuredContent?._row_states?.theme === 'default', String(first.structuredContent?._row_states?.theme));
  const bad = await callTool('row_states', { dataset: ds, theme: 'neon' }).catch((e) => ({ isError: true, thrown: e.message }));
  check('row_states refuses a theme it does not know', bad.isError === true);
  const set = await callTool('row_states', { dataset: ds, theme: 'grayscale' });
  check('row_states sets the theme and says so', set.structuredContent?.states?.theme === 'grayscale' && /plot theme: grayscale/.test(set.content?.[0]?.text || ''), set.content?.[0]?.text);
  const after = await callTool('fit_y_by_x', args);
  check('every later result on the table carries the theme', after.structuredContent?._row_states?.theme === 'grayscale');
  check('the theme changes no number', JSON.stringify(after.structuredContent?.fits ?? after.structuredContent?.fit ?? null) === JSON.stringify(first.structuredContent?.fits ?? first.structuredContent?.fit ?? null));
  const cleared = await callTool('row_states', { dataset: ds, clear: ['all'] });
  check('clearing every row state keeps the theme', cleared.structuredContent?.states?.theme === 'grayscale');
  const ws = await callTool('export_table', { dataset: ds, format: 'json', save: false });
  const wsFile = (ws.structuredContent?.files || []).find((fl) => /\.json$/.test(fl.name));
  let wsTheme = null; try { wsTheme = JSON.parse(wsFile.text).states.theme; } catch (_) { /* reported below */ }
  check('a saved workspace keeps the theme', wsTheme === 'grayscale', String(wsTheme));
  const back = wsFile ? await callTool('load_table', { content: wsFile.text, name: 'theme_back' }) : null;
  const backRes = back?.structuredContent?.id ? await callTool('fit_y_by_x', { ...args, dataset: back.structuredContent.id }) : null;
  check('a table loaded from that workspace is in the same theme', backRes?.structuredContent?._row_states?.theme === 'grayscale', String(backRes?.structuredContent?._row_states?.theme));

  // ------------------------------------------------------------------ a document saved from the themed table opens in that theme
  const themedDoc = await callTool('fit_y_by_x', { ...args, filename: 'themed', html: true });
  const themedFile = join(dir, 'themed.html'); writeFileSync(themedFile, themedDoc.content[0].text);
  const tp = await browser.newPage({ viewport: { width: 1100, height: 900 } }); const tErr = []; tp.on('pageerror', (e) => tErr.push(e.message));
  await tp.goto(pathToFileURL(themedFile).href); await tp.waitForSelector('.sl-report svg .sl-pt', { timeout: 20000 });
  const early = await tp.evaluate(() => ({ name: document.documentElement.getAttribute('data-sl-theme'), pt: getComputedStyle(document.querySelector('.sl-report svg .sl-pt')).fill }));
  check('the theme is there with the first drawing, before the menu is added', early.name === 'grayscale' && early.pt === 'rgb(110, 110, 110)', JSON.stringify(early));
  await tp.waitForFunction(() => !!document.querySelector('.sl-report > select.sl-theme-pick'), null, { timeout: 15000 }).catch(() => {});
  const t0 = await tp.evaluate(colors);
  check('a document saved from a table in Grayscale opens in Grayscale', t0.name === 'grayscale' && t0.on && t0.pt === 'rgb(110, 110, 110)' && t0.fit === 'rgb(110, 110, 110)', JSON.stringify({ name: t0.name, pt: t0.pt, fit: t0.fit }));
  check('its menu shows Grayscale', await tp.evaluate(() => (document.querySelector('select.sl-theme-pick') || {}).value) === 'grayscale');
  check('no errors in the themed document', tErr.length === 0, tErr.join(' | '));
  await tp.close();

  // ------------------------------------------------------------------ the themes in a report
  await callTool('row_states', { dataset: ds, theme: 'default' });
  const doc = await callTool('fit_y_by_x', { ...args, filename: 'plain', html: true });
  const file = join(dir, 'plain.html'); writeFileSync(file, doc.content[0].text);
  const page = await browser.newPage({ viewport: { width: 1100, height: 900 } }); const errors = []; page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(pathToFileURL(file).href); await page.waitForSelector('.sl-report svg .sl-pt', { timeout: 20000 }); await page.waitForFunction(() => !!document.querySelector('.sl-report > select.sl-theme-pick'), null, { timeout: 15000 }).catch(() => {});
  const d0 = await page.evaluate(colors);
  check('with the Default theme the report is untouched: no theme class, no theme rules', d0.name !== 'grayscale' && d0.on === false && d0.sheet === '' && d0.pt === 'rgb(47, 97, 137)', JSON.stringify({ on: d0.on, pt: d0.pt, sheet: d0.sheet.length }));
  const menu = await page.evaluate(() => { const s = document.querySelector('.sl-report > select.sl-theme-pick'); return s ? { n: s.options.length, v: s.value, label: s.getAttribute('aria-label'), names: window.StemleafKit.theme.names.join(',') } : null; });
  check('the report has a Colors menu with the five themes, on Default', !!menu && menu.n === 5 && menu.v === 'default' && menu.label === 'Plot colors' && menu.names === 'default,classic,grayscale,pastel,bold', JSON.stringify(menu));

  await page.selectOption('select.sl-theme-pick', 'grayscale'); await page.waitForTimeout(400);
  const g = await page.evaluate(colors);
  check('Grayscale: the points, the fit line and its band are gray', g.on && g.pt === 'rgb(110, 110, 110)' && g.fit === 'rgb(110, 110, 110)' && g.band === 'rgb(110, 110, 110)', JSON.stringify({ pt: g.pt, fit: g.fit, band: g.band }));
  const hues = await page.evaluate(() => { let n = 0; for (const e of document.querySelectorAll('.sl-report svg:not(.sl-icon):not(.sl-mark) *')) { const cs = getComputedStyle(e); for (const p of ['fill', 'stroke']) { const m = /rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?/.exec(cs[p]); if (!m || m[4] === '0') continue; if (Math.max(+m[1], +m[2], +m[3]) - Math.min(+m[1], +m[2], +m[3]) >= 24) n++; } } return n; });
  check('Grayscale leaves no colored mark in the plot', hues === 0, hues + ' colored');
  check('the choice is saved with the table', await page.evaluate(() => window.StemleafKit.rows && window.StemleafKit.rows._states && window.StemleafKit.rows._states.theme) === 'grayscale');

  // a selected point stays visible in every theme
  await page.evaluate(() => { const p = document.querySelector('.sl-report svg .sl-pt'); p.classList.add('sl-sel'); });
  const selCol = await page.evaluate(() => getComputedStyle(document.querySelector('.sl-report svg .sl-pt.sl-sel')).fill);
  check('a selected point keeps a color of its own in Grayscale', selCol === 'rgb(213, 94, 0)', selCol);
  await page.evaluate(() => document.querySelector('.sl-report svg .sl-pt.sl-sel').classList.remove('sl-sel'));

  const seen = new Set([d0.pt]);
  for (const name of ['classic', 'pastel', 'bold']) { await page.evaluate((n) => window.StemleafKit.theme.set(n), name); await page.waitForTimeout(250); const c = await page.evaluate(colors); seen.add(c.pt + '|' + c.fit); check(`${name}: the points and the fit line take the theme's colors`, c.name === name && c.on && c.pt !== d0.pt && !!c.fit, JSON.stringify({ pt: c.pt, fit: c.fit })); }
  check('the themes differ from each other', seen.size === 4, [...seen].join(' ; '));

  // a point the user colored keeps that color (row states win over the theme)
  await page.evaluate(() => window.StemleafKit.theme.set('bold'));
  const rowCol = await page.evaluate(() => { const p = document.querySelectorAll('.sl-report svg .sl-pt')[3]; p.style.fill = '#2e8b57'; return getComputedStyle(p).fill; });
  check('a point colored by the user keeps its color under a theme', rowCol === 'rgb(46, 139, 87)', rowCol);

  await page.selectOption('select.sl-theme-pick', 'default'); await page.waitForTimeout(300);
  const d1 = await page.evaluate(colors);
  check('Default puts the first colors back exactly', d1.on === false && d1.sheet === '' && d1.pt === d0.pt && d1.fit === d0.fit && d1.band === d0.band, JSON.stringify({ pt: [d0.pt, d1.pt], fit: [d0.fit, d1.fit], band: [d0.band, d1.band] }));

  // limit lines and the confidence band read their own roles: a control chart and a fit with its confidence curves
  const ccDoc = await callTool('control_chart', { dataset: ds, y: 'height', chart: 'imr', filename: 'cc', html: true });
  const ccFile = join(dir, 'cc.html'); writeFileSync(ccFile, ccDoc.content[0].text);
  const cc = await browser.newPage({ viewport: { width: 1100, height: 900 } }); const ccErr = []; cc.on('pageerror', (e) => ccErr.push(e.message));
  await cc.goto(pathToFileURL(ccFile).href); await cc.waitForSelector('.sl-report svg .cc-ucl', { timeout: 20000, state: 'attached' }); await cc.waitForFunction(() => !!document.querySelector('.sl-report > select.sl-theme-pick'), null, { timeout: 15000 }).catch(() => {});
  const lim = () => ({ ucl: getComputedStyle(document.querySelector('.sl-report svg .cc-ucl')).stroke, pt: getComputedStyle(document.querySelector('.sl-report svg .cc-pt')).fill });
  const c0 = await cc.evaluate(lim);
  await cc.evaluate(() => window.StemleafKit.theme.set('grayscale')); await cc.waitForTimeout(250); const c1 = await cc.evaluate(lim);
  await cc.evaluate(() => window.StemleafKit.theme.set('bold')); await cc.waitForTimeout(250); const c2 = await cc.evaluate(lim);
  await cc.evaluate(() => window.StemleafKit.theme.set('default')); await cc.waitForTimeout(250); const c3 = await cc.evaluate(lim);
  check('control limits: red by default, black in Grayscale, magenta in Bold, red again on Default', c0.ucl === 'rgb(208, 2, 27)' && c1.ucl === 'rgb(0, 0, 0)' && c2.ucl === 'rgb(230, 0, 126)' && c3.ucl === c0.ucl, [c0.ucl, c1.ucl, c2.ucl, c3.ucl].join(' ; '));
  check('control chart points: blue by default, gray in Grayscale, blue again on Default', c0.pt === 'rgb(47, 97, 137)' && c1.pt === 'rgb(110, 110, 110)' && c3.pt === c0.pt, [c0.pt, c1.pt, c3.pt].join(' ; '));
  check('no errors in the control chart', ccErr.length === 0, ccErr.join(' | '));
  await cc.close();

  // the menu is not printed
  await page.emulateMedia({ media: 'print' });
  check('the Colors menu is left out of a print', await page.evaluate(() => getComputedStyle(document.querySelector('select.sl-theme-pick')).display) === 'none');
  await page.emulateMedia({ media: 'screen' });
  check('no errors in the page', errors.length === 0, errors.join(' | '));
  await page.close();
} catch (e) {
  if (e.message !== 'playwright missing') check(`theme check against ${url}`, false, e.message);
} finally {
  if (browser) await browser.close();
  rmSync(dir, { recursive: true, force: true });
}
console.log(failures === 0 ? '\nAll theme checks passed.' : `\n${failures} theme check(s) failed.`);
process.exitCode = failures === 0 ? 0 : 1;
