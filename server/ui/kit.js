/* Stemleaf frame kit. Inlined into every tile HTML by lib/ui.mjs (placeholder /*__KIT_JS__*\/).
   Exposes window.StemleafKit: number formatting in the report style, DOM builders for outline nodes and statistical
   tables, SVG helpers for the plots the tiles draw, a launch panel, and the ext-apps App bootstrap. No network. */
(function () {
  'use strict';
  const SVGNS = 'http://www.w3.org/2000/svg';

  // ---------- number formatting (report look) ----------
  function trimZeros(s) { return s.includes('.') ? s.replace(/\.?0+$/, '') : s; }
  const fmt = {
    best(x) { // "Best" format: up to 7 significant digits
      if (x == null || Number.isNaN(x)) return '';
      if (x === 0) return '0';
      const a = Math.abs(x);
      if (a >= 1e9 || a < 1e-5) return x.toExponential(4).replace('e+', 'e');
      return trimZeros(x.toPrecision(7));
    },
    fixed(x, d) { return x == null || Number.isNaN(x) ? '' : Number(x).toFixed(d); },
    f2(x) { return fmt.fixed(x, 2); }, f4(x) { return fmt.fixed(x, 4); }, f6(x) { return fmt.fixed(x, 6); },
    int(x) { return x == null ? '' : String(Math.round(x)); },
    pct(x, d = 1) { return x == null ? '' : `${Number(x).toFixed(d)}%`; },
    p(p) { // <.0001* ; 0.0351* ; 0.5388
      if (p == null || Number.isNaN(p)) return '';
      const star = p < 0.05 ? '*' : '';
      if (p < 0.0001) return `<.0001${star}`;
      return `${p.toFixed(4)}${star}`;
    },
  };

  // ---------- DOM ----------
  function h(tag, attrs, ...children) {
    const e = document.createElement(tag);
    if (attrs) for (const [k, v] of Object.entries(attrs)) {
      if (v == null) continue;
      if (k === 'class') e.className = v;
      else if (k === 'style' && typeof v === 'object') Object.assign(e.style, v);
      else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k === 'text') e.textContent = v;
      else e.setAttribute(k, v);
    }
    for (const c of children.flat()) if (c != null) e.append(c.nodeType ? c : document.createTextNode(String(c)));
    return e;
  }
  /** Outline node: flat header bar with a cyan rule and a disclosure chevron, collapsible body. */
  function node(title, body, opts = {}) {
    const tri = h('span', { class: 'sl-tri', 'aria-hidden': 'true' });
    const head = h('div', { class: 'sl-node-head', role: 'button', tabindex: '0' }, tri, h('span', { class: 'sl-title', text: title }));
    const bodyEl = h('div', { class: 'sl-node-body' }, ...(Array.isArray(body) ? body : [body]));
    const el = h('div', { class: 'sl-node' + (opts.collapsed ? ' collapsed' : '') }, head, bodyEl);
    const toggle = () => el.classList.toggle('collapsed');
    head.addEventListener('click', toggle);
    head.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); toggle(); } });
    return el;
  }
  function row(...children) { return h('div', { class: 'sl-row' }, ...children); }
  /**
   * Statistical table. columns: [{ key, label, align: 'text'|'num'|'p', fmt?: fn }], rows: array of objects.
   * A row may carry `_bold: true`.
   */
  function table({ columns, rows, caption }) {
    const thead = h('thead', null, h('tr', null, ...columns.map((c) => h('th', { class: c.align === 'num' || c.align === 'p' ? 'num' : null, text: c.label }))));
    const tbody = h('tbody', null, ...rows.map((r) => h('tr', { class: r._bold ? 'bold' : null }, ...columns.map((c) => {
      const v = r[c.key];
      const txt = c.fmt ? c.fmt(v, r) : (c.align === 'p' ? fmt.p(v) : c.align === 'num' ? fmt.best(v) : (v ?? ''));
      const cls = c.align === 'num' ? 'num' : c.align === 'p' ? 'num p' : null;
      const td = h('td', { class: cls }, txt);
      if (c.align === 'p' && typeof v === 'number' && v < 0.05) td.classList.add('sig');
      return td;
    }))));
    return h('table', { class: 'sl-table' }, caption ? h('caption', { text: caption }) : null, thead, tbody);
  }
  /** Two-column label/value table (label and value per row). rows: [[label, valueText]] */
  function kv(rows) {
    return h('table', { class: 'sl-table sl-kv' }, h('tbody', null, ...rows.map(([k, v]) => h('tr', null, h('th', { text: k }), h('td', { class: 'num', text: v })))));
  }

  // ---------- SVG ----------
  function sel(tag, attrs) { const e = document.createElementNS(SVGNS, tag); if (attrs) for (const [k, v] of Object.entries(attrs)) if (v != null) e.setAttribute(k, v); return e; }
  function create(w, hgt, cls) { const s = sel('svg', { viewBox: `0 0 ${w} ${hgt}`, width: w, height: hgt, class: 'sl-svg ' + (cls || '') }); return s; }
  function linear(domain, range) {
    const [d0, d1] = domain, [r0, r1] = range; const span = d1 - d0 || 1;
    const f = (v) => r0 + (v - d0) / span * (r1 - r0);
    f.invert = (p) => d0 + (p - r0) / (r1 - r0) * span;
    f.domain = domain; f.range = range;
    f.ticks = (n = 6) => niceTicks(d0, d1, n);
    return f;
  }
  function niceTicks(min, max, count) {
    if (min > max) [min, max] = [max, min]; // reversed domains (Axis Settings, Reverse Order)
    if (!(max > min)) return [min];
    const raw = (max - min) / Math.max(1, count); const mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const norm = raw / mag; const step = (norm >= 5 ? 10 : norm >= 2 ? 5 : norm >= 1 ? 2 : 1) * mag;
    // the tolerance is relative to the step (an absolute 1e-9 is larger than the whole range of 1e-300 data, and then v += step never moves),
    // the first tick is found by index, and the count is capped, so a degenerate range can neither hang nor flood the frame
    const out = []; const first = Math.ceil(min / step - 1e-9), tol = step * 1e-9;
    for (let i = first; out.length < 1000; i++) { const v = i * step; if (!(v <= max + tol)) break; const t = +v.toPrecision(10); if (out[out.length - 1] !== t) out.push(t); }
    return out.length ? out : [min];
  }
  /** Pads a numeric domain by 5% each side, like the usual axis defaults. */
  function pad(domain, f = 0.05) { const [a, b] = domain; const s = (b - a) || Math.abs(a) || 1; return [a - s * f, b + s * f]; }
  function axisX(svg, sx, y, opts = {}) {
    const g = sel('g', { class: 'sl-axis' });
    g.append(sel('line', { x1: sx.range[0], x2: sx.range[1], y1: y, y2: y }));
    const tl = opts.ticks || sx.ticks(opts.count || 6); g.__axis = 'x'; g.__scale = sx; g.__pos = y; g.__ticks = tl.slice(); g.__fmt = opts.format || fmt.best; // read by K.axes.decorate
    for (const t of tl) {
      const x = sx(t); g.append(sel('line', { x1: x, x2: x, y1: y, y2: y + 4 }));
      const tx = sel('text', { x, y: y + 14, 'text-anchor': 'middle' }); tx.textContent = (opts.format || fmt.best)(t); g.append(tx);
    }
    if (opts.label) { const l = sel('text', { x: (sx.range[0] + sx.range[1]) / 2, y: y + 28, 'text-anchor': 'middle', class: 'sl-axis-label' }); l.textContent = opts.label; g.append(l); }
    svg.append(g); return g;
  }
  function axisY(svg, sy, x, opts = {}) {
    const g = sel('g', { class: 'sl-axis' });
    g.append(sel('line', { x1: x, x2: x, y1: sy.range[0], y2: sy.range[1] }));
    const tl = opts.ticks || sy.ticks(opts.count || 6); g.__axis = 'y'; g.__scale = sy; g.__pos = x; g.__ticks = tl.slice(); g.__fmt = opts.format || fmt.best;
    for (const t of tl) {
      const y = sy(t); g.append(sel('line', { x1: x - 4, x2: x, y1: y, y2: y }));
      const tx = sel('text', { x: x - 6, y: y + 3, 'text-anchor': 'end' }); tx.textContent = (opts.format || fmt.best)(t); g.append(tx);
    }
    if (opts.label) { const mid = (sy.range[0] + sy.range[1]) / 2; const l = sel('text', { x: x - 38, y: mid, 'text-anchor': 'middle', transform: `rotate(-90 ${x - 38} ${mid})`, class: 'sl-axis-label' }); l.textContent = opts.label; g.append(l); }
    svg.append(g); return g;
  }
  function points(svg, xs, ys, sx, sy, opts = {}) {
    const g = sel('g', { class: 'sl-pts' });
    for (let i = 0; i < xs.length; i++) {
      const c = sel('circle', { cx: sx(xs[i]), cy: sy(ys[i]), r: opts.r || 2.6, class: 'sl-pt' + (opts.cls ? ' ' + opts.cls : '') });
      if (opts.onClick) c.addEventListener('click', () => opts.onClick(i));
      if (opts.title) { const t = sel('title'); t.textContent = opts.title(i); c.append(t); }
      g.append(c);
    }
    svg.append(g); return g;
  }
  /** Vertical histogram bars from breaks/counts: x = value axis, y = count axis. */
  function bars(svg, breaks, counts, sx, sy, opts = {}) {
    const g = sel('g', { class: 'sl-bars' }); const y0 = sy(0);
    for (let i = 0; i < counts.length; i++) {
      const x1 = sx(breaks[i]), x2 = sx(breaks[i + 1]); const y = sy(counts[i]);
      g.append(sel('rect', { x: Math.min(x1, x2), y: Math.min(y, y0), width: Math.abs(x2 - x1), height: Math.abs(y0 - y), class: 'sl-bar' + (opts.cls ? ' ' + opts.cls : '') }));
    }
    svg.append(g); return g;
  }
  /** Horizontal histogram (the Distribution default when the value axis is vertical): value on y, count on x. */
  function barsH(svg, breaks, counts, sy, sx, opts = {}) {
    const g = sel('g', { class: 'sl-bars' }); const x0 = sx(0);
    for (let i = 0; i < counts.length; i++) {
      const y1 = sy(breaks[i]), y2 = sy(breaks[i + 1]); const x = sx(counts[i]);
      g.append(sel('rect', { x: Math.min(x, x0), y: Math.min(y1, y2), width: Math.abs(x - x0), height: Math.abs(y2 - y1), class: 'sl-bar' + (opts.cls ? ' ' + opts.cls : '') }));
    }
    svg.append(g); return g;
  }
  /** Outlier box plot with the value axis vertical: box = {q1, median, q3, whisker_low, whisker_high, outliers, mean}. */
  function boxV(svg, box, sy, x, w, opts = {}) {
    const g = sel('g', { class: 'sl-box' }); const l = x - w / 2, r = x + w / 2;
    g.append(sel('rect', { x: l, y: Math.min(sy(box.q3), sy(box.q1)), width: w, height: Math.abs(sy(box.q1) - sy(box.q3)) })); // abs/min: the axis may be reversed
    g.append(sel('line', { x1: l, x2: r, y1: sy(box.median), y2: sy(box.median) }));
    g.append(sel('line', { x1: x, x2: x, y1: sy(box.q3), y2: sy(box.whisker_high) }));
    g.append(sel('line', { x1: x, x2: x, y1: sy(box.q1), y2: sy(box.whisker_low) }));
    g.append(sel('line', { x1: x - w / 4, x2: x + w / 4, y1: sy(box.whisker_high), y2: sy(box.whisker_high) }));
    g.append(sel('line', { x1: x - w / 4, x2: x + w / 4, y1: sy(box.whisker_low), y2: sy(box.whisker_low) }));
    for (const o of box.outliers || []) g.append(sel('circle', { cx: x, cy: sy(o), r: 2.4, class: 'sl-pt' }));
    if (opts.mean !== false && box.mean != null) { // The mean is marked with a short line inside the box area
      g.append(sel('line', { x1: l, x2: r, y1: sy(box.mean), y2: sy(box.mean), class: 'sl-mean' }));
    }
    svg.append(g); return g;
  }
  /** Outlier box plot with the value axis horizontal. */
  function boxH(svg, box, sx, y, hgt, opts = {}) {
    const g = sel('g', { class: 'sl-box' }); const t = y - hgt / 2, b = y + hgt / 2;
    g.append(sel('rect', { x: Math.min(sx(box.q1), sx(box.q3)), y: t, width: Math.abs(sx(box.q3) - sx(box.q1)), height: hgt }));
    g.append(sel('line', { x1: sx(box.median), x2: sx(box.median), y1: t, y2: b }));
    g.append(sel('line', { x1: sx(box.q3), x2: sx(box.whisker_high), y1: y, y2: y }));
    g.append(sel('line', { x1: sx(box.q1), x2: sx(box.whisker_low), y1: y, y2: y }));
    g.append(sel('line', { x1: sx(box.whisker_high), x2: sx(box.whisker_high), y1: y - hgt / 4, y2: y + hgt / 4 }));
    g.append(sel('line', { x1: sx(box.whisker_low), x2: sx(box.whisker_low), y1: y - hgt / 4, y2: y + hgt / 4 }));
    for (const o of box.outliers || []) g.append(sel('circle', { cx: sx(o), cy: y, r: 2.4, class: 'sl-pt' }));
    if (opts.mean !== false && box.mean != null) g.append(sel('line', { x1: sx(box.mean), x2: sx(box.mean), y1: t, y2: b, class: 'sl-mean' }));
    svg.append(g); return g;
  }
  function path(svg, xs, ys, sx, sy, cls) {
    let d = ''; for (let i = 0; i < xs.length; i++) d += (i ? 'L' : 'M') + sx(xs[i]) + ' ' + sy(ys[i]);
    const p = sel('path', { d, class: cls || 'sl-fit' }); svg.append(p); return p;
  }
  function band(svg, xs, lo, hi, sx, sy, cls) {
    let d = ''; for (let i = 0; i < xs.length; i++) d += (i ? 'L' : 'M') + sx(xs[i]) + ' ' + sy(hi[i]);
    for (let i = xs.length - 1; i >= 0; i--) d += 'L' + sx(xs[i]) + ' ' + sy(lo[i]);
    const p = sel('path', { d: d + 'Z', class: cls || 'sl-band' }); svg.append(p); return p;
  }
  /** Mean diamond: vertical diamond centered at the mean, tips at the 95% limits, a line across at the mean. */
  function diamond(svg, cx, halfW, mean, lo, hi, sy, cls) {
    const g = sel('g', { class: cls || 'sl-diamond' });
    g.append(sel('polygon', { points: `${cx - halfW},${sy(mean)} ${cx},${sy(hi)} ${cx + halfW},${sy(mean)} ${cx},${sy(lo)}` }));
    g.append(sel('line', { x1: cx - halfW, x2: cx + halfW, y1: sy(mean), y2: sy(mean) }));
    svg.append(g); return g;
  }
  function text(svg, x, y, str, attrs) { const t = sel('text', Object.assign({ x, y }, attrs || {})); t.textContent = str; svg.append(t); return t; }
  function grid(svg, sx, sy, which = 'y') {
    const g = sel('g', { class: 'sl-grid' });
    if (which.includes('y')) for (const t of sy.ticks()) g.append(sel('line', { x1: sx.range[0], x2: sx.range[1], y1: sy(t), y2: sy(t) }));
    if (which.includes('x')) for (const t of sx.ticks()) g.append(sel('line', { x1: sx(t), x2: sx(t), y1: sy.range[0], y2: sy.range[1] }));
    svg.append(g); return g;
  }

  // ---------- launch panel (launch window look) ----------
  /**
   * columns: [{name, type}]; roles: [{key, label, multiple?}]; values: {key: [names]}; onOk(values); onCancel?
   */
  function launch({ columns, roles, values = {}, onOk, onCancel, title = 'Cast Selected Columns into Roles' }) {
    const state = {}; for (const r of roles) state[r.key] = [...(values[r.key] || [])];
    let selected = new Set();
    let anchor = null; // the last column clicked without Shift: a Shift-click selects from it to the clicked column
    const order = columns.map((c) => c.name);
    const list = h('div', { class: 'sl-col-list', role: 'listbox', 'aria-multiselectable': 'true' });
    const items = new Map();
    for (const c of columns) {
      const it = h('div', { class: 'sl-col', role: 'option', title: c.type }, h('span', { class: c.type === 'continuous' ? 'sl-type-cont' : 'sl-type-nom' }), h('span', { text: c.name }));
      it.addEventListener('click', (ev) => {
        const add = ev.ctrlKey || ev.metaKey;
        if ((ev.shiftKey || rangeMode) && anchor !== null && anchor !== c.name && order.includes(anchor)) {
          // first and last: everything between them, in table order
          const a = order.indexOf(anchor), b = order.indexOf(c.name);
          if (!add && !rangeMode) selected.clear();
          for (let i = Math.min(a, b); i <= Math.max(a, b); i++) selected.add(order[i]);
          if (rangeMode) anchor = null; // the next tap starts a new range
        } else {
          if (!add && !rangeMode) selected.clear();
          selected.has(c.name) && (add || rangeMode) ? selected.delete(c.name) : selected.add(c.name);
          anchor = c.name;
        }
        if (ev.shiftKey) { const sel = window.getSelection && window.getSelection(); if (sel && sel.removeAllRanges) sel.removeAllRanges(); } // a Shift-click also selects page text
        render();
      });
      items.set(c.name, it); list.append(it);
    }
    // Touch screens have no Shift key: with Range on, tap the first column and then the last.
    let rangeMode = false;
    const rangeBtn = h('button', { class: 'sl-btn sl-range-btn', type: 'button', text: 'Range', title: 'Tap the first column, then the last: every column between them is selected', 'aria-pressed': 'false' });
    rangeBtn.addEventListener('click', () => { rangeMode = !rangeMode; anchor = null; rangeBtn.classList.toggle('primary', rangeMode); rangeBtn.setAttribute('aria-pressed', String(rangeMode)); count.textContent = rangeMode ? 'Tap the first column, then the last.' : hintText(); });
    const hintText = () => (selected.size > 1 ? `${selected.size} columns selected` : 'Shift-click selects a range, Ctrl-click adds one.');
    const count = h('span', { class: 'sl-muted sl-launch-count', text: hintText() });
    const pickBar = columns.length > 3 ? h('div', { class: 'sl-launch-pick', style: { display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap', marginTop: '4px' } }, rangeBtn, count) : null;
    const SLOT_MAX = 12; // a role holding more columns than this shows the first few and a count
    const slots = {};
    const roleRows = roles.map((r) => {
      const btn = h('button', { class: 'sl-btn sl-role-btn', type: 'button', text: r.label });
      btn.addEventListener('click', () => { const names = order.filter((n) => selected.has(n)); if (!names.length) return; state[r.key] = r.multiple ? [...new Set([...state[r.key], ...names])] : [names[0]]; selected.clear(); render(); });
      slots[r.key] = h('div', { class: 'sl-slot' });
      return h('div', { class: 'sl-role' }, btn, slots[r.key]);
    });
    const remove = h('button', { class: 'sl-btn', type: 'button', text: 'Remove' });
    remove.addEventListener('click', () => { for (const k of Object.keys(state)) state[k] = state[k].filter((n) => !selected.has(n)); selected.clear(); render(); });
    const ok = h('button', { class: 'sl-btn primary', type: 'button', text: 'OK' });
    ok.addEventListener('click', () => onOk && onOk(JSON.parse(JSON.stringify(state))));
    const cancel = h('button', { class: 'sl-btn', type: 'button', text: 'Cancel' });
    cancel.addEventListener('click', () => onCancel && onCancel());
    function render() {
      for (const [name, it] of items) { const on = selected.has(name); it.classList.toggle('selected', on); it.setAttribute('aria-selected', String(on)); }
      if (!rangeMode || selected.size > 1) count.textContent = rangeMode && anchor ? 'Now tap the last column.' : hintText();
      for (const r of roles) {
        const held = state[r.key]; const shown = held.length > SLOT_MAX ? held.slice(0, SLOT_MAX - 2) : held;
        slots[r.key].replaceChildren(...shown.map((n) => { const chip = h('span', { class: 'sl-chip', text: n }); chip.addEventListener('click', () => { selected = new Set([n]); anchor = n; render(); }); return chip; }));
        if (held.length > shown.length) { const more = h('span', { class: 'sl-chip sl-chip-more', text: `and ${held.length - shown.length} more (${held.length} in all)`, title: 'Click to select all of them in the list (then Remove takes them out)' }); more.addEventListener('click', () => { selected = new Set(held); render(); }); slots[r.key].append(more); }
        if (!state[r.key].length) slots[r.key].append(h('span', { class: 'sl-muted', text: r.multiple ? 'optional' : 'required' }));
      }
    }
    render();
    return h('div', { class: 'sl-launch' },
      h('div', { class: 'sl-launch-cols' }, h('div', { class: 'sl-launch-title', text: 'Select Columns' }), list, pickBar),
      h('div', { class: 'sl-roles' }, h('div', { class: 'sl-launch-title', text: title }), ...roleRows, h('div', { class: 'sl-launch-actions' }, remove, cancel, ok)));
  }

  // ---------- spec encoding (mirror of lib/viewer.mjs) ----------
  const spec = {
    encode(obj) { const bytes = new TextEncoder().encode(JSON.stringify(obj)); let s = ''; for (const b of bytes) s += b.toString(16).padStart(2, '0'); return s; },
    decode(str) {
      if (!str || typeof str !== 'string') return null; const s = str.trim();
      try {
        if (/^[0-9a-f]+$/i.test(s) && s.length % 2 === 0) { const bytes = new Uint8Array(s.length / 2); for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(s.substr(i * 2, 2), 16); return JSON.parse(new TextDecoder().decode(bytes)); }
        if (s[0] === '{') return JSON.parse(s);
      } catch { /* ignore */ }
      return null;
    },
  };

  // ---------- app bootstrap ----------
  // ---------- standalone notices ----------
  /** The request a user can paste to Claude to get this view with the options just chosen (dataset ids left out). */
  function standaloneRequest(toolName, args) {
    const rest = {};
    for (const [k, v] of Object.entries(args || {})) if (!['dataset', 'content', 'html', 'filename', 'axes'].includes(k) && v != null && v !== false) rest[k] = v;
    const opts = Object.keys(rest).length ? ' with ' + JSON.stringify(rest) : '';
    return toolName + ' on the same table' + opts + ', as a saved HTML view (html=true)';
  }
  /** One notice box at the top of the report (replaces the previous one), with a button that copies the request. */
  function standaloneNotice(text, request) {
    const host = document.getElementById('root') || document.body;
    host.querySelector(':scope > .sl-notice')?.remove();
    const copy = h('button', { class: 'sl-btn', type: 'button', text: 'Copy request' });
    copy.onclick = async () => { try { await navigator.clipboard.writeText(request); copy.textContent = 'Copied'; } catch (_) { window.prompt('Copy this request for Claude:', request); } };
    const close = h('button', { class: 'sl-btn sl-x', type: 'button', text: '×', title: 'Dismiss' });
    const box = h('div', { class: 'sl-notice', role: 'status' }, h('span', { class: 'sl-notice-text', text: text }), copy, close);
    close.onclick = () => box.remove();
    host.prepend(box);
    return box;
  }
  // ---------- select popover (standalone documents) ----------
  // Some embedded viewers close a native <select> popup the moment it opens (seen on the Data Filter's column
  // picker). In a standalone document the popup is replaced by a
  // list drawn inside the page: mousedown on a <select> opens it, a click on an entry sets the value and fires
  // `input` and `change`, Escape or a mousedown elsewhere closes it. Keyboard use of the select is unchanged.
  function selectPopover(root = document) {
    let open = null;
    const close = () => { if (open) { open.remove(); open = null; } };
    const place = (list, sel) => {
      const r = sel.getBoundingClientRect();
      list.style.font = getComputedStyle(sel).font; // the list lives on <body>; dress it like the select
      list.style.minWidth = r.width + 'px';
      const lh = list.offsetHeight, lw = list.offsetWidth;
      const below = r.bottom + lh <= window.innerHeight || r.top - lh < 0;
      list.style.top = (window.scrollY + (below ? r.bottom + 1 : r.top - lh - 1)) + 'px';
      list.style.left = (window.scrollX + Math.max(0, Math.min(r.left, window.innerWidth - lw - 4))) + 'px';
    };
    root.addEventListener('mousedown', (ev) => {
      if (open) { if (open.contains(ev.target)) return; const was = open._for; close(); if (ev.target === was) { ev.preventDefault(); return; } }
      const sel = ev.target instanceof HTMLSelectElement ? ev.target : null;
      if (!sel || sel.disabled || sel.multiple || sel.size > 1 || ev.button !== 0) return;
      ev.preventDefault();
      const list = h('div', { class: 'sl-pop', role: 'listbox' });
      list._for = sel;
      for (const opt of sel.options) {
        if (opt.hidden) continue;
        const item = h('div', { class: 'sl-pop-item' + (opt.selected ? ' selected' : '') + (opt.disabled ? ' disabled' : ''), role: 'option', text: opt.textContent });
        if (!opt.disabled) item.addEventListener('mousedown', (e) => {
          e.preventDefault(); e.stopPropagation();
          const changed = sel.selectedIndex !== opt.index;
          sel.selectedIndex = opt.index; close();
          if (changed) { sel.dispatchEvent(new Event('input', { bubbles: true })); sel.dispatchEvent(new Event('change', { bubbles: true })); }
        });
        list.append(item);
      }
      document.body.append(list); place(list, sel); open = list;
      try { sel.focus({ preventScroll: true }); } catch (_) { /* focus is optional */ }
    }, true);
    root.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && open) { close(); ev.stopPropagation(); } }, true);
    root.addEventListener('scroll', (ev) => { if (open && ev.target !== open) close(); }, true);
    window.addEventListener('resize', close);
    return close;
  }

  /**
   * connect({ name, toolName, onInput(args), onResult(result) }) -> ctx
   *   ctx.call(args)            re-runs this tile's tool through the host (callServerTool) and returns the result
   *   ctx.pushContext(spec, numbers, changed)  updates the host's model context (and the saved view, where a host keeps one)
   *   ctx.status(text)          writes the status line (#status if present)
   */
  async function connect({ name, toolName, onInput, onResult }) {
    const statusEl = document.getElementById('status');
    const status = (t) => { if (statusEl) statusEl.textContent = t; };
    // Standalone document (the tool's `html` option): the result is embedded by the server and there is no MCP App
    // host. Everything computed in the frame (axes, selection, filter, client-side elements) works; options that need
    // the server again (ctx.call) are reported in the status line instead.
    const SA = window.__STEMLEAF_STANDALONE;
    if (SA && typeof SA === 'object') {
      let localCalls = Number(SA.result?.structuredContent?._call) || 0; // continues the server's call count in the status line
      const app = {
        async callServerTool() { throw new Error('standalone tile: no host to call ' + toolName); },
        async updateModelContext() {}, async requestDisplayMode() { throw new Error('standalone'); }, getHostContext() { return null; },
      };
      const noteStates = (r) => { const sc = r && r.structuredContent; if (sc && sc._spec && !r.isError) ctx.lastSpec = sc._spec; if (sc && window.StemleafKit.rows && ('_row_states' in sc || '_table' in sc)) window.StemleafKit.rows.setStates(sc._row_states || null, sc._row_ids || null); if (sc && window.StemleafKit.analyze) window.StemleafKit.analyze.note(sc); return r; };
      const ctx = {
        app, toolName, standalone: true,
        /** Other tools from a saved document: row_states and export_table run on the embedded table; subset_table has nowhere to put a new table. */
        async callTool(name, args) {
          const R = window.StemleafR;
          if (!SA.data || !R) return { isError: true, content: [{ type: 'text', text: `${name}: this saved document has no table embedded and no server` }], structuredContent: { error: 'no table' } };
          try {
            if (name === 'row_states') { const r = R.data.updateStates(SA.data, args || {}); return { content: [{ type: 'text', text: 'row states updated in this document' }], structuredContent: { id: SA.data.id, ...r } }; }
            if (name === 'export_table') {
              const fmt = (args && args.format) || 'both'; const stem = String((args && args.filename) || SA.data.name || 'table').replace(/[^\w.-]+/g, '_').slice(0, 60) || 'table';
              const views = [...(SA.data.views || []), ...((args && args.views) || [])]; const files = [];
              if (fmt !== 'json') files.push({ name: stem + '.csv', type: 'text/csv', text: R.data.exportCsv(SA.data) });
              if (fmt !== 'csv') files.push({ name: stem + '.stemleaf.json', type: 'application/json', text: JSON.stringify(R.data.exportWorkspace(SA.data, views)) });
              return { content: [{ type: 'text', text: 'export built in this document' }], structuredContent: { id: SA.data.id, saved_to: null, files: files.map((f) => ({ ...f, bytes: f.text.length, path: null })) } };
            }
            return { isError: true, content: [{ type: 'text', text: `${name} needs the live server: ask Claude to run it on ${SA.data.id}` }], structuredContent: { error: 'needs server' } };
          } catch (e) { return { isError: true, content: [{ type: 'text', text: `${name} failed: ${e && e.message}` }], structuredContent: { error: String(e && e.message) } }; }
        },
        async call(args) {
          // A saved document carries the table and the tool when the server could embed them (ui/kit-r.js is the R layer
          // in JavaScript): then a filter or an option reruns the tool right here, the same numbers R would give.
          const R = window.StemleafR, T = window.__STEMLEAF_TOOL;
          if ((SA.data || SA.engine) && R && T && typeof T.run === 'function') {
            try {
              const spec = { ...args }; delete spec.html;
              const ds = SA.data ? R.data.applyFilter(SA.data, spec.filter) : null; // null for a tile that needs no table
              const res = await T.run(spec, { ds, runR: R.runR, columnsOf: R.data.columnsOf, log() {} });
              const specOut = res.spec ?? spec;
              const sc = { ...(res.structuredContent || {}), _tile: toolName, _spec: specOut, _spec_hex: '', _filename: args.filename ?? SA.result?.structuredContent?._filename ?? null,
                _call: ++localCalls, _served_at: new Date().toISOString(), _local: true,
                ...(ds ? { ...(() => { const f = R.data.filterColumnsFor ? R.data.filterColumnsFor(SA.data, res.filter_columns) : { columns: R.data.filterColumns(SA.data), truncated: 0 }; return { _filter_columns: f.columns, ...(f.truncated ? { _filter_columns_truncated: f.truncated } : {}) }; })(), _nrow_total: ds.nrow_total ?? ds.nrow, _nrow: ds.nrow,
                  _row_ids: ds.rows ?? null, _table: R.data.tableOf ? R.data.tableOf(ds) : null, _row_states: R.data.rowStatesOf ? R.data.rowStatesOf(SA.data, ds.rows ?? null) : null } : {}) };
              document.getElementById('root')?.querySelector(':scope > .sl-notice')?.remove();
              return noteStates({ content: [{ type: 'text', text: res.text }], structuredContent: sc });
            } catch (e) {
              // The tool's own errors (no rows match, unknown column) come back the way the server returns them.
              if (!/cannot run \w+ without the server/.test(e?.message || '')) return { isError: true, content: [{ type: 'text', text: `${toolName} failed: ${e?.message || e}` }], structuredContent: { _tile: toolName, _spec: args, error: String(e?.message || e) } };
            }
          }
          // No server and no local engine for this request: say so once, in the page, with the request to paste to Claude.
          const req = standaloneRequest(toolName, args);
          const msg = (SA.data_omitted ? 'The table was not embedded in this document (' + SA.data_omitted + '). ' : 'This saved view cannot recompute this option without the server. ') + 'To get the view with these options, ask Claude: ' + req;
          standaloneNotice(msg, req);
          const err = new Error(msg); err.standalone = true; err.request = req; throw err;
        },
        pushContext() {},
        status,
      };
      selectPopover(document); // native <select> popups do not survive in some embedded viewers
      // Deliver after the tile's own `ctx = await K.connect(...)` has resumed, so render code may use ctx freely.
      setTimeout(() => {
        try { onInput && onInput(SA.arguments || {}); } catch (e) { status('input handler error: ' + e.message); }
        try { noteStates(SA.result); onResult && onResult(SA.result || {}); } catch (e) { status('render error: ' + (e && e.message)); console.error(e); }
      }, 0);
      status('Saved view' + (SA.served_at ? ' from ' + SA.served_at : '') + '. Loading…');
      return ctx;
    }
    const Ext = window.__mcpExtApps;
    if (!Ext || !Ext.App) { status('ext-apps client missing'); throw new Error('ext-apps client missing'); }
    const app = new Ext.App({ name: name || toolName, version: '0.1.0' });
    const noteStates = (r) => { const sc = r && r.structuredContent; if (sc && window.StemleafKit.rows && ('_row_states' in sc || '_table' in sc)) window.StemleafKit.rows.setStates(sc._row_states || null, sc._row_ids || null); if (sc && window.StemleafKit.analyze) window.StemleafKit.analyze.note(sc); return r; };
    const ctx = {
      app, toolName,
      async call(args) { status('Calling ' + toolName + ' on the server…'); const r = await app.callServerTool({ name: toolName, arguments: args }); return noteStates(r); },
      /** Any other tool on the same server (row_states, subset_table, export_table). */
      async callTool(name, args) { return app.callServerTool({ name, arguments: args }); },
      pushContext(specObj, numbers = {}, changed = false, note) {
        const sc = Object.assign({ has_change: !!changed, spec_hex: spec.encode(specObj) }, numbers);
        if (note && window.StemleafKit.chat) { window.StemleafKit.chat.pushNote(note, specObj, numbers, changed); return; }
        app.updateModelContext({ structuredContent: sc }).catch(() => {});
      },
      status,
    };
    // A host can show the tile and pass on the result without its structured part (seen with a result of about 500 KB). The tile
    // then reads that result itself, in parts, with the arguments of the call it was opened for.
    let openedWith = null;
    async function fetchResult(r) {
      status('Reading the result from the server…');
      let text = '', parts = 1;
      for (let i = 0; i < parts; i++) {
        const p = await app.callServerTool({ name: 'fetch_result', arguments: { tool: toolName, args: openedWith, part: i } });
        if (!p || p.isError || !p.structuredContent) throw new Error((p && p.content && p.content[0] && p.content[0].text) || 'no result');
        parts = p.structuredContent.parts; text += p.structuredContent.data;
      }
      return Object.assign({}, r, { structuredContent: JSON.parse(text) });
    }
    app.ontoolinput = ({ arguments: args }) => { openedWith = args || {}; try { onInput && onInput(args || {}); } catch (e) { status('input handler error: ' + e.message); } };
    const deliver = (r) => { try { noteStates(r); onResult && onResult(r || {}); } catch (e) { status('render error: ' + (e && e.message)); console.error(e); } };
    app.ontoolresult = (r) => {
      if (r && !r.structuredContent && !r.isError && openedWith) { fetchResult(r).then(deliver, (e) => { deliver(r); status('The app passed on this result without its data, and reading it from the server failed: ' + (e && e.message)); }); return; }
      deliver(r);
    };
    try { await app.connect(); status('Connected. Waiting for data…'); } catch (e) { status('app.connect() failed: ' + (e && e.message)); }
    return ctx;
  }

  /** Default series colors: deep blue, cyan, slate, then color-blind-safe additions (Okabe-Ito based). Tiles read it as StemleafKit.palette. */
  const palette = ['#2f6189', '#00aeef', '#5c6471', '#e69f00', '#d55e00', '#009e73', '#cc79a7', '#7e57c2', '#a6761d', '#8fc33a', '#3b3b3b', '#9fd3ef'];
  window.StemleafKit = { palette, fmt, h, node, row, table, kv, svg: { el: sel, create, linear, niceTicks, pad, axisX, axisY, points, bars, barsH, boxV, boxH, path, band, diamond, text, grid }, launch, spec, connect, selectPopover, standaloneNotice, standaloneRequest };
})();
