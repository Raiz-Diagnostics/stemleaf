/*
 * kit-x-link: the frame side of the Workbench (ui/workbench.html). Inlined in every frame and every saved document like
 * the other kit add-ons, and it does NOTHING unless the shell marked the frame: the shell puts
 * `window.__STEMLEAF_WB = { i: <report number> }` in a script ahead of the kit. Without that marker (a tile in a host, a saved
 * document, a journal, the shell itself) the first line below returns and nothing is installed or exposed.
 *
 * Inside a workbench the report is an ordinary standalone tile: its tool and the JavaScript R layer are in the page and
 * the table arrives from the shell, so it computes its own result. This add-on wraps K.connect so that
 *   - the first result is computed from the table the shell sends (no result is embedded),
 *   - the window's Data Filter is merged into every call (and removed from the spec the tile sees),
 *   - the shared selection (row numbers of the unfiltered table) is mapped to this report's positions and back,
 *   - row-state changes (the row_states tool) go to the shell, which applies them once and tells every report,
 *   - the report tells the shell its height and each result.
 * The tile's own Data Filter panel, Analyze button and "Keep selected" are hidden: the window has one of each.
 *
 * Messages (all objects { wb: <kind>, i: <report number>, ... }; each side accepts only its counterpart window):
 *   frame -> shell   hello                          the add-on loaded
 *                    height { h }                    document height in pixels
 *                    ran { rows, total, spec, text } a result was drawn (rows kept, rows in the table, the tile's spec)
 *                    error { message }               the first run failed
 *                    select { rows }                 this report's selection, as row numbers of the unfiltered table
 *                    rowstates { id, args }          request: a row_states call (the tool's own arguments)
 *                    reply { id, ok, result|error }  answer to a shell request
 *   shell -> frame   init { data, filter, selection }  the table (with states and subsets), the window filter, the selection
 *                    selection { rows }              the window's selection changed
 *                    states { states, subsets }      the row states changed: store them and rerun
 *                    filter { items }                the window's Data Filter changed: store it and rerun
 *                    rerun                           rerun with the same spec
 *                    snapshot { id }                 request: the last result and spec (for Save as journal)
 *                    reply { id, ok, result|error }  answer to a frame request
 */
