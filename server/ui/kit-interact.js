/* Stemleaf frame kit, part 2: interaction. Inlined after kit.js. Adds to window.StemleafKit:
     K.axes    interactive axes: wheel zoom, drag to pan, shift-drag to stretch, double-click or right-click for Axis Settings (reverse order, minor ticks, grid lines, number format, tick offset, reference lines)
     K.select  arrow / box / lasso selection with linked highlighting across every plot in the tile
     K.filter  Data Filter panel (nominal levels as checkboxes, continuous ranges)
   Each keeps its state in plain objects the tile can put into its spec, so saved tiles restore them. */
(function () {
  'use strict';
  const K = window.StemleafKit; if (!K) return;
  const { h, fmt, svg: S } = K;
  const SVGNS = 'http://www.w3.org/2000/svg';

  // ------------------------------------------------------------------ axes
  /*
   * Axis state and the spec keys it saves (all optional, defaults omitted; the same for every tile):
   *   x, y        [min, max] fixed domain                   logx, logy   true for a log scale
   *   incx, incy  tick increment                            ox, oy       per-axis options object:
   *     rev:1 reverse order      minor:n minor ticks between majors      grid:1 / mgrid:1 major / minor grid lines
   *     nf:{d:n, k:1} number format (fixed n decimals, thousands separator)      off:v tick offset
   *     refs:[{ v, v2?, l?, c?, s? }] reference lines: value, range end (shaded band), label, palette index, style ('d' dashed, 'o' dotted)
   * Tiles read the effective domain with state.get(axis, auto) (reversed when rev is set), draw their axes with
   * K.svg.axisX / axisY, then call K.axes.decorate(svg, state, { x: scale, y: scale }, plotRect) once per plot.
   */
  const AX_PALETTE = ['#c0392b', '#1f6fb2', '#2e8b57', '#e08a00', '#222222', '#8e44ad'];
  const AX_DASH = { d: '6 4', o: '1.5 3' };
  const fin = (v) => typeof v === 'number' && Number.isFinite(v);

  /** Compact an options object: drop defaults and junk. */
  function cleanAxisOpts(o) {
    const r = {}; o = o || {};
    if (o.rev) r.rev = 1;
    if (fin(o.minor) && o.minor > 0) r.minor = Math.min(20, Math.round(o.minor));
    if (o.grid) r.grid = 1;
    if (o.mgrid) r.mgrid = 1;
    if (o.nf) { const nf = {}; if (Number.isInteger(o.nf.d) && o.nf.d >= 0) nf.d = Math.min(12, o.nf.d); if (o.nf.k) nf.k = 1; if (Object.keys(nf).length) r.nf = nf; }
    if (fin(o.off) && o.off !== 0) r.off = o.off;
    if (Array.isArray(o.refs)) {
      const refs = o.refs.filter((f) => f && fin(f.v)).map((f) => { const q = { v: f.v }; if (fin(f.v2)) q.v2 = f.v2; if (f.l) q.l = String(f.l).slice(0, 40); if (f.c > 0) q.c = f.c | 0; if (f.s === 'd' || f.s === 'o') q.s = f.s; return q; });
      if (refs.length) r.refs = refs;
    }
    return r;
  }
  const axO = (state, axis) => { const o = state.raw['o' + axis]; return o ? JSON.parse(JSON.stringify(o)) : {}; };
  const setAxO = (state, axis, o) => { const c = cleanAxisOpts(o); if (Object.keys(c).length) state.raw['o' + axis] = c; else delete state.raw['o' + axis]; };

  /**
   * state(saved) -> { get(axis, autoDomain), set(axis, domain|null), isLog, setLog, toSpec(), reset(), raw }
   * A tile computes its automatic domain, then asks the state for the effective one (reversed when Reverse Order is on).
   */
  function axesState(saved) {
    const st = { x: null, y: null, logx: false, logy: false, ...(saved || {}) };
    return {
      get(axis, auto) { const o = st[axis]; const d = Array.isArray(o) && o.length === 2 && o[0] < o[1] ? o.slice() : auto.slice(); const so = st['o' + axis]; if (so && so.rev) d.reverse(); return d; },
      set(axis, dom) { st[axis] = dom ? [Math.min(+dom[0], +dom[1]), Math.max(+dom[0], +dom[1])] : null; },
      isLog(axis) { return !!st['log' + axis]; },
      setLog(axis, v) { st['log' + axis] = !!v; },
      reset() { for (const k of Object.keys(st)) delete st[k]; st.x = null; st.y = null; st.logx = false; st.logy = false; },
      toSpec() {
        const o = {}; if (st.x) o.x = st.x; if (st.y) o.y = st.y; if (st.logx) o.logx = true; if (st.logy) o.logy = true;
        if (st.incx > 0) o.incx = st.incx; if (st.incy > 0) o.incy = st.incy;
        for (const a of ['x', 'y']) { const c = cleanAxisOpts(st['o' + a]); if (Object.keys(c).length) o['o' + a] = c; }
        return Object.keys(o).length ? o : undefined;
      },
      raw: st,
    };
  }

  /**
   * bind(svgEl, { x: { scale, strip:[x0,y0,x1,y1] }, y: { scale, strip:[...] }, plot:[x0,y0,x1,y1], state, redraw, labels })
   * strip = the rectangle of the axis (ticks + labels) in SVG user units; plot = the data area.
   * After a click on the plot (until the pointer leaves it) the wheel over the plot zooms both axes around the cursor and over
   * a strip zooms that axis; a pinch zooms at any time; an unclicked plot lets the page scroll. Drag on a strip pans it,
   * shift-drag stretches it. Double-click a strip opens the Axis Settings dialog; right-click opens the axis menu.
   * Calls redraw() after every change.
   */
  // ---- wheel zoom is armed by a click ----
  // A wheel or touchpad scroll that passes over a plot scrolls the page. The wheel zooms a plot only after the plot has been
  // clicked, and only until the pointer leaves it (or something else is clicked). A pinch (which arrives as Ctrl + wheel) zooms at
  // any time, since nobody pinches by accident. One flag for the frame, so a redraw that replaces the svg keeps the plot armed.
  const wheelZoom = {
    armed: false,
    set(on) { if (wheelZoom.armed === !!on) return; wheelZoom.armed = !!on; try { document.documentElement.classList.toggle('sl-wheel-armed', !!on); } catch { /* no document */ } },
    /** Should this wheel event zoom? */
    wants(ev) { return wheelZoom.armed || ev.ctrlKey || ev.metaKey; },
    /** Zoom-out factor (>1) or zoom-in factor (<1) for a wheel event, in proportion to how far it scrolled: a mouse notch is one
     *  step of `base`, a touchpad's many small events add up to about the same for the same travel. */
    factor(ev, base = 1.15) {
      let d = ev.deltaY * (ev.deltaMode === 1 ? 33 : ev.deltaMode === 2 ? 300 : 1); if (ev.ctrlKey || ev.metaKey) d *= 6; // pinch deltas are small
      d = Math.max(-100, Math.min(100, d)); return Math.pow(base, d / 100);
    },
  };
  const plotOf = (t) => (t && t.closest ? t.closest('svg.sl-svg, .sl-3d') : null);
  try {
    document.addEventListener('pointerdown', (ev) => wheelZoom.set(!!plotOf(ev.target)), true);
    document.addEventListener('pointermove', (ev) => { if (wheelZoom.armed && !plotOf(ev.target)) wheelZoom.set(false); }, true);
    document.documentElement.addEventListener('pointerleave', () => wheelZoom.set(false));
    window.addEventListener('blur', () => wheelZoom.set(false));
    const st = document.createElement('style'); st.textContent = '.sl-wheel-armed svg.sl-interactive:hover,.sl-wheel-armed .sl-3d svg:hover{outline:1px solid var(--sl-sel,#00aeef);outline-offset:1px}';
    (document.head || document.documentElement).append(st);
  } catch { /* no document */ }
  K.wheelZoom = wheelZoom;

  function bindAxes(svgEl, opts) {
    const { state, redraw } = opts;
    const pt = (ev) => { const r = svgEl.getBoundingClientRect(); const vb = svgEl.viewBox.baseVal; const sx = vb.width / r.width, sy = vb.height / r.height; return { x: (ev.clientX - r.left) * sx, y: (ev.clientY - r.top) * sy }; };
    const inRect = (p, R) => R && p.x >= R[0] && p.x <= R[2] && p.y >= R[1] && p.y <= R[3];
    const stripAxis = (p) => (opts.x && inRect(p, opts.x.strip) ? 'x' : opts.y && inRect(p, opts.y.strip) ? 'y' : null);
    const zoomAxis = (axis, factor, pivotValue) => {
      const sc = opts[axis].scale; const d = sc.domain; const lo = pivotValue - (pivotValue - d[0]) * factor, hi = pivotValue + (d[1] - pivotValue) * factor;
      if (Math.abs(hi - lo) > 1e-12) state.set(axis, [lo, hi]);
    };
    svgEl.addEventListener('wheel', (ev) => {
      if (!wheelZoom.wants(ev)) return; // not clicked: the page scrolls
      const p = pt(ev); const f = wheelZoom.factor(ev); let hit = false;
      if (opts.x && inRect(p, opts.x.strip)) { zoomAxis('x', f, opts.x.scale.invert(p.x)); hit = true; }
      else if (opts.y && inRect(p, opts.y.strip)) { zoomAxis('y', f, opts.y.scale.invert(p.y)); hit = true; }
      else if (inRect(p, opts.plot)) { if (opts.x) zoomAxis('x', f, opts.x.scale.invert(p.x)); if (opts.y) zoomAxis('y', f, opts.y.scale.invert(p.y)); hit = true; }
      if (hit) { ev.preventDefault(); redraw(); }
    }, { passive: false });
    let drag = null;
    svgEl.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0) return; const p = pt(ev);
      const axis = stripAxis(p);
      if (!axis) return;
      drag = { axis, start: p, dom: opts[axis].scale.domain.slice(), stretch: ev.shiftKey, moved: false, end: endOf(axis, p) };
      svgEl.setPointerCapture(ev.pointerId); ev.preventDefault();
    });
    // Where along the axis the pointer is, as a fraction from the end that shows the minimum (0) to the end that shows the maximum (1).
    const fracOf = (axis, p) => { const r = opts[axis].scale.range; const len = Math.abs(r[1] - r[0]) || 1; return Math.abs((axis === 'x' ? p.x : p.y) - r[0]) / len; };
    // Grabbing the outer quarter of an axis moves that end only (the other end stays put), which zooms; the middle half slides the axis.
    const endOf = (axis, p) => { const t = fracOf(axis, p); return t >= 0.75 ? 'max' : t <= 0.25 ? 'min' : null; };
    let cursorSet = false;
    svgEl.addEventListener('pointermove', (ev) => {
      if (drag) return; const p = pt(ev); const axis = stripAxis(p);
      if (axis) { svgEl.style.cursor = endOf(axis, p) ? (axis === 'y' ? 'ns-resize' : 'ew-resize') : 'grab'; cursorSet = true; }
      else if (cursorSet) { svgEl.style.cursor = ''; cursorSet = false; }
    });
    svgEl.addEventListener('pointermove', (ev) => {
      if (!drag) return; const p = pt(ev); const sc = opts[drag.axis].scale; const span = drag.dom[1] - drag.dom[0];
      const px = drag.axis === 'x' ? p.x - drag.start.x : p.y - drag.start.y; if (Math.abs(px) > 2) drag.moved = true;
      const pxSpan = Math.abs(sc.range[1] - sc.range[0]); const dv = px / pxSpan * span * (drag.axis === 'y' ? 1 : -1);
      if (drag.stretch) { const f = Math.exp((drag.axis === 'y' ? -px : px) / pxSpan * 2); state.set(drag.axis, [drag.dom[0], drag.dom[0] + span * f]); }
      else if (drag.end) {
        // The value under the pointer stays under the pointer while the far end keeps its value.
        const t0 = fracOf(drag.axis, drag.start), t1 = fracOf(drag.axis, p);
        if (drag.end === 'max') state.set(drag.axis, [drag.dom[0], drag.dom[0] + span * t0 / Math.max(0.05, t1)]);
        else state.set(drag.axis, [drag.dom[1] - span * (1 - t0) / Math.max(0.05, 1 - t1), drag.dom[1]]);
      }
      else state.set(drag.axis, [drag.dom[0] + dv, drag.dom[1] + dv]);
      redraw();
    });
    const end = () => { drag = null; };
    svgEl.addEventListener('pointerup', end); svgEl.addEventListener('pointercancel', end);
    const label = (axis) => opts.labels?.[axis];
    const domOf = (axis) => () => opts[axis].scale.domain;
    svgEl.addEventListener('dblclick', (ev) => {
      const axis = stripAxis(pt(ev)); if (!axis) return; ev.preventDefault();
      axisDialog(axis, domOf(axis), state, redraw, label(axis));
    });
    svgEl.addEventListener('contextmenu', (ev) => {
      const axis = stripAxis(pt(ev)); if (!axis) return; ev.preventDefault(); ev.stopPropagation();
      axisMenu(ev.clientX, ev.clientY, axis, domOf(axis), state, redraw, label(axis));
    });
    svgEl.classList.add('sl-interactive');
  }

  // Revert Scale: minimum, maximum and increment only. Revert Axis: everything (scale, log, formats, grids, reference lines).
  function revertScale(axis, state) { state.set(axis, null); delete state.raw['inc' + axis]; }
  function revertAxis(axis, state) { revertScale(axis, state); delete state.raw['o' + axis]; if (state.isLog(axis)) state.setLog(axis, false); }

  let closeUi = null;
  function closeAxisUi() { if (closeUi) { const f = closeUi; closeUi = null; f(); } document.querySelectorAll('.sl-dialog-backdrop, .sl-menu').forEach((e) => e.remove()); }

  /** Right-click menu on an axis strip. */
  function axisMenu(cx, cy, axis, domain, state, redraw, label) {
    closeAxisUi();
    const item = (text, fn) => h('div', { class: 'sl-menu-item', role: 'menuitem', text, onclick: () => { closeAxisUi(); fn(); } });
    const menu = h('div', { class: 'sl-menu', role: 'menu' },
      item('Axis Settings', () => axisDialog(axis, domain, state, redraw, label)),
      item('Revert Scale', () => { revertScale(axis, state); redraw(); }),
      item('Revert Axis', () => { revertAxis(axis, state); redraw(); }),
      item('Add Reference Line', () => refPrompt(axis, state, redraw, label)));
    menu.style.left = cx + 'px'; menu.style.top = cy + 'px';
    document.body.append(menu);
    const r = menu.getBoundingClientRect();
    if (r.right > window.innerWidth) menu.style.left = Math.max(0, window.innerWidth - r.width - 4) + 'px';
    if (r.bottom > window.innerHeight) menu.style.top = Math.max(0, window.innerHeight - r.height - 4) + 'px';
    const away = (ev) => { if (!menu.contains(ev.target)) closeAxisUi(); };
    const esc = (ev) => { if (ev.key === 'Escape') closeAxisUi(); };
    setTimeout(() => { if (!menu.isConnected) return; document.addEventListener('pointerdown', away, true); document.addEventListener('keydown', esc, true); }, 0);
    closeUi = () => { document.removeEventListener('pointerdown', away, true); document.removeEventListener('keydown', esc, true); };
  }

  /** Small prompt for the value of a new reference line (window.prompt is not available inside sandboxed frames). */
  function refPrompt(axis, state, redraw, label) {
    closeAxisUi();
    const val = h('input', { type: 'number', step: 'any' });
    const ok = h('button', { class: 'sl-btn primary', type: 'button', text: 'OK' });
    const cancel = h('button', { class: 'sl-btn', type: 'button', text: 'Cancel' });
    const box = h('div', { class: 'sl-dialog', role: 'dialog' },
      h('div', { class: 'sl-dialog-title', text: `Add Reference Line (${label || (axis === 'x' ? 'X' : 'Y')})` }),
      h('div', { class: 'sl-dialog-row' }, h('label', { text: 'Value' }), val),
      h('div', { class: 'sl-dialog-actions' }, cancel, ok));
    const back = h('div', { class: 'sl-dialog-backdrop' }, box);
    const done = () => { const v = parseFloat(val.value); if (!Number.isFinite(v)) { val.focus(); return; } const o = axO(state, axis); o.refs = (o.refs || []).concat([{ v }]); setAxO(state, axis, o); closeAxisUi(); redraw(); };
    cancel.onclick = closeAxisUi; ok.onclick = done;
    val.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') done(); else if (ev.key === 'Escape') closeAxisUi(); });
    back.addEventListener('click', (ev) => { if (ev.target === back) closeAxisUi(); });
    document.body.append(back); val.focus();
  }

  /**
   * The Axis Settings window. Every change is applied to the plot at once (live preview); Cancel (or Escape, or a
   * click outside) restores the state the dialog opened with. domain = [lo, hi] or a function returning the current one.
   */
  function axisDialog(axis, domain, state, redraw, label) {
    closeAxisUi();
    const getDom = () => { const d = typeof domain === 'function' ? domain() : domain; return [Math.min(d[0], d[1]), Math.max(d[0], d[1])]; };
    const raw = state.raw; const snapshot = JSON.parse(JSON.stringify(raw));
    const o0 = axO(state, axis); const dom0 = getDom();
    const mkNum = (value, extra) => h('input', { type: 'number', step: 'any', ...(extra || {}), value: value == null ? '' : value });
    const mkChk = (on) => { const c = h('input', { type: 'checkbox' }); c.checked = !!on; return c; };
    const row = (lab, ...els) => h('div', { class: 'sl-dialog-row' }, h('label', { text: lab }), h('div', { class: 'sl-dialog-cell' }, ...els));
    const chkRow = (lab, c) => h('label', { class: 'sl-dialog-check' }, c, h('span', { text: lab }));
    const sec = (t) => h('div', { class: 'sl-dialog-sec', text: t });

    const min = mkNum(fmt.best(dom0[0])), max = mkNum(fmt.best(dom0[1]));
    const ticks0 = S.niceTicks(dom0[0], dom0[1], 6);
    const incSaved = raw['inc' + axis];
    const inc = mkNum(incSaved > 0 ? fmt.best(incSaved) : ticks0.length > 1 ? fmt.best(ticks0[1] - ticks0[0]) : '');
    const off = mkNum(o0.off != null ? o0.off : 0);
    const minor = mkNum(o0.minor || 0, { step: 1, min: 0, max: 20 });
    const scale = h('select', null, h('option', { value: 'linear', text: 'Linear' }), h('option', { value: 'log', text: 'Log' }));
    scale.value = state.isLog(axis) ? 'log' : 'linear';
    const rev = mkChk(o0.rev), grid = mkChk(o0.grid), mgrid = mkChk(o0.mgrid);
    const nfSel = h('select', null, h('option', { value: 'best', text: 'Best' }), h('option', { value: 'fixed', text: 'Fixed Dec' }));
    const nfDec = mkNum(o0.nf && Number.isInteger(o0.nf.d) ? o0.nf.d : 2, { step: 1, min: 0, max: 12 }); nfDec.className = 'sl-dialog-dec';
    const nfK = mkChk(o0.nf && o0.nf.k);
    nfSel.value = o0.nf && Number.isInteger(o0.nf.d) ? 'fixed' : 'best'; nfDec.disabled = nfSel.value !== 'fixed';

    // ---- reference lines
    let color = 0; const refVal = mkNum(''), refTo = mkNum(''), refLab = h('input', { type: 'text', maxlength: 40 });
    const refStyle = h('select', null, h('option', { value: '', text: 'Solid' }), h('option', { value: 'd', text: 'Dashed' }), h('option', { value: 'o', text: 'Dotted' }));
    const swatches = AX_PALETTE.map((c, i) => { const b = h('button', { type: 'button', class: 'sl-swatch' + (i === 0 ? ' on' : ''), title: c }); b.style.background = c; b.onclick = () => { color = i; swatches.forEach((s, j) => s.classList.toggle('on', j === i)); }; return b; });
    const list = h('div', { class: 'sl-ref-list' });
    const renderList = () => {
      list.replaceChildren(); const refs = axO(state, axis).refs || [];
      if (!refs.length) { list.append(h('div', { class: 'sl-muted', text: 'No reference lines' })); return; }
      refs.forEach((f, i) => {
        const sw = h('span', { class: 'sl-ref-sw' }); sw.style.borderTopColor = AX_PALETTE[f.c || 0]; sw.style.borderTopStyle = f.s === 'd' ? 'dashed' : f.s === 'o' ? 'dotted' : 'solid';
        const rm = h('button', { type: 'button', class: 'sl-btn sl-ref-rm', title: 'Remove', text: '×' });
        rm.onclick = () => { const o = axO(state, axis); o.refs.splice(i, 1); setAxO(state, axis, o); renderList(); redraw(); };
        list.append(h('div', { class: 'sl-ref-item' }, sw, h('span', { text: `${fmt.best(f.v)}${f.v2 != null ? ' to ' + fmt.best(f.v2) : ''}${f.l ? '  ' + f.l : ''}` }), rm));
      });
    };
    const addRef = h('button', { type: 'button', class: 'sl-btn', text: 'Add' });
    addRef.onclick = () => {
      const v = parseFloat(refVal.value); if (!Number.isFinite(v)) { refVal.focus(); return; }
      const v2 = parseFloat(refTo.value); const q = { v, c: color, s: refStyle.value }; if (Number.isFinite(v2) && v2 !== v) q.v2 = v2; if (refLab.value.trim()) q.l = refLab.value.trim();
      const o = axO(state, axis); o.refs = (o.refs || []).concat([q]); setAxO(state, axis, o);
      refVal.value = ''; refTo.value = ''; refLab.value = ''; renderList(); redraw();
    };

    // ---- live preview: inputs write to the state, then the tile redraws
    const edit = (fn) => { const o = axO(state, axis); fn(o); setAxO(state, axis, o); redraw(); };
    const liveDomain = () => { const lo = parseFloat(min.value), hi = parseFloat(max.value); if (Number.isFinite(lo) && Number.isFinite(hi) && hi > lo) { state.set(axis, [lo, hi]); redraw(); } };
    min.addEventListener('input', liveDomain); max.addEventListener('input', liveDomain);
    inc.addEventListener('input', () => { const s = parseFloat(inc.value); if (s > 0) raw['inc' + axis] = s; else delete raw['inc' + axis]; redraw(); });
    off.addEventListener('input', () => edit((o) => { const v = parseFloat(off.value); o.off = Number.isFinite(v) ? v : 0; }));
    minor.addEventListener('input', () => edit((o) => { const v = parseInt(minor.value, 10); o.minor = Number.isFinite(v) && v > 0 ? v : 0; }));
    rev.addEventListener('change', () => edit((o) => { o.rev = rev.checked; }));
    grid.addEventListener('change', () => edit((o) => { o.grid = grid.checked; }));
    mgrid.addEventListener('change', () => edit((o) => { o.mgrid = mgrid.checked; }));
    const nfEdit = () => edit((o) => { const nf = {}; if (nfSel.value === 'fixed') { const d = parseInt(nfDec.value, 10); nf.d = Number.isFinite(d) && d >= 0 ? d : 2; } if (nfK.checked) nf.k = 1; o.nf = nf; });
    nfSel.addEventListener('change', () => { nfDec.disabled = nfSel.value !== 'fixed'; nfEdit(); });
    nfDec.addEventListener('input', nfEdit); nfK.addEventListener('change', nfEdit);

    const syncFields = () => {
      const d = getDom(); min.value = fmt.best(d[0]); max.value = fmt.best(d[1]);
      const t = S.niceTicks(d[0], d[1], 6); inc.value = raw['inc' + axis] > 0 ? fmt.best(raw['inc' + axis]) : t.length > 1 ? fmt.best(t[1] - t[0]) : '';
    };
    const syncAll = () => {
      syncFields(); const o = axO(state, axis);
      off.value = o.off != null ? o.off : 0; minor.value = o.minor || 0; rev.checked = !!o.rev; grid.checked = !!o.grid; mgrid.checked = !!o.mgrid;
      nfSel.value = o.nf && Number.isInteger(o.nf.d) ? 'fixed' : 'best'; nfDec.disabled = nfSel.value !== 'fixed'; if (o.nf && Number.isInteger(o.nf.d)) nfDec.value = o.nf.d; nfK.checked = !!(o.nf && o.nf.k);
      scale.value = state.isLog(axis) ? 'log' : 'linear'; renderList();
    };
    const revS = h('button', { class: 'sl-btn', type: 'button', text: 'Revert Scale', title: 'Minimum, maximum and increment only' });
    const revA = h('button', { class: 'sl-btn', type: 'button', text: 'Revert Axis', title: 'Everything on this axis' });
    revS.onclick = () => { revertScale(axis, state); redraw(); syncFields(); };
    revA.onclick = () => { revertAxis(axis, state); scale.value = 'linear'; redraw(); syncAll(); };
    const reset = h('button', { class: 'sl-btn', type: 'button', text: 'Reset' });
    const ok = h('button', { class: 'sl-btn primary', type: 'button', text: 'OK' });
    const cancel = h('button', { class: 'sl-btn', type: 'button', text: 'Cancel' });
    const box = h('div', { class: 'sl-dialog sl-axis-dialog', role: 'dialog' },
      h('div', { class: 'sl-dialog-title', text: `${label || (axis === 'x' ? 'X' : 'Y')} Axis Settings` }),
      row('Minimum', min), row('Maximum', max), row('Increment', inc), row('Scale', scale),
      row('Tick Offset', off), row('Minor Ticks', minor),
      chkRow('Reverse Order', rev), chkRow('Major Grid Lines', grid), chkRow('Minor Grid Lines', mgrid),
      sec('Number Format'), row('Format', nfSel, nfDec), chkRow('Thousands separator', nfK),
      sec('Reference Lines'),
      row('Value', refVal), row('To (optional)', refTo), row('Label', refLab),
      row('Color', h('span', { class: 'sl-swatches' }, ...swatches)), row('Line', refStyle),
      h('div', { class: 'sl-dialog-actions sl-dialog-actions-left' }, addRef), list,
      h('div', { class: 'sl-dialog-actions' }, revS, revA, reset, cancel, ok));
    const back = h('div', { class: 'sl-dialog-backdrop sl-axis-back' }, box); // docked at the right, plot stays visible and live
    const restore = () => { for (const k of Object.keys(raw)) delete raw[k]; Object.assign(raw, snapshot); };
    const cancelAll = () => { restore(); closeAxisUi(); redraw(); };
    cancel.onclick = cancelAll;
    reset.onclick = () => { state.set(axis, null); state.setLog(axis, false); delete raw['inc' + axis]; closeAxisUi(); redraw(); };
    ok.onclick = () => { const wantLog = scale.value === 'log'; closeAxisUi(); if (wantLog !== state.isLog(axis)) state.setLog(axis, wantLog); redraw(); };
    back.addEventListener('click', (ev) => { if (ev.target === back) cancelAll(); });
    const esc = (ev) => { if (ev.key === 'Escape') { ev.stopPropagation(); cancelAll(); } };
    document.addEventListener('keydown', esc, true); closeUi = () => document.removeEventListener('keydown', esc, true);
    box.addEventListener('contextmenu', (ev) => ev.stopPropagation());
    renderList(); document.body.append(back); min.focus();
  }

  /** Ticks honoring a user increment and tick offset from the Axis Settings dialog. */
  function axisTicks(state, axis, domain) {
    const lo = Math.min(domain[0], domain[1]), hi = Math.max(domain[0], domain[1]);
    const o = state.raw['o' + axis]; const off = o && fin(o.off) ? o.off : 0;
    let step = state.raw['inc' + axis]; step = step > 0 ? step : 0;
    if (!step && off) { const t = S.niceTicks(lo, hi, 6); if (t.length > 1) step = t[1] - t[0]; }
    if (step && (hi - lo) / step <= 200) { const out = []; for (let v = off + Math.ceil((lo - off) / step - 1e-9) * step; v <= hi + 1e-9; v += step) out.push(+v.toPrecision(10)); return out; }
    return S.niceTicks(lo, hi, 6);
  }

  /** Number formatter for the axis' Number Format setting, or null when it is Best. base formats the digits for "Best". */
  function axisFormat(state, axis, base) {
    const nf = (state.raw['o' + axis] || {}).nf; if (!nf) return null;
    return (v) => {
      let s = Number.isInteger(nf.d) ? (+v).toFixed(nf.d) : (base || fmt.best)(v);
      if (nf.k) s = s.replace(/^(-?)(\d+)/, (m, sign, int) => sign + int.replace(/\B(?=(\d{3})+(?!\d))/g, ','));
      return s;
    };
  }

  const dEl = (tag, attrs) => S.el(tag, attrs);
  /** Rebuild the tick marks and labels of an axis group from a tick list (used for tick offset and number format). */
  function retick(g, ticks, format) {
    const axis = g.__axis, sc = g.__scale, pos = g.__pos; let rot = null, first = true;
    for (const e of [...g.children]) {
      if (e.tagName === 'line') { if (first) first = false; else e.remove(); }
      else if (e.tagName === 'text' && !e.classList.contains('sl-axis-label')) { if (rot == null) { const m = /rotate\((-?[\d.]+)/.exec(e.getAttribute('transform') || ''); if (m) rot = +m[1]; } e.remove(); }
    }
    const before = g.querySelector('.sl-axis-label');
    for (const t of ticks) {
      const p = sc(t); if (!Number.isFinite(p)) continue;
      const ln = axis === 'x' ? dEl('line', { x1: p, x2: p, y1: pos, y2: pos + 4 }) : dEl('line', { x1: pos - 4, x2: pos, y1: p, y2: p });
      const tx = axis === 'x' ? dEl('text', { x: p, y: pos + 14, 'text-anchor': 'middle' }) : dEl('text', { x: pos - 6, y: p + 3, 'text-anchor': 'end' });
      tx.textContent = format(t);
      if (rot != null) { tx.setAttribute('text-anchor', 'end'); tx.setAttribute('transform', `rotate(${rot} ${tx.getAttribute('x')} ${tx.getAttribute('y')})`); }
      g.insertBefore(ln, before); g.insertBefore(tx, before);
    }
  }

  /**
   * decorate(svg, state, { x: scale, y: scale }, plotRect)
   * Call after the tile has drawn its axes with K.svg.axisX / axisY (once per plot; again on every redraw, since a redraw
   * clears the svg). Applies tick offset and number format to the matching axis, adds minor ticks, grid lines (behind the
   * data), reference lines and bands. A scale entry may be the scale itself or { scale }. plotRect = [x0, y0, x1, y1].
   */
  function decorate(svg, state, scales, plot) {
    if (!svg || !state || !state.raw || !plot) return;
    const back = dEl('g', { class: 'sl-deco sl-deco-back' }), front = dEl('g', { class: 'sl-deco sl-deco-front' });
    const [px0, py0, px1, py1] = plot;
    for (const axis of ['x', 'y']) {
      let sc = scales && scales[axis]; if (sc && typeof sc !== 'function') sc = sc.scale; if (!sc || !sc.domain) continue;
      const o = state.raw['o' + axis] || {}; const dom = [Math.min(sc.domain[0], sc.domain[1]), Math.max(sc.domain[0], sc.domain[1])];
      const gs = [...svg.querySelectorAll('g.sl-axis')].filter((g) => g.__axis === axis);
      const g = gs.find((q) => q.__scale === sc) || gs.find((q) => q.__scale && q.__scale.domain && q.__scale.domain[0] === sc.domain[0] && q.__scale.domain[1] === sc.domain[1] && q.__scale.range[0] === sc.range[0] && q.__scale.range[1] === sc.range[1]);
      const a = sc(dom[0]), b = sc(dom[1]), mid = sc((dom[0] + dom[1]) / 2);
      const trueLog = dom[0] > 0 && Number.isFinite(mid) && Math.abs(mid - (a + b) / 2) > 1e-4 * (Math.abs(b - a) || 1);
      const inDom = (v) => v >= dom[0] - 1e-9 * (dom[1] - dom[0]) && v <= dom[1] + 1e-9 * (dom[1] - dom[0]);
      let majors = g ? g.__ticks.filter(inDom) : (trueLog && sc.ticks ? sc.ticks() : axisTicks(state, axis, dom)).filter(inDom); // no axis drawn (inner trellis panel): same ticks anyway
      if (g) {
        const fmtFn = axisFormat(state, axis, g.__fmt);
        let ticks = g.__ticks;
        if (o.off && !trueLog) {
          let step = state.raw['inc' + axis]; step = step > 0 ? step : (g.__ticks.length > 1 ? g.__ticks[1] - g.__ticks[0] : 0);
          if (step > 0 && (dom[1] - dom[0]) / step <= 200) { ticks = []; for (let v = o.off + Math.ceil((dom[0] - o.off) / step - 1e-9) * step; v <= dom[1] + 1e-9; v += step) ticks.push(+v.toPrecision(10)); }
        }
        if (fmtFn || ticks !== g.__ticks) { retick(g, ticks, fmtFn || g.__fmt); g.__ticks = ticks.slice(); }
        majors = ticks.filter(inDom);
      }
      {
        if (o.minor > 0 || o.mgrid) {
          const n = o.minor > 0 ? o.minor : 1; const mn = [];
          const all = majors.slice().sort((p, q) => p - q);
          if (all.length > 1 && !trueLog) { const st = all[1] - all[0]; all.unshift(all[0] - st); all.push(all[all.length - 1] + st); }
          for (let i = 0; i + 1 < all.length; i++) for (let k = 1; k <= n; k++) { const v = all[i] + (all[i + 1] - all[i]) * k / (n + 1); if (inDom(v)) mn.push(v); }
          if (g && o.minor > 0) for (const v of mn) { const p = sc(v); if (!Number.isFinite(p)) continue; g.insertBefore(axis === 'x' ? dEl('line', { x1: p, x2: p, y1: g.__pos, y2: g.__pos + 2.5, class: 'sl-minor' }) : dEl('line', { x1: g.__pos - 2.5, x2: g.__pos, y1: p, y2: p, class: 'sl-minor' }), g.children[1] || null); }
          if (o.mgrid) for (const v of mn) { const p = sc(v); if (Number.isFinite(p)) back.append(axis === 'x' ? dEl('line', { x1: p, x2: p, y1: py0, y2: py1, class: 'sl-grid-minor' }) : dEl('line', { x1: px0, x2: px1, y1: p, y2: p, class: 'sl-grid-minor' })); }
        }
      }
      if (o.grid) for (const v of majors) { const p = sc(v); if (Number.isFinite(p)) back.append(axis === 'x' ? dEl('line', { x1: p, x2: p, y1: py0, y2: py1, class: 'sl-grid-major' }) : dEl('line', { x1: px0, x2: px1, y1: p, y2: p, class: 'sl-grid-major' })); }
      for (const f of o.refs || []) {
        const col = AX_PALETTE[f.c || 0] || AX_PALETTE[0]; const p1 = sc(f.v);
        if (!Number.isFinite(p1)) continue;
        const lo = axis === 'x' ? px0 : py0, hi = axis === 'x' ? px1 : py1; const clamp = (p) => Math.min(hi, Math.max(lo, p));
        let lp = p1;
        if (fin(f.v2)) {
          const p2 = sc(f.v2); if (!Number.isFinite(p2)) continue; const q0 = clamp(Math.min(p1, p2)), q1 = clamp(Math.max(p1, p2)); if (q1 - q0 <= 0) continue;
          const band = axis === 'x' ? dEl('rect', { x: q0, width: q1 - q0, y: py0, height: py1 - py0, class: 'sl-ref-band' }) : dEl('rect', { y: q0, height: q1 - q0, x: px0, width: px1 - px0, class: 'sl-ref-band' });
          band.setAttribute('fill', col); back.append(band); lp = (q0 + q1) / 2;
        } else {
          if (p1 < lo - 0.5 || p1 > hi + 0.5) continue;
          const ln = axis === 'x' ? dEl('line', { x1: p1, x2: p1, y1: py0, y2: py1, class: 'sl-ref-line' }) : dEl('line', { x1: px0, x2: px1, y1: p1, y2: p1, class: 'sl-ref-line' });
          ln.setAttribute('stroke', col); if (AX_DASH[f.s]) ln.setAttribute('stroke-dasharray', AX_DASH[f.s]); front.append(ln);
        }
        if (f.l) {
          const t = axis === 'x' ? dEl('text', { x: lp + (lp > (px0 + px1) / 2 && !fin(f.v2) ? -3 : fin(f.v2) ? 0 : 3), y: py0 + 10, 'text-anchor': fin(f.v2) ? 'middle' : lp > (px0 + px1) / 2 ? 'end' : 'start', class: 'sl-ref-label' }) : dEl('text', { x: px1 - 3, y: lp - 3, 'text-anchor': 'end', class: 'sl-ref-label' });
          t.setAttribute('fill', col); t.textContent = f.l; front.append(t);
        }
      }
    }
    if (back.childNodes.length) {
      // behind the data: right after the rect that frames this plot, else after the leading backgrounds and defs
      let at = null; const near = (v, w) => Math.abs(parseFloat(v) - w) < 0.6; let frame = null;
      for (const c of svg.children) if (c.tagName === 'rect' && near(c.getAttribute('x'), px0) && near(c.getAttribute('y'), py0) && near(c.getAttribute('width'), px1 - px0) && near(c.getAttribute('height'), py1 - py0)) frame = c;
      if (frame) at = frame.nextSibling;
      else for (const c of svg.children) { if (c.tagName !== 'defs' && c.tagName !== 'rect' && c.tagName !== 'clipPath') { at = c; break; } }
      svg.insertBefore(back, at);
    }
    if (front.childNodes.length) svg.append(front);
  }

  // --------------------------------------------------------------- selection
  const selection = { set: new Set(), listeners: new Set(), mode: 'arrow' };
  function emit() { for (const f of selection.listeners) { try { f(selection.set); } catch (e) { console.error(e); } } }
  const select = {
    get() { return selection.set; },
    size() { return selection.set.size; },
    has(i) { return selection.set.has(i); },
    on(fn) { selection.listeners.add(fn); return () => selection.listeners.delete(fn); },
    clear() { if (selection.set.size) { selection.set.clear(); emit(); } },
    replace(ids) { selection.set = new Set(ids); emit(); },
    toggle(ids, additive) { if (!additive) selection.set = new Set(); for (const i of ids) selection.set.has(i) && additive ? selection.set.delete(i) : selection.set.add(i); emit(); },
    mode() { return selection.mode; },
    /** Toolbar with Arrow, Box, Lasso buttons and a "Clear" plus a selected-count readout. */
    toolbar() {
      const count = h('span', { class: 'sl-muted sl-sel-count' });
      const mk = (m, label, title) => { const b = h('button', { class: 'sl-btn sl-tool' + (selection.mode === m ? ' active' : ''), type: 'button', title, text: label }); b.onclick = () => { selection.mode = m; bar.querySelectorAll('.sl-tool').forEach((x) => x.classList.toggle('active', x === b)); }; return b; };
      const clear = h('button', { class: 'sl-btn', type: 'button', text: 'Clear', title: 'Clear selection (Esc)' }); clear.onclick = () => select.clear();
      const bar = h('div', { class: 'sl-toolbar' }, mk('arrow', 'Arrow', 'Click a point; Shift-click adds'), mk('box', 'Box', 'Drag a rectangle to select'), mk('lasso', 'Lasso', 'Draw a free shape to select'), clear, count);
      select.on((s) => { count.textContent = s.size ? `${s.size} selected` : ''; });
      return bar;
    },
    /** Apply the current selection to every element with data-i inside root (adds .sl-sel, dims the rest when any). */
    apply(root) {
      const any = selection.set.size > 0;
      root.querySelectorAll('[data-i]').forEach((el) => { const i = +el.getAttribute('data-i'); el.classList.toggle('sl-sel', selection.set.has(i)); el.classList.toggle('sl-dim', any && !selection.set.has(i)); });
      if (K.rows) { K.rows.applyStates(root); K.rows.install(root); } // row states ride along: hidden, colors, markers, labels, right-click menu
    },
    /**
     * bind(svgEl, { points: () => [{i, x, y}] in SVG units, plot:[x0,y0,x1,y1] })
     * Installs click (arrow), box and lasso handlers that update the shared selection.
     */
    bind(svgEl, opts) {
      const pt = (ev) => { const r = svgEl.getBoundingClientRect(); const vb = svgEl.viewBox.baseVal; return { x: (ev.clientX - r.left) * vb.width / r.width, y: (ev.clientY - r.top) * vb.height / r.height }; };
      const inRect = (p, R) => !R || (p.x >= R[0] && p.x <= R[2] && p.y >= R[1] && p.y <= R[3]);
      let gesture = null, shape = null;
      svgEl.addEventListener('pointerdown', (ev) => {
        if (ev.button !== 0 || selection.mode === 'arrow') return;
        const p = pt(ev); if (!inRect(p, opts.plot)) return;
        gesture = { mode: selection.mode, start: p, path: [p], additive: ev.shiftKey };
        shape = document.createElementNS(SVGNS, selection.mode === 'box' ? 'rect' : 'path'); shape.setAttribute('class', 'sl-marquee'); svgEl.append(shape);
        svgEl.setPointerCapture(ev.pointerId); ev.preventDefault(); ev.stopPropagation();
      }, true);
      svgEl.addEventListener('pointermove', (ev) => {
        if (!gesture) return; const p = pt(ev);
        if (gesture.mode === 'box') { const x = Math.min(p.x, gesture.start.x), y = Math.min(p.y, gesture.start.y); shape.setAttribute('x', x); shape.setAttribute('y', y); shape.setAttribute('width', Math.abs(p.x - gesture.start.x)); shape.setAttribute('height', Math.abs(p.y - gesture.start.y)); }
        else { gesture.path.push(p); shape.setAttribute('d', gesture.path.map((q, k) => (k ? 'L' : 'M') + q.x + ' ' + q.y).join('') + 'Z'); }
      });
      const finish = (ev) => {
        if (!gesture) return; const g = gesture; gesture = null; shape.remove(); shape = null;
        const pts = opts.points(); let ids;
        if (g.mode === 'box') { const p = pt(ev); const x0 = Math.min(p.x, g.start.x), x1 = Math.max(p.x, g.start.x), y0 = Math.min(p.y, g.start.y), y1 = Math.max(p.y, g.start.y); ids = pts.filter((q) => q.x >= x0 && q.x <= x1 && q.y >= y0 && q.y <= y1).map((q) => q.i); }
        else ids = pts.filter((q) => pointInPolygon(q, g.path)).map((q) => q.i);
        if (ids.length || !g.additive) select.toggle(ids, g.additive); else select.toggle([], true);
      };
      svgEl.addEventListener('pointerup', finish); svgEl.addEventListener('pointercancel', () => { gesture = null; shape && shape.remove(); shape = null; });
      svgEl.addEventListener('click', (ev) => {
        if (selection.mode !== 'arrow') return;
        const el = ev.target.closest && ev.target.closest('[data-i]');
        if (el) select.toggle([+el.getAttribute('data-i')], ev.shiftKey); else if (!ev.shiftKey) select.clear();
      });
    },
  };
  function pointInPolygon(p, poly) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i].x, yi = poly[i].y, xj = poly[j].x, yj = poly[j].y;
      if (((yi > p.y) !== (yj > p.y)) && (p.x < (xj - xi) * (p.y - yi) / (yj - yi) + xi)) inside = !inside;
    }
    return inside;
  }
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') select.clear(); });

  // ------------------------------------------------------------- data filter
  /**
   * Data Filter. state = { items: [ { column, levels:[...] } | { column, min, max } ] }
   * panel({ columns: [{name, type, levels?: [{value, count}], min?, max?}], state, onChange(state) }) -> element
   * predicate(state, getValue(rowIndex, column)) -> (rowIndex) => boolean
   * toToolArg(state) -> the `filter` array the server understands.
   */
  const filter = {
    panel({ columns, state, onChange }) {
      state.items = Array.isArray(state.items) ? state.items : [];
      const root = h('div', { class: 'sl-filter' });
      const render = () => {
        root.replaceChildren();
        const head = h('div', { class: 'sl-node-head' }, h('span', { class: 'sl-tri' }), h('span', { class: 'sl-title', text: 'Data Filter' }));
        const body = h('div', { class: 'sl-node-body' });
        const subsetNames = Object.keys((K.rows && K.rows._states && K.rows._states.subsets) || {}).filter((nm) => !state.items.some((it) => it.subset === nm));
        const pick = h('select', null, h('option', { value: '', text: 'Add filter column…' }), ...columns.filter((c) => !state.items.some((it) => it.column === c.name)).map((c) => h('option', { value: c.name, text: c.name })),
          ...subsetNames.map((nm) => h('option', { value: 'subset:' + nm, text: 'Subset: ' + nm })));
        pick.onchange = () => {
          if (pick.value.startsWith('subset:')) { state.items.push({ subset: pick.value.slice(7) }); render(); onChange(state); return; }
          const c = columns.find((x) => x.name === pick.value); if (!c) return; state.items.push(c.type === 'continuous' ? { column: c.name, min: c.min, max: c.max } : { column: c.name, levels: (c.levels || []).map((l) => l.value) }); render(); onChange(state); };
        const clear = h('button', { class: 'sl-btn', type: 'button', text: 'Clear' }); clear.onclick = () => { state.items = []; render(); onChange(state); };
        body.append(h('div', { class: 'sl-filter-bar' }, pick, clear));
        for (const it of state.items) {
          if (typeof it.subset === 'string') { // a named subset saved with row_states
            const rm = h('button', { class: 'sl-btn sl-x', type: 'button', text: '×', title: 'Remove' }); rm.onclick = () => { state.items = state.items.filter((x) => x !== it); render(); onChange(state); };
            const n = K.rows && K.rows._states && K.rows._states.subsets ? K.rows._states.subsets[it.subset] : null;
            body.append(h('div', { class: 'sl-filter-item' }, h('div', { class: 'sl-filter-head' }, h('span', { class: 'sl-type-rows' }), h('b', { text: 'Subset' }), rm), h('div', { class: 'sl-muted', text: `${it.subset}${n != null ? ` (${n} rows)` : ''}` })));
            continue;
          }
          if (Array.isArray(it.rows)) { // a subset made from a selection (K.rows): "n rows kept" or "n rows excluded"
            const rm = h('button', { class: 'sl-btn sl-x', type: 'button', text: '×', title: 'Remove' }); rm.onclick = () => { state.items = state.items.filter((x) => x !== it); render(); onChange(state); };
            body.append(h('div', { class: 'sl-filter-item' }, h('div', { class: 'sl-filter-head' }, h('span', { class: 'sl-type-rows' }), h('b', { text: 'Rows' }), rm),
              h('div', { class: 'sl-muted', text: `${it.rows.length} row${it.rows.length === 1 ? '' : 's'} ${it.exclude ? 'excluded' : 'kept'} (subset by selection)` })));
            continue;
          }
          const c = columns.find((x) => x.name === it.column); if (!c) continue;
          const rm = h('button', { class: 'sl-btn sl-x', type: 'button', text: '×', title: 'Remove' }); rm.onclick = () => { state.items = state.items.filter((x) => x !== it); render(); onChange(state); };
          const sec = h('div', { class: 'sl-filter-item' }, h('div', { class: 'sl-filter-head' }, h('span', { class: c.type === 'continuous' ? 'sl-type-cont' : 'sl-type-nom' }), h('b', { text: c.name }), rm));
          if (c.type === 'continuous') {
            const lo = h('input', { type: 'number', step: 'any', value: fmt.best(it.min ?? c.min) }), hi = h('input', { type: 'number', step: 'any', value: fmt.best(it.max ?? c.max) });
            const rlo = h('input', { type: 'range', min: c.min, max: c.max, step: (c.max - c.min) / 200 || 1, value: it.min ?? c.min }), rhi = h('input', { type: 'range', min: c.min, max: c.max, step: (c.max - c.min) / 200 || 1, value: it.max ?? c.max });
            const commit = () => { it.min = Math.min(+lo.value, +hi.value); it.max = Math.max(+lo.value, +hi.value); rlo.value = it.min; rhi.value = it.max; onChange(state); };
            lo.onchange = hi.onchange = commit; rlo.oninput = () => { lo.value = fmt.best(+rlo.value); }; rhi.oninput = () => { hi.value = fmt.best(+rhi.value); }; rlo.onchange = rhi.onchange = commit;
            sec.append(h('div', { class: 'sl-filter-range' }, lo, h('span', { class: 'sl-muted', text: 'to' }), hi), h('div', { class: 'sl-filter-sliders' }, rlo, rhi));
          } else {
            const list = h('div', { class: 'sl-filter-levels' });
            for (const l of c.levels || []) {
              const cb = h('input', { type: 'checkbox' }); cb.checked = it.levels.includes(l.value);
              cb.onchange = () => { it.levels = cb.checked ? [...it.levels, l.value] : it.levels.filter((v) => v !== l.value); onChange(state); };
              list.append(h('label', { class: 'sl-filter-level' }, cb, h('span', { text: l.value }), h('span', { class: 'sl-muted', text: l.count != null ? ` (${l.count})` : '' })));
            }
            const all = h('button', { class: 'sl-btn', type: 'button', text: 'All' }); all.onclick = () => { it.levels = (c.levels || []).map((l) => l.value); render(); onChange(state); };
            const none = h('button', { class: 'sl-btn', type: 'button', text: 'None' }); none.onclick = () => { it.levels = []; render(); onChange(state); };
            sec.append(list, h('div', { class: 'sl-filter-bar' }, all, none));
          }
          body.append(sec);
        }
        root.append(h('div', { class: 'sl-node' }, head, body));
        head.onclick = () => root.firstChild.classList.toggle('collapsed');
      };
      render();
      return root;
    },
    predicate(state, getValue) {
      const items = (state && state.items) || [];
      if (!items.length) return () => true;
      const subsetRows = (K.rows && K.rows._states && K.rows._states.subset_rows) || {};
      const excluded = new Set((K.rows && K.rows._states && K.rows._states.excluded_rows) || []); // frame-side tiles honor Exclude too
      const rowSets = items.map((it) => (Array.isArray(it.rows) ? new Set(it.rows) : typeof it.subset === 'string' ? new Set(subsetRows[it.subset] || []) : null));
      if (!items.length && !excluded.size) return () => true;
      return (i) => !excluded.has(i) && items.every((it, k) => {
        if (rowSets[k]) return rowSets[k].has(i) !== !!it.exclude;
        const v = getValue(i, it.column);
        if (v == null) return false;
        if (Array.isArray(it.levels)) return it.levels.includes(String(v));
        return (it.min == null || v >= it.min) && (it.max == null || v <= it.max);
      });
    },
    toToolArg(state) { const items = (state && state.items) || []; return items.length ? items.map((it) => typeof it.subset === 'string' ? { subset: it.subset } : Array.isArray(it.rows) ? { rows: it.rows, ...(it.exclude ? { exclude: true } : {}) } : Array.isArray(it.levels) ? { column: it.column, in: it.levels } : { column: it.column, min: it.min, max: it.max }) : undefined; },
    /** Panel state from a tool `filter` argument (the inverse of toToolArg); tiles rebuild their state from the saved spec with this. */
    fromToolArg(filter) {
      const arr = Array.isArray(filter) ? filter : filter ? [filter] : [];
      return { items: arr.map((x) => (typeof x.subset === 'string' ? { subset: x.subset } : Array.isArray(x.rows) ? { rows: [...x.rows], exclude: !!x.exclude } : Array.isArray(x.in) ? { column: x.column, levels: [...x.in] } : { column: x.column, min: x.min, max: x.max })) };
    },
    /** Column descriptors for the panel from raw columns {name: array} and meta [{name,type}]. */
    describe(columnsObj, meta) {
      return meta.map((m) => {
        const arr = columnsObj[m.name] || [];
        if (m.type === 'continuous') { const v = arr.filter((x) => typeof x === 'number'); return { name: m.name, type: m.type, min: v.length ? Math.min(...v) : 0, max: v.length ? Math.max(...v) : 1 }; }
        const counts = new Map(); for (const x of arr) if (x != null) counts.set(String(x), (counts.get(String(x)) || 0) + 1);
        return { name: m.name, type: m.type, levels: [...counts.entries()].sort((a, b) => a[0] < b[0] ? -1 : 1).map(([value, count]) => ({ value, count })) };
      });
    },
  };

  // ------------------------------------------------------------- linked rows table, row states, subsets, export
  /**
   * A data table inside a report. rows.panel({ table, ids, states, dataset, ctx, rerun, spec, onSubset, title, open })
   *   table = { names, rows, nrow, limit? } (the server's _table): rows[i] is one row and i is the row index the plots carry
   *   in data-i, so the table and the plots share one selection (Shift or Ctrl adds). ids[i] is the row's number in the
   *   unfiltered table (null = identity). states is the server's _row_states (hidden, colors, markers, labeled by position,
   *   subsets, counts). dataset is the id; ctx.callTool runs the row_states, subset_table and export_table tools; rerun()
   *   asks the tile to rerun with the same spec (server tiles) or redraw (frame-only tiles); spec() returns the tile's
   *   current spec for the export's saved views; onSubset({ rows, exclude }) adds a row item to the Data Filter.
   * Row states: excluded rows leave every analysis, hidden rows leave the point plots, colors, markers and
   * labels decorate points. rows.applyStates(root) decorates every [data-i] element; K.select.apply calls it.
   */
  const SHAPES = { square: (r) => `M${-r},${-r}h${2 * r}v${2 * r}h${-2 * r}Z`, diamond: (r) => `M0,${-1.3 * r}L${1.3 * r},0L0,${1.3 * r}L${-1.3 * r},0Z`, triangle: (r) => `M0,${-1.4 * r}L${1.3 * r},${r}L${-1.3 * r},${r}Z`, plus: (r) => `M${-1.3 * r},0h${2.6 * r}M0,${-1.3 * r}v${2.6 * r}`, x: (r) => `M${-r},${-r}L${r},${r}M${-r},${r}L${r},${-r}` };
  const PALETTE = window.StemleafKit.palette.slice(0, 12);
  const MARKER_NAMES = ['circle', 'square', 'diamond', 'triangle', 'plus', 'x'];
  function popMenu(anchor, items) { // a small in-page menu under an element; items: { label, onClick, swatch?, shape?, disabled?, hr? }
    document.querySelectorAll('.sl-pop').forEach((e) => e.remove());
    const list = h('div', { class: 'sl-pop sl-menu', role: 'menu' });
    for (const it of items) {
      if (it.hr) { list.append(h('div', { class: 'sl-menu-hr' })); continue; }
      const el = h('div', { class: 'sl-pop-item' + (it.disabled ? ' disabled' : ''), role: 'menuitem' });
      if (it.swatch) el.append(h('span', { class: 'sl-swatch', style: { background: it.swatch } }));
      if (it.shape) { const sv = S.create(14, 14); sv.setAttribute('class', 'sl-shape'); const p = it.shape === 'circle' ? S.el('circle', { cx: 7, cy: 7, r: 4 }) : S.el('path', { d: SHAPES[it.shape](4), transform: 'translate(7 7)' }); sv.append(p); el.append(sv); }
      el.append(h('span', { text: it.label }));
      if (!it.disabled) el.addEventListener('mousedown', (ev) => { ev.preventDefault(); ev.stopPropagation(); list.remove(); it.onClick(); });
      list.append(el);
    }
    document.body.append(list);
    const r = anchor.getBoundingClientRect(); list.style.font = getComputedStyle(anchor).font;
    list.style.top = (window.scrollY + r.bottom + 1) + 'px'; list.style.left = (window.scrollX + Math.max(0, Math.min(r.left, window.innerWidth - list.offsetWidth - 4))) + 'px';
    const close = (ev) => { if (!list.contains(ev.target)) { list.remove(); document.removeEventListener('mousedown', close, true); } };
    setTimeout(() => document.addEventListener('mousedown', close, true), 0);
    return list;
  }
  const rows = {
    _open: {}, _states: null, _ids: null, _ctx: null, _rerun: null, _dataset: null,
    /** Called by the kit whenever a result arrives (kit.js) so the plots can be decorated before the tile draws. */
    setStates(rs, ids) { rows._states = rs || null; rows._ids = Array.isArray(ids) ? ids : null; },
    tableFrom(sc) { return { table: sc && sc._table ? sc._table : null, ids: sc && Array.isArray(sc._row_ids) ? sc._row_ids : null, states: sc ? sc._row_states || null : null, dataset: sc ? (sc.dataset || (sc._spec && sc._spec.dataset) || null) : null }; },
    rowNo(i) { return (rows._ids ? rows._ids[i] : i) + 1; },
    /** Positions (plot indexes) of the current selection as row numbers in the unfiltered table. */
    selectedRowIds() { return [...select.get()].map((i) => (rows._ids ? rows._ids[i] : i)).filter((v) => v != null).sort((a, b) => a - b); },
    _fromIds(states, subsets, ids) { // the row_states tool answers in row numbers; the plots work in positions
      const pos = new Map(); (ids || Array.from({ length: (rows._states && rows._states.counts ? rows._states.counts.total : 0) }, (_, i) => i)).forEach((id, p) => pos.set(id, p));
      const map = (arr) => (arr || []).filter((id) => pos.has(id)).map((id) => pos.get(id)).sort((a, b) => a - b);
      const obj = (o) => { const out = {}; for (const [id, v] of Object.entries(o || {})) if (pos.has(+id)) out[pos.get(+id)] = v; return out; };
      const counts = { total: pos.size + (states.excluded || []).length, excluded: (states.excluded || []).length, hidden: (states.hidden || []).length, colored: Object.keys(states.colors || {}).length, marked: Object.keys(states.markers || {}).length, labeled: (states.labeled || []).length };
      const sub = {}; for (const [k, v] of Object.entries(subsets || {})) sub[k] = v.length;
      return { hidden: map(states.hidden), labeled: map(states.labeled), colors: obj(states.colors), markers: obj(states.markers), subsets: sub, subset_rows: subsets || {}, excluded_rows: (states.excluded || []).slice(), counts };
    },
    /** Decorates every [data-i] element under root from the current states; table rows get their own marks. */
    applyStates(root) {
      const rs = rows._states; if (!rs || !root || !root.querySelectorAll) return;
      const hidden = new Set(rs.hidden || []), labeled = new Set(rs.labeled || []);
      root.querySelectorAll('[data-i]').forEach((el) => {
        if (el.classList.contains('sl-marker') || el.classList.contains('sl-pt-label')) return;
        const i = +el.getAttribute('data-i'); const color = rs.colors && rs.colors[i]; const shape = rs.markers && rs.markers[i];
        if (el.tagName === 'TR') {
          el.classList.toggle('sl-row-hidden', hidden.has(i)); el.classList.toggle('sl-row-labeled', labeled.has(i));
          const cell = el.firstElementChild; if (cell) { cell.style.boxShadow = color ? `inset 4px 0 0 ${color}` : ''; cell.title = [hidden.has(i) ? 'hidden' : '', labeled.has(i) ? 'labeled' : '', shape ? 'marker ' + shape : ''].filter(Boolean).join(', '); }
          return;
        }
        el.classList.toggle('sl-hidden', hidden.has(i));
        if (color) { el.style.fill = color; el.style.stroke = color; el.classList.add('sl-colored'); }
        else if (el.classList.contains('sl-colored')) { el.style.fill = ''; el.style.stroke = ''; el.classList.remove('sl-colored'); }
        rows._marker(el, shape && shape !== 'circle' ? shape : null, hidden.has(i));
        rows._label(el, labeled.has(i) && !hidden.has(i) ? String(rows.rowNo(i)) : null);
      });
    },
    _marker(el, shape, hiddenToo) { // replaces an SVG circle by a path of the marker shape, keeping data-i for selection
      if (el.tagName !== 'circle' || !el.ownerSVGElement) return;
      const old = el._marker;
      if (!shape) { if (old) { old.remove(); el._marker = null; el.classList.remove('sl-has-marker'); } return; }
      const cx = +el.getAttribute('cx'), cy = +el.getAttribute('cy'), r = +el.getAttribute('r') || 3;
      const p = old || S.el('path', { 'data-i': el.getAttribute('data-i') });
      p.setAttribute('d', SHAPES[shape](r)); p.setAttribute('transform', `translate(${cx} ${cy})`); p.setAttribute('class', `${el.getAttribute('class') || ''} sl-marker sl-marker-${shape}`.trim());
      p.style.fill = el.style.fill || ''; p.style.stroke = el.style.stroke || p.style.fill || ''; p.classList.toggle('sl-hidden', !!hiddenToo); p.classList.toggle('sl-sel', el.classList.contains('sl-sel')); p.classList.toggle('sl-dim', el.classList.contains('sl-dim'));
      if (!old) { el.after(p); el._marker = p; el.classList.add('sl-has-marker'); }
    },
    _label(el, text) {
      if (!el.ownerSVGElement) return;
      const old = el._labelEl;
      if (!text) { if (old) { old.remove(); el._labelEl = null; } return; }
      let x, y;
      if (el.tagName === 'circle') { x = +el.getAttribute('cx') + (+el.getAttribute('r') || 3) + 3; y = +el.getAttribute('cy') + 3.5; }
      else if (el.tagName === 'rect') { x = +el.getAttribute('x') + (+el.getAttribute('width') || 0) + 3; y = +el.getAttribute('y') + (+el.getAttribute('height') || 0) / 2 + 3.5; }
      else return;
      const t = old || S.el('text', { class: 'sl-pt-label', 'data-i': el.getAttribute('data-i') });
      t.setAttribute('x', x); t.setAttribute('y', y); t.textContent = text;
      if (!old) { (el._marker || el).after(t); el._labelEl = t; }
    },
    /** Runs the row_states tool, mirrors the answer into the current states, then asks the tile to rerun or redraw. */
    async act(args) {
      const ctx = rows._ctx; if (!ctx || !ctx.callTool) { ctx && ctx.status && ctx.status('Row states need a live connection or the embedded engine.'); return null; }
      try {
        const r = await ctx.callTool('row_states', { dataset: rows._dataset, ...args });
        const sc = r && r.structuredContent;
        if (r && r.isError) { ctx.status && ctx.status('Row states: ' + (r.content && r.content[0] ? r.content[0].text : 'failed')); return null; }
        if (sc && sc.states) rows._states = rows._fromIds(sc.states, sc.subsets, rows._ids);
        select.clear();
        if (rows._rerun) await rows._rerun();
        return sc;
      } catch (e) { ctx.status && ctx.status('Row states failed: ' + (e && e.message)); return null; }
    },
    /** The toolbar alone (the Data Table tile is itself the table). */
    toolbar({ ctx, dataset, ids, rerun, spec = null, onSubset = null, compact = false }) {
      rows._ctx = ctx; rows._rerun = rerun; rows._dataset = dataset; if (ids !== undefined) rows._ids = ids;
      const rs = () => rows._states || { counts: {}, subsets: {}, subset_rows: {} };
      const sel = () => rows.selectedRowIds();
      const btn = (label, title, onClick, cls = '') => { const b = h('button', { class: 'sl-btn ' + cls, type: 'button', text: label, title }); b.onclick = onClick; return b; };
      const needSel = [];
      const keep = onSubset ? btn('Keep selected', 'Data Filter: keep only the selected rows', () => { const s = [...select.get()]; if (s.length) onSubset({ rows: s.map((i) => (rows._ids ? rows._ids[i] : i)).sort((a, b) => a - b), exclude: false }); }) : null;
      const excl = btn('Exclude', 'Exclude the selected rows from every analysis (row state)', () => rows.act({ excluded: { rows: sel() } }));
      const hide = btn('Hide', 'Hide the selected rows in point plots; they stay in the statistics', () => rows.act({ hidden: { rows: sel() } }));
      const label = btn('Label', 'Show the row number next to the selected points', () => rows.act({ labeled: { rows: sel() } }));
      const color = btn('Color ▾', 'Color the selected points', () => popMenu(color, [...PALETTE.map((c) => ({ label: c, swatch: c, onClick: () => rows.act({ color: { rows: sel(), value: c } }) })), { hr: true }, { label: 'No color', onClick: () => rows.act({ color: { rows: sel(), value: null } }) }]));
      const marker = btn('Marker ▾', 'Marker shape for the selected points', () => popMenu(marker, [...MARKER_NAMES.map((m) => ({ label: m, shape: m, onClick: () => rows.act({ marker: { rows: sel(), value: m === 'circle' ? null : m } }) }))]));
      needSel.push(keep, excl, hide, label, color, marker);
      const states = h('span', { class: 'sl-muted sl-rows-count' });
      const more = btn('Rows ▾', 'Include, unhide, clear states', () => { const c = rs().counts || {}; popMenu(more, [
        { label: `Include all (${c.excluded || 0} excluded)`, disabled: !c.excluded, onClick: () => rows.act({ clear: ['excluded'] }) },
        { label: `Unhide all (${c.hidden || 0} hidden)`, disabled: !c.hidden, onClick: () => rows.act({ clear: ['hidden'] }) },
        { label: 'Clear labels', disabled: !c.labeled, onClick: () => rows.act({ clear: ['labeled'] }) },
        { label: 'Clear colors and markers', disabled: !(c.colored || c.marked), onClick: () => rows.act({ clear: ['colors', 'markers'] }) },
        { hr: true }, { label: 'Clear every row state', disabled: !(c.excluded || c.hidden || c.labeled || c.colored || c.marked), onClick: () => rows.act({ clear: ['all'] }) }]); });
      const nameBox = h('input', { type: 'text', placeholder: 'subset name', maxlength: '80', class: 'sl-rows-name', hidden: '' });
      const saveSubset = () => { const nm = nameBox.value.trim(); const s = sel(); if (!nm || !s.length) return; nameBox.hidden = true; rows.act({ subset: { name: nm, rows: s } }); };
      nameBox.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') saveSubset(); if (ev.key === 'Escape') nameBox.hidden = true; });
      const subsets = btn('Subsets ▾', 'Saved row selections', () => { const subs = rs().subset_rows || {}; const items = [{ label: 'Save selection as subset…', disabled: !select.size(), onClick: () => { nameBox.hidden = false; nameBox.value = `Selection ${Object.keys(subs).length + 1}`; nameBox.focus(); nameBox.select(); } }];
        const names = Object.keys(subs); if (names.length) items.push({ hr: true });
        for (const nm of names) items.push({ label: `${nm} (${subs[nm].length}): select`, onClick: () => { const pos = new Map(); (rows._ids || Array.from({ length: rs().counts.total || 0 }, (_, i) => i)).forEach((id, p) => pos.set(id, p)); select.replace(subs[nm].map((id) => pos.get(id)).filter((p) => p != null)); } },
          { label: `   ↗ open "${nm}" as a new table`, onClick: async () => { if (!ctx.callTool) return; const r = await ctx.callTool('subset_table', { dataset, subset: nm }); const sc = r && r.structuredContent; if (sc && sc.id) { ctx.status(`Subset "${nm}" opened as table ${sc.id} (${sc.nrow} rows): ask Claude for a tile on ${sc.id}.`); if (window.StemleafKit.chat) window.StemleafKit.chat.pushNote(`The user opened subset "${nm}" of ${dataset} as a new table ${sc.id} (${sc.nrow} rows) and may want analyses on ${sc.id}.`, spec ? spec() : {}, { nrow: sc.nrow }, false); } else ctx.status('Could not open the subset as a table' + (r && r.content && r.content[0] ? ': ' + r.content[0].text : '.')); } },
          { label: `   × remove "${nm}"`, onClick: () => rows.act({ subset: { remove: nm } }) });
        popMenu(subsets, items); });
      const exportBtn = btn('Export ▾', 'Save this table with its row states and subsets', () => popMenu(exportBtn, [
        { label: 'CSV and workspace (JSON)', onClick: () => rows.exportTable('both') }, { label: 'CSV only', onClick: () => rows.exportTable('csv') }, { label: 'Workspace (JSON) only', onClick: () => rows.exportTable('json') },
        { hr: true }, { label: 'Copy CSV to clipboard', onClick: () => rows.exportTable('csv', true) }]));
      rows._spec = spec;
      const analyzeBtn = K.analyze ? K.analyze.button({ ctx, dataset }) : null; // the Analyze menu, on every tile
      const bar1 = h('div', { class: 'sl-filter-bar sl-rows-bar' }, analyzeBtn, ...needSel.filter(Boolean));
      const bar2 = h('div', { class: 'sl-filter-bar sl-rows-bar' }, more, subsets, exportBtn, nameBox, states);
      const refresh = () => {
        const n = select.size(); for (const b of needSel) if (b) b.disabled = !n;
        const c = rs().counts || {}; const bits = []; if (c.excluded) bits.push(`${c.excluded} excluded`); if (c.hidden) bits.push(`${c.hidden} hidden`); if (c.labeled) bits.push(`${c.labeled} labeled`); if (c.colored) bits.push(`${c.colored} colored`);
        const ns = Object.keys(rs().subsets || {}).length; if (ns) bits.push(`${ns} subset${ns === 1 ? '' : 's'}`);
        states.textContent = (n ? `${n} selected` : '') + (bits.length ? (n ? ' · ' : '') + bits.join(' · ') : '');
      };
      let connected = false;
      const off = select.on(() => { if (bar1.isConnected) connected = true; else if (connected) { off(); return; } refresh(); });
      refresh();
      return compact ? bar1 : h('div', { class: 'sl-rows-bars' }, bar1, bar2);
    },
    async exportTable(format, copyOnly = false) {
      const ctx = rows._ctx; if (!ctx || !ctx.callTool) return;
      const views = rows._spec ? [{ tool: ctx.toolName, spec: rows._spec() || {} }] : [];
      const r = await ctx.callTool('export_table', { dataset: rows._dataset, format: copyOnly ? 'csv' : format, views, ...(copyOnly ? { save: false } : {}) });
      const sc = r && r.structuredContent; if (!sc || r.isError) { ctx.status('Export failed' + (r && r.content && r.content[0] ? ': ' + r.content[0].text : '.')); return; }
      const files = sc.files || [];
      if (copyOnly) { const csv = files.find((f) => f.type === 'text/csv'); if (csv && csv.text) { try { await navigator.clipboard.writeText(csv.text); ctx.status(`CSV copied to the clipboard (${csv.bytes} bytes).`); } catch (_) { ctx.status('The clipboard is not available here; ask Claude to save the export.'); } } return; }
      if (sc.saved_to) { ctx.status(`Saved ${files.map((f) => f.path || f.name).join(' and ')}`); return; }
      let downloaded = 0;
      for (const f of files) { if (!f.text) continue; try { const a = h('a', { download: f.name, href: URL.createObjectURL(new Blob([f.text], { type: f.type })) }); document.body.append(a); a.click(); a.remove(); downloaded++; } catch (_) { /* downloads are blocked in some hosts */ } }
      ctx.status(`${files.map((f) => f.name).join(' and ')} returned${downloaded ? ' (download started)' : ''}; Claude has the files too and can save them.`);
      if (window.StemleafKit.chat) window.StemleafKit.chat.pushNote(`The user exported ${rows._dataset} with its row states as ${files.map((f) => f.name).join(' and ')}; save the export_table result blocks under those names if asked.`, rows._spec ? rows._spec() : {}, {}, false);
    },
    /** Right-click on any point or table row: row states for that row (or for the selection when it is part of it). */
    install(root) {
      if (!root || root._rowsMenu) return; root._rowsMenu = true;
      root.addEventListener('contextmenu', (ev) => {
        const el = ev.target.closest && ev.target.closest('[data-i]'); if (!el || !rows._ctx || !rows._ctx.callTool) return;
        ev.preventDefault();
        const i = +el.getAttribute('data-i'); const inSel = select.has(i) && select.size() > 1;
        const target = inSel ? rows.selectedRowIds() : [rows._ids ? rows._ids[i] : i]; const what = inSel ? `${select.size()} selected rows` : `row ${rows.rowNo(i)}`;
        const rs = rows._states || {}; const hiddenNow = (rs.hidden || []).includes(i), labeledNow = (rs.labeled || []).includes(i);
        const anchor = h('span', { style: { position: 'fixed', left: ev.clientX + 'px', top: ev.clientY + 'px' } }); document.body.append(anchor);
        popMenu(anchor, [
          { label: `Exclude ${what}`, onClick: () => rows.act({ excluded: { rows: target } }) },
          { label: `${hiddenNow ? 'Unhide' : 'Hide'} ${what}`, onClick: () => rows.act({ hidden: { rows: target, on: !hiddenNow } }) },
          { label: `${labeledNow ? 'Unlabel' : 'Label'} ${what}`, onClick: () => rows.act({ labeled: { rows: target, on: !labeledNow } }) },
          { hr: true },
          ...PALETTE.slice(0, 4).map((c) => ({ label: `Color ${what}`, swatch: c, onClick: () => rows.act({ color: { rows: target, value: c } }) })),
          ...['square', 'diamond', 'triangle', 'x'].map((m) => ({ label: `Marker ${m}`, shape: m, onClick: () => rows.act({ marker: { rows: target, value: m } }) })),
          { hr: true }, { label: `Clear states of ${what}`, onClick: () => rows.act({ color: { rows: target, value: null }, marker: { rows: target, value: null }, labeled: { rows: target, on: false }, hidden: { rows: target, on: false } }) },
        ]);
        setTimeout(() => anchor.remove(), 0);
      });
    },
    panel({ table, ids = null, states = null, dataset = null, ctx = null, rerun = null, spec = null, title = 'Rows', onSubset = null, open = null, maxShown = 1000 }) {
      if (states) rows._states = states; if (ids !== undefined) rows._ids = ids;
      const root = h('div', { class: 'sl-rows' });
      const c = (rows._states && rows._states.counts) || {};
      const head = h('div', { class: 'sl-node-head' }, h('span', { class: 'sl-tri' }), h('span', { class: 'sl-title', text: `${title} (${table ? table.nrow : 0}${c.excluded ? `, ${c.excluded} excluded` : ''})` }));
      const body = h('div', { class: 'sl-node-body' });
      const isOpen = open == null ? !!rows._open[title] : open;
      const node = h('div', { class: 'sl-node' + (isOpen ? '' : ' collapsed') }, head, body);
      head.onclick = () => { node.classList.toggle('collapsed'); rows._open[title] = !node.classList.contains('collapsed'); };
      root.append(node);
      if (!table) { body.append(h('div', { class: 'sl-muted', text: 'No row data came with this result.' })); return root; }
      body.append(rows.toolbar({ ctx, dataset, ids, rerun, spec, onSubset }));
      if (!table.rows) { body.append(h('div', { class: 'sl-muted', text: `${table.nrow} rows; the linked table is shown for up to ${table.limit} rows. Narrow the data with the Data Filter.` })); return root; }
      const onlyBox = h('input', { type: 'checkbox' }); const only = h('label', { class: 'sl-rows-only' }, onlyBox, h('span', { text: 'Selected only' }));
      const thead = h('thead', null, h('tr', null, h('th', { class: 'rownum', text: '' }), ...table.names.map((n) => h('th', { text: n }))));
      const trs = table.rows.slice(0, maxShown).map((r, i) => {
        const tr = h('tr', { 'data-i': i }, h('td', { class: 'rownum', text: rows.rowNo(i) }), ...r.map((v) => h('td', { class: typeof v === 'number' ? 'num' : null, text: v == null ? '•' : typeof v === 'number' ? fmt.best(v) : String(v) })));
        tr.addEventListener('click', (ev) => select.toggle([i], ev.shiftKey || ev.ctrlKey || ev.metaKey));
        return tr;
      });
      const wrap = h('div', { class: 'sl-rows-wrap' }, h('table', { class: 'sl-table sl-rows-table' }, thead, h('tbody', null, ...trs)));
      body.append(h('div', { class: 'sl-filter-bar' }, only), wrap);
      if (table.rows.length > maxShown) body.append(h('div', { class: 'sl-muted', text: `first ${maxShown} of ${table.rows.length} rows shown` }));
      if (table.truncated_columns) body.append(h('div', { class: 'sl-muted', text: `${table.truncated_columns} more column${table.truncated_columns === 1 ? '' : 's'} not shown` }));
      const refresh = () => { const s = select.get(); for (const tr of trs) tr.hidden = onlyBox.checked && !s.has(+tr.getAttribute('data-i')); };
      onlyBox.addEventListener('change', refresh);
      let connected = false;
      const off = select.on(() => {
        if (root.isConnected) connected = true; else if (connected) { off(); return; }
        refresh(); const first = trs.find((tr) => select.has(+tr.getAttribute('data-i'))); if (first && !node.classList.contains('collapsed')) first.scrollIntoView({ block: 'nearest' });
      });
      rows.applyStates(wrap); rows.install(wrap);
      return root;
    },
  };

  K.axes = { state: axesState, bind: bindAxes, dialog: axisDialog, menu: axisMenu, ticks: axisTicks, format: axisFormat, decorate, revertScale, revertAxis };
  K.select = select;
  K.filter = filter;
  K.rows = rows;
  K.popMenu = popMenu;
  if (window.StemleafPlatforms && !K.analyze) window.StemleafPlatforms.install(K);
})();
