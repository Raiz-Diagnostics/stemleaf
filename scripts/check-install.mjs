// Checks what scripts/install-claude-desktop.sh (or .ps1) wrote: the Claude Desktop config has a "stemleaf" entry whose
// command and server file exist, and the server it names starts over stdio and answers an MCP initialize request with the
// version in server/version.json. It does not need Claude Desktop. The workflow runs it after the installer.
//   node scripts/check-install.mjs                 the config in this platform's usual place
//   node scripts/check-install.mjs <config.json>   a config file somewhere else
import { existsSync, readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const usual = process.platform === 'darwin' ? join(homedir(), 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json')
  : process.platform === 'win32' ? join(process.env.APPDATA || join(homedir(), 'AppData', 'Roaming'), 'Claude', 'claude_desktop_config.json')
    : join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'Claude', 'claude_desktop_config.json');
const cfgPath = process.argv[2] || usual;
let failures = 0;
const check = (label, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? '  (' + detail + ')' : ''}`); if (!ok) failures++; };

check('the Claude Desktop config exists', existsSync(cfgPath), cfgPath);
let entry = null;
try { entry = JSON.parse(readFileSync(cfgPath, 'utf8').replace(/^﻿/, '')).mcpServers?.stemleaf ?? null; } catch (e) { check('the config is valid JSON', false, e.message); }
check('the config has a stemleaf entry', !!entry);
if (entry) {
  const args = Array.isArray(entry.args) ? entry.args : [];
  check('its command exists', typeof entry.command === 'string' && existsSync(entry.command), String(entry.command));
  check('it starts server.mjs over stdio', args.length === 2 && /server\.mjs$/.test(args[0]) && existsSync(args[0]) && args[1] === '--stdio', args.join(' '));
  check('it names an Rscript that exists', !!entry.env?.RSCRIPT && existsSync(entry.env.RSCRIPT), String(entry.env?.RSCRIPT));

  // start the server exactly as Claude Desktop would and ask it who it is
  const want = JSON.parse(readFileSync(join(here, '..', 'server', 'version.json'), 'utf8')).version;
  const answer = await new Promise((resolve) => {
    let out = '', err = '', done = false;
    const finish = (v) => { if (done) return; done = true; clearTimeout(timer); try { child.kill(); } catch { /* already gone */ } resolve(v); };
    const child = spawn(entry.command, args, { env: { ...process.env, ...entry.env, STEMLEAF_NO_OPEN: '1', STEMLEAF_LOCAL_SHARE: '0', STEMLEAF_AUTOSAVE: '0' }, stdio: ['pipe', 'pipe', 'pipe'] });
    const timer = setTimeout(() => finish({ error: 'no answer in 60 s', err }), 60000);
    child.on('error', (e) => finish({ error: e.message, err }));
    child.on('exit', (code) => finish({ error: `the server stopped (exit ${code})`, err }));
    child.stderr.on('data', (d) => { err += d; });
    child.stdout.on('data', (d) => {
      out += d;
      for (const line of out.split('\n')) { if (!line.trim().startsWith('{')) continue; try { const m = JSON.parse(line); if (m.id === 1) finish({ result: m.result, error: m.error ? JSON.stringify(m.error) : null, err }); } catch { /* a partial line: wait for the rest */ } }
    });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'check-install', version: '0' } } }) + '\n');
  });
  const info = answer.result?.serverInfo;
  check('the installed server starts and answers over stdio', !!info && !answer.error, answer.error ? `${answer.error} ${String(answer.err || '').slice(-300)}` : `${info?.name} ${info?.version}`);
  check(`it reports version ${want}`, info?.version === want, String(info?.version));
}
console.log(failures === 0 ? '\nThe install checks passed.' : `\n${failures} install check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
