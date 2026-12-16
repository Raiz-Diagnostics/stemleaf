// Autosave for a server on the user's own machine (Claude Desktop local mode). Closing Claude Desktop stops the server and the
// tables in memory with it, and nothing can ask "save first?" at that moment, so the work is written as it happens: each table that
// holds work (row states, computed columns, subsets, a derived table, a pasted table) is saved as a Stemleaf workspace file in
// ~/Documents/stemleaf/autosave/, a few seconds after the tool call that changed it. restore_session lists and reloads them.
// Never on an HTTP server: that would be storing users' data. A table loaded from a file and not changed since is not saved again
// (the file is the copy). Files older than KEEP_DAYS are removed at startup; STEMLEAF_AUTOSAVE=0 turns the whole thing off.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const KEEP_DAYS = 14, KEEP_FILES = 200;
const DELAY_MS = Number(process.env.STEMLEAF_AUTOSAVE_DELAY_MS) >= 0 && process.env.STEMLEAF_AUTOSAVE_DELAY_MS !== undefined ? Number(process.env.STEMLEAF_AUTOSAVE_DELAY_MS) : 3000; // the checks shorten it
const MAX_CELLS = 5_000_000; // a larger table is not autosaved (writing it after every change would stall the server); export_table saves it on request

const S = { on: false, dir: null, session: null, log: () => {}, tables: () => [], workspace: null, digest: null, seen: new WeakMap(), index: {}, timer: null, skipped: new Set() };

