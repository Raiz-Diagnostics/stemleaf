// Run only one plain module's checks against a running server:  node run-plain-checks.mjs <url> [module]
import { loadPlain } from './server.mjs';
const url = process.argv[2] ?? 'http://127.0.0.1:3030/mcp'; const only = process.argv[3] ?? 'tables';
let id = 0;
async function rpc(method, params = {}) {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) });
  const body = await res.text();
  const line = body.split('\n').map((l) => l.replace(/^data: /, '').trim()).filter((l) => l.startsWith('{')).pop();
  const msg = JSON.parse(line); if (msg.error) throw new Error(JSON.stringify(msg.error)); return msg.result;
}
let bad = 0;
for (const p of await loadPlain()) {
  if (p.name !== only) continue;
  const res = await p.checks((name, args) => rpc('tools/call', { name, arguments: args }), {});
  for (const r of res) { console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.label}${r.detail ? '  (' + r.detail + ')' : ''}`); if (!r.ok) bad++; }
  console.log(`${res.length} checks, ${bad} failed`);
}
process.exit(bad ? 1 : 0);
