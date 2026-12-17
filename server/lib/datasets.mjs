// In-memory dataset store. Datasets never touch the disk and are never logged; only ids, names, sizes are.
import os from 'node:os';
import v8 from 'node:v8';
import { StemleafR } from './engine.mjs';
const MAX_BYTES = 5 * 1024 * 1024;
const MAX_ROWS = 200_000;
/** Limits shared with the Tables tools: a table has at most this many columns and cells, whether it was loaded or made from others. */
export const LIMITS = { MAX_BYTES, MAX_ROWS, MAX_COLUMNS: 30_000, MAX_CELLS: 10_000_000 };
const store = new Map();
const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
let seq = 0;

function detectDelimiter(headerLine) {
  const counts = { '\t': 0, ',': 0, ';': 0, '|': 0 };
  for (const ch of headerLine) if (ch in counts) counts[ch] += 1;
  return Object.entries(counts).sort((a, b) => b[1] - a[1])[0][1] > 0 ? Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0] : ',';
}

// Minimal RFC 4180 parser (quotes, doubled quotes, CRLF). Returns array of arrays of strings.
function parseDelimited(text, delim) {
  const rows = []; let row = []; let field = ''; let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else inQuotes = false; }
      else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === delim) { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows;
}

/** Throws before anything is allocated when rows x columns is over the cell limit. */
export function checkShape(nrow, ncol, what = 'the table') {
  if (nrow * ncol > LIMITS.MAX_CELLS) throw new Error(`${what} would have ${nrow} rows x ${ncol} columns = ${(nrow * ncol).toLocaleString('en-US')} cells; the limit is ${LIMITS.MAX_CELLS.toLocaleString('en-US')}`);
}

const NUMBER_RE = /^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/;
const MISSING = new Set(['', 'NA', 'N/A', 'NaN', 'null', 'NULL', '.', '-']);

function inferColumn(values) {
  let numeric = 0, nonMissing = 0;
  for (const v of values) {
    if (v === null || v === undefined) continue;
    const s = String(v).trim();
    if (MISSING.has(s)) continue;
    nonMissing++;
    if (typeof v === 'number' || NUMBER_RE.test(s.replace(/,/g, ''))) numeric++;
  }
  const type = nonMissing > 0 && numeric / nonMissing >= 0.95 ? 'continuous' : 'nominal';
  const data = values.map((v) => {
    if (v === null || v === undefined) return null;
    const s = String(v).trim();
    if (MISSING.has(s)) return null;
    if (type === 'continuous') { const n = Number(s.replace(/,/g, '')); return Number.isFinite(n) ? n : null; }
    return s;
  });
  return { type, data, missing: data.filter((d) => d === null).length };
}

// A text cell that starts with an apostrophe in front of = + - or @ is how a spreadsheet-safe CSV export marks a text value
// that would otherwise run as a formula when opened in Excel; the apostrophe is the marker, not data, so it is dropped here.
const UNMARK = /^'(?=[=+\-@])/;
const unmark = (v) => (typeof v === 'string' && v.charCodeAt(0) === 39 ? v.replace(UNMARK, '') : v);

function fromRows(header, rows) {
  const names = header.map((h, i) => (String(h ?? '').trim() || `Column ${i + 1}`));
  // "__proto__" would assign the column's values as the prototype of the columns object instead of creating a column.
  if (names.includes('__proto__')) throw new Error("'__proto__' cannot be used as a column name; rename that column in the file");
  const seen = new Map();
  const unique = names.map((n) => { const k = seen.get(n) ?? 0; seen.set(n, k + 1); return k ? `${n} ${k + 1}` : n; });
  const columns = {}; const meta = [];
  unique.forEach((name, j) => {
    const col = inferColumn(rows.map((r) => (r != null && j < r.length ? unmark(r[j]) : null)));
    columns[name] = col.data;
    meta.push({ name, type: col.type, missing: col.missing });
  });
  return { names: unique, columns, meta, nrow: rows.length };
}

/**
 * Parse CSV/TSV text, a JSON array of objects, {columns, rows}, or a Stemleaf workspace file (export_table's JSON).
 * Reserved CSV columns (_excluded, _hidden, _color, _marker, _label, _subset:<name>) become row states and subsets.
 */
