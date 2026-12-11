// Spec 08 T8.4: job routes (no DB: the sidecar tools and the runner process are faked).
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {isJobsUrl, makeJobs} from '../server/jobs.mjs';

const ID = '0f8fad5b-d9cb-469f-a165-70867728950e';
function fixture(over = {}) {
  const calls = [], kids = [];
  const run = async (name, args) => {
    calls.push([name, args]);
    if (over[name]) return over[name](args);
    return {ok: true, tool: name, result: {job: {id: ID, project_id: args.project, state: 'queued', progress: 0}}};
  };
  const spawnRunner = id => { const c = new EventEmitter(); c.id = id; c.killed = []; c.kill = s => c.killed.push(s); kids.push(c); return c; };
  return {calls, kids, jobs: makeJobs({run, spawnRunner, killAfterMs: 20})};
}

test('routes are project-scoped and only match the job paths', () => {
  assert.ok(isJobsUrl('/p/NH753B/jobs') && isJobsUrl(`/p/NH753B/jobs/${ID}`) && isJobsUrl(`/p/NH753B/jobs/${ID}/cancel`));
  for (const u of ['/jobs', '/p/../jobs', '/p/a b/jobs', `/p/X/jobs/${ID}/delete`, '/p/X/jobs/not-a-uuid-at-all']) assert.equal(isJobsUrl(u), false, u);
});

test('create starts one runner and records the signed-in user', async () => {
  const {calls, kids, jobs} = fixture();
  const [code, body] = await jobs.handle('POST', '/p/NH753B/jobs', JSON.stringify({kind: 'setup_import', args: {folder: '/in'}}), 'Asha Rao');
  assert.equal(code, 202);
  assert.equal(body.result.job.id, ID);
  assert.deepEqual(calls[0], ['dpr_job_create', {project: 'NH753B', kind: 'setup_import', args: {folder: '/in'}, created_by: 'Asha Rao'}]);
  assert.equal(kids.length, 1); assert.equal(kids[0].id, ID); assert.equal(jobs.running, 1);
  kids[0].emit('exit', 0);
  assert.equal(jobs.running, 0);
});

test('errors map to 400/404/409 and start no runner', async () => {
  const {kids, jobs} = fixture({dpr_job_create: a => ({ok: false, error: a.kind === 'x' ? "unknown job kind 'x'" : a.project === 'NOPE' ? 'unknown project' : 'a setup_import job is already running for this project'})});
  assert.equal((await jobs.handle('POST', '/p/A/jobs', '{bad', 'u'))[0], 400);
  assert.equal((await jobs.handle('POST', '/p/A/jobs', '{"kind":"x"}', 'u'))[0], 400);
  assert.equal((await jobs.handle('POST', '/p/NOPE/jobs', '{"kind":"setup_import"}', 'u'))[0], 404);
  assert.equal((await jobs.handle('POST', '/p/A/jobs', '{"kind":"setup_import"}', 'u'))[0], 409);
  assert.equal((await jobs.handle('DELETE', `/p/A/jobs/${ID}`, '', 'u'))[0], 405);
  assert.equal(kids.length, 0);
});

test('get passes the project so another project\'s job is a 404', async () => {
  const {calls, jobs} = fixture({dpr_job_get: a => (a.project === 'B' ? {ok: false, error: 'unknown job'} : {ok: true, result: {job: {id: ID, state: 'running', progress: 40}}})});
  assert.equal((await jobs.handle('GET', `/p/A/jobs/${ID}`, '', 'u'))[1].result.job.progress, 40);
  assert.equal((await jobs.handle('GET', `/p/B/jobs/${ID}`, '', 'u'))[0], 404);
  assert.deepEqual(calls[1], ['dpr_job_get', {project: 'B', id: ID}]);
});

test('cancel flags the job, then SIGTERMs a runner that has not stopped', async () => {
  const {kids, jobs} = fixture();
  await jobs.handle('POST', '/p/A/jobs', '{"kind":"setup_import"}', 'u');
  assert.equal((await jobs.handle('POST', `/p/A/jobs/${ID}/cancel`, '', 'u'))[0], 202);
  assert.deepEqual(kids[0].killed, []);
  await new Promise(r => setTimeout(r, 40));
  assert.deepEqual(kids[0].killed, ['SIGTERM']);
  // A runner that already exited is never signalled.
  const f2 = fixture();
  await f2.jobs.handle('POST', '/p/A/jobs', '{"kind":"setup_import"}', 'u');
  await f2.jobs.handle('POST', `/p/A/jobs/${ID}/cancel`, '', 'u');
  f2.kids[0].emit('exit', 0);
  await new Promise(r => setTimeout(r, 40));
  assert.deepEqual(f2.kids[0].killed, []);
});
