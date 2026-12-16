// In-memory gene-set store, per owner, like the table store in lib/datasets.mjs: collections live in server memory only, are never
// written to disk or logged (only ids, names and sizes are), belong to the owner that loaded them, and are budgeted so that one
// owner cannot fill the server. No gene-set collection is bundled with Stemleaf: every set comes from text the user loads.
//
// A collection is a list of sets { name, description, members }. Text formats:
//   GMT: one set per line, tab separated: name, description, then one member per field (the format of the Broad Institute's
//        MSigDB downloads and of many other tools).
//   two-column table: set and member on each line, comma, tab, semicolon or pipe separated, a header line optional.
const MAX_BYTES = 10 * 1024 * 1024;
/** Limits of one collection and of what one owner (and all owners together) may keep. Environment variables raise or lower the keeping limits. */
export const GENE_SET_LIMITS = {
  MAX_BYTES,
  MAX_SETS: 20_000,
  MAX_MEMBERS_PER_SET: 50_000,
  MAX_MEMBERSHIPS: 2_000_000,
  MAX_NAME: 200, MAX_DESCRIPTION: 500, MAX_MEMBER: 100,
  PER_OWNER: Number(process.env.STEMLEAF_MAX_GENE_SET_COLLECTIONS) > 0 ? Number(process.env.STEMLEAF_MAX_GENE_SET_COLLECTIONS) : 20,
  OWNER_MEMBERSHIPS: Number(process.env.STEMLEAF_MAX_OWNER_MEMBERSHIPS) > 0 ? Number(process.env.STEMLEAF_MAX_OWNER_MEMBERSHIPS) : 4_000_000,
  TOTAL_MEMBERSHIPS: Number(process.env.STEMLEAF_MAX_TOTAL_MEMBERSHIPS) > 0 ? Number(process.env.STEMLEAF_MAX_TOTAL_MEMBERSHIPS) : 20_000_000,
};
/** What the enrichment tile will take in one call (the sets are copied into the saved document, so the tile caps them harder). */
export const TILE_LIMITS = { MAX_FEATURES: 25_000, MAX_SETS: 1_500, MAX_MEMBERSHIPS: 100_000, MAX_PERMUTATIONS: 10_000, MAX_SET_PERMUTATIONS: 100_000, MAX_RANK_WORK: 25_000_000 };

const store = new Map(); // id -> collection
let seq = 0;

const CTRL = new RegExp('[\u0000-\u001f\u007f\u2028\u2029]', 'g');
const clean = (s, max) => String(s ?? '').replace(CTRL, ' ').trim().slice(0, max);
const HEAD_SET = /^(set|sets|set_?name|gene_?set|geneset|term|pathway|name|signature|module|category|collection)$/i;
const HEAD_MEMBER = /^(gene|genes|gene_?symbol|symbol|feature|features|member|members|id|gene_?id|probe|protein|analyte)$/i;

function detectDelimiter(line) {
  const counts = { '\t': 0, ',': 0, ';': 0, '|': 0 };
  for (const ch of line) if (ch in counts) counts[ch] += 1;
  const best = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
  return best[1] > 0 ? best[0] : null;
}

/**
 * Parse GMT or two-column text into { sets, format, warnings }. Throws a message that says what is wrong and where.
 * Members of a set are trimmed, empty ones dropped and repeats within a set dropped (first kept). A set with no members is dropped with a
 * warning. Two sets with the same name are an error (a Map is used for lookups, so a name like __proto__ is an ordinary name).
 */
export function parseGeneSets(content) {
  if (typeof content !== 'string') throw new Error('content must be a string (GMT text or a two-column table)');
  if (Buffer.byteLength(content) > MAX_BYTES) throw new Error(`content exceeds ${MAX_BYTES / 1024 / 1024} MB`);
  const text = content.replace(/^﻿/, '');
  const lines = text.split(/\r\n|\n|\r/).map((l, i) => ({ l, n: i + 1 })).filter((x) => x.l.trim() !== '' && !x.l.startsWith('#'));
  if (!lines.length) throw new Error('content is empty');
  const nTabs3 = lines.filter((x) => x.l.split('\t').length >= 3).length;
  const warnings = []; const sets = []; const seen = new Map(); let memberships = 0;
  const addSet = (name, description, members, lineNo) => {
    const nm = clean(name, GENE_SET_LIMITS.MAX_NAME);
    if (!nm) throw new Error(`line ${lineNo}: the set has no name`);
    if (seen.has(nm)) throw new Error(`line ${lineNo}: set name '${nm.slice(0, 60)}' is already used on line ${seen.get(nm)}; set names must be unique`);
    const uniq = []; const have = new Set();
    for (const m of members) { const v = clean(m, GENE_SET_LIMITS.MAX_MEMBER); if (v && !have.has(v)) { have.add(v); uniq.push(v); } }
    if (uniq.length > GENE_SET_LIMITS.MAX_MEMBERS_PER_SET) throw new Error(`line ${lineNo}: set '${nm.slice(0, 60)}' has ${uniq.length} members; the limit is ${GENE_SET_LIMITS.MAX_MEMBERS_PER_SET}`);
    seen.set(nm, lineNo);
    if (!uniq.length) { warnings.push(`line ${lineNo}: set '${nm.slice(0, 60)}' has no members and was left out`); return; }
    memberships += uniq.length;
    if (sets.length >= GENE_SET_LIMITS.MAX_SETS) throw new Error(`more than ${GENE_SET_LIMITS.MAX_SETS} sets; split the file`);
    if (memberships > GENE_SET_LIMITS.MAX_MEMBERSHIPS) throw new Error(`more than ${GENE_SET_LIMITS.MAX_MEMBERSHIPS.toLocaleString('en-US')} memberships (set-member pairs); split the file`);
    sets.push({ name: nm, description: clean(description, GENE_SET_LIMITS.MAX_DESCRIPTION), members: uniq });
  };
  let format;
  if (nTabs3 > lines.length / 2) {
    format = 'gmt';
    for (const { l, n } of lines) {
      const f = l.split('\t');
      if (f.length < 2) throw new Error(`line ${n}: a GMT line needs a name, a description and the members, separated by tabs`);
      addSet(f[0], f[1], f.slice(2), n);
    }
  } else {
    format = 'table';
    const delim = detectDelimiter(lines[0].l) ?? detectDelimiter(lines.find((x) => detectDelimiter(x.l))?.l ?? '');
    if (!delim) throw new Error('could not tell the format: a GMT file has tab-separated lines (name, description, members); a table has two columns (set, member) separated by comma, tab, semicolon or pipe');
    const rows = lines.map(({ l, n }) => ({ f: l.split(delim), n }));
    let start = 0; const h0 = rows[0].f.map((x) => x.trim().replace(/^"|"$/g, ''));
    if (h0.length >= 2 && (HEAD_SET.test(h0[0]) || HEAD_MEMBER.test(h0[1])) && !(HEAD_MEMBER.test(h0[0]) && HEAD_SET.test(h0[1]))) start = 1;
    const by = new Map(); const first = new Map();
    for (const { f, n } of rows.slice(start)) {
      if (f.length < 2) throw new Error(`line ${n}: expected two columns (set, member) separated by '${delim === '\t' ? 'a tab' : delim}'`);
      const s = clean(f[0].replace(/^"|"$/g, ''), GENE_SET_LIMITS.MAX_NAME);
      if (!by.has(s)) { by.set(s, []); first.set(s, n); }
      by.get(s).push(f[1].replace(/^"|"$/g, ''));
    }
    for (const [s, m] of by) addSet(s, '', m, first.get(s));
  }
  if (!sets.length) throw new Error('no set with at least one member was found');
  return { sets, format, warnings };
}

