// Reads one sheet of an Excel workbook (.xlsx, .xlsm) into a header and rows, with no dependency: a workbook is a zip of XML
// files, and Node's zlib inflates the parts. What is read: numbers, text (shared and inline), booleans, dates (as ISO text) and the
// cached results of formulas. What is not: the old binary .xls format, password-protected files, and anything that is not a cell
// value (charts, comments, formats, merged-cell layout: a merged cell has its value in the top-left cell only).
import { inflateRawSync } from 'node:zlib';

const MAX_PART_BYTES = 600 * 1024 * 1024; // one inflated XML part; a guard against a file built to expand without end

/** The entries of a zip file: name -> { method, compressedSize, size, offset }. */
function zipEntries(buf) {
  if (buf.length < 22 || buf.readUInt32LE(0) !== 0x04034b50) throw new Error('this is not an .xlsx file (an .xlsx file is a zip archive; an old .xls file must be saved as .xlsx first)');
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('the .xlsx file is damaged (no zip directory)');
  const count = buf.readUInt16LE(eocd + 10); let at = buf.readUInt32LE(eocd + 16);
  if (count === 0xffff || at === 0xffffffff) throw new Error('the .xlsx file is too large for this reader (zip64); save the sheet as CSV');
  const out = new Map();
  for (let i = 0; i < count; i++) {
    if (at + 46 > buf.length || buf.readUInt32LE(at) !== 0x02014b50) throw new Error('the .xlsx file is damaged (bad zip directory entry)');
    const flags = buf.readUInt16LE(at + 8), method = buf.readUInt16LE(at + 10), compressedSize = buf.readUInt32LE(at + 20), size = buf.readUInt32LE(at + 24);
    const n = buf.readUInt16LE(at + 28), m = buf.readUInt16LE(at + 30), k = buf.readUInt16LE(at + 32), offset = buf.readUInt32LE(at + 42);
    const name = buf.toString('utf8', at + 46, at + 46 + n);
    out.set(name, { method, compressedSize, size, offset, encrypted: !!(flags & 1) });
    at += 46 + n + m + k;
  }
  return out;
}

