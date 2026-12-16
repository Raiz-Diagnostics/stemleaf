/* Stemleaf frame kit, part 3: 3D scatter plot and the talk-to-Claude bridge. Inlined after kit-interact.js.
     K.plot3d.create(container, opts) -> view   spinning 3D scatterplot: drag to rotate, wheel to zoom,
                                               Spin, Reset, axis box, depth cue, loading vectors, selection-linked
     K.chat                                      pushNote(text): readable note into the model's context;
                                               ask(text): sends a user message into the chat when the host allows it;
                                               button(getText): an "Ask Claude about this view" button with fallback
     K.display.fullscreenButton()                requestDisplayMode fullscreen when the host offers it */
(function () {
  'use strict';
  const K = window.StemleafKit; if (!K) return;
  const { h } = K;
  const SVGNS = 'http://www.w3.org/2000/svg';
  const el = (t, a) => { const e = document.createElementNS(SVGNS, t); if (a) for (const [k, v] of Object.entries(a)) if (v != null) e.setAttribute(k, v); return e; };

  // ------------------------------------------------------------------ 3D
  function create(container, opts = {}) {
    const W = opts.width || 480, H = opts.height || 420;
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: 'sl-svg sl-3d sl-interactive' });
    const gBack = el('g', { class: 'sl-3d-back' }), gPts = el('g', { class: 'sl-pts' }), gVec = el('g', { class: 'sl-3d-vectors' }), gFront = el('g', { class: 'sl-3d-front' });
    svg.append(gBack, gVec, gPts, gFront);
    const state = { yaw: -0.6, pitch: 0.45, zoom: 1, labels: opts.labels || ['X', 'Y', 'Z'], points: [], vectors: [], ranges: null, spinning: false, raf: null };
    const cx = W / 2, cy = H / 2, base = Math.min(W, H) * 0.3;
    const norm = (v, r) => (r[1] === r[0] ? 0 : ((v - r[0]) / (r[1] - r[0])) * 2 - 1);
    function rot() { const cy_ = Math.cos(state.yaw), sy = Math.sin(state.yaw), cp = Math.cos(state.pitch), sp = Math.sin(state.pitch); return (x, y, z) => { const x1 = x * cy_ + z * sy, z1 = -x * sy + z * cy_; const y2 = y * cp - z1 * sp, z2 = y * sp + z1 * cp; return [x1, y2, z2]; }; }
    function project(x, y, z) { // x,y,z in [-1,1]; returns screen coords and depth (1 = near)
      const [rx, ry, rz] = rot()(x, y, z); const persp = 1 / (1 - rz * 0.22); const s = base * state.zoom * persp;
      return { X: cx + rx * s, Y: cy - ry * s, d: (rz + 1) / 2, s: persp };
    }
    const ranges = () => state.ranges || { x: ext(state.points, 'x'), y: ext(state.points, 'y'), z: ext(state.points, 'z') };
    function ext(pts, k) { let lo = Infinity, hi = -Infinity; for (const p of pts) { if (p[k] < lo) lo = p[k]; if (p[k] > hi) hi = p[k]; } if (!(hi > lo)) { lo = lo === Infinity ? -1 : lo - 1; hi = lo + 2; } const pad = (hi - lo) * 0.05; return [lo - pad, hi + pad]; }
    const corners = [[-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1], [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]];
    const edges = [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]];
    let pointEls = new Map();
    function render() {
      const r = ranges(); const P = corners.map(([x, y, z]) => project(x, y, z));
      gBack.replaceChildren(); gFront.replaceChildren(); gVec.replaceChildren();
      for (const [a, b] of edges) { const near = (P[a].d + P[b].d) / 2 > 0.5; (near ? gFront : gBack).append(el('line', { x1: P[a].X, y1: P[a].Y, x2: P[b].X, y2: P[b].Y, class: near ? 'sl-3d-edge near' : 'sl-3d-edge' })); }
      // axis labels at the positive end of each axis, plus min/max tick labels
      const axes = [{ k: 'x', end: [1, -1, -1], start: [-1, -1, -1] }, { k: 'y', end: [-1, 1, -1], start: [-1, -1, -1] }, { k: 'z', end: [-1, -1, 1], start: [-1, -1, -1] }];
      axes.forEach((ax, idx) => {
        const e = project(ax.end[0] * 1.12, ax.end[1] * 1.12, ax.end[2] * 1.12); const t = el('text', { x: e.X, y: e.Y, 'text-anchor': 'middle', class: 'sl-3d-label' }); t.textContent = state.labels[idx]; gFront.append(t);
        const lo = project(...ax.start.map((v, j) => v * 1.06)); const hi = project(...ax.end.map((v, j) => v * 1.06));
        const tl = el('text', { x: lo.X, y: lo.Y, class: 'sl-3d-tick' }); tl.textContent = K.fmt.best(r[ax.k][0]); const th = el('text', { x: hi.X, y: hi.Y, class: 'sl-3d-tick' }); th.textContent = K.fmt.best(r[ax.k][1]); if (idx === 0) gFront.append(tl); gFront.append(th);
      });
      // vectors (loadings): from the origin, scaled to the cube
      for (const v of state.vectors) { const o = project(0, 0, 0); const q = project(v.x, v.y, v.z); gVec.append(el('line', { x1: o.X, y1: o.Y, x2: q.X, y2: q.Y, class: 'sl-3d-vec' })); const t = el('text', { x: q.X + 4, y: q.Y - 4, class: 'sl-3d-veclabel' }); t.textContent = v.label; gVec.append(t); }
      // points, depth sorted (far first)
      const proj = state.points.map((p) => ({ p, q: project(norm(p.x, r.x), norm(p.y, r.y), norm(p.z, r.z)) })).sort((a, b) => a.q.d - b.q.d);
      const frag = document.createDocumentFragment(); const next = new Map();
      for (const { p, q } of proj) {
        let c = pointEls.get(p.i); if (!c) { c = el('circle', { class: 'sl-pt', 'data-i': p.i }); if (p.label) { const tt = el('title'); tt.textContent = p.label; c.append(tt); } }
        c.setAttribute('cx', q.X); c.setAttribute('cy', q.Y); c.setAttribute('r', (opts.r || 3) * (0.6 + 0.6 * q.d)); c.style.opacity = 0.45 + 0.55 * q.d; if (p.color) c.style.fill = p.color;
        frag.append(c); next.set(p.i, c);
      }
      gPts.replaceChildren(frag); pointEls = next;
      K.select && K.select.apply(svg);
      state.lastProj = proj;
    }
    // interaction: drag rotates in arrow mode; box/lasso selection comes from K.select.bind
    let drag = null;
    const pt = (ev) => { const b = svg.getBoundingClientRect(); return { x: (ev.clientX - b.left) * W / b.width, y: (ev.clientY - b.top) * H / b.height }; };
    svg.addEventListener('pointerdown', (ev) => { if (ev.button !== 0 || (K.select && K.select.mode() !== 'arrow')) return; drag = { p: pt(ev), yaw: state.yaw, pitch: state.pitch, moved: false }; svg.setPointerCapture(ev.pointerId); });
    svg.addEventListener('pointermove', (ev) => { if (!drag) return; const p = pt(ev); const dx = p.x - drag.p.x, dy = p.y - drag.p.y; if (Math.abs(dx) + Math.abs(dy) > 2) drag.moved = true; state.yaw = drag.yaw + dx * 0.01; state.pitch = Math.max(-1.5, Math.min(1.5, drag.pitch + dy * 0.01)); render(); });
    svg.addEventListener('pointerup', () => { drag = null; }); svg.addEventListener('pointercancel', () => { drag = null; });
    svg.addEventListener('wheel', (ev) => { const wz = K.wheelZoom; if (wz && !wz.wants(ev)) return; ev.preventDefault(); state.zoom = Math.max(0.3, Math.min(5, state.zoom / (wz ? wz.factor(ev, 1.1) : (ev.deltaY > 0 ? 1.1 : 1 / 1.1)))); render(); }, { passive: false });
    svg.addEventListener('dblclick', () => view.reset());
    if (K.select) K.select.bind(svg, { points: () => (state.lastProj || []).map(({ p, q }) => ({ i: p.i, x: q.X, y: q.Y })), plot: [0, 0, W, H] });
    function spin(on) { state.spinning = on === undefined ? !state.spinning : !!on; if (state.raf) { cancelAnimationFrame(state.raf); state.raf = null; } const step = () => { if (!state.spinning) return; state.yaw += 0.012; render(); state.raf = requestAnimationFrame(step); }; if (state.spinning) state.raf = requestAnimationFrame(step); if (view.spinBtn) view.spinBtn.classList.toggle('active', state.spinning); }
    const view = {
      svg, state,
      setData({ points, vectors, ranges: rg }) { if (points) state.points = points; if (vectors !== undefined) state.vectors = vectors || []; if (rg !== undefined) state.ranges = rg; pointEls = new Map(); render(); return view; },
      setLabels(l) { state.labels = l; render(); return view; },
      rotate(yaw, pitch) { state.yaw = yaw; state.pitch = pitch; render(); return view; },
      reset() { state.yaw = -0.6; state.pitch = 0.45; state.zoom = 1; render(); return view; },
      spin, render,
      toolbar() {
        view.spinBtn = h('button', { class: 'sl-btn sl-tool', type: 'button', text: 'Spin', title: 'Rotate continuously' }); view.spinBtn.onclick = () => spin();
        const reset = h('button', { class: 'sl-btn', type: 'button', text: 'Reset view' }); reset.onclick = () => view.reset();
        const zin = h('button', { class: 'sl-btn', type: 'button', text: '+' }); zin.onclick = () => { state.zoom = Math.min(5, state.zoom * 1.2); render(); };
        const zout = h('button', { class: 'sl-btn', type: 'button', text: '−' }); zout.onclick = () => { state.zoom = Math.max(0.3, state.zoom / 1.2); render(); };
        return h('div', { class: 'sl-toolbar' }, view.spinBtn, reset, zin, zout, h('span', { class: 'sl-muted', text: 'drag to rotate; click, then wheel to zoom (or pinch); double-click to reset' }));
      },
    };
    container.append(svg); render();
    return view;
  }

  // ------------------------------------------------------------- Claude bridge
  const LABEL_RE = /[^A-Za-z0-9 _.+\-/*():]/g;
  function noteChunks(text, n = 6, len = 48) {
    const clean = String(text || '').replace(LABEL_RE, ' ').replace(/\s+/g, ' ').trim(); const out = {};
    for (let k = 0; k < n; k++) { const part = clean.slice(k * len, (k + 1) * len); if (part) out['note_' + (k + 1)] = part; }
    return out;
  }
  const chat = {
    _ctx: null,
    init(ctx) { chat._ctx = ctx; return chat; },
    /** Put a human-readable note about the current view into the model's context (both hosts). */
    pushNote(text, specObj, numbers = {}, changed = false) {
      const ctx = chat._ctx; if (!ctx) return;
      const sc = Object.assign({ has_change: !!changed, spec_hex: K.spec.encode(specObj || {}) }, numbers, noteChunks(text));
      const body = [{ type: 'text', text: String(text || '') }];
      ctx.app.updateModelContext({ content: body, structuredContent: sc }).catch(() => {});
      // A host that says it takes pictures in context also gets the plot as drawn, once the redraw has settled. The newest note wins.
      const seq = ++chat._seq;
      if (chat.accepts('updateModelContext') === true) setTimeout(async () => {
        if (seq !== chat._seq) return; const pics = await chat.snapshots(1); if (!pics.length || seq !== chat._seq) return;
        ctx.app.updateModelContext({ content: body.concat(pics), structuredContent: Object.assign({ plot_image: true }, sc) }).catch(() => {});
      }, 500);
    },
    _seq: 0,
    /** Does the host take image blocks on this channel ('message' or 'updateModelContext')? true, false, or null when it does not say. */
    accepts(channel) {
      try { const ctx = chat._ctx; const caps = ctx && ctx.app.getHostCapabilities ? ctx.app.getHostCapabilities() : null; const c = caps && caps[channel]; if (!c) return null; if (c.image) return true; return Object.keys(c).length ? false : null; } catch { return null; }
    },
    /** The main plots on screen as PNG image blocks (at most max), drawn as the user sees them (zoom, selection, colors). [] when none can be drawn. */
    async snapshots(max = 2) {
      try {
        if (!K.figure || !K.figure.pngBlob) return [];
        const svgs = [...document.querySelectorAll('.sl-report svg.sl-svg[viewBox]')].filter((v) => { if (v.closest('.sl-modal,.sl-dialog,.sl-dialog-backdrop,.sl-pop')) return false; const r = v.getBoundingClientRect(); return r.width >= 240 && r.height >= 140; }).slice(0, max);
        const out = [];
        for (const v of svgs) {
          const w = v.getBoundingClientRect().width; let scale = Math.max(0.5, Math.min(2, 900 / w)); let data = '';
          // A dense plot (a heat map) can make a large file: draw it smaller until it is under the size a tool call carries.
          for (let tries = 0; tries < 4; tries++, scale *= 0.7) {
            const blob = await K.figure.pngBlob(v, scale);
            data = await new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(',')[1] || ''); fr.onerror = () => rej(fr.error); fr.readAsDataURL(blob); });
            if (data.length <= 600000) break; data = '';
          }
          if (data) out.push({ type: 'image', data, mimeType: 'image/png' });
        }
        return out;
      } catch { return []; }
    },
    /** Hand the pictures to the server (keep_picture) and return the line that tells the model how to read them, or '' when that did not work. */
    async keep(pics) {
      try {
        const ctx = chat._ctx; if (!pics.length || !ctx || typeof ctx.app.callServerTool !== 'function') return '';
        let id = null;
        for (const p of pics) { const r = await ctx.app.callServerTool({ name: 'keep_picture', arguments: id ? { id, image: p.data } : { image: p.data } }); const s = r && !r.isError && r.structuredContent; if (!s || !s.id) break; id = s.id; }
        return id ? String.fromCharCode(10) + 'Stemleaf: call view_picture with id "' + id + '" to see the plot as drawn.' : '';
      } catch { return ''; }
    },
    /** Ask Claude directly (a user message in the chat). Resolves { ok, error }. Falls back to a context note. */
    async ask(text, specObj, numbers) {
      const ctx = chat._ctx; if (!ctx) return { ok: false, error: 'not connected' };
      try {
        if (typeof ctx.app.sendMessage === 'function') {
          // With a picture of the plot unless the host says it takes text only; a host that refuses the picture gets the text alone.
          // A host may also pass the message on as text and drop the picture without saying so, so the picture is held on the server too and the text says how to read it.
          const shots = await chat.snapshots(2); const ref = await chat.keep(shots); text = text + ref;
          const pics = chat.accepts('message') === false ? [] : shots;
          if (pics.length) { try { const r = await ctx.app.sendMessage({ role: 'user', content: [{ type: 'text', text }, ...pics] }); if (!r || !r.isError) return { ok: true, images: pics.length, kept: !!ref }; } catch (e) { /* retry as text */ } }
          const r = await ctx.app.sendMessage({ role: 'user', content: [{ type: 'text', text }] });
          if (!r || !r.isError) return { ok: true, images: 0, kept: !!ref };
        }
      } catch (e) { /* host declined or unsupported */ }
      chat.pushNote(text, specObj, numbers, false);
      return { ok: false, error: 'host did not accept the message; the note was placed in context instead' };
    },
    /** Button "Ask Claude about this view". getText() returns the message; getSpec/getNumbers feed the context push. */
    button(getText, getSpec, getNumbers, label = 'Ask Claude about this view') {
      const b = h('button', { class: 'sl-btn sl-ask', type: 'button', text: label, title: 'Sends what you are looking at (selection, filter, settings) to Claude, with a picture of the plot that Claude can open' });
      const note = h('span', { class: 'sl-muted' });
      b.onclick = async () => {
        if (chat._ctx && chat._ctx.standalone) {
          // No host to talk to: show the note so the user can copy it into the chat (or into a comment).
          const text = getText(); let ok = false;
          try { if (navigator.clipboard && navigator.clipboard.writeText) { await navigator.clipboard.writeText(text); ok = true; } } catch { ok = false; }
          const box = wrap.querySelector('textarea') || h('textarea', { class: 'sl-ask-copy', readonly: 'readonly', rows: '3' });
          box.value = text; if (!box.isConnected) wrap.append(box); box.focus(); box.select();
          note.textContent = ok ? 'copied; paste it into the chat' : 'select and copy, then paste it into the chat';
          return;
        }
        b.disabled = true; note.textContent = 'sending…';
        const r = await chat.ask(getText(), getSpec && getSpec(), getNumbers && getNumbers());
        note.textContent = r.ok ? (r.images ? 'sent with a picture of the plot' : r.kept ? 'sent; Claude can open the picture' : 'sent') : 'in context; type your question in the chat'; b.disabled = false;
        setTimeout(() => { note.textContent = ''; }, 6000);
      };
      const wrap = h('span', { class: 'sl-ask-wrap' }, b, note);
      return wrap;
    },
    /** A compact description of the shared selection for notes: count plus per-column means of selected vs rest. */
    selectionSummary(rows, columns, selectedSet) {
      const n = rows.length; const sel = [...selectedSet].filter((i) => i < n); if (!sel.length) return `No points selected (${n} rows shown).`;
      const parts = [];
      columns.forEach((c, j) => { if (c.type !== 'continuous') return; const a = sel.map((i) => rows[i][j]).filter((v) => typeof v === 'number'); const rest = rows.filter((_, i) => !selectedSet.has(i)).map((r) => r[j]).filter((v) => typeof v === 'number'); if (!a.length) return; const m = (v) => v.reduce((s, x) => s + x, 0) / v.length; parts.push(`${c.name}: selected mean ${K.fmt.best(m(a))}${rest.length ? ` vs rest ${K.fmt.best(m(rest))}` : ''}`); });
      return `${sel.length} of ${n} rows selected. ${parts.slice(0, 6).join('; ')}.`;
    },
  };

  // ------------------------------------------------------------- display mode
  const display = {
    fullscreenButton() {
      const ctx = chat._ctx;
      if (ctx && ctx.standalone) return h('span'); // the host (a browser tab or an embedded viewer) owns the window
      const b = h('button', { class: 'sl-btn', type: 'button', text: 'Fullscreen', title: 'Open this tile in the host\'s fullscreen view' });
      b.onclick = async () => { try { const hc = ctx && ctx.app.getHostContext ? ctx.app.getHostContext() : null; const modes = hc && hc.availableDisplayModes; const mode = (modes || []).includes('fullscreen') ? 'fullscreen' : 'fullscreen'; await ctx.app.requestDisplayMode({ mode }); } catch (e) { b.title = 'Host did not switch display mode'; } };
      return b;
    },
  };

  K.plot3d = { create };
  K.chat = chat;
  K.display = display;
})();
