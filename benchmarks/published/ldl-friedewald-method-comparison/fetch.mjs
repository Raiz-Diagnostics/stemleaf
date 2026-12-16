// Download the raw S1 Dataset (8.9 MB, above the size limit for committing raw files) into raw/ and check its SHA-256.
// node fetch.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const here = dirname(fileURLToPath(import.meta.url));
const url = 'https://journals.plos.org/plosone/article/file?type=supplementary&id=10.1371/journal.pone.0277981.s002';
const expected = '6d789d1fd1addd7538af45339b65f6d653e2c70e2cad82be9f4e1ae4d0546634';
const res = await fetch(url, { headers: { 'User-Agent': 'stemleaf-benchmark-fetch' } });
if (!res.ok) throw new Error(`HTTP ${res.status}`);
const buf = Buffer.from(await res.arrayBuffer());
const got = createHash('sha256').update(buf).digest('hex');
mkdirSync(join(here, 'raw'), { recursive: true });
writeFileSync(join(here, 'raw', 'pone.0277981.s002.xlsx'), buf);
console.log(`raw/pone.0277981.s002.xlsx: ${buf.length} bytes, sha256 ${got}${got === expected ? ' (matches source.json)' : ' (DIFFERS from the SHA-256 recorded in source.json)'}`);
if (got !== expected) process.exitCode = 1;
