// Download the authors' reprint of Bland and Altman (1986) from Martin Bland's University of York pages into raw/.
// The file is not committed: the page states no terms that allow redistribution (the article is Lancet copyright).
// Prints the SHA-256 and fails if it differs from the one recorded in source.json.
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const here = new URL('.', import.meta.url);
const source = JSON.parse(readFileSync(new URL('source.json', here), 'utf8'));
const r = await fetch(source.data.url, { headers: { 'User-Agent': 'Mozilla/5.0 (benchmark fetch)' } });
if (!r.ok) throw new Error(`HTTP ${r.status}`);
const buf = Buffer.from(await r.arrayBuffer());
const sha = createHash('sha256').update(buf).digest('hex');
mkdirSync(new URL('raw/', here), { recursive: true });
writeFileSync(new URL(`raw/${source.data.raw_file}`, here), buf);
console.log(source.data.raw_file, buf.length, 'bytes, sha256', sha);
if (sha !== source.data.sha256) { console.error(`SHA-256 differs from source.json (${source.data.sha256})`); process.exit(1); }
