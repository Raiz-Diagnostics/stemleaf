// Which version of Stemleaf this is, so a user can see in any tile whether the copy that is running is the current one.
// server/version.json holds the version number (x.y.z) and the fingerprint of the code it was given to. The fingerprint
// is a hash of the server's own source files (line endings normalized), so the same code gives the same one on any
// machine and in a container image. `node bump.mjs` raises z by one whenever the code has changed since the number was
// set, and check.mjs fails until that is done, so two different codes never show the same number. Nothing here reads a table.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIRS = ['lib', 'tools', 'plain', 'ui', 'r'];
const KEEP = /\.(mjs|js|html|css|R|r|svg|json)$/;
export const VERSION_FILE = join(root, 'version.json');

/** The fingerprint of the code and the date of its newest file. */
export function fingerprint() {
  const files = ['server.mjs'];
  for (const d of DIRS) { try { for (const f of readdirSync(join(root, d)).sort()) if (KEEP.test(f)) files.push(`${d}/${f}`); } catch { /* a folder may be absent */ } }
  const h = createHash('sha256'); let newest = 0;
  for (const f of files) {
    try {
      const p = join(root, f);
      h.update(f); h.update('\0'); h.update(readFileSync(p, 'utf8').replace(/\r\n/g, '\n')); h.update('\0');
      const m = statSync(p).mtimeMs; if (m > newest) newest = m;
    } catch { /* unreadable: left out */ }
  }
  return { id: h.digest('hex').slice(0, 8), date: newest ? new Date(newest).toISOString().slice(0, 10) : null };
}

export function recorded() {
  try { const j = JSON.parse(readFileSync(VERSION_FILE, 'utf8')); if (j && /^\d+\.\d+\.\d+$/.test(j.version)) return { version: j.version, fingerprint: j.fingerprint || null, date: j.date || null }; } catch { /* no file */ }
  return { version: '0.0.0', fingerprint: null, date: null };
}

let cache = null;
/**
 * build() -> { version, id, date, current, label }. `current` is false when the code has changed since the number was set
 * (a working copy between two bumps); the label then says so, so it is never mistaken for the released number.
 */
export function build() {
  if (cache) return cache;
  const rec = recorded(); const fp = fingerprint();
  const current = rec.fingerprint === fp.id;
  const date = current ? (rec.date || fp.date) : fp.date;
  cache = { version: rec.version, id: fp.id, date, current, label: current ? `Stemleaf ${rec.version}${date ? ` (${date})` : ''}` : `Stemleaf ${rec.version} with later changes (${fp.id}${date ? `, ${date}` : ''})` };
  return cache;
}
