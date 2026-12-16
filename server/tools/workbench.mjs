import { z } from 'zod';
import { workbenchBundle } from '../lib/ui.mjs';

// Workbench: many reports of one table in one window, linked (select points in one report and they are
// selected in all, Exclude or color rows once and every report follows, one Data Filter for the window).
// Hosts isolate tiles from each other, so the window is built inside this one tile with the journal's technique: the
// shell (ui/workbench.html) holds the kit, the engine and every tile's template once and assembles each report as an
// iframe from `srcdoc`; the reports run in the page with the JavaScript R layer (no server call, no chat round trip).
// The shell and the frames talk by postMessage (ui/kit-x-link.js, which does nothing outside a workbench).
//
// `bundle` = { engine, tools: {name: source}, templates: {name: html} } is what the shell needs to assemble reports, about
// 3 MB. A live tile's shell holds it in its own document (lib/ui.mjs fills it in) and the server drops it from the result
// (bundleInFrame), because hosts cap a tool result (Claude: 1 MB). A saved document (html=true) keeps it in its payload.
// The table itself comes from the saved document or, in a live tile, from export_table, so it is never copied into the
// result. The model reads only `text`.
const MAX_OPEN = 12;
const STRIP = ['dataset', 'html', 'filename', 'content'];

export default {
  name: 'workbench',
  title: 'Workbench',
  description: 'Open a Workbench: several linked reports of one table in one window. Selecting points in any report selects the same rows in ' +
    'all of them; Exclude, Hide, color, marker and label apply to every report (reports that need it recompute); one Data Filter applies to the whole ' +
    'window. The Analyze menu in the window adds a report (launch dialog, runs in the page, no round trip), and reports can be collapsed, closed, ' +
    `reordered and maximized; "Save as journal" turns the open reports into a journal document. Optional open = [{ tool, arguments }] (up to ${MAX_OPEN}; ` +
    'tool is any tile name, arguments are that tile\'s own arguments without dataset); with none, the top suggestions for the table open. ' +
    'Use it when the user wants to look at one table several ways at once; use the single tiles for one analysis. The table must be under 3 MB.',
  ext: '.slwb',
  mime: 'application/x-stemleaf-workbench',
  ui: 'workbench.html',
  bundleInFrame: true,
  promptHint: 'Open a linked Workbench on a loaded table with the workbench tool (dataset="ds_1", open=[{tool:"distribution", arguments:{columns:["height"]}}, {tool:"fit_y_by_x", arguments:{y:"weight", x:"height"}}]).',
  contextNumbers: ['n_reports', 'n_selected'],
  input: {
    open: z.array(z.object({
      tool: z.string().max(40).describe('A tile name, e.g. distribution, fit_y_by_x'),
      arguments: z.record(z.any()).optional().describe('That tile\'s own arguments (columns, options, ...); dataset is filled in'),
    })).max(MAX_OPEN).optional().describe('Reports to open first (default: the top suggestions for the table)'),
  },
  standalone: { args: { open: [{ tool: 'distribution', arguments: { columns: ['height'] } }, { tool: 'fit_y_by_x', arguments: { y: 'weight', x: 'height' } }, { tool: 'matched_pairs', arguments: { y1: 'height', y2: 'weight' } }] } },
  async run(spec, ctx) {
    const { ds } = ctx;
    const bundle = typeof workbenchBundle === 'function' ? workbenchBundle() : null; // null where the module runs inside a saved document
    const runnable = bundle ? new Set(Object.keys(bundle.tools)) : null;
    const clean = (a) => { const o = { ...(a || {}) }; for (const k of STRIP) delete o[k]; return o; };
    let open = Array.isArray(spec.open) ? spec.open.map((o) => ({ tool: String(o.tool), arguments: clean(o.arguments) })) : [];
    if (runnable) {
      for (const o of open) {
        if (!runnable.has(o.tool)) throw new Error(`unknown report "${o.tool}"; reports: ${[...runnable].join(', ')}`);
      }
    }
    const P = ctx.platforms || (typeof window !== 'undefined' ? window.StemleafPlatforms : null);
    const cols = ds.meta.map((m) => ({ name: m.name, type: m.type }));
    if (!open.length && P) {
      const sug = P.suggest(cols, { max: 6, nrow: ds.nrow_total ?? ds.nrow }).filter((s) => !runnable || runnable.has(s.tool)).slice(0, 3);
      open = sug.map((s) => ({ tool: s.tool, arguments: clean(s.args), label: s.label }));
    }
    const label = (o) => { const p = P && P.byTool ? P.byTool[o.tool] : null; return o.label || (p ? p.label : o.tool); };
    open = open.map((o) => ({ ...o, label: label(o) }));
    const brief = (a) => { const s = JSON.stringify(a); return s.length > 110 ? `${s.slice(0, 107)}...` : s; };
    const text = `Workbench on ${ds.id} "${ds.name}" (${ds.nrow_total ?? ds.nrow} rows, ${ds.names.length} columns), ${open.length} report${open.length === 1 ? '' : 's'}: ` +
      `${open.map((o, i) => `${i + 1}. ${o.label} ${brief(o.arguments)}`).join('; ') || 'none yet'}. ` +
      'The reports share one selection, one set of row states (Exclude, Hide, color, marker, label) and one Data Filter, and recompute inside the window; ' +
      'the user adds more from its Analyze menu, and later notes say what is open. Where no tile appears, call again with html=true and save the document as an .html file.';
    return {
      text,
      spec: { ...spec, open },
      structuredContent: { dataset: ds.id, name: ds.name, rows: ds.nrow_total ?? ds.nrow, ncol: ds.names.length, open, n_reports: open.length, bundle },
    };
  },
  async checks(call, ctx) {
    const out = []; const ok = (label, v, detail) => out.push({ label, ok: !!v, detail });
    const r = await call({ dataset: ctx.dataset, filename: 'chk_wb', open: [{ tool: 'distribution', arguments: { columns: ['height'] } }, { tool: 'fit_y_by_x', arguments: { y: 'weight', x: 'height' } }] });
    const sc = r.structuredContent ?? {};
    ok('workbench opens the listed reports and says what is open', !r.isError && sc.open?.length === 2 && /Workbench on ds_\d+/.test(r.content?.[0]?.text ?? '') && /1\. Distribution/.test(r.content[0].text), r.content?.[0]?.text?.slice(0, 120));
    const kb = Buffer.byteLength(JSON.stringify(r)) / 1024;
    ok('workbench live result leaves the bundle to the frame and stays far under the 1 MB a host allows', !sc.bundle && sc.bundle_in === 'frame' && kb < 400, `${kb.toFixed(0)} KB`);
    const b = workbenchBundle();
    ok('the assembly bundle holds the engine, tool sources and frame templates', typeof b.engine === 'string' && b.engine.length > 100000 && !!b.tools.distribution && !!b.templates.distribution && !!b.tools.graph_builder && !!b.templates.graph_builder && !b.tools.workbench, `${Object.keys(b.tools).length} tools`);
    const none = await call({ dataset: ctx.dataset });
    ok('workbench without open falls back to the top suggestions', !none.isError && (none.structuredContent?.open?.length ?? 0) >= 2 && none.structuredContent.open.every((o) => o.tool && o.arguments && o.label), `${none.structuredContent?.open?.map((o) => o.tool).join(', ')}`);
    const bad = await call({ dataset: ctx.dataset, open: [{ tool: 'no_such_report' }] });
    ok('workbench names the tiles when a report is unknown', bad.isError && /unknown report "no_such_report"/.test(bad.content?.[0]?.text ?? ''));
    const gb = await call({ dataset: ctx.dataset, open: [{ tool: 'graph_builder', arguments: { x: 'height' } }] });
    ok('workbench opens graph_builder as a report (its module has no Node import)', !gb.isError && gb.structuredContent?.open?.[0]?.tool === 'graph_builder', gb.content?.[0]?.text?.slice(0, 100));
    const strip = await call({ dataset: ctx.dataset, open: [{ tool: 'distribution', arguments: { columns: ['height'], dataset: 'ds_999', html: true } }] });
    ok('workbench strips dataset and html from report arguments', !strip.isError && strip.structuredContent.open[0].arguments.dataset === undefined && strip.structuredContent.open[0].arguments.html === undefined);
    return out;
  },
};
