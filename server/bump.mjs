// Gives the code its version number. Run from server/ before a commit:  node bump.mjs
// When the code has changed since version.json was written, the last part of the number goes up by one (0.5.1 -> 0.5.2) and
// the new fingerprint is recorded; when nothing changed, nothing is written. `node bump.mjs minor` or `major` raises that part
// instead and sets the parts after it to 0. `node bump.mjs --check` only reports (exit 1 when a bump is due).
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fingerprint, recorded, VERSION_FILE } from './lib/build.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const arg = process.argv[2] || '';
const rec = recorded(); const fp = fingerprint();
if (rec.fingerprint === fp.id && arg !== 'minor' && arg !== 'major') { console.log(`Stemleaf ${rec.version} is current (fingerprint ${fp.id}).`); process.exit(0); }
if (arg === '--check') { console.log(`The code has changed since ${rec.version} was set (recorded ${rec.fingerprint}, now ${fp.id}). Run: node bump.mjs`); process.exit(1); }
let [x, y, z] = rec.version.split('.').map(Number);
if (arg === 'major') { x += 1; y = 0; z = 0; } else if (arg === 'minor') { y += 1; z = 0; } else z += 1;
const version = `${x}.${y}.${z}`;
writeFileSync(VERSION_FILE, JSON.stringify({ version, fingerprint: fp.id, date: new Date().toISOString().slice(0, 10) }, null, 2) + '\n');
// package.json files carry the same number
for (const p of [join(here, 'package.json'), join(here, '..', 'package.json')]) {
  if (!existsSync(p)) continue;
  const text = readFileSync(p, 'utf8'); const next = text.replace(/("version"\s*:\s*")\d+\.\d+\.\d+(")/, `$1${version}$2`);
  if (next !== text) writeFileSync(p, next);
}
console.log(`Stemleaf ${rec.version} -> ${version} (fingerprint ${fp.id}).`);
