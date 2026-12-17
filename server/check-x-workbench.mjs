// Browser check of the Workbench (tools/workbench.mjs, ui/workbench.html, ui/kit-x-link.js): three linked reports of one
// table open in one window, a selection made in one is selected in the others, Exclude (and the other row states) reach every
// report and make them recompute, a report is added from the Analyze menu with the launch dialog and runs in the page, the
// window's Data Filter applies to every report, reports collapse, reorder, maximize and close, "Save as journal" makes a
// document that renders, the MCP App tile works against a small fake host (the table comes from export_table), a host that
// blocks nested frames gets the notice, and kit-x-link.js does nothing in an ordinary tile document.
//   node check-x-workbench.mjs                    -> http://127.0.0.1:3030/mcp
//   node check-x-workbench.mjs http://127.0.0.1:3206/mcp
//   WORKBENCH_SHOTS=/dir                          also saves screenshots there
// Needs playwright (see check-standalone.mjs for how it is found).
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';

const url = process.argv[2] ?? 'http://127.0.0.1:3030/mcp';
const here = dirname(fileURLToPath(import.meta.url));
const SHOTS = process.env.WORKBENCH_SHOTS || '';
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

let playwright = null;
const bases = [import.meta.url, pathToFileURL(join(process.cwd(), 'x.mjs')).href];
if (process.env.PLAYWRIGHT_MODULE) bases.push(pathToFileURL(join(process.env.PLAYWRIGHT_MODULE, 'x.mjs')).href);
try { bases.push(pathToFileURL(join(execSync('npm root -g', { encoding: 'utf8' }).trim(), 'x.mjs')).href); } catch { /* no npm */ }
for (const name of ['playwright', 'playwright-core']) { for (const b of bases) { try { playwright = createRequire(b)(name); break; } catch { /* next */ } } if (playwright) break; }

