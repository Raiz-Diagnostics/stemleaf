/* Stemleaf kit extension: figure and table export.
 * Uses only the public window.StemleafKit surface and the DOM. Adds K.figure = { svgString, pngBlob, tableText, tableCsv,
 * install, ... }. Every plot (svg in .sl-report, at least 120 x 80 px) and every table.sl-table gets a small button
 * (hover, focus, always visible on touch) with a menu; the report gets a print style sheet and a print entry. */
(function () {
  'use strict';
  const K = window.StemleafKit;
  if (!K || K.figure) return;
  const SVGNS = 'http://www.w3.org/2000/svg';
  const MIN_W = 120, MIN_H = 80, MAX_PX = 16000;
  const state = { ctx: null };

  // ------------------------------------------------------------------ styles
  const css = `
.sl-xbtn{position:absolute;z-index:5;margin:3px;padding:1px 7px;font:11px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;color:#222;background:rgba(255,255,255,.94);border:1px solid #aab0ba;border-radius:3px;cursor:pointer;opacity:0;transition:opacity .12s;white-space:nowrap}
.sl-xbtn:hover,.sl-xbtn:focus,.sl-xbtn[aria-expanded="true"]{opacity:1}
svg:hover+.sl-xbtn,svg:focus+.sl-xbtn,table:hover+.sl-xbtn,table:focus-within+.sl-xbtn,.sl-report:hover>.sl-xrep{opacity:1}
.sl-xbtn:focus-visible{outline:2px solid #2f6189;outline-offset:1px}
.sl-xbtn:hover{background:#eaf6fd;border-color:#2f6189}
@media (hover:none){.sl-xbtn{opacity:.85}}
svg[data-sl-x]:focus-visible{outline:1px dotted #2f6189;outline-offset:1px}
.sl-xmenu{position:fixed;z-index:100000;min-width:190px;padding:3px 0;background:#fff;color:#000;border:1px solid #888;box-shadow:0 3px 10px rgba(0,0,0,.25);font:12px/1.3 system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif}
.sl-xmenu button{display:block;width:100%;text-align:left;padding:5px 14px;border:0;background:none;font:inherit;color:inherit;cursor:pointer}
.sl-xmenu button:hover,.sl-xmenu button:focus{background:#cdebfa;outline:0}
.sl-xmenu button[disabled]{color:#888;cursor:default;background:none}
.sl-xmenu hr{border:0;border-top:1px solid #ddd;margin:3px 0}
.sl-xmodal{position:fixed;inset:0;z-index:100001;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.35);font:12px/1.4 system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif}
.sl-xmodal>div{background:#fff;color:#000;max-width:min(94vw,900px);max-height:92vh;overflow:auto;padding:12px 14px;border:1px solid #666;box-shadow:0 6px 24px rgba(0,0,0,.35)}
.sl-xmodal h4{margin:0 0 6px;font-size:13px}
.sl-xmodal p{margin:0 0 8px}
.sl-xmodal img{display:block;max-width:100%;height:auto;border:1px solid #ccc;background:#fff}
.sl-xmodal textarea{width:min(80vw,820px);height:220px;font:11px/1.35 Consolas,"Courier New",monospace;white-space:pre}
.sl-xmodal .act{margin-top:8px;text-align:right}
.sl-xmodal .act button{font:inherit;padding:3px 14px}
@media print{
  @page{margin:12mm}
  html,body{background:#fff!important}
  .sl-report{background:#fff!important;-webkit-print-color-adjust:exact;print-color-adjust:exact;max-width:none!important}
  .sl-node.collapsed>.sl-node-body{display:block!important}
  .sl-node.collapsed>.sl-node-head .sl-tri{transform:rotate(45deg)!important;margin:0 4px 3px 1px!important}
  .sl-opts{display:none!important}
  .sl-toolbar,.sl-btn,.sl-xbtn,.sl-xmenu,.sl-xmodal,.sl-pop,.sl-menu,.sl-status,.sl-notice,.sl-launch,.sl-filter,.sl-filter-bar,.sl-dialog-backdrop,.sl-ask-wrap,.sl-marquee,.sl-report button,.sl-report select,.sl-report input,.sl-report textarea,#status,[class*="-controls"],[class*="-panel"]{display:none!important}
  .sl-plot,.sl-report svg,.sl-report table,.sl-report img,.sl-report caption{break-inside:avoid;page-break-inside:avoid}
  .sl-node-head{break-after:avoid;page-break-after:avoid}
}`;
  function injectStyle() {
    if (document.getElementById('sl-x-export-style')) return;
    const st = document.createElement('style'); st.id = 'sl-x-export-style'; st.textContent = css;
    (document.head || document.documentElement).append(st);
  }

  // ------------------------------------------------------------------ SVG
  const SHAPE_TAGS = new Set(['path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'text', 'tspan', 'textpath', 'use', 'image']);
  const TEXT_TAGS = new Set(['text', 'tspan', 'textpath']);
  const KEEP_TAGS = /^(title|desc|defs|clippath|mask|marker|symbol|pattern|lineargradient|radialgradient|filter|style|stop|metadata)$/i;
  const KEEP_ANCESTORS = 'defs,clipPath,mask,marker,symbol,pattern,linearGradient,radialGradient,filter';
  const PROPS = ['fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-dasharray', 'stroke-dashoffset', 'stroke-linecap', 'stroke-linejoin', 'opacity', 'font-family', 'font-size', 'font-weight', 'font-style', 'text-anchor', 'dominant-baseline', 'shape-rendering', 'letter-spacing'];
  const TEXT_ONLY = new Set(['font-family', 'font-size', 'font-weight', 'font-style', 'text-anchor', 'dominant-baseline', 'letter-spacing']);
  function genericFamily(f) {
    f = String(f || '');
    if (/mono|consolas|courier/i.test(f)) return '"Courier New", Courier, monospace';
    if (/georgia|times|serif/i.test(f) && !/sans/i.test(f)) return '"Times New Roman", Times, serif';
    return '"Helvetica Neue", Helvetica, Arial, sans-serif';
  }
  function isUiOnly(e) {
    const c = e.getAttribute && e.getAttribute('class');
    return (!!c && /(^|\s)(sl-marquee|sl-xbtn|sl-export-skip)(\s|$)/.test(c)) || e.hasAttribute('data-export-skip');
  }
  /** Size of the drawing in CSS px and its viewBox. */
  function geometry(svg) {
    const rect = svg.getBoundingClientRect();
    const vbAttr = svg.getAttribute('viewBox');
    let vb = vbAttr ? vbAttr.trim().split(/[\s,]+/).map(Number) : null;
    if (!vb || vb.length !== 4 || vb.some((v) => !isFinite(v)) || vb[2] <= 0 || vb[3] <= 0) vb = null;
    const attrNum = (n) => { const a = svg.getAttribute(n), v = parseFloat(a); return isFinite(v) && v > 0 && !/%/.test(a) ? v : null; };
    const w = rect.width || attrNum('width') || (vb ? vb[2] : 300), hgt = rect.height || attrNum('height') || (vb ? vb[3] : 150);
    if (!vb) vb = [0, 0, w, hgt];
    return { w, h: hgt, vb };
  }
  /** A standalone SVG document for a plot: computed styles inlined, white background, a viewBox that includes any
   *  overflow (the kit lets axis labels spill past the viewBox), no UI-only elements. Returns { text, width, height }. */
  function svgParts(svg) {
    const g = geometry(svg);
    const clone = svg.cloneNode(true);
    const origs = [svg, ...svg.querySelectorAll('*')], clones = [clone, ...clone.querySelectorAll('*')];
    const dropped = new Set(), drop = [];
    for (let i = 1; i < origs.length; i++) {
      const o = origs[i], c = clones[i];
      if (dropped.has(o.parentNode) || isUiOnly(o)) { dropped.add(o); drop.push(c); continue; }
      if (KEEP_TAGS.test(o.localName) || o.closest(KEEP_ANCESTORS)) { c.removeAttribute('style'); continue; }
      let cs; try { cs = getComputedStyle(o); } catch (_) { continue; }
      if (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse') { dropped.add(o); drop.push(c); continue; }
      c.removeAttribute('style');
      for (const a of [...c.attributes]) if (/^(data-|on)/.test(a.name) || a.name === 'tabindex' || a.name === 'class') c.removeAttribute(a.name);
      const st = [];
      if (SHAPE_TAGS.has(o.localName)) {
        const isText = TEXT_TAGS.has(o.localName);
        for (const p of PROPS) {
          if (TEXT_ONLY.has(p) && !isText) continue;
          let v = cs.getPropertyValue(p);
          if (v === '' || v == null) continue;
          if (p === 'font-family') v = genericFamily(v);
          if (p === 'font-size' && o.hasAttribute('data-xr-fs')) v = o.getAttribute('data-xr-fs') + 'px'; // the phone layer enlarges plot text on screen only (kit-x-responsive.js)
          st.push(p + ':' + v);
        }
      } else if (cs.opacity !== '1') st.push('opacity:' + cs.opacity);
      if (st.length) c.setAttribute('style', st.join(';'));
    }
    for (const c of drop) if (c.parentNode) c.remove();
    for (const a of [...clone.attributes]) if (/^(data-|on)/.test(a.name) || ['tabindex', 'class', 'style', 'role', 'aria-label', 'width', 'height', 'viewBox'].includes(a.name)) clone.removeAttribute(a.name);
    let [vx, vy, vw, vh] = g.vb;
    const sx = g.w / vw, sy = g.h / vh;
    const hiddenUi = [...svg.querySelectorAll('.sl-marquee,.sl-xbtn,.sl-export-skip,[data-export-skip]')].map((e) => [e, e.style.display]);
    hiddenUi.forEach(([e]) => { e.style.display = 'none'; });
    try { // grow the viewBox on the sides where the drawing spills past it (the kit lets axis labels overflow)
      const bb = svg.getBBox();
      if (bb && bb.width > 0 && bb.height > 0) {
        const pad = 4 / Math.max(sx, 1e-6), x1 = vx + vw, y1 = vy + vh;
        const nx0 = bb.x < vx - 0.5 ? bb.x - pad : vx, ny0 = bb.y < vy - 0.5 ? bb.y - pad : vy;
        const nx1 = bb.x + bb.width > x1 + 0.5 ? bb.x + bb.width + pad : x1, ny1 = bb.y + bb.height > y1 + 0.5 ? bb.y + bb.height + pad : y1;
        vx = nx0; vy = ny0; vw = nx1 - nx0; vh = ny1 - ny0;
      }
    } catch (_) { /* getBBox fails on a detached or hidden svg */ }
    hiddenUi.forEach(([e, d]) => { e.style.display = d; });
    const width = Math.max(1, Math.round(vw * sx * 100) / 100), height = Math.max(1, Math.round(vh * sy * 100) / 100);
    clone.setAttribute('xmlns', SVGNS); clone.setAttribute('xmlns:xlink', 'http://www.w3.org/1999/xlink'); clone.setAttribute('version', '1.1');
    clone.setAttribute('width', String(width)); clone.setAttribute('height', String(height));
    clone.setAttribute('viewBox', [vx, vy, vw, vh].map((n) => Math.round(n * 1000) / 1000).join(' '));
    const bg = document.createElementNS(SVGNS, 'rect');
    for (const [k, v] of Object.entries({ x: vx, y: vy, width: vw, height: vh, fill: '#ffffff', stroke: 'none' })) bg.setAttribute(k, String(v));
    let ref = clone.firstChild; while (ref && (ref.nodeType !== 1 || /^(title|desc|defs|style|metadata)$/i.test(ref.localName))) ref = ref.nextSibling;
    clone.insertBefore(bg, ref);
    return { text: '<?xml version="1.0" encoding="UTF-8"?>\n' + new XMLSerializer().serializeToString(clone), width, height };
  }
  const svgString = (svg) => svgParts(svg).text;

  function loadImage(url) { return new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => rej(new Error('the browser could not draw this SVG')); im.src = url; }); }
  /** PNG of the plot at `scale` times its on-screen size, white background. Resolves a Blob. */
  async function pngBlob(svg, scale = 2) {
    const p = svgParts(svg);
    let k = Number(scale) || 2;
    if (Math.max(p.width, p.height) * k > MAX_PX) k = MAX_PX / Math.max(p.width, p.height);
    const W = Math.max(1, Math.round(p.width * k)), H = Math.max(1, Math.round(p.height * k));
    const img = await loadImage('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(p.text));
    const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H;
    const c = canvas.getContext('2d');
    c.fillStyle = '#ffffff'; c.fillRect(0, 0, W, H);
    c.drawImage(img, 0, 0, W, H);
    return new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('canvas.toBlob returned nothing (image too large?)'))), 'image/png'));
  }

  // ------------------------------------------------------------------ tables
  const cellText = (c) => String(c.textContent).replace(/[\t\r\n ]+/g, ' ').replace(/ {2,}/g, ' ').trim();
  /** Rows of a table as arrays of strings (colspan padded with empty cells). The caption is not a row. */
  function tableRows(table) {
    const out = []; let headRows = 0;
    for (const tr of table.rows) {
      const row = [];
      for (const c of tr.cells) { row.push(cellText(c)); for (let k = 1; k < (c.colSpan || 1); k++) row.push(''); }
      out.push(row);
      if (tr.parentNode && tr.parentNode.localName === 'thead') headRows++;
    }
    return { rows: out, headRows };
  }
  const tableText = (table) => tableRows(table).rows.map((r) => r.join('\t')).join('\n');
  // A text cell that a spreadsheet would run as a formula (=, @, or + or - that is not a plain number) gets a leading
  // apostrophe; load_table drops it again on import.
  const guard = (s) => ((/^[=@]/.test(s) || (/^[+-]/.test(s) && !/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(s))) ? "'" + s : s);
  const csvCell = (s0) => { const s = guard(String(s0)); return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  /** CSV of the table as displayed. { dataHeader: true } makes it loadable: one header row, unique non-empty names. */
  function tableCsv(table, opts = {}) {
    let { rows, headRows } = tableRows(table);
    if (opts.dataHeader && rows.length) {
      const width = Math.max(...rows.map((r) => r.length));
      rows = rows.map((r) => { const q = r.slice(); while (q.length < width) q.push(''); return q; });
      if (headRows === 0) rows.unshift(Array.from({ length: width }, (_, i) => (i === 0 ? 'Item' : width === 2 ? 'Value' : 'Value ' + i)));
      else if (headRows > 1) {
        const merged = rows[0].map((_, j) => rows.slice(0, headRows).map((r) => r[j]).filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(' '));
        rows = [merged, ...rows.slice(headRows)];
      }
      const seen = new Map();
      rows[0] = rows[0].map((n, j) => { const b = n || 'Column ' + (j + 1); const c = (seen.get(b) || 0) + 1; seen.set(b, c); return c > 1 ? `${b} ${c}` : b; });
    }
    return rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
  }
  function tableHtml(table) {
    const t = table.cloneNode(true);
    t.querySelectorAll('.sl-xbtn,script,style').forEach((e) => e.remove());
    for (const e of [t, ...t.querySelectorAll('*')]) { e.removeAttribute('class'); e.removeAttribute('style'); e.removeAttribute('tabindex'); for (const a of [...e.attributes]) if (/^data-|^on/.test(a.name)) e.removeAttribute(a.name); }
    t.setAttribute('border', '1'); t.setAttribute('cellpadding', '3'); t.setAttribute('style', 'border-collapse:collapse;font-family:Calibri,Arial,sans-serif;font-size:11pt');
    for (const th of t.querySelectorAll('th')) th.setAttribute('style', 'background:#f2f2f3;font-weight:bold');
    return '<meta charset="utf-8">' + t.outerHTML;
  }

  // ------------------------------------------------------------------ feedback, modal, download, clipboard
  function say(msg) {
    try { if (state.ctx && state.ctx.status) { state.ctx.status(msg); return; } } catch (_) { /* fall through */ }
    const e = document.getElementById('status'); if (e) e.textContent = msg;
  }
  function el(tag, props, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) { if (k === 'text') e.textContent = v; else if (k === 'on') for (const [ev, fn] of Object.entries(v)) e.addEventListener(ev, fn); else e.setAttribute(k, v); }
    e.append(...kids.filter(Boolean)); return e;
  }
  let lastFocus = null;
  function closeModal() { document.querySelectorAll('.sl-xmodal').forEach((m) => m.remove()); if (lastFocus && lastFocus.focus) { try { lastFocus.focus(); } catch (_) { /* gone */ } } lastFocus = null; }
  /** Fallback when the host blocks downloads or the clipboard: show the thing so it can be saved or selected by hand. */
  function modal({ title, message, imageUrl, text }) {
    closeModal(); lastFocus = document.activeElement;
    const body = el('div', { role: 'dialog', 'aria-modal': 'true', 'aria-label': title }, el('h4', { text: title }), el('p', { text: message }));
    let focusEl = null;
    if (imageUrl) body.append(el('img', { src: imageUrl, alt: 'Exported figure' }));
    if (text != null) { const ta = el('textarea', { readonly: 'readonly', 'aria-label': 'Text to copy' }); ta.value = text; body.append(ta); focusEl = ta; }
    const close = el('button', { type: 'button', text: 'Close', on: { click: closeModal } });
    body.append(el('div', { class: 'act' }, close));
    const wrap = el('div', { class: 'sl-xmodal', on: {
      mousedown: (ev) => { if (ev.target === wrap) closeModal(); },
      keydown: (ev) => {
        if (ev.key === 'Escape') { ev.stopPropagation(); closeModal(); }
        else if (ev.key === 'Tab') { const f = [...wrap.querySelectorAll('button,textarea')]; if (!f.length) return; const i = f.indexOf(document.activeElement); f[ev.shiftKey ? (i <= 0 ? f.length - 1 : i - 1) : (i === f.length - 1 ? 0 : i + 1)].focus(); ev.preventDefault(); }
      } } }, body);
    (document.body || document.documentElement).append(wrap);
    if (focusEl) { focusEl.focus(); focusEl.select(); } else close.focus();
    return wrap;
  }
  const blobToDataUrl = (blob) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r.readAsDataURL(blob); });
  /** Anchor with a download attribute and a blob URL (the pattern in kit-interact.js). True when the click ran. */
  function download(name, blob) {
    try {
      const url = URL.createObjectURL(blob);
      const a = el('a', { download: name, href: url, style: 'display:none' });
      (document.body || document.documentElement).append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      return true;
    } catch (_) { return false; }
  }
  async function saveBlob(name, blob, what, fallback) {
    if (download(name, blob)) say(`${what} saved as ${name} (download started). If your host blocked it, use Copy or "Show image" instead.`);
    else { say(`Could not start a download for ${name}.`); await fallback(); }
  }
  async function showImage(svg, note) {
    try { modal({ title: 'Figure', message: note || 'Right-click (or long-press) the image to save or copy it.', imageUrl: await blobToDataUrl(await pngBlob(svg, 2)) }); }
    catch (e) { modal({ title: 'Could not make the image', message: String((e && e.message) || e) }); }
  }
  async function copyText(text, html) {
    try {
      if (navigator.clipboard && window.ClipboardItem && html) {
        await navigator.clipboard.write([new ClipboardItem({ 'text/plain': new Blob([text], { type: 'text/plain' }), 'text/html': new Blob([html], { type: 'text/html' }) })]);
        return true;
      }
      if (navigator.clipboard && navigator.clipboard.writeText) { await navigator.clipboard.writeText(text); return true; }
    } catch (_) { /* try the legacy path */ }
    try {
      const ta = el('textarea', { style: 'position:fixed;left:-9999px;top:0', 'aria-hidden': 'true' }); ta.value = text; document.body.append(ta); ta.select();
      const ok = document.execCommand && document.execCommand('copy'); ta.remove(); return !!ok;
    } catch (_) { return false; }
  }

  // ------------------------------------------------------------------ names and actions
  function titleOf(node) {
    const nodeEl = node.closest && node.closest('.sl-node');
    const t = nodeEl && nodeEl.querySelector(':scope > .sl-node-head .sl-title');
    return (t && t.textContent.trim()) || '';
  }
  const slug = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48);
  function fileStem(node, kind) {
    const tool = (state.ctx && state.ctx.toolName) || (document.title || 'stemleaf').split(/\s+/)[0];
    return [slug(tool), slug(titleOf(node)), kind].filter(Boolean).join('-') || 'stemleaf-' + kind;
  }
  const canMakeTable = () => { const c = state.ctx; return !!(c && !c.standalone && typeof c.callTool === 'function'); };

  async function makeIntoDataTable(table) {
    const c = state.ctx;
    if (!canMakeTable()) { modal({ title: 'Make into data table', message: 'This needs a live Stemleaf session. In a saved document, use Save CSV and open the file in a new session, or ask Claude to load it.' }); return; }
    const name = ((c.toolName || 'report') + ': ' + (titleOf(table) || 'table')).replace(/\s+/g, ' ').slice(0, 80).trim();
    say('Making a data table from this report table…');
    try {
      const r = await c.callTool('load_table', { content: tableCsv(table, { dataHeader: true }), name });
      if (!r || r.isError) throw new Error((r && r.structuredContent && r.structuredContent.error) || (r && r.content && r.content[0] && r.content[0].text) || 'load_table failed');
      const sc = r.structuredContent || {};
      const id = sc.id || ((r.content && r.content[0] && String(r.content[0].text).match(/ds_\d+/)) || [])[0] || '(unknown id)';
      say(`New data table ${id} "${sc.name || name}"${sc.nrow != null ? `: ${sc.nrow} rows, ${(sc.columns || []).length} columns` : ''}.`);
      const note = `The user made a report table into a new data table with Make into data table: ${id} "${sc.name || name}"${sc.nrow != null ? `, ${sc.nrow} rows` : ''}. It came from the ${titleOf(table) || 'report'} table of ${c.toolName || 'a tile'}; it can be analyzed like any loaded table.`;
      try {
        if (K.chat && K.chat._ctx) K.chat.pushNote(note, {}, { new_dataset: id }, false);
        else if (c.app && c.app.updateModelContext) c.app.updateModelContext({ content: [{ type: 'text', text: note }], structuredContent: { new_dataset: id } }).catch(() => {});
      } catch (_) { /* the context note is best effort */ }
    } catch (e) {
      say('Make into data table failed: ' + ((e && e.message) || e));
      modal({ title: 'Could not make a data table', message: String((e && e.message) || e) + ' The table text is below so you can paste it into a file.', text: tableCsv(table) });
    }
  }
  // In a live tile the host's frame cannot open the print dialog, so the server writes a printable copy of this view and opens it
  // in the browser (local mode). Where that is not possible the browser's own dialog is tried, and a message says what to do.
  let printing = false;
  async function printReport() {
    const c = state.ctx;
    if (c && !c.standalone && typeof c.callTool === 'function' && c.toolName && !printing) {
      printing = true; say('Making a printable copy of this view…');
      try {
        const r = await c.callTool('print_view', { tool: c.toolName, args: c.lastSpec || {} });
        const sc = r && r.structuredContent;
        if (r && !r.isError && sc && sc.path) {
          say(sc.opened ? 'A printable copy opened in your browser.' : 'A printable copy was saved.');
          modal({ title: sc.opened ? 'Opened in your browser for printing' : 'Printable copy saved', message: (sc.opened ? 'A copy of this view opened in your browser with the print dialog. Choose a printer, or Save as PDF. ' : 'Open this file in a browser and press Ctrl+P (Cmd+P on a Mac). ') + 'The file is kept here:', text: sc.path });
          return;
        }
      } catch (_) { /* fall through to the browser's own dialog */ } finally { printing = false; }
    }
    browserPrint(!!(c && !c.standalone));
  }
  function browserPrint(live) {
    let fired = false; const mark = () => { fired = true; }; window.addEventListener('beforeprint', mark, { once: true });
    const blocked = () => modal({ title: 'Printing is blocked here', message: live ? 'This frame cannot open the print dialog. Ask Claude: "save this view as an HTML file" (the analysis tool with html=true), open that file in a browser and press Ctrl+P (Cmd+P on a Mac), then choose Save as PDF.' : 'This frame cannot open the print dialog. Open the saved document in its own browser tab and press Ctrl+P (Cmd+P on a Mac), then choose Save as PDF.' });
    try { window.print(); } catch (_) { window.removeEventListener('beforeprint', mark); blocked(); return; }
    setTimeout(() => { window.removeEventListener('beforeprint', mark); if (!fired) blocked(); }, 400);
  }
  const failModal = (what) => (e) => modal({ title: 'Could not make the ' + what, message: String((e && e.message) || e) });

  const plotItems = (svg) => [
    { label: 'Copy image', run: async () => {
      try { if (!(navigator.clipboard && window.ClipboardItem)) throw new Error('no image clipboard'); await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob(svg, 2) })]); say('Image copied (2x PNG).'); }
      catch (_) { say('The clipboard is not available here.'); await showImage(svg, 'The clipboard is blocked in this frame. Right-click (or long-press) the image to copy or save it.'); }
    } },
    { label: 'Save PNG (2x)', run: () => pngBlob(svg, 2).then((b) => saveBlob(fileStem(svg, 'plot') + '.png', b, 'PNG', () => showImage(svg))).catch(failModal('PNG')) },
    { label: 'Save PNG (4x, print)', run: () => pngBlob(svg, 4).then((b) => saveBlob(fileStem(svg, 'plot') + '-4x.png', b, 'PNG', () => showImage(svg))).catch(failModal('PNG')) },
    { label: 'Save SVG', run: async () => { try { const s = svgString(svg); await saveBlob(fileStem(svg, 'plot') + '.svg', new Blob([s], { type: 'image/svg+xml' }), 'SVG', async () => modal({ title: 'SVG source', message: 'Downloads are blocked here. Copy this text into a file ending in .svg.', text: s })); } catch (e) { failModal('SVG')(e); } } },
    { label: 'Show image…', run: () => showImage(svg) },
    { hr: true },
    { label: 'Print or save as PDF', run: printReport },
  ];
  const tableItems = (table) => [
    { label: 'Copy table', run: async () => {
      const text = tableText(table);
      if (await copyText(text, tableHtml(table))) say('Table copied (tab-separated text and HTML).');
      else { say('The clipboard is not available here.'); modal({ title: 'Copy table', message: 'The clipboard is blocked in this frame. Select the text below and copy it.', text }); }
    } },
    { label: 'Save CSV', run: async () => { const csv = tableCsv(table); await saveBlob(fileStem(table, 'table') + '.csv', new Blob(['﻿' + csv], { type: 'text/csv' }), 'CSV', async () => modal({ title: 'CSV text', message: 'Downloads are blocked here. Copy this text into a file ending in .csv.', text: csv })); } },
    { label: 'Make into data table', disabled: !canMakeTable(), run: () => makeIntoDataTable(table) },
    { hr: true },
    { label: 'Print or save as PDF', run: printReport },
  ];

  // ------------------------------------------------------------------ menu and buttons
  function closeMenus() { document.querySelectorAll('.sl-xmenu').forEach((m) => { if (m._btn) m._btn.setAttribute('aria-expanded', 'false'); m.remove(); }); }
  function openMenu(btn, items) {
    closeMenus();
    const menu = el('div', { class: 'sl-xmenu', role: 'menu' }); menu._btn = btn; btn.setAttribute('aria-expanded', 'true');
    const buttons = [];
    for (const it of items) {
      if (it.hr) { menu.append(el('hr')); continue; }
      const b = el('button', { type: 'button', role: 'menuitem', text: it.label });
      if (it.disabled) { b.disabled = true; b.title = 'Needs a live Stemleaf session (not available in a saved document)'; } else buttons.push(b);
      b.addEventListener('click', (ev) => { ev.preventDefault(); ev.stopPropagation(); closeMenus(); try { btn.focus({ preventScroll: true }); } catch (_) { /* detached */ } Promise.resolve().then(it.run).catch((e) => modal({ title: 'Export failed', message: String((e && e.message) || e) })); });
      menu.append(b);
    }
    menu.addEventListener('keydown', (ev) => {
      const i = buttons.indexOf(document.activeElement);
      if (ev.key === 'ArrowDown') { buttons[(i + 1) % buttons.length].focus(); ev.preventDefault(); }
      else if (ev.key === 'ArrowUp') { buttons[(i <= 0 ? buttons.length : i) - 1].focus(); ev.preventDefault(); }
      else if (ev.key === 'Escape') { closeMenus(); btn.focus(); ev.preventDefault(); ev.stopPropagation(); }
      else if (ev.key === 'Tab') closeMenus();
    });
    (document.body || document.documentElement).append(menu);
    const r = btn.getBoundingClientRect();
    menu.style.left = Math.max(2, Math.min(r.right - menu.offsetWidth, window.innerWidth - menu.offsetWidth - 4)) + 'px';
    const below = r.bottom + 2;
    menu.style.top = Math.max(2, below + menu.offsetHeight <= window.innerHeight ? below : r.top - menu.offsetHeight - 2) + 'px';
    if (buttons[0]) buttons[0].focus();
    const away = (ev) => { if (!menu.isConnected) { document.removeEventListener('mousedown', away, true); return; } if (!menu.contains(ev.target) && ev.target !== btn) { closeMenus(); document.removeEventListener('mousedown', away, true); } };
    setTimeout(() => document.addEventListener('mousedown', away, true), 0);
  }
  function place(btn, target) {
    const parent = btn.parentNode; if (!parent || !target.isConnected) return;
    const pr = parent.getBoundingClientRect(), r = target.getBoundingClientRect();
    btn.style.left = Math.round(r.right - pr.left - parent.clientLeft + parent.scrollLeft) + 'px';
    btn.style.top = Math.round(r.top - pr.top - parent.clientTop + parent.scrollTop) + 'px';
    // On a plot the button sits inside the top right corner. On a table that would cover the last header cell (and its
    // glossary tooltip), so it sits just outside the table's right edge whenever the frame has room for it there.
    const isTable = target.tagName === 'TABLE';
    const outside = isTable && r.right + btn.offsetWidth + 8 <= document.documentElement.clientWidth;
    // A table that scrolls sideways (phones: display:block, overflow-x:auto) has no room outside its right edge, and a button
    // over its corner would sit on the last header cell and scroll with it. It goes under the table's lower right corner, in a
    // strip of margin the table gives up for it, and stays out of the scrolling box.
    const scrolls = isTable && target.scrollWidth > target.clientWidth + 1 && getComputedStyle(target).overflowX !== 'visible';
    if (scrolls) {
      btn.style.top = Math.round(r.bottom - pr.top - parent.clientTop + parent.scrollTop + 2) + 'px';
      const need = Math.max(20, btn.offsetHeight) + 4;
      if (target._xMb !== need) { target.style.marginBottom = need + 'px'; target._xMb = need; }
    } else if (target._xMb) { target.style.marginBottom = ''; target._xMb = 0; }
    btn.style.transform = outside && !scrolls ? 'none' : 'translateX(-100%)';
  }
  function addButton(target, label, getItems, aria) {
    const parent = target.parentNode; if (!parent || parent.nodeType !== 1) return;
    if (getComputedStyle(parent).position === 'static') parent.style.position = 'relative';
    const btn = el('button', { type: 'button', class: 'sl-xbtn', text: label, 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'aria-label': aria });
    btn.addEventListener('click', (ev) => { ev.preventDefault(); ev.stopPropagation(); if (btn.getAttribute('aria-expanded') === 'true') closeMenus(); else { place(btn, target); openMenu(btn, getItems()); } });
    parent.insertBefore(btn, target.nextSibling);
    place(btn, target);
    const re = () => place(btn, target);
    target.addEventListener('pointerenter', re); target.addEventListener('focus', re); btn.addEventListener('pointerenter', re);
    target.setAttribute('data-sl-x', '1');
    if (target.localName === 'svg') {
      if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '0');
      if (!target.hasAttribute('role')) target.setAttribute('role', 'img');
      if (!target.hasAttribute('aria-label')) target.setAttribute('aria-label', (titleOf(target) || 'Plot') + '. Press Enter for export options.');
      target.addEventListener('keydown', (ev) => { if ((ev.key === 'Enter' || ev.key === ' ' || ev.key === 'ContextMenu' || (ev.key === 'F10' && ev.shiftKey)) && ev.target === target) { ev.preventDefault(); btn.click(); } });
    }
    btn._target = target;
  }
  const sized = (svg) => { const r = svg.getBoundingClientRect(); return r.width >= MIN_W && r.height >= MIN_H; };
  /** Add export buttons under `root` (default: the document). Safe to call again: it skips what it has done. */
  function install(root) {
    root = root || document; injectStyle();
    // A copy made for printing (print_view) opens the print dialog itself, once, when its report has been drawn.
    const SA = window.__STEMLEAF_STANDALONE;
    if (SA && SA.print_at_open && !state.printed && document.querySelector('.sl-report svg, .sl-report table')) { state.printed = true; setTimeout(() => { try { window.print(); } catch (_) { /* the browser menu still prints */ } }, 900); }
    const first = document.querySelector('.sl-report');
    for (const rep of root.querySelectorAll('.sl-report')) {
      if (rep === first && !rep.hasAttribute('data-sl-xrep')) {
        rep.setAttribute('data-sl-xrep', '1'); if (getComputedStyle(rep).position === 'static') rep.style.position = 'relative';
        const b = el('button', { type: 'button', class: 'sl-xbtn sl-xrep', text: 'Print / PDF', title: 'Print the whole report or save it as a PDF', 'aria-label': 'Print or save the whole report as PDF' });
        b.style.right = '6px'; b.style.top = '0'; b.style.margin = '0'; b.addEventListener('click', (ev) => { ev.preventDefault(); printReport(); });
        rep.append(b);
      }
      for (const svg of rep.querySelectorAll('svg')) {
        if (svg.hasAttribute('data-sl-x') || svg.closest('.sl-xmenu,.sl-xmodal,.sl-pop,.sl-menu,.sl-dialog') || (svg.parentNode.closest && svg.parentNode.closest('svg'))) continue;
        if (!sized(svg)) continue;
        addButton(svg, 'Export ▾', () => plotItems(svg), 'Export this plot');
      }
      for (const t of rep.querySelectorAll('table.sl-table')) {
        if (t.hasAttribute('data-sl-x') || t.closest('.sl-xmodal,.sl-pop,.sl-dialog')) continue;
        if (!t.rows.length || t.getBoundingClientRect().width === 0) continue;
        addButton(t, 'Table ▾', () => tableItems(t), 'Export this table');
      }
    }
    document.querySelectorAll('.sl-xbtn').forEach((b) => { if (b._target && !b._target.isConnected) b.remove(); });
  }

  K.figure = { svgString, pngBlob, tableText, tableCsv, install, svgParts, modal, setCtx: (c) => { state.ctx = c; }, get ctx() { return state.ctx; } };

  // Wrap K.connect to learn the ctx (callTool, status, standalone).
  const origConnect = K.connect;
  if (typeof origConnect === 'function') K.connect = async function () { const ctx = await origConnect.apply(this, arguments); state.ctx = ctx; return ctx; };

  // Keep buttons current: debounced observer on added nodes, plus a rescan after clicks (collapsing and expanding nodes).
  let timer = null;
  const schedule = (ms) => { clearTimeout(timer); timer = setTimeout(() => { try { install(document); } catch (e) { if (window.console) console.error('figure export', e); } }, ms || 200); };
  function start() {
    injectStyle(); schedule(50);
    try {
      new MutationObserver((muts) => { if (muts.some((m) => [...m.addedNodes].some((n) => n.nodeType === 1 && !(n.classList && (n.classList.contains('sl-xbtn') || n.classList.contains('sl-xmenu') || n.classList.contains('sl-xmodal')))))) schedule(200); })
        .observe(document.body || document.documentElement, { childList: true, subtree: true });
    } catch (_) { /* no observer: the click and resize rescans still run */ }
    document.addEventListener('click', () => schedule(300), true);
    document.addEventListener('keyup', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') schedule(300); }, true);
    window.addEventListener('resize', () => { document.querySelectorAll('.sl-xbtn').forEach((b) => b._target && place(b, b._target)); schedule(300); });
    window.addEventListener('scroll', closeMenus, true);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