(function () {
  'use strict';
  var WB = window.__STEMLEAF_WB;
  if (!WB || typeof WB.i !== 'number' || window.parent === window) return;
  var K = window.StemleafKit;
  if (!K || !K.connect || !K.select || !K.rows) return;
  var I = WB.i;
  var st = { ctx: null, userResult: null, pending: null, started: false, last: null, spec: null, filter: [], sel: [], nkept: 0, idMap: null, idMapFor: null, remote: false, mute: false, reqs: {}, seq: 0, lastH: 0, posts: 0 };

  function post(m) { m.i = I; try { window.parent.postMessage(m, '*'); } catch (e) { /* the shell is gone */ } }
  function tag(x) { var o = { _wb: 1 }; for (var k in x) if (Object.prototype.hasOwnProperty.call(x, k) && k !== '_wb') o[k] = x[k]; return o; }

  // ---- styles: one filter, one Analyze menu and one "Keep selected" per window
  (function () {
    var s = document.createElement('style');
    s.textContent = '.sl-filter{display:none!important}.sl-analyze-btn{display:none!important}button[title^="Data Filter: keep"]{display:none!important}html,body{background:#fff}';
    (document.head || document.documentElement).appendChild(s);
  })();

  // ---- selection: shell rows (numbers of the unfiltered table) <-> this report's positions
  function positionsFor(rows) {
    var ids = K.rows._ids, out = [], k;
    if (!ids) { for (k = 0; k < rows.length; k++) if (rows[k] >= 0 && rows[k] < st.nkept) out.push(rows[k]); return out; }
    if (st.idMapFor !== ids) { st.idMap = new Map(); for (var p = 0; p < ids.length; p++) st.idMap.set(ids[p], p); st.idMapFor = ids; }
    for (k = 0; k < rows.length; k++) { var q = st.idMap.get(rows[k]); if (q !== undefined) out.push(q); }
    return out;
  }
  function applySel() {
    var want = positionsFor(st.sel), have = K.select.get();
    var same = want.length === have.size; if (same) for (var k = 0; k < want.length; k++) if (!have.has(want[k])) { same = false; break; }
    if (same) return;
    st.remote = true;
    try { K.select.replace(want); } catch (e) { console.error(e); } finally { st.remote = false; }
  }
  K.select.on(function () {
    if (st.remote || st.mute) return;
    st.sel = K.rows.selectedRowIds();
    post({ wb: 'select', rows: st.sel });
  });

  // ---- results
  function after(r) {
    var sc = r && r.structuredContent;
    if (sc && sc._spec && Array.isArray(sc._spec.filter)) { // the tile never sees the window's items in its spec
      var own = sc._spec.filter.filter(function (x) { return !x._wb; });
      if (own.length) sc._spec.filter = own; else delete sc._spec.filter;
    }
    if (sc && !r.isError && !sc.error) {
      st.last = r; st.spec = sc._spec || st.spec; st.nkept = typeof sc._nrow === 'number' ? sc._nrow : st.nkept;
      post({ wb: 'ran', rows: sc._nrow, total: sc._nrow_total, spec: sc._spec || null, text: r.content && r.content[0] ? String(r.content[0].text || '').slice(0, 600) : '' });
    }
    st.mute = true; // the tile redraws first (it may clear the selection while it does); then the window's selection is put back
    setTimeout(function () { applySel(); st.mute = false; }, 40);
    setTimeout(applySel, 250);
    return r;
  }
  function showError(msg) {
    var root = document.getElementById('root') || document.body;
    var old = root.querySelector(':scope > .wb-err'); if (old) old.remove();
    var box = document.createElement('div'); box.className = 'sl-notice wb-err'; box.setAttribute('role', 'alert'); box.textContent = msg;
    root.prepend(box);
  }
  function deliver(r) {
    var sc = r && r.structuredContent;
    if (!sc || r.isError || sc.error) { var m = (sc && sc.error) || (r && r.content && r.content[0] && r.content[0].text) || 'the report could not be computed'; showError(m); post({ wb: 'error', message: String(m).slice(0, 400) }); return; }
    var old = document.querySelector('.wb-err'); if (old) old.remove();
    st.userResult(r);
  }
  function rerun() {
    var f = K.rows._rerun;
    try {
      if (typeof f === 'function') return Promise.resolve(f());
      if (st.ctx && st.spec) return st.ctx.call(st.spec).then(deliver);
    } catch (e) { console.error(e); }
    return Promise.resolve();
  }
  function start(d) {
    var SA = window.__STEMLEAF_STANDALONE;
    SA.data = d.data; st.filter = Array.isArray(d.filter) ? d.filter : []; st.sel = Array.isArray(d.selection) ? d.selection : [];
    st.started = true;
    st.ctx.call(SA.arguments || {}).then(deliver, function (e) { if (e && e.standalone) return; showError(String(e && e.message || e)); post({ wb: 'error', message: String(e && e.message || e) }); });
  }

  // ---- requests to the shell
  function request(kind, payload) {
    return new Promise(function (res, rej) {
      var id = ++st.seq; st.reqs[id] = { res: res, rej: rej };
      var m = { wb: kind, id: id }; for (var k in payload) m[k] = payload[k];
      post(m);
      setTimeout(function () { if (st.reqs[id]) { delete st.reqs[id]; rej(new Error('the workbench did not answer')); } }, 20000);
    });
  }

  // ---- messages from the shell
  window.addEventListener('message', function (e) {
    if (e.source !== window.parent) return;
    var d = e.data; if (!d || typeof d.wb !== 'string') return;
    switch (d.wb) {
      case 'init': if (st.ctx) { if (!st.started) start(d); } else st.pending = d; break;
      case 'selection': st.sel = Array.isArray(d.rows) ? d.rows : []; if (st.started) applySel(); break;
      case 'states': if (st.started) { var SA = window.__STEMLEAF_STANDALONE; SA.data.states = d.states; SA.data.subsets = d.subsets; rerun(); } break;
      case 'filter': st.filter = Array.isArray(d.items) ? d.items : []; if (st.started) rerun(); break;
      case 'rerun': if (st.started) rerun(); break;
      case 'snapshot': {
        var r = st.last, out = null;
        if (r) {
          var sc = Object.assign({}, r.structuredContent), spec = Object.assign({}, sc._spec || {}), own = Array.isArray(spec.filter) ? spec.filter : [];
          var items = own.concat(st.filter.map(function (x) { var o = Object.assign({}, x); delete o._wb; return o; }));
          if (items.length) spec.filter = items; else delete spec.filter;
          sc._spec = spec; out = { content: r.content, structuredContent: sc, spec: spec };
        }
        post({ wb: 'reply', id: d.id, ok: !!out, result: out, error: out ? undefined : 'no result yet' });
        break;
      }
      case 'reply': { var q = st.reqs[d.id]; if (q) { delete st.reqs[d.id]; if (d.ok) q.res(d.result); else q.rej(new Error(d.error || 'failed')); } break; }
    }
  });

  // ---- the connection
  var origConnect = K.connect;
  K.connect = async function (opts) {
    var o = Object.assign({}, opts);
    st.userResult = opts.onResult || function () {};
    o.onResult = function (r) { if (r && r.structuredContent) st.userResult(r); }; // no result is embedded: the first one is computed when the table arrives
    var ctx = await origConnect.call(K, o);
    st.ctx = ctx;
    var rawCall = ctx.call.bind(ctx), rawTool = ctx.callTool.bind(ctx);
    ctx.call = function (args) {
      var a = Object.assign({}, args), own = Array.isArray(a.filter) ? a.filter : (a.filter ? [a.filter] : []);
      var merged = own.concat(st.filter.map(tag));
      if (merged.length) a.filter = merged; else delete a.filter;
      return rawCall(a).then(after);
    };
    ctx.callTool = function (name, args) {
      if (name === 'row_states') {
        var a = Object.assign({}, args); delete a.dataset;
        return request('rowstates', { args: a }).then(function (res) {
          var SA = window.__STEMLEAF_STANDALONE; SA.data.states = res.states; SA.data.subsets = res.subsets;
          return { content: [{ type: 'text', text: 'row states updated in this window' }], structuredContent: { id: SA.data.id, states: res.states, subsets: res.subsets, counts: res.counts } };
        }, function (err) { return { isError: true, content: [{ type: 'text', text: 'row_states failed: ' + err.message }], structuredContent: { error: err.message } }; });
      }
      return rawTool(name, args);
    };
    if (st.pending) { var p = st.pending; st.pending = null; setTimeout(function () { start(p); }, 0); }
    return ctx;
  };

  // ---- height and hello
  function sendHeight() {
    var h = Math.ceil(document.documentElement.getBoundingClientRect().height);
    if (Math.abs(h - st.lastH) < 2 || st.posts > 200) return;
    st.lastH = h; st.posts++; post({ wb: 'height', h: h });
  }
  function boot() {
    post({ wb: 'hello' });
    if (window.ResizeObserver) { var ro = new ResizeObserver(sendHeight); ro.observe(document.documentElement); if (document.body) ro.observe(document.body); }
    sendHeight();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
  K.link = { frame: I, state: st };
})();
