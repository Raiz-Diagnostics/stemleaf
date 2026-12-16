// Check of the icon set (ui/kit-x-icons.js), run in Node with no browser: every analysis in the catalogue (ui/kit-platforms.js
// and every ui/kit-platforms-<name>.js) and every tile in tools/ has an icon, each icon is well-formed SVG on the 32 unit grid,
// draws with 2 unit strokes, uses only the Stemleaf palette, is hidden from screen readers by default and named when labeled,
// and the mono variant uses currentColor only.
//   node check-x-icons.mjs        (a server URL argument is accepted and ignored)
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const here = dirname(fileURLToPath(import.meta.url));
const ui = join(here, 'ui');
let failures = 0;
function check(label, ok, detail = '') { console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? '  (' + String(detail).slice(0, 300) + ')' : ''}`); if (!ok) failures++; }

// The catalogue and the icons, loaded the way a frame loads them (one window object, the add-ons after the catalogue).
const sandbox = { StemleafKit: {} };
sandbox.window = sandbox; // the add-ons name StemleafPlatforms both bare and through window
vm.createContext(sandbox);
const win = sandbox;
const run = (f) => vm.runInContext(readFileSync(join(ui, f), 'utf8'), sandbox, { filename: f });
run('kit-platforms.js');
for (const f of readdirSync(ui).filter((x) => /^kit-platforms-.*\.js$/.test(x)).sort()) run(f);
run('kit-x-icons.js');
const P = win.StemleafPlatforms, I = win.StemleafKit.icons;
check('kit-x-icons.js loads without a DOM and exposes StemleafKit.icons', !!I && typeof I.get === 'function');

const tools = P.PLATFORMS.map((p) => p.tool);
const tiles = readdirSync(join(here, 'tools')).filter((f) => f.endsWith('.mjs')).map((f) => f.replace(/\.mjs$/, '')).filter((t) => t !== 'stemleaf');
check('every analysis in the catalogue has an icon', tools.length >= 33 && tools.every((t) => I.has(t)), tools.filter((t) => !I.has(t)).join(', ') || `${tools.length} analyses`);
check('every tile in tools/ has an icon', tiles.every((t) => I.has(t)), tiles.filter((t) => !I.has(t)).join(', '));
const ACTIONS = ['load', 'export', 'filter', 'exclude', 'hide', 'subset', 'stack', 'split', 'join', 'sort', 'journal', 'ask'];
check('the action icons exist (load, export, filter, exclude, hide, subset, stack, split, join, sort, journal, ask)', ACTIONS.every((a) => I.has(a)), ACTIONS.filter((a) => !I.has(a)).join(', '));
check('an unknown id returns no markup', I.get('no_such_icon') === '');

/** A small XML well-formedness test: tags balance, attributes are quoted, only SVG elements appear. */
function parse(svg) {
  const stack = []; const names = new Set(); const re = /<(\/?)([a-zA-Z]+)((?:\s+[a-zA-Z][a-zA-Z0-9:-]*="[^"<]*")*)\s*(\/?)>/y; let i = 0;
  while (i < svg.length) {
    if (svg[i] !== '<') { const j = svg.indexOf('<', i); if (j < 0) return { ok: false, why: 'text after the root' }; if (svg.slice(i, j).includes('>')) return { ok: false, why: 'stray >' }; i = j; continue; }
    re.lastIndex = i; const m = re.exec(svg); if (!m) return { ok: false, why: 'bad tag at ' + i + ': ' + svg.slice(i, i + 40) };
    const [all, close, name, , self] = m; names.add(name);
    if (close) { if (stack.pop() !== name) return { ok: false, why: 'unbalanced ' + name }; } else if (!self) stack.push(name);
    i += all.length; if (!stack.length && i < svg.length) return { ok: false, why: 'content after the root' };
  }
  return { ok: stack.length === 0, why: stack.length ? 'unclosed ' + stack.join(',') : '', names };
}
const ALLOWED_EL = new Set(['svg', 'title', 'path', 'line', 'polyline', 'circle', 'ellipse', 'rect']);
const PALETTE = new Set(I.palette.map((c) => c.toLowerCase()));
const bad = { parse: [], el: [], color: [], stroke: [], box: [], aria: [], mono: [] };
for (const id of I.ids()) {
  const s = I.get(id, 20);
  const p = parse(s);
  if (!p.ok) { bad.parse.push(`${id}: ${p.why}`); continue; }
  for (const n of p.names) if (!ALLOWED_EL.has(n)) bad.el.push(`${id}: ${n}`);
  for (const [, c] of s.matchAll(/(?:fill|stroke)="([^"]+)"/g)) if (c !== 'none' && !PALETTE.has(c.toLowerCase())) bad.color.push(`${id}: ${c}`);
  for (const [, w] of s.matchAll(/stroke-width="([^"]+)"/g)) if (w !== '2') bad.stroke.push(`${id}: ${w}`);
  if (!/viewBox="0 0 32 32"/.test(s) || !/width="20" height="20"/.test(s)) bad.box.push(id);
  if (!/aria-hidden="true"/.test(s) || /role="img"/.test(s)) bad.aria.push(id);
  const l = I.get(id, 20, { label: 'A <b> & "c"' });
  if (!/role="img" aria-label="A &lt;b&gt; &amp; &quot;c&quot;"/.test(l) || /aria-hidden/.test(l) || !parse(l).ok) bad.aria.push(id + ' (labeled)');
  const m = I.get(id, 16, { mono: true });
  if (/#[0-9a-f]{6}/i.test(m) || !/currentColor/.test(m)) bad.mono.push(id);
}
check('every icon is well-formed SVG', bad.parse.length === 0, bad.parse.join(' | '));
check('icons use only basic SVG shapes', bad.el.length === 0, bad.el.join(' | '));
check('icons use only the palette colors (cyan, deep blue, slate, the two pale grays, vermillion, white)', bad.color.length === 0, bad.color.join(' | '));
check('every stroke is 2 units wide on the 32 unit grid', bad.stroke.length === 0 && bad.box.length === 0, [...bad.stroke, ...bad.box].join(' | '));
check('icons are aria-hidden by default and named (escaped) when labeled', bad.aria.length === 0, bad.aria.join(' | '));
check('the mono variant draws in currentColor only', bad.mono.length === 0, bad.mono.join(' | '));
const distinct = new Set(I.analyses.map((id) => I.get(id, 20).replace(/data-icon="[^"]+"/, '')));
check('no two analyses share a drawing', distinct.size === I.analyses.length, `${distinct.size} of ${I.analyses.length}`);

console.log(failures ? `\n${failures} check(s) failed.` : '\nAll icon checks passed.');
process.exit(failures ? 1 : 0);
