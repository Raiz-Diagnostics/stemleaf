// Phone and accessibility measurements for every tile's saved document.
//   node check-mobile.mjs                          -> http://127.0.0.1:3030/mcp
//   node check-mobile.mjs http://127.0.0.1:3204/mcp [--shots dir] [--json file] [--tile name] [--all] [--strict]
// Opens each tile's saved document (html=true) in headless Chromium emulating a phone (390 x 844) and a tablet
// (768 x 1024), both as touch devices with the mobile viewport rules (so a document with no viewport meta lays out at
// 980 px wide and is scaled down, as it is when a phone opens the file), takes a full-page screenshot and measures:
//   overflow   horizontal overflow of the page in CSS px: the larger of the layout width and the content width, minus the screen width
//   scale      screen width divided by layout width (1 means the page fits the screen; below 1 everything is shrunk)
//   smallText  text nodes whose rendered size on the screen is under 11 px (CSS size times scale; SVG text uses the
//              transform to the screen)
//   tap<32     interactive elements (button, link, field, role=button, tabindex) under 32 px in either direction on
//              the screen
//   ctrlOver   controls that stick out of their panel or off the page without a scroll container of their own
//   tblNoScr   tables wider than the page with no horizontally scrolling container around them
//   contrast   text elements under 4.5 to 1 against their background (3 to 1 for large text); SVG text is tested
//              against the frame color behind it, backgrounds with images or gradients are ignored
//   unlabeled  form controls without a label and buttons or links without an accessible name
//   plotNoName plots (svg at least 120 x 80) without an accessible name, or with only the generic name "Plot"
//   kbdOut     elements that act on a click (pointer cursor, outline headers, chips) but cannot be reached by Tab
//   noRing     elements reached by Tab (up to 60 presses) that show no focus indicator
// Default: one call per tile (the first entry in scripts/harvest-labels.mjs CONFIGS, or the tile's own `standalone`
// export); --all runs every entry. Exit code 1 when a document does not render, or when a hard measure is not zero:
// page overflow, tables without scrolling, plots without a name, unlabeled controls, an export button on a scrolling table, axis tick
// text under 11 px in Distribution and Y by X. --strict adds every other measure.
// Needs playwright (project install, PLAYWRIGHT_MODULE=<dir>, or npm's global root) and Chromium or PLAYWRIGHT_CHROMIUM.
import { readFileSync, writeFileSync, mkdtempSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadTiles } from './server.mjs';
import { CONFIGS, LOADS, gmtSets, loadPlaywright } from './scripts/harvest-labels.mjs';

const argv = process.argv.slice(2);
const flag = (n) => { const i = argv.indexOf(n); return i < 0 ? null : (argv[i + 1] ?? true); };
const url = argv.find((a) => /^https?:/.test(a)) ?? 'http://127.0.0.1:3030/mcp';
const shotsDir = flag('--shots'), jsonOut = flag('--json'), onlyTile = flag('--tile'), all = argv.includes('--all'), strict = argv.includes('--strict');
const here = dirname(fileURLToPath(import.meta.url));
const VIEWPORTS = [{ name: 'phone', width: 390, height: 844 }, { name: 'tablet', width: 768, height: 1024 }];

let id = 0;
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