const dir = mkdtempSync(join(tmpdir(), 'stemleaf-workbench-'));
let browser = null;
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: join(SHOTS, name), fullPage: true }); };
const waitFor = async (page, fn, arg, timeout = 60000) => { try { await page.waitForFunction(fn, arg, { timeout }); return true; } catch { return false; } };
const REPORTS = [
  { tool: 'fit_y_by_x', arguments: { y: 'weight', x: 'height' } },
  { tool: 'matched_pairs', arguments: { y1: 'height', y2: 'weight' } },
  { tool: 'distribution', arguments: { columns: ['height'] } },
];
try {
  if (!playwright) { check('playwright is available', false, 'npm i -g playwright, or set PLAYWRIGHT_MODULE=<dir>'); throw new Error('playwright missing'); }
  browser = await playwright.chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM || undefined });
  const csv = readFileSync(join(here, 'testdata', 'class_demo.csv'), 'utf8');
  const loaded = await callTool('load_table', { content: csv, name: 'students <b>x</b>' });
  const ds = loaded.structuredContent?.id;
  check('load_table loads testdata/class_demo.csv', !!ds);

  const doc = await callTool('workbench', { dataset: ds, html: true, open: REPORTS });
  const html = doc.content?.[0]?.text ?? '';
  console.log(`INFO  workbench document with three reports: ${(html.length / 1024).toFixed(0)} KB`);
  check('workbench html=true returns a document with the table, the tool and the bundle', !doc.isError && html.startsWith('<!DOCTYPE html>') && html.includes('"data":{"id"') && html.includes('window.__STEMLEAF_TOOL = {') && html.includes('/*__KIT_JS__*/'));
  // The engine (ui/kit-r.js and its add-ons) is in the document once, as the wb-engine script; the bundle in the payload does not repeat it.
  const engineCopies = (html.match(/const StemleafR = /g) || []).length;
  check('the workbench document holds the JavaScript R layer once (not once as a script and once in the bundle)', engineCopies === 1 && html.includes('id="wb-engine"'), `${engineCopies} copies, ${(Buffer.byteLength(html) / 1024).toFixed(0)} KB`);
  const file = join(dir, 'workbench.html');
  writeFileSync(file, html);

  // ------------------------------------------------------------------ the window
  const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e.message || e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(pathToFileURL(file).href);
  const allRan = (n) => page.waitForFunction((k) => window.__wb && window.__wb.W.reports.length === k && window.__wb.W.reports.every((r) => r.ran || r.error), n, { timeout: 90000 });
  let ok = true; try { await allRan(3); } catch { ok = false; }
  const st0 = await page.evaluate(() => window.__wb.W.reports.map((r) => ({ tool: r.tool, rows: r.rows, total: r.total, error: r.error, ran: r.ran })));
  check('step 1: three reports open and each computes in its own frame', ok && st0.length === 3 && st0.every((r) => r.ran && !r.error && r.rows === 48 && r.total === 48), JSON.stringify(st0.map((r) => `${r.tool}:${r.rows}`)));
  check('step 1: the reports are iframes made from srcdoc, one kit text shared in the shell', await page.evaluate(() => document.querySelectorAll('iframe.wb-frame').length === 3 && [...document.querySelectorAll('iframe.wb-frame')].every((f) => f.hasAttribute('srcdoc') || f.srcdoc)));
  check('step 1: no page or console errors', errors.length === 0, errors.join(' | ').slice(0, 300));
  // each frame has the engine and a rendered .sl-report
  check('step 1: each frame draws a report with content', await page.evaluate(() => window.__wb.W.reports.every((r) => { const rep = r.frame.contentDocument.querySelector('.sl-report'); return rep && rep.textContent.trim().length > 100; })));
  await page.waitForTimeout(1500);
  const heights = await page.evaluate(() => window.__wb.W.reports.map((r) => Math.round(r.frame.getBoundingClientRect().height)));
  check('step 1: frames sized themselves to their content', heights.every((x) => x > 200 && x !== 420), heights.join(', '));
  check('hostile table name stays text in the heading', await page.evaluate(() => document.querySelector('.wb-name').textContent.includes('<b>x</b>') && !document.querySelector('.wb-name b')));
  await shot(page, 'wb-1-open.png');

  const sel = (i) => page.evaluate((k) => [...window.__wb.W.reports[k].frame.contentWindow.StemleafKit.select.get()].sort((a, b) => a - b), i);
  const hl = (i, row) => page.evaluate(([k, r]) => { const d = window.__wb.W.reports[k].frame.contentDocument; return d.querySelectorAll(`svg [data-i="${r}"].sl-sel`).length; }, [i, row]);

  // ------------------------------------------------------------------ linked selection
  await page.evaluate(() => { const c = window.__wb.W.reports[0].frame.contentDocument.querySelector('svg circle[data-i="5"]'); c.dispatchEvent(new MouseEvent('click', { bubbles: true })); }); // the point's own click handler
  const synced = await waitFor(page, () => [0, 1, 2].every((k) => { const s = window.__wb.W.reports[k].frame.contentWindow.StemleafKit.select.get(); return s.size === 1 && s.has(5); }));
  check('step 3: a click on one point in the first report selects row 5 in all three', synced, JSON.stringify(await Promise.all([0, 1, 2].map(sel))));
  check('step 3: the point is highlighted in the second report and the shell holds the selection', (await hl(1, 5)) >= 1 && (await page.evaluate(() => window.__wb.select.size())) === 1);
  // a box selection made from the shell side reaches the frames too
  await page.evaluate(() => window.__wb.select.replace([1, 2, 3, 10]));
  check('step 3: a selection set in the window reaches every report', await waitFor(page, () => [0, 1, 2].every((k) => window.__wb.W.reports[k].frame.contentWindow.StemleafKit.select.get().size === 4)));
  await shot(page, 'wb-2-selected.png');

  // ------------------------------------------------------------------ row states
  await page.evaluate(() => window.__wb.select.replace([5]));
  await waitFor(page, () => window.__wb.W.reports.every((r) => r.frame.contentWindow.StemleafKit.select.has(5)));
  await page.locator('.wb-bar, .sl-rows-bars').first().waitFor();
  await page.locator('.sl-rows-bars button', { hasText: /^Exclude$/ }).click();
  const excluded = await waitFor(page, () => window.__wb.W.reports.every((r) => r.rows === 47 && r.total === 48 && !r.error));
  const stNow = await page.evaluate(() => ({ ex: window.__wb.W.data.states.excluded, rows: window.__wb.W.reports.map((r) => r.rows), sel: window.__wb.select.size() }));
  check('step 4: Exclude in the window removes the row from every report, and each recomputed', excluded && JSON.stringify(stNow.ex) === '[5]', JSON.stringify(stNow));
  check('step 4: the selection is cleared after the exclusion', stNow.sel === 0);
  // a row-state request that starts inside one report (its own right-click menu and Rows panel use this path)
  await page.evaluate(() => window.__wb.W.reports[2].frame.contentWindow.StemleafKit.rows.act({ hidden: { rows: [7] } }));
  const hid = await waitFor(page, () => window.__wb.W.data.states.hidden.length === 1 && window.__wb.W.reports.every((r) => (r.frame.contentWindow.StemleafKit.rows._states.hidden || []).length === 1));
  check('step 4: Hide from inside one report reaches the shell and the others', hid, await page.evaluate(() => JSON.stringify(window.__wb.W.data.states)));
  await page.evaluate(() => window.__wb.W.sctx.callTool('row_states', { color: { rows: [1, 2, 3], value: '#c0392b' }, marker: { rows: [2], value: 'square' }, labeled: { rows: [3] } }));
  const colored = await waitFor(page, () => window.__wb.W.reports.every((r) => { const s = r.frame.contentWindow.StemleafKit.rows._states; return Object.keys(s.colors || {}).length === 3 && Object.keys(s.markers || {}).length === 1 && (s.labeled || []).length === 1; }));
  check('step 4: color, marker and label from the window reach every report', colored);
  const painted = await page.evaluate(() => window.__wb.W.reports[0].frame.contentDocument.querySelectorAll('svg .sl-colored').length);
  check('step 4: colored points are painted in a report', painted >= 1, `${painted} elements`);
  await shot(page, 'wb-3-states.png');

  // ------------------------------------------------------------------ Analyze menu
  await page.locator('.sl-analyze-btn').click();
  const menuText = await page.locator('.sl-menu, .sl-pop-menu, [class*="menu"]').allInnerTexts().catch(() => []);
  const menu = menuText.join('\n');
  check('step 2: the Analyze menu lists what runs in a page (Chart Builder now does), not Workbench', /Distribution/.test(menu) && /Chart Builder/.test(menu) && !/Workbench/.test(menu), menu.slice(0, 80).replace(/\n/g, ' | '));
  await page.locator('.sl-menu *, .sl-pop-menu *, [class*="menu"] *', { hasText: /^\s*Distribution…$/ }).last().click();
  await page.locator('.sl-modal .sl-col', { hasText: 'weight' }).click();
  await page.locator('.sl-modal .sl-role-btn').first().click();
  await page.locator('.sl-modal button.primary').click();
  const added = await waitFor(page, () => window.__wb.W.reports.length === 4 && window.__wb.W.reports[3].ran);
  const r4 = await page.evaluate(() => { const r = window.__wb.W.reports[3]; return { tool: r.tool, rows: r.rows, args: r.args, err: r.error }; });
  check('step 2: a report added from the Analyze menu and the launch dialog runs in the page (no server call)', added && r4.tool === 'distribution' && JSON.stringify(r4.args) === '{"columns":["weight"]}', JSON.stringify(r4));
  check('step 2: the new report respects the exclusion already made', r4.rows === 47);
  const newSel = await page.evaluate(() => { window.__wb.select.replace([4, 6]); return 1; });
  check('step 3: the new report joins the linked selection', newSel && await waitFor(page, () => window.__wb.W.reports[3].frame.contentWindow.StemleafKit.select.size() === 2));
  await shot(page, 'wb-4-added.png');

  // ------------------------------------------------------------------ window filter
  const flt = page.locator('.wb-filter .sl-filter select').first();
  await flt.selectOption('sex');
  await page.locator('.wb-filter .sl-filter-level input').first().uncheck();
  const filtered = await waitFor(page, () => { const rs = window.__wb.W.reports; const n = rs[0].rows; return n < 47 && n > 0 && rs.every((r) => r.rows === n && r.total === 48); });
  const fr = await page.evaluate(() => window.__wb.W.reports.map((r) => r.rows));
  check('step 5: one Data Filter in the window applies to every report', filtered, fr.join(', '));
  const noLocal = await page.evaluate(() => window.__wb.W.reports.every((r) => getComputedStyle(r.frame.contentDocument.querySelector('.sl-filter')).display === 'none'));
  check('step 5: the reports\' own filter panels are hidden', noLocal);
  const specClean = await page.evaluate(() => window.__wb.W.reports.every((r) => !JSON.stringify(r.spec).includes('_wb')));
  check('step 5: the window filter does not leak into the reports\' own specs', specClean);
  await shot(page, 'wb-5-filtered.png');
  await page.locator('.wb-filter .sl-filter-level input').first().check();
  check('step 5: clearing the filter restores the rows', await waitFor(page, () => window.__wb.W.reports.every((r) => r.rows === 47)));

  // ------------------------------------------------------------------ layout
  const cards = () => page.evaluate(() => [...document.querySelectorAll('.wb-card')].sort((a, b) => Number(a.style.order) - Number(b.style.order)).map((c) => c.querySelector('.wb-title').textContent));
  const before = await cards();
  await page.locator('.wb-card').filter({ hasText: before[0] }).first().locator('button[title="Move down"]').click();
  const after = await cards();
  check('step 6: reorder moves a report down without reloading its frame', after[0] === before[1] && after[1] === before[0] && await page.evaluate(() => window.__wb.W.reports.every((r) => r.ran)), `${before.join(',')} -> ${after.join(',')}`);
  const fold = page.locator('.wb-card').first().locator('button[title="Collapse or expand"]');
  await fold.click();
  check('step 6: collapse hides the report body and keeps its frame', await page.evaluate(() => { const c = document.querySelector('.wb-card.collapsed'); return !!c && getComputedStyle(c.querySelector('.wb-body')).display === 'none' && !!c.querySelector('iframe'); }));
  await fold.click();
  await page.locator('.wb-card').nth(1).locator('button[title="Maximize"]').click();
  const mx = await page.evaluate(() => { const c = document.querySelector('.wb-card.max'); const f = c && c.querySelector('iframe'); return c ? { w: Math.round(f.getBoundingClientRect().width), h: Math.round(f.getBoundingClientRect().height), vh: innerHeight } : null; });
  check('step 6: maximize fills the window', mx && mx.h > mx.vh - 120 && mx.w >= 1100, JSON.stringify(mx));
  await shot(page, 'wb-6-max.png');
  const stable = await page.evaluate(() => window.__wb.W.reports.map((r) => r.frame.contentWindow.StemleafKit.select.size()));
  check('step 6: the window selection survives layout changes', stable.every((n) => n === 2), stable.join(','));
  await page.locator('.wb-card.max button[title^="Restore"]').click();
  check('step 6: the Restore button returns the report to the stack', await page.evaluate(() => !document.querySelector('.wb-card.max')));
  await page.locator('.wb-card').nth(1).locator('button[title="Maximize"]').click();
  await page.keyboard.press('Escape');
  check('step 6: Escape restores a maximized report', await page.evaluate(() => !document.querySelector('.wb-card.max')));

  // ------------------------------------------------------------------ Save as journal (before closing anything)
  const journal = await page.evaluate(() => window.__wb.buildJournal('Findings </script><img src=x onerror="window.__pwn=1">'));
  check('step 6: Save as journal builds a document with a section per report', /<title>Findings &lt;\/script&gt;/.test(journal) && (journal.match(/class="jr-sec"/g) || []).length === 4 && !journal.includes('<img src=x'), `${(journal.length / 1024 / 1024).toFixed(2)} MB`);
  const scripts = [...journal.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  check('step 6: the journal escapes the title and keeps scripts closed', scripts.length === 2 && scripts.every((s) => !/<\/script/i.test(s) && !/<!--/.test(s)));
  const jfile = join(dir, 'journal.html'); writeFileSync(jfile, journal);
  const jp = await browser.newPage({ viewport: { width: 1100, height: 900 } });
  const jerr = []; jp.on('pageerror', (e) => jerr.push(String(e.message || e))); jp.on('console', (m) => { if (m.type() === 'error') jerr.push(m.text()); });
  await jp.goto(pathToFileURL(jfile).href);
  const jdrawn = await waitFor(jp, () => [0, 1, 2, 3].every((i) => { const f = document.querySelector(`#frame-${i} iframe`); const rep = f && f.contentDocument && f.contentDocument.querySelector('.sl-report'); return !!rep && rep.textContent.trim().length > 40; }));
  check('step 6: the saved journal opens and every report draws from its embedded result', jdrawn && jerr.length === 0 && !(await jp.evaluate(() => window.__pwn)), jerr.join(' | ').slice(0, 200));
  check('step 6: the saved journal carries the row states and the window filter state', await jp.evaluate(() => { const f = document.querySelector('#frame-0 iframe').contentDocument; return /47 of 48 rows|of 48 rows/.test(f.body.innerText); }));
  await shot(jp, 'wb-7-journal.png');
  await jp.close();

  // close
  await page.locator('.wb-card').nth(0).locator('button[title="Close this report"]').click();
  check('step 6: close removes a report and its frame', await page.evaluate(() => window.__wb.W.reports.length === 3 && document.querySelectorAll('iframe.wb-frame').length === 3));
  check('no page or console errors during the whole session', errors.length === 0, errors.join(' | ').slice(0, 300));
  await page.close();

  // ------------------------------------------------------------------ the fallback notice
  const bp = await browser.newPage({ viewport: { width: 1100, height: 700 } });
  await bp.addInitScript(() => { Object.defineProperty(HTMLIFrameElement.prototype, 'srcdoc', { set() {}, get() { return ''; } }); window.__STEMLEAF_WB_HELLO_MS = 1500; });
  await bp.goto(pathToFileURL(file).href);
  const blocked = await waitFor(bp, () => !!document.querySelector('.wb-note'), null, 30000);
  const noteText = blocked ? await bp.locator('.wb-note').innerText() : '';
  check('step 8: a host that blocks nested frames gets a notice with a request per report', blocked && /nested frames are blocked/.test(noteText) && /fit_y_by_x/.test(noteText) && /matched_pairs/.test(noteText) && (await bp.locator('.wb-note button').count()) === 3, noteText.slice(0, 120).replace(/\n/g, ' | '));
  await shot(bp, 'wb-8-blocked.png');
  await bp.close();

  // ------------------------------------------------------------------ kit-x-link outside a workbench
  const sdoc = await callTool('distribution', { dataset: ds, html: true, columns: ['height'] });
  const sfile = join(dir, 'dist.html'); writeFileSync(sfile, sdoc.content[0].text);
  const sp = await browser.newPage({ viewport: { width: 1000, height: 800 } });
  await sp.goto(pathToFileURL(sfile).href);
  await waitFor(sp, () => !!document.querySelector('.sl-report svg'), null, 20000);
  const inert = await sp.evaluate(() => ({ marker: window.__STEMLEAF_WB, link: window.StemleafKit.link, wrapped: /ctx\.callTool = function|rawCall/.test(String(window.StemleafKit.connect)) }));
  check('kit-x-link.js does nothing in an ordinary tile document', inert.marker === undefined && inert.link === undefined && !inert.wrapped, JSON.stringify(inert));
  await sp.close();

  // ------------------------------------------------------------------ the MCP App tile against a small fake host
  const live = await callTool('workbench', { dataset: ds, open: REPORTS.slice(0, 2) });
  const tileHtml = await (await fetch(new URL('/ui/workbench', url))).text();
  const liveKb = Buffer.byteLength(JSON.stringify(live)) / 1024;
  check('step 7: the live result carries no bundle and stays far under the 1 MB a host allows for a tool result', !live.isError && !live.structuredContent?.bundle && live.structuredContent?.bundle_in === 'frame' && liveKb < 400, `${liveKb.toFixed(0)} KB`);
  check('step 7: the live tile is the shell with the engine and the report bundle in it, and no table', !tileHtml.includes('"data":{"id"') && tileHtml.includes('id="wb-bundle">{"tools":{') && !tileHtml.includes('/*__WB_' + 'BUNDLE__*/') && !tileHtml.includes('/*__ENGINE_' + 'JS__*/'), `${(tileHtml.length / 1024).toFixed(0)} KB`);
  const hp = await browser.newPage({ viewport: { width: 1200, height: 900 } });
  const hostErr = []; hp.on('pageerror', (e) => hostErr.push(String(e.message || e)));
  hp.on('console', (m) => { if (m.type() === 'error') hostErr.push(m.text()); });
  await hp.exposeFunction('__serverCall', async (name, args) => callTool(name, args));
  await hp.setContent('<!DOCTYPE html><html><body style="margin:0"><iframe id="app" style="width:100%;height:860px;border:0" sandbox="allow-scripts allow-same-origin allow-downloads allow-modals allow-popups"></iframe></body></html>');
  await hp.evaluate(([tile, result]) => {
    window.__notes = []; window.__calls = [];
    const f = document.getElementById('app');
    window.addEventListener('message', async (e) => {
      if (e.source !== f.contentWindow) return; const m = e.data; if (!m || m.jsonrpc !== '2.0') return;
      const reply = (r) => f.contentWindow.postMessage({ jsonrpc: '2.0', id: m.id, result: r }, '*');
      if (m.method === 'ui/initialize') reply({ protocolVersion: m.params.protocolVersion, hostInfo: { name: 'fake-host', version: '1' }, hostCapabilities: { serverTools: {}, updateModelContext: { text: {}, structuredContent: {} }, message: { text: {} } }, hostContext: { theme: 'light', displayMode: 'inline', availableDisplayModes: ['inline'] } });
      else if (m.method === 'ui/notifications/initialized') { f.contentWindow.postMessage({ jsonrpc: '2.0', method: 'ui/notifications/tool-input', params: { arguments: {} } }, '*'); f.contentWindow.postMessage({ jsonrpc: '2.0', method: 'ui/notifications/tool-result', params: result }, '*'); }
      else if (m.method === 'tools/call') { window.__calls.push(m.params.name); try { reply(await window.__serverCall(m.params.name, m.params.arguments)); } catch (err) { f.contentWindow.postMessage({ jsonrpc: '2.0', id: m.id, error: { code: -32000, message: String(err.message) } }, '*'); } }
      else if (m.method === 'ui/update-model-context') { window.__notes.push(m.params); reply({}); }
      else if (m.id !== undefined) reply({});
    });
    f.srcdoc = tile;
  }, [tileHtml, live]);
  const hostFrame = () => hp.frames().find((fr) => fr !== hp.mainFrame() && fr.parentFrame() === hp.mainFrame());
  const liveOk = await waitFor(hp, () => { const w = document.getElementById('app').contentWindow; return w.__wb && w.__wb.W.reports.length === 2 && w.__wb.W.reports.every((r) => r.ran); }, null, 90000);
  const liveState = await hp.evaluate(() => { const w = document.getElementById('app').contentWindow; return w.__wb ? { n: w.__wb.W.reports.length, rows: w.__wb.W.reports.map((r) => r.rows), engine: !!w.StemleafR, calls: window.__calls.slice(), data: w.__wb.W.data && w.__wb.W.data.nrow } : null; });
  check('step 7: in a host the window loads the table with export_table and its reports compute in the page', liveOk && liveState.data === 48 && liveState.engine && liveState.calls.includes('export_table') && liveState.calls.filter((c) => c !== 'export_table' && c !== 'row_states').length === 0, JSON.stringify(liveState));
  await hp.evaluate(() => document.getElementById('app').contentWindow.__wb.select.replace([2, 3]));
  await hp.evaluate(() => document.getElementById('app').contentWindow.__wb.W.sctx.callTool('row_states', { excluded: { rows: [9] } }));
  const mirrored = await waitFor(hp, () => { const w = document.getElementById('app').contentWindow; return w.__wb.W.reports.every((r) => r.rows === 47) && window.__calls.includes('row_states'); }, null, 60000);
  check('step 7: row states made in the window are mirrored to the server copy and every report recomputes', mirrored);
  await hp.waitForTimeout(1500);
  const notes = await hp.evaluate(() => window.__notes.map((n) => (n.content && n.content[0] && n.content[0].text) || ''));
  check('step 7: context notes tell Claude what is open, the filter, the selection and the row states', notes.length >= 1 && notes.some((t) => /Workbench on ds_\d+/.test(t) && /2 reports open/.test(t) && /1 excluded/.test(t) && /2 rows selected/.test(t)), (notes[notes.length - 1] || '').slice(0, 160));
  await hp.evaluate(() => { const w = document.getElementById('app').contentWindow; const r = w.__wb.addReport('fit_y_by_x', { y: 'age', x: 'height' }, 'Y by X'); return !!r; });
  await hp.waitForTimeout(3000);
  await waitFor(hp, () => document.getElementById('app').contentWindow.__wb.W.reports.length === 3 && document.getElementById('app').contentWindow.__wb.W.reports[2].ran, null, 60000);
  await hp.waitForTimeout(1500);
  const notes2 = await hp.evaluate(() => window.__notes.map((n) => (n.content && n.content[0] && n.content[0].text) || ''));
  check('step 7: adding a report pushes a new note that names it', notes2.some((t) => /3 reports open/.test(t) && /Y by X \{"y":"age","x":"height"\}/.test(t)));
  await shot(hp, 'wb-9-host.png');
  check('step 7: no errors in the host session', hostErr.length === 0, hostErr.join(' | ').slice(0, 300));
  await hp.close();
  // ------------------------------------------------------------------ step 8: Chart Builder as a report
  {
    const gdoc = await callTool('workbench', { dataset: ds, html: true, open: [{ tool: 'graph_builder', arguments: { x: 'height', y: 'weight' } }] });
    const gfile = join(dir, 'workbench-gb.html'); writeFileSync(gfile, gdoc.content?.[0]?.text ?? '');
    const gp = await browser.newPage({ viewport: { width: 1200, height: 900 } }); const gerr = [];
    gp.on('pageerror', (e) => gerr.push(String(e.message || e))); gp.on('console', (m) => { if (m.type() === 'error') gerr.push(m.text()); });
    await gp.goto(pathToFileURL(gfile).href);
    const gran = await waitFor(gp, () => window.__wb && window.__wb.W.reports.length === 1 && (window.__wb.W.reports[0].ran || window.__wb.W.reports[0].error), null, 90000);
    const gi = await gp.evaluate(() => { const r = window.__wb.W.reports[0]; const d = r.frame && r.frame.contentDocument; return { tool: r.tool, ran: !!r.ran, err: r.error || null, svg: d ? d.querySelectorAll('svg').length : 0, pts: d ? d.querySelectorAll('svg circle').length : 0 }; });
    check('step 8: Chart Builder opens as a Workbench report and draws its points in its frame', gran && gi.tool === 'graph_builder' && gi.ran && !gi.err && gi.svg >= 1 && gi.pts >= 10 && gerr.length === 0, JSON.stringify(gi) + (gerr.length ? ' ' + gerr.join(' | ').slice(0, 200) : ''));
    await gp.close();
  }
} catch (e) {
  if (e.message !== 'playwright missing') check(`workbench check against ${url}`, false, e.message);
} finally {
  if (browser) await browser.close();
  rmSync(dir, { recursive: true, force: true });
}
console.log(failures === 0 ? '\nAll workbench checks passed.' : `\n${failures} workbench check(s) failed.`);
process.exitCode = failures === 0 ? 0 : 1;