export function parseTable(content, opts = null) {
  if (typeof content !== 'string') throw new Error('content must be a string');
  if (Buffer.byteLength(content) > (opts && opts.maxBytes ? opts.maxBytes : MAX_BYTES)) throw new Error(`content exceeds ${(opts && opts.maxBytes ? opts.maxBytes : MAX_BYTES) / 1024 / 1024} MB`);
  const trimmed = content.replace(/^﻿/, '').trim();
  if (!trimmed) throw new Error('content is empty');
  let t, extra = {};
  if (trimmed[0] === '[' || trimmed[0] === '{') {
    const j = JSON.parse(trimmed);
    if (Array.isArray(j)) {
      if (!j.length || typeof j[0] !== 'object') throw new Error('JSON must be an array of objects');
      if (j.length > MAX_ROWS) throw new Error(`the table has ${j.length} rows; the limit is ${MAX_ROWS}`);
      const bad = j.findIndex((o) => o === null || typeof o !== 'object' || Array.isArray(o));
      if (bad >= 0) throw new Error(`JSON must be an array of objects (item ${bad + 1} is not an object)`);
      const keys = new Set(); for (const o of j) { for (const k of Object.keys(o)) keys.add(k); if (keys.size > LIMITS.MAX_COLUMNS) throw new Error(`the table has more than ${LIMITS.MAX_COLUMNS} columns`); }
      const header = [...keys];
      checkShape(j.length, header.length);
      t = fromRows(header, j.map((o) => header.map((h) => (hasOwn(o, h) ? o[h] : null) ?? null)));
    } else if ((j.format === 'stemleaf/workspace' || j.format === 'raiz-stats/workspace' /* the name used before the rename: files saved then still load */) && Array.isArray(j.columns) && Array.isArray(j.rows)) {
      if (j.rows.length > MAX_ROWS) throw new Error(`the table has ${j.rows.length} rows; the limit is ${MAX_ROWS}`);
      if (j.columns.length > LIMITS.MAX_COLUMNS) throw new Error(`the table has ${j.columns.length} columns; the limit is ${LIMITS.MAX_COLUMNS}`);
      checkShape(j.rows.length, j.columns.length);
      t = fromRows(j.columns.map((c) => (typeof c === 'string' ? c : c && typeof c === 'object' ? c.name : null)), j.rows);
      StemleafR.data.applyColumnTypes(t, j.columns, j.rows); // a column the workspace declares nominal stays nominal (its plain values are the levels)
      // A column entry may carry the formula it was computed with ({ name, type, formula }); keep it in the column meta.
      j.columns.forEach((c, i) => { if (c && typeof c === 'object' && typeof c.formula === 'string' && t.meta[i]) t.meta[i].formula = c.formula.slice(0, 4000); });
      j.columns.forEach((c, i) => { if (c && typeof c === 'object' && typeof c.role === 'string' && t.meta[i]) t.meta[i].role = c.role.slice(0, 40); });
      extra = { states: normalizeStates(j.states, t.nrow), subsets: normalizeSubsets(j.subsets, t.nrow), views: Array.isArray(j.views) ? j.views.slice(0, 50) : [], name: typeof j.name === 'string' ? j.name : undefined, imported: 'workspace', ...(j.derived_from && typeof j.derived_from === 'object' && !Array.isArray(j.derived_from) ? { derived_from: j.derived_from } : {}) };
      return { ...t, ...extra };
    } else if (Array.isArray(j.columns) && Array.isArray(j.rows)) {
      if (j.rows.length > MAX_ROWS) throw new Error(`the table has ${j.rows.length} rows; the limit is ${MAX_ROWS}`);
      if (j.columns.length > LIMITS.MAX_COLUMNS) throw new Error(`the table has ${j.columns.length} columns; the limit is ${LIMITS.MAX_COLUMNS}`);
      checkShape(j.rows.length, j.columns.length);
      t = fromRows(j.columns, j.rows);
    }
    else throw new Error('JSON object must have columns and rows');
  } else {
    const firstLine = trimmed.split(/\r?\n/, 1)[0];
    const rows = parseDelimited(trimmed, detectDelimiter(firstLine));
    if (rows.length < 2) throw new Error('need a header row and at least one data row');
    if (rows.length - 1 > MAX_ROWS) throw new Error(`the table has ${rows.length - 1} rows; the limit is ${MAX_ROWS}`);
    if (rows[0].length > LIMITS.MAX_COLUMNS) throw new Error(`the table has ${rows[0].length} columns; the limit is ${LIMITS.MAX_COLUMNS}`);
    checkShape(rows.length - 1, rows[0].length);
    t = fromRows(rows[0], rows.slice(1));
  }
  const imp = StemleafR.data.importStates(t.names, t.columns, t.nrow);
  if (imp.found) {
    const names = imp.names; const columns = {}; for (const n of names) columns[n] = t.columns[n];
    return { names, columns, meta: t.meta.filter((m) => names.includes(m.name)), nrow: t.nrow, states: imp.states, subsets: imp.subsets, views: [], imported: 'csv-states' };
  }
  return t;
}
function normalizeStates(s, nrow) {
  const st = StemleafR.data.emptyStates(); if (!s || typeof s !== 'object') return st;
  const okRow = (i) => Number.isInteger(i) && i >= 0 && i < nrow;
  for (const k of ['excluded', 'hidden', 'labeled']) st[k] = [...new Set((Array.isArray(s[k]) ? s[k] : []).map(Number).filter(okRow))].sort((a, b) => a - b);
  for (const [k, v] of Object.entries(s.colors || {})) if (okRow(+k) && /^#[0-9a-fA-F]{6}$/.test(String(v))) st.colors[+k] = String(v).toLowerCase();
  for (const [k, v] of Object.entries(s.markers || {})) if (okRow(+k) && StemleafR.data.MARKERS.includes(String(v))) st.markers[+k] = String(v);
  if (typeof s.theme === 'string' && s.theme !== 'default' && StemleafR.data.THEMES.includes(s.theme)) st.theme = s.theme;
  return st;
}
function normalizeSubsets(s, nrow) {
  const out = {}; if (!s || typeof s !== 'object') return out;
  for (const [name, rows] of Object.entries(s)) { const r = [...new Set((Array.isArray(rows) ? rows : []).map(Number).filter((i) => Number.isInteger(i) && i >= 0 && i < nrow))].sort((a, b) => a - b); if (name && r.length && String(name).slice(0, 80) !== '__proto__') out[String(name).slice(0, 80)] = r; }
  return out;
}

// How much the store may hold. Nothing has to be set: the memory budget comes from the memory this process can actually use, so a
// server on a large machine keeps more and a small container keeps less. Measured cost per cell in this store (Node 24, 2026-11-12):
// 8 bytes for a number column with nothing missing, about 22 with missing values, about 32 for text.
//   STEMLEAF_MEMORY_MB        memory for tables, all users together (default: half of what the process can use)
//   STEMLEAF_MAX_TABLES       tables per user (default 1000 for a single-user server, 200 per user when users sign in)
//   STEMLEAF_MAX_OWNER_CELLS, STEMLEAF_MAX_TOTAL_CELLS   optional hard cell limits on top (default: none)
const envNum = (k) => (Number(process.env[k]) > 0 ? Number(process.env[k]) : null);
const MB = 1024 * 1024;
/** The memory this process can use: the smallest of the JavaScript heap limit, the container limit and the machine's memory. */
function memoryCeiling() {
  const lim = [v8.getHeapStatistics().heap_size_limit, os.totalmem()];
  try { const c = process.constrainedMemory ? process.constrainedMemory() : 0; if (c > 0 && c < Number.MAX_SAFE_INTEGER) lim.push(c); } catch { /* not available */ }
  return Math.min(...lim.filter((x) => x > 0));
}
const CEILING = memoryCeiling();
const MAX_TOTAL_BYTES = envNum('STEMLEAF_MEMORY_MB') ? envNum('STEMLEAF_MEMORY_MB') * MB : Math.floor(CEILING * 0.5); // the rest is for the server, the requests in flight and what a tile sends back
const MAX_OWNER_CELLS = envNum('STEMLEAF_MAX_OWNER_CELLS') ?? Infinity;
const MAX_TOTAL_CELLS = envNum('STEMLEAF_MAX_TOTAL_CELLS') ?? Infinity;
let shared = false; // true when users sign in (server.mjs calls configureStore): then one user gets half the budget, not all of it
/** Called once by the server: shared = several users on this server (authentication on). */
export function configureStore(opts = {}) { shared = !!opts.shared; return storeLimits(); }
const ENV_TABLES = envNum('STEMLEAF_MAX_TABLES');
const maxTables = () => ENV_TABLES ?? (shared ? 200 : 1000);
const maxOwnerBytes = () => (shared ? Math.floor(MAX_TOTAL_BYTES / 2) : MAX_TOTAL_BYTES);
/** The limits in force, for the startup log and list_datasets. */
export function storeLimits() { return { memory_ceiling_mb: Math.round(CEILING / MB), max_total_mb: Math.round(MAX_TOTAL_BYTES / MB), max_owner_mb: Math.round(maxOwnerBytes() / MB), max_tables: maxTables(), max_owner_cells: Number.isFinite(MAX_OWNER_CELLS) ? MAX_OWNER_CELLS : null, max_total_cells: Number.isFinite(MAX_TOTAL_CELLS) ? MAX_TOTAL_CELLS : null, shared }; }

const cellsOf = (d) => d.nrow * d.names.length;
/** Estimated memory of a table from its column types and missing counts (see the measured costs above). */
function bytesOf(d) { let b = 0; for (const m of d.meta || []) b += d.nrow * (m.type === 'continuous' ? (m.missing ? 24 : 8) : 32); return b || cellsOf(d) * 24; }

/**
 * Makes room for a table of `cells` cells (about `bytes` bytes) for this owner: drops the owner's least recently used tables while the
 * owner is over the table, memory or cell limit, then drops the least recently used tables of anyone while all users together hold too
 * much (an owner cannot push others out of more than the total limit, because its own share is capped first).
 */
function admit(owner, cells, bytes = cells * 24) {
  const byUse = (a, b) => (a.usedAt || 0) - (b.usedAt || 0); // least recently used first
  const mine = [...store.values()].filter((d) => d.owner === owner).sort(byUse);
  let total = mine.reduce((a, d) => a + cellsOf(d), 0), mem = mine.reduce((a, d) => a + bytesOf(d), 0);
  const MT = maxTables(), MO = maxOwnerBytes();
  while (mine.length) {
    const why = mine.length >= MT ? 'tables' : mem + bytes > MO ? 'memory' : total + cells > MAX_OWNER_CELLS ? 'cells' : null;
    if (!why) break;
    const d = mine.shift(); drop(d, why); total -= cellsOf(d); mem -= bytesOf(d);
  }
  let all = 0, allMem = 0; for (const d of store.values()) { all += cellsOf(d); allMem += bytesOf(d); }
  for (const d of [...store.values()].sort(byUse)) { if (all + cells <= MAX_TOTAL_CELLS && allMem + bytes <= MAX_TOTAL_BYTES) break; drop(d, 'server'); all -= cellsOf(d); allMem -= bytesOf(d); }
  noteFor(owner).created = true;
}

// Use order: every creation and every getDataset stamps the table, so the table dropped to make room is the one that has gone
// unused the longest, not the one that was loaded first (a user's main table is usually the first one and still in use).
let clock = 0;
const stamp = (ds) => { ds.usedAt = ++clock; return ds; };

// What was dropped, so a later request for it can say what happened, and what to tell the user after a tool call (takeNotice).
const dropped = new Map(); // "owner\nid" -> { name, at, why }
const notes = new Map(); // owner -> { dropped: [{ id, name, why }], created: bool }
function noteFor(owner) { let n = notes.get(owner); if (!n) { n = { dropped: [], created: false }; notes.set(owner, n); } return n; }
function drop(d, why) {
  store.delete(d.id);
  dropped.set(`${d.owner}\n${d.id}`, { name: d.name, at: new Date().toISOString(), why });
  if (dropped.size > 2000) dropped.delete(dropped.keys().next().value);
  noteFor(d.owner).dropped.push({ id: d.id, name: d.name, why });
}
const sizeText = (b) => (b >= 1024 * MB ? `${(b / 1024 / MB).toFixed(1)} GB` : `${Math.round(b / MB)} MB`);
const WHY = (why) => ({ tables: `the limit is ${maxTables()} tables per user`, memory: `the tables of one user may take about ${sizeText(maxOwnerBytes())} of this server's memory`, cells: `the limit is ${MAX_OWNER_CELLS.toLocaleString('en-US')} cells per user`, server: 'the server was holding too much for all users together' })[why];

/** How full this owner's share is, and which table goes next. */
export function storeStatus(owner = 'local') {
  const mine = [...store.values()].filter((d) => d.owner === owner).sort((a, b) => (a.usedAt || 0) - (b.usedAt || 0));
  const cells = mine.reduce((a, d) => a + cellsOf(d), 0), bytes = mine.reduce((a, d) => a + bytesOf(d), 0);
  return { tables: mine.length, max_tables: maxTables(), cells, max_cells: Number.isFinite(MAX_OWNER_CELLS) ? MAX_OWNER_CELLS : null, memory_mb: Math.round(bytes / MB), max_memory_mb: Math.round(maxOwnerBytes() / MB), bytes, max_bytes: maxOwnerBytes(), next_to_drop: mine.length > 1 ? { id: mine[0].id, name: mine[0].name } : null };
}

/**
 * One note for the tool result that just made a table, or null: the tables dropped to make room, and a warning when the share is
 * at 90% of either limit (which table goes next). Reading it clears it, so it is said once.
 */
export function takeNotice(owner = 'local') {
  const n = notes.get(owner); if (!n) return null; notes.delete(owner);
  const parts = [];
  if (n.dropped.length) {
    const shown = n.dropped.slice(0, 8).map((d) => `${d.id} "${d.name}"`).join(', ') + (n.dropped.length > 8 ? ` and ${n.dropped.length - 8} more` : '');
    parts.push(`Stemleaf dropped ${n.dropped.length === 1 ? 'the table' : 'the tables'} that had gone unused the longest to make room: ${shown} (${WHY(n.dropped[0].why)}). Earlier views of ${n.dropped.length === 1 ? 'that table' : 'those tables'} keep their picture but can no longer recompute; load the table again to continue with it. Tell the user.`);
  }
  if (n.created) {
    const s = storeStatus(owner); const fullT = s.tables / s.max_tables, fullC = Math.max(s.bytes / s.max_bytes, s.max_cells ? s.cells / s.max_cells : 0);
    if ((fullT >= 0.9 || fullC >= 0.9) && s.next_to_drop) {
      const how = fullT >= fullC ? `${s.tables} of ${s.max_tables} tables are loaded` : `the tables take about ${sizeText(s.bytes)} of the ${sizeText(s.max_bytes)} this server keeps for one user (${Math.round(fullC * 100)}%)`;
      parts.push(`Nearly full: ${how}. ${fullT >= 1 || fullC >= 1 ? 'The next new table' : 'A new table soon'} will drop the one unused the longest, currently ${s.next_to_drop.id} "${s.next_to_drop.name}". Using a table (any analysis on it) keeps it; list_datasets shows the order. Tell the user if that table still matters.`);
    }
  }
  return parts.length ? 'Note: ' + parts.join(' ') : null;
}

/** Datasets are scoped to an owner (the authenticated user's subject, or 'local' without authentication). */
export function createDataset(content, name, owner = 'local', opts = null) {
  const t = parseTable(content, opts);
  admit(owner, t.nrow * t.names.length, bytesOf(t));
  const id = `ds_${++seq}`;
  const { states, subsets, views, imported, name: fileName, ...table } = t;
  const ds = { id, owner, name: (name || fileName || `table ${seq}`).toString().slice(0, 80), ...table, states: states || StemleafR.data.emptyStates(), subsets: subsets || {}, views: views || [], imported: imported || null, createdAt: new Date().toISOString() };
  store.set(id, stamp(ds));
  return ds;
}

/** A new dataset from the rows of another: keep = row numbers in `src`. Hidden, color, marker and label states travel with the kept rows. */
export function createDerived(src, keep, name, owner = 'local') {
  admit(owner, keep.length * src.names.length, src.nrow ? Math.ceil(bytesOf(src) * keep.length / src.nrow) : 0);
  const id = `ds_${++seq}`;
  const columns = {}; for (const n of src.names) { const c = src.columns[n]; columns[n] = keep.map((i) => c[i]); }
  const meta = src.meta.map((m) => ({ ...m, missing: columns[m.name].filter((v) => v == null).length }));
  const pos = new Map(keep.map((rid, p) => [rid, p])); const st = StemleafR.data.statesOf(src); const states = StemleafR.data.emptyStates();
  states.hidden = st.hidden.filter((r) => pos.has(r)).map((r) => pos.get(r)); states.labeled = st.labeled.filter((r) => pos.has(r)).map((r) => pos.get(r));
  for (const [r, v] of Object.entries(st.colors)) if (pos.has(+r)) states.colors[pos.get(+r)] = v;
  for (const [r, v] of Object.entries(st.markers)) if (pos.has(+r)) states.markers[pos.get(+r)] = v;
  const ds = { id, owner, name: (name || `${src.name} subset`).toString().slice(0, 80), names: src.names.slice(), columns, meta, nrow: keep.length, states, subsets: {}, views: [], imported: null, derived_from: { dataset: src.id, rows: keep.length }, createdAt: new Date().toISOString() };
  store.set(id, stamp(ds));
  return ds;
}

export function getDataset(id, owner = 'local') {
  const ds = store.get(id);
  if (!ds || ds.owner !== owner) {
    const was = dropped.get(`${owner}
${id}`);
    if (was) throw new Error(`dataset '${id}' ("${was.name}") is not loaded any more: it was dropped at ${was.at} to make room for newer tables (${WHY(was.why)}; the table unused the longest goes first). Load it again with load_table, then rerun on the new id`);
    throw new Error(`dataset '${id}' is not loaded (the server keeps datasets in memory only, per user, and a restart clears them; call load_table again)`);
  }
  return stamp(ds);
}

/**
 * The columns a result lists for a table: all of them up to `max`, and for a wider table (an expression matrix with samples in rows)
 * the nominal columns and the first continuous ones, in table order. Tens of thousands of column names in a result would pass the
 * size a host accepts (Claude: 1 MB) and fill the model's context for nothing; column_info and feature_pattern reach the rest.
 */
export const COLUMNS_LISTED = 2500;
export function briefColumns(meta, max = COLUMNS_LISTED) {
  if (!Array.isArray(meta) || meta.length <= max) return meta;
  const keep = new Set(); let nom = 0;
  for (const m of meta) { if (m && m.type !== 'continuous' && nom < 200) { keep.add(m); nom += 1; } }
  for (const m of meta) { if (keep.size >= max) break; keep.add(m); }
  return meta.filter((m) => keep.has(m));
}

export function listDatasets(owner = 'local') {
  // Column meta with level counts for nominal columns, so menus and suggestions can tell a factor from an id column.
  const meta = (d) => briefColumns(d.meta).map((m) => (m.type === 'continuous' ? m : { ...m, n_levels: new Set(d.columns[m.name].filter((v) => v != null).map(String)).size }));
  return [...store.values()].filter((d) => d.owner === owner).map((d) => ({ id: d.id, name: d.name, nrow: d.nrow, ncol: d.meta.length, columns: meta(d), ...(d.meta.length > COLUMNS_LISTED ? { columns_truncated: d.meta.length - COLUMNS_LISTED } : {}), used_order: d.usedAt || 0,
    subsets: Object.entries(d.subsets || {}).map(([name, rows]) => ({ name, n: Array.isArray(rows) ? rows.length : null })) }));
}

export function datasetCount() { return store.size; }
/** Every table in memory, as the objects themselves and without counting as a use (autosave reads them). */
export function allDatasets(owner = null) { return [...store.values()].filter((d) => owner == null || d.owner === owner); }

export function columnsOf(ds, names) {
  const want = names?.length ? names : ds.names;
  const out = {};
  for (const n of want) {
    if (!hasOwn(ds.columns, n)) throw new Error(`unknown column '${String(n).slice(0, 80)}'; columns are: ${ds.names.map((c) => (c.length > 80 ? `${c.slice(0, 79)}~` : c)).join(', ')}`);
    out[n] = ds.columns[n];
  }
  return out;
}

const SUMMARY_COLUMNS = 60;
export function summaryText(ds) {
  // A wide table (an expression matrix with samples in rows) names its nominal columns and its first continuous ones, then counts the rest:
  // thousands of gene names in every result would only fill the model's context.
  const tag = (m) => `${m.name} (${m.type === 'continuous' ? 'C' : 'N'})`;
  if (ds.meta.length <= SUMMARY_COLUMNS) return `${ds.id}: "${ds.name}", ${ds.nrow} rows x ${ds.names.length} columns: ${ds.meta.map(tag).join(', ')}. C = continuous, N = nominal.`;
  const nom = ds.meta.filter((m) => m.type !== 'continuous'), cont = ds.meta.filter((m) => m.type === 'continuous');
  const shownNom = nom.slice(0, 30), shownCont = cont.slice(0, Math.max(10, SUMMARY_COLUMNS - shownNom.length));
  const rest = [nom.length > shownNom.length ? `${nom.length - shownNom.length} more nominal` : null, cont.length > shownCont.length ? `${cont.length - shownCont.length} more continuous (the last is ${cont[cont.length - 1].name})` : null].filter(Boolean).join(' and ');
  return `${ds.id}: "${ds.name}", ${ds.nrow} rows x ${ds.names.length} columns: ${[...shownNom, ...shownCont].map(tag).join(', ')}, and ${rest}. C = continuous, N = nominal. column_info names any column; tools take feature_pattern (a prefix or glob) for many columns at once.`;
}

// ---------------------------------------------------------------------------------------------------------------------------
// Additions for the Tables tools (plain/tables.mjs). None of the exports above changed.
// ---------------------------------------------------------------------------------------------------------------------------

/** Modeling type of an array of values: continuous when every present value is a number, otherwise nominal. */
export function typeOfValues(values) {
  let any = false;
  for (const v of values) { if (v == null) continue; any = true; if (typeof v !== 'number') return 'nominal'; }
  return any ? 'continuous' : 'nominal';
}

/**
 * A new dataset from columns already in memory (stack, split, join, summary ... results).
 *   names: column names (must be unique), columns: { name: values } (numbers, strings or null; nominal columns hold strings).
 *   extra.types: { name: 'continuous' | 'nominal' } overrides the inferred type; extra.formulas: { name: formula text };
 *   extra.carry: { src, rows } with rows[newRow] = source row (or null): hidden, color, marker, label and excluded states and the
 *   named subsets of `src` follow those rows (a source row copied twice gives both copies its state);
 *   extra.derived_from: { dataset, ... } kept as provenance.
 */
export function createFromColumns(names, columns, name, owner = 'local', extra = {}) {
  if (!Array.isArray(names) || !names.length) throw new Error('a table needs at least one column');
  if (new Set(names).size !== names.length) throw new Error(`duplicate column names: ${names.filter((n, i) => names.indexOf(n) !== i).join(', ')}`);
  const nrow = columns[names[0]].length;
  if (nrow > MAX_ROWS) throw new Error(`the result has ${nrow} rows, more than the limit of ${MAX_ROWS}`);
  if (names.length > LIMITS.MAX_COLUMNS) throw new Error(`the result has ${names.length} columns, more than the limit of ${LIMITS.MAX_COLUMNS}`);
  checkShape(nrow, names.length, 'the result');
  if (names.includes('__proto__')) throw new Error("'__proto__' cannot be used as a column name");
  admit(owner, nrow * names.length);
  const id = `ds_${++seq}`;
  const cols = {}; const meta = [];
  for (const nm of names) {
    const raw = columns[nm]; if (raw.length !== nrow) throw new Error(`column '${nm}' has ${raw.length} values but the table has ${nrow} rows`);
    const type = extra.types?.[nm] ?? typeOfValues(raw);
    const data = raw.map((v) => (v === undefined || v === null || (typeof v === 'number' && !Number.isFinite(v)) ? null : type === 'continuous' ? Number(v) : String(v)));
    cols[nm] = data;
    const m = { name: nm, type, missing: data.filter((d) => d === null).length };
    if (extra.formulas?.[nm]) m.formula = extra.formulas[nm];
    meta.push(m);
  }
  const states = StemleafR.data.emptyStates(); const subsets = {};
  if (extra.carry) {
    const { src, rows } = extra.carry; const st = StemleafR.data.statesOf(src);
    const bySrc = new Map(); rows.forEach((r, p) => { if (r == null) return; if (!bySrc.has(r)) bySrc.set(r, []); bySrc.get(r).push(p); });
    const mapRows = (list) => list.flatMap((r) => bySrc.get(r) ?? []).sort((a, b) => a - b);
    states.excluded = mapRows(st.excluded); states.hidden = mapRows(st.hidden); states.labeled = mapRows(st.labeled);
    for (const [r, v] of Object.entries(st.colors)) for (const p of bySrc.get(+r) ?? []) states.colors[p] = v;
    for (const [r, v] of Object.entries(st.markers)) for (const p of bySrc.get(+r) ?? []) states.markers[p] = v;
    for (const [nm, list] of Object.entries(src.subsets || {})) { const m = mapRows(list); if (m.length) subsets[nm] = m; }
  }
  const ds = { id, owner, name: String(name || `table ${seq}`).slice(0, 80), names: names.slice(), columns: cols, meta, nrow, states, subsets, views: [], imported: null, derived_from: extra.derived_from ?? null, createdAt: new Date().toISOString() };
  store.set(id, stamp(ds));
  return ds;
}

const RESERVED_NAMES = new Set(['_excluded', '_hidden', '_color', '_marker', '_label']);
/** Throws when a column name cannot be used: empty, too long, or a reserved row-state name (a CSV export would turn it into a state). */
export function checkColumnName(name) {
  const s = String(name ?? '');
  if (!s.trim()) throw new Error('a column name cannot be empty');
  if (s.length > 80) throw new Error('a column name can have at most 80 characters');
  if (s === '__proto__') throw new Error("'__proto__' cannot be used as a column name");
  if (RESERVED_NAMES.has(s) || s.startsWith('_subset:')) throw new Error(`'${s}' is reserved for row states; choose another column name`);
  return s;
}

/** Put a column in a table in place (replacing a column of the same name, keeping its position). Returns the meta entry. */
export function setColumn(ds, name, values, type, extra = {}) {
  checkColumnName(name);
  if (values.length !== ds.nrow) throw new Error(`column '${name}' has ${values.length} values but the table has ${ds.nrow} rows`);
  if (!ds.names.includes(name)) checkShape(ds.nrow, ds.names.length + 1, 'the table with this column');
  const data = values.map((v) => (v === undefined || v === null || (typeof v === 'number' && !Number.isFinite(v)) ? null : type === 'continuous' ? Number(v) : String(v)));
  const m = { name, type, missing: data.filter((d) => d === null).length };
  if (extra.formula) m.formula = extra.formula;
  ds.columns[name] = data;
  const at = ds.names.indexOf(name);
  if (at < 0) { ds.names.push(name); ds.meta.push(m); } else ds.meta[at] = m;
  ds._digest = null;
  return m;
}

/** Remove a column from a table in place. */
export function dropColumn(ds, name) {
  const at = ds.names.indexOf(name); if (at < 0) throw new Error(`unknown column '${name}'; columns are: ${ds.names.join(', ')}`);
  if (ds.names.length === 1) throw new Error('a table needs at least one column; this is the only one');
  ds.names.splice(at, 1); ds.meta.splice(at, 1); delete ds.columns[name]; ds._digest = null;
}

/** Rename a column in place (same position, same data). */
export function renameColumn(ds, from, to) {
  const at = ds.names.indexOf(from); if (at < 0) throw new Error(`unknown column '${from}'; columns are: ${ds.names.join(', ')}`);
  checkColumnName(to);
  if (to !== from && ds.names.includes(to)) throw new Error(`a column named '${to}' already exists`);
  ds.names[at] = to; ds.meta[at] = { ...ds.meta[at], name: to };
  if (to !== from) { ds.columns[to] = ds.columns[from]; delete ds.columns[from]; }
  ds._digest = null;
}
