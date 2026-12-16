// Shared pieces of the R-versus-JavaScript comparison: loading the JavaScript R layer, test tables, deterministic
// random vectors, and the tolerant deep comparison. r/compare.mjs is the command; r/compare-cases/*.mjs import this.
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseTable } from '../lib/datasets.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const uiDir = join(here, '..', 'ui');

/** Loads ui/kit-r.js plus every ui/kit-r-*.js the way a saved document does (one shared StemleafR); see lib/engine.mjs. */
export { loadEngine } from '../lib/engine.mjs';

export const students = parseTable(readFileSync(join(here, '..', 'testdata', 'class_demo.csv'), 'utf8'));
export const measures = parseTable(readFileSync(join(here, '..', 'testdata', 'measures.csv'), 'utf8'));
export const col = (ds, ...names) => Object.fromEntries(names.map((n) => [n, ds.columns[n]]));
// Deterministic pseudo-random vectors (mulberry32) so a failure reproduces.
export function rng(seed) { return () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
export function normals(n, seed, m = 0, s = 1) { const r = rng(seed); const out = []; while (out.length < n) { const u = r() || 1e-12, v = r(); out.push(m + s * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)); } return out; }
export const round1 = (a) => a.map((v) => Math.round(v * 10) / 10);

const REL = 1e-9, ABS = 1e-12;
/** First difference between two results as a string, or null when they agree (numbers to 1e-9 relative). */
export function diff(a, b, path = '') {
  if (typeof a === 'number' && typeof b === 'number') {
    if (Number.isNaN(a) && Number.isNaN(b)) return null;
    const tol = Math.max(ABS, REL * Math.max(Math.abs(a), Math.abs(b)));
    return Math.abs(a - b) <= tol ? null : `${path}: R ${a} vs JS ${b}`;
  }
  if (a == null || b == null) return a == b ? null : `${path}: R ${JSON.stringify(a)} vs JS ${JSON.stringify(b)}`;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b)) { // R unboxes length-1 arrays; accept scalar vs [scalar]
      const aa = Array.isArray(a) ? a : [a], bb = Array.isArray(b) ? b : [b]; return diff(aa, bb, path);
    }
    if (a.length !== b.length) return `${path}: length R ${a.length} vs JS ${b.length}`;
    for (let i = 0; i < a.length; i++) { const d = diff(a[i], b[i], `${path}[${i}]`); if (d) return d; }
    return null;
  }
  if (typeof a === 'object' && typeof b === 'object') {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)].filter((k) => k !== '_ms'));
    for (const k of keys) { const d = diff(a[k], b[k], path ? `${path}.${k}` : k); if (d) return d; }
    return null;
  }
  return a === b ? null : `${path}: R ${JSON.stringify(a)} vs JS ${JSON.stringify(b)}`;
}
