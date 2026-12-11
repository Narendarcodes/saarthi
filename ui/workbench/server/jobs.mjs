// Spec 08 T8.4: background jobs. Routes (after /api/dpr):
//   POST /p/:project/jobs {kind, args}   -> 202 {ok, result: {job}}   (409 when one is already running)
//   GET  /p/:project/jobs/:id            -> 200 {ok, result: {job}}   (404 for another project's job)
//   POST /p/:project/jobs/:id/cancel     -> 202; the runner stops between documents, SIGTERM after killAfterMs
// The job row lives in core.jobs (sidecar tools dpr_job_*); the work runs in its own process
// (python -m hyperion_extract.jobs <id>), so it survives a page reload. created_by = the signed-in user.
import {spawn} from 'node:child_process';

const ROUTE = /^\/p\/([A-Za-z0-9][A-Za-z0-9_.-]{0,59})\/jobs(?:\/([0-9a-f-]{36})(\/cancel)?)?$/;
export const isJobsUrl = url => ROUTE.test(String(url || '').split('?')[0]);

export function spawnPythonRunner(cwd) {
  return id => spawn(process.env.HYPERION_PYTHON || 'python3', ['-m', 'hyperion_extract.jobs', id],
    {cwd, stdio: ['ignore', 'ignore', 'inherit'], windowsHide: true});
}

export function makeJobs({run, spawnRunner, killAfterMs = 4000}) {
  const kids = new Map();
  async function handle(method, url, body, user) {
    const m = ROUTE.exec(String(url || '').split('?')[0]);
    if (!m) return [404, {ok: false, error: 'not found'}];
    const [, project, id, cancel] = m;
    if (!id && method === 'POST') {
      let b; try { b = JSON.parse(body || '{}'); } catch { return [400, {ok: false, error: 'bad json'}]; }
      const env = await run('dpr_job_create', {project, kind: String(b?.kind ?? '').slice(0, 40),
        args: b?.args && typeof b.args === 'object' && !Array.isArray(b.args) ? b.args : {}, created_by: user});
      if (!env?.ok) return [/already running/.test(env?.error ?? '') ? 409 : /unknown project/.test(env?.error ?? '') ? 404 : 400, env];
      const jid = String(env.result.job.id);
      const c = spawnRunner(jid);
      kids.set(jid, c);
      c.on('exit', () => kids.delete(jid));
      c.on('error', () => kids.delete(jid));
      return [202, env];
    }
    if (id && !cancel && method === 'GET') { const env = await run('dpr_job_get', {project, id}); return [env?.ok ? 200 : 404, env]; }
    if (id && cancel && method === 'POST') {
      const env = await run('dpr_job_cancel', {project, id});
      if (!env?.ok) return [404, env];
      const c = kids.get(id);
      if (c) { const t = setTimeout(() => { if (kids.get(id) === c) c.kill('SIGTERM'); }, killAfterMs); t.unref?.(); }
      return [202, env];
    }
    return [405, {ok: false, error: 'method not allowed'}];
  }
  return {handle, stop: () => { for (const c of kids.values()) c.kill('SIGTERM'); kids.clear(); }, get running() { return kids.size; }};
}
