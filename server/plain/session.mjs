// restore_session and discard_autosave: the tables autosaved on this machine (lib/autosave.mjs). Local mode only (Claude Desktop with the server on the
// user's own machine); an HTTP server stores nothing, so there the tool says so and points to export_table.
const NOT_LOCAL = 'Autosave runs only when Stemleaf runs on your own machine (Claude Desktop local mode). This server stores nothing between sessions: use export_table to keep a table with its row states, and load_table to bring it back.';
const when = (iso) => { const t = Date.parse(iso); if (!Number.isFinite(t)) return 'unknown time'; const m = Math.round((Date.now() - t) / 60000); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} day(s) ago`; };

export default {
  name: 'session',
  register(server, api) {
    const { z } = api; const A = api.autosave;
    server.registerTool('restore_session', {
      title: 'Restore autosaved tables',
      description: 'Local mode only (Stemleaf on the user\'s own machine). Stemleaf autosaves every table that holds work (excluded rows, colors, computed columns, subsets, ' +
        'derived and pasted tables) to Documents/stemleaf/autosave a few seconds after each change, because closing Claude Desktop clears the tables in memory. ' +
        'With no arguments this lists the autosaved tables (newest first). Pass file to load one, or all: true to load every table from earlier sessions (up to 20). ' +
        'A restored table gets a new dataset id; views from an earlier chat refer to the old id, so rerun the analysis on the new id. ' +
        'This tool removes nothing: discard_autosave removes autosaved files, and files older than 14 days are removed automatically. ' +
        'When the user returns after closing Claude Desktop and asks for their table, call this first.',
      inputSchema: {
        file: z.string().max(200).optional().describe('The file name from the list, to load'),
        all: z.boolean().optional().describe('Load every autosaved table from earlier sessions (up to 20, newest first)'),
      },
    }, async (args, extra) => {
      try {
        if (!A || !A.enabled()) return { isError: true, content: [{ type: 'text', text: `restore_session: ${NOT_LOCAL}` }], structuredContent: { error: 'not local', autosave: false } };
        const owner = api.ownerOf(extra);
        if (args.file || args.all) {
          const files = args.file ? [args.file] : A.list().filter((x) => !x.this_session).slice(0, 20).map((x) => x.file);
          if (!files.length) return { content: [{ type: 'text', text: 'There are no autosaved tables from earlier sessions.' }], structuredContent: { restored: [], autosaves: A.list(), directory: A.directory() } };
          const restored = [], failed = [];
          for (const f of files) {
            try {
              const ds = api.createDataset(A.read(f), undefined, owner, { maxBytes: 1024 * 1024 * 1024 });
              A.adopt(ds, f);
              const c = api.rowStatesOf(ds, null).counts;
              restored.push({ file: f, id: ds.id, name: ds.name, nrow: ds.nrow, columns: ds.names.length, excluded: c.excluded, hidden: c.hidden, subsets: Object.keys(ds.subsets || {}).length, views: (ds.views || []).length });
            } catch (e) { failed.push({ file: f, error: e.message }); }
          }
          api.log(`restore_session restored=${restored.length} failed=${failed.length}`);
          const lines = restored.map((r) => `${r.id}: "${r.name}" ${r.nrow} rows, ${r.columns} columns; ${r.excluded} excluded, ${r.hidden} hidden, ${r.subsets} subset(s), ${r.views} saved view(s)`);
          const text = (restored.length ? `Restored ${restored.length} table(s) from autosave, with their row states, subsets, computed columns and saved views:\n${lines.join('\n')}\nThese are new dataset ids: run analyses on them (views in an earlier chat still point at the old ids).` : 'Nothing was restored.')
            + (failed.length ? `\nCould not restore: ${failed.map((x) => `${x.file} (${x.error})`).join('; ')}` : '');
          return { ...(restored.length ? {} : { isError: true }), content: [{ type: 'text', text }], structuredContent: { restored, failed, directory: A.directory() } };
        }
        const list = A.list();
        const text = list.length
          ? `Autosaved tables in ${A.directory()} (newest first):\n` + list.map((x) => `  ${x.file}: "${x.name}"${x.nrow != null ? ` ${x.nrow} rows x ${x.ncol} columns` : ''}, saved ${when(x.saved_at)}${x.this_session ? ' (this session, already loaded)' : ''}`).join('\n')
            + '\nCall restore_session with file to load one, or all: true for every table from earlier sessions. Ask the user which they want.'
          : `No autosaved tables in ${A.directory()}. Tables are saved there a few seconds after they change.`;
        return { content: [{ type: 'text', text }], structuredContent: { autosaves: list, directory: A.directory() } };
      } catch (e) {
        return { isError: true, content: [{ type: 'text', text: `restore_session failed: ${e.message}` }], structuredContent: { error: e.message } };
      }
    });
    // Removing files is a tool of its own so that a host can let the user always allow restore_session and still ask before every removal.
    server.registerTool('discard_autosave', {
      title: 'Remove autosaved tables',
      description: 'Local mode only. Removes autosaved table files from Documents/stemleaf/autosave for good: the named file (a name from the restore_session list), ' +
        'or with no file every file from earlier sessions. Tables loaded in this session stay loaded. Only call this when the user asked to remove autosaved tables.',
      inputSchema: {
        file: z.string().max(200).optional().describe('The file name from the restore_session list; leave out to remove every file from earlier sessions'),
      },
    }, async (args) => {
      try {
        if (!A || !A.enabled()) return { isError: true, content: [{ type: 'text', text: `discard_autosave: ${NOT_LOCAL}` }], structuredContent: { error: 'not local', autosave: false } };
        const n = A.remove(args.file || null);
        return { content: [{ type: 'text', text: `Removed ${n} autosaved file(s)${args.file ? '' : ' from earlier sessions'}. ${A.list().length} left.` }], structuredContent: { removed: n, autosaves: A.list(), directory: A.directory() } };
      } catch (e) {
        return { isError: true, content: [{ type: 'text', text: `discard_autosave failed: ${e.message}` }], structuredContent: { error: e.message } };
      }
    });
  },

  async checks(call) {
    const R = []; const ok = (label, cond, detail = '') => R.push({ label, ok: !!cond, detail: cond ? '' : String(detail).slice(0, 300) });
    const txt = (r) => r?.content?.[0]?.text ?? '';
    const r = await call('restore_session', {});
    // The server these checks run against is either hosted-style (autosave off) or a local one started with autosave on.
    if (r.isError) ok('restore_session on a server without autosave says nothing is stored and points to export_table', /stores nothing/.test(txt(r)) && /export_table/.test(txt(r)), txt(r));
    else ok('restore_session lists the autosave folder', Array.isArray(r.structuredContent?.autosaves) && typeof r.structuredContent?.directory === 'string', txt(r));
    const bad = await call('restore_session', { file: '../../secret.stemleaf.json' });
    ok('a file name with a path is refused', bad.isError === true, txt(bad));
    const badRm = await call('discard_autosave', { file: '../../secret.stemleaf.json' });
    ok('discard_autosave refuses a file name with a path', badRm.isError === true, txt(badRm));
    return R;
  },
};
