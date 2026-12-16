// Sample tables: load one of the synthetic tables bundled in testdata/ by a plain name, through the same in-memory path as
// load_table (createDataset; nothing is written anywhere). The Home tile's "Try a sample table" buttons call it, so a first-time
// user gets a table and suggestions in one click. Only the files listed here can be loaded; the name is an enum, never a path.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
export const SAMPLES = {
  class_demo: { file: 'class_demo.csv', name: 'class_demo', title: 'Class heights and weights', about: '48 invented pupils: age, sex, height and weight.' },
  measures: { file: 'measures.csv', name: 'measures', title: 'Gene-like measures by group', about: '120 samples in three groups with four gene-like columns, a score and a QC flag.' },
  demo_assay: { file: 'demo_assay.csv', name: 'demo_assay', title: 'An assay run by three operators', about: '60 runs over two days: truth, concentration, signal, Ct values and a classifier score.' },
};

export default {
  name: 'samples',
  register(server, api) {
    const z = api.z;
    server.registerTool('load_sample_table', {
      title: 'Load a sample table',
      description: 'Load one of the synthetic sample tables bundled with Stemleaf, for trying it out without data of your own: ' +
        Object.entries(SAMPLES).map(([k, s]) => `${k} (${s.about})`).join('; ') + ' Returns the same result as load_table.',
      inputSchema: { sample: z.enum(Object.keys(SAMPLES)).describe('Which sample table') },
    }, async ({ sample }, extra) => {
      try {
        const s = SAMPLES[sample]; if (!s) throw new Error(`unknown sample ${String(sample).slice(0, 40)}`);
        const content = readFileSync(join(here, '..', 'testdata', s.file), 'utf8');
        const ds = api.createDataset(content, s.name, api.ownerOf(extra));
        api.log(`load_sample_table ${sample} -> ${ds.id} rows=${ds.nrow}`);
        const suggestions = api.Platforms.suggest(api.filterColumns(ds), { max: 5, nrow: ds.nrow });
        const sugText = suggestions.length ? `\nSuggested next (each is a tool call on ${ds.id}):\n` + suggestions.map((x, i) => `  ${i + 1}. ${x.say}: ${x.tool} ${JSON.stringify(x.args)}`).join('\n') : '';
        return { content: [{ type: 'text', text: `Loaded the sample table ${api.summaryText(ds)} (synthetic data bundled with Stemleaf).${sugText}` }],
          structuredContent: { id: ds.id, name: ds.name, nrow: ds.nrow, columns: ds.meta, sample, suggestions: suggestions.map((x) => ({ tool: x.tool, label: x.label, args: x.args, why: x.why })) } };
      } catch (e) {
        return { isError: true, content: [{ type: 'text', text: `load_sample_table failed: ${e.message}` }] };
      }
    });
  },
  async checks(call) {
    const out = [];
    for (const [k, s] of Object.entries(SAMPLES)) {
      const r = await call('load_sample_table', { sample: k });
      const sc = r.structuredContent || {};
      out.push({ label: `load_sample_table ${k} loads ${s.file} as a table with suggestions`, ok: !r.isError && /^ds_\d+$/.test(sc.id || '') && sc.name === s.name && sc.nrow > 10 && (sc.columns || []).length >= 4 && (sc.suggestions || []).length >= 1, detail: `${sc.id} ${sc.nrow} rows, ${(sc.columns || []).length} columns` });
    }
    let refused = false; // input validation may come back as an error result or as a protocol error
    try { refused = !!(await call('load_sample_table', { sample: '../package.json' })).isError; } catch { refused = true; }
    out.push({ label: 'load_sample_table refuses a name that is not a bundled sample', ok: refused });
    return out;
  },
};