/** Runs in the page. Everything is measured in CSS px; `scale` converts to screen px. */
function measurePage({ screenW }) {
  const vw = window.innerWidth, scale = screenW / vw;
  const px = (v) => parseFloat(v) || 0;
  const cs = (el) => getComputedStyle(el);
  const visible = (el) => {
    const r = el.getBoundingClientRect(); if (r.width < 1 || r.height < 1) return false;
    for (let e = el; e && e.nodeType === 1; e = e.parentElement) { const s = cs(e); if (s.display === 'none' || s.visibility === 'hidden' || s.opacity === '0') return false; }
    return true;
  };
  const describe = (el) => (el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : '') + (el.textContent && el.children.length === 0 ? ' "' + el.textContent.trim().slice(0, 24) + '"' : ''));
  const scroller = (el, stop) => { for (let e = el.parentElement; e && e !== stop?.parentElement; e = e.parentElement) { const o = cs(e).overflowX; if (o === 'auto' || o === 'scroll') return e; if (e === document.documentElement) break; } return null; };
  const out = { examples: {} };
  const ex = (k, el, extra) => { (out.examples[k] ||= []).length < 3 && out.examples[k].push(describe(el) + (extra ? ' ' + extra : '')); };

  out.layoutWidth = vw; out.scale = Math.round(scale * 100) / 100;
  out.viewportMeta = !!document.querySelector('meta[name=viewport]');
  // A mobile browser widens the layout viewport (and shrinks the page) to fit overflowing content, so the overflow is
  // the layout width and the content width beyond the screen width.
  out.overflow = Math.max(0, Math.round(Math.max(vw, document.documentElement.scrollWidth, document.body.scrollWidth) - screenW));

  if (out.overflow > 0) for (const e of document.querySelectorAll('body *')) { if (e.closest('svg') && !(e instanceof SVGSVGElement)) continue; const r = e.getBoundingClientRect(); if (r.width > 0 && r.right > screenW + 1 && !scroller(e) && cs(e).position !== 'fixed') ex('overflow', e, 'right ' + Math.round(r.right)); }
  // ---- text: size and contrast
  const parse = (c) => { const m = String(c).match(/rgba?\(([^)]+)\)/); if (!m) return null; const p = m[1].split(/[,\s/]+/).filter(Boolean).map(Number); return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 }; };
  const over = (top, under) => ({ r: top.r * top.a + under.r * (1 - top.a), g: top.g * top.a + under.g * (1 - top.a), b: top.b * top.a + under.b * (1 - top.a), a: 1 });
  const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
  const backdrop = (el) => { const layers = []; for (let e = el; e && e.nodeType === 1; e = e.parentElement) { if (e instanceof SVGElement && e.tagName.toLowerCase() !== 'svg') continue; const b = parse(cs(e).backgroundColor); if (b && b.a > 0) { layers.push(b); if (b.a >= 1) break; } } let c = { r: 255, g: 255, b: 255, a: 1 }; for (let i = layers.length - 1; i >= 0; i--) c = over(layers[i], c); return c; };
  let small = 0, smallSvg = 0, lowContrast = 0, texts = 0, minSize = 99, worst = 99;
  const seen = new Set();
  const tw = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = tw.nextNode());) {
    if (!n.nodeValue.trim()) continue; const el = n.parentElement; if (!el || seen.has(el)) continue; seen.add(el);
    if (el.closest('script,style,noscript,title') || !visible(el)) continue;
    const s = cs(el), svg = el instanceof SVGElement;
    let fs = px(s.fontSize);
    if (svg) { const m = el.getScreenCTM?.(); if (m) fs *= Math.hypot(m.a, m.b) / (window.visualViewport?.scale || 1) / scale; }
    texts++;
    const screenSize = fs * scale; minSize = Math.min(minSize, screenSize);
    if (screenSize < 10.95) { small++; if (svg) smallSvg++; ex('smallText', el, screenSize.toFixed(1) + 'px'); }
    if (el.closest('[disabled]')) continue;
    const fg0 = parse(svg ? s.fill : s.color); if (!fg0) continue;
    const bg = backdrop(el), fg = over({ ...fg0, a: fg0.a * (parseFloat(s.opacity) || 1) }, bg);
    const l1 = lum(fg), l2 = lum(bg), ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    const large = fs >= 24 || (fs >= 18.66 && px(s.fontWeight) >= 700 || (fs >= 18.66 && s.fontWeight === 'bold'));
    worst = Math.min(worst, ratio);
    if (ratio < (large ? 3 : 4.5)) { lowContrast++; ex('contrast', el, ratio.toFixed(2) + ':1'); }
  }
  out.texts = texts; out.smallText = small; out.smallTextSvg = smallSvg; out.minTextPx = Math.round(minSize * 10) / 10; out.contrast = lowContrast; out.worstContrast = Math.round(worst * 100) / 100;

  // ---- interactive elements: tap size, overflow, names
  const SEL = 'button,a[href],input:not([type=hidden]),select,textarea,summary,[role=button],[role=menuitem],[role=tab],[role=checkbox],[role=switch],[tabindex]:not([tabindex="-1"]),[contenteditable=true]';
  const controls = [...document.querySelectorAll(SEL)].filter((e) => visible(e) && !e.disabled && !(e instanceof SVGSVGElement));
  out.controls = controls.length;
  const PANELS = '.sl-modal-box,.sl-dialog,.sl-roles,.sl-launch,.sl-launch-cols,.sl-toolbar,.sl-filter,.sl-rows,.sl-side,.sl-node-body';
  let tap = 0, ctrlOver = 0, unlabeled = 0, unlabeledForm = 0;
  const labelOf = (el) => {
    if ((el.getAttribute('aria-label') || '').trim() || (el.getAttribute('title') || '').trim()) return true;
    const lb = el.getAttribute('aria-labelledby'); if (lb && lb.split(/\s+/).some((i) => (document.getElementById(i)?.textContent || '').trim())) return true;
    if (el.labels && [...el.labels].some((l) => l.textContent.trim())) return true;
    if (el.id && document.querySelector(`label[for="${CSS.escape(el.id)}"]`)?.textContent.trim()) return true;
    const wrap = el.closest('label'); if (wrap && wrap.textContent.trim()) return true;
    return false;
  };
  for (const el of controls) {
    let r = el.getBoundingClientRect();
    // a check box or radio button is tapped through its label, so the label's box is its tap target
    if (el.tagName === 'INPUT' && /^(checkbox|radio)$/.test(el.type)) { const lb = el.closest('label') || el.labels?.[0]; if (lb) { const lr = lb.getBoundingClientRect(); if (lr.width * lr.height > r.width * r.height) r = lr; } }
    if (Math.min(r.width, r.height) * scale < 31.5) { tap++; ex('tap', el, `${Math.round(r.width * scale)}x${Math.round(r.height * scale)}`); }
    const panel = el.parentElement?.closest(PANELS), sc = scroller(el, panel);
    if (!sc) {
      const pr = panel ? panel.getBoundingClientRect() : null;
      if (r.right > vw + 1 || r.left < -1 || (pr && (r.right > pr.right + 4 || r.left < pr.left - 4))) { ctrlOver++; ex('ctrlOver', el, `right ${Math.round(r.right)} of ${Math.round(pr ? pr.right : vw)}`); }
    }
    const tag = el.tagName.toLowerCase(), type = (el.getAttribute('type') || '').toLowerCase();
    const isField = (tag === 'input' && !/^(button|submit|reset|image)$/.test(type)) || tag === 'select' || tag === 'textarea';
    if (isField) { if (!labelOf(el)) { unlabeled++; unlabeledForm++; ex('unlabeled', el); } }
    else if (tag === 'button' || tag === 'a' || el.getAttribute('role') === 'button' || tag === 'input') {
      const named = (el.textContent || '').trim() || (el.value || '').trim() || labelOf(el) || el.querySelector('img[alt]:not([alt=""])');
      if (!named) { unlabeled++; ex('unlabeled', el); }
    }
  }
  out.tap = tap; out.ctrlOver = ctrlOver; out.unlabeled = unlabeled; out.unlabeledForm = unlabeledForm;

  // ---- tables
  const tables = [...document.querySelectorAll('table')].filter(visible);
  let tblNo = 0, tblScroll = 0;
  for (const t of tables) {
    const r = t.getBoundingClientRect(), sc = scroller(t);
    const wide = r.right > vw + 1 || (t.parentElement && r.width > t.parentElement.clientWidth + 1 && !sc);
    if (sc) { if (t.getBoundingClientRect().width > sc.clientWidth + 1) tblScroll++; continue; }
    if (wide) { tblNo++; ex('tblNoScr', t, `${Math.round(r.width)}px wide, page ${vw}px`); }
  }
  out.tables = tables.length; out.tblNoScr = tblNo; out.tblScrolling = tblScroll;

  // ---- plots
  const svgs = [...document.querySelectorAll('svg')].filter((s) => !s.parentElement?.closest('svg') && visible(s) && s.getBoundingClientRect().width >= 120 && s.getBoundingClientRect().height >= 80 && !s.closest('.sl-xmenu,.sl-xmodal'));
  let plotNo = 0, plotNoRole = 0, plotOver = 0;
  for (const s of svgs) {
    const nm = (s.getAttribute('aria-label') || '').trim() || (s.getAttribute('aria-labelledby') ? (document.getElementById(s.getAttribute('aria-labelledby'))?.textContent || '').trim() : '') || (s.querySelector(':scope > title')?.textContent || '').trim();
    if (!nm || /^Plot[.,]/.test(nm)) { plotNo++; ex('plotNoName', s, `${Math.round(s.getBoundingClientRect().width)}px wide`); }
    if (!/^(img|graphics-document|figure)$/.test(s.getAttribute('role') || '')) plotNoRole++;
    if (s.getBoundingClientRect().right > vw + 1 && !scroller(s)) plotOver++;
  }
  out.plots = svgs.length; out.plotNoName = plotNo; out.plotNoRole = plotNoRole; out.plotsOffPage = plotOver;

  // ---- keyboard: things that act on click but cannot be tabbed to
  const CLICKY = '.sl-node-head,.sl-col,.sl-chip,.sl-pop-item,.sl-menu-item,.sl-filter-level';
  let kbd = 0;
  for (const el of document.querySelectorAll('body *')) {
    if (el instanceof SVGElement || el.closest('svg') || el.closest('script,style')) continue;
    if (!(el.matches(CLICKY) || cs(el).cursor === 'pointer')) continue;
    if (!visible(el)) continue;
    // reached through itself, an ancestor that takes focus (a header button holds its title), or a control inside it
    if (el.tabIndex >= 0 || el.closest('button,a[href],label,select,summary,[role=button],[role=menuitem],[role=tab],[tabindex]:not([tabindex="-1"])') || el.querySelector(SEL)) continue;
    kbd++; ex('kbdOut', el);
  }
  out.kbdOut = kbd;

  // ---- the table export button must not sit on a table that scrolls sideways (it would cover the last header cell and scroll with it)
  let xbtn = 0;
  for (const b of document.querySelectorAll('.sl-xbtn')) {
    const t = b._target; if (!t || t.tagName !== 'TABLE' || !visible(t) || !visible(b) || t.scrollWidth <= t.clientWidth + 1) continue;
    const a = b.getBoundingClientRect(), r = t.getBoundingClientRect();
    if (a.left < r.right - 1 && a.right > r.left + 1 && a.top < r.bottom - 1 && a.bottom > r.top + 1) { xbtn++; ex('xbtnOnTable', b); }
  }
  out.xbtnOnTable = xbtn;
  // ---- axis tick text of the plots (not the heavy label sets): under 11 px on the screen
  let axisSmall = 0, axisTicks = 0;
  for (const el of document.querySelectorAll('svg .sl-axis text:not(.sl-axis-label)')) {
    if (!visible(el)) continue;
    const m = el.getScreenCTM?.(); let fs = px(cs(el).fontSize); if (m) fs *= Math.hypot(m.a, m.b) / (window.visualViewport?.scale || 1) / scale;
    axisTicks++; if (fs * scale < 10.95) { axisSmall++; ex('axisSmall', el, (fs * scale).toFixed(1) + 'px'); }
  }
  out.axisTicks = axisTicks; out.axisSmall = axisSmall;
  return out;
}

