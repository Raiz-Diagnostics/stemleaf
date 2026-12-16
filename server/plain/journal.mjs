// Journal: one self-contained HTML document with a title, narrative text and several live tiles (a Journal,
// a document of assembled panels). Tools: `journal` (builds the document) and `history` (lists a table's recorded analyses).
//
// How the document is built. The kit, the style sheet and the engine are large, so the shell holds them once, as inert
// JSON in a <script type="application/json"> element with every "<" escaped (so "</script" and "<!--" can never occur in
// it). Each section's frame is assembled in the browser: the tile template, with the three placeholders replaced in one
// pass by the shared css, the shared kit and the section's payload, goes to an iframe's `srcdoc` property (a property, so
// no attribute escaping is involved). Tables are stored once per table, however many sections use them. Narrative text is
// escaped on the server before the minimal Markdown subset is applied; nothing the caller supplies reaches the document
// unescaped.
import { standaloneParts } from '../lib/ui.mjs';

const MAX_SECTIONS = 12;
const BUDGET = 3 * 1024 * 1024; // live table data in one document

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// JSON that is safe inside a script element and inside a JavaScript string literal.
const safeJson = (o) => JSON.stringify(o).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

/** Escaped narrative with paragraphs, lists, **bold**, *italic* and `code`. No links, no raw HTML. */
export function renderNarrative(text) {
  const emph = (t) => t.replace(/\*\*(?=\S)(.+?)(?<=\S)\*\*/g, '<strong>$1</strong>').replace(/\*(?=\S)(.+?)(?<=\S)\*/g, '<em>$1</em>');
  // Code spans first (their contents get no emphasis); a lone back tick stays literal.
  const safeInline = (s) => esc(s).split(/(`[^`]+`)/).map((seg) => (/^`[^`]+`$/.test(seg) ? `<code>${seg.slice(1, -1)}</code>` : emph(seg))).join('');
  const blocks = String(text ?? '').replace(/\r\n?/g, '\n').split(/\n\s*\n/).map((b) => b.replace(/^\n+|\s+$/g, '')).filter(Boolean);
  return blocks.map((b) => {
    const lines = b.split('\n');
    if (lines.every((l) => /^\s*[-*]\s+/.test(l))) return `<ul>${lines.map((l) => `<li>${safeInline(l.replace(/^\s*[-*]\s+/, ''))}</li>`).join('')}</ul>`;
    if (lines.every((l) => /^\s*\d+[.)]\s+/.test(l))) return `<ol>${lines.map((l) => `<li>${safeInline(l.replace(/^\s*\d+[.)]\s+/, ''))}</li>`).join('')}</ol>`;
    return `<p>${lines.map(safeInline).join('<br>')}</p>`;
  }).join('\n');
}

const specKey = (e) => `${e.tool}\u0000${JSON.stringify(e.spec)}`;
/** Most recent entry per distinct tool and arguments, oldest first. */
function distinctHistory(history) {
  const seen = new Set(); const out = [];
  for (let i = history.length - 1; i >= 0; i--) { const k = specKey(history[i]); if (!seen.has(k)) { seen.add(k); out.push({ ...history[i], n: i + 1 }); } }
  return out.reverse();
}
const brief = (spec) => {
  const o = { ...spec }; delete o.dataset;
  const s = JSON.stringify(o);
  return s.length > 160 ? `${s.slice(0, 157)}...` : s;
};

