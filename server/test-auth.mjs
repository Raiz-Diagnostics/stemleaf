// Self-contained test of the OAuth resource-server behavior and per-user dataset scoping.
// Starts a tiny token issuer (JWKS on 127.0.0.1:3999), starts the server with AUTH_* pointing at it, and checks:
// 401 + WWW-Authenticate without a token, protected-resource metadata, tools/list with a token, and that a dataset
// loaded by user A is invisible to user B.   Run: node test-auth.mjs
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { generateKeyPair, exportJWK, SignJWT } from 'jose';

const ISSUER = 'http://127.0.0.1:3999'; const PORT = 3045; const CLIENT = 'test-client';
let failures = 0; const check = (l, ok, d = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${l}${d ? '  (' + d + ')' : ''}`); if (!ok) failures++; };

const { publicKey, privateKey } = await generateKeyPair('RS256');
const jwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };
const issuer = createServer((req, res) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(req.url.includes('jwks') ? { keys: [jwk] } : { issuer: ISSUER })); });
await new Promise((r) => issuer.listen(3999, '127.0.0.1', r));
const token = (sub) => new SignJWT({ sub, client_id: CLIENT, token_use: 'access', scope: 'openid' }).setProtectedHeader({ alg: 'RS256', kid: 'k1' }).setIssuer(ISSUER).setIssuedAt().setExpirationTime('10m').sign(privateKey);

const srv = spawn(process.execPath, ['server.mjs'], { env: { ...process.env, PORT: String(PORT), AUTH_ISSUER: ISSUER, AUTH_AUDIENCE: CLIENT, AUTH_JWKS_URL: `${ISSUER}/jwks` }, stdio: ['ignore', 'pipe', 'pipe'] });
let slog = ''; srv.stdout.on('data', (d) => { slog += d; }); srv.stderr.on('data', (d) => { slog += d; });
const t0 = Date.now(); while (Date.now() - t0 < 20000) { try { const r = await fetch(`http://127.0.0.1:${PORT}/health`); if (r.ok) break; } catch {} await new Promise((r) => setTimeout(r, 250)); }

let id = 0;
async function rpc(method, params, tok) {
  const res = await fetch(`http://127.0.0.1:${PORT}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...(tok ? { Authorization: `Bearer ${tok}` } : {}) }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) });
  const body = await res.text(); const line = body.split('\n').map((l) => l.replace(/^data: /, '').trim()).filter((l) => l.startsWith('{')).pop();
  return { status: res.status, www: res.headers.get('www-authenticate'), msg: line ? JSON.parse(line) : null };
}
try {
  const h = await (await fetch(`http://127.0.0.1:${PORT}/health`)).json();
  check('health reports auth=oauth', h.auth === 'oauth');
  const anon = await rpc('tools/list', {});
  check('no token -> 401 with WWW-Authenticate resource_metadata', anon.status === 401 && /resource_metadata="http:\/\/127\.0\.0\.1:3045\/\.well-known\/oauth-protected-resource"/.test(anon.www || ''), anon.www || '');
  const meta = await (await fetch(`http://127.0.0.1:${PORT}/.well-known/oauth-protected-resource`)).json();
  check('protected-resource metadata names the issuer and the /mcp resource', meta.authorization_servers?.[0] === ISSUER && meta.resource === `http://127.0.0.1:${PORT}/mcp`);
  const bad = await rpc('tools/list', {}, 'not.a.token');
  check('garbage token -> 401', bad.status === 401);
  const a = await token('user-a'), b = await token('user-b');
  const tl = await rpc('tools/list', {}, a);
  check('valid token -> tools/list works', tl.status === 200 && tl.msg?.result?.tools?.length >= 8, `${tl.msg?.result?.tools?.length} tools`);
  const loaded = await rpc('tools/call', { name: 'load_table', arguments: { content: 'x,y\n1,2\n3,4\n5,7', name: 'a' } }, a);
  const dsid = loaded.msg?.result?.structuredContent?.id;
  check('user A loads a dataset', !!dsid, dsid);
  const mine = await rpc('tools/call', { name: 'data_table', arguments: { dataset: dsid, filename: 't' } }, a);
  check('user A can open it', mine.msg?.result?.structuredContent?.nrow === 3);
  const theirs = await rpc('tools/call', { name: 'data_table', arguments: { dataset: dsid, filename: 't' } }, b);
  check('user B cannot see user A dataset', theirs.msg?.result?.isError === true && /not loaded/.test(theirs.msg?.result?.content?.[0]?.text || ''));
  const listB = await rpc('tools/call', { name: 'list_datasets', arguments: {} }, b);
  check('user B list is empty', (listB.msg?.result?.structuredContent?.datasets || []).length === 0);
  const wrongAud = await new SignJWT({ sub: 'x', client_id: 'other-client', token_use: 'access' }).setProtectedHeader({ alg: 'RS256', kid: 'k1' }).setIssuer(ISSUER).setIssuedAt().setExpirationTime('10m').sign(privateKey);
  const wa = await rpc('tools/list', {}, wrongAud);
  check('token for another client -> 401', wa.status === 401);
} catch (e) { check('auth test ran', false, e.message + '\n' + slog.slice(-500)); }
srv.kill(); issuer.close();
console.log(failures === 0 ? '\nAll auth checks passed.' : `\n${failures} auth check(s) failed.`);
process.exitCode = failures ? 1 : 0;
