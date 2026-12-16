/* Stemleaf kit add-on: the Assumptions outline node, advice lines with their one-click buttons, and the equivalence
   (TOST) interval plot. Used by Y by X and Matched Pairs (server/r/op_assumptions.R computes what these draw).
   Public surface: K.assumptions = { node(lines, facts, opts), advice(lines, opts), equivalencePlot(items, opts), LABELS }.
   Uses only the public window.StemleafKit surface and the DOM; injects its own <style>. */
(function () {
  'use strict';
  const K = window.StemleafKit; if (!K || K.assumptions) return;
  const { h, fmt } = K; const S = K.svg;

  const style = document.createElement('style');
  style.textContent = `
.asm-list{list-style:none;margin:2px 0 4px;padding:0;max-width:640px}
.asm-list li{display:flex;gap:7px;align-items:flex-start;margin:0 0 3px;line-height:1.3}
.asm-dot{flex:none;width:9px;height:9px;margin-top:4px;border-radius:50%;background:#009e73}
.asm-dot.note{background:#2f6189}
.asm-dot.caution{background:#e08a00}
.asm-text{flex:1 1 auto;min-width:0}
.asm-lv{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}
.asm-btn{flex:none;font:inherit;font-size:11px;padding:0 7px;line-height:17px;border:1px solid #9a9a9a;border-radius:3px;background:#f4f4f4;color:#000;cursor:pointer;white-space:nowrap}
.asm-btn:hover:not([disabled]){background:#cdebfa;border-color:#2f6189}
.asm-btn:focus-visible{outline:2px solid #2f6189;outline-offset:1px}
.asm-btn[disabled]{color:#777;cursor:default;background:transparent}
.asm-foot{font-size:11px;color:#555;margin:3px 0 2px;max-width:640px}
.asm-facts{margin-top:4px}
.asm-eq{max-width:100%;height:auto;display:block}
:where(.asm-eq text){font-size:11px;fill:#222}
:where(.asm-eq .asm-zone){fill:rgba(46,139,87,.10);stroke:none}
:where(.asm-eq .asm-edge){stroke:#009e73;stroke-width:1;stroke-dasharray:5 3}
:where(.asm-eq .asm-zero){stroke:#777;stroke-width:1}
:where(.asm-eq .asm-ci){stroke:#2f6189;stroke-width:2.2;fill:none}
:where(.asm-eq .asm-ci.yes){stroke:#009e73}
:where(.asm-eq .asm-ci.no){stroke:#c0392b}
:where(.asm-eq .asm-est){fill:#222}
:where(.asm-eq .sl-axis text){font-size:10.5px}
:where(.asm-eq .sl-axis line){stroke:#444}
:where(.asm-eq .asm-frame){fill:none;stroke:#b9b9b9}
`;
  document.head.appendChild(style);

  const LABELS = {
    unequal_var: 'Show unequal-variance tests', wilcoxon: 'Show rank tests', nonpar: 'Show nonparametric correlation',
    poly2: 'Fit quadratic', poly3: 'Fit cubic', bland_altman: 'Show Bland-Altman limits', ba_percent: 'Show percentage limits',
    passing_bablok: 'Show Passing-Bablok', deming: 'Show Deming',
  };
  const WORD = { ok: 'ok', note: 'note', caution: 'caution' };

  /** Advice lines: a colored dot (with a hidden word for screen readers), the text, and a button where `option` is set.
      opts: { onOption(id), isOn(id), labels } */
  function advice(lines, opts = {}) {
    const labels = Object.assign({}, LABELS, opts.labels || {});
    return h('ul', { class: 'asm-list' }, ...(lines || []).map((l) => {
      const li = h('li', null, h('span', { class: `asm-dot ${l.level}`, 'aria-hidden': 'true' }), h('span', { class: 'asm-lv', text: `${WORD[l.level] || l.level}: ` }), h('span', { class: 'asm-text', text: l.text }));
      if (l.option && opts.onOption) {
        const already = opts.isOn ? opts.isOn(l.option) : false;
        const b = h('button', { type: 'button', class: 'asm-btn', title: already ? 'Already shown in this report' : 'Turn this report on' }, already ? 'shown' : (labels[l.option] || l.option));
        if (already) b.disabled = true; else b.addEventListener('click', () => opts.onOption(l.option));
        li.append(b);
      }
      return li;
    }));
  }

  /** The Assumptions node. facts: [[check, statistic, p]] (p may be null); opts: { title, foot, adviceOpts, collapsed } */
  function node(lines, facts, opts = {}) {
    const kids = [advice(lines, opts.adviceOpts)];
    if (facts && facts.length) { // the numbers behind the advice, one disclosure click away so the node stays compact
      kids.push(K.node('Details', h('div', { class: 'asm-facts' }, K.table({ columns: [{ key: 'check', label: 'Check', align: 'text' }, { key: 'stat', label: 'Statistic', align: 'text' }, { key: 'p', label: 'p-Value', align: 'p' }],
        rows: facts.map(([check, stat, p]) => ({ check, stat, p })) })), { collapsed: !opts.factsOpen }));
    }
    if (opts.foot) kids.push(h('div', { class: 'asm-foot', text: opts.foot }));
    return K.node(opts.title || 'Assumptions', kids, { collapsed: !!opts.collapsed });
  }

  /** Equivalence interval plot: one row per item { label, difference, lower, upper, equivalent }, the equivalence zone
      +/- margin shaded, the interval colored green when it lies inside. opts: { margin, xlabel, ciLabel } */
  function equivalencePlot(items, opts = {}) {
    const rows = (items || []).filter((q) => Number.isFinite(q.difference) && Number.isFinite(q.lower) && Number.isFinite(q.upper));
    const m = opts.margin;
    const W = 560, rh = 22, top = 10, bottom = 44, left = Math.min(190, 40 + 6.2 * Math.max(8, ...rows.map((q) => String(q.label).length))), right = 92;
    const Hh = top + rows.length * rh + bottom;
    const lo0 = Math.min(-m, ...rows.map((q) => q.lower)), hi0 = Math.max(m, ...rows.map((q) => q.upper));
    const pad = (hi0 - lo0) * 0.06 || 1;
    const sx = S.linear([lo0 - pad, hi0 + pad], [left, W - right]);
    const svg = S.el('svg', { viewBox: `0 0 ${W} ${Hh}`, width: W, class: 'sl-svg asm-eq', role: 'img', 'aria-label': 'Equivalence test intervals against the margins' });
    svg.removeAttribute('height');
    const yb = top + rows.length * rh;
    svg.append(S.el('rect', { x: sx(-m), y: top, width: sx(m) - sx(-m), height: rows.length * rh, class: 'asm-zone' }));
    svg.append(S.el('rect', { x: left, y: top, width: W - right - left, height: rows.length * rh, class: 'asm-frame' }));
    for (const v of [-m, m]) svg.append(S.el('line', { x1: sx(v), x2: sx(v), y1: top, y2: yb, class: 'asm-edge' }));
    if (0 > lo0 - pad && 0 < hi0 + pad) svg.append(S.el('line', { x1: sx(0), x2: sx(0), y1: top, y2: yb, class: 'asm-zero' }));
    rows.forEach((q, i) => {
      const y = top + rh * i + rh / 2;
      const t = S.el('text', { x: left - 6, y: y + 4, 'text-anchor': 'end' }); t.textContent = q.label.length > 30 ? q.label.slice(0, 29) + '…' : q.label; svg.append(t);
      svg.append(S.el('line', { x1: sx(q.lower), x2: sx(q.upper), y1: y, y2: y, class: `asm-ci ${q.equivalent ? 'yes' : 'no'}` }));
      for (const e of [q.lower, q.upper]) svg.append(S.el('line', { x1: sx(e), x2: sx(e), y1: y - 4, y2: y + 4, class: `asm-ci ${q.equivalent ? 'yes' : 'no'}` }));
      const c = S.el('circle', { cx: sx(q.difference), cy: y, r: 3, class: 'asm-est' }); svg.append(c);
      const v = S.el('text', { x: W - right + 8, y: y + 4 }); v.textContent = q.equivalent ? 'equivalent' : 'not shown'; svg.append(v);
      const tip = S.el('title'); tip.textContent = `${q.label}: difference ${fmt.best(q.difference)}, ${opts.ciLabel || 'interval'} ${fmt.best(q.lower)} to ${fmt.best(q.upper)}, p ${fmt.p(q.p)}`; c.append(tip);
    });
    S.axisX(svg, sx, yb, { label: opts.xlabel || 'Difference' });
    return svg;
  }

  K.assumptions = { node, advice, equivalencePlot, LABELS };
})();