const stampNow = () => new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
const safe = (s) => String(s || 'table').replace(/[^\w.-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 50) || 'table';
const indexPath = () => join(S.dir, 'index.json');
function readIndex() { try { const j = JSON.parse(readFileSync(indexPath(), 'utf8')); return j && typeof j === 'object' && !Array.isArray(j) ? j : {}; } catch { return {}; } }
function writeIndex() { try { writeFileSync(indexPath() + '.tmp', JSON.stringify(S.index)); renameSync(indexPath() + '.tmp', indexPath()); } catch (e) { S.log(`autosave: index not written: ${e.message}`); } }

/** What marks a table as changed: its data digest plus everything else a workspace file holds. */
function signature(ds) {
  const rest = JSON.stringify([ds.name, ds.meta.map((m) => [m.name, m.type, m.formula ?? null, m.role ?? null]), ds.states ?? null, ds.subsets ?? null, ds.views ?? null]);
  return S.digest(ds) + ':' + createHash('sha256').update(rest).digest('hex');
}

/**
 * enable({ dir, log, tables, workspace, digest }) turns autosave on.
 *   tables() -> every table in memory (the objects); workspace(ds) -> the workspace object to write; digest(ds) -> the data digest.
 */
export function enable(opts) {
  if (process.env.STEMLEAF_AUTOSAVE === '0') { opts.log && opts.log('autosave: off (STEMLEAF_AUTOSAVE=0)'); return false; }
  S.dir = opts.dir; S.log = opts.log || (() => {}); S.tables = opts.tables; S.workspace = opts.workspace; S.digest = opts.digest; S.session = stampNow();
  try { mkdirSync(S.dir, { recursive: true }); } catch (e) { S.log(`autosave: off, cannot create ${S.dir}: ${e.message}`); return false; }
  S.index = readIndex(); prune(); S.on = true;
  S.log(`autosave: on, ${S.dir} (${Object.keys(S.index).length} file(s) from earlier sessions)`);
  return true;
}
export const enabled = () => S.on;
export const directory = () => S.dir;

/** Removes autosave files past their age or beyond the newest KEEP_FILES, and index entries with no file. */
function prune() {
  const cutoff = Date.now() - KEEP_DAYS * 86400000;
  const files = Object.entries(S.index).sort((a, b) => String(b[1].saved_at).localeCompare(String(a[1].saved_at)));
  files.forEach(([f, e], i) => {
    const p = join(S.dir, f); const gone = !existsSync(p);
    if (gone || i >= KEEP_FILES || Date.parse(e.saved_at) < cutoff) { if (!gone) { try { unlinkSync(p); } catch { /* leave it */ } } delete S.index[f]; }
  });
  // Files with no index entry (the index was lost): keep the recent ones listed by their own names.
  try { for (const f of readdirSync(S.dir)) if (/\.stemleaf\.json$/.test(f) && !S.index[f]) { const st = statSync(join(S.dir, f)); if (st.mtimeMs < cutoff) { try { unlinkSync(join(S.dir, f)); } catch { /* leave it */ } } else S.index[f] = { name: f.replace(/--.*$/, ''), saved_at: new Date(st.mtimeMs).toISOString(), session: null, id: null, nrow: null, ncol: null }; } } catch { /* unreadable folder */ }
  writeIndex();
}

/** A table loaded from a file and not yet changed: remember its state so it is saved only once it differs. */
export function pristine(ds) { if (S.on && ds) { try { S.seen.set(ds, { sig: signature(ds), file: null }); } catch { /* ignore */ } } }

/** After a tool call: save, a few seconds later, every table whose content differs from what was last written. */
export function schedule() { if (!S.on || S.timer) return; S.timer = setTimeout(() => { S.timer = null; flush(); }, DELAY_MS); if (S.timer.unref) S.timer.unref(); }

/** Writes every changed table now (also called when the server is about to stop). Returns the files written. */
export function flush() {
  if (!S.on) return [];
  if (S.timer) { clearTimeout(S.timer); S.timer = null; }
  const written = []; let dirty = false;
  for (const ds of S.tables()) {
    try {
      if (ds.nrow * ds.names.length > MAX_CELLS) { if (!S.skipped.has(ds.id)) { S.skipped.add(ds.id); S.log(`autosave: ${ds.id} is larger than ${MAX_CELLS.toLocaleString('en-US')} cells and is not autosaved`); } continue; }
      const sig = signature(ds); const was = S.seen.get(ds);
      if (was && was.sig === sig) continue;
      const file = (was && was.file) || `${safe(ds.name)}--${S.session}-${ds.id}.stemleaf.json`;
      const p = join(S.dir, file);
      writeFileSync(p + '.tmp', JSON.stringify(S.workspace(ds))); renameSync(p + '.tmp', p);
      S.seen.set(ds, { sig, file });
      S.index[file] = { name: ds.name, saved_at: new Date().toISOString(), session: S.session, id: ds.id, nrow: ds.nrow, ncol: ds.names.length };
      written.push(file); dirty = true;
    } catch (e) { S.log(`autosave: ${ds.id} not saved: ${e.message}`); }
  }
  if (dirty) writeIndex();
  if (written.length) S.log(`autosave: wrote ${written.length} file(s)`);
  return written;
}

/** Whether a table is too large to be autosaved (so the tool result can say so once). */
export const tooLarge = (ds) => S.on && ds.nrow * ds.names.length > MAX_CELLS;
export const LIMITS = { MAX_CELLS, KEEP_DAYS, KEEP_FILES };

/** The autosaved tables, newest first: [{ file, name, saved_at, session, this_session, nrow, ncol }]. */
export function list() {
  if (!S.on) return [];
  return Object.entries(S.index).filter(([f]) => existsSync(join(S.dir, f)))
    .map(([file, e]) => ({ file, name: e.name, saved_at: e.saved_at, session: e.session, this_session: e.session === S.session, nrow: e.nrow, ncol: e.ncol }))
    .sort((a, b) => String(b.saved_at).localeCompare(String(a.saved_at)));
}

/** The text of one autosave file, by the name list() gave (never a path). */
export function read(file) {
  if (!S.on) throw new Error('autosave is not on');
  if (typeof file !== 'string' || !/^[\w.-]+\.stemleaf\.json$/.test(file) || !S.index[file]) throw new Error(`no autosaved table '${String(file).slice(0, 120)}'; restore_session with no arguments lists them`);
  return readFileSync(join(S.dir, file), 'utf8');
}

/** A table restored from an autosave file continues in that same file. */
export function adopt(ds, file) { if (S.on && ds && S.index[file]) { try { S.seen.set(ds, { sig: signature(ds), file }); S.index[file] = { ...S.index[file], session: S.session, id: ds.id }; writeIndex(); } catch { /* ignore */ } } }

/** Removes autosave files: one by name, or all from earlier sessions. Returns how many were removed. */
export function remove(file) {
  if (!S.on) return 0;
  const names = file ? [file] : Object.keys(S.index).filter((f) => S.index[f].session !== S.session);
  let n = 0;
  for (const f of names) { if (!S.index[f]) continue; try { unlinkSync(join(S.dir, f)); } catch { /* already gone */ } delete S.index[f]; n += 1; }
  if (n) writeIndex();
  return n;
}

/** For tests: forget everything and turn off. */
export function reset() { if (S.timer) clearTimeout(S.timer); S.on = false; S.dir = null; S.index = {}; S.seen = new WeakMap(); S.timer = null; S.skipped = new Set(); }
