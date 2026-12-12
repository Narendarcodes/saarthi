// Spec 08 T8.3: Node client for the long-lived Python tool server (hyperion_extract.toolserver).
// One process per sidecar dir; requests are matched to answers by id. If the process dies, pending calls get an
// {ok:false} envelope at once (the API answers 502) and the next call restarts it after a backoff of 1/2/5/10 s.
// A call that takes longer than its timeout gets an error envelope and the stuck process is restarted.
// call(name, args, {timeoutMs}) overrides the worker default for one call (per-tool timeouts, #24 review).
import {spawn} from 'node:child_process';

const BACKOFF_MS = [1000, 2000, 5000, 10000];

export function makeToolWorker({cwd, cmd = process.env.HYPERION_PYTHON || 'python3', args = ['-m', 'hyperion_extract.toolserver'],
  timeoutMs = 120_000, backoffMs = BACKOFF_MS, now = Date.now} = {}) {
  let child = null, buf = '', seq = 0, failures = 0, nextStart = 0;
  const pending = new Map();
  const failAll = msg => { for (const [, p] of pending) { clearTimeout(p.t); p.resolve({ok: false, tool: p.name, error: msg}); } pending.clear(); };
  function start() {
    const c = spawn(cmd, args, {cwd, stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true});
    child = c; buf = '';
    c.stdout.setEncoding('utf8');
    c.stdout.on('data', d => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1);
        let m; try { m = JSON.parse(line); } catch { continue; }
        if (m?.ready) { failures = 0; continue; }
        const p = pending.get(m?.id);
        if (!p) continue;
        pending.delete(m.id); clearTimeout(p.t);
        const {id: _id, ...env} = m;
        p.resolve(env);
      }
    });
    const gone = why => {
      if (child !== c) return;
      child = null;
      nextStart = now() + backoffMs[Math.min(failures, backoffMs.length - 1)];
      failures++;
      failAll(`sidecar worker stopped (${why}); retrying`);
    };
    c.on('exit', (code, sig) => gone(sig || `exit ${code}`));
    c.on('error', e => gone(e.message));
    c.stdin.on('error', () => {});
  }
  function call(name, toolArgs = {}, {timeoutMs: ms = timeoutMs} = {}) {
    if (!child) {
      if (now() < nextStart) return Promise.resolve({ok: false, tool: name, error: 'sidecar worker restarting; try again shortly'});
      start();
    }
    const id = ++seq;
    return new Promise(resolve => {
      const t = setTimeout(() => {
        pending.delete(id);
        resolve({ok: false, tool: name, error: `sidecar timed out after ${Math.round(ms / 1000)} s`});
        child?.kill('SIGKILL');
      }, ms);
      pending.set(id, {resolve, t, name});
      child.stdin.write(JSON.stringify({id, name, args: toolArgs}) + '\n');
    });
  }
  const stop = () => { const c = child; child = null; failAll('sidecar worker stopped'); c?.kill(); };
  return {call, stop, get pid() { return child?.pid ?? null; }};
}
