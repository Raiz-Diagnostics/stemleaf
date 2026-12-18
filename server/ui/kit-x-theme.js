/* Stemleaf kit add-on: plot color themes.
 * A theme recolors the data marks of every plot in a report: points, fit and reference lines, confidence bands, bars, flagged
 * points and the group colors. Text, tables, notices and the report chrome keep their colors. The choice belongs to the table:
 * it is kept with the row states (row_states { theme }), so every tile on the table agrees and a saved workspace keeps it.
 *
 * How it works. Tiles write their plot colors as fixed values in their own style rules and, for a few marks, as SVG attributes.
 * The first time a theme other than Default is chosen, this add-on rewrites those style rules in place so that each known
 * color reads a named role with the original color as its fallback, for example
 *     fill: #2f6189             becomes   fill: rgb(var(--sl-th-a, 47 97 137))
 *     fill: rgba(208,2,27,.12)  becomes   fill: rgb(var(--sl-th-b, 208 2 27) / var(--sl-th-ba, 0.12))
 * A theme is then one small style sheet that sets the roles and maps the same colors where they are written as attributes.
 * With the Default theme nothing is rewritten and no rule is added, so a report looks exactly as it did before this add-on.
 * Grayscale also turns every other hue in those rules (the greens and ambers a few tiles use) into the gray of the same
 * lightness. Plots drawn on a canvas (heat maps, the cluster color maps) are not themed.
 *
 * Roles: a = primary series (points, bars, secondary lines), l = fit, limit and reference lines, f = flagged marks,
 * v = the second line color (curves), b = confidence band fill with ba = its opacity, p0..p11 = the group colors.
 * Public surface: StemleafKit.theme = { names, labels, get(), set(name, { persist }), css(name) }. */
