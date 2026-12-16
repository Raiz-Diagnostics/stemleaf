// R runner: one Rscript process per analysis call, JSON on stdin, JSON on stdout. The table goes to R on stdin, not through a file
// (the one exception is lib/import.mjs, which reads SAS, SPSS and Stata files through a temporary CSV).
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(here, '..', 'r', 'analysis.R');
const WINDOWS_DEFAULTS = ['C:\\Program Files\\R\\R-4.5.2\\bin\\Rscript.exe', 'C:\\Program Files\\R\\R-4.5.1\\bin\\Rscript.exe'];

export function rscriptPath() {
  if (process.env.RSCRIPT) return process.env.RSCRIPT;
  if (process.platform === 'win32') for (const p of WINDOWS_DEFAULTS) if (existsSync(p)) return p;
  return 'Rscript';
}

// At most this many Rscript processes at once (each is a process with its own memory); further calls wait in a
// bounded queue and are refused beyond it, so a burst of requests cannot exhaust the machine.
const MAX_R = Math.max(1, Number(process.env.STEMLEAF_R_CONCURRENCY) || 4);
const MAX_R_QUEUE = Math.max(0, Number(process.env.STEMLEAF_R_QUEUE) || 64);
let running = 0; const waiting = [];
function acquire() {
  if (running < MAX_R) { running += 1; return Promise.resolve(); }
  if (waiting.length >= MAX_R_QUEUE) return Promise.reject(new Error('the server is busy (too many analyses waiting); try again in a moment'));
  return new Promise((resolve) => waiting.push(resolve));
}
function release() { const next = waiting.shift(); if (next) next(); else running -= 1; }
export function rLoad() { return { running, waiting: waiting.length, max: MAX_R }; }
// In production the caller gets a short message; the R output goes to the server log only.
const QUIET = process.env.NODE_ENV === 'production';
const detail = (text) => (QUIET ? '' : `: ${text}`);

/** Run one analysis. Resolves to the parsed JSON result; an R-side error comes back as { error }. */
export async function runR(op, columns, args = {}, opts = {}) {
  await acquire();
  try { return await runROnce(op, columns, args, opts); } finally { release(); }
}

// What R printed, minus the start-up warning that every run carries when a package was built under a newer R patch release
// (it comes first and would hide the real message), keeping the end of the text, where the error is.
const stderrText = (stderr) => (stderr ?? '').toString().replace(/Warning messages?:\s*\n?\s*package '[^']+' was built under R version [0-9.]+\s*/g, '').trim();
function failure(op, err, stderr, timeoutMs) {
  const timedOut = err && (err.killed || err.signal) && !stderrText(stderr).includes('Error');
  const text = timedOut ? `the analysis did not finish within ${Math.round(timeoutMs / 1000)} s and was stopped` : (stderrText(stderr) || err.message).slice(-500);
  return { text, log: timedOut ? text : (stderrText(stderr) || err.message).slice(-2000) };
}
function runROnce(op, columns, args = {}, { timeoutMs = 60_000 } = {}) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const child = execFile(rscriptPath(), [SCRIPT], { maxBuffer: 256 * 1024 * 1024, timeout: timeoutMs, windowsHide: true },
      (err, stdout, stderr) => {
        if (err && !stdout) { const f = failure(op, err, stderr, timeoutMs); if (QUIET) console.error(`Rscript failed (${op}): ${f.log}`); return reject(new Error(`Rscript failed (${op})${detail(f.text)}`)); }
        try {
          const res = JSON.parse(stdout.toString());
          res._ms = Date.now() - started;
          resolve(res);
        } catch {
          if (QUIET) console.error(`R returned non-JSON (${op}): ${stdout.toString().slice(0, 500)} ${stderr?.toString().slice(0, 1000) ?? ''}`);
          reject(new Error(`R returned non-JSON (${op})${detail(`${stdout.toString().slice(0, 200)} ${stderr?.toString().slice(0, 200) ?? ''}`)}`));
        }
      });
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify({ op, columns, args }));
  });
}

export async function rVersion() {
  return new Promise((resolve) => {
    execFile(rscriptPath(), ['--version'], { windowsHide: true }, (err, stdout, stderr) => resolve(err ? null : (stdout || stderr).toString().trim().split('\n')[0]));
  });
}
