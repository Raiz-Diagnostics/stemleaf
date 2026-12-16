/* Stemleaf kit add-on: the stem-and-leaf display, the product's namesake. Draws the lines the stem-and-leaf op returns (r/op_distribution_extra.R, with
 * the identical JavaScript port in ui/kit-r.js): stems in deep blue, a cyan rule, leaves in monospace. Public surface:
 *   StemleafKit.stem.render(lines, { n, note }) -> element   (lines: the strings the op returns)
 *   StemleafKit.stem.parse(lines) -> { rows: [{ stem, leaves }], caption: [..] }
 * A line that is not "stem | leaves" (the "The decimal point is ..." header) becomes the caption. */
(function () {
  'use strict';
  const K = window.StemleafKit;
  if (!K || K.stem) return;
  const css = '.sl-stem{margin:2px 2px 6px;font:13px/1.5 ui-monospace,SFMono-Regular,Consolas,"Courier New",monospace;overflow:auto;max-height:360px}'
    + '.sl-stem-cap{margin:0 0 4px;font:11.5px/1.4 system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;color:#5c6471}'
    + '.sl-stem-row{display:flex;align-items:baseline;white-space:pre}'
    + '.sl-stem-key{flex:none;min-width:3.2em;padding-right:8px;text-align:right;font-weight:700;color:#2f6189}'
    + '.sl-stem-bar{flex:none;align-self:stretch;width:0;border-left:2px solid #00aeef}'
    + '.sl-stem-leaves{padding-left:8px;letter-spacing:.14em;color:#111}';
  if (!document.getElementById('sl-x-stem-style')) { const st = document.createElement('style'); st.id = 'sl-x-stem-style'; st.textContent = css; (document.head || document.documentElement).append(st); }

  function parse(lines) {
    const rows = [], caption = [];
    for (const line of Array.isArray(lines) ? lines : []) {
      const m = /^\s*(-?\d+[*tfs.]?)\s\|\s?(.*)$/.exec(String(line));
      if (m) rows.push({ stem: m[1], leaves: m[2] });
      else if (String(line).trim()) caption.push(String(line).trim());
    }
    return { rows, caption };
  }
  function render(lines, opts = {}) {
    const { rows, caption } = parse(lines); const h = K.h;
    const cap = [...caption, opts.n != null ? `n = ${opts.n}, one leaf per value` : '', opts.note || ''].filter(Boolean).join('. ');
    return h('div', { class: 'sl-stem', 'data-stem': '1' }, h('div', { class: 'sl-stem-cap', text: cap }),
      ...rows.map((r) => h('div', { class: 'sl-stem-row' }, h('span', { class: 'sl-stem-key', text: r.stem }), h('span', { class: 'sl-stem-bar' }), h('span', { class: 'sl-stem-leaves', text: r.leaves }))));
  }
  K.stem = { render, parse };
})();