function readPart(buf, entries, name) {
  const e = entries.get(name) ?? entries.get(name.replace(/^\//, ''));
  if (!e) return null;
  if (e.encrypted) throw new Error('the .xlsx file is password protected');
  if (e.size > MAX_PART_BYTES) throw new Error(`a sheet in the .xlsx file is ${(e.size / 1024 / 1024).toFixed(0)} MB of XML, more than this reader takes; save the sheet as CSV`);
  if (e.offset + 30 > buf.length || buf.readUInt32LE(e.offset) !== 0x04034b50) throw new Error('the .xlsx file is damaged (bad zip entry)');
  const start = e.offset + 30 + buf.readUInt16LE(e.offset + 26) + buf.readUInt16LE(e.offset + 28);
  const raw = buf.subarray(start, start + e.compressedSize);
  if (e.method === 0) return raw.toString('utf8');
  if (e.method !== 8) throw new Error('the .xlsx file uses a compression this reader does not know');
  return inflateRawSync(raw, { maxOutputLength: MAX_PART_BYTES }).toString('utf8');
}

const ENT = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
const unxml = (s) => (s.indexOf('&') < 0 ? s : s.replace(/&(#x[0-9a-fA-F]+|#\d+|\w+);/g, (m, e) => (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : ENT[e] ?? m)))
  .replace(/_x([0-9A-Fa-f]{4})_/g, (m, h) => { const c = parseInt(h, 16); return c < 32 ? String.fromCharCode(c) : m; }); // Excel's escape for control characters
const attr = (tag, name) => { const m = new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(tag); return m ? unxml(m[1]) : null; };
/** The text of a string item: every <t> outside phonetic runs, joined. */
function textOf(xml) {
  const s = xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, ''); let out = '';
  for (const m of s.matchAll(/<t\b[^>]*?(?:\/>|>([\s\S]*?)<\/t>)/g)) out += unxml(m[1] ?? '');
  return out;
}

// Number formats that show a date or a time: the built-in ones, and any custom code with a date or time letter outside quotes and brackets.
const DATE_IDS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58]);
const isDateCode = (code) => /[dmyhs]/i.test(code.replace(/"[^"]*"/g, '').replace(/\[[^\]]*\]/g, '').replace(/\\./g, '').replace(/General/gi, ''));
function dateStyles(stylesXml) {
  const out = []; if (!stylesXml) return out;
  const custom = new Map();
  for (const m of stylesXml.matchAll(/<numFmt\b([^>]*)\/?>/g)) { const id = Number(attr(m[1], 'numFmtId')); const code = attr(m[1], 'formatCode') ?? ''; custom.set(id, isDateCode(code)); }
  const xfs = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(stylesXml);
  if (xfs) for (const m of xfs[1].matchAll(/<xf\b([^>]*?)\/?>/g)) { const id = Number(attr(m[1], 'numFmtId') ?? 0); out.push(custom.has(id) ? custom.get(id) : DATE_IDS.has(id)); }
  return out;
}
/** An Excel serial day number as ISO text: a date, or a date and time when there is a time part, or a time alone below one day. */
function serialToIso(v, date1904) {
  if (!Number.isFinite(v)) return null;
  const days = Math.floor(v), ms = Math.round((v - days) * 86400000);
  const two = (n) => String(n).padStart(2, '0');
  const time = `${two(Math.floor(ms / 3600000))}:${two(Math.floor(ms / 60000) % 60)}:${two(Math.floor(ms / 1000) % 60)}`;
  if (v >= 0 && v < 1) return time;
  // 1900 system: day 1 is 1900-01-01 and Excel counts a 29 February 1900 that never was, so from day 61 on the offset is 25569 to 1970.
  const epoch = date1904 ? Date.UTC(1904, 0, 1) + days * 86400000 : (days - (days >= 61 ? 25569 : 25568)) * 86400000;
  const d = new Date(epoch); if (Number.isNaN(d.getTime())) return null;
  const date = `${d.getUTCFullYear()}-${two(d.getUTCMonth() + 1)}-${two(d.getUTCDate())}`;
  return ms ? `${date} ${time}` : date;
}
const colIndex = (ref) => { let n = 0; for (let i = 0; i < ref.length; i++) { const c = ref.charCodeAt(i); if (c >= 65 && c <= 90) n = n * 26 + (c - 64); else if (c >= 97 && c <= 122) n = n * 26 + (c - 96); else break; } return n - 1; };

/** The sheets of a workbook in tab order: [{ name, path, hidden }]. */
function sheetList(buf, entries) {
  const wb = readPart(buf, entries, 'xl/workbook.xml'); if (!wb) throw new Error('this zip file is not an Excel workbook (no xl/workbook.xml)');
  const rels = readPart(buf, entries, 'xl/_rels/workbook.xml.rels') ?? ''; const target = new Map();
  for (const m of rels.matchAll(/<Relationship\b([^>]*?)\/?>/g)) target.set(attr(m[1], 'Id'), attr(m[1], 'Target'));
  const sheets = [];
  for (const m of wb.matchAll(/<sheet\b([^>]*?)\/?>/g)) {
    const t = target.get(attr(m[1], 'r:id')) ?? ''; if (!/worksheets\//.test(t)) continue; // chart sheets and macro sheets hold no table
    sheets.push({ name: attr(m[1], 'name') ?? `Sheet${sheets.length + 1}`, path: t.startsWith('/') ? t.slice(1) : `xl/${t}`, hidden: /hidden/i.test(attr(m[1], 'state') ?? '') });
  }
  return { sheets, date1904: /<workbookPr\b[^>]*\bdate1904="(1|true)"/.test(wb) };
}

/**
 * readXlsx(buffer, { sheet, maxRows, maxColumns }) -> { sheet, sheets, header, rows, notes }
 *   sheet: a sheet name or its number counting from 1; default the first visible sheet that has cells.
 *   header: the first non-empty row as text; rows: arrays of number | string | boolean | null, one per later non-empty row.
 */
export function readXlsx(buf, opts = {}) {
  const entries = zipEntries(buf);
  const { sheets, date1904 } = sheetList(buf, entries);
  if (!sheets.length) throw new Error('the workbook has no worksheets');
  const names = sheets.map((s) => s.name);
  let pick = null;
  if (opts.sheet != null && opts.sheet !== '') {
    const want = String(opts.sheet);
    pick = sheets.find((s) => s.name === want) ?? sheets.find((s) => s.name.toLowerCase() === want.toLowerCase()) ?? (/^\d+$/.test(want) ? sheets[Number(want) - 1] : null);
    if (!pick) throw new Error(`the workbook has no sheet '${want.slice(0, 80)}'; its sheets are: ${names.join(', ')}`);
  }
  const strings = []; const sst = readPart(buf, entries, 'xl/sharedStrings.xml');
  if (sst) for (const m of sst.matchAll(/<si\b[^>]*?(?:\/>|>([\s\S]*?)<\/si>)/g)) strings.push(textOf(m[1] ?? ''));
  const isDate = dateStyles(readPart(buf, entries, 'xl/styles.xml'));
  const maxRows = opts.maxRows ?? Infinity, maxColumns = opts.maxColumns ?? Infinity;

  function load(s) {
    const xml = readPart(buf, entries, s.path); if (xml == null) throw new Error(`the workbook lists sheet '${s.name}' but has no data for it`);
    const grid = []; let width = 0, formulas = 0, uncached = 0, errors = 0, next = 0;
    for (const rm of xml.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
      const rAttr = attr(rm[1], 'r'); const ri = rAttr ? Number(rAttr) - 1 : next; next = ri + 1;
      if (!rm[2]) continue;
      const row = []; let ci = 0, any = false;
      for (const cm of rm[2].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const ref = attr(cm[1], 'r'); if (ref) ci = colIndex(ref);
        const here = ci; ci += 1; const body = cm[2]; if (!body) continue;
        const t = attr(cm[1], 't') ?? 'n'; let v = null;
        if (body.includes('<f')) formulas += 1;
        if (t === 'inlineStr') { const is = /<is\b[^>]*>([\s\S]*?)<\/is>/.exec(body); v = is ? textOf(is[1]) : null; }
        else {
          const vm = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(body); const raw = vm ? unxml(vm[1]) : null;
          if (raw == null || raw === '') v = null;
          else if (t === 's') v = strings[Number(raw)] ?? null;
          else if (t === 'str') v = raw;
          else if (t === 'b') v = raw === '1';
          else if (t === 'e') { v = null; errors += 1; }
          else if (t === 'd') v = raw;
          else { const num = Number(raw); v = Number.isFinite(num) ? (isDate[Number(attr(cm[1], 's') ?? -1)] ? serialToIso(num, date1904) : num) : raw; }
        }
        if (typeof v === 'string' && v.trim() === '') v = null;
        if (v == null) { if (body.includes('<f') && t !== 'e') uncached += 1; continue; }
        if (here >= maxColumns) throw new Error(`sheet '${s.name}' has more than ${maxColumns} columns`);
        row[here] = v; any = true; if (here + 1 > width) width = here + 1;
      }
      if (any) { grid.push(row); if (grid.length - 1 > maxRows) throw new Error(`sheet '${s.name}' has more than ${maxRows} rows`); }
    }
    return { grid, width, formulas, uncached, errors };
  }

  let got = null;
  if (pick) got = load(pick);
  else for (const s of [...sheets.filter((x) => !x.hidden), ...sheets.filter((x) => x.hidden)]) { const g = load(s); if (g.grid.length) { pick = s; got = g; break; } }
  if (!got || !got.grid.length) throw new Error(pick ? `sheet '${pick.name}' is empty` : 'no sheet of the workbook has any cells');
  if (got.grid.length < 2) throw new Error(`sheet '${pick.name}' needs a header row and at least one data row`);
  // Leading empty columns are dropped; a blank header cell gets a name from its position.
  let first = got.width; for (const r of got.grid) for (let j = 0; j < first; j++) if (r[j] != null) { first = j; break; }
  const w = got.width - first;
  const header = Array.from({ length: w }, (_, j) => { const h = got.grid[0][first + j]; return h == null ? `column ${j + 1}` : String(h); });
  const rows = got.grid.slice(1).map((r) => Array.from({ length: w }, (_, j) => r[first + j] ?? null));
  const notes = [];
  if (sheets.length > 1) notes.push(`read sheet '${pick.name}' of ${sheets.length} (${names.join(', ')}); pass sheet to read another`);
  if (got.formulas - got.uncached > 0) notes.push(`${got.formulas - got.uncached} formula cell(s) were read as their last calculated values`);
  if (got.uncached) notes.push(`${got.uncached} formula cell(s) had no calculated value saved in the file and were read as missing (open and save the workbook in Excel to store the values)`);
  if (got.errors) notes.push(`${got.errors} cell(s) holding an Excel error (#N/A, #DIV/0! and the like) were read as missing`);
  return { sheet: pick.name, sheets: names, header, rows, notes };
}
