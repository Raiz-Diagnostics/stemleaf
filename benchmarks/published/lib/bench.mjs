// Shared logic of the reproduction benchmarks: run a case's calls against a Stemleaf server, pull out the numbers,
// compare them with the published values at the precision that was printed, and derive the verdict.
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

export const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
export const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'));

// Path syntax: "a.b.0.c", "list[key=value].field" (first element of the array `list` whose `key` equals value, compared as
// strings), "list[#]" (array length). Returns undefined when any step is missing.
export function pick(obj, path) {
  let cur = obj;
  for (const seg of path.split(/\.(?![^\[]*\])/)) {
    if (cur == null) return undefined;
    const m = seg.match(/^([^\[]*)\[(.*)\]$/);
    if (m) {
      if (m[1]) cur = cur[m[1]];
      if (!Array.isArray(cur)) return undefined;
      if (m[2] === '#') { cur = cur.length; continue; }
      const eq = m[2].indexOf('=');
      const k = m[2].slice(0, eq), v = m[2].slice(eq + 1);
      cur = cur.find((el) => el != null && String(el[k]) === v);
    } else cur = cur[seg];
  }
  return cur;
}

// Decimal places of a printed number ("0.894" -> 3, "74.1" -> 1, "47" -> 0); significant digits for scientific notation.
function precisionOf(printed) {
  const s = String(printed).trim();
  const sci = s.match(/^[-+]?(\d+)(?:\.(\d+))?[eE]([-+]?\d+)$/);
  if (sci) return { sig: sci[1].replace(/^0+/, '').length + (sci[2]?.length ?? 0) };
  const d = s.match(/\.(\d+)$/);
  return { dec: d ? d[1].length : 0 };
}

// Compare one Stemleaf number with one published value. kind: "round" (default: Stemleaf rounded to the printed precision
// equals the printed value, allowing either direction at an exact half), "lt" (published "p < x": Stemleaf below x),
// "le", "gt". scale multiplies the Stemleaf value first (100 for a proportion printed as a percentage).
export function compareValue(pv, stemleaf) {
  if (stemleaf == null || typeof stemleaf !== 'number' || !Number.isFinite(stemleaf)) return { match: false, shown: stemleaf ?? null };
  const v = stemleaf * (pv.scale ?? 1);
  const target = Number(pv.value);
  const kind = pv.kind ?? 'round';
  if (kind === 'lt') return { match: v < target, shown: v };
  if (kind === 'le') return { match: v <= target, shown: v };
  if (kind === 'gt') return { match: v > target, shown: v };
  const p = precisionOf(pv.printed ?? pv.value);
  if (p.sig) {
    const rounded = Number(v.toPrecision(p.sig));
    const half = 0.5 * Math.pow(10, Math.floor(Math.log10(Math.abs(target))) - p.sig + 1);
    return { match: Math.abs(v - target) <= half * (1 + 1e-9), shown: rounded };
  }
  const half = 0.5 * Math.pow(10, -p.dec);
  const rounded = Number(v.toFixed(p.dec));
  return { match: Math.abs(v - target) <= half * (1 + 1e-9) + 1e-12, shown: rounded };
}

export function client(url) {
  let id = 0;
  async function rpc(method, params = {}) {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) });
    const body = await res.text();
    const line = body.split('\n').map((l) => l.replace(/^data: /, '').trim()).filter((l) => l.startsWith('{')).pop();
    if (!line) throw new Error(`no JSON in response (HTTP ${res.status}): ${body.slice(0, 200)}`);
    const msg = JSON.parse(line);
    if (msg.error) throw new Error(`${method} -> ${JSON.stringify(msg.error)}`);
    return msg.result;
  }
  const call = (name, args) => rpc('tools/call', { name, arguments: args });
  return { rpc, call, url };
}

