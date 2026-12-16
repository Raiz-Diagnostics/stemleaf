// Curation: read Table 1 (PEFR by Wright and mini Wright meters, 17 subjects) from the reprint PDF in raw/ (run
// fetch.mjs first). The PDF's page streams are LZW-compressed; they are decoded here (no dependencies) and the table
// rows are the text lines "(  n   a   b   c   d) Tj" of the page that holds the table heading.
// Columns: subject, wright1, wright2, mini1, mini2 (l/min). The paper's comparison uses the first reading of each
// meter only (wright1 and mini1), as its text says; all four are kept.
import { readFileSync, writeFileSync } from 'node:fs';
const here = new URL('.', import.meta.url);

function lzwDecode(data, early = 1) {
  const out = [];
  let dict;
  const reset = () => { dict = []; for (let i = 0; i < 256; i++) dict.push([i]); dict.push(null, null); };
  reset();
  let codeLen = 9, bitBuf = 0, bitCnt = 0, prev = null;
  for (let i = 0; i < data.length; i++) {
    bitBuf = (bitBuf << 8) | data[i]; bitCnt += 8;
    while (bitCnt >= codeLen) {
      const code = (bitBuf >> (bitCnt - codeLen)) & ((1 << codeLen) - 1);
      bitCnt -= codeLen; bitBuf &= (1 << bitCnt) - 1;
      if (code === 256) { reset(); codeLen = 9; prev = null; continue; }
      if (code === 257) return Buffer.from(out);
      let entry;
      if (code < dict.length && dict[code]) entry = dict[code];
      else if (prev) entry = prev.concat([prev[0]]);
      else throw new Error('bad LZW code');
      for (const b of entry) out.push(b);
      if (prev) dict.push(prev.concat([entry[0]]));
      prev = entry;
      const n = dict.length + early;
      if (n >= 512 && codeLen === 9) codeLen = 10;
      else if (n >= 1024 && codeLen === 10) codeLen = 11;
      else if (n >= 2048 && codeLen === 11) codeLen = 12;
    }
  }
  return Buffer.from(out);
}

const source = JSON.parse(readFileSync(new URL('source.json', here), 'utf8'));
const buf = readFileSync(new URL(`raw/${source.data.raw_file}`, here));
const s = buf.toString('latin1');
let page = null;
for (const m of s.matchAll(/\/Filter \/LZWDecode[\s\S]*?stream\r?\n/g)) {
  const start = m.index + m[0].length;
  const text = lzwDecode(buf.subarray(start, s.indexOf('endstream', start))).toString('latin1');
  if (text.includes('PEFR MEASURED WITH WRIGHT PEAK FLOW AND MINI WRIGHT PEAK FLOW METER')) { page = text; break; }
}
if (!page) throw new Error('Table 1 page not found');
const rows = [];
for (const m of page.matchAll(/\(\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\)\s*Tj/g)) rows.push(m.slice(1, 6).map(Number));
if (rows.length !== 17 || rows.some((r, i) => r[0] !== i + 1)) throw new Error(`expected subjects 1 to 17, found ${rows.length}`);
const csv = 'subject,wright1,wright2,mini1,mini2\n' + rows.map((r) => r.join(',')).join('\n') + '\n';
writeFileSync(new URL('table.csv', here), csv);
console.log(csv);
