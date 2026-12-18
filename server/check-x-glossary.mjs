// Checks the glossary extension (ui/kit-x-glossary.js) in real headless Chromium.
//   node check-x-glossary.mjs                       -> http://127.0.0.1:3030/mcp
//   node check-x-glossary.mjs http://127.0.0.1:3102/mcp [--shot tooltip.png]
// 1. the dictionary: at least 200 entries, every definition at most 240 characters, no em dashes, no alias that two entries
//    claim, every entry has a definition;
// 2. coverage: every tile's saved document (scripts/harvest-labels.mjs renders each tile under many option sets) is
//    harvested; the distinct statistical header labels (table headers and key-value labels that are not column names, levels
//    or numbers) must resolve through K.glossary.lookup for at least 95 percent; the unresolved ones are printed;
// 3. behavior on a Y by X report: terms get the dotted underline, a tooltip opens on hover, on keyboard focus and on a
//    tap (touch context), stays inside the frame, closes on Escape, shows "Ask Claude" only when the frame has a host and
//    then sends a question naming the tile, the term and the value; the report listing node exists.
// Needs playwright (see scripts/harvest-labels.mjs for how it is found) and Chromium.
import { writeFileSync, mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { harvestLabels, distinctLabels } from './scripts/harvest-labels.mjs';
import { loadPlaywright, launchBrowser } from './browser-find.mjs';

const url = process.argv.find((a, i) => i >= 2 && /^https?:/.test(a)) ?? 'http://127.0.0.1:3030/mcp';
const shotAt = process.argv.indexOf('--shot');
const shotPath = shotAt > 0 ? process.argv[shotAt + 1] : null;
const here = dirname(fileURLToPath(import.meta.url));
let failures = 0;
function check(label, ok, detail = '') { console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? '  (' + detail + ')' : ''}`); if (!ok) failures++; }

// Labels that name structure or identify rows, not a statistic: they are not counted in the coverage figure (listed so the
// exclusion is visible). Anything else that a tile prints as a header or label counts.
const NOT_STATISTICS = new Set(['Column', 'Columns', 'Variable', 'Level', '- Level', 'Group', 'Type', 'Description', 'Rule', 'Table', 'Tables', 'Time', 'Index', 'Step', 'Parameter', 'Parameters', 'Curve', 'Response', 'Factors', 'Design', 'Goal', 'Run order', 'Runs', 'Cells', 'Measure', 'Model', 'Test', 'Points', 'Point numbers', 'X', 'Method', 'Row', 'Rows', 'Name', 'Id', 'ID', 'Low to high, or levels (comma separated)', 'Iterations', 'Algorithm', 'Order', 'Dataset', 'Distribution', 'Cluster', 'Component', 'Lower Limit', 'Upper Limit', 'Based on']);

// ---------------------------------------------------------------- 1. dictionary
const kitDir = join(here, 'ui');
const loadGlossary = () => {
  const win = { StemleafKit: { h() {}, node() {} }, addEventListener() {} };
  const doc = { readyState: 'complete', createElement: () => ({ setAttribute() {}, appendChild() {} }), head: { appendChild() {} }, documentElement: { appendChild() {} }, addEventListener() {}, querySelector: () => null, getElementById: () => null, querySelectorAll: () => [] };
  new Function('window', 'document', 'MutationObserver', readFileSync(join(kitDir, 'kit-x-glossary.js'), 'utf8'))(win, doc, class { observe() {} });
  return win.StemleafKit.glossary;
};
const G = loadGlossary();
check('K.glossary loads outside a browser and exposes terms and lookup', !!G && Array.isArray(G.terms) && typeof G.lookup === 'function');
check('dictionary has at least 200 entries', G.terms.length >= 200, `${G.terms.length} entries`);
let aliases = 0; for (const t of G.terms) aliases += t.aliases.length;
console.log(`NOTE  ${G.terms.length} entries, ${aliases} aliases, ${G.terms.length + aliases} labels in all`);
const tooLong = G.terms.filter((t) => t.def.length > 240);
check('every definition is at most 240 characters', tooLong.length === 0, tooLong.map((t) => `${t.term}: ${t.def.length}`).join('; '));
check('every entry has a definition', G.terms.every((t) => t.def && t.def.length >= 20));
const emDash = G.terms.filter((t) => /—/.test(t.def + t.how + t.caution + t.term));
check('no em dashes in the text', emDash.length === 0, emDash.map((t) => t.term).join(', '));
const insideLimit = G.terms.filter((t) => t.how.length > 260 || t.caution.length > 260);
check('how-to-read and caution lines are short (at most 260 characters)', insideLimit.length === 0, insideLimit.map((t) => t.term).join(', '));
const seen = new Map(); const clash = [];
const normKey = (s) => { const t = G.lookup(s); return t ? t.id : null; };
for (const t of G.terms) for (const n of [t.term, ...t.aliases]) { const owner = normKey(n); if (owner && owner !== t.id) clash.push(`${n} -> ${G.terms.find((x) => x.id === owner).term}`); seen.set(n, t.id); }
check('no label is claimed by two entries (first claim wins, the rest are listed)', clash.length === 0, clash.slice(0, 8).join('; '));
const probes = [['Prob > F', 'Prob > F'], ['Prob>F', 'Prob > F'], ['p-Value', 'Signif Prob'], ['PValue', 'Signif Prob'], ['Lower95%', 'Lower 95%'], ['Oneway Analysis of height By sex', 'Oneway Analysis'], ['Mean ctrl', 'Group mean'], ['Rows (120)', 'Rows'], ['d3', 'd3'], ['D3', 'D3']];
for (const [text, term] of probes) { const t = G.lookup(text); check(`lookup("${text}") finds "${term}"`, !!t && (t.term === term || t.aliases.includes(term) || t.term.toLowerCase() === term.toLowerCase())); }
check('lookup of an unknown label is null', G.lookup('zzz not a statistic') === null);
check('d3 and D3 are different entries', G.lookup('d3')?.id !== G.lookup('D3')?.id);

// ---------------------------------------------------------------- 2. coverage over every tile's saved document
let harvest = null;
try {
  harvest = await harvestLabels({ url, resolve: true, log: (m) => console.log('  ' + m), extraPage: async (page) => { const probe = () => ({ marked: document.querySelectorAll('.gl-term').length, node: !!document.querySelector('[data-gl-node]'), has: !!(window.StemleafKit && window.StemleafKit.glossary) });
    // the glossary marks terms a moment after the page stops changing: wait for the marks, do not look at a fixed moment
    await page.waitForFunction(() => document.querySelectorAll('.gl-term').length > 0, null, { timeout: 3000 }).catch(() => {});
    const top = await page.evaluate(probe); const kids = (await Promise.all(page.frames().slice(1).map((f) => f.evaluate(probe).catch(() => null)))).filter(Boolean); return { marked: top.marked + kids.reduce((n, k) => n + k.marked, 0), node: top.node || kids.some((k) => k.node), has: top.has, frames: kids.length, framesMarked: kids.reduce((n, k) => n + k.marked, 0), framesHave: kids.every((k) => k.has) }; } });
} catch (e) { check('harvest of the tiles\' saved documents', false, e.message); }
if (harvest) {
  const bad = harvest.docs.filter((d) => !d.ok);
  check('every harvested document rendered without page errors', bad.length === 0, bad.map((d) => `${d.tile}: ${d.error}`).join('; ').slice(0, 300));
  check('the glossary is present in every rendered document', harvest.docs.filter((d) => d.ok).every((d) => d.extra && d.extra.has));
  const all = distinctLabels(harvest.docs);
  const stat = [...all.values()].filter((e2) => !e2.data && (e2.kinds.has('head') || e2.kinds.has('kv')) && !NOT_STATISTICS.has(e2.text));
  const resolved = stat.filter((e2) => e2.term);
  const unresolved = stat.filter((e2) => !e2.term).sort((a, b) => a.text.localeCompare(b.text));
  const pct = stat.length ? (100 * resolved.length) / stat.length : 0;
  console.log(`NOTE  ${harvest.docs.length} documents, ${all.size} distinct labels, ${stat.length} distinct statistical headers (table headers and key-value labels, excluding column names, levels, numbers and the structural labels ${[...NOT_STATISTICS].length} listed in this script)`);
  console.log(`NOTE  resolved ${resolved.length} of ${stat.length} (${pct.toFixed(1)} percent); unresolved ${unresolved.length}:`);
  for (const u of unresolved) console.log(`        - ${u.text}   [${[...u.kinds].join(',')}; ${[...u.tiles].join(',')}]`);
  const rowl = [...all.values()].filter((e2) => !e2.data && e2.kinds.has('rowlabel') && !e2.kinds.has('head') && !e2.kinds.has('kv'));
  const titles = [...all.values()].filter((e2) => !e2.data && e2.kinds.has('title'));
  console.log(`NOTE  row labels (first column cells): ${rowl.filter((x) => x.term).length} of ${rowl.length} resolve; outline titles: ${titles.filter((x) => x.term).length} of ${titles.length} resolve`);
  const dumpAt = process.argv.indexOf('--dump'); if (dumpAt > 0) writeFileSync(process.argv[dumpAt + 1], JSON.stringify(harvest.docs.map((d) => ({ tile: d.tile, label: d.label, items: d.items.filter((i) => !i.data).map((i) => [i.text, i.kind, i.term]) })), null, 0));
  check('coverage of distinct statistical headers is at least 95 percent', pct >= 95, `${pct.toFixed(1)} percent`);
  const marked = harvest.docs.filter((d) => d.ok && d.items.some((i) => i.term));
  check('documents with resolvable labels get them marked in the page (underline class)', marked.every((d) => d.extra.marked > 0), `${marked.length} documents` + (marked.some((d) => !(d.extra.marked > 0)) ? '; not marked: ' + marked.filter((d) => !(d.extra.marked > 0)).map((d) => `${d.tile} ${d.label ?? ''}`.trim()).join(', ') : ''));
  const wb = harvest.docs.filter((d) => d.tile === 'workbench' && d.ok);
  check('workbench: its frames carry the glossary and mark terms inside them', wb.length > 0 && wb.every((d) => d.extra.frames > 0 && d.extra.framesHave && d.extra.framesMarked > 0), wb.map((d) => `${d.extra.frames} frames, ${d.extra.framesMarked} terms marked`).join('; '));
  const withNode = harvest.docs.filter((d) => d.ok && d.extra.marked > 0 && !d.extra.node);
  check('every report with marked terms carries the Glossary node', withNode.length === 0, withNode.map((d) => d.tile).join(', '));
}

// ---------------------------------------------------------------- 3. behavior in a browser
const playwright = loadPlaywright();
if (!playwright) check('playwright available for the behavior checks', false, 'not found');
else {
  let id = 0;
  const rpc = async (method, params = {}) => {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) });
    const body = await res.text(); const line = body.split('\n').map((l) => l.replace(/^data: /, '').trim()).filter((l) => l.startsWith('{')).pop(); const msg = JSON.parse(line); if (msg.error) throw new Error(JSON.stringify(msg.error)); return msg.result;
  };
  const dir = mkdtempSync(join(tmpdir(), 'stemleaf-gl-')); let browser = null;
  try {
    const loaded = await rpc('tools/call', { name: 'load_table', arguments: { content: readFileSync(join(here, 'testdata', 'class_demo.csv'), 'utf8'), name: 'gl_students' } });
    const ds = loaded.structuredContent.id;
    const r = await rpc('tools/call', { name: 'fit_y_by_x', arguments: { dataset: ds, y: 'height', x: 'sex', html: true, options: ['student', 'tukey', 'unequal_var', 'wilcoxon'] } });
    const file = join(dir, 'fyx.html'); writeFileSync(file, r.content[0].text);
    browser = await launchBrowser(playwright);
    const errors = [];
    const open = async (ctxOpts) => {
      const ctx = await browser.newContext(ctxOpts); const page = await ctx.newPage();
      page.on('pageerror', (e) => errors.push(String(e.message || e)));
      await page.goto(pathToFileURL(file).href);
      await page.waitForFunction(() => { const root = document.getElementById('root'); return !!root && root.children.length > 0 && !/Loading…$/.test(document.getElementById('status')?.textContent ?? ''); }, null, { timeout: 15000 });
      await page.waitForSelector('.gl-term', { timeout: 5000 });
      return { ctx, page };
    };
    const tipState = (page) => page.evaluate(() => { const t = document.getElementById('gl-tip'); if (!t || t.hidden) return null; const b = t.getBoundingClientRect(); return { text: t.textContent, left: b.left, top: b.top, right: b.right, bottom: b.bottom, vw: document.documentElement.clientWidth, vh: document.documentElement.clientHeight, ask: !!t.querySelector('.gl-ask') }; });
    // wait for the tooltip to be open (or closed), up to a limit, instead of looking a fixed moment after the action
    const tipIs = (pg, shown, ms = 5000) => pg.waitForFunction((want) => { const t = document.getElementById('gl-tip'); return (!!t && !t.hidden) === want; }, shown, { timeout: ms }).catch(() => {});
    const { ctx, page } = await open({ viewport: { width: 1100, height: 800 } });
    const style = await page.evaluate(() => { const el = document.querySelector('th.gl-term'); return el ? getComputedStyle(el).textDecorationLine + ' ' + getComputedStyle(el).textDecorationStyle : ''; });
    check('a matching header cell is marked with a dotted underline', /underline dotted/.test(style), style);
    check('K.glossary is on the public surface', await page.evaluate(() => !!(window.StemleafKit.glossary && window.StemleafKit.glossary.terms.length >= 200 && typeof window.StemleafKit.glossary.lookup === 'function' && typeof window.StemleafKit.glossary.attach === 'function')));
    // Sum of Squares, not the last column: the export button (kit-x-export) is drawn over the top right header cell of a table.
    const target = page.locator('th.gl-term:visible', { hasText: /^Sum of Squares$/ }).first();
    await target.scrollIntoViewIfNeeded(); await target.hover();
    await page.waitForTimeout(350);
    check('passing over a term does not open the tooltip at once', (await tipState(page)) === null);
    await tipIs(page, true);
    let st = await tipState(page);
    check('hover opens the tooltip with the definition', !!st && /squared deviations/.test(st.text), st ? st.text.slice(0, 60) : 'no tooltip');
    check('the tooltip stays inside the frame', !!st && st.left >= 0 && st.top >= 0 && st.right <= st.vw && st.bottom <= st.vh, st ? `${Math.round(st.left)},${Math.round(st.top)} to ${Math.round(st.right)},${Math.round(st.bottom)} of ${st.vw}x${st.vh}` : '');
    check('standalone frame (no host) offers no Ask Claude link', !!st && !st.ask);
    if (shotPath) { await page.screenshot({ path: shotPath }); console.log(`NOTE  screenshot written to ${shotPath}`); }
    await page.keyboard.press('Escape'); await tipIs(page, false);
    check('Escape closes the tooltip', (await tipState(page)) === null);
    await page.mouse.move(5, 5); await page.waitForTimeout(400);
    await page.keyboard.press('Tab'); // focus opens a tip only when the keyboard moved it
    await page.evaluate(() => { const el = [...document.querySelectorAll('th.gl-term')].filter((x) => x.offsetParent !== null).find((x) => /^Std Error$/.test(x.textContent.trim())) || [...document.querySelectorAll('th.gl-term')].find((x) => x.offsetParent !== null); el.focus(); });
    await tipIs(page, true); st = await tipState(page);
    check('keyboard focus opens the tooltip', !!st && st.text.length > 20, st ? st.text.slice(0, 50) : 'no tooltip');
    await page.keyboard.press('Escape'); await tipIs(page, false);
    // Ask Claude: fake a host the way the tiles' chat bridge sees one
    await page.evaluate(() => { window.__sent = null; window.StemleafKit.chat._ctx = { standalone: false, app: { sendMessage: async (m) => { window.__sent = m; return {}; }, updateModelContext: async () => ({}) } }; });
    await page.mouse.move(5, 5); await page.waitForTimeout(400);
    const t2 = page.locator('th.gl-term:visible', { hasText: /^Sum of Squares$/ }).first(); await t2.click(); await page.waitForFunction(() => { const t = document.getElementById('gl-tip'); return !!t && !t.hidden && !!t.querySelector('.gl-ask'); }, null, { timeout: 5000 }).catch(() => {});
    st = await tipState(page);
    check('with a host the tooltip offers Ask Claude', !!st && st.ask);
    if (st && st.ask) {
      await page.locator('.gl-tip .gl-ask').click(); await page.waitForFunction(() => !!(window.__sent && window.__sent.content), null, { timeout: 5000 }).catch(() => {});
      const sent = await page.evaluate(() => window.__sent && window.__sent.content && window.__sent.content[0] && window.__sent.content[0].text);
      check('Ask Claude sends a question naming the tile, the term and the value', !!sent && /y by x/.test(sent) && /Sum of Squares/.test(sent) && /value shown is [0-9.<]/.test(sent), (sent || '').slice(0, 140));
    }
    check('no script errors during the interaction', errors.length === 0, errors.join(' | ').slice(0, 200));
    await ctx.close();
    // touch: a tap opens it, a tap elsewhere closes it, and it fits a phone-width frame
    const touch = await open({ viewport: { width: 390, height: 760 }, hasTouch: true, isMobile: true });
    const tt = touch.page.locator('th.gl-term:visible', { hasText: /^Sum of Squares$/ }).first(); await tt.scrollIntoViewIfNeeded(); await tt.tap(); await tipIs(touch.page, true);
    st = await tipState(touch.page);
    check('a tap opens the tooltip on a touch device', !!st && /squared deviations/.test(st.text));
    check('the tooltip fits a 390 px wide frame', !!st && st.left >= 0 && st.right <= st.vw, st ? `${Math.round(st.left)} to ${Math.round(st.right)} of ${st.vw}` : '');
    await touch.page.touchscreen.tap(8, 8); await tipIs(touch.page, false);
    check('a tap elsewhere closes it', (await tipState(touch.page)) === null);
    await touch.ctx.close();
    // the outline node listing
    const list = await open({ viewport: { width: 1100, height: 800 } });
    const nodeInfo = await list.page.evaluate(() => { const n = document.querySelector('[data-gl-node]'); return n ? { title: n.querySelector('.sl-title').textContent, terms: n.querySelectorAll('dt').length, collapsed: n.classList.contains('collapsed') } : null; });
    check('the report carries a collapsed Glossary node listing its terms', !!nodeInfo && nodeInfo.collapsed && nodeInfo.terms >= 10, nodeInfo ? `${nodeInfo.title}` : 'missing');
    await list.ctx.close();
  } catch (e) { check('behavior checks', false, e.message); } finally { if (browser) await browser.close(); rmSync(dir, { recursive: true, force: true }); }
}
console.log(failures === 0 ? '\nAll glossary checks passed.' : `\n${failures} glossary check(s) failed.`);
process.exitCode = failures === 0 ? 0 : 1;