// Run one case directory. Returns { result, comparison } (the contents of result.json and comparison.json).
export async function runCase(dir, c) {
  const source = readJson(join(dir, 'source.json'));
  const calls = readJson(join(dir, 'call.json'));
  const tables = new Map();
  async function tableId(file) {
    if (tables.has(file)) return tables.get(file);
    const csv = readFileSync(join(dir, file), 'utf8');
    const r = await c.call('load_table', { content: csv, name: `${source.id} ${file}` });
    if (r.isError) throw new Error(`${source.id}: load_table failed: ${r.content?.[0]?.text}`);
    const info = { id: r.structuredContent.id, sha256: sha256(Buffer.from(csv, 'utf8')), nrow: r.structuredContent.nrow };
    tables.set(file, info);
    return info;
  }
  const runs = {};
  for (const run of calls.runs) {
    const t = await tableId(run.table ?? calls.table ?? 'table.csv');
    const r = await c.call(run.tool, { ...run.args, dataset: t.id });
    const sc = r.structuredContent ?? {};
    const values = {};
    const missing = [];
    for (const [k, path] of Object.entries(run.extract ?? {})) {
      const v = pick(sc, path);
      values[k] = v === undefined ? null : v;
      if (v === undefined) missing.push(k);
    }
    const prov = sc._provenance ?? null;
    runs[run.label] = {
      tool: run.tool,
      error: r.isError ? (sc.error ?? r.content?.[0]?.text ?? 'error') : null,
      values,
      missing,
      _provenance: prov ? { tool: prov.tool, server: prov.server, r: prov.r, table: prov.table ? { nrow: prov.table.nrow, ncol: prov.table.ncol, rows_used: prov.table.rows_used, sha256: prov.table.sha256 } : null } : null,
    };
  }
  // Derived values: { key: { op: "mean"|"sem"|"sd"|"ratio"|"diff", of: ["runLabel.key", ...] } }, kept as runs.derived.
  if (calls.derived) {
    const values = {};
    for (const [k, d] of Object.entries(calls.derived)) {
      const xs = d.of.map((ref) => { const i = ref.lastIndexOf('.'); return runs[ref.slice(0, i)]?.values?.[ref.slice(i + 1)]; });
      if (xs.some((x) => typeof x !== 'number' || !Number.isFinite(x))) { values[k] = null; continue; }
      const n = xs.length, mean = xs.reduce((a, b) => a + b, 0) / n;
      const sd = n > 1 ? Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1)) : NaN;
      values[k] = d.op === 'mean' ? mean : d.op === 'sd' ? sd : d.op === 'sem' ? sd / Math.sqrt(n) : d.op === 'ratio' ? xs[0] / xs[1] : d.op === 'diff' ? xs[0] - xs[1] : d.op === 'inverse' ? 1 / xs[0] : d.op === 'value' ? xs[0] : null;
    }
    runs.derived = { tool: null, error: null, values, missing: [], note: 'computed in run.mjs from the values of the other runs (arithmetic only)' };
  }
  const rows = [];
  for (const pv of source.published_values) {
    const primary = runs[pv.run ?? calls.runs[0].label];
    const s = compareValue(pv, primary?.values?.[pv.key]);
    const row = { key: pv.key, label: pv.label ?? pv.key, printed: pv.printed, location: pv.location, stemleaf: primary?.values?.[pv.key] ?? null, stemleaf_at_printed_precision: s.shown, match: s.match };
    if (pv.alt_run) {
      const alt = runs[pv.alt_run];
      const a = compareValue(pv, alt?.values?.[pv.key]);
      Object.assign(row, { alt_run: pv.alt_run, stemleaf_alt: alt?.values?.[pv.key] ?? null, stemleaf_alt_at_printed_precision: a.shown, match_alt: a.match });
    }
    // Other readings of an ambiguous curation, named in advance: reported, never used for the verdict.
    if (pv.reading_runs) {
      row.other_readings = {};
      for (const lab of pv.reading_runs) {
        const rr = runs[lab];
        const a = compareValue(pv, rr?.values?.[pv.key]);
        row.other_readings[lab] = { stemleaf: rr?.values?.[pv.key] ?? null, at_printed_precision: a.shown, match: a.match };
      }
    }
    rows.push(row);
  }
  const nMatch = rows.filter((r) => r.match).length;
  const nAlt = rows.filter((r) => !r.match && r.match_alt).length;
  let verdict;
  if (nMatch === rows.length) verdict = 'reproduced';
  else if (nMatch + nAlt === rows.length) verdict = 'reproduced with a stated convention difference';
  else verdict = 'not reproduced';
  const result = { id: source.id, runs };
  const comparison = {
    id: source.id,
    verdict,
    counts: { published_values: rows.length, matched: nMatch, matched_only_with_stated_convention: nAlt, not_matched: rows.length - nMatch - nAlt },
    convention: source.convention ?? null,
    note: source.verdict_note ?? null,
    first_run: source.first_run ?? null,
    values: rows,
    rule: 'A value matches when Stemleaf, rounded to the precision the source printed, equals the printed value (or satisfies the printed inequality). reproduced: every value matches in the primary run. reproduced with a stated convention difference: the rest match only in the run that applies the named convention. not reproduced: otherwise.',
  };
  return { result, comparison };
}

export function listCases(root) {
  return readdirSafe(root).filter((d) => existsSync(join(root, d, 'call.json')) && existsSync(join(root, d, 'source.json'))).sort();
}
import { readdirSync, statSync } from 'node:fs';
function readdirSafe(root) { try { return readdirSync(root).filter((d) => statSync(join(root, d)).isDirectory()); } catch { return []; } }
