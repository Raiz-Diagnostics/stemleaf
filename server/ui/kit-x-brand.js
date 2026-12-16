/* Stemleaf kit add-on: the mark (an original stem-and-leaf display: stems, the stem line, leaves whose counts trace a bell),
 * the name lockup and the footer credit. Everything is inline SVG and text; no fonts or network assets. The same drawing is
 * in ui/logo.svg. Public surface: StemleafKit.brand = { mark(size), lockup(tagline), footer(text), svg }.
 * In a saved standalone document (not inside a frame) a small footer with the mark is added under the report. */
(function () {
  'use strict';
  const K = window.StemleafKit;
  if (!K || K.brand) return;
  const NS = 'http://www.w3.org/2000/svg';
  const DEEP = '#2f6189', CYAN = '#00aeef', SLATE = '#5c6471';
  const COUNTS = [2, 4, 6, 5, 3];
  const el = (tag, attrs) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs || {})) e.setAttribute(k, String(v)); return e; };

  /** The mark as an <svg> element of the given pixel size. Decorative unless a label is passed. */
  function mark(size = 32, label) {
    const svg = el('svg', { viewBox: '0 0 64 64', width: size, height: size, class: 'sl-mark' });
    if (label) { svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', label); } else svg.setAttribute('aria-hidden', 'true');
    svg.append(el('rect', { x: 17, y: 4, width: 3, height: 56, rx: 1.5, fill: DEEP }));
    COUNTS.forEach((n, i) => {
      const y = 9 + 12 * i;
      svg.append(el('rect', { x: 4, y: y - 2, width: 9, height: 4, rx: 2, fill: SLATE }));
      for (let j = 0; j < n; j++) svg.append(el('circle', { cx: 27 + 6.5 * j, cy: y, r: 2.8, fill: CYAN }));
    });
    return svg;
  }
  const text = (cls, s) => { const d = document.createElement('div'); d.className = cls; d.textContent = s; return d; };
  /** Mark, the name and a one-line description, for a header. */
  function lockup(tagline) {
    const words = document.createElement('div');
    words.append(text('sl-brand-name', 'Stemleaf'));
    if (tagline) words.append(text('sl-brand-tag', tagline));
    const box = document.createElement('div'); box.className = 'sl-brand'; box.append(mark(44), words); return box;
  }
  /** A quiet credit line with the small mark. */
  function footer(s) {
    const box = document.createElement('div'); box.className = 'sl-footer'; box.append(mark(14)); const t = document.createElement('span'); t.textContent = s; box.append(t); return box;
  }
  const css = '.sl-mark{display:inline-block;vertical-align:middle;flex:none}.sl-brand{display:flex;align-items:center;gap:10px}'
    + '.sl-brand-name{font-size:22px;font-weight:700;letter-spacing:-.01em;line-height:1.1;color:#000}.sl-brand-tag{font-size:13px;color:#5c6471}'
    + '.sl-footer{display:flex;align-items:center;gap:6px;margin:12px 0 2px;font-size:11.5px;color:#5c6471}';
  if (!document.getElementById('sl-x-brand-style')) { const st = document.createElement('style'); st.id = 'sl-x-brand-style'; st.textContent = css; (document.head || document.documentElement).append(st); }

  const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64">' + new XMLSerializer().serializeToString(mark(64)).replace(/^<svg[^>]*>/, '').replace(/<\/svg>$/, '') + '</svg>';
  K.brand = { mark, lockup, footer, svg: SVG };

  // A saved page (not a frame inside another page): the mark and the name under the report.
  if (window.__STEMLEAF_STANDALONE && window.parent === window) {
    const add = () => { const rep = document.querySelector('.sl-report'); if (rep && !rep.querySelector(':scope > .sl-footer')) rep.append(footer('Made with Stemleaf')); };
    if (document.querySelector('.sl-report')) add(); else document.addEventListener('DOMContentLoaded', add);
  }
})();