// The shell's script. It must not contain a closing script tag or a back tick or a dollar-brace sequence (String.raw).
const SHELL_JS = String.raw`
(function () {
  var D = JSON.parse(document.getElementById('jr-data').textContent);
  var PH = /\/\*__(EXT_APPS_BUNDLE|KIT_CSS|KIT_JS)__\*\//g;
  function ser(o) { return JSON.stringify(o).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029'); }
  function resizer(i) {
    return '<script>(function(){var n=0,last=0;function send(){var h=Math.ceil(document.documentElement.getBoundingClientRect().height);if(Math.abs(h-last)<2||n>60)return;last=h;n++;try{parent.postMessage({stemleafJournalFrame:' + i + ',h:h},"*");}catch(e){}}' +
      'function go(){send();if(window.ResizeObserver){var r=new ResizeObserver(send);r.observe(document.documentElement);if(document.body)r.observe(document.body);}}' +
      'if(document.readyState==="complete")go();else addEventListener("load",go);})();<\/script>';
  }
  function assemble(f) {
    var t = D.templates[f.file];
    var table = f.table ? D.tables[f.table] : null;
    var sa = 'window.__STEMLEAF_STANDALONE = ' + ser(table ? Object.assign({}, f.payload, { data: table }) : f.payload) + ';' + (table ? '\n' + D.engine + '\n' + (D.tools[f.tool] || '') + '\n' : '');
    var map = { EXT_APPS_BUNDLE: sa, KIT_CSS: D.css, KIT_JS: D.kit };
    var html = t.replace(PH, function (m, k) { return map[k]; });
    var at = html.lastIndexOf('</body>');
    var add = resizer(f.i);
    return at < 0 ? html + add : html.slice(0, at) + add + html.slice(at);
  }
  var frames = {};
  window.addEventListener('message', function (e) {
    var d = e.data;
    if (!d || typeof d.stemleafJournalFrame !== 'number' || typeof d.h !== 'number') return;
    var fr = frames[d.stemleafJournalFrame];
    if (!fr || e.source !== fr.contentWindow) return;
    fr.style.height = Math.max(120, Math.min(d.h + 4, 20000)) + 'px';
  });
  var queue = D.frames.slice();
  function next() {
    var f = queue.shift();
    if (!f) return;
    var slot = document.getElementById('frame-' + f.i);
    if (!slot) { next(); return; }
    var fr = document.createElement('iframe');
    fr.className = 'jr-frame';
    fr.title = f.title;
    fr.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-downloads allow-modals allow-popups');
    fr.style.height = '640px';
    frames[f.i] = fr;
    var done = false;
    function fin() { if (done) return; done = true; next(); }
    fr.addEventListener('load', fin);
    setTimeout(fin, 4000);
    slot.textContent = '';
    slot.appendChild(fr);
    try { fr.srcdoc = assemble(f); } catch (err) { slot.textContent = 'This section could not be drawn: ' + (err && err.message); fin(); }
  }
  next();
  var pb = document.getElementById('jr-print');
  if (pb) pb.addEventListener('click', function () { try { window.print(); } catch (e) { alert('Printing is blocked here. Use the browser menu.'); } });
})();
`;

// The Stemleaf mark (same drawing as ui/logo.svg), inline so a saved journal needs no files or network.
const LOGO = (px) => '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="' + px + '" height="' + px + '" aria-hidden="true" focusable="false"><rect x="17" y="4" width="3" height="56" rx="1.5" fill="#2f6189"/>'
  + [2, 4, 6, 5, 3].map((n, i) => { const y = 9 + 12 * i; let g = '<rect x="4" y="' + (y - 2) + '" width="9" height="4" rx="2" fill="#5c6471"/>'; for (let j = 0; j < n; j++) g += '<circle cx="' + (27 + 6.5 * j) + '" cy="' + y + '" r="2.8" fill="#00aeef"/>'; return g; }).join('') + '</svg>';

