// One table store per machine in local mode. A host may start more than one copy of the local server (Claude Desktop
// starts one for chat and another for its other sessions), and may send a tile's own tool calls to a different copy
// than the model's calls. Each copy keeping its own tables in memory then means a table loaded from a tile is unknown
// to the model, and the other way round. So the first copy to start is the primary and holds the tables; every later
// copy forwards its tool calls to it over a pipe on this machine (a Windows named pipe or a Unix socket: nothing on
// the network, and nothing a web page can reach). Tile frames and tool lists are still served by each copy itself.
// STEMLEAF_LOCAL_SHARE=0 turns this off; copies with different autosave folders (the checks) do not see each other.
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, unlinkSync } from 'node:fs';
import net from 'node:net';
import { tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';

const S = { build: null, primaryBuild: null, role: 'off', path: null, log: () => {}, run: null, server: null, peers: new Set(), sock: null, pending: new Map(), seq: 0, onIdle: null };

function pipePath(key) {
  let user = 'user'; try { user = userInfo().username; } catch { /* keep the default */ }
  const h = createHash('sha256').update(`${user}\n${key}`).digest('hex').slice(0, 16);
  return process.platform === 'win32' ? `\\\\.\\pipe\\stemleaf-${h}` : join(tmpdir(), `stemleaf-${h}.sock`);
}

/** Newline-delimited JSON over a socket: calls onMessage for every complete line. */
function lines(sock, onMessage) {
  let buf = '';
  sock.setEncoding('utf8');
  sock.on('data', (chunk) => {
    buf += chunk;
    for (let at = buf.indexOf('\n'); at >= 0; at = buf.indexOf('\n')) {
      const line = buf.slice(0, at); buf = buf.slice(at + 1);
      if (!line) continue;
      let msg = null; try { msg = JSON.parse(line); } catch { continue; }
      onMessage(msg);
    }
  });
}

function listen() {
  return new Promise((resolve, reject) => {
    const server = net.createServer((sock) => {
      S.peers.add(sock);
      sock.on('error', () => {});
      sock.on('close', () => { S.peers.delete(sock); if (!S.peers.size && S.onIdle) S.onIdle(); });
      lines(sock, async (msg) => {
        if (!msg || typeof msg.id !== 'number' || typeof msg.name !== 'string') return;
        if (msg.name === '__build') { try { sock.write(JSON.stringify({ id: msg.id, result: { build: S.build } }) + '\n'); } catch { /* the peer has gone */ } return; }
        let out;
        try { out = { id: msg.id, result: await S.run(msg.name, msg.args) }; } catch (e) { out = { id: msg.id, error: String((e && e.message) || e) }; }
        try { sock.write(JSON.stringify(out) + '\n'); } catch { /* the peer has gone */ }
      });
    });
    server.once('error', reject);
    server.listen(S.path, () => {
      server.removeListener('error', reject); server.on('error', () => {});
      if (process.platform !== 'win32') { try { chmodSync(S.path, 0o600); } catch { /* best effort */ } }
      server.unref(); // the pipe alone does not keep the process running
      resolve(server);
    });
  });
}

function connect() {
  return new Promise((resolve, reject) => {
    const sock = net.connect(S.path);
    sock.once('error', reject);
    sock.once('connect', () => { sock.removeListener('error', reject); resolve(sock); });
  });
}

function becomeSecondary(sock) {
  S.role = 'secondary'; S.sock = sock; S.primaryBuild = null;
  sock.on('error', () => {});
  lines(sock, (msg) => {
    const p = msg && S.pending.get(msg.id); if (!p) return;
    S.pending.delete(msg.id);
    if (msg.error !== undefined) p.reject(new Error(msg.error)); else p.resolve(msg.result);
  });
  sock.on('close', async () => {
    // The primary stopped: its tables went with it (autosave has the ones that held work). Take over with an empty store.
    S.sock = null;
    for (const p of S.pending.values()) p.reject(new Error('the Stemleaf copy that held the tables stopped; load the table again (restore_session lists autosaved tables)'));
    S.pending.clear();
    S.role = 'starting';
    try { await claim(); } catch { S.role = 'alone'; }
    S.log(`local share: the primary stopped; this copy is now ${S.role}`);
    if (S.onTakeover && S.role === 'primary') { try { S.onTakeover(); } catch { /* optional */ } }
  });
}

/** Become the primary if no copy holds the pipe, otherwise attach to the one that does. */
async function claim() {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try { becomeSecondary(await connect()); return; } catch { /* nobody is listening */ }
    try {
      if (process.platform !== 'win32' && existsSync(S.path)) { try { unlinkSync(S.path); } catch { /* another copy may have just taken it */ } }
      S.server = await listen(); S.role = 'primary'; return;
    } catch { await new Promise((r) => setTimeout(r, 60 + attempt * 80)); } // another copy took it between the two tries
  }
  S.role = 'alone';
}

/**
 * start({ key, log, run, onTakeover }) decides this copy's role. key separates stores (the autosave folder);
 * run(name, args) runs a tool here (used when this copy is the primary); onTakeover runs if a secondary becomes the primary.
 * Returns 'primary', 'secondary', 'alone' (the pipe could not be used: this copy keeps its own tables) or 'off'.
 */
export async function start(opts) {
  if (process.env.STEMLEAF_LOCAL_SHARE === '0') { S.role = 'off'; return S.role; }
  S.path = process.env.STEMLEAF_LOCAL_PIPE || pipePath(opts.key || ''); S.log = opts.log || (() => {}); S.run = opts.run; S.onTakeover = opts.onTakeover || null;
  S.build = opts.build || null;
  try { await claim(); } catch { S.role = 'alone'; }
  if (S.role === 'secondary') { try { const r = await forward('__build', {}); S.primaryBuild = (r && r.build) || null; } catch { S.primaryBuild = null; } if (S.primaryBuild !== S.build) S.log(`local share: the copy that holds the tables is build ${S.primaryBuild || 'unknown (older)'}, this one is ${S.build}`); }
  S.log(`local share: ${S.role}${S.role === 'primary' ? ' (this copy holds the tables)' : S.role === 'secondary' ? ' (tool calls go to the copy that holds the tables)' : ''}`);
  return S.role;
}

export const role = () => S.role;
export const isSecondary = () => S.role === 'secondary' && !!S.sock;
export const peerCount = () => S.peers.size;
/** The build id of the copy that holds the tables (null when it is too old to say). Only meaningful on a forwarding copy. */
export const primaryBuild = () => S.primaryBuild;
/** Called once when the last attached copy has gone (the primary may then stop if its own host has closed). */
export function whenIdle(fn) { S.onIdle = fn; }

/** Runs a tool on the primary and returns its result. */
export function forward(name, args) {
  return new Promise((resolve, reject) => {
    if (!S.sock) { reject(new Error('the Stemleaf copy that holds the tables is not reachable')); return; }
    const id = ++S.seq; S.pending.set(id, { resolve, reject });
    try { S.sock.write(JSON.stringify({ id, name, args: args ?? {} }) + '\n'); } catch (e) { S.pending.delete(id); reject(e); }
  });
}
