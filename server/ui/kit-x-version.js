/* Stemleaf kit extension: the build label. Every tile ends with one quiet line naming the version and build that drew it
 * ("Stemleaf 0.5.1 (2026-11-16)"), so the user can tell whether the copy that is running is the
 * current one. When a result comes from a different build than the frame that draws it (an old copy of the server is still
 * running, or the host kept an old frame), the line says so and asks for a restart. Reports inside a Workbench or a journal
 * leave the line to the window around them. Public surface: StemleafKit.build = { info, label, element }. */
(function () {
  'use strict';
  const K = window.StemleafKit; if (!K) return;
  const B = window.__STEMLEAF_BUILD || null;
  const inner = !!window.__STEMLEAF_WB || (window.__STEMLEAF_STANDALONE && window.parent !== window);
  const css = '.sl-build{margin:10px 0 2px;font-size:11px;color:#5c6471;text-align:right}.sl-build.warn{color:#8a4b00;text-align:left;font-weight:600}@media print{.sl-build{display:none}}';
  if (!document.getElementById('sl-x-version-style')) { const st = document.createElement('style'); st.id = 'sl-x-version-style'; st.textContent = css; (document.head || document.documentElement).append(st); }
  const el = document.createElement('div'); el.className = 'sl-build'; el.setAttribute('data-sl-build', B ? B.id : '');
  el.textContent = B ? B.label : 'Stemleaf (version not recorded)';
  function place() { if (inner || el.isConnected || !document.body) return; document.body.append(el); }
  if (document.body) place(); else document.addEventListener('DOMContentLoaded', place);
  window.addEventListener('load', place);
  /** A result names the build that computed it; a different one than this frame's means two builds are in use. */
  function seen(resultBuild) {
    if (!B || !resultBuild || !resultBuild.id || resultBuild.id === B.id) { if (B) { el.classList.remove('warn'); el.textContent = B.label; } return; }
    el.classList.add('warn');
    el.textContent = `Two versions of Stemleaf are in use: this tile is drawn by ${B.version}${B.current === false ? ' with later changes' : ''} and the result came from ${resultBuild.version && resultBuild.version !== B.version ? resultBuild.version : 'a different copy of the code'}. Quit the app completely (File, then Exit) and open it again so one version runs.`;
  }
  window.addEventListener('message', (e) => {
    const m = e && e.data; if (!m || m.method !== 'ui/notifications/tool-result') return;
    const sc = m.params && m.params.structuredContent; const pv = sc && sc._provenance;
    if (pv && pv.build) seen(pv.build);
  });
  K.build = { info: B, label: B ? B.label : null, element: el, seen };
})();
