/* Stemleaf kit extension: phone and accessibility layer.
 * Uses only the public window.StemleafKit surface and the DOM; edits no tile and no core kit file. Adds
 * K.responsive = { enhance(root), plotName(svg), controlName(el) }.
 *
 * Layout and touch rules are scoped by media queries (narrow width or a coarse pointer), so a desktop-width frame with
 * a mouse looks exactly as before. What it does:
 *   - adds a viewport meta tag when the document has none (a phone that opens the file otherwise lays it out 980 px
 *     wide and shrinks it to 40 percent; frames inside a host ignore the tag, so nothing changes there);
 *   - narrow screens: tighter report padding, tables scroll sideways inside their own box (display:block, so no
 *     wrapper element and the export and glossary add-ons are untouched), plots shrink to the screen through their
 *     viewBox, dialogs, the launch panel and the Data Filter fit the screen;
 *   - coarse pointers: outline headers, buttons, fields, chips, menu items and check boxes get a 32 px hit area; text
 *     in the plain kit styles is never below 11 px;
 *   - plot text: when a plot is drawn smaller than its viewBox (or the pointer is coarse) its text is enlarged in user units so it
 *     reads at 11 px on the screen, by at most a factor of 2 (a plot labeled in 5 px type stays small rather than collide);
 *     the original size is kept in data-xr-fs, and figure export writes that size, so a saved figure is unchanged;
 *   - accessible names: every plot (svg of at least 120 x 80) gets a name from its outline title and axis labels,
 *     unlabeled form controls and nameless buttons get one from the text next to them, scrolling tables become
 *     focusable regions with a name;
 *   - keyboard: elements that act on a click (chips, list items, menu items, tabs, sortable headers) can be reached
 *     with Tab and operated with Enter or Space, and every focusable element shows a focus ring (keyboard focus only).
 * The orange significance color is darkened for every screen in ui/kit.css (--sl-sig, 4.5 to 1 on the table backgrounds). */