(function () {
  'use strict';
  const K = window.StemleafKit;
  if (!K || K.theme) return;

  const NAMES = ['default', 'classic', 'grayscale', 'pastel', 'bold'];
  const LABELS = { default: 'Default', classic: 'Classic', grayscale: 'Grayscale', pastel: 'Pastel', bold: 'Bold' };
  // The group colors of ui/kit.js (StemleafKit.palette), in order; a theme gives its own twelve.
  const GROUPS = ['#2f6189', '#00aeef', '#5c6471', '#e69f00', '#d55e00', '#009e73', '#cc79a7', '#7e57c2', '#a6761d', '#8fc33a', '#3b3b3b', '#9fd3ef'];
  const THEMES = {
    // black points and red lines, the classic look of statistics packages
    classic: { a: '#000000', l: '#d0021b', f: '#d0021b', v: '#d0021b', b: '#d0021b', ba: 0.12, bar: '#c9ced6', edge: '#3d434d', mean: '#1a7f37', sel: '#00aeef',
      p: ['#000000', '#d0021b', '#1f6fb2', '#2e8b57', '#e08a00', '#8e44ad', '#00a0a0', '#a6761d', '#cc79a7', '#7f8c8d', '#8fc33a', '#5c6471'] },
    // no hue: for print and for journals that ask for black and white
    grayscale: { gray: true, a: '#6e6e6e', l: '#000000', f: '#000000', v: '#3a3a3a', b: '#000000', ba: 0.1, bar: '#d4d4d4', edge: '#444444', mean: '#3a3a3a', sel: '#d55e00',
      p: ['#6e6e6e', '#000000', '#a8a8a8', '#3a3a3a', '#c8c8c8', '#555555', '#8c8c8c', '#1e1e1e', '#b8b8b8', '#7d7d7d', '#2c2c2c', '#dcdcdc'] },
    // soft colors for slides
    pastel: { a: '#6f97c4', l: '#e07a7a', f: '#d45f5f', v: '#eba064', b: '#e07a7a', ba: 0.18, bar: '#cfe3f3', edge: '#6f97c4', mean: '#5fb89c', sel: '#d0021b',
      p: ['#6f97c4', '#8fdcf8', '#aab0ba', '#f3d08a', '#eeb48a', '#85d1bb', '#e3b3cd', '#b9a8de', '#d3b98a', '#c8e08f', '#8a8f98', '#cfe3f3'] },
    // saturated colors that hold up on a projector
    bold: { a: '#0052cc', l: '#e6007e', f: '#e6007e', v: '#ff7a00', b: '#e6007e', ba: 0.14, bar: '#8fbaff', edge: '#0052cc', mean: '#00a676', sel: '#ffb000',
      p: ['#0052cc', '#e6007e', '#00a676', '#ff7a00', '#7a3fd1', '#00b8d9', '#c9a400', '#d62728', '#3b3b3b', '#8fc33a', '#a6761d', '#ff9ecb'] },
  };
  const tri = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const sp = (hex) => tri(hex).join(' ');
  const BLUE = '47,97,137', RED = '208,2,27', VERM = '213,94,0', ROSE = '212,73,88'; // ROSE: the pale fill of the density ellipse

  // ---------------------------------------------------------------- rewrite the tiles' own style rules to read the roles (once)
  const PROPS = ['fill', 'stroke', 'border-top-color', 'stop-color'];
  const SKIP = /notice|sl-xbtn|sl-theme|sl-sel\b|\.selected/; // warnings and the selection highlight are not data colors
  function parse(v) {
    v = String(v || '').trim();
    let m = /^rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)\s*(?:[,/]\s*([\d.]+%?))?\s*\)$/.exec(v);
    if (m) return { key: `${+m[1]},${+m[2]},${+m[3]}`, alpha: m[4] == null ? null : (/%$/.test(m[4]) ? parseFloat(m[4]) / 100 : +m[4]) };
    m = /^#([0-9a-f]{6})$/i.exec(v); if (m) return { key: tri('#' + m[1]).join(','), alpha: null };
    return null;
  }
  function roleOf(c, prop) {
    if (c.key === BLUE) return 'a';
    if (c.key === VERM) return 'v';
    if (c.key === RED) return c.alpha != null && c.alpha < 0.5 && prop === 'fill' ? 'b' : (prop === 'fill' ? 'f' : 'l');
    if (c.key === ROSE) return 'e';
    return null;
  }
  let rewritten = false; const others = []; // every other hue found in a plot rule, for the grayscale theme
  function rewrite() {
    if (rewritten) return; rewritten = true;
    const walk = (rules) => {
      for (const r of rules) {
        if (r.cssRules && !r.style) { try { walk(r.cssRules); } catch (_) { /* a sheet this frame may not read */ } continue; }
        if (!r.style || !r.selectorText || SKIP.test(r.selectorText)) continue;
        for (const p of PROPS) {
          const c = parse(r.style.getPropertyValue(p)); if (!c) continue;
          let role = roleOf(c, p);
          if (!role) { // not a role: keep the color, but let grayscale replace a hue with its gray
            const ch = c.key.split(',').map(Number); if ((p !== 'fill' && p !== 'stroke') || Math.max(...ch) - Math.min(...ch) < 24) continue;
            let i = others.indexOf(c.key); if (i < 0) { others.push(c.key); i = others.length - 1; } role = 'x' + i;
          }
          const base = role === 'e' ? `var(--sl-th-b, ${c.key.replace(/,/g, ' ')})` : `var(--sl-th-${role}, ${c.key.replace(/,/g, ' ')})`;
          const val = role === 'b' ? `rgb(${base} / var(--sl-th-ba, ${c.alpha}))` : (c.alpha == null ? `rgb(${base})` : `rgb(${base} / ${c.alpha})`);
          try { r.style.setProperty(p, val, r.style.getPropertyPriority(p)); } catch (_) { /* leave the rule as it was */ }
        }
      }
    };
    for (const sheet of document.styleSheets) { if (sheet.ownerNode && sheet.ownerNode.id === 'sl-theme-css') continue; try { walk(sheet.cssRules); } catch (_) { /* cross-origin sheet */ } }
  }

  // ---------------------------------------------------------------- the style sheet of one theme
  function css(name) {
    const t = THEMES[name]; if (!t) return '';
    const R = ':root.sl-th-on';
    const vars = `--sl-th-a:${sp(t.a)};--sl-th-l:${sp(t.l)};--sl-th-f:${sp(t.f)};--sl-th-v:${sp(t.v)};--sl-th-b:${sp(t.b)};--sl-th-ba:${t.ba};`
      + `--sl-pt:${t.a};--sl-blue:${t.a};--sl-red:${t.l};--sl-box-red:${t.l};--sl-band:rgba(${tri(t.b).join(',')},${t.ba});--sl-bar:${t.bar};--sl-bar-edge:${t.edge};--sl-green:${t.mean};`;
    let s = `${R},${R} .sl-report{${vars}}`;
    if (t.gray) s += `${R} .sl-report{${others.map((k, i) => { const [r, g, b] = k.split(',').map(Number); const y = Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b); return `--sl-th-x${i}:${y} ${y} ${y};`; }).join('')}}`;
    // the selection highlight keeps a color of its own (it reads --sl-red in ui/kit.css, which a theme changes)
    s += `${R} .sl-pt.sl-sel,${R} .sl-bar.sl-sel,${R} [data-i].sl-sel{fill:${t.sel}!important}`;
    s += `${R} .sl-report svg .sl-diamond polygon,${R} .sl-report svg .sl-diamond line{stroke:${t.mean}}`; // mean diamonds
    // colors written as attributes or inline styles inside a plot: the two line colors, then the group colors
    const P = `${R} .sl-report svg:not(.sl-icon):not(.sl-mark)`;
    const map = (hex, to) => {
      const rgb = `rgb(${tri(hex).join(', ')})`;
      s += `${P} [fill="${hex}" i]{fill:${to}}${P} [stroke="${hex}" i]{stroke:${to}}`
        + `${P} [style*="fill: ${rgb}"]{fill:${to}!important}${P} [style*="stroke: ${rgb}"]{stroke:${to}!important}`
        + `${R} .sl-report [style*="border-top-color: ${rgb}"]{border-top-color:${to}!important}${R} .sl-report [style*="background-color: ${rgb}"]:not(button):not(.sl-btn){background-color:${to}!important}`;
    };
    map('#d0021b', t.l);
    GROUPS.forEach((hex, i) => map(hex, t.p[i]));
    return s;
  }

  // ---------------------------------------------------------------- apply and keep
  let current = 'default';
  function apply(name) {
    if (!NAMES.includes(name)) name = 'default';
    current = name;
    let tag = document.getElementById('sl-theme-css');
    if (name === 'default') { if (tag) tag.textContent = ''; document.documentElement.classList.remove('sl-th-on'); }
    else {
      rewrite();
      if (!tag) { tag = document.createElement('style'); tag.id = 'sl-theme-css'; document.head.appendChild(tag); }
      tag.textContent = css(name); document.documentElement.classList.add('sl-th-on');
    }
    document.documentElement.setAttribute('data-sl-theme', name);
    for (const pick of document.querySelectorAll('select.sl-theme-pick')) if (pick.value !== name) pick.value = name;
  }
  /** Set the theme of this report; with persist (the default) it is also saved with the table so other tiles follow. */
  async function set(name, opts) {
    apply(name);
    const rows = K.rows; const persist = !opts || opts.persist !== false;
    if (rows && rows._states) rows._states.theme = current;
    if (persist && rows && rows._ctx && rows._dataset && typeof rows._ctx.callTool === 'function') {
      try { await rows._ctx.callTool('row_states', { dataset: rows._dataset, theme: current }); } catch (_) { /* the report keeps the theme; the table does not */ }
    }
    return current;
  }
  // every result carries the table's row states: follow the theme they name
  function hookRows() {
    const rows = K.rows; if (!rows || rows._themeHook || typeof rows.setStates !== 'function') return !!(rows && rows._themeHook);
    const orig = rows.setStates; rows._themeHook = true;
    rows.setStates = function (rs) { const out = orig.apply(this, arguments); try { if (rs && typeof rs.theme === 'string' && rs.theme !== current) apply(rs.theme); } catch (_) { /* keep drawing */ } return out; };
    if (rows._states && typeof rows._states.theme === 'string') apply(rows._states.theme);
    return true;
  }

  // ---------------------------------------------------------------- the menu: beside "Print / PDF" at the top of the report
  const STYLE = '.sl-theme-pick{position:absolute;top:0;right:96px;z-index:5;height:22px;margin:0;padding:0 4px;font:11.5px/1 var(--sl-font,system-ui,sans-serif);color:#111;'
    + 'background:#fff;border:1px solid var(--sl-ctl,#7d8591);border-radius:4px;opacity:0;transition:opacity .12s;cursor:pointer}'
    + '.sl-report:hover>.sl-theme-pick,.sl-theme-pick:focus,.sl-theme-pick:focus-visible{opacity:1}'
    + '@media (hover:none){.sl-theme-pick{opacity:1}}@media print{.sl-theme-pick{display:none!important}}';
  function install() {
    hookRows();
    const rep = document.querySelector('.sl-report'); if (!rep || rep.querySelector(':scope > select.sl-theme-pick')) return;
    if (!rep.querySelector('svg.sl-svg, svg.sl-interactive')) return; // a report with no plot has nothing to color
    if (!document.getElementById('sl-theme-style')) { const st = document.createElement('style'); st.id = 'sl-theme-style'; st.textContent = STYLE; document.head.appendChild(st); }
    const pick = document.createElement('select'); pick.className = 'sl-theme-pick'; pick.setAttribute('aria-label', 'Plot colors'); pick.title = 'Colors of points, lines, bands and groups in every plot of this table';
    for (const n of NAMES) { const o = document.createElement('option'); o.value = n; o.textContent = 'Colors: ' + LABELS[n]; pick.appendChild(o); }
    pick.value = current; pick.addEventListener('change', () => { set(pick.value); });
    if (getComputedStyle(rep).position === 'static') rep.style.position = 'relative';
    rep.appendChild(pick);
    const pr = rep.querySelector(':scope > .sl-xrep'); if (pr) pick.style.right = (pr.getBoundingClientRect().width + 12) + 'px';
  }

  K.theme = { names: NAMES.slice(), labels: LABELS, get: () => current, set, css };

  // The table's theme is applied as soon as a result arrives (hookRows), not when the menu is added, so a themed report
  // does not show the default colors first. The menu is added a fixed short time after a change to the page: a pass that is
  // already waiting is kept, so a page that keeps changing (plots being fitted, export buttons arriving) cannot put it off.
  hookRows();
  let timer = null;
  const schedule = (ms) => { if (timer) return; timer = setTimeout(() => { timer = null; try { install(); } catch (e) { if (window.console) console.error('plot theme', e); } }, ms); };
  function start() {
    hookRows(); schedule(120);
    try { new MutationObserver((muts) => { if (muts.some((m) => [...m.addedNodes].some((n) => n.nodeType === 1 && !(n.classList && n.classList.contains('sl-theme-pick'))))) schedule(250); }).observe(document.body || document.documentElement, { childList: true, subtree: true }); } catch (_) { /* no observer: the first pass still runs */ }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
