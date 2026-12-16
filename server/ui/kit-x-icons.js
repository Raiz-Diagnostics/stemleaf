/* Stemleaf kit add-on: the icon set and the report chrome that uses it.
 * One icon per analysis, each a miniature of the plot or table that analysis draws, plus icons for table actions and the
 * selection tools. All icons sit on a 32 unit grid with 2 unit strokes and flat fills in the Stemleaf palette only, so they
 * read at 20 px. Inline SVG built from strings; no assets, no network, no user data inside an icon.
 * Public surface:
 *   StemleafKit.icons.get(id, size = 24, { label, mono }) -> SVG markup (aria-hidden unless a label is given; mono draws
 *                                                            every mark in currentColor)
 *   StemleafKit.icons.el(id, size, opts)                   -> an <svg> element (same options)
 *   StemleafKit.icons.has(id), .ids(), .analyses, .actions, .palette, .tool (the tile this frame belongs to)
 * Chrome (frames only): the analysis icon beside the report's top title, icons in the Analyses menu, and a cleaner toolbar
 * (the selection tools as one group with icons, the "Ask Claude" button as the primary action). */
(function () {
  'use strict';
  const W = typeof window !== 'undefined' ? window : null;
  const K = W && W.StemleafKit;
  if (!K || K.icons) return;

  const C = '#00aeef', D = '#2f6189', S = '#5c6471', G = '#f2f2f3', P = '#eaf6fd', V = '#d55e00', WH = '#ffffff';
  const PALETTE = [C, D, S, G, P, V, WH];

  // ---------------------------------------------------------------- drawing helpers (strings)
  const n = (v) => String(Math.round(v * 100) / 100);
  const st = (col, dash) => `fill="none" stroke="${col}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"${dash ? ` stroke-dasharray="${dash}"` : ''}`;
  const ln = (x1, y1, x2, y2, col, dash) => `<line x1="${n(x1)}" y1="${n(y1)}" x2="${n(x2)}" y2="${n(y2)}" ${st(col, dash)}/>`;
  const pa = (d, col, dash) => `<path d="${d}" ${st(col, dash)}/>`;
  const fp = (d, fill) => `<path d="${d}" fill="${fill}"/>`;
  const pl = (pts, col, dash) => `<polyline points="${pts.map((p) => p.map(n).join(',')).join(' ')}" ${st(col, dash)}/>`;
  const dot = (x, y, col, r = 2) => `<circle cx="${n(x)}" cy="${n(y)}" r="${n(r)}" fill="${col}"/>`;
  const dots = (pts, col, r) => pts.map(([x, y]) => dot(x, y, col, r)).join('');
  const rc = (x, y, w, h, fill, rx = 0) => `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}"${rx ? ` rx="${n(rx)}"` : ''} fill="${fill}"/>`;
  const ro = (x, y, w, h, col, rx = 0, fill = 'none', dash) => `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}"${rx ? ` rx="${n(rx)}"` : ''} fill="${fill}" stroke="${col}" stroke-width="2" stroke-linejoin="round"${dash ? ` stroke-dasharray="${dash}"` : ''}/>`;
  const AX = pa('M5 4V27H28', S); // the plot axes most icons share
  const bars = (list, base, col) => list.map(([x, h, w = 3]) => rc(x, base - h, w, h, col)).join('');

  // ---------------------------------------------------------------- analyses (tool id -> marks)
  const ANALYSES = {
    // Describe and compare
    distribution: () => AX + bars([[8, 5], [12, 10], [16, 13], [20, 8], [24, 3]], 26, C)
      + ro(11, 4, 9, 5, V) + ln(8, 6.5, 11, 6.5, V) + ln(20, 6.5, 25, 6.5, V) + ln(15, 4, 15, 9, V),
    fit_y_by_x: () => AX + ln(8, 24, 27, 7, V) + dots([[9, 20], [12, 21], [14, 16], [17, 17], [20, 12], [23, 12], [25, 8]], D),
    matched_pairs: () => AX + ln(8, 15.5, 28, 15.5, D) + ln(8, 6, 28, 6, V, '3 3') + ln(8, 25, 28, 25, V, '3 3')
      + dots([[11, 12], [16, 19.5], [21, 11.5], [26, 18.5]], D, 2.2),
    graph_builder: () => AX + bars([[8, 7, 4], [13, 12, 4], [18, 9, 4], [23, 15, 4]], 26, C)
      + pl([[10, 15], [15, 9], [20, 13], [25, 6]], D) + dots([[10, 15], [15, 9], [20, 13], [25, 6]], D),
    // Model
    fit_model: () => AX + ln(7, 16, 28, 16, S, '2 3') + ln(8, 25, 27, 6, V)
      + dots([[9, 21], [11, 24], [14, 18], [16, 20], [19, 13], [21, 16], [24, 9], [26, 11]], D),
    partition: () => rc(12, 3, 8, 5, D, 1) + pa('M16 8V11H8V14M16 11H24V14', S) + rc(4, 14, 8, 5, C, 1) + rc(20, 14, 8, 5, D, 1)
      + pa('M24 19V22H20V24M24 22H28V24', S) + rc(16, 24, 7, 5, C, 1) + rc(25, 24, 6, 5, S, 1),
    dose_response: () => AX + pa('M6 24C14 24 15 7 28 7', V) + dots([[8, 23], [12, 22], [15, 17], [18, 11], [22, 9], [26, 7]], D),
    doe: () => ro(5, 12, 14, 14, S) + pa('M5 12L12 5H26V19L19 26M19 12L26 5', S) + pa('M12 5V19H26M12 19L5 26', S, '2 3')
      + dots([[5, 12], [19, 12], [5, 26], [19, 26], [12, 5], [26, 5], [26, 19]], C, 2.4) + dot(15.5, 15.5, D, 2.4),
    // Quality and process
    variability: () => pa('M5 4V27H28', S) + [[9, 7, 15], [15, 11, 20], [21, 6, 13], [26, 10, 19]].map(([x, a, b]) => ln(x, a, x, b, D) + dot(x, a, D) + dot(x, b, D)).join('')
      + pl([[9, 11], [15, 15.5], [21, 9.5], [26, 14.5]], C),
    control_chart: () => ln(4, 7, 28, 7, V, '3 3') + ln(4, 25, 28, 25, V, '3 3') + ln(4, 16, 28, 16, C)
      + pl([[5, 17], [9, 13], [13, 19], [17, 14], [21, 18], [24, 5], [28, 15]], D)
      + dots([[5, 17], [9, 13], [13, 19], [17, 14], [21, 18], [28, 15]], D) + dot(24, 5, V, 2.4),
    // Diagnostics and screening
    diagnostic: () => ro(4, 4, 24, 24, S, 1) + ln(4, 28, 28, 4, S, '2 3') + pa('M4 28C5 13 12 6 28 4', D) + dot(9.5, 10.5, V, 2.4),
    response_screening: () => AX + ln(6, 13, 28, 13, C, '3 3')
      + dots([[13, 19], [15, 23], [17, 24], [19, 21], [14, 16], [20, 17], [21, 15]], S)
      + dots([[8, 6], [10, 10], [24, 8], [26, 5]], V),
    // Survival
    survival: () => AX + pa('M5 6H10V10H15V14H21V17H28', D) + pa('M5 6H8V13H13V19H19V23H28', C),
    // Multivariate
    // a density ellipse around a correlated cloud
    multivariate: () => AX + `<ellipse cx="17" cy="15" rx="11" ry="5" transform="rotate(-38 17 15)" ${st(C)}/>`
      + dots([[11, 21], [15, 16], [19, 14], [23, 9]], D, 2.2),
    // a biplot: two loading arrows from the center over a few scores
    principal_components: () => dots([[9, 22], [14, 25], [22, 21]], S, 2.2)
      + pa('M8 26L25 9M19 9H25V15', D) + pa('M8 26L9 7M5.5 10.5L9 7L12.5 10.5', V),
    hierarchical_cluster: () => pa('M6 21V16H11V21M21 21V13H26V21M8.5 16V10H16V21M12.2 10V5H23.5V13', D)
      + rc(4, 24, 14, 4, C, 1) + rc(19, 24, 9, 4, D, 1),
    // Expression and prediction
    expression_qc: () => ln(3, 16, 29, 16, V, '2 3') + [[7, 11, 20], [13, 12, 19], [19, 10, 22], [25, 12, 20]]
      .map(([x, a, b]) => ln(x, a - 4, x, b + 4, D) + rc(x - 2.5, a, 5, b - a, C)).join(''),
    differential_expression: () => AX + fp('M7 10Q14 15 28 15L28 17Q14 17 7 22Z', C) + dots([[9, 6], [12, 8], [10, 25], [14, 23]], V),
    heatmap: () => pa('M8.5 11V6H23.5V11M16 6V3', D)
      + [[D, C, P], [C, P, D], [P, D, C]].map((row, i) => row.map((col, j) => rc(5 + 7.33 * j, 11 + 6 * i, 7.33, 6, col)).join('')).join('')
      + ro(5, 11, 22, 18, S),
    consensus_cluster: () => rc(5, 5, 13, 13, D) + rc(18, 18, 9, 9, C) + rc(18, 5, 9, 13, P) + rc(5, 18, 13, 9, P) + ro(5, 5, 22, 22, S),
    // two classes of samples and the boundary the classifier draws between them
    classifier: () => pa('M7 27C12 18 18 13 27 6', V, '3 3') + dots([[7, 9], [11, 6], [12, 13], [6, 16]], D, 2.4) + dots([[20, 22], [25, 18], [26, 25], [19, 27]], C, 2.4),
    classification_performance: () => [[D, P, P], [P, D, C], [P, P, D]].map((row, i) => row.map((col, j) => rc(5 + 7.5 * j, 5 + 7.5 * i, 6.5, 6.5, col)).join('')).join('')
      + ro(4, 4, 24, 24, S, 1),
    // the running sum rises to a peak; the members of the set are the ticks underneath
    enrichment: () => ln(4, 19, 28, 19, S) + pa('M4 19C8 6 13 5 16 6C21 8 24 14 28 19', D) + dot(15, 5.6, V, 2.4)
      + [6, 10, 13, 22].map((x) => ln(x, 24, x, 28, D)).join(''),
    // Tables and data
    data_table: () => ro(4, 5, 24, 22, S, 2) + rc(5, 6, 22, 4, D) + rc(5, 16, 22, 4, C) + ln(4, 21, 28, 21, S) + ln(12, 10, 12, 27, S) + ln(20, 10, 20, 27, S),
    matrix_profile: () => rc(4, 6, 16, 21, C) + ln(4, 11.5, 20, 11.5, WH) + ln(4, 16.5, 20, 16.5, WH) + ln(4, 21.5, 20, 21.5, WH) + ln(9.5, 6, 9.5, 27, WH) + ln(15, 6, 15, 27, WH)
      + rc(23, 7, 6, 3, D) + rc(23, 12, 4, 3, D) + rc(23, 17, 7, 3, D) + rc(23, 22, 3, 3, D),
    tabulate: () => rc(12, 4, 16, 5, D) + rc(12, 10, 7.5, 4, C) + rc(20.5, 10, 7.5, 4, C) + rc(4, 16, 7, 4, S) + rc(4, 23, 7, 4, S)
      + ln(14, 18, 17, 18, D) + ln(23, 18, 26, 18, D) + ln(14, 25, 18, 25, D) + ln(23, 25, 25, 25, D),
    // two linked reports: the selected bar in one is the selected point in the other
    workbench: () => ro(3, 4, 15, 14, S, 1.5, WH) + rc(6.5, 10, 3, 5, S) + rc(11, 7, 3, 8, C)
      + ro(14, 14, 15, 14, D, 1.5, WH) + dot(19, 23, S, 2) + dot(24, 19, C, 2.6),
    // Method validation
    limit_of_detection: () => AX + pa('M7 25C14 25 13 7 28 6', C) + ln(5, 8, 20, 8, V, '2 3') + ln(20, 8, 20, 27, V, '2 3')
      + dots([[8, 24], [12, 21], [16, 13], [21, 8], [25, 6]], D),
    linearity: () => AX + ln(7, 25, 28, 6, V)
      + dots([[9, 19], [9, 22.5], [9, 26], [15, 14], [15, 17.5], [15, 21], [21, 9], [21, 12.5], [21, 16], [27, 4], [27, 7.5], [27, 11]], D, 1.6),
    precision: () => rc(5, 5, 7, 8, D) + rc(5, 13, 7, 7, C) + rc(5, 20, 7, 7, S) + pa('M17 6Q20 20 28 23', D) + dots([[17, 6], [19.4, 14], [23, 19.5], [28, 23]], D, 1.8),
    reference_interval: () => ln(3, 27, 29, 27, S) + bars([[4, 3, 2.5], [25.5, 3, 2.5]], 26, S)
      + bars([[7.5, 7, 3], [11, 13, 3], [14.5, 17, 3], [18, 12, 3], [21.5, 6, 3]], 26, C) + ln(7, 4, 7, 27, V) + ln(25, 4, 25, 27, V),
    sample_size: () => AX + pa('M6 25C10 12 16 8 28 6', D) + ln(5, 10, 13, 10, C, '2 3') + ln(13, 10, 13, 27, C, '2 3') + dot(13, 10, V, 2.6),
    stability: () => AX + ln(8, 5, 27, 9, D) + ln(8, 7, 27, 13, C) + ln(8, 9, 27, 17, S) + ln(6, 21, 28, 21, V, '3 3') + ln(23, 21, 23, 27, V, '2 3'),
  };

  // ---------------------------------------------------------------- actions and tools
  const ACTIONS = {
    load: () => pa('M5 17V26H27V17', S) + pa('M16 4V19M10.5 13.5L16 19L21.5 13.5', D),
    export: () => pa('M5 17V26H27V17', S) + pa('M16 20V5M10.5 10.5L16 5L21.5 10.5', D),
    filter: () => `<path d="M5 6H27L19 16V25L13 28V16Z" fill="${C}" stroke="${D}" stroke-width="2" stroke-linejoin="round"/>`,
    exclude: () => dot(16, 16, D, 3.5) + `<circle cx="16" cy="16" r="10" ${st(V)}/>` + ln(9, 23, 23, 9, V),
    hide: () => `<path d="M3 16C8 8 24 8 29 16C24 24 8 24 3 16Z" ${st(D)}/>` + dot(16, 16, D, 3.5) + ln(6, 27, 26, 5, S),
    subset: () => ro(3, 5, 14, 22, S, 1.5) + rc(4, 10, 12, 4, C) + rc(4, 19, 12, 4, C) + pa('M20 16H28M24.5 12.5L28 16L24.5 19.5', D),
    stack: () => rc(3, 7, 5, 10, C) + rc(9, 7, 5, 10, D) + pa('M16 12H21M18.5 9.5L21 12L18.5 14.5', S) + rc(24, 4, 5, 12, C) + rc(24, 16, 5, 12, D),
    split: () => rc(3, 4, 5, 12, C) + rc(3, 16, 5, 12, D) + pa('M11 16H16M13.5 13.5L16 16L13.5 18.5', S) + rc(19, 11, 5, 10, C) + rc(25, 11, 5, 10, D),
    join: () => rc(4, 6, 9, 20, C, 1) + rc(19, 6, 9, 20, D, 1) + ln(13, 11, 19, 11, S) + ln(13, 16, 19, 16, S) + ln(13, 21, 19, 21, S),
    sort: () => rc(4, 5, 6, 4, D) + rc(4, 11, 11, 4, D) + rc(4, 17, 16, 4, D) + rc(4, 23, 21, 4, D) + pa('M27 4V16M24 13L27 16L30 13', C),
    journal: () => pa('M8 3H20L26 9V29H8Z', S) + pa('M20 3V9H26', S) + ln(12, 14, 22, 14, D) + ln(12, 19, 22, 19, D) + rc(12, 22, 3, 4, C) + rc(16, 23, 3, 3, C) + rc(20, 21, 3, 5, C),
    ask: () => pa('M5 7H27V21H15L9 27V21H5Z', D) + dots([[11, 14], [16, 14], [21, 14]], D, 1.8),
    'select-arrow': () => `<path d="M9 4V25L14 20L18 28L21.5 26.5L17.5 19H24Z" fill="${D}" stroke="${D}" stroke-width="2" stroke-linejoin="round"/>`,
    'select-box': () => ro(5, 5, 22, 22, D, 0, 'none', '3 3') + dots([[12, 13], [19, 18], [15, 21]], C, 2.2),
    'select-lasso': () => pa('M9 9C14 3 27 5 25 13C23 21 11 21 8 16C6 13 7 11 9 9Z', D, '3 3') + pa('M10 18Q8 23 12 28', D) + dots([[14, 12], [19, 14]], C, 2.2),
    clear: () => pa('M9 9L23 23M23 9L9 23', S),
    search: () => `<circle cx="13.5" cy="13.5" r="8" ${st(D)}/>` + ln(19.5, 19.5, 27, 27, D),
  };

  const ALL = Object.assign({}, ANALYSES, ACTIONS);
  const cache = {};
  const body = (id) => { if (!(id in cache)) cache[id] = ALL[id] ? ALL[id]() : ''; return cache[id]; };
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  /** SVG markup for an icon. Unknown ids return ''. */
  function get(id, size = 24, opts = {}) {
    if (!ALL[id]) return '';
    let inner = body(id);
    if (opts.mono) inner = inner.replace(/#(?:00aeef|2f6189|5c6471|d55e00)/g, 'currentColor').replace(/(fill|stroke)="#(?:f2f2f3|eaf6fd|ffffff)"/g, '$1="none"');
    const a11y = opts.label ? `role="img" aria-label="${esc(opts.label)}"` : 'aria-hidden="true" focusable="false"';
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="${size}" height="${size}" class="sl-icon" data-icon="${id}" ${a11y}>${opts.label ? `<title>${esc(opts.label)}</title>` : ''}${inner}</svg>`;
  }
  /** The icon as an element, parsed (never assigned as innerHTML). */
  function el(id, size = 24, opts = {}) {
    const markup = get(id, size, opts); if (!markup || typeof DOMParser === 'undefined') return null;
    const doc = new DOMParser().parseFromString(markup, 'image/svg+xml');
    return document.importNode(doc.documentElement, true);
  }
  const icons = { get, el, has: (id) => !!ALL[id], ids: () => Object.keys(ALL), analyses: Object.keys(ANALYSES), actions: Object.keys(ACTIONS), palette: PALETTE.slice(), tool: null };
  K.icons = icons;
  if (typeof document === 'undefined') return; // loaded in Node (checks): the drawing functions are all that is needed

  // ---------------------------------------------------------------- chrome: style
  const css = '.sl-icon{display:inline-block;flex:none;vertical-align:middle}'
    + '.sl-title-icon{display:inline-flex;flex:none;align-items:center;margin:0 2px 0 0}'
    + '.sl-toolbar.sl-toolbar-x{flex-wrap:wrap;gap:6px}'
    + '.sl-seg{display:inline-flex;border:1px solid var(--sl-ctl,#7d8591);border-radius:8px;overflow:hidden;background:#fff}'
    + '.sl-seg .sl-btn{border:0;border-radius:0;margin:0;display:inline-flex;align-items:center;gap:5px;padding:3px 9px}'
    + '.sl-seg .sl-btn+.sl-btn{border-left:1px solid #d3d6db}'
    + '.sl-seg .sl-btn.active{background:var(--sl-sel-bg,#cdebfa);box-shadow:inset 0 -2px 0 var(--sl-deep,#2f6189)}'
    + '.sl-seg .sl-btn:focus-visible{outline:2px solid var(--sl-deep,#2f6189);outline-offset:-2px}'
    + '.sl-toolbar-x .sl-clear{display:inline-flex;align-items:center;gap:4px;border-color:transparent;background:transparent;color:var(--sl-slate,#5c6471)}'
    + '.sl-toolbar-x .sl-clear:hover{border-color:var(--sl-ctl,#7d8591);background:#fff}'
    + '.sl-ask-wrap .sl-btn.sl-ask{display:inline-flex;align-items:center;gap:5px;background:var(--sl-deep,#2f6189);border-color:var(--sl-deep,#2f6189);color:#fff;border-radius:8px;padding:3px 8px}'
    + '.sl-ask-wrap{max-width:100%;min-width:0}.sl-ask-wrap>.sl-muted:empty{display:none}' // the note beside the button takes no room until it says something
    + '@media (max-width:480px){.sl-ask-wrap .sl-ask .sl-icon{display:none}}' // on a phone the label alone, so crowded toolbars still fit
    + '.sl-ask-wrap .sl-btn.sl-ask:hover{background:#244c6d}'
    + '.sl-ask-wrap .sl-btn.sl-ask:disabled{background:#7b8290;border-color:#7b8290;color:#fff}'
    + '.sl-pop-item .sl-icon{margin-right:6px}';
  if (!document.getElementById('sl-x-icons-style')) { const s = document.createElement('style'); s.id = 'sl-x-icons-style'; s.textContent = css; (document.head || document.documentElement).append(s); }

  // ---------------------------------------------------------------- chrome: which tile is this
  if (typeof K.connect === 'function') {
    const connect = K.connect;
    K.connect = function (opts) { if (opts && opts.toolName) icons.tool = opts.toolName; return connect.apply(this, arguments); };
  }

  // ---------------------------------------------------------------- chrome: icon beside the report's top title
  const SKIP = '.sl-filter, .sl-rows, .sl-modal, .sl-pop, [data-gl-node]';
  function decorateTitle() {
    const tool = icons.tool; if (!tool || !ANALYSES[tool]) return;
    const rep = document.querySelector('.sl-report'); if (!rep) return;
    const nodes = rep.querySelectorAll('.sl-node');
    for (const nd of nodes) {
      if (nd.closest(SKIP)) continue;
      const head = nd.querySelector(':scope > .sl-node-head'); if (!head) continue;
      if (head.querySelector(':scope > .sl-title-icon')) return;
      const title = head.querySelector(':scope > .sl-title'); if (!title) continue;
      const icon = el(tool, 18); if (!icon) return;
      const wrap = document.createElement('span'); wrap.className = 'sl-title-icon'; wrap.append(icon);
      head.insertBefore(wrap, title);
      return;
    }
  }
  let queued = false;
  const schedule = () => { if (queued) return; queued = true; (W.requestAnimationFrame || setTimeout)(() => { queued = false; try { decorateTitle(); } catch (_) { /* never break a tile */ } }); };
  const start = () => { schedule(); try { new MutationObserver(schedule).observe(document.body || document.documentElement, { childList: true, subtree: true }); } catch (_) { /* first pass still ran */ } };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();

  // ---------------------------------------------------------------- chrome: selection toolbar
  const TOOL_ICON = { Arrow: 'select-arrow', Box: 'select-box', Lasso: 'select-lasso' };
  if (K.select && typeof K.select.toolbar === 'function') {
    const toolbar = K.select.toolbar;
    K.select.toolbar = function () {
      const bar = toolbar.apply(this, arguments);
      try {
        const tools = [...bar.querySelectorAll('.sl-tool')];
        if (tools.length) {
          const seg = document.createElement('span'); seg.className = 'sl-seg'; seg.setAttribute('role', 'group'); seg.setAttribute('aria-label', 'Selection tool');
          bar.insertBefore(seg, tools[0]);
          for (const b of tools) {
            const id = TOOL_ICON[(b.textContent || '').trim()]; const ic = id && el(id, 16); if (ic) b.prepend(ic);
            b.setAttribute('aria-pressed', b.classList.contains('active') ? 'true' : 'false');
            b.addEventListener('click', () => tools.forEach((x) => x.setAttribute('aria-pressed', x === b ? 'true' : 'false')));
            seg.append(b);
          }
        }
        const clear = [...bar.querySelectorAll('.sl-btn')].find((b) => !b.classList.contains('sl-tool') && /^clear$/i.test((b.textContent || '').trim()));
        if (clear) { clear.classList.add('sl-clear'); const ic = el('clear', 14); if (ic) clear.prepend(ic); clear.setAttribute('aria-label', 'Clear selection'); }
        bar.classList.add('sl-toolbar-x');
      } catch (_) { /* the plain toolbar still works */ }
      return bar;
    };
  }

  // ---------------------------------------------------------------- chrome: the Ask button as the primary action
  if (K.chat && typeof K.chat.button === 'function') {
    const button = K.chat.button;
    K.chat.button = function () {
      const wrap = button.apply(this, arguments);
      try { const b = wrap.querySelector('.sl-ask'); const ic = b && el('ask', 16, { mono: true }); if (ic) b.prepend(ic); } catch (_) { /* label only */ }
      return wrap;
    };
  }

  // ---------------------------------------------------------------- chrome: icons in the Analyses menu
  if (typeof K.popMenu === 'function') {
    const popMenu = K.popMenu;
    K.popMenu = function (anchor, items) {
      const list = popMenu.apply(this, arguments);
      try {
        const P = W.StemleafPlatforms; if (!P || !list) return list;
        const byLabel = {}; for (const p of P.PLATFORMS) byLabel[p.label] = p.tool;
        const rows = list.querySelectorAll('.sl-pop-item');
        let k = 0;
        for (const it of items || []) {
          if (it.hr) continue;
          const row = rows[k++]; if (!row) break;
          const m = /^\s*(.+?)…$/.exec(String(it.label || ''));
          const tool = m && byLabel[m[1]]; const ic = tool && el(tool, 16);
          if (ic) row.prepend(ic);
        }
      } catch (_) { /* the plain menu still works */ }
      return list;
    };
  }
})();
