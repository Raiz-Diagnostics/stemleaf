// Minimal, dependency-free reader for .xlsx workbooks (zip + SpreadsheetML), enough to curate supplementary data files.
// readXlsx(path) -> { sheets: [{ name, rows: [[cell, ...], ...] }] } with numbers as numbers and text as strings.
// Only reads; never evaluates formulas (the cached value stored in the file is used).
import { readFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';

// unzip(buffer) -> Map(name -> () => text), stored or deflated entries only.
export function unzip(buf) {
  // Find the end of central directory record.
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('not a zip file');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const files = new Map();
  for (let k = 0; k < count; k++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('bad central directory');
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20);
    const nlen = buf.readUInt16LE(p + 28), xlen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nlen);
    p += 46 + nlen + xlen + clen;
    const lnlen = buf.readUInt16LE(local + 26), lxlen = buf.readUInt16LE(local + 28);
    const start = local + 30 + lnlen + lxlen;
    const data = buf.subarray(start, start + csize);
    files.set(name, () => (method === 0 ? Buffer.from(data) : inflateRawSync(data)).toString('utf8'));
  }
  return files;
}

const decode = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&amp;/g, '&');
const colIndex = (ref) => { const m = ref.match(/^([A-Z]+)/); let n = 0; for (const ch of m[1]) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };

export function readXlsx(path) {
  const z = unzip(readFileSync(path));
  const get = (n) => (z.has(n) ? z.get(n)() : null);
  const shared = [];
  const ss = get('xl/sharedStrings.xml');
  if (ss) for (const si of ss.matchAll(/<si>([\s\S]*?)<\/si>/g)) shared.push(decode([...si[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((m) => m[1]).join('')));
  const wb = get('xl/workbook.xml');
  const rels = get('xl/_rels/workbook.xml.rels');
  const relMap = new Map([...rels.matchAll(/<Relationship\b([^>]*)\/?>/g)].map((m) => [m[1].match(/Id="([^"]+)"/)[1], m[1].match(/Target="([^"]+)"/)[1]]));
  const sheets = [];
  for (const m of wb.matchAll(/<sheet\b([^>]*)\/?>/g)) {
    const name = decode(m[1].match(/name="([^"]+)"/)[1]);
    const rid = m[1].match(/r:id="([^"]+)"/)[1];
    let target = relMap.get(rid).replace(/^\/?xl\//, '');
    const xml = get('xl/' + target);
    const rows = [];
    for (const r of xml.matchAll(/<row\b[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)) {
      const rn = +(r[0].match(/\br="(\d+)"/)?.[1] ?? rows.length + 1) - 1;
      const row = [];
      for (const c of (r[1] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const attrs = c[1], body = c[2] ?? '';
        const ref = attrs.match(/\br="([A-Z]+\d+)"/)?.[1];
        const t = attrs.match(/\bt="([^"]+)"/)?.[1];
        const v = body.match(/<v>([\s\S]*?)<\/v>/)?.[1];
        let val = null;
        if (t === 's') val = shared[+v];
        else if (t === 'inlineStr') val = decode([...body.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((x) => x[1]).join(''));
        else if (t === 'str' || t === 'e') val = v == null ? null : decode(v);
        else if (t === 'b') val = v === '1';
        else val = v == null ? null : Number(v);
        row[ref ? colIndex(ref) : row.length] = val;
      }
      rows[rn] = row;
    }
    for (let i = 0; i < rows.length; i++) if (!rows[i]) rows[i] = [];
    sheets.push({ name, rows });
  }
  return { sheets };
}

// Write rows (array of objects) as CSV with the given column order. Numbers are written with full precision.
export function toCsv(rows, cols) {
  const q = (v) => { if (v == null || (typeof v === 'number' && !Number.isFinite(v))) return ''; const s = String(v); return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  return cols.join(',') + '\n' + rows.map((r) => cols.map((c) => q(r[c])).join(',')).join('\n') + '\n';
}
