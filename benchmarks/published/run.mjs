// Re-run the published-analysis reproductions (benchmarks/published/<id>/) and the classic reference datasets
// (benchmarks/reference-classics/<id>/) against a running Stemleaf server.
//
//   node benchmarks/published/run.mjs [--url http://127.0.0.1:3504/mcp] [--only <text>] [--section published|classics] [--write]
//
// Without --write: compares each case's verdict and every extracted number with the stored comparison.json and
// result.json and exits 1 if any verdict changed, any number changed, or a case failed to run. Exit 0 means the stored
// evidence is reproduced exactly. With --write: (re)writes result.json and comparison.json for the selected cases.
// Each case's table.csv is also checked against the SHA-256 recorded in source.json (curation.table_sha256).
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { client, runCase, listCases, readJson, sha256 } from './lib/bench.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const url = opt('--url') ?? args.find((a) => /^https?:\/\//.test(a)) ?? process.env.STEMLEAF_URL ?? 'http://127.0.0.1:3504/mcp';
const only = (opt('--only') ?? '').toLowerCase();
const section = opt('--section');
const write = args.includes('--write');
const roots = [
  ['published', here],
  ['classics', join(here, '..', 'reference-classics')],
].filter(([name]) => !section || section === name);

const c = client(url);
let failures = 0;
const summary = [];
for (const [name, root] of roots) {
  for (const id of listCases(root)) {
    if (only && !id.toLowerCase().includes(only)) continue;
    const dir = join(root, id);
    const source = readJson(join(dir, 'source.json'));
    const tableSha = source.curation?.table_sha256;
    const tablesNeeded = [...new Set([readJson(join(dir, 'call.json')).table ?? 'table.csv', ...readJson(join(dir, 'call.json')).runs.map((r) => r.table).filter(Boolean)])];
    const absent = tablesNeeded.filter((t) => !existsSync(join(dir, t)));
    if (absent.length) {
      // A case whose data may not be redistributed ships fetch.mjs + curate.mjs instead of the table.
      if (source.data?.committed === false) { console.log(`SKIP  ${name}/${id}: ${absent.join(', ')} not present (data not redistributable: run node fetch.mjs && node curate.mjs in the case folder first)`); summary.push([name, id, 'skipped (data not present)']); continue; }
      console.log(`FAIL  ${name}/${id}: missing ${absent.join(', ')}`); failures++; continue;
    }
    if (write && tablesNeeded.length === 1 && tablesNeeded[0] === 'table.csv' && source.curation && !source.curation.table_sha256) {
      // First --write of a new case records the SHA-256 of its curated table; later runs check against it.
      source.curation.table_sha256 = sha256(readFileSync(join(dir, 'table.csv')));
      writeFileSync(join(dir, 'source.json'), JSON.stringify(source, null, 2) + '\n');
    }
    for (const t of tablesNeeded) {
      const got = sha256(readFileSync(join(dir, t)));
      const want = typeof tableSha === 'string' ? (t === 'table.csv' ? tableSha : null) : tableSha?.[t];
      if (want && got !== want) { console.log(`FAIL  ${name}/${id}: ${t} SHA-256 ${got.slice(0, 12)} differs from source.json ${want.slice(0, 12)}`); failures++; }
    }
    let out;
    try { out = await runCase(dir, c); } catch (e) { console.log(`FAIL  ${name}/${id}: ${e.message}`); failures++; continue; }
    const { result, comparison } = out;
    const errs = Object.entries(result.runs).filter(([, r]) => r.error).map(([l, r]) => `${l}: ${r.error}`);
    if (write) {
      writeFileSync(join(dir, 'result.json'), JSON.stringify(result, null, 2) + '\n');
      writeFileSync(join(dir, 'comparison.json'), JSON.stringify(comparison, null, 2) + '\n');
      console.log(`WROTE ${name}/${id}: ${comparison.verdict} (${comparison.counts.matched}/${comparison.counts.published_values} matched${comparison.counts.matched_only_with_stated_convention ? `, ${comparison.counts.matched_only_with_stated_convention} with convention` : ''})${errs.length ? '  errors: ' + errs.join('; ') : ''}`);
    } else {
      const storedC = existsSync(join(dir, 'comparison.json')) ? readJson(join(dir, 'comparison.json')) : null;
      const storedR = existsSync(join(dir, 'result.json')) ? readJson(join(dir, 'result.json')) : null;
      const problems = [];
      if (!storedC) problems.push('no stored comparison.json');
      else if (storedC.verdict !== comparison.verdict) problems.push(`verdict changed: stored "${storedC.verdict}", now "${comparison.verdict}"`);
      if (storedR) {
        for (const [label, run] of Object.entries(result.runs)) {
          for (const [k, v] of Object.entries(run.values)) {
            const old = storedR.runs?.[label]?.values?.[k];
            if (JSON.stringify(old) !== JSON.stringify(v)) problems.push(`${label}.${k}: stored ${JSON.stringify(old)}, now ${JSON.stringify(v)}`);
          }
        }
      } else problems.push('no stored result.json');
      if (problems.length) { failures++; console.log(`FAIL  ${name}/${id}: ${problems.slice(0, 5).join('; ')}`); }
      else console.log(`PASS  ${name}/${id}: ${comparison.verdict} (${comparison.counts.matched}/${comparison.counts.published_values} matched${comparison.counts.matched_only_with_stated_convention ? `, ${comparison.counts.matched_only_with_stated_convention} with convention` : ''})`);
    }
    summary.push([name, id, comparison.verdict]);
  }
}
const counts = summary.reduce((a, [, , v]) => ((a[v] = (a[v] ?? 0) + 1), a), {});
console.log(`\n${summary.length} cases; ${Object.entries(counts).map(([k, v]) => `${v} ${k}`).join(', ')}${write ? '' : `; ${failures} failure(s)`}`);
process.exit(failures ? 1 : 0);