(function () {
  'use strict';
  const K = window.StemleafKit;
  if (!K || K.responsive) return;
  const NARROW = '(max-width:800px)', COARSE = '(pointer:coarse)';

  // ------------------------------------------------------------------ viewport
  try {
    if (!document.querySelector('meta[name="viewport"]')) {
      const m = document.createElement('meta'); m.name = 'viewport'; m.content = 'width=device-width, initial-scale=1';
      (document.head || document.documentElement).append(m);
    }
  } catch { /* a frame that forbids it keeps its width */ }

  // ------------------------------------------------------------------ styles
  const css = `
:where(.sl-report) :where(button,select,input,textarea,a[href],[tabindex],[data-xr-key]):focus-visible{outline:2px solid #2f6189;outline-offset:2px}
.sl-node-head:focus-visible{outline:0}
.sl-node-head:focus-visible .sl-title{outline:2px solid #2f6189;outline-offset:-2px}
@media ${NARROW}{
  .sl-report{padding:6px 6px 6px 8px}
  .sl-node-body{padding-left:8px;min-width:0}
  .sl-node{width:auto;min-width:0}
  .sl-row>.sl-node{min-width:0}
  .sl-report table:not(.sl-rows-table){display:block;max-width:100%;overflow-x:auto;-webkit-overflow-scrolling:touch}
  .sl-report :where(div,section,li):has(>table:not(.sl-rows-table)){min-width:0}
  .sl-report table[data-xr-scroll]:focus-visible{outline:2px solid #2f6189;outline-offset:1px}
  .sl-plot{max-width:100%}
  svg[viewBox]{max-width:min(100%,calc(100vw - 32px))!important;height:auto}
  select,textarea,label,input:not([type=checkbox]):not([type=radio]){max-width:100%;box-sizing:border-box}
  .home-grid{grid-template-columns:minmax(0,1fr)}
  .sl-xbtn{transform:translateX(-100%)!important}
  .sl-modal{padding:12px 6px}
  .sl-modal-box{min-width:0;width:100%;max-width:100%}
  .sl-modal .sl-ask-copy,.sl-ask-copy{min-width:0;max-width:100%}
  .sl-dialog{min-width:0;max-width:96vw}
  .sl-axis-dialog{width:auto}
  .sl-dialog-row{grid-template-columns:80px minmax(0,1fr)}
  .sl-roles{grid-template-columns:minmax(0,1fr)}
  .sl-launch-actions{grid-column:1;grid-row:auto;flex-direction:row-reverse;justify-content:flex-end}
  .sl-role{flex-wrap:wrap}
  .sl-slot,.sl-col-list{min-width:0;width:100%}
  .sl-filter,.sl-rows{min-width:0;max-width:100%}
  .sl-side{max-width:100%}
  .sl-launch{gap:6px}
  .sl-launch-cols,.sl-roles{max-width:100%}
}
@media ${NARROW} and (max-width:520px){
  .sl-row>.sl-node{flex:1 1 100%;min-width:0}
}
@media ${NARROW},${COARSE}{
  .sl-status{font-size:11px}
}
@media ${COARSE}{
  .sl-btn,.sl-xbtn,button,.sl-modal button,.sl-dialog button{min-height:32px;min-width:32px}
  .sl-xbtn,.sl-btn{min-width:44px}
  .sl-table th.gl-term,.sl-table th[data-xr-key]{height:32px;vertical-align:middle}
  .sl-node-head{min-height:32px}
  .sl-title{height:auto;min-height:32px;line-height:30px}
  select,input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=hidden]){min-height:32px}
  input[type=checkbox],input[type=radio]{width:20px;height:20px;margin:0 4px 0 0}
  label:has(>input[type=checkbox]),label:has(>input[type=radio]){display:inline-flex;align-items:center;min-height:32px}
  .sl-col,.sl-chip,.sl-pop-item,.sl-menu-item,.sl-filter-level,.sl-ref-item,[data-xr-key]:not(th){min-height:32px;display:flex;align-items:center}
  th[data-xr-key]{min-height:32px}
  .sl-menu-item,.sl-pop-item{padding-top:6px;padding-bottom:6px}
  .sl-filter input[type=range]{min-height:32px}
  .sl-pt-label,.sl-3d-tick{font-size:11px}
}`;
  function injectStyle() {
    if (document.getElementById('sl-x-responsive-style')) return;
    const st = document.createElement('style'); st.id = 'sl-x-responsive-style'; st.textContent = css;
    (document.head || document.documentElement).append(st);
  }

  // ------------------------------------------------------------------ names
  const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  const cut = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
  const titleChain = (el) => {
    const out = [];
    for (let n = el.closest('.sl-node'); n; n = n.parentElement && n.parentElement.closest('.sl-node')) {
      const t = n.querySelector(':scope > .sl-node-head .sl-title'); const s = clean(t && t.textContent); if (s && !out.includes(s)) out.push(s);
    }
    return out;
  };
  /** Name for a plot: the innermost outline titles, the axis labels, and "n of m" when a node holds several plots. */
  function plotName(svg) {
    const titles = titleChain(svg).slice(0, 2);
    const axes = []; svg.querySelectorAll('.sl-axis-label').forEach((t) => { const s = clean(t.textContent); if (s && !axes.includes(s) && axes.length < 3) axes.push(s); });
    let name = titles.length ? titles.join(', ') : clean((document.getElementById('status') || {}).textContent).split('·')[0].trim() || clean(document.title) || 'Plot';
    const node = svg.closest('.sl-node-body') || svg.closest('.sl-node');
    if (node) { const mine = [...node.querySelectorAll('svg')].filter((s) => s.getBoundingClientRect().width >= 120 && s.getBoundingClientRect().height >= 80 && s.closest('.sl-node-body') === node); const i = mine.indexOf(svg); if (mine.length > 1 && i >= 0) name += ` (plot ${i + 1} of ${mine.length})`; }
    name = 'Plot: ' + cut(name, 90);
    if (axes.length) name += '. Axes: ' + cut(axes.join(', '), 80);
    return name;
  }
  /** Name for a form control or button that has none: its label, the text beside it, its placeholder, its section. */
  function controlName(el) {
    const own = clean(el.getAttribute('title') || el.getAttribute('placeholder')); if (own) return own;
    const lab = el.closest('label'); if (lab) { const c = lab.cloneNode(true); c.querySelectorAll('input,select,textarea,button').forEach((x) => x.remove()); const s = clean(c.textContent); if (s) return cut(s, 60); }
    const beside = (node) => { if (!node) return ''; const c = node.cloneNode(true); c.querySelectorAll('input,select,textarea,button,svg,table').forEach((x) => x.remove()); return clean(c.textContent); };
    for (let p = el.previousElementSibling, i = 0; p && i < 2; p = p.previousElementSibling, i++) { const s = beside(p); if (s && s.length <= 60) return s; }
    let t = el.previousSibling; while (t && t.nodeType === 3 && !clean(t.nodeValue)) t = t.previousSibling; if (t && t.nodeType === 3) { const s = clean(t.nodeValue); if (s) return cut(s, 60); }
    const par = el.parentElement; if (par) { const s = beside(par); if (s && s.length <= 60) return s; }
    const where = titleChain(el)[0];
    return (where ? where + ': ' : '') + (el.tagName === 'SELECT' ? 'choice' : el.tagName === 'BUTTON' ? 'button' : el.type === 'checkbox' ? 'option' : 'value');
  }

  // ------------------------------------------------------------------ enhance
  const FIELD = 'input:not([type=hidden]):not([type=button]):not([type=submit]):not([type=reset]):not([type=image]),select,textarea';
  const hasName = (el) => {
    if (clean(el.getAttribute('aria-label')) || clean(el.getAttribute('title'))) return true;
    const lb = el.getAttribute('aria-labelledby'); if (lb && lb.split(/\s+/).some((i) => { const x = document.getElementById(i); return x && clean(x.textContent); })) return true;
    if (el.labels && [...el.labels].some((l) => clean(l.textContent))) return true;
    if (el.id) { const l = document.querySelector('label[for="' + (window.CSS && CSS.escape ? CSS.escape(el.id) : el.id) + '"]'); if (l && clean(l.textContent)) return true; }
    const w = el.closest('label'); return !!(w && clean(w.textContent));
  };
  const CLICKY = '.sl-col,.sl-chip,.sl-pop-item,.sl-menu-item,.sl-filter-level,.sl-ref-item>span:first-child,th.rs-sort';
  const FOCUSABLE = 'button,a[href],input,select,textarea,summary,[tabindex]:not([tabindex="-1"]),[contenteditable=true]';
  function keyOn(el) {
    if (el.hasAttribute('data-xr-key') || el.tabIndex >= 0) return;
    if (el.closest('button,a[href],label,select,[role=button],[role=menuitem],[tabindex]:not([tabindex="-1"])') || el.querySelector(FOCUSABLE)) return;
    el.setAttribute('tabindex', '0'); el.setAttribute('data-xr-key', '1');
    if (!el.getAttribute('role')) el.setAttribute('role', el.matches('.sl-pop-item,.sl-menu-item') ? 'menuitem' : el.matches('th') ? 'columnheader' : 'button');
    if (el.matches('.sl-pop-item.selected,.sl-col.selected,.sl-filter-level')) el.setAttribute('aria-selected', String(el.classList.contains('selected')));
  }
  // ------------------------------------------------------------------ plot text
  const MIN_TEXT_PX = 11.4, MAX_TEXT_GROW = 2; // a little over 11 so that a layout that settles a pixel later still reads at 11
  const small = () => { try { return !!(window.matchMedia && (matchMedia(NARROW).matches || matchMedia(COARSE).matches)); } catch { return false; } };
  /** Sets the user-unit size of every text in plot `s` so it reads at MIN_TEXT_PX on screen (up to MAX_TEXT_GROW times its own size). */
  function plotText(s, r) {
    const vb = (s.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
    const scale = small() && vb.length === 4 && vb[2] > 0 && r.width > 0 ? r.width / vb[2] : 0;
    const key = scale ? String(Math.round(scale * 200) / 2) : 'off', same = s.getAttribute('data-xr-tk') === key;
    if (same && key === 'off') return;
    const texts = same ? s.querySelectorAll('text:not([data-xr-fs])') : s.querySelectorAll('text');
    if (texts.length > 4000) return;
    s.setAttribute('data-xr-tk', key);
    texts.forEach((t) => {
      let base = t.getAttribute('data-xr-fs');
      if (base == null) { base = parseFloat(getComputedStyle(t).fontSize) || 0; t.setAttribute('data-xr-fs', String(base)); t._xrInline = t.style.fontSize; } else base = +base;
      if (!base) return;
      const want = scale ? Math.min(base * MAX_TEXT_GROW, MIN_TEXT_PX / scale) : 0;
      if (want > base * 1.02) t.style.fontSize = want.toFixed(2) + 'px'; else t.style.fontSize = t._xrInline || '';
    });
  }
  let busy = false;
  function enhance(root) {
    if (busy) return; busy = true;
    try {
      root = root || document;
      // the export buttons were placed when the layout was another width (980 before the viewport tag took effect, or
      // before a rotation): ask each to place itself again (the export add-on listens to pointerenter on its target)
      document.querySelectorAll('.sl-xbtn').forEach((b) => { if (b._target) try { b._target.dispatchEvent(new Event('pointerenter')); } catch { /* skip */ } });
      // plots
      root.querySelectorAll('svg').forEach((s) => {
        if (s.parentElement && s.parentElement.closest('svg')) return;
        const r = s.getBoundingClientRect(); if (s.closest('.sl-xmenu,.sl-xmodal')) return;
        if (r.width >= 40 && s.querySelector('text')) plotText(s, r); // small plots too (the difference plots under a Tukey table)
        if (r.width < 120 || r.height < 80) return;
        const cur = clean(s.getAttribute('aria-label')), mine = s.getAttribute('data-xr-name');
        if (!cur || /^Plot[.,]/.test(cur) || (mine && cur.indexOf(mine) === 0)) {
          const n = plotName(s), tail = /Press Enter for export options\.$/.test(cur) || s.hasAttribute('data-sl-x') ? ' Press Enter for export options.' : '';
          s.setAttribute('aria-label', n + (n.endsWith('.') ? '' : '.') + tail); s.setAttribute('data-xr-name', n);
        }
        if (!s.getAttribute('role')) s.setAttribute('role', 'img');
      });
      // controls
      root.querySelectorAll(FIELD).forEach((c) => { if (!hasName(c) && c.getClientRects().length) c.setAttribute('aria-label', controlName(c)); });
      root.querySelectorAll('button,[role=button]').forEach((b) => { if (!clean(b.textContent) && !hasName(b) && !b.querySelector('img[alt]:not([alt=""])') && b.getClientRects().length) b.setAttribute('aria-label', controlName(b)); });
      // keyboard
      root.querySelectorAll(CLICKY).forEach(keyOn);
      root.querySelectorAll('.sl-node-head:not([tabindex])').forEach((h) => { h.setAttribute('tabindex', '0'); h.setAttribute('role', 'button'); h.setAttribute('data-xr-key', '1'); });
      root.querySelectorAll('span.item,li').forEach((el) => { if (el.className && getComputedStyle(el).cursor === 'pointer') keyOn(el); });
      root.querySelectorAll('th').forEach((el) => { if (getComputedStyle(el).cursor === 'pointer') keyOn(el); });
      // scrolling tables: a region the keyboard can scroll, with a name
      root.querySelectorAll('table:not(.sl-rows-table)').forEach((t) => {
        const over = t.scrollWidth > t.clientWidth + 1 && getComputedStyle(t).overflowX !== 'visible';
        if (over && !t.hasAttribute('tabindex')) {
          const cap = t.querySelector('caption'), n = clean(cap && cap.textContent) || titleChain(t)[0] || 'Table';
          t.setAttribute('tabindex', '0'); t.setAttribute('role', 'region'); t.setAttribute('aria-label', n + ' (scrolls sideways)'); t.setAttribute('data-xr-scroll', '1');
        } else if (!over && t.hasAttribute('data-xr-scroll')) { ['tabindex', 'role', 'aria-label', 'data-xr-scroll'].forEach((a) => t.removeAttribute(a)); }
      });
    } catch (e) { /* never break the report */ } finally { busy = false; }
  }
  document.addEventListener('keydown', (ev) => {
    const el = ev.target; if (!el || !el.getAttribute || el.getAttribute('data-xr-key') !== '1' || ev.altKey || ev.ctrlKey || ev.metaKey) return;
    if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); el.click(); }
  }, true);

  // ------------------------------------------------------------------ install
  injectStyle();
  let timer = 0; const later = () => { clearTimeout(timer); timer = setTimeout(() => enhance(document), 120); };
  const start = () => {
    enhance(document);
    try { new MutationObserver(later).observe(document.body, { childList: true, subtree: true }); } catch { /* no observer */ }
    window.addEventListener('resize', later);
    [120, 300, 600, 1200, 2400].forEach((ms) => setTimeout(() => enhance(document), ms));
  };
  // ---------- menus stay inside the frame ----------
  // The options menus of the tiles open at their button and their submenus open to the right. Near the right edge (the options
  // button sits there) that puts them outside the frame, where the host cuts them off. A menu that would cross the right or bottom
  // edge is moved back in; a submenu with no room on the right opens to the left, and with no room on either side, below its row.
  const frameW = () => document.documentElement.clientWidth || window.innerWidth;
  const frameH = () => document.documentElement.clientHeight || window.innerHeight;
  const isMenu = (el) => el && el.nodeType === 1 && (el.getAttribute('role') === 'menu' || /(^|\s)[a-z]+-(menu|submenu)(\s|$)/.test(String(el.className && el.className.baseVal != null ? el.className.baseVal : el.className)));
  const isSub = (el) => /-submenu(\s|$)/.test(String(el.className));
  function fitRoot(m) {
    if (!m.isConnected || isSub(m)) return; const cs = getComputedStyle(m); if (cs.position !== 'fixed' && cs.position !== 'absolute') return;
    const r = m.getBoundingClientRect(); if (!r.width) return;
    const dx = r.right - (frameW() - 4), dy = r.bottom - (frameH() - 4);
    if (dx > 0) m.style.left = Math.max(2, (parseFloat(cs.left) || 0) - dx) + 'px';
    if (dy > 0 && r.top - dy >= 2) m.style.top = ((parseFloat(cs.top) || 0) - dy) + 'px';
  }
  function fitSub(sub) {
    sub.style.left = ''; sub.style.right = ''; sub.style.top = '';
    let r = sub.getBoundingClientRect(); if (!r.width) return;
    if (r.right > frameW() - 2) { sub.style.left = 'auto'; sub.style.right = '100%'; r = sub.getBoundingClientRect();
      if (r.left < 2) { sub.style.right = 'auto'; sub.style.left = '12px'; sub.style.top = '100%'; r = sub.getBoundingClientRect(); const over = r.right - (frameW() - 2); if (over > 0) sub.style.left = (12 - over) + 'px'; } }
    r = sub.getBoundingClientRect(); const dy = r.bottom - (frameH() - 2);
    if (dy > 0) sub.style.top = ((parseFloat(getComputedStyle(sub).top) || 0) - dy) + 'px';
  }
  const fitSubsOf = (ev) => { let el = ev.target; for (let i = 0; el && el.nodeType === 1 && i < 4; i++, el = el.parentElement) { for (const c of el.children) if (isMenu(c) && isSub(c) && c.getBoundingClientRect().width) fitSub(c); } };
  function watchMenus() {
    document.addEventListener('mouseover', fitSubsOf); document.addEventListener('click', (ev) => setTimeout(() => fitSubsOf(ev), 0)); document.addEventListener('focusin', fitSubsOf);
    new MutationObserver((muts) => { for (const mu of muts) for (const n of mu.addedNodes) if (isMenu(n)) { fitRoot(n); requestAnimationFrame(() => fitRoot(n)); } }).observe(document.documentElement, { childList: true, subtree: true });
  }

  // ---------- plots grow to use a wide frame ----------
  // A plot is drawn at a fixed size (its viewBox). In a frame with room to its right (fullscreen, a wide window) a main plot is
  // shown larger, up to PLOT_MAX times, keeping its shape. Pointer handling reads the drawn size, so selection and axis drags
  // follow. Left alone: small plots, plots that sit side by side, plots in dialogs, and any plot marked data-noscale.
  const PLOT_MAX = 1.6, PLOT_MIN_W = 400, PLOT_MIN_H = 150, SCROLLBAR = 18, PLOT_STEP = 6;
  function fitPlots() {
    try {
      const report = document.querySelector('.sl-report'); if (!report) return;
      // A larger plot makes the page taller, which can bring in the frame's vertical scrollbar, which makes the report narrower,
      // which would make the plot smaller again: the plot would flip between two sizes. So the room is counted as if the
      // scrollbar were always there (SCROLLBAR when it is not showing), and a change of a few pixels leaves the plot as it is.
      const barShown = window.innerWidth - document.documentElement.clientWidth > 1;
      const edge = report.getBoundingClientRect().right - (barShown ? 0 : SCROLLBAR);
      const all = [...report.querySelectorAll('svg.sl-svg[viewBox]')].filter((v) => { const b = v.viewBox.baseVal; return b && b.width >= PLOT_MIN_W && b.height >= PLOT_MIN_H && !v.hasAttribute('data-noscale') && !v.closest('.sl-modal,.sl-dialog,.sl-dialog-backdrop,.sl-pop') && v.getBoundingClientRect().width > 0; });
      const boxes = all.map((v) => v.getBoundingClientRect());
      all.forEach((v, i) => {
        const r = boxes[i]; const vb = v.viewBox.baseVal;
        // a neighbor on the same line (another plot beside this one) keeps both at their drawn size
        const beside = boxes.some((q, j) => j !== i && q.top < r.bottom - 20 && q.bottom > r.top + 20 && (q.left >= r.right - 2 || q.right <= r.left + 2));
        const avail = edge - r.left - 28; const k = beside ? 1 : Math.min(PLOT_MAX, avail / vb.width);
        if (k >= 1.08) { const w = Math.round(vb.width * k) + 'px'; if (v.style.width !== w && !(Math.abs((parseFloat(v.style.width) || 0) - vb.width * k) < PLOT_STEP)) { v.style.width = w; v.style.height = 'auto'; v.setAttribute('data-scaled', k.toFixed(2)); } }
        else if (v.hasAttribute('data-scaled')) { v.style.width = ''; v.style.height = ''; v.removeAttribute('data-scaled'); }
      });
    } catch { /* never break the report */ }
  }
  let plotRaf = 0; const fitPlotsSoon = () => { cancelAnimationFrame(plotRaf); plotRaf = requestAnimationFrame(fitPlots); };
  function watchPlots() {
    fitPlots();
    try { new MutationObserver(fitPlotsSoon).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] }); } catch { /* no observer */ }
    window.addEventListener('resize', fitPlotsSoon);
    [200, 600, 1500].forEach((ms) => setTimeout(fitPlots, ms));
  }

  K.responsive = { enhance, plotName, controlName, fitMenu: fitRoot, fitSubmenu: fitSub, fitPlots };
  if (document.documentElement) watchMenus();
  if (document.body) { start(); watchPlots(); } else document.addEventListener('DOMContentLoaded', () => { start(); watchPlots(); });
})();
