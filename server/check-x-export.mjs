// Checks ui/kit-x-export.js (figure and table export) in a real headless browser, on the saved documents of
// distribution, fit_y_by_x and control_chart.
//   node check-x-export.mjs                    -> http://127.0.0.1:3030/mcp
//   node check-x-export.mjs http://127.0.0.1:3101/mcp
// Needs playwright (same lookup as check-standalone.mjs); PLAYWRIGHT_CHROMIUM=/path/to/chromium to pick a browser.
// SAVE_PNG=<dir> also writes the first exported PNG of each tile there, to look at.
import { readFileSync, writeFileSync, mkdtempSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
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
if (!playwright) { console.log('FAIL  playwright not found (npm i -g playwright, or PLAYWRIGHT_MODULE=<dir>)'); process.exit(1); }

const TILES = [
  { tool: 'distribution', args: { columns: ['height', 'sex'] } },
  { tool: 'fit_y_by_x', args: { y: 'weight', x: 'height' } },
  { tool: 'control_chart', args: { y: 'height', chart: 'imr' } },
];
// A minimal CSV reader for the round trip check (RFC 4180 quoting).
function parseCsv(s) {
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && s[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
function pngSize(buf) { return buf.slice(0, 8).toString('hex') === '89504e470d0a1a0a' ? [buf.readUInt32BE(16), buf.readUInt32BE(20)] : null; }

const dir = mkdtempSync(join(tmpdir(), 'stemleaf-xexport-'));
let browser = null;
try {
  const csv = readFileSync(join(here, 'testdata', 'class_demo.csv'), 'utf8');
  const loaded = await callTool('load_table', { content: csv, name: 'class_demo' });
  const dataset = loaded.structuredContent?.id;
  check('load_table loads testdata/class_demo.csv', !!dataset);
  browser = await launchBrowser(playwright);
  const savePng = process.env.SAVE_PNG; if (savePng) mkdirSync(savePng, { recursive: true });

  for (const T of TILES) {
    const r = await callTool(T.tool, { dataset, filename: `xe_${T.tool}`, html: true, ...T.args });
    const doc = r.content?.[0]?.text ?? '';
    check(`${T.tool}: saved document obtained`, !r.isError && doc.startsWith('<!DOCTYPE html>'), `${(doc.length / 1024).toFixed(0)} KB`);
    check(`${T.tool}: document carries K.figure`, doc.includes('K.figure = {'));
    const file = join(dir, `${T.tool}.html`); writeFileSync(file, doc);
    const context = await browser.newContext({ viewport: { width: 1100, height: 900 }, acceptDownloads: true, permissions: ['clipboard-read', 'clipboard-write'] });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e.message || e)));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto(pathToFileURL(file).href);
    try { await page.waitForFunction(() => document.getElementById('root')?.children.length > 0 && !/Loading…$/.test(document.getElementById('status')?.textContent ?? ''), null, { timeout: 15000 }); } catch { /* checked below */ }
    await page.waitForSelector('.sl-xbtn', { timeout: 8000 }).catch(() => {});
    await page.waitForTimeout(600);

    // ---- buttons present for every plot and table
    const inv = await page.evaluate(() => {
      const plots = [...document.querySelectorAll('.sl-report svg')].filter((s) => { const r = s.getBoundingClientRect(); return r.width >= 120 && r.height >= 80 && !s.parentNode.closest('svg') && !s.closest('.sl-pop,.sl-dialog'); });
      const tables = [...document.querySelectorAll('table.sl-table')].filter((t) => t.rows.length && t.getBoundingClientRect().width > 0);
      return { plots: plots.length, tables: tables.length, btns: document.querySelectorAll('.sl-xbtn:not(.sl-xrep)').length, plotBtns: plots.filter((s) => s.nextElementSibling?.classList.contains('sl-xbtn')).length, tableBtns: tables.filter((s) => s.nextElementSibling?.classList.contains('sl-xbtn')).length };
    });
    check(`${T.tool}: every plot (>=120x80) and table has an export button`, inv.plots > 0 && inv.plotBtns === inv.plots && inv.tableBtns === inv.tables, `${inv.plots} plots, ${inv.tables} tables, ${inv.btns} buttons`);

    // ---- SVG export of each plot
    const svgRes = await page.evaluate(async () => {
      const K = window.StemleafKit; const out = [];
      const plots = [...document.querySelectorAll('.sl-report svg')].filter((s) => { const r = s.getBoundingClientRect(); return r.width >= 120 && r.height >= 80 && !s.parentNode.closest('svg') && !s.closest('.sl-pop,.sl-dialog'); });
      for (const svg of plots) {
        const rect = svg.getBoundingClientRect();
        // UI-only element must not survive
        const m = document.createElementNS('http://www.w3.org/2000/svg', 'rect'); m.setAttribute('class', 'sl-marquee'); m.setAttribute('x', 1); m.setAttribute('y', 1); m.setAttribute('width', 20); m.setAttribute('height', 20); svg.append(m);
        const s = K.figure.svgString(svg); m.remove();
        const dom = new DOMParser().parseFromString(s, 'image/svg+xml');
        const err = dom.querySelector('parsererror');
        const root = dom.documentElement;
        const shapes = [...root.querySelectorAll('path,rect,circle,line,polyline,polygon,ellipse,text')].filter((e) => !e.closest('defs,clipPath,mask,marker,pattern'));
        const styled = shapes.filter((e) => /(^|;)(fill|stroke):/.test(e.getAttribute('style') || '') || e.hasAttribute('fill'));
        const bg = root.querySelector(':scope > rect');
        const colors = new Set(shapes.flatMap((e) => ((e.getAttribute('style') || '').match(/(?:fill|stroke):([^;]+)/g) || [])));
        const png2 = await K.figure.pngBlob(svg, 2), png4 = await K.figure.pngBlob(svg, 4);
        const stat = async (blob) => {
          const bmp = await createImageBitmap(blob); const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
          const g = c.getContext('2d'); g.drawImage(bmp, 0, 0); const d = g.getImageData(0, 0, c.width, c.height).data;
          let ink = 0, whiteish = 0, n = d.length / 4; for (let i = 0; i < d.length; i += 4) { if (d[i] < 235 || d[i + 1] < 235 || d[i + 2] < 235) ink++; if (d[i] > 250 && d[i + 1] > 250 && d[i + 2] > 250 && d[i + 3] === 255) whiteish++; }
          const px = (x, y) => Array.from(g.getImageData(x, y, 1, 1).data).join(',');
          return { w: bmp.width, h: bmp.height, ink: ink / n, white: whiteish / n, corners: [px(0, 0), px(c.width - 1, 0), px(0, c.height - 1), px(c.width - 1, c.height - 1)] };
        };
        const [s2, s4] = [await stat(png2), await stat(png4)];
        out.push({
          cssW: rect.width, cssH: rect.height, len: s.length, parseError: err ? err.textContent.slice(0, 120) : null, rootName: root.localName, ns: root.namespaceURI,
          viewBox: root.getAttribute('viewBox'), width: +root.getAttribute('width'), height: +root.getAttribute('height'),
          shapes: shapes.length, styled: styled.length, colors: colors.size, bgFill: bg && bg.getAttribute('fill'), marquee: /sl-marquee/.test(s), btn: /sl-xbtn/.test(s), classes: /\sclass=/.test(s),
          fonts: [...new Set([...root.querySelectorAll('text')].map((t) => (t.getAttribute('style') || '').match(/font-family:([^;]+)/)?.[1]))].filter(Boolean), texts: root.querySelectorAll('text').length,
          s2, s4,
        });
      }
      return out;
    });
    svgRes.forEach((v, i) => {
      const tag = `${T.tool} plot ${i + 1}`;
      check(`${tag}: SVG parses on its own as XML with an svg root and namespace`, !v.parseError && v.rootName === 'svg' && v.ns === 'http://www.w3.org/2000/svg', v.parseError || `${(v.len / 1024).toFixed(1)} KB`);
      const vb = (v.viewBox || '').split(' ').map(Number);
      check(`${tag}: viewBox, width and height are set and consistent`, vb.length === 4 && vb.every(isFinite) && v.width >= v.cssW - 1 && v.height >= v.cssH - 1 && Math.abs(v.width / v.height - vb[2] / vb[3]) < 0.01, `${v.viewBox} -> ${v.width}x${v.height} (screen ${v.cssW.toFixed(0)}x${v.cssH.toFixed(0)})`);
      check(`${tag}: fills and strokes are inlined (${v.styled} of ${v.shapes} shapes), no class attributes`, v.shapes > 0 && v.styled / v.shapes > 0.97 && !v.classes);
      check(`${tag}: white background rectangle, no marquee, no export button`, /^#fff/i.test(v.bgFill || '') && !v.marquee && !v.btn);
      check(`${tag}: text uses generic font families`, v.texts === 0 || (v.fonts.length > 0 && v.fonts.every((f) => /sans-serif|serif|monospace/.test(f) && !/Segoe/.test(f))), v.fonts.join(' | ').slice(0, 80));
      const ex2 = [Math.round(v.width * 2), Math.round(v.height * 2)], ex4 = [Math.round(v.width * 4), Math.round(v.height * 4)];
      check(`${tag}: PNG 2x has the expected pixel size, is not blank, has a white background`, v.s2.w === ex2[0] && v.s2.h === ex2[1] && v.s2.ink > 0.002 && v.s2.white > 0.4 && v.s2.corners.every((c) => c === '255,255,255,255'), `${v.s2.w}x${v.s2.h}, ink ${(v.s2.ink * 100).toFixed(1)}%`);
      check(`${tag}: PNG 4x has the expected pixel size and is not blank`, v.s4.w === ex4[0] && v.s4.h === ex4[1] && v.s4.ink > 0.002, `${v.s4.w}x${v.s4.h}`);
    });
    check(`${T.tool}: at least one plot is multi-colored or styled (not all-black)`, svgRes.some((v) => v.colors >= 3), svgRes.map((v) => v.colors).join(','));

    // ---- tables: text and CSV match the DOM
    const tabs = await page.evaluate(() => {
      const K = window.StemleafKit;
      return [...document.querySelectorAll('table.sl-table')].filter((t) => t.rows.length && t.getBoundingClientRect().width > 0).map((t) => {
        const dom = [...t.rows].map((tr) => [...tr.cells].flatMap((c) => [c.textContent.replace(/[\t\r\n ]+/g, ' ').replace(/ {2,}/g, ' ').trim(), ...Array((c.colSpan || 1) - 1).fill('')]));
        return { text: K.figure.tableText(t), csv: K.figure.tableCsv(t), dom, caption: t.caption ? t.caption.textContent : null };
      });
    });
    let tOk = tabs.length > 0, tDetail = `${tabs.length} tables`;
    for (const t of tabs) {
      const fromText = t.text.split('\n').map((l) => l.split('\t'));
      const fromCsv = parseCsv(t.csv);
      if (JSON.stringify(fromText) !== JSON.stringify(t.dom) || JSON.stringify(fromCsv) !== JSON.stringify(t.dom) || t.text.includes('\r')) { tOk = false; tDetail = `mismatch: ${JSON.stringify(t.dom[0]).slice(0, 80)}`; break; }
    }
    check(`${T.tool}: tableText and tableCsv equal the DOM cells (text, CSV round trip)`, tOk, tDetail);

    // ---- menu: mouse, keyboard
    const firstPlotBtn = page.locator('svg[data-sl-x] + .sl-xbtn').first();
    await page.locator('svg[data-sl-x]').first().hover();
    await page.waitForTimeout(300);
    check(`${T.tool}: the button appears on hover`, (await firstPlotBtn.evaluate((b) => getComputedStyle(b).opacity)) === '1');
    await firstPlotBtn.click();
    const items = await page.locator('.sl-xmenu button').allTextContents();
    check(`${T.tool}: plot menu lists Copy image, Save PNG (2x), Save PNG (4x, print), Save SVG`, ['Copy image', 'Save PNG (2x)', 'Save PNG (4x, print)', 'Save SVG'].every((x) => items.includes(x)), items.join(' | '));
    await page.keyboard.press('Escape');
    check(`${T.tool}: Escape closes the menu`, (await page.locator('.sl-xmenu').count()) === 0);
    await page.locator('svg[data-sl-x]').first().focus();
    await page.keyboard.press('Enter');
    check(`${T.tool}: Enter on a focused plot opens the menu (keyboard)`, (await page.locator('.sl-xmenu').count()) === 1);
    await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown');
    check(`${T.tool}: arrow keys move through the menu`, (await page.evaluate(() => document.activeElement?.textContent)) === 'Save PNG (4x, print)' || (await page.evaluate(() => document.activeElement?.textContent)) === 'Save PNG (2x)');
    await page.keyboard.press('Escape');

    // ---- downloads
    const clickItem = async (btn, label) => { await btn.click(); await page.locator('.sl-xmenu button', { hasText: label }).first().click(); };
    const dlPng = page.waitForEvent('download', { timeout: 8000 });
    await clickItem(firstPlotBtn, 'Save PNG (2x)');
    const d1 = await dlPng; const p1 = join(dir, `${T.tool}.png`); await d1.saveAs(p1);
    const buf = readFileSync(p1); const sz = pngSize(buf);
    check(`${T.tool}: Save PNG (2x) downloads a PNG named for the tile`, !!sz && /\.png$/.test(d1.suggestedFilename()) && d1.suggestedFilename().startsWith(T.tool.replace(/_/g, '-')), `${d1.suggestedFilename()} ${sz}`);
    if (savePng) writeFileSync(join(savePng, `${T.tool}.png`), buf);
    const dlSvg = page.waitForEvent('download', { timeout: 8000 });
    await clickItem(firstPlotBtn, 'Save SVG');
    const d2 = await dlSvg; const p2 = join(dir, `${T.tool}.svg`); await d2.saveAs(p2);
    const svgFile = readFileSync(p2, 'utf8');
    check(`${T.tool}: Save SVG downloads an SVG file`, /\.svg$/.test(d2.suggestedFilename()) && svgFile.includes('<svg') && svgFile.includes('viewBox'), `${(svgFile.length / 1024).toFixed(1)} KB`);
    const tblBtn = page.locator('table[data-sl-x] + .sl-xbtn').first();
    if (await tblBtn.count()) {
      await page.locator('table[data-sl-x]').first().hover();
      const dlCsv = page.waitForEvent('download', { timeout: 8000 });
      await clickItem(tblBtn, 'Save CSV');
      const d3 = await dlCsv; const p3 = join(dir, `${T.tool}.csv`); await d3.saveAs(p3);
      const csvFile = readFileSync(p3, 'utf8');
      check(`${T.tool}: Save CSV downloads a CSV with a byte order mark for Excel`, /\.csv$/.test(d3.suggestedFilename()) && csvFile.charCodeAt(0) === 0xfeff && csvFile.includes('\r\n'), d3.suggestedFilename());
      // copy table: text/plain and text/html on the clipboard
      await clickItem(tblBtn, 'Copy table');
      await page.waitForTimeout(200);
      const clip = await page.evaluate(async () => { try { const items = await navigator.clipboard.read(); const o = {}; for (const it of items) for (const t of it.types) o[t] = await (await it.getType(t)).text(); return o; } catch (e) { return { error: String(e) }; } });
      const want = await page.evaluate(() => window.StemleafKit.figure.tableText(document.querySelector('table[data-sl-x]')));
      check(`${T.tool}: Copy table puts tab-separated text and an HTML table on the clipboard`, clip['text/plain'].split(String.fromCharCode(13)).join('') === want && /<table/i.test(clip['text/html'] || ''), clip.error || `${Object.keys(clip).join(', ')}`);
      // Make into data table: disabled in a saved document, works through a (fake) host
      await tblBtn.click();
      const mk = page.locator('.sl-xmenu button', { hasText: 'Make into data table' });
      check(`${T.tool}: Make into data table is disabled in a saved document (no host)`, await mk.isDisabled());
      await page.keyboard.press('Escape');
      await page.evaluate(() => { window.__calls = []; window.__notes = []; const fake = { standalone: false, toolName: 'xe', status: (t) => { document.getElementById('status').textContent = t; }, async callTool(n, a) { window.__calls.push([n, a]); return { content: [{ type: 'text', text: 'Loaded ds_99' }], structuredContent: { id: 'ds_99', name: a.name, nrow: 3, columns: [{}, {}] } }; }, app: { updateModelContext: async (x) => { window.__notes.push(x); return {}; } } }; window.StemleafKit.figure.setCtx(fake); if (window.StemleafKit.chat) window.StemleafKit.chat._ctx = fake; });
      await tblBtn.click(); await page.locator('.sl-xmenu button', { hasText: 'Make into data table' }).click();
      await page.waitForTimeout(300);
      const mkRes = await page.evaluate(() => ({ calls: window.__calls, notes: window.__notes, status: document.getElementById('status').textContent }));
      check(`${T.tool}: Make into data table calls load_table with a CSV and a name from the node title`, mkRes.calls.length === 1 && mkRes.calls[0][0] === 'load_table' && /^xe: /.test(mkRes.calls[0][1].name) && mkRes.calls[0][1].content.includes('\r\n'), mkRes.calls[0]?.[1]?.name);
      check(`${T.tool}: ... shows the new dataset id in the status line and pushes a context note`, /ds_99/.test(mkRes.status) && mkRes.notes.length === 1 && /ds_99/.test(JSON.stringify(mkRes.notes[0])), mkRes.status);
      // The CSV it sends must be accepted by the real server (one header row, unique names).
      const real = await callTool('load_table', { content: mkRes.calls[0][1].content, name: 'xe_made_table' });
      const sc = real.structuredContent ?? {};
      const csvRows = parseCsv(mkRes.calls[0][1].content);
      check(`${T.tool}: that CSV loads on the real server with the right shape`, !real.isError && sc.nrow === csvRows.length - 1 && (sc.columns ?? []).length === csvRows[0].length, `${sc.nrow} rows x ${(sc.columns ?? []).length} cols, id ${sc.id}`);
    }

    // ---- fallbacks: failures are never silent
    await page.evaluate(() => { Object.defineProperty(navigator, 'clipboard', { value: { write: () => Promise.reject(new Error('blocked')), writeText: () => Promise.reject(new Error('blocked')) }, configurable: true }); });
    await clickItem(firstPlotBtn, 'Copy image');
    await page.waitForSelector('.sl-xmodal img', { timeout: 5000 }).catch(() => {});
    const modalImg = await page.evaluate(() => { const i = document.querySelector('.sl-xmodal img'); return i ? { w: i.naturalWidth, src: i.src.slice(0, 22) } : null; });
    check(`${T.tool}: a blocked clipboard shows the image in a modal`, !!modalImg && modalImg.w > 0 && modalImg.src.startsWith('data:image/png'), JSON.stringify(modalImg));
    await page.keyboard.press('Escape');
    check(`${T.tool}: Escape closes the modal`, (await page.locator('.sl-xmodal').count()) === 0);
    if (await tblBtn.count()) {
      await page.evaluate(() => { document.execCommand = () => false; });
      await clickItem(tblBtn, 'Copy table');
      await page.waitForSelector('.sl-xmodal textarea', { timeout: 5000 }).catch(() => {});
      const ta = await page.evaluate(() => document.querySelector('.sl-xmodal textarea')?.value ?? null);
      const want = await page.evaluate(() => window.StemleafKit.figure.tableText(document.querySelector('table[data-sl-x]')));
      check(`${T.tool}: a blocked table copy shows the text in a selectable box`, ta === want);
      await page.keyboard.press('Escape');
    }
    // print: guarded when window.print throws or does nothing
    await page.evaluate(() => { window.print = () => { throw new Error('blocked in sandbox'); }; });
    await clickItem(firstPlotBtn, 'Print or save as PDF');
    check(`${T.tool}: window.print throwing shows an explanation`, (await page.locator('.sl-xmodal', { hasText: 'Printing is blocked' }).count()) === 1);
    await page.keyboard.press('Escape');
    await page.evaluate(() => { window.print = () => {}; });
    await clickItem(firstPlotBtn, 'Print or save as PDF');
    await page.waitForTimeout(700);
    check(`${T.tool}: window.print doing nothing (no beforeprint) shows an explanation`, (await page.locator('.sl-xmodal', { hasText: 'Printing is blocked' }).count()) === 1);
    await page.keyboard.press('Escape');

    // ---- print style sheet
    await page.evaluate(() => { document.querySelectorAll('.sl-node-head').forEach((h) => h.click()); });
    await page.waitForTimeout(100);
    const collapsedBefore = await page.evaluate(() => [...document.querySelectorAll('.sl-node-body')].filter((b) => getComputedStyle(b).display === 'none').length);
    await page.emulateMedia({ media: 'print' });
    const pr = await page.evaluate(() => ({
      stillHidden: [...document.querySelectorAll('.sl-node.collapsed > .sl-node-body')].filter((b) => getComputedStyle(b).display === 'none').length,
      collapsed: document.querySelectorAll('.sl-node.collapsed').length,
      xbtnShown: [...document.querySelectorAll('.sl-xbtn')].filter((b) => getComputedStyle(b).display !== 'none').length,
      controlsShown: [...document.querySelectorAll('.sl-toolbar,.sl-btn,#status')].filter((b) => getComputedStyle(b).display !== 'none').length,
      avoid: [...document.querySelectorAll('.sl-report svg')].every((s) => /avoid/.test(getComputedStyle(s).breakInside)),
    }));
    await page.emulateMedia({ media: 'screen' });
    check(`${T.tool}: print media expands every collapsed node, hides controls and export buttons, keeps plots whole`, collapsedBefore > 0 && pr.collapsed > 0 && pr.stillHidden === 0 && pr.xbtnShown === 0 && pr.controlsShown === 0 && pr.avoid, `${pr.collapsed} collapsed nodes expanded`);

    // ---- row-state colors and markers survive (fit_y_by_x has point plots)
    if (T.tool === 'fit_y_by_x') {
      await page.evaluate(() => document.querySelectorAll('.sl-node.collapsed > .sl-node-head').forEach((h) => h.click()));
      const rs = await page.evaluate(() => {
        const K = window.StemleafKit; K.rows.setStates({ hidden: [], labeled: [], colors: { 0: '#c0392b', 1: '#27ae60' }, markers: { 2: 'square' }, counts: {} }, null); K.rows.applyStates(document);
        const svg = [...document.querySelectorAll('.sl-report svg')].find((s) => s.querySelector('[data-i]'));
        const s = K.figure.svgString(svg);
        return { red: /rgb\(192, 57, 43\)/.test(s), green: /rgb\(39, 174, 96\)/.test(s), marker: /<path[^>]*d="M-?[\d.]+,-?[\d.]+h/.test(s) };
      });
      check('fit_y_by_x: row-state colors and markers survive in the exported SVG', rs.red && rs.green && rs.marker, JSON.stringify(rs));
    }
    check(`${T.tool}: no page errors`, errors.length === 0, errors.join(' | ').slice(0, 200));
    await context.close();
  }
} catch (e) {
  check(`run against ${url}`, false, (e && e.stack || e.message || String(e)).slice(0, 400));
} finally {
  if (browser) await browser.close();
  rmSync(dir, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} check(s) FAILED` : '\nall checks passed');
process.exit(failures ? 1 : 0);