/** Runs in Node with the page: presses Tab up to `max` times and counts what is reached and what shows no ring. */
async function tabWalk(page, max = 60) {
  await page.evaluate(() => { document.activeElement?.blur?.(); window.scrollTo(0, 0); });
  const seen = new Set(); let noRing = 0; const noRingEx = [];
  for (let i = 0; i < max; i++) {
    await page.keyboard.press('Tab');
    const r = await page.evaluate(() => {
      const el = document.activeElement; if (!el || el === document.body || el === document.documentElement) return null;
      const s = getComputedStyle(el), key = el.tagName + '|' + (el.id || '') + '|' + (typeof el.className === 'string' ? el.className : '') + '|' + (el.textContent || '').trim().slice(0, 20) + '|' + Math.round(el.getBoundingClientRect().top + scrollY) + '|' + Math.round(el.getBoundingClientRect().left);
      const outline = s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0 && s.outlineColor !== 'transparent';
      const shadow = s.boxShadow && s.boxShadow !== 'none';
      // a ring on a child (the outline title inside a focused header) also counts
      let child = false; for (const c of el.querySelectorAll('*')) { const t = getComputedStyle(c); if (t.outlineStyle !== 'none' && parseFloat(t.outlineWidth) > 0) { child = true; break; } }
      return { key, ring: outline || shadow || child, d: el.tagName.toLowerCase() + (typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\s+/)[0] : '') + ' "' + (el.textContent || '').trim().slice(0, 20) + '"' };
    });
    if (!r) break;
    if (seen.has(r.key)) break;
    seen.add(r.key);
    if (!r.ring) { noRing++; if (noRingEx.length < 3) noRingEx.push(r.d); }
  }
  return { tabStops: seen.size, noRing, noRingEx };
}

