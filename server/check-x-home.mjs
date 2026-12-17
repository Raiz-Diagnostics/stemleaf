// Browser check of the Home tile (tools/stemleaf.mjs, ui/stemleaf.html) and of the report chrome in ui/kit-x-icons.js.
// Home runs as an MCP App against a small fake host: the table card draws a picture of each column, the search filters the
// catalogue, a category expands, every analysis appears exactly once with an icon, a suggestion card asks Claude to open the
// right tool with the right arguments, the example questions and the Ask field send a message, the empty state renders, the
// keyboard reaches and opens a category, and the page fits a phone. A saved Home document falls back to a copy box. A saved
// report shows its analysis icon beside the top title, the selection tools as one group with icons, and icons in the Analyses menu.
//   node check-x-home.mjs                     -> http://127.0.0.1:3030/mcp
//   node check-x-home.mjs http://127.0.0.1:3507/mcp
//   HOME_SHOTS=/dir                           also saves screenshots there
// Needs playwright (see check-standalone.mjs for how it is found).
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';

const url = process.argv[2] ?? 'http://127.0.0.1:3030/mcp';
const here = dirname(fileURLToPath(import.meta.url));
const SHOTS = process.env.HOME_SHOTS || '';
let failures = 0, id = 0;
function check(label, ok, detail = '') { console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? '  (' + String(detail).slice(0, 300) + ')' : ''}`); if (!ok) failures++; }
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

const dir = mkdtempSync(join(tmpdir(), 'stemleaf-home-'));
let browser = null;
const shot = async (page, name) => {
  if (!SHOTS) return;
  // A hosted frame is sized to its content first, so the picture ends where the page does.
  await page.evaluate(() => { const f = document.getElementById('app'); const r = f && f.contentDocument && f.contentDocument.querySelector('.sl-report'); if (r) f.style.height = Math.ceil(r.getBoundingClientRect().bottom + 16) + 'px'; });
  await page.screenshot({ path: join(SHOTS, name), fullPage: true });
  await page.evaluate(() => { const f = document.getElementById('app'); if (f) f.style.height = '4000px'; });
};
const waitFor = async (page, fn, arg, timeout = 30000) => { try { await page.waitForFunction(fn, arg, { timeout }); return true; } catch { return false; } };

/** A page that hosts the Home tile in a sandboxed frame and answers the ext-apps protocol: tool calls go to the server,
 * messages and context updates are recorded. */
async function hostPage(tileHtml, result, viewport = { width: 900, height: 1000 }, pictures = false, serverCall = null, inputArgs = {}) {
  const hp = await browser.newPage({ viewport });
  const errors = []; hp.on('pageerror', (e) => errors.push(String(e.message || e)));
  hp.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await hp.exposeFunction('__serverCall', async (name, args) => (serverCall || callTool)(name, args));
  await hp.setContent('<!DOCTYPE html><html><body style="margin:0"><iframe id="app" style="width:100%;height:4000px;border:0" sandbox="allow-scripts allow-same-origin"></iframe></body></html>');
  await hp.evaluate(([tile, res, pics, inArgs]) => {
    window.__msgs = []; window.__calls = []; window.__notes = [];
    const f = document.getElementById('app');
    window.addEventListener('message', async (e) => {
      if (e.source !== f.contentWindow) return; const m = e.data; if (!m || m.jsonrpc !== '2.0') return;
      const reply = (r) => f.contentWindow.postMessage({ jsonrpc: '2.0', id: m.id, result: r }, '*');
      if (m.method === 'ui/initialize') reply({ protocolVersion: m.params.protocolVersion, hostInfo: { name: 'fake-host', version: '1' }, hostCapabilities: { serverTools: {}, updateModelContext: pics ? { text: {}, image: {}, structuredContent: {} } : { text: {}, structuredContent: {} }, message: pics ? { text: {}, image: {} } : { text: {} } }, hostContext: { theme: 'light', displayMode: 'inline', availableDisplayModes: ['inline'] } });
      else if (m.method === 'ui/notifications/initialized') { f.contentWindow.postMessage({ jsonrpc: '2.0', method: 'ui/notifications/tool-input', params: { arguments: inArgs } }, '*'); f.contentWindow.postMessage({ jsonrpc: '2.0', method: 'ui/notifications/tool-result', params: res }, '*'); }
      else if (m.method === 'tools/call') { window.__calls.push({ name: m.params.name, args: m.params.arguments }); try { reply(await window.__serverCall(m.params.name, m.params.arguments)); } catch (err) { f.contentWindow.postMessage({ jsonrpc: '2.0', id: m.id, error: { code: -32000, message: String(err.message) } }, '*'); } }
      else if (m.method === 'ui/update-model-context') { window.__notes.push(m.params); reply({}); }
      else if (m.method === 'ui/message') { window.__msgs.push(m.params); reply({}); }
      else if (m.id !== undefined) reply({});
    });
    f.srcdoc = tile;
  }, [tileHtml, result, pictures, inputArgs]);
  const fr = () => hp.frames().find((x) => x !== hp.mainFrame() && x.parentFrame() === hp.mainFrame());
  return { hp, errors, fr };
}
const msgText = (m) => (m && m.content && m.content.map((c) => c.text || '').join(' ')) || '';

try {
  if (!playwright) { check('playwright is available', false, 'npm i -g playwright, or set PLAYWRIGHT_MODULE=<dir>'); throw new Error('playwright missing'); }
  browser = await playwright.chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM || undefined });
  const csv = readFileSync(join(here, 'testdata', 'class_demo.csv'), 'utf8');
  const loaded = await callTool('load_table', { content: csv, name: 'home check' });
  const ds = loaded.structuredContent?.id;
  check('load_table loads the test table', !!ds);
  const ncol = loaded.structuredContent.columns.length;
  const tileHtml = await (await fetch(new URL('/ui/stemleaf', url))).text();
  const health = await (await fetch(new URL('/health', url))).json();

  // ------------------------------------------------------------------ with a table
  const res = await callTool('stemleaf', { dataset: ds });
  const { hp, errors, fr } = await hostPage(tileHtml, res);
  const drawn = await waitFor(hp, () => { const w = document.getElementById('app').contentWindow; return !!(w.document && w.document.querySelector('.hm-tcard .hm-col svg')); });
  const f = fr();
  const card = drawn ? await f.evaluate(() => ({ name: document.querySelector('.hm-tname')?.textContent, minis: document.querySelectorAll('.hm-col svg').length, more: document.querySelector('.hm-more')?.textContent || '', labelled: [...document.querySelectorAll('.hm-col svg')].every((s) => /: /.test(s.getAttribute('aria-label') || '')) })) : {};
  check('the table card shows the table and a labeled picture of each column (at most 8, then "+N more")', drawn && card.name === 'home check' && card.minis === Math.min(8, ncol) && card.labelled && (ncol <= 8 ? card.more === '' : card.more === `+${ncol - 8} more`), JSON.stringify(card));
  check('the header has the name, the line and a "Load a table" button; the footer credits Raiz Diagnostics', await f.evaluate(() => /Stemleaf/.test(document.querySelector('.hm-head')?.textContent || '') && /Interactive statistics for Claude/.test(document.querySelector('.hm-head')?.textContent || '') && !!document.querySelector('.hm-loadbtn') && /Built at Raiz Diagnostics/.test(document.querySelector('.hm-foot')?.textContent || '')));
  const wall = await f.evaluate(() => ({ old: !!document.querySelector('.sl-analyze-btn') || !!document.querySelector('.home-plat'), other: [...document.querySelectorAll('#root button')].filter((b) => !b.closest('.hm-switch')).length, sw: document.querySelectorAll('.hm-switch button').length, tables: window.__tileDebug.last.datasets.length }));
  check('the old Analyze dropdown and the button wall are gone; the table switcher shows at most six tables plus a toggle', !wall.old && wall.other < 40 && wall.sw <= 7 && (wall.tables <= 6 || wall.sw === 7), JSON.stringify(wall));
  await shot(hp, 'home-table.png');

  // every analysis exactly once, each with an icon
  const cat = await f.evaluate(() => {
    const seen = []; const cats = [...document.querySelectorAll('.hm-cat')].map((b) => b.getAttribute('data-cat'));
    for (const k of cats) { document.querySelector(`.hm-cat[data-cat="${k}"]`).click(); document.querySelectorAll('#hm-catpanel .hm-an').forEach((a) => seen.push(a.getAttribute('data-tool'))); }
    const P = window.StemleafPlatforms; const I = window.StemleafKit.icons;
    return { cats: cats.length, names: [...document.querySelectorAll('.hm-cat .t')].map((t) => t.textContent), seen, platforms: P.PLATFORMS.map((p) => p.tool), noIcon: P.PLATFORMS.map((p) => p.tool).filter((t) => !I.has(t)), drawnIcons: [...document.querySelectorAll('#hm-catpanel .hm-an svg.sl-icon')].length };
  });
  const tiles = (health.tiles || []).filter((t) => t !== 'stemleaf');
  const once = (t) => cat.seen.filter((x) => x === t).length === 1;
  check('every catalogue analysis appears exactly once across the categories', cat.platforms.every(once) && cat.seen.length === cat.platforms.length, `${cat.seen.length} items, ${cat.platforms.length} analyses`);
  check('every registered tile is in the Home catalogue exactly once', tiles.length > 20 && tiles.every(once), tiles.filter((t) => !once(t)).join(', '));
  check('every analysis has an icon', cat.noIcon.length === 0, cat.noIcon.join(', '));
  check('the categories include "Describe and compare" and "Tables and data"', cat.names.includes('Describe and compare') && cat.names.includes('Tables and data'), cat.names.join(' | '));

  // a category expands inline, with a short purpose line and the full description for hover, focus and screen readers
  await f.evaluate(() => { const o = document.querySelector('.hm-cat[aria-expanded="true"]'); if (o) o.click(); });
  await f.click('.hm-cat[data-cat="validation"]');
  const exp = await f.evaluate(() => { const b = document.querySelector('.hm-cat[data-cat="validation"]'); const items = [...document.querySelectorAll('#hm-catpanel .hm-an')]; const first = items[0]; const d = first && document.getElementById(first.getAttribute('aria-describedby'));
    return { expanded: b.getAttribute('aria-expanded'), n: items.length, purposeWords: Math.max(...items.map((a) => a.querySelector('.pu').textContent.split(/\s+/).length)), desc: d ? d.textContent.length : 0 }; });
  check('clicking a category expands its analyses inline with purpose lines of about eight words and a full description', exp.expanded === 'true' && exp.n === 6 && exp.purposeWords <= 8 && exp.desc > 40, JSON.stringify(exp));
  await f.hover('#hm-catpanel .hm-an');
  const tipShown = await f.evaluate(() => { const t = document.getElementById('hm-tip'); return !!t && !t.hidden && t.textContent.length > 40; });
  check('hovering an analysis shows its full description', tipShown);
  await shot(hp, 'home-category.png');

  // the keyboard reaches a category and opens it with Enter and Space
  await f.evaluate(() => { const o = document.querySelector('.hm-cat[aria-expanded="true"]'); if (o) o.click(); document.querySelector('.hm-search input').focus(); });
  let reached = false;
  for (let i = 0; i < 12 && !reached; i++) { await hp.keyboard.press('Tab'); reached = await f.evaluate(() => document.activeElement && document.activeElement.classList.contains('hm-cat')); }
  await hp.keyboard.press('Enter');
  const kbd1 = await f.evaluate(() => document.activeElement && document.activeElement.getAttribute('aria-expanded'));
  await hp.keyboard.press(' ');
  const kbd2 = await f.evaluate(() => document.activeElement && document.activeElement.getAttribute('aria-expanded'));
  const ring = await f.evaluate(() => { const s = getComputedStyle(document.activeElement); return s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) >= 2; });
  check('Tab reaches the category cards, Enter opens one and Space closes it, with a focus ring', reached && kbd1 === 'true' && kbd2 === 'false' && ring, `${reached} ${kbd1} ${kbd2} ${ring}`);

  // search
  const search = async (q) => { await f.fill('.hm-search input', q); return f.evaluate(() => ({ tools: [...document.querySelectorAll('.hm-an')].map((a) => a.getAttribute('data-tool')), none: !!document.querySelector('.hm-none'), cats: document.querySelectorAll('.hm-cat').length })); };
  const sRoc = await search('ROC');
  const sLod = await search('limit of detection');
  const sBa = await search('Bland-Altman');
  const sNone = await search('zzqx nothing');
  check('search filters by name, group and description words (ROC, limit of detection, Bland-Altman)', sRoc.tools.includes('diagnostic') && sRoc.cats === 0 && sLod.tools[0] === 'limit_of_detection' && sBa.tools.includes('matched_pairs') && sRoc.tools.length < 8, `${sRoc.tools.join(',')} | ${sLod.tools.join(',')} | ${sBa.tools.join(',')}`);
  check('a search with no hit says so', sNone.none && sNone.tools.length === 0);
  await search('ROC'); await shot(hp, 'home-search.png');
  await search('');
  check('clearing the search brings the categories back', (await f.evaluate(() => document.querySelectorAll('.hm-cat').length)) >= 9);

  // suggestion card -> the same request the Analyze menu sends
  const sug = await f.evaluate((dsId) => { const P = window.StemleafPlatforms; const T = window.__tileDebug.last.datasets.find((d) => d.id === dsId); const cols = T.columns.map((c) => ({ name: c.name, type: c.type, n_levels: c.n_levels })); const s = P.suggest(cols, { max: 6, nrow: T.nrow })[0]; return { tool: s.tool, req: P.request(s.tool, dsId, s.args), card: document.querySelector('.hm-scard')?.getAttribute('data-tool'), n: document.querySelectorAll('.hm-scard').length }; }, ds);
  await hp.evaluate(() => { window.__msgs = []; });
  await f.click('.hm-scard');
  await waitFor(hp, () => window.__msgs.length > 0, null, 5000);
  const sent1 = await hp.evaluate(() => window.__msgs.map((m) => (m.content || []).map((c) => c.text).join(' ')));
  check('a suggestion card asks Claude to open the right tool on this table with the right arguments', sug.n >= 1 && sug.n <= 3 && sug.card === sug.tool && sent1.length === 1 && sent1[0] === sug.req, `${sent1[0]} vs ${sug.req}`);

  // example questions and the Ask field
  await hp.evaluate(() => { window.__msgs = []; });
  const chipText = await f.evaluate(() => document.querySelector('.hm-chip')?.textContent || '');
  await f.click('.hm-chip');
  await waitFor(hp, () => window.__msgs.length > 0, null, 5000);
  await f.fill('.hm-ask input', 'Is weight different between the sexes?');
  await f.press('.hm-ask input', 'Enter');
  await waitFor(hp, () => window.__msgs.length > 1, null, 5000);
  const sent2 = await hp.evaluate(() => window.__msgs.map((m) => (m.content || []).map((c) => c.text).join(' ')));
  check('an example question chip sends that question to the chat with the table named', chipText.length > 5 && sent2[0] && sent2[0].startsWith(chipText) && sent2[0].includes(ds), sent2[0]);
  check('Enter in the Ask field sends the typed question', sent2.length === 2 && sent2[1].startsWith('Is weight different between the sexes?'), sent2[1]);
  check('chips and suggestions are phrased from this table\'s columns', await f.evaluate(() => { const names = window.__tileDebug.last.datasets[0] && window.__tileDebug.last.datasets.flatMap((d) => d.columns.map((c) => c.name)); const txt = [...document.querySelectorAll('.hm-chip, .hm-scard .q')].map((e) => e.textContent).join(' '); return names.some((n) => txt.includes(n)); }));

  // ------------------------------------------------------------------ Tables and saved work
  await f.evaluate(() => document.querySelector('[data-act="saved"]').click());
  const savedOpen = await waitFor(f, () => !!document.querySelector('.hm-saved [data-saved], .hm-saved [data-file]'), null, 8000);
  const sv = await f.evaluate(() => { const b = document.querySelector('.hm-saved'); if (!b) return null; return { rows: b.querySelectorAll('[data-show]').length, showing: [...b.querySelectorAll('[data-show]')].filter((x) => x.disabled).length, heads: [...b.querySelectorAll('h3')].map((x) => x.textContent).join(' | '), off: (b.querySelector('[data-saved]') || {}).textContent || '', font: getComputedStyle(b).fontFamily }; });
  check('the Tables button opens one dialog with the tables in memory (the shown one marked) and the autosaved tables', savedOpen && !!sv && sv.rows >= 1 && sv.showing === 1 && /Loaded now/.test(sv.heads) && /Autosaved on this machine/.test(sv.heads), JSON.stringify(sv));
  check('on a server that is not in local mode the dialog says nothing is kept and points to Export', !!sv && /keeps nothing between sessions/.test(sv.off), sv ? sv.off.slice(0, 60) : '');
  await shot(hp, 'home-saved.png');
  await f.evaluate(() => { const m = document.querySelector('.sl-modal'); if (m) m.remove(); });

  // ------------------------------------------------------------------ Join dialog: add a label column from a second table
  const lab = await callTool('load_table', { content: 'id,team\n' + Array.from({ length: 40 }, (_, i) => 'K' + String(i + 1).padStart(2, '0') + ',' + (i % 2 ? 'red' : 'blue')).join('\n'), name: 'labels' });
  const labId = lab.structuredContent.id;
  const rj = await callTool('stemleaf', { dataset: ds });
  await f.evaluate((sc) => window.__tileDebug.render(sc), rj.structuredContent);
  await f.evaluate(() => { const c = document.querySelector('.hm-cat[data-cat="tables"]'); if (c.getAttribute('aria-expanded') !== 'true') c.click(); });
  await f.evaluate(() => document.querySelector('[data-act="join"]').click());
  const jd = await f.evaluate((labId) => { const b = document.querySelector('.hm-join'); if (!b) return null; const L = b.querySelector('[data-join="left"]'), R = b.querySelector('[data-join="right"]');
    R.value = labId; R.dispatchEvent(new Event('change')); const ks = [...b.querySelectorAll('.hm-join-key select')].map((x) => x.value);
    return { left: L.value, right: R.value, keys: ks.join('='), sum: b.querySelector('.hm-join-sum').textContent, type: b.querySelector('input[name="hm-join-type"]:checked').value, okDisabled: b.querySelector('[data-join="ok"]').disabled, msg: b.querySelector('.sl-launch-msg').textContent }; }, labId);
  check('the Join dialog opens on the current table, proposes the shared id column as the key and says which columns it adds', !!jd && jd.left === ds && jd.right === labId && jd.keys === 'id=id' && /Adds 1 column.*team/.test(jd.sum) && jd.type === 'left' && !jd.okDisabled, JSON.stringify(jd));
  await shot(hp, 'home-join.png');
  const callsBefore = await hp.evaluate(() => window.__calls.length);
  await f.evaluate(() => document.querySelector('.hm-join [data-join="ok"]').click());
  const joined = await waitFor(f, () => !document.querySelector('.hm-join') && /team/.test(document.querySelector('.hm-tcard')?.textContent || ''), null, 15000);
  const jc = await hp.evaluate((n) => window.__calls.slice(n).map((c) => c.name + ':' + JSON.stringify(c.args)), callsBefore);
  const jt = await f.evaluate(() => { const d = window.__tileDebug.last; const t = d.datasets.find((x) => x.id === d.dataset); return { nrow: t.nrow, cols: t.columns.map((c) => c.name).join(',') }; });
  check('Join runs the join tool (left join on id) and Home shows the new table: every row of the first table with the label column added', joined && /^join:/.test(jc[0] || '') && /"type":"left"/.test(jc[0]) && /"by":\["id"\]/.test(jc[0]) && jt.nrow === 48 && /team$/.test(jt.cols), (jc[0] || '').slice(0, 120) + ' ' + JSON.stringify(jt));
  const rback = await callTool('stemleaf', { dataset: ds });
  await f.evaluate((sc) => window.__tileDebug.render(sc), rback.structuredContent);

  // ------------------------------------------------------------------ Show all: every analysis on one page
  const allSeen = await f.evaluate(() => { const b = document.querySelector('[data-act="show-all"]'); if (!b) return null; const before = b.textContent; b.click();
    const tools = [...document.querySelectorAll('#hm-allpanel .hm-an')].map((a) => a.getAttribute('data-tool')); const heads = document.querySelectorAll('#hm-allpanel .hm-allsec').length;
    const pressed = b.getAttribute('aria-pressed'), after = b.textContent; b.click();
    return { before, after, pressed, heads, n: tools.length, uniq: new Set(tools).size, cats: document.querySelectorAll('.hm-cat').length, want: window.StemleafPlatforms.PLATFORMS.length, back: !document.getElementById('hm-allpanel') }; });
  check('Show all lists every analysis once under its category heading, and the button returns to the categories', !!allSeen && allSeen.n === allSeen.want && allSeen.uniq === allSeen.n && allSeen.heads === allSeen.cats && allSeen.pressed === 'true' && allSeen.back && /Show all [0-9]+/.test(allSeen.before) && allSeen.after === 'Show categories', JSON.stringify(allSeen));
  await f.evaluate(() => document.querySelector('[data-act="show-all"]').click()); await shot(hp, 'home-all.png'); await f.evaluate(() => document.querySelector('[data-act="show-all"]').click());

  // ------------------------------------------------------------------ the column dialog of an analysis is styled and usable
  // (it is mounted on <body>, outside .sl-report, so it depends on the variables being defined on :root)
  await f.evaluate(() => { const c = document.querySelector('.hm-cat'); if (c.getAttribute('aria-expanded') !== 'true') c.click(); });
  await f.evaluate(() => { const a = [...document.querySelectorAll('#hm-catpanel .hm-an')].find((x) => x.getAttribute('aria-disabled') !== 'true'); a.click(); });
  const dlgOpen = await waitFor(f, () => !!document.querySelector('.sl-modal .sl-col'), null, 5000);
  const dlg = dlgOpen ? await f.evaluate(() => {
    const cs = (el) => getComputedStyle(el); const clear = (c) => c === 'rgba(0, 0, 0, 0)' || c === 'transparent';
    const col = document.querySelector('.sl-modal .sl-col'); col.click();
    const ok = document.querySelector('.sl-modal .sl-btn.primary'), list = document.querySelector('.sl-modal .sl-col-list'), role = document.querySelector('.sl-modal .sl-role-btn');
    return { font: cs(document.querySelector('.sl-modal-box')).fontFamily, selBg: cs(col).backgroundColor, selClear: clear(cs(col).backgroundColor), okClear: !ok || clear(cs(ok).backgroundColor),
      listBorder: parseFloat(cs(list).borderTopWidth), roleBorder: parseFloat(cs(role).borderTopWidth) };
  }) : null;
  check('an analysis opens its column dialog from Home', dlgOpen);
  check('the column dialog is styled: sans-serif text, a bordered column list and bordered role buttons', !!dlg && !/serif/i.test(dlg.font.replace(/sans-serif/gi, '')) && dlg.listBorder > 0 && dlg.roleBorder > 0, dlg ? `${dlg.font.slice(0, 40)} list ${dlg.listBorder} role ${dlg.roleBorder}` : '');
  check('a clicked column shows as selected (filled background) and the OK button is visible', !!dlg && !dlg.selClear && !dlg.okClear, dlg ? dlg.selBg : '');
  await shot(hp, 'home-dialog.png');
  await f.evaluate(() => { const m = document.querySelector('.sl-modal'); if (m) m.remove(); });

  // fonts and phone width
  const small = await f.evaluate(() => { const out = []; for (const el of document.querySelectorAll('#root *')) { if (el.closest('svg')) continue; const t = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()); if (t && parseFloat(getComputedStyle(el).fontSize) < 12) out.push(el.className || el.tagName); } return out; });
  check('no text in the Home page is below 12 px', small.length === 0, [...new Set(small)].join(', '));
  check('no errors in the host session', errors.length === 0, errors.join(' | '));
  await hp.close();

  const ph = await hostPage(tileHtml, res, { width: 390, height: 844 });
  await waitFor(ph.hp, () => { const w = document.getElementById('app').contentWindow; return !!(w.document && w.document.querySelector('.hm-cat')); });
  const pf = ph.fr();
  const over = await pf.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check('at phone width (390 px) the page has no horizontal scroll', over <= 0, `${over} px`);
  await shot(ph.hp, 'home-phone.png');
  await ph.hp.close();

  // ------------------------------------------------------------------ empty state
  const em = await hostPage(tileHtml, res);
  await waitFor(em.hp, () => { const w = document.getElementById('app').contentWindow; return !!(w.__tileDebug && w.__tileDebug.last); });
  const ef = em.fr();
  await ef.evaluate(() => { const sc = window.__tileDebug.last; window.__tileDebug.render({ ...sc, datasets: [], dataset: null, profile: null, suggestions: [], stem: { example: true, n: 28, lines: ['  The decimal point is 1 digit(s) to the right of the |', '', '  6 | 1234', '  6 | 55678', '  7 | 0124', '  7 | 6', ''] } }); });
  const empty = await ef.evaluate(() => ({ drop: !!document.querySelector('.hm-drop'), choose: !!document.querySelector('.hm-choose'), stem: !!document.querySelector('.hm-stem .sl-stem'), table: !!document.querySelector('.hm-tcard'), sug: !!document.querySelector('.hm-scard'), cats: document.querySelectorAll('.hm-cat').length, chips: document.querySelectorAll('.hm-chip').length }));
  check('with no table the Home shows a drop zone, a file button, an example stem-and-leaf, chips and the categories, and no table card', empty.drop && empty.choose && empty.stem && !empty.table && !empty.sug && empty.cats >= 9 && empty.chips >= 1, JSON.stringify(empty));
  const samples = await ef.evaluate(() => [...document.querySelectorAll('.hm-sample')].map((b) => ({ key: b.getAttribute('data-sample'), text: b.textContent, about: b.title })));
  check('the empty Home offers three sample tables by plain name on one quiet line, each with a tooltip saying what it holds', samples.map((s) => s.key).join(',') === 'class_demo,measures,demo_assay' && samples.every((s) => s.text.length > 8 && s.about.length > 20 && !/.csv/.test(s.text)) && await ef.evaluate(() => !!document.querySelector('.hm-samples.quiet')), JSON.stringify(samples));
  const compact = await ef.evaluate(() => { const d = document.querySelector('details.hm-stem'); const before = document.getElementById('hm-load').getBoundingClientRect().height; const closed = !!d && !d.open; d.open = true; const shown = document.querySelector('.hm-stem .sl-stem').getBoundingClientRect().height; d.open = false; return { closed, before, shown }; });
  check('the stem-and-leaf explainer starts closed and opens on request, and the load card stays under 330 px tall', compact.closed && compact.shown > 50 && compact.before < 330, JSON.stringify(compact));
  await shot(em.hp, 'home-empty.png');
  // One click on a sample: load_sample_table, then Home redraws on the new table with its column pictures and suggestions.
  await em.hp.evaluate(() => { window.__calls = []; });
  await ef.click('.hm-sample[data-sample="measures"]');
  const sampled = await waitFor(em.hp, () => { const d = document.getElementById('app').contentWindow.document; return /measures/.test(d.querySelector('.hm-tname')?.textContent || '') && d.querySelectorAll('.hm-col svg').length >= 4 && d.querySelectorAll('.hm-scard').length >= 1; }, null, 30000);
  const sCalls = await em.hp.evaluate(() => window.__calls.map((c) => c.name + ':' + JSON.stringify(c.args)));
  check('clicking a sample table loads it through load_sample_table and Home shows it with column pictures and suggestions in one step', sampled && sCalls[0] === 'load_sample_table:{"sample":"measures"}' && sCalls.some((c) => c.startsWith('stemleaf:')), sCalls.join(' | '));
  const quiet = await ef.evaluate(() => [...document.querySelectorAll('.hm-samples.quiet [data-sample]')].map((b) => b.getAttribute('data-sample')).join(','));
  check('with a table loaded the sample tables stay available as a quiet line', quiet === 'class_demo,measures,demo_assay', quiet);
  await em.hp.close();

  // ------------------------------------------------------------------ a saved Home document has no host: copy box
  const doc = await callTool('stemleaf', { dataset: ds, html: true });
  const file = join(dir, 'home.html'); writeFileSync(file, doc.content[0].text);
  const sp = await browser.newPage({ viewport: { width: 900, height: 900 } }); const sErr = []; sp.on('pageerror', (e) => sErr.push(String(e.message || e)));
  await sp.goto(pathToFileURL(file).href);
  await waitFor(sp, () => !!document.querySelector('.hm-tcard'), null, 20000);
  await sp.click('.hm-chip');
  const copy = await sp.evaluate(() => (document.querySelector('.sl-modal textarea') || {}).value || '');
  check('in a saved Home document a chip shows the question to copy instead of sending', copy.length > 10 && !sErr.length, sErr.join(' | ') || copy.slice(0, 80));
  await sp.close();

  // ------------------------------------------------------------------ data table: derived columns (preview, quick transforms, fx badge, recode)
  const dcsv = 'id,dose,resp,grp\n' + Array.from({ length: 30 }, (_, i) => 'S' + (i + 1) + ',' + (i % 5 === 0 ? 0 : (i + 1) * 10) + ',' + (5 + i * 0.5) + ',' + ['alpha', 'Alpha ', 'beta', 'gamma'][i % 4]).join('\n');
  const dl = await callTool('load_table', { content: dcsv, name: 'derive check' }); const dds = dl.structuredContent.id;
  const pvw = await callTool('add_column', { dataset: dds, name: 'ld', formula: 'log10([dose])', preview: true });
  const pv = pvw.structuredContent?.preview; const after = await callTool('column_info', { dataset: dds, column: 'dose' });
  check('add_column with preview returns the type, first values and missing count and leaves the table unchanged', !!pv && pv.type === 'continuous' && pv.missing === 6 && pv.first.length === 8 && pv.first[0].value === null && Math.abs(pv.first[1].value - Math.log10(20)) < 1e-12 && !/\bld\b/.test(JSON.stringify(after.structuredContent?.preview || after.structuredContent?.columns || '')) && (await callTool('data_table', { dataset: dds })).structuredContent.ncol === 4, JSON.stringify(pv && { t: pv.type, m: pv.missing, f: pv.first.slice(0, 2) }));
  const bad = await callTool('add_column', { dataset: dds, name: 'x', formula: 'log10([nope])', preview: true });
  check('a preview of a formula with an unknown column is an error that names it', bad.isError === true && /nope/.test(bad.content[0].text), bad.content[0].text.slice(0, 80));
  const dtHtml = await (await fetch(new URL('/ui/data_table', url))).text();
  const dres = await callTool('data_table', { dataset: dds });
  const dh = await hostPage(dtHtml, dres, { width: 1000, height: 900 });
  await waitFor(dh.hp, () => { const w = document.getElementById('app').contentWindow; return !!(w.document && w.document.querySelector('.dt-colmenu')); });
  const df = dh.fr();
  const colsNow = () => df.evaluate(() => window.__tileDebug.last.columns.map((c) => c.name + (c.formula ? '=' + c.formula : '')).join(' | '));
  // quick transform from the column menu: prefilled dialog, preview, then Add
  await df.evaluate(() => document.querySelector('.dt-colmenu[data-col="dose"]').click());
  await df.evaluate(() => [...document.querySelectorAll('.sl-pop-item')].find((e) => /log10/.test(e.textContent)).dispatchEvent(new MouseEvent('mousedown', { bubbles: true })));
  const pOk = await waitFor(df, () => /come out missing/.test(document.querySelector('[data-dt="preview"]')?.textContent || '') && !document.querySelector('[data-dt="add"]').disabled, null, 10000);
  const pTxt = await df.evaluate(() => ({ f: document.querySelector('[data-dt="formula"]').value, n: document.querySelector('[data-dt="name"]').value, p: document.querySelector('[data-dt="preview"]').textContent }));
  check('a quick transform opens the New column dialog with the formula filled in and a preview that counts the rows that come out missing', pOk && pTxt.f === 'log10([dose])' && pTxt.n === 'log10 dose' && /6 of 30 rows come out missing/.test(pTxt.p), JSON.stringify(pTxt).slice(0, 200));
  await shot(dh.hp, 'dt-new-column.png');
  await df.evaluate(() => document.querySelector('[data-dt="add"]').click());
  const added = await waitFor(df, () => !!document.querySelector('.dt-fx[data-fx="log10 dose"]'), null, 15000);
  check('Add column adds it through add_column, and the header shows an fx badge that carries the formula', added && /log10 dose=log10\(\[dose\]\)/.test(await colsNow()) && /log10\(\[dose\]\)/.test(await df.evaluate(() => document.querySelector('.dt-fx').getAttribute('title'))), await colsNow());
  // typed formula with an error, then corrected
  await df.evaluate(() => document.querySelector('[data-dt="new"]').click());
  const typeF = async (t) => df.evaluate((t) => { const f = document.querySelector('[data-dt="formula"]'); f.value = t; f.dispatchEvent(new Event('input', { bubbles: true })); }, t);
  await typeF('[resp] / ');
  const eOk = await waitFor(df, () => document.querySelector('[data-dt="preview"]').classList.contains('err'), null, 8000);
  const eDisabled = await df.evaluate(() => document.querySelector('[data-dt="add"]').disabled);
  await typeF('concat([grp], "_", [id])');
  const cOk = await waitFor(df, () => /Text with/.test(document.querySelector('[data-dt="preview"]').textContent) && !document.querySelector('[data-dt="add"]').disabled, null, 8000);
  check('a formula with a mistake shows the error and cannot be added; a corrected one previews as text', eOk && eDisabled && cOk);
  await df.evaluate(() => document.querySelector('.sl-modal .sl-btn:not(.primary)').click());
  await df.evaluate(() => { const m = document.querySelector('.sl-modal'); if (m) m.remove(); });
  // recode: merge two spellings of a level
  await df.evaluate(() => document.querySelector('.dt-colmenu[data-col="grp"]').click());
  await df.evaluate(() => [...document.querySelectorAll('.sl-pop-item')].find((e) => /Recode/.test(e.textContent)).dispatchEvent(new MouseEvent('mousedown', { bubbles: true })));
  const rc = await df.evaluate(() => { const ins = [...document.querySelectorAll('.dt-recode input')]; const set = (lv, v) => { const i = ins.find((x) => x.getAttribute('data-level') === lv); i.value = v; i.dispatchEvent(new Event('input', { bubbles: true })); };
    set('Alpha', 'alpha'); set('gamma', 'other'); set('beta', 'other'); return { n: ins.length, levels: ins.map((x) => x.getAttribute('data-level')).join(',') }; });
  await shot(dh.hp, 'dt-recode.png');
  await df.evaluate(() => document.querySelector('[data-dt="recode-next"]').click());
  const rOk = await waitFor(df, () => /Text with 2 levels/.test(document.querySelector('[data-dt="preview"]')?.textContent || '') && !document.querySelector('[data-dt="add"]').disabled, null, 10000);
  const rTxt = await df.evaluate(() => document.querySelector('[data-dt="preview"]').textContent);
  await df.evaluate(() => document.querySelector('[data-dt="add"]').click());
  const rAdded = await waitFor(df, () => !!document.querySelector('.dt-fx[data-fx="grp recoded"]'), null, 15000);
  check('Recode lists the levels, merges the ones given the same label through a match() formula, and previews before adding', rc.n === 4 && rOk && rAdded && /alpha \(15\)|alpha \(1[0-9]\)/.test(rTxt) && /match\(\[grp\]/.test(await colsNow()), rc.levels + ' :: ' + rTxt.slice(0, 120));
  check('no errors in the data table session', dh.errors.length === 0, dh.errors.join(' | '));
  await dh.hp.close();

  // ------------------------------------------------------------------ variability chart: reorder the grouping by its factor names
  const varHtml = await (await fetch(new URL('/ui/variability', url))).text();
  const vres = await callTool('variability', { dataset: ds, y: 'height', x: ['sex', 'age'] });
  const vh = await hostPage(varHtml, vres, { width: 900, height: 900 });
  const vdrawn = await waitFor(vh.hp, () => { const w = document.getElementById('app').contentWindow; return !!(w.document && w.document.querySelectorAll('.vr-flbl.vr-grab').length === 2); });
  const vf = vh.fr();
  const xOf = async () => vh.hp.evaluate(() => { const c = window.__calls.filter((q) => q.name === 'variability'); return c.length ? JSON.stringify(c[c.length - 1].args.x) : ''; });
  // keyboard: the bottom row is the first X column; the up arrow moves it one level in
  await vf.evaluate(() => { const els = [...document.querySelectorAll('.vr-flbl.vr-grab')]; const sex = els.find((e) => e.textContent.startsWith('sex')); sex.focus(); sex.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true })); });
  const kOk = await waitFor(vh.hp, () => window.__calls.some((q) => q.name === 'variability' && JSON.stringify(q.args.x) === '["age","sex"]'), null, 15000);
  check('a factor name on the variability chart can be moved with the arrow keys, and the chart is redrawn with the new grouping order', vdrawn && kOk, await xOf());
  await waitFor(vh.hp, () => { const w = document.getElementById('app').contentWindow; const l = [...w.document.querySelectorAll('.vr-flbl')].map((e) => e.textContent.replace(/Drag.*$/, '')); return l.length === 2 && l[0].startsWith('sex'); }, null, 15000);
  // pointer: drag the name on the top row down onto the bottom row
  const box = await vf.evaluate(() => { const els = [...document.querySelectorAll('.vr-flbl.vr-grab')].map((e) => ({ t: e.textContent.replace(/Drag.*$/, ''), r: e.getBoundingClientRect() })).sort((a, b) => a.r.top - b.r.top); return els.map((e) => ({ t: e.t, x: e.r.left + e.r.width / 2, y: e.r.top + e.r.height / 2 })); });
  const fb = await vh.hp.evaluate(() => { const r = document.getElementById('app').getBoundingClientRect(); return { x: r.left, y: r.top }; });
  const n0 = await vh.hp.evaluate(() => window.__calls.length);
  await vh.hp.mouse.move(fb.x + box[0].x, fb.y + box[0].y); await vh.hp.mouse.down(); await vh.hp.mouse.move(fb.x + box[1].x, fb.y + box[1].y + 2, { steps: 6 });
  const markShown = await vf.evaluate(() => !!document.querySelector('.vr-drop'));
  if (SHOTS) await vh.hp.screenshot({ path: join(SHOTS, 'var-drag.png'), clip: { x: 0, y: 0, width: 900, height: 620 } });
  await vh.hp.mouse.up();
  const dOk = await waitFor(vh.hp, (n) => window.__calls.slice(n).some((q) => q.name === 'variability' && JSON.stringify(q.args.x) === '["sex","age"]'), n0, 15000);
  check('dragging a factor name to another row reorders the grouping (a line marks where it will go)', dOk && markShown && box[0].t.startsWith('sex'), JSON.stringify(box.map((b) => b.t)) + ' -> ' + await xOf());
  check('no errors while reordering', vh.errors.length === 0, vh.errors.join(' | '));
  await vh.hp.close();

  // ------------------------------------------------------------------ an open Rows table spans the report width; closed it is the narrow side column again
  const fyHtml = await (await fetch(new URL('/ui/fit_y_by_x', url))).text();
  const fres = await callTool('fit_y_by_x', { dataset: ds, y: 'height', x: 'weight' });
  const fh = await hostPage(fyHtml, fres, { width: 1100, height: 1000 });
  await waitFor(fh.hp, () => { const w = document.getElementById('app').contentWindow; return !!(w.document && w.document.querySelector('.sl-rows .sl-node-head')); });
  const ff = fh.fr();
  const rowsW = () => ff.evaluate(() => { const r = document.querySelector('.sl-rows'); const n = r.querySelector('.sl-node'); return { w: Math.round(r.getBoundingClientRect().width), full: Math.round(document.querySelector('.sl-report').clientWidth), open: !n.classList.contains('collapsed'), wrap: Math.round((r.querySelector('.sl-rows-wrap') || r).getBoundingClientRect().width), below: document.querySelector('.fy-report').getBoundingClientRect().top >= r.getBoundingClientRect().bottom - 1 }; });
  if (!(await rowsW()).open) await ff.evaluate(() => document.querySelector('.sl-rows .sl-node-head').click());
  const wOpen = await rowsW(); await shot(fh.hp, 'rows-wide.png');
  await ff.evaluate(() => document.querySelector('.sl-rows .sl-node-head').click());
  const wShut = await rowsW();
  check('an open Rows table spans the width of the report with the report below it, and goes back to the side column when closed', wOpen.open && wOpen.w >= wOpen.full - 40 && wOpen.wrap >= wOpen.full - 80 && wOpen.below && !wShut.open && wShut.w <= 300, JSON.stringify(wOpen) + ' / ' + JSON.stringify(wShut));
  check('no errors with the wide Rows table', fh.errors.length === 0, fh.errors.join(' | '));
  await fh.hp.close();

  // ------------------------------------------------------------------ a wide expression table (300 samples by 1,000 columns): results stay under the hosts' 1 MB limit and the tiles draw
  {
    let seed = 11; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    const NG = 996, NS = 300; const headW = ['sample', 'group', 'batch', 'site', ...Array.from({ length: NG }, (_, j) => 'GENE' + (j + 1))];
    const linesW = [headW.join(',')]; for (let i = 0; i < NS; i++) linesW.push(['S' + (i + 1), i % 2 ? 'case' : 'ctrl', 'b' + (i % 4), 'site' + (i % 3), ...Array.from({ length: NG }, (_, j) => (rnd() * 14 + (i % 2 && j < 40 ? 2 : 0)).toFixed(4))].join(','));
    const wl = await callTool('load_table', { content: linesW.join('\n'), name: 'wide expression check' }); const wds = wl.structuredContent.id;
    const LIMIT = 1000000; const bytes = (r) => Buffer.byteLength(JSON.stringify(r));
    const wq = await callTool('expression_qc', { dataset: wds, class: 'group', batch: 'batch' });
    const wh = await callTool('heatmap', { dataset: wds });
    const wt = await callTool('data_table', { dataset: wds });
    {
      const ww = await callTool('workbench', { dataset: wds, open: [{ tool: 'distribution', arguments: { columns: ['GENE1'] } }] });
      check('workbench on 300 samples by 1,000 columns returns far less than 1 MB', !ww.isError && bytes(ww) < 700000, Math.round(bytes(ww) / 1024) + ' KB');
      const sizes = []; const real = callTool; const spy = async (name, args) => { const r = await real(name, args); if (name === 'export_table') sizes.push(bytes(r)); return r; };
      const whtml = await (await fetch(new URL('/ui/workbench', url))).text();
      const wp = await hostPage(whtml, ww, { width: 1100, height: 900 }, false, spy);
      const wOk = await waitFor(wp.hp, () => { const w = document.getElementById('app').contentWindow; return w.__wb && w.__wb.W.reports.length === 1 && w.__wb.W.reports[0].ran; }, null, 120000);
      const wst = await wp.hp.evaluate(() => { const w = document.getElementById('app').contentWindow; return w.__wb && w.__wb.W.data ? { nrow: w.__wb.W.data.nrow, ncol: w.__wb.W.data.names.length, last: w.__wb.W.data.columns.GENE996.length } : null; });
      check('the Workbench window reads the wide table in parts, each under 1 MB, and its report runs', wOk && wst && wst.nrow === NS && wst.ncol === NG + 4 && wst.last === NS && sizes.length > 1 && Math.max(...sizes) < 700000 && wp.errors.length === 0, JSON.stringify(wst) + ' ' + sizes.length + ' parts, largest ' + Math.round(Math.max(0, ...sizes) / 1024) + ' KB ' + wp.errors.join(' | ').slice(0, 200));
      await shot(wp.hp, 'wide-workbench.png'); await wp.hp.close();
    }
    check('expression_qc, heatmap and data_table on 300 samples by 1,000 columns each return less than 1 MB', !wq.isError && !wh.isError && !wt.isError && bytes(wq) < LIMIT && bytes(wh) < LIMIT && bytes(wt) < LIMIT, [wq, wh, wt].map((r) => Math.round(bytes(r) / 1024) + ' KB').join(', '));
    const pk = wq.structuredContent.correlation?.packed;
    check('expression_qc packs the correlation matrix of many samples as a lower triangle of integers with a unit diagonal', !!pk && pk.n === NS && pk.tri.length === NS * (NS + 1) / 2 && pk.tri[0] === pk.scale && pk.tri[2] === pk.scale && wq.structuredContent.correlation.matrix === null, pk && pk.n + ' / ' + pk.tri.length);
    const hc = wh.structuredContent;
    check('heatmap draws the most variable features that fit its cell budget and says so in the text', hc.feature_cap?.of === NG && hc.feature_cap.shown === hc.p && hc.p * hc.n <= 100000 && /most variable of 996 features/.test(wh.content[0].text), JSON.stringify(hc.feature_cap));
    const tc = wt.structuredContent;
    check('data_table shows the first columns of a wide table and says how many there are', tc.ncol_total === NG + 4 && tc.more_columns === tc.ncol_total - tc.ncol && tc.ncol * tc.rows.length <= 60000 && /first 200 columns/.test(wt.content[0].text), tc.ncol + ' of ' + tc.ncol_total);
    for (const [tool, res, sel, label] of [['expression_qc', wq, 'svg', 'expression_qc tile draws from the packed result (correlation heat map included)'], ['heatmap', wh, 'canvas, svg', 'heatmap tile draws the capped matrix'], ['data_table', wt, '[data-dt="more-columns"]', 'data_table tile says more columns exist']]) {
      const html = await (await fetch(new URL('/ui/' + tool, url))).text();
      const pg = await hostPage(html, res, { width: 1000, height: 1000 });
      const ok = await waitFor(pg.hp, (q) => { const w = document.getElementById('app').contentWindow; return !!(w.document && w.document.querySelector('.sl-report') && w.document.querySelector(q)); }, sel, 20000);
      await pg.hp.waitForTimeout(800);
      const extra = tool === 'expression_qc' ? await pg.fr().evaluate(() => { const d = window.__tileDebug; const sc = d && (d.last || (d.sc && d.sc())); const M = sc && sc.correlation && sc.correlation.matrix; return M ? (M.length === 300 && M[5][5] === 1 && M[7][3] === M[3][7]) : 'no debug handle'; }) : true;
      check(label, ok && pg.errors.length === 0 && extra !== false, (pg.errors.join(' | ') || '') + ' ' + extra);
      await shot(pg.hp, 'wide-' + tool + '.png'); await pg.hp.close();
    }
  }

  // ------------------------------------------------------------------ the build label under every tile, and the warning when two builds are in use
  {
    const health = await (await fetch(new URL('/health', url))).json();
    const bp = await hostPage(fyHtml, fres, { width: 1000, height: 900 });
    await waitFor(bp.hp, () => { const w = document.getElementById('app').contentWindow; return !!(w && w.document.querySelector('.sl-build')); }, null, 15000);
    const lab = await bp.fr().evaluate(() => ({ text: document.querySelector('.sl-build').textContent, id: document.querySelector('.sl-build').getAttribute('data-sl-build'), warn: document.querySelector('.sl-build').classList.contains('warn'), last: document.body.lastElementChild.classList.contains('sl-build') }));
    check('every tile ends with the version that drew it, the same one the server reports', /^Stemleaf \d+\.\d+\.\d+( \(\d{4}-\d\d-\d\d\)| with later changes)/.test(lab.text) && lab.text.includes(health.version) && lab.id === health.build && fres.structuredContent?._provenance?.build?.id === health.build && !lab.warn, lab.text + ' | health ' + health.build);
    await bp.hp.close();
    const other = JSON.parse(JSON.stringify(fres)); other.structuredContent._provenance.build = { id: '00000000', version: '9.9.9', date: null };
    const mp = await hostPage(fyHtml, other, { width: 1000, height: 900 });
    const warned = await waitFor(mp.hp, () => { const w = document.getElementById('app').contentWindow; const e = w && w.document.querySelector('.sl-build.warn'); return !!e && /Two versions of Stemleaf are in use/.test(e.textContent) && /9\.9\.9/.test(e.textContent); }, null, 15000);
    check('a result computed by a different version than the frame says so and asks for a restart', warned);
    await mp.hp.close();
  }
  // ------------------------------------------------------------------ penalized regression on a wide table selects features inside each fold by default
  {
    let seed = 5; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    const NGL = 1010, NSL = 36; const rowsL = [['sample', 'subtype', ...Array.from({ length: NGL }, (_, j) => 'GX' + (j + 1))].join(',')];
    for (let i = 0; i < NSL; i++) rowsL.push(['S' + i, i % 2 ? 'a' : 'b', ...Array.from({ length: NGL }, (_, j) => (rnd() * 6 + (j < 12 && i % 2 ? 3 : 0)).toFixed(3))].join(','));
    const ll = await callTool('load_table', { content: rowsL.join('\n'), name: 'wide logistic check' });
    const lg = await callTool('classifier', { dataset: ll.structuredContent.id, class: 'subtype', feature_pattern: 'GX*', method: 'logistic', folds: 3, n_lambda: 5 });
    check('logistic on more than 1,000 features keeps the top 500 by F inside each fold and says so', !lg.isError && lg.structuredContent?._spec?.select === 'f' && lg.structuredContent._spec.n_select === 500 && /Feature selection was turned on because the table is wide: 1010 features/.test(lg.content[0].text), (lg.content?.[0]?.text || '').slice(0, 200));
    const lc = await callTool('classifier', { dataset: ll.structuredContent.id, class: 'subtype', feature_pattern: 'GX*', method: 'centroids', folds: 3 });
    check('the other methods are left as they were on a wide table', !lc.isError && (lc.structuredContent?._spec?.select ?? 'none') === 'none' && !/Feature selection was turned on/.test(lc.content[0].text));
  }
  // ------------------------------------------------------------------ the launch panel: Shift-click (or Range, then two taps) selects every column between two
  {
    const lp = await hostPage(fyHtml, fres, { width: 1000, height: 900 });
    await waitFor(lp.hp, () => { const w = document.getElementById('app').contentWindow; return !!(w && w.StemleafKit && w.document.body); }, null, 15000);
    const out = await lp.fr().evaluate(() => {
      const K = window.StemleafKit; let got = null;
      const cols = Array.from({ length: 40 }, (_, i) => ({ name: 'G' + (i + 1), type: 'continuous' })); cols.unshift({ name: 'class', type: 'nominal' });
      const el = K.launch({ columns: cols, roles: [{ key: 'class', label: 'Class' }, { key: 'features', label: 'Features', multiple: true }], onOk: (v) => { got = v; } });
      el.id = 'lp-test'; document.body.append(el);
      const item = (n) => [...el.querySelectorAll('.sl-col')].find((x) => x.textContent === n);
      const click = (n, o) => item(n).dispatchEvent(new MouseEvent('click', Object.assign({ bubbles: true }, o || {})));
      const nsel = () => el.querySelectorAll('.sl-col.selected').length;
      const role = (t) => [...el.querySelectorAll('.sl-role-btn')].find((x) => x.textContent === t);
      click('G3'); click('G32', { shiftKey: true }); const shiftN = nsel();
      role('Features').click(); const chips = el.querySelectorAll('.sl-slot')[1].querySelectorAll('.sl-chip').length; const more = (el.querySelector('.sl-chip-more') || {}).textContent || '';
      el.querySelector('.sl-range-btn').click(); click('G35'); click('G38'); const rangeN = nsel(); const hint = el.querySelector('.sl-launch-count').textContent;
      role('Features').click(); el.querySelector('.sl-range-btn').click();
      click('G1'); click('G2', { ctrlKey: true }); const ctrlN = nsel(); click('G5'); const plainN = nsel();
      [...el.querySelectorAll('.sl-btn')].find((x) => x.textContent === 'OK').click();
      return { shiftN, chips, more, rangeN, hint, ctrlN, plainN, features: got && got.features };
    });
    check('launch panel: Shift-click selects every column from the last click to this one', out.shiftN === 30, JSON.stringify({ shiftN: out.shiftN }));
    check('launch panel: a role holding many columns shows the first few and a count', out.chips <= 12 && /and 20 more \(30 in all\)/.test(out.more), out.chips + ' chips, ' + out.more);
    check('launch panel: with Range on, two taps select the columns between them (no Shift key needed)', out.rangeN === 4 && /4 columns selected/.test(out.hint), out.rangeN + ' ' + out.hint);
    check('launch panel: Ctrl-click still adds one and a plain click still selects one', out.ctrlN === 2 && out.plainN === 1, out.ctrlN + ', ' + out.plainN);
    check('launch panel: the role gets the columns in table order', Array.isArray(out.features) && out.features.length === 34 && out.features[0] === 'G3' && out.features[29] === 'G32' && out.features[33] === 'G38', JSON.stringify((out.features || []).slice(0, 3)) + ' ... ' + (out.features || []).length);
    check('no errors in the launch panel', lp.errors.length === 0, lp.errors.join(' | ').slice(0, 200));
    await lp.hp.close();
  }
  // ------------------------------------------------------------------ plots grow in a wide frame and stay at their drawn size in a narrow one
  const plotW = async (hp2) => hp2.fr().evaluate(() => { const v = document.querySelector('svg.sl-interactive') || document.querySelector('svg.sl-svg'); const r = v.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height), vb: v.viewBox.baseVal.width, vh: v.viewBox.baseVal.height, right: Math.round(r.right), frame: document.documentElement.clientWidth, k: v.getAttribute('data-scaled') }; });
  const wide = await hostPage(fyHtml, fres, { width: 1500, height: 1000 });
  await waitFor(wide.hp, () => { const w = document.getElementById('app').contentWindow; const v = w.document && w.document.querySelector('svg.sl-svg[data-scaled]'); return !!v; }, null, 8000);
  const pw = await plotW(wide); await shot(wide.hp, 'plot-wide.png');
  check('in a wide frame the main plot is drawn larger (up to 1.6 times), keeps its shape and stays inside the frame', pw.w >= pw.vb * 1.3 && pw.w <= pw.vb * 1.6 + 2 && Math.abs(pw.w / pw.h - pw.vb / pw.vh) < 0.02 && pw.right <= pw.frame, JSON.stringify(pw));
  // a host that passes on the result without its structured part: the tile reads the result from the server itself, in parts
  {
    const bare = { content: fres.content };
    const bp = await hostPage(fyHtml, bare, { width: 1000, height: 900 }, false, null, { dataset: ds, y: 'height', x: 'weight' });
    const drawn = await waitFor(bp.hp, () => { const w = document.getElementById('app').contentWindow; return !!(w.document && w.document.querySelector('.sl-report svg.sl-svg')); }, null, 20000);
    const fetched = await bp.hp.evaluate(() => window.__calls.filter((c) => c.name === 'fetch_result').map((c) => c.args));
    check('a result that arrives without its structured part is read from the server by the tile, which then draws', drawn && fetched.length >= 1 && fetched[0].tool === 'fit_y_by_x' && fetched[0].args.y === 'height' && fetched[0].part === 0, JSON.stringify(fetched).slice(0, 200));
    await bp.hp.close();
    let seedE = 9; const rndE = () => (seedE = (seedE * 1103515245 + 12345) % 2147483648) / 2147483648;
    const rowsE = [['sample', ...Array.from({ length: 300 }, (_, j) => 'GQ' + j)].join(',')]; for (let i = 0; i < 330; i++) rowsE.push(['S' + i, ...Array.from({ length: 300 }, () => (rndE() * 9).toFixed(3))].join(','));
    const le = await callTool('load_table', { content: rowsE.join(String.fromCharCode(10)), name: 'fetch parts check' }); const ea = { dataset: le.structuredContent.id, feature_pattern: 'GQ*' };
    const direct = await callTool('expression_qc', ea); let textE = '', partsE = 1, sizes = [];
    for (let i = 0; i < partsE; i++) { const p = await callTool('fetch_result', { tool: 'expression_qc', args: ea, part: i }); partsE = p.structuredContent.parts; textE += p.structuredContent.data; sizes.push(JSON.stringify(p).length); }
    check('a large result is held and comes back in parts of at most about 300 KB that join to the same result', partsE >= 2 && sizes.every((n) => n < 400000) && textE === JSON.stringify(direct.structuredContent), `${partsE} parts ${sizes.join(',')}`);
    const notTile = await callTool('fetch_result', { tool: 'load_table', args: {} });
    check('fetch_result serves tiles only', notTile.isError === true && /not a tile/.test(notTile.content[0].text));
  }
  // the frame's vertical scrollbar coming and going does not change the plot's size (it used to flip between two sizes): with no
  // scrollbar showing, the plot leaves room for one, so the width it gets is the same either way (the test browser hides scrollbars)
  for (const fw of [1000, 1100, 1200]) {
    const mid = await hostPage(fyHtml, fres, { width: fw, height: 1000 });
    await waitFor(mid.hp, () => { const w = document.getElementById('app').contentWindow; return !!(w.document && w.document.querySelector('.sl-report svg.sl-svg')); }, null, 8000);
    const m = await mid.fr().evaluate(() => new Promise((res) => setTimeout(() => { const v = document.querySelector('svg.sl-svg[data-scaled]'); if (!v) return res({ k: 0 }); const r = v.getBoundingClientRect(); res({ w: Math.round(r.width), k: +v.getAttribute('data-scaled'), room: Math.round(document.querySelector('.sl-report').getBoundingClientRect().right - r.left - r.width), bar: window.innerWidth - document.documentElement.clientWidth }); }, 1700)));
    await mid.hp.close();
    if (m.k > 1.08 && m.k < 1.58) { check('a plot sized between its drawn size and the largest leaves room for the frame scrollbar, so its size does not depend on it', m.bar === 0 && m.room >= 28 + 18 - 1 && m.room <= 28 + 18 + 2, JSON.stringify({ fw, ...m })); break; }
    if (fw === 1200) check('a frame width where the plot is sized between its drawn size and the largest was found', false, JSON.stringify(m));
  }
  // a box drawn over the enlarged plot selects the points under it
  const sel = await wide.fr().evaluate(async () => {
    const v = document.querySelector('svg.sl-interactive'); const pts = [...v.querySelectorAll('[data-i]')]; const r = v.getBoundingClientRect();
    const b = pts.map((p) => p.getBoundingClientRect()); const x0 = Math.min(...b.map((q) => q.left)) - 4, x1 = Math.max(...b.map((q) => q.right)) + 4, y0 = Math.min(...b.map((q) => q.top)) - 4, y1 = Math.max(...b.map((q) => q.bottom)) + 4;
    return { n: pts.length, x0, y0, x1, y1, inside: x0 >= r.left && x1 <= r.right };
  });
  const wfb = await wide.hp.evaluate(() => { const r = document.getElementById('app').getBoundingClientRect(); return { x: r.left, y: r.top }; });
  await wide.fr().evaluate(() => { const b = [...document.querySelectorAll('.sl-btn, button')].find((e) => /^\s*Box\s*$/.test(e.textContent)); if (b) b.click(); });
  await wide.hp.mouse.move(wfb.x + sel.x0, wfb.y + sel.y0); await wide.hp.mouse.down(); await wide.hp.mouse.move(wfb.x + sel.x1, wfb.y + sel.y1, { steps: 8 }); await wide.hp.mouse.up(); await wide.hp.waitForTimeout(200);
  const nSel = await wide.fr().evaluate(() => window.StemleafKit.select.size());
  check('a box dragged around every point of the enlarged plot selects all of them', sel.inside && nSel === sel.n && sel.n > 10, nSel + ' of ' + sel.n);
  check('no errors in the wide frame', wide.errors.length === 0, wide.errors.join(' | '));
  await wide.hp.close();
  // ------------------------------------------------------------------ the wheel zooms a plot only after a click on it; a scroll that passes over scrolls the page
  {
    const wz = await hostPage(fyHtml, fres, { width: 900, height: 1000 });
    await waitFor(wz.hp, () => { const w = document.getElementById('app').contentWindow; return !!(w.document && w.document.querySelector('svg.sl-interactive [data-i]')); });
    const zf = wz.fr();
    // the plot is fitted to the frame on timers up to 1.5 s after it is drawn: measure only once its size has stopped changing
    for (let last = '', same = 0, i = 0; i < 30 && same < 5; i++) { const sp = await zf.evaluate(() => { const v = document.querySelector('svg.sl-interactive'); const r = v.getBoundingClientRect(); return Math.round(r.width) + 'x' + Math.round(r.left); }); same = sp === last ? same + 1 : 0; last = sp; await wz.hp.waitForTimeout(400); }
    const ctr = await zf.evaluate(() => { const b = [...document.querySelectorAll('svg.sl-interactive [data-i]')].map((p) => p.getBoundingClientRect()); const x0 = Math.min(...b.map((q) => q.left)), x1 = Math.max(...b.map((q) => q.right)), y0 = Math.min(...b.map((q) => q.top)), y1 = Math.max(...b.map((q) => q.bottom)); return { x: (x0 + x1) / 2, y: (y0 + y1) / 2 }; });
    const off = await wz.hp.evaluate(() => { const r = document.getElementById('app').getBoundingClientRect(); return { x: r.left, y: r.top }; });
    const spread = () => zf.evaluate(() => { const b = [...document.querySelectorAll('svg.sl-interactive [data-i]')].map((p) => p.getBoundingClientRect()); return Math.round(Math.max(...b.map((q) => q.right)) - Math.min(...b.map((q) => q.left))); });
    // what the frame does with a wheel event: prevented (the plot took it) or left to the page
    const wheel = (opt) => zf.evaluate(([x, y, o]) => { const el = document.elementFromPoint(x, y); const ev = new WheelEvent('wheel', Object.assign({ bubbles: true, cancelable: true, clientX: x, clientY: y, deltaY: -100 }, o)); el.dispatchEvent(ev); return ev.defaultPrevented; }, [ctr.x, ctr.y, opt || {}]);
    const s0 = await spread();
    await wz.hp.mouse.move(off.x + ctr.x, off.y + ctr.y);
    const took1 = await wheel(); await wz.hp.waitForTimeout(120); const s1 = await spread();
    check('a wheel scroll over a plot that has not been clicked is left to the page and the plot does not change', took1 === false && s1 === s0, took1 + ' ' + s0 + ' -> ' + s1);
    await wz.hp.mouse.down(); await wz.hp.mouse.up(); await wz.hp.waitForTimeout(80);
    const armed = await zf.evaluate(() => window.StemleafKit.wheelZoom.armed && document.documentElement.classList.contains('sl-wheel-armed'));
    const took2 = await wheel(); await wz.hp.waitForTimeout(150); const s2 = await spread();
    check('after a click on the plot the wheel zooms it (points spread apart) and the page does not scroll', armed && took2 === true && s2 > s1 * 1.08, took2 + ' ' + s1 + ' -> ' + s2);
    // many small touchpad events add up to about one notch, not one step each
    for (let i = 0; i < 10; i++) await wheel({ deltaY: -10 }); await wz.hp.waitForTimeout(150); const s3 = await spread();
    check('ten small touchpad events zoom about as far as one wheel notch', s3 / s2 > 1.08 && s3 / s2 < 1.25, (s3 / s2).toFixed(3));
    await wz.hp.mouse.move(off.x + 5, off.y + 5, { steps: 4 }); await wz.hp.mouse.move(off.x + ctr.x, off.y + ctr.y, { steps: 4 }); await wz.hp.waitForTimeout(80);
    const took3 = await wheel(); await wz.hp.waitForTimeout(120); const s4 = await spread();
    check('once the pointer has left the plot the wheel scrolls the page again', took3 === false && s4 === s3 && !(await zf.evaluate(() => window.StemleafKit.wheelZoom.armed)), took3 + ' ' + s3 + ' -> ' + s4);
    const took4 = await wheel({ ctrlKey: true, deltaY: -8 }); await wz.hp.waitForTimeout(150); const s5 = await spread();
    check('a pinch (Ctrl + wheel) zooms without a click', took4 === true && s5 > s4, took4 + ' ' + s4 + ' -> ' + s5);
    check('no errors while testing the wheel', wz.errors.length === 0, wz.errors.join(' | '));
    await wz.hp.close();
  }

  // ------------------------------------------------------------------ Ask Claude sends a picture of the plot to a host that takes pictures, text alone to one that does not
  const isPng = (b) => !!b && b.type === 'image' && b.mimeType === 'image/png' && typeof b.data === 'string' && b.data.startsWith('iVBORw0KGgo') && b.data.length > 4000;
  const pich = await hostPage(fyHtml, fres, { width: 900, height: 1000 }, true);
  await waitFor(pich.hp, () => { const w = document.getElementById('app').contentWindow; return !!(w.document && w.document.querySelector('.sl-ask') && w.document.querySelector('svg.sl-interactive')); });
  await pich.fr().evaluate(() => document.querySelector('.sl-ask').click());
  const sent = await waitFor(pich.hp, () => window.__msgs.length > 0, null, 10000);
  const pm = await pich.hp.evaluate(() => { const m = window.__msgs[0]; return m && m.content.map((c) => ({ type: c.type, mimeType: c.mimeType, data: c.data ? c.data.slice(0, 5000) : undefined, n: c.data ? c.data.length : (c.text || '').length })); });
  check('Ask Claude sends its text and a PNG of the plot when the host accepts pictures', sent && pm[0].type === 'text' && pm[0].n > 20 && pm.slice(1).length >= 1 && pm.slice(1).every(isPng), JSON.stringify(pm && pm.map((c) => c.type + ':' + c.n)));
  const dims = await pich.hp.evaluate(async () => { const b = window.__msgs[0].content.find((c) => c.type === 'image'); const im = new Image(); im.src = 'data:image/png;base64,' + b.data; await im.decode(); return { w: im.naturalWidth, h: im.naturalHeight }; });
  check('the picture decodes as an image of the plot at a readable size', dims.w >= 700 && dims.w <= 1100 && dims.h >= 400, JSON.stringify(dims));
  // a change of view puts the picture into the model context too
  await pich.fr().evaluate(() => window.StemleafKit.select.toggle([0, 1, 2], false));
  const noted = await waitFor(pich.hp, () => window.__notes.some((n) => (n.content || []).some((c) => c.type === 'image')), null, 8000);
  check('after the view changes, the context note carries the picture as well', noted);
  check('no errors while sending pictures', pich.errors.length === 0, pich.errors.join(' | '));
  await ph.hp.close();
  const th = await hostPage(fyHtml, fres, { width: 900, height: 1000 });
  await waitFor(th.hp, () => { const w = document.getElementById('app').contentWindow; return !!(w.document && w.document.querySelector('.sl-ask') && w.document.querySelector('svg.sl-interactive')); });
  await th.fr().evaluate(() => document.querySelector('.sl-ask').click());
  await waitFor(th.hp, () => window.__msgs.length > 0, null, 10000);
  const tm = await th.hp.evaluate(() => ({ m: window.__msgs[0].content.map((c) => c.type), n: window.__notes.flatMap((x) => (x.content || []).map((c) => c.type)) }));
  check('a host that takes text only gets text only', tm.m.join() === 'text' && !tm.n.includes('image'), JSON.stringify(tm));
  // ... and the text names a picture held on the server, which view_picture returns as an image
  const tText = await th.hp.evaluate(() => window.__msgs[0].content[0].text); const pid = (/Stemleaf: call view_picture with id "(p\d+)"/.exec(tText) || [])[1];
  const kept = await th.hp.evaluate(() => window.__calls.filter((c) => c.name === 'keep_picture').length);
  const seen = pid ? await callTool('view_picture', { id: pid }) : null;
  check('the text-only message names a picture the tile handed to the server, and view_picture returns it as a PNG', !!pid && kept >= 1 && !!seen && !seen.isError && seen.content.filter((c) => c.type === 'image').length === kept && seen.content.filter((c) => c.type === 'image').every(isPng), tText.slice(-90) + ' ' + kept + ' ' + JSON.stringify(seen && seen.content.map((c) => c.type + ':' + (c.text || '').slice(0, 80))));
  const gone = await callTool('view_picture', { id: 'p99999' }); const notPng = await callTool('keep_picture', { image: 'A'.repeat(200) });
  check('view_picture says so for an id that is not held, and keep_picture refuses what is not a PNG', gone.isError === true && /click/.test(gone.content[0].text) && notPng.isError === true, gone.content[0].text);
  await th.hp.close();

  const slim = await hostPage(fyHtml, fres, { width: 520, height: 1000 });
  await waitFor(slim.hp, () => { const w = document.getElementById('app').contentWindow; return !!(w.document && w.document.querySelector('svg.sl-svg')); }); await slim.hp.waitForTimeout(400);
  const ps = await plotW(slim);
  check('in a narrow frame the plot is not enlarged', ps.k == null && ps.w <= ps.vb + 1, JSON.stringify(ps));

  // ------------------------------------------------------------------ oneway: significance brackets over the plot and the table under the axis
  {
    const ms = (await callTool('load_sample_table', { sample: 'measures' })).structuredContent.id;
    const oargs = { dataset: ms, y: 'score', x: 'group', options: ['brackets', 'axis_table'] };
    const ores = await callTool('fit_y_by_x', oargs); const osc = ores.structuredContent;
    check('asking for brackets alone brings the Tukey comparison they are drawn from', !ores.isError && Array.isArray(osc.tukey?.pairs) && osc.tukey.pairs.length === 3, JSON.stringify(Object.keys(osc || {})).slice(0, 200));
    const oh = await hostPage(fyHtml, ores, { width: 900, height: 1200 }, false, null, oargs);
    await waitFor(oh.hp, () => { const w = document.getElementById('app').contentWindow; return !!(w.document && w.document.querySelector('svg.fy-plot .fy-axtab')); });
    const o = await oh.fr().evaluate(() => { const svg = document.querySelector('svg.fy-plot'); const fr = svg.querySelector('.fy-frame').getBBox(); const B = [...svg.querySelectorAll('.fy-bracket')].map((p) => { const b = p.getBBox(); return { pair: p.getAttribute('data-pair'), x1: b.x, x2: b.x + b.width, y: b.y, bottom: b.y + b.height, tip: p.querySelector('title').textContent }; });
      const cell = (k) => [...svg.querySelectorAll('.fy-axtab[data-axtab="' + k + '"]')].map((t) => t.textContent); const tb = [...svg.querySelectorAll('.fy-axtab')].map((t) => t.getBBox());
      return { B, stars: [...svg.querySelectorAll('.fy-stars')].map((t) => t.textContent), frameTop: fr.y, frameBottom: fr.y + fr.height, n: cell('n'), mean: cell('mean'), sd: cell('sd'), tabTop: Math.min(...tb.map((b) => b.y)), tabBottom: Math.max(...tb.map((b) => b.y + b.height)), vbH: svg.viewBox.baseVal.height, note: document.querySelector('[data-brackets-note]')?.textContent || '', xl: svg.querySelector('.sl-axis-label').getBBox().y }; });
    const sigPairs = osc.tukey.pairs.filter((p) => p.p_value < 0.05);
    check('one bracket per pair that differs by Tukey HSD, each with stars and a tooltip giving its p-value', o.B.length === sigPairs.length && o.B.length >= 1 && o.stars.length === o.B.length && o.stars.every((t) => /^\*{1,3}$/.test(t)) && o.B.every((b) => /Tukey HSD/.test(b.tip) && /p /.test(b.tip)), JSON.stringify({ n: o.B.length, sig: sigPairs.length, stars: o.stars }));
    check('the brackets sit above the plot frame and inside the figure', o.B.every((b) => b.bottom <= o.frameTop && b.y >= 0), JSON.stringify(o.B.map((b) => [b.y, b.bottom])) + ' frame ' + o.frameTop);
    const overlap = o.B.some((a, i) => o.B.some((b, j) => j > i && Math.abs(a.y - b.y) < 1 && a.x1 < b.x2 && b.x1 < a.x2));
    check('no two brackets on the same row overlap', !overlap, JSON.stringify(o.B.map((b) => [b.pair, Math.round(b.x1), Math.round(b.x2), Math.round(b.y)])));
    const G = osc.groups; const sdOf = (v) => { const m = v.reduce((a, b) => a + b, 0) / v.length; return Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / (v.length - 1)); };
    check('the table under the axis gives n, mean and SD for each level, matching the result', o.n.join() === G.map((g) => String(g.n)).join() && o.mean.every((t, i) => Math.abs(Number(t) - G[i].mean) <= Math.abs(G[i].mean) * 1e-3) && o.sd.every((t, i) => Math.abs(Number(t) - sdOf(G[i].values.map(Number))) <= sdOf(G[i].values.map(Number)) * 1e-2), JSON.stringify({ n: o.n, mean: o.mean, sd: o.sd }));
    check('the table sits below the frame, above the axis title and inside the figure', o.tabTop >= o.frameBottom && o.tabBottom <= o.xl + 2 && o.tabBottom <= o.vbH, JSON.stringify({ tabTop: o.tabTop, tabBottom: o.tabBottom, frameBottom: o.frameBottom, xl: o.xl, vbH: o.vbH }));
    check('a note under the plot says what the brackets and stars mean', /Tukey HSD/.test(o.note) && /\*\*\* p < 0\.001/.test(o.note), o.note);
    await shot(oh.hp, 'oneway-brackets.png');
    check('no errors while drawing brackets and the table', oh.errors.length === 0, oh.errors.join(' | '));
    await oh.hp.close();
  }
  await slim.hp.close();

  // ------------------------------------------------------------------ options menus and their submenus stay inside the frame
  const vdoc = await callTool('variability', { dataset: ds, html: true, y: 'height', x: ['sex'] });
  const vfile = join(dir, 'var.html'); writeFileSync(vfile, vdoc.content[0].text);
  const vp = await browser.newPage({ viewport: { width: 760, height: 700 } }); const vErr = []; vp.on('pageerror', (e) => vErr.push(String(e.message || e)));
  await vp.goto(pathToFileURL(vfile).href);
  await waitFor(vp, () => !!document.querySelector('.vr-has-menu .vr-rt'), null, 20000);
  await vp.click('.vr-has-menu .vr-rt');
  const subRows = await vp.locator('.vr-menu:not(.vr-submenu) > .vr-mi:has(> .vr-submenu)').count();
  const outside = [];
  for (let i = 0; i < subRows; i++) {
    await vp.locator('.vr-menu:not(.vr-submenu) > .vr-mi:has(> .vr-submenu)').nth(i).hover(); await vp.waitForTimeout(120);
    const bad = await vp.evaluate(() => { const w = document.documentElement.clientWidth, hh = document.documentElement.clientHeight; return [...document.querySelectorAll('.vr-menu')].map((m) => m.getBoundingClientRect()).filter((r) => r.width > 0 && (r.right > w + 0.5 || r.left < -0.5 || r.bottom > hh + 0.5)).map((r) => Math.round(r.left) + '..' + Math.round(r.right) + ' of ' + w); });
    outside.push(...bad);
    if (SHOTS && i === 0) await vp.screenshot({ path: join(SHOTS, 'menu-fit.png') });
  }
  check('the options menu of a report and each of its submenus stay inside the frame (a submenu with no room on the right opens to the left)', subRows >= 1 && outside.length === 0 && !vErr.length, subRows + ' submenus; outside: ' + outside.join(', ') + ' ' + vErr.join(' | '));
  await vp.close();

  // ------------------------------------------------------------------ report chrome from kit-x-icons.js
  const rdoc = await callTool('fit_y_by_x', { dataset: ds, html: true, y: 'weight', x: 'height' });
  const rfile = join(dir, 'fit.html'); writeFileSync(rfile, rdoc.content[0].text);
  const rp = await browser.newPage({ viewport: { width: 1000, height: 900 } }); const rErr = []; rp.on('pageerror', (e) => rErr.push(String(e.message || e)));
  await rp.goto(pathToFileURL(rfile).href);
  // the axis settings dialog (mounted on <body>) carries the kit's text style and bordered fields
  await waitFor(rp, () => !!document.querySelector('.sl-axis text'), null, 20000);
  const ax = await rp.evaluate(() => { const K = window.StemleafKit; const t = document.querySelector('svg .sl-axis text'); if (!t) return null; t.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, clientX: t.getBoundingClientRect().left + 2, clientY: t.getBoundingClientRect().top + 2 }));
    const d = document.querySelector('.sl-axis-dialog'); if (!d) return { open: false }; const inp = d.querySelector('.sl-dialog-row input'); const cs = getComputedStyle(inp);
    return { open: true, font: getComputedStyle(d).fontFamily, radius: parseFloat(cs.borderTopLeftRadius), h: inp.getBoundingClientRect().height }; });
  check('the axis settings dialog uses the kit font and rounded, bordered fields', !!ax && ax.open && !/Times|serif/i.test(ax.font.replace(/sans-serif/gi, '')) && ax.radius >= 4 && ax.h >= 26, JSON.stringify(ax));
  if (SHOTS && ax && ax.open) await rp.screenshot({ path: join(SHOTS, 'axis-dialog.png') });
  await rp.evaluate(() => { const b = document.querySelector('.sl-dialog-backdrop'); if (b) b.remove(); });
  // dragging an end of an axis zooms (that end moves, the other stays); dragging the middle slides it
  const yAxis = await rp.evaluate(() => { const svg = document.querySelector('svg.sl-interactive'); const r = svg.getBoundingClientRect(); const ticks = [...svg.querySelectorAll('.sl-axis text')].map((t) => ({ v: Number(t.textContent), b: t.getBoundingClientRect() })).filter((t) => Number.isFinite(t.v) && t.b.left < r.left + 70);
    ticks.sort((p, q) => p.b.top - q.b.top); return { x: ticks[0].b.left + ticks[0].b.width / 2, top: ticks[0].b.top + 4, bottom: ticks[ticks.length - 1].b.bottom - 4, n: ticks.length }; });
  const domY = () => rp.evaluate(() => { const d = window.__tileDebug; const ax = (d.axes && d.axes()) || null; const svg = document.querySelector('svg.sl-interactive'); const r = svg.getBoundingClientRect(); const t = [...svg.querySelectorAll('.sl-axis text')].map((e) => ({ v: Number(e.textContent), b: e.getBoundingClientRect() })).filter((e) => Number.isFinite(e.v) && e.b.left < r.left + 70 && e.b.height > 0); const vs = t.map((e) => e.v); return ax || [Math.min(...vs), Math.max(...vs)]; });
  const d0 = await domY();
  await rp.mouse.move(yAxis.x, yAxis.top); await rp.mouse.down(); await rp.mouse.move(yAxis.x, yAxis.top + 60, { steps: 5 }); await rp.mouse.up(); await rp.waitForTimeout(150);
  const d1 = await domY();
  check('dragging the top end of the Y axis downward raises the maximum shown (zooms out at that end) while the low end stays', d1[1] > d0[1] && Math.abs(d1[0] - d0[0]) <= Math.abs(d0[1] - d0[0]) * 0.12, JSON.stringify(d0) + ' -> ' + JSON.stringify(d1));

  await waitFor(rp, () => !!document.querySelector('.sl-title-icon svg') && !!document.querySelector('.sl-seg'), null, 20000);
  const chrome = await rp.evaluate(() => ({ titleIcon: document.querySelector('.sl-title-icon svg')?.getAttribute('data-icon'), nTitleIcons: document.querySelectorAll('.sl-title-icon').length,
    seg: [...document.querySelectorAll('.sl-seg .sl-tool')].map((b) => ({ t: b.textContent.trim(), svg: !!b.querySelector('svg'), pressed: b.getAttribute('aria-pressed') })),
    ask: !!document.querySelector('.sl-ask svg'), askBg: getComputedStyle(document.querySelector('.sl-ask') || document.body).backgroundColor }));
  check('a saved report shows its analysis icon beside the top title, once', chrome.titleIcon === 'fit_y_by_x' && chrome.nTitleIcons === 1, JSON.stringify(chrome));
  check('the selection tools are one group with icons and pressed states; the Ask button is the primary action', chrome.seg.length === 3 && chrome.seg.every((s) => s.svg) && chrome.seg.filter((s) => s.pressed === 'true').length === 1 && chrome.ask && chrome.askBg === 'rgb(47, 97, 137)', JSON.stringify(chrome.seg));
  await rp.click('.sl-seg .sl-tool:nth-child(2)');
  check('choosing a selection tool moves the pressed state', (await rp.evaluate(() => [...document.querySelectorAll('.sl-seg .sl-tool')].map((b) => b.getAttribute('aria-pressed')).join(','))) === 'false,true,false');
  if (SHOTS) await rp.screenshot({ path: join(SHOTS, 'report-toolbar.png'), clip: { x: 0, y: 0, width: 1000, height: 420 } });
  const analyze = await rp.evaluate(() => { const b = document.querySelector('.sl-analyze-btn'); if (b) b.click(); return !!b; });
  const menuIcons = await rp.evaluate(() => document.querySelectorAll('.sl-pop .sl-pop-item svg.sl-icon').length);
  check('the Analyses menu shows an icon beside each analysis', !!analyze && menuIcons >= 25, `${menuIcons} icons`);
  if (SHOTS) await rp.screenshot({ path: join(SHOTS, 'report-menu.png'), clip: { x: 0, y: 0, width: 1000, height: 600 } });
  check('no errors in the saved report', rErr.length === 0, rErr.join(' | '));
  await rp.close();
} catch (e) {
  if (!/playwright missing/.test(e.message)) check('home check ran to the end', false, e.message);
} finally {
  if (browser) await browser.close();
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* leave it */ }
}
console.log(failures ? `\n${failures} check(s) failed.` : '\nAll home checks passed.');
process.exit(failures ? 1 : 0);
