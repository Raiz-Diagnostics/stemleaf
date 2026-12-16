// Browser check of the journal tool: a three-section journal opens in headless Chromium, each frame renders a
// .sl-report with content, a Data Filter change inside one frame recomputes there (no server), and the frames
// size themselves. Also checks a hostile title and narrative, and the size of a one, three and six section document.
//   node check-x-journal.mjs                    -> http://127.0.0.1:3030/mcp
//   node check-x-journal.mjs http://127.0.0.1:3109/mcp
//   JOURNAL_SHOT=/path/file.png                 also saves a full-page screenshot
// Needs playwright (see check-standalone.mjs for how it is found); without it the check exits non-zero.
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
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

const dir = mkdtempSync(join(tmpdir(), 'stemleaf-journal-'));
let browser = null;
try {
  if (!playwright) { check('playwright is available', false, 'npm i -g playwright, or set PLAYWRIGHT_MODULE=<dir>'); throw new Error('playwright missing'); }
  browser = await launchBrowser(playwright);
  const csv = readFileSync(join(here, 'testdata', 'class_demo.csv'), 'utf8');
  const loaded = await callTool('load_table', { content: csv, name: 'class_demo' });
  const ds = loaded.structuredContent?.id;
  check('load_table loads testdata/class_demo.csv', !!ds);

  const hostile = '</script><img src=x onerror="window.__pwned=1"><!-- <script>window.__pwned=2</script>';
  const three = [
    { heading: 'Heights', text: `Heights of the 48 students. **Bold**, *italic*, \`code\`. ${hostile}`, tool: 'distribution', dataset: ds, arguments: { columns: ['height', 'sex'] } },
    { heading: 'Weight against height', text: '- one line\n- another line', tool: 'fit_y_by_x', arguments: { y: 'weight', x: 'height' } },
    { heading: 'Height and weight, paired', tool: 'matched_pairs', arguments: { y1: 'height', y2: 'weight' } },
  ];
  const doc3 = await callTool('journal', { title: `Student findings ${hostile}`, author: `Alex ${hostile}`, sections: three });
  const html3 = doc3.content?.[0]?.text ?? '';
  check('journal returns a three-section document', !doc3.isError && doc3.structuredContent?.sections?.length === 3 && doc3.structuredContent.sections.every((s) => s.ok), `${(html3.length / 1024).toFixed(0)} KB`);

  // Document sizes for one, three and six sections.
  const kb = (r) => ((r.content?.[0]?.text ?? '').length / 1024).toFixed(0);
  const one = await callTool('journal', { title: 'One', sections: three.slice(0, 1) });
  const six = await callTool('journal', { title: 'Six', sections: [...three, ...three].map((s) => ({ ...s })) });
  console.log(`INFO  document size: one section ${kb(one)} KB, three sections ${kb(doc3)} KB, six sections ${kb(six)} KB`);
  check('six sections stay well under the sum of six single documents (the kit is shared)', (six.content?.[0]?.text ?? '').length < 3 * (one.content?.[0]?.text ?? '').length, `${kb(six)} KB`);

  const file = join(dir, 'journal.html');
  writeFileSync(file, html3);
  const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e.message || e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(pathToFileURL(file).href);
  const frameSel = (i) => `#frame-${i} iframe`;
  let drawn = false;
  try {
    await page.waitForFunction(() => [0, 1, 2].every((i) => {
      const fr = document.querySelector(`#frame-${i} iframe`);
      const rep = fr && fr.contentDocument && fr.contentDocument.querySelector('.sl-report');
      return !!rep && rep.children.length > 0 && rep.textContent.trim().length > 40;
    }), null, { timeout: 45000 });
    drawn = true;
  } catch { drawn = false; }
  check('all three frames render a .sl-report with content', drawn, errors.length ? errors.join(' | ').slice(0, 200) : '');
  check('no page or console errors in the shell or the frames', errors.length === 0, errors.join(' | ').slice(0, 300));
  check('hostile title, author and narrative did not run or create elements', await page.evaluate(() => !window.__pwned && !document.querySelector('main img') && document.title.startsWith('Student findings </script>') && document.querySelector('h1').textContent.includes('<img src=x')));
  check('the page has three iframes and one table of contents entry per section', await page.evaluate(() => document.querySelectorAll('iframe.jr-frame').length === 3 && document.querySelectorAll('nav li').length === 3));
  check('the provenance block lists the table with its SHA-256', await page.evaluate(() => /[0-9a-f]{64}/.test(document.querySelector('.jr-prov')?.textContent || '')));

  const heights = await page.evaluate(() => [0, 1, 2].map((i) => Math.round(document.querySelector(`#frame-${i} iframe`).getBoundingClientRect().height)));
  check('frames sized themselves to their content (not all the default 640 px)', heights.every((h) => h > 150) && heights.some((h) => h !== 640), heights.join(', '));
  // Kit add-ons (the Glossary node, export buttons) add content shortly after the first draw; frames then report a new
  // height. Give that a moment before measuring.
  await page.waitForTimeout(3000);
  const inner = await page.evaluate(() => [0, 1, 2].map((i) => { const d = document.querySelector(`#frame-${i} iframe`).contentDocument; return d.documentElement.scrollHeight - d.documentElement.clientHeight; }));
  check('no frame needs an inner scroll bar', inner.every((x) => x <= 4), inner.join(', '));

  // A filter change inside the first frame recomputes there, using the embedded table and the tool (no server, no host).
  const f0 = page.frameLocator(frameSel(0));
  const note = () => page.evaluate(() => document.querySelector('#frame-0 iframe').contentDocument.body.innerText);
  const before = await note();
  check('the first frame starts with all 48 rows', /(^|[^0-9])48 of 48 rows/.test(before));
  const pick = f0.locator('.sl-filter select').first();
  await pick.waitFor({ timeout: 10000 });
  await pick.selectOption('sex');
  const level = f0.locator('.sl-filter-level input').first();
  await level.waitFor({ timeout: 10000 });
  await level.uncheck();
  let recomputed = false;
  try { await page.waitForFunction(() => /(?<![0-9])(?!48 )[1-3]?[0-9] of 48 rows/.test(document.querySelector('#frame-0 iframe').contentDocument.body.innerText), null, { timeout: 15000 }); recomputed = true; } catch { recomputed = false; }
  const after = await note();
  const kept = (after.match(/(?<![0-9])((?!48 )[1-3]?[0-9]) of 48 rows/) || [])[1];
  check('unchecking a sex level inside one frame recomputes inside that frame', recomputed && Number(kept) > 0 && Number(kept) < 48, `${kept} of 48 rows`);
  const others = await page.evaluate(() => [1, 2].every((i) => !/(?<![0-9])(?!48 )[1-3]?[0-9] of 48 rows/.test(document.querySelector(`#frame-${i} iframe`).contentDocument.body.innerText)));
  check("the other frames are untouched by that filter", others, await page.evaluate(() => [1, 2].map((i) => (document.querySelector(`#frame-${i} iframe`).contentDocument.body.innerText.match(/.{12}of 48 rows/) || [""])[0]).join(" / ")));
  if (process.env.JOURNAL_SHOT) { await level.check(); await page.waitForTimeout(800); await page.screenshot({ path: process.env.JOURNAL_SHOT, fullPage: true }); console.log(`INFO  screenshot saved to ${process.env.JOURNAL_SHOT}`); }
  await page.close();

  // Print layout: each section starts a new page.
  const pp = await browser.newPage({ viewport: { width: 1100, height: 900 } });
  await pp.goto(pathToFileURL(file).href);
  await pp.emulateMedia({ media: 'print' });
  check('print style puts every section on a new page', await pp.evaluate(() => [...document.querySelectorAll('.jr-sec')].every((s) => getComputedStyle(s).breakBefore === 'page')));
  await pp.close();
} catch (e) {
  if (e.message !== 'playwright missing') check(`journal check against ${url}`, false, e.message);
} finally {
  if (browser) await browser.close();
  rmSync(dir, { recursive: true, force: true });
}
console.log(failures === 0 ? '\nAll journal checks passed.' : `\n${failures} journal check(s) failed.`);
process.exitCode = failures === 0 ? 0 : 1;