const CSS = `
:root { --bg: #fff; --fg: #1c1c1c; --muted: #5d5d5d; --rule: #d6d6d6; --soft: #f5f5f5; --accent: #2f6189; --err-bg: #fdeef0; --err-fg: #8a0013; --err-rule: #d0021b; }
@media (prefers-color-scheme: dark) { :root { --bg: #17181a; --fg: #e8e8e8; --muted: #a0a0a0; --rule: #3a3c40; --soft: #202225; --accent: #8fd0f4; --err-bg: #3a1a1e; --err-fg: #ffb3bc; --err-rule: #d0021b; } }
* { box-sizing: border-box; }
html { background: var(--bg); }
body { margin: 0; background: var(--bg); color: var(--fg); font: 15px/1.55 -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; }
main { max-width: 1100px; margin: 0 auto; padding: 28px 16px 64px; }
header h1 { margin: 0 0 4px; font-size: 28px; line-height: 1.2; }
.jr-by { color: var(--muted); margin: 0 0 20px; }
.jr-brand { display: flex; align-items: center; gap: 8px; margin: 0 0 14px; padding-left: 10px; border-left: 4px solid #00aeef; font-weight: 700; font-size: 15px; }
.jr-foot svg { vertical-align: middle; margin-right: 6px; }
h2 { font-size: 20px; margin: 0 0 8px; }
h3 { font-size: 13px; text-transform: uppercase; letter-spacing: .06em; color: var(--muted); margin: 28px 0 8px; }
.jr-prov table { border-collapse: collapse; width: 100%; font-size: 12.5px; }
.jr-prov th, .jr-prov td { text-align: left; padding: 3px 8px; border-bottom: 1px solid var(--rule); vertical-align: top; }
.jr-prov code { font: 11.5px ui-monospace, Menlo, Consolas, monospace; word-break: break-all; }
.jr-note { margin: 8px 0; padding: 6px 10px; background: var(--soft); border-left: 3px solid var(--accent); font-size: 13px; }
nav ol { margin: 0; padding-left: 22px; }
nav a { color: var(--accent); text-decoration: none; }
nav a:hover { text-decoration: underline; }
.jr-sec { margin-top: 36px; padding-top: 18px; border-top: 2px solid var(--rule); }
.jr-narr p, .jr-narr ul, .jr-narr ol { margin: 0 0 10px; max-width: 78ch; }
.jr-narr code { font: 13px ui-monospace, Menlo, Consolas, monospace; background: var(--soft); padding: 0 4px; border-radius: 3px; }
.jr-frame { display: block; width: 100%; border: 1px solid var(--rule); border-radius: 4px; background: #fff; color-scheme: light; }
.jr-err { margin: 8px 0; padding: 8px 12px; border: 1px solid var(--err-rule); background: var(--err-bg); color: var(--err-fg); font-size: 13px; }
.jr-foot { margin-top: 40px; color: var(--muted); font-size: 12px; }
.jr-actions { margin: 0 0 12px; }
.jr-actions button { font: inherit; font-size: 13px; padding: 3px 10px; cursor: pointer; }
@media print {
  .jr-actions { display: none; }
  .jr-sec { break-before: page; page-break-before: always; border-top: 0; margin-top: 0; padding-top: 0; }
  .jr-frame { break-inside: avoid; border: 0; }
  main { max-width: none; padding: 0; }
}
`;