// ------------------------------------------------------------------ run
const playwright = loadPlaywright();
if (!playwright) { console.log('FAIL  playwright not found (project install, PLAYWRIGHT_MODULE=<dir>, or npm global root)'); process.exit(1); }
const dir = mkdtempSync(join(tmpdir(), 'stemleaf-mobile-'));
if (shotsDir) mkdirSync(shotsDir, { recursive: true });
let browser = null; const rows = []; let renderFail = 0;
try {
  const tiles = await loadTiles();
  const plan = []; const firstSeen = new Set();
  for (const [tile, table, args] of CONFIGS) { if (!all && firstSeen.has(tile)) continue; firstSeen.add(tile); plan.push({ tile, table, args }); }
  for (const t of tiles) if (t.standalone && !firstSeen.has(t.name)) plan.push({ tile: t.name, table: `own:${t.name}`, args: t.standalone.args ?? {}, csv: t.standalone.csv });
  for (const t of tiles) if (!plan.some((p) => p.tile === t.name)) plan.push({ tile: t.name, table: 'students', args: t.standalone?.args ?? {} });
  plan.sort((a, b) => a.tile.localeCompare(b.tile));
  browser = await playwright.chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM || undefined });
  const ids = {}; const count = {};
  for (const p of plan) {
    if (onlyTile && p.tile !== onlyTile) continue;
    const csv = p.csv ?? LOADS[p.table]?.() ?? LOADS.students();
    const args = p.args && p.args.sets === 'GMT' ? { ...p.args, sets: gmtSets() } : p.args; // the enrichment configurations name the demo gene sets (testdata/enrichment_demo_sets.gmt)
    const key = p.csv ? p.table : p.table.startsWith('own:') ? 'students' : p.table;
    if (!ids[key]) { const l = await callTool('load_table', { content: csv, name: `mobile_${key}`.replace(/[^\w]/g, '_') }); ids[key] = l.structuredContent?.id; }
    count[p.tile] = (count[p.tile] ?? 0) + 1;
    const label = all && count[p.tile] > 1 ? `${p.tile}#${count[p.tile]}` : p.tile;
    let doc = '', err = null;
    try {
      const r = await callTool(p.tile, { ...(p.tile === 'stemleaf' ? {} : { dataset: ids[key] }), filename: `mobile_${p.tile}`, html: true, ...args });
      if (r.isError) err = r.content?.[0]?.text ?? 'error'; else doc = r.content?.[0]?.text ?? '';
      if (!err && !doc.startsWith('<!DOCTYPE html>')) err = 'not a document: ' + doc.slice(0, 100);
    } catch (e) { err = e.message; }
    if (err) { renderFail++; rows.push({ tile: label, error: err.slice(0, 160) }); console.log(`FAIL  ${label}: ${err.slice(0, 160)}`); continue; }
    const file = join(dir, `${label.replace('#', '-')}.html`); writeFileSync(file, doc);
    for (const vp of VIEWPORTS) {
      const context = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
      const page = await context.newPage();
      const errors = []; page.on('pageerror', (e) => errors.push(String(e.message || e)));
      await page.goto(pathToFileURL(file).href);
      let drawn = true;
      try { await page.waitForFunction(() => { const r = document.getElementById('root'); return !!r && r.children.length > 0 && !/Loading…$/.test(document.getElementById('status')?.textContent ?? ''); }, null, { timeout: 15000 }); } catch { drawn = false; }
      await page.waitForTimeout(500); // add-ons (export buttons, glossary) attach after the first paint
      // a mobile browser re-lays the page out when the viewport tag appears: wait until the layout width holds still
      for (let k = 0, last = '', same = 0; k < 40 && same < 4; k++) { const w = await page.evaluate(() => [innerWidth, document.documentElement.scrollWidth].join()); same = w === last ? same + 1 : 0; last = w; await page.waitForTimeout(150); }
      if (!drawn || errors.length) { renderFail++; rows.push({ tile: label, viewport: vp.name, error: drawn ? errors.join(' | ').slice(0, 160) : 'did not render' }); console.log(`FAIL  ${label} ${vp.name}: ${drawn ? errors.join(' | ').slice(0, 160) : 'did not render'}`); await context.close(); continue; }
      const m = await page.evaluate(measurePage, { screenW: vp.width });
      Object.assign(m, await tabWalk(page));
      if (shotsDir) await page.screenshot({ path: join(shotsDir, `${label.replace('#', '-')}-${vp.name}.png`), fullPage: true, clip: undefined }).catch(() => {});
      rows.push({ tile: label, viewport: vp.name, ...m });
      await context.close();
    }
  }
} catch (e) {
  console.log(`FAIL  request to ${url}: ${e.message}`); renderFail++;
} finally {
  if (browser) await browser.close();
  rmSync(dir, { recursive: true, force: true });
}