const sizeStats = (sets) => {
  const k = sets.map((s) => s.members.length).sort((a, b) => a - b);
  return { min: k[0], median: k[Math.floor((k.length - 1) / 2)], max: k[k.length - 1] };
};
const membershipsOf = (c) => c.nmemberships;

function admit(owner, cells) {
  const mine = [...store.values()].filter((c) => c.owner === owner);
  let total = mine.reduce((a, c) => a + membershipsOf(c), 0);
  while (mine.length && (mine.length >= GENE_SET_LIMITS.PER_OWNER || total + cells > GENE_SET_LIMITS.OWNER_MEMBERSHIPS)) { const c = mine.shift(); store.delete(c.id); total -= membershipsOf(c); }
  let all = 0; for (const c of store.values()) all += membershipsOf(c);
  for (const c of [...store.values()]) { if (all + cells <= GENE_SET_LIMITS.TOTAL_MEMBERSHIPS) break; store.delete(c.id); all -= membershipsOf(c); }
}

/** Load a collection for an owner. A collection of the same name for the same owner is replaced (the answer says so). Returns the collection and what it replaced. */
export function loadGeneSets(content, name, owner = 'local') {
  const parsed = parseGeneSets(content);
  const nmemberships = parsed.sets.reduce((a, s) => a + s.members.length, 0);
  const nm = clean(name || `gene sets ${seq + 1}`, 80) || `gene sets ${seq + 1}`;
  let replaced = null;
  for (const c of [...store.values()]) if (c.owner === owner && c.name === nm) { replaced = c.id; store.delete(c.id); }
  admit(owner, nmemberships);
  const id = `gs_${++seq}`;
  const col = { id, owner, name: nm, format: parsed.format, sets: parsed.sets, nsets: parsed.sets.length, nmemberships, sizes: sizeStats(parsed.sets), createdAt: new Date().toISOString() };
  store.set(id, col);
  return { collection: col, replaced, warnings: parsed.warnings };
}

/** Throws unless the collection exists and belongs to the owner (the same message for "not yours" and "not there"). */
export function getGeneSets(id, owner = 'local') {
  const c = typeof id === 'string' ? store.get(id) : undefined;
  if (!c || c.owner !== owner) throw new Error(`gene set collection '${String(id).slice(0, 40)}' is not loaded (the server keeps gene sets in memory only, per user; call load_gene_sets again)`);
  return c;
}

/** A collection by id (gs_N) or by exact name among the owner's collections. */
export function findGeneSets(ref, owner = 'local') {
  if (typeof ref !== 'string' || !ref) throw new Error('a gene set collection id (gs_N) or name is required');
  const c = store.get(ref);
  if (c && c.owner === owner) return c;
  const byName = [...store.values()].filter((x) => x.owner === owner && x.name === ref);
  if (byName.length === 1) return byName[0];
  if (byName.length > 1) throw new Error(`more than one gene set collection is named '${ref.slice(0, 40)}'; use its id`);
  const mine = [...store.values()].filter((x) => x.owner === owner).map((x) => `${x.id} "${x.name}"`);
  throw new Error(`gene set collection '${ref.slice(0, 40)}' is not loaded (the server keeps gene sets in memory only, per user; ${mine.length ? `yours: ${mine.join(', ')}` : 'you have none loaded'}; call load_gene_sets)`);
}

export function listGeneSets(owner = 'local') {
  return [...store.values()].filter((c) => c.owner === owner).map((c) => ({ id: c.id, name: c.name, format: c.format, nsets: c.nsets, nmemberships: c.nmemberships, sizes: c.sizes, loaded_at: c.createdAt }));
}

export function geneSetCount() { return store.size; }