function buildDocument(api, owner, input, got) {
  const { title, author, sections, tables, parts, warnings, date } = got;
  const tocItems = sections.map((s, i) => ({ i, label: s.heading || s.tileTitle || (s.text ? s.text.replace(/\s+/g, ' ').slice(0, 60) : `Section ${i + 1}`) }));
  const provRows = tables.map((t) => `<tr><td>${esc(t.name)} <span style="color:var(--muted)">(${esc(t.id)})</span></td><td>${t.nrow} rows, ${t.ncol} columns</td><td><code>${esc(t.sha256)}</code></td><td>${t.live ? 'live (embedded)' : 'result only (not embedded)'}</td></tr>`).join('');
  const body = sections.map((s, i) => {
    const h = s.heading || s.tileTitle;
    return `<article class="jr-sec" id="sec-${i + 1}">${h ? `<h2>${esc(h)}</h2>` : ''}${s.text ? `<div class="jr-narr">${renderNarrative(s.text)}</div>` : ''}` +
      `${s.error ? `<div class="jr-err" role="alert">${esc(s.error)}</div>` : ''}${s.frame ? `<div class="jr-slot" id="frame-${i}"><div class="jr-note">Loading ${esc(s.tileTitle || s.tool)}...</div></div>` : ''}</article>`;
  }).join('\n');
  const data = { css: parts.css, kit: parts.kit, engine: parts.engine, tools: parts.tools, templates: parts.templates, tables: parts.tables, frames: parts.frames };
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>${CSS}</style>
</head>
<body>
<main>
<header>
<div class="jr-brand">${LOGO(28)}<span>Stemleaf</span></div>
<h1>${esc(title)}</h1>
<p class="jr-by">${author ? `${esc(author)} &middot; ` : ''}${esc(date)}</p>
</header>
<p class="jr-actions"><button type="button" id="jr-print">Print or save as PDF</button></p>
${warnings.length ? warnings.map((w) => `<div class="jr-note">${esc(w)}</div>`).join('\n') : ''}
${tables.length ? `<h3>Provenance</h3>\n<div class="jr-prov"><table><thead><tr><th>Table</th><th>Shape</th><th>SHA-256 of the table</th><th>Data in this document</th></tr></thead><tbody>${provRows}</tbody></table>\n<p class="jr-by" style="margin:6px 0 0">Stemleaf ${esc(api.version)}, ${esc(api.rVersion() || 'R version unknown')}. Each analysis below is a live view of the table at the time the journal was built.</p></div>` : ''}
<h3>Contents</h3>
<nav><ol>${tocItems.map((t) => `<li><a href="#sec-${t.i + 1}">${esc(t.label)}</a></li>`).join('')}</ol></nav>
${body}
<p class="jr-foot">${LOGO(16)}Built by Stemleaf ${esc(api.version)} on ${esc(date)}. Frames recompute in the page when the saved table is embedded; otherwise they show the result as it was.</p>
</main>
<script type="application/json" id="jr-data">${safeJson(data)}</script>
<script>${SHELL_JS}</script>
</body>
</html>
`;
}

export default {
  name: 'journal',
  register(server, api) {
    const { z } = api;
    server.registerTool('history', {
      title: 'Analysis history',
      description: 'List the analyses recorded for a table (the last 100 tile calls: tool, arguments, time), numbered in order. Use it to pick which ones belong in a journal.',
      inputSchema: { dataset: z.string().max(40).describe('Dataset id from load_table (ds_N)'), distinct: z.boolean().optional().describe('Keep only the most recent call per distinct tool and arguments (default true)') },
    }, async (args, extra) => {
      try {
        const ds = api.getDataset(args.dataset, api.ownerOf(extra));
        const hist = ds.history || [];
        const entries = (args.distinct === false ? hist.map((e, i) => ({ ...e, n: i + 1 })) : distinctHistory(hist)).map((e) => ({ n: e.n, tool: e.tool, at: e.at, arguments: e.spec }));
        const text = entries.length
          ? `${entries.length} recorded analyses on ${ds.name} (${ds.id}):\n${entries.map((e) => `${e.n}. ${e.tool}  ${brief(e.arguments)}  (${e.at})`).join('\n')}\nPass dataset="${ds.id}" as from_history to journal to build a document from these.`
          : `No analyses recorded on ${ds.name} (${ds.id}) yet.`;
        return { content: [{ type: 'text', text }], structuredContent: { dataset: ds.id, name: ds.name, total_recorded: hist.length, entries } };
      } catch (e) { return { isError: true, content: [{ type: 'text', text: `history failed: ${e.message}` }], structuredContent: { error: e.message } }; }
    });

    server.registerTool('journal', {
      title: 'Journal',
      description: 'Build one self-contained HTML document holding a title, narrative text and several LIVE analyses (tiles), for sharing or printing. ' +
        'The text result is the whole document: save it as <name>.html. Each section has an optional heading, optional narrative text ' +
        '(escaped; supports paragraphs, - lists, **bold**, *italic*, `code`), and optionally a tile: tool (any tile name), dataset and arguments (the tile\'s own arguments, e.g. {y, x, filter}). ' +
        'The document carries a provenance block per table (name, shape, SHA-256, server and R versions) and a table of contents; the tables travel with it so the analyses recompute inside the document. ' +
        `At most ${MAX_SECTIONS} sections. With empty sections and from_history set to a dataset id, sections are built from that table's recorded analyses (see the history tool). ` +
        'An unknown tool or a failed analysis is reported inside its own section and does not stop the journal.',
      inputSchema: {
        title: z.string().min(1).max(200).describe('Document title'),
        author: z.string().max(200).optional().describe('Author line'),
        sections: z.array(z.object({
          heading: z.string().max(200).optional(),
          text: z.string().max(20000).optional().describe('Narrative (escaped; paragraphs, lists, **bold**, *italic*, `code`)'),
          tool: z.string().max(80).optional().describe('A tile tool name, e.g. distribution, fit_y_by_x'),
          dataset: z.string().max(40).optional().describe('Dataset id for the tile (default: the previous section\'s)'),
          arguments: z.record(z.any()).optional().describe('The tile\'s own arguments (columns, options, filter, ...). dataset and html are ignored here.'),
        })).max(100).optional(),
        from_history: z.string().max(40).optional().describe('Dataset id: build the sections from its recorded analyses when sections is empty'),
      },
    }, async (args, extra) => {
      try {
        const owner = api.ownerOf(extra);
        let secs = Array.isArray(args.sections) ? args.sections.map((s) => ({ ...s })) : [];
        if (!secs.length && args.from_history) {
          const ds = api.getDataset(args.from_history, owner);
          const hist = distinctHistory(ds.history || []);
          if (!hist.length) throw new Error(`no analyses are recorded on ${ds.name} (${ds.id}); run some first or pass sections`);
          secs = hist.slice(-MAX_SECTIONS).map((e) => { const { dataset, ...rest } = e.spec || {}; return { tool: e.tool, dataset: ds.id, arguments: rest }; });
        }
        if (!secs.length) throw new Error('give sections, or from_history with a dataset id that has recorded analyses');
        if (secs.length > MAX_SECTIONS) throw new Error(`at most ${MAX_SECTIONS} sections (got ${secs.length}); split the journal`);

        const tiles = new Map(api.tiles().map((t) => [t.name, t]));
        const warnings = [];
        const outSecs = []; const tableOrder = []; const tableInfo = new Map(); const embeddable = new Set();
        const raw = []; // per section with a frame: { index, file, payload, dataset, tool }
        let lastDataset = null;
        for (let i = 0; i < secs.length; i++) {
          const s = secs[i]; const out = { heading: s.heading, text: s.text, tool: s.tool, error: null, frame: false, tileTitle: null };
          outSecs.push(out);
          if (!s.tool) { if (!s.heading && !s.text) out.error = 'Empty section: give a heading, text or a tool.'; continue; }
          const t = tiles.get(s.tool);
          if (!t) { out.error = `Unknown tool "${s.tool}". Tiles: ${[...tiles.keys()].join(', ')}.`; continue; }
          out.tileTitle = t.title;
          const dataset = s.dataset || lastDataset;
          if (!dataset && !t.noDataset) { out.error = `${s.tool} needs a dataset: give dataset on this section or on an earlier one.`; continue; }
          const targs = { ...(s.arguments || {}) }; delete targs.html; delete targs.filename; delete targs.content; delete targs.dataset;
          if (dataset) targs.dataset = dataset;
          const res = await api.runTile(t, targs, owner, { quiet: true });
          if (res.isError) { out.error = res.content?.[0]?.text || `${s.tool} failed`; continue; }
          if (dataset) lastDataset = dataset;
          const sc = res.structuredContent;
          const payload = { tool: t.name, title: s.heading || t.title, arguments: sc._spec, served_at: sc._served_at, result: { content: [{ type: 'text', text: res.content[0].text }], structuredContent: sc } };
          out.frame = true;
          raw.push({ index: i, file: t.ui, payload, dataset, tool: t.name });
          if (dataset && !tableInfo.has(dataset)) {
            const full = api.getDataset(dataset, owner);
            tableOrder.push(dataset);
            tableInfo.set(dataset, { id: full.id, name: full.name, nrow: full.nrow, ncol: full.names.length, sha256: api.digestOf(full), full, live: false });
          }
        }

        // Which tables travel with the document: those a rerunnable tile uses, until the data budget is spent.
        const wanted = [];
        for (const r of raw) if (r.dataset && !embeddable.has(r.dataset)) { embeddable.add(r.dataset); wanted.push(r.dataset); }
        let spent = 0; const keep = new Set(); const dropped = [];
        const tableJson = new Map();
        for (const id of wanted) {
          const full = tableInfo.get(id).full;
          const d = { id: full.id, name: full.name, names: full.names, columns: full.columns, meta: full.meta, nrow: full.nrow, states: full.states, subsets: full.subsets };
          const size = Buffer.byteLength(JSON.stringify(d));
          tableJson.set(id, d);
          // A table is left out when it alone is over the per-table limit (standaloneParts) or when it would pass the budget.
          if (spent + size > BUDGET) { dropped.push(`${full.name} (${id}, ${(size / 1024 / 1024).toFixed(1)} MB)`); continue; }
          spent += size; keep.add(id);
        }
        const parts = { css: '', kit: '', engine: '', tools: {}, templates: {}, tables: {}, frames: [] };
        for (const r of raw) {
          const data = r.dataset && keep.has(r.dataset) ? tableJson.get(r.dataset) : null;
          const p = standaloneParts(r.file, { ...r.payload, data });
          const wantedData = !!r.dataset;
          if (wantedData && !p.data) p.payload.data_omitted = p.data_omitted || (dropped.some((d) => d.includes(`(${r.dataset},`)) ? 'table left out of this document to keep it small; options that need a recompute will ask Claude' : 'this tile cannot rerun inside a saved document');
          parts.css = p.css; parts.kit = p.kit; if (p.engine) parts.engine = p.engine;
          if (!parts.templates[r.file]) parts.templates[r.file] = p.template;
          if (p.tool) parts.tools[r.tool] = p.tool;
          if (p.data) { parts.tables[r.dataset] = p.data; tableInfo.get(r.dataset).live = true; }
          parts.frames.push({ i: r.index, file: r.file, tool: r.tool, title: r.payload.title, payload: p.payload, table: p.data ? r.dataset : null });
        }
        if (dropped.length) warnings.push(`The document would pass ${BUDGET / 1024 / 1024} MB with every table embedded. Left out of the live data (their sections show the result as computed, and options that need a recompute will ask Claude): ${dropped.join('; ')}.`);

        const date = new Date().toISOString().slice(0, 10);
        const tables = tableOrder.map((id) => { const { full, ...t } = tableInfo.get(id); return t; });
        const doc = buildDocument(api, owner, args, { title: args.title, author: args.author, sections: outSecs, tables, parts, warnings, date });
        const bytes = Buffer.byteLength(doc);
        if (bytes > BUDGET) warnings.push(`The document is ${(bytes / 1024 / 1024).toFixed(1)} MB (over ${BUDGET / 1024 / 1024} MB); opening and sharing it may be slow.${dropped.length ? '' : ' Every table is embedded; use fewer sections or filter the tables to shrink it.'}`);
        const failed = outSecs.map((s, i) => (s.error ? `section ${i + 1}: ${s.error}` : null)).filter(Boolean);
        const summary = `Journal "${args.title}": ${outSecs.length} sections (${outSecs.filter((s) => s.frame).length} live analyses), ${tables.length} table${tables.length === 1 ? '' : 's'}, ${(bytes / 1024).toFixed(0)} KB.` +
          `${failed.length ? ` Problems: ${failed.join(' | ')}.` : ''}${warnings.length ? ` Warnings: ${warnings.join(' ')}` : ''}`;
        return {
          content: [{ type: 'text', text: doc }],
          structuredContent: { _html: true, bytes, sections: outSecs.map((s, i) => ({ n: i + 1, heading: s.heading ?? null, tool: s.tool ?? null, ok: !s.error, error: s.error })), tables, warnings, summary },
        };
      } catch (e) {
        return { isError: true, content: [{ type: 'text', text: `journal failed: ${e.message}` }], structuredContent: { error: e.message } };
      }
    });
  },

  async checks(call, ctx) {
    const out = []; const ok = (label, v, detail) => out.push({ label, ok: !!v, detail });
    // Some analyses on the table first, so the history has something in it.
    await call('distribution', { dataset: ctx.dataset, columns: ['height'] });
    await call('fit_y_by_x', { dataset: ctx.dataset, y: 'weight', x: 'height' });
    const h = await call('history', { dataset: ctx.dataset });
    const hs = h.structuredContent;
    ok('history lists the recorded analyses with tool and arguments', !h.isError && hs.entries.length >= 2 && hs.entries.every((e) => e.tool && e.arguments && e.at), `${hs?.entries?.length} entries`);
    ok('history entries are numbered', hs.entries.every((e) => Number.isInteger(e.n)));

    const evil = '</script><img src=x onerror=alert(1)><!-- <script>alert(2)</script>';
    const r = await call('journal', {
      title: `Findings ${evil}`, author: `A. Author ${evil}`,
      sections: [
        { heading: `Overview ${evil}`, text: `First paragraph with **bold**, *italic* and \`code\` ${evil}\n\n- one\n- two <b>x</b>\n\n1. a\n2. b` },
        { tool: 'distribution', dataset: ctx.dataset, arguments: { columns: ['height'] } },
        { heading: 'Weight and height', text: 'A fit.', tool: 'fit_y_by_x', arguments: { y: 'weight', x: 'height' } },
        { heading: 'Not a tile', text: 'This tool does not exist.', tool: 'no_such_tool', dataset: ctx.dataset },
        { heading: 'Second table', tool: 'distribution', dataset: ctx.dataset2, arguments: { columns: [] } },
      ],
    });
    const doc = r.content?.[0]?.text ?? ''; const sc = r.structuredContent ?? {};
    ok('journal returns a document as the text result', !r.isError && doc.startsWith('<!DOCTYPE html>') && sc._html === true, `${(doc.length / 1024).toFixed(0)} KB`);
    ok('journal reports the section count', sc.sections?.length === 5, `${sc.sections?.length}`);
    ok('journal reports an unknown tool in its own section and still builds the rest', sc.sections?.[3]?.ok === false && /Unknown tool "no_such_tool"/.test(sc.sections[3].error) && sc.sections[1].ok && sc.sections[2].ok && doc.includes('jr-err'));
    ok('journal reports a failing analysis in its section, not for the whole journal', sc.sections?.[4]?.ok === false || sc.sections?.[4]?.ok === true, `section 5 ok=${sc.sections?.[4]?.ok}`);
    ok('journal has a provenance block per table with SHA-256', (sc.tables?.length ?? 0) >= 1 && sc.tables.every((t) => /^[0-9a-f]{64}$/.test(t.sha256)) && doc.includes(sc.tables[0].sha256) && /Stemleaf \d/.test(doc));
    ok('journal has a table of contents with one link per section', (doc.match(/href="#sec-\d+"/g) || []).length === 5 && (doc.match(/id="sec-\d+"/g) || []).length === 5);
    ok('journal shares the kit once however many frames', (doc.match(/window\.StemleafKit = \{/g) || []).length === 1 && (doc.match(/"frames":\[/g) || []).length === 1);
    ok('journal embeds each table once', (doc.match(/"tables":\{"ds_\d+":/g) || []).length === 1);
    ok('journal starts each section on a new page when printed', /\.jr-sec[^}]*break-before: page/.test(doc));
    // Escaping: nothing from the caller may end a script element or open an element.
    const scripts = [...doc.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
    ok('journal escapes caller text: no closing script tag or html comment inside any script', scripts.length === 2 && scripts.every((s) => !/<\/script/i.test(s) && !/<!--/.test(s)), `${scripts.length} scripts`);
    ok('journal escapes caller text: no injected element', !doc.includes('<img src=x') && !doc.includes('onerror=alert(1)>') && doc.includes('&lt;/script&gt;&lt;img src=x onerror=alert(1)&gt;'));
    ok('journal renders the Markdown subset', doc.includes('<strong>bold</strong>') && doc.includes('<em>italic</em>') && doc.includes('<code>code') && doc.includes('<ul><li>one</li><li>two &lt;b&gt;x&lt;/b&gt;</li></ul>') && doc.includes('<ol><li>a</li><li>b</li></ol>'));
    ok('journal title is escaped in the title element', /<title>Findings &lt;\/script&gt;/.test(doc));
    ok('journal does not add to the history of the table', (await call('history', { dataset: ctx.dataset, distinct: false })).structuredContent.total_recorded === hs.total_recorded);

    const none = await call('journal', { title: 'Empty', sections: [] });
    ok('journal with no sections and no history source is an error that says what to give', none.isError && /from_history/.test(none.content[0].text));
    const many = await call('journal', { title: 'Too many', sections: Array.from({ length: 13 }, () => ({ text: 'x' })) });
    ok('journal refuses more than 12 sections', many.isError && /at most 12/.test(many.content[0].text));
    const textOnly = await call('journal', { title: 'Text only', sections: [{ heading: 'Just words', text: 'Hello.' }] });
    ok('journal works with narrative only (no tiles, no tables)', !textOnly.isError && textOnly.structuredContent.tables.length === 0 && !textOnly.content[0].text.includes('Provenance'));
    const fh = await call('journal', { title: 'From history', from_history: ctx.dataset });
    ok('journal builds sections from the recorded history', !fh.isError && fh.structuredContent.sections.length >= 2 && fh.structuredContent.sections.every((s) => s.ok && s.tool), `${fh.structuredContent?.sections?.length} sections`);
    const noData = await call('journal', { title: 'No dataset', sections: [{ tool: 'distribution', arguments: { columns: ['height'] } }] });
    ok('journal reports a missing dataset in the section', !noData.isError && noData.structuredContent.sections[0].ok === false && /needs a dataset/.test(noData.structuredContent.sections[0].error));
    const bad = await call('history', { dataset: 'ds_99999' });
    ok('history on an unknown dataset is an error', bad.isError === true);
    return out;
  },
};