// ------------------------------------------------------------------ report
const COLS = [['overflow', 'overflow'], ['scale', 'scale'], ['smallText', 'smallTx'], ['tap', 'tap<32'], ['ctrlOver', 'ctrlOver'], ['tblNoScr', 'tblNoScr'], ['contrast', 'contrast'], ['unlabeled', 'unlabel'], ['plotNoName', 'plotNoNm'], ['kbdOut', 'kbdOut'], ['noRing', 'noRing']];
for (const vp of VIEWPORTS) {
  console.log(`\n${vp.name} ${vp.width} x ${vp.height}`);
  console.log('tile'.padEnd(24) + COLS.map(([, h]) => h.padStart(9)).join(''));
  const tot = Object.fromEntries(COLS.map(([k]) => [k, 0]));
  for (const r of rows.filter((x) => x.viewport === vp.name && !x.error)) {
    console.log(r.tile.padEnd(24) + COLS.map(([k]) => String(r[k]).padStart(9)).join(''));
    for (const [k] of COLS) if (k !== 'scale') tot[k] += r[k]; else tot[k] = Math.min(tot[k] || 1, r[k]);
  }
  tot.scale = Math.min(...rows.filter((x) => x.viewport === vp.name && !x.error).map((x) => x.scale), 1);
  console.log('TOTAL'.padEnd(24) + COLS.map(([k]) => String(tot[k]).padStart(9)).join(''));
}
// plus: no export button on a scrolling table, and the axis tick text of the plain plots (Distribution, Y by X) reads at 11 px
const HARD = ['overflow', 'tblNoScr', 'plotNoName', 'unlabeled', 'xbtnOnTable'];
const TICK_TILES = ['distribution', 'fit_y_by_x'];
const hardFail = rows.filter((r) => !r.error && (HARD.some((k) => r[k] > (k === 'overflow' ? 1 : 0)) || (TICK_TILES.includes(r.tile.replace(/#\d+$/, '')) && r.axisSmall > 0)));
for (const r of hardFail) console.log(`HARD  ${r.tile} ${r.viewport}: ${HARD.concat(['axisSmall']).filter((k) => r[k] > (k === 'overflow' ? 1 : 0)).map((k) => `${k}=${r[k]}`).join(' ')}${r.examples?.xbtnOnTable ? ' ' + r.examples.xbtnOnTable[0] : ''}`);
const strictFail = strict ? rows.filter((r) => !r.error && COLS.some(([k]) => k !== 'scale' && k !== 'overflow' && r[k] > 0)) : [];
if (jsonOut) writeFileSync(jsonOut, JSON.stringify(rows, null, 1));
const failed = renderFail > 0 || hardFail.length > 0 || strictFail.length > 0;
console.log(failed ? `\n${renderFail} render failure(s), ${hardFail.length} document view(s) over a hard limit${strict ? `, ${strictFail.length} over a strict limit` : ''}.` : '\nAll mobile checks passed.');
process.exitCode = failed ? 1 : 0;
