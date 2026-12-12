// Spec 08 T8.5: project in the path (AC8.5). Unit tests always; the two-project test needs HYPERION_TEST_DSN.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {deprecationHeaders, makeProjectCheck, scopeReviewUrl, scopeToolArgs, splitProjectPath} from '../server/projectPath.mjs';

test('split keeps the route and query, rejects odd ids', () => {
  assert.deepEqual(splitProjectPath('/p/NH753B/catalog'), {project: 'NH753B', rest: '/catalog'});
  assert.deepEqual(splitProjectPath('/p/A.1/review?finding_id=x'), {project: 'A.1', rest: '/review?finding_id=x'});
  for (const u of ['/catalog', '/p/NH753B', '/p/../catalog', '/p/.x/catalog', '/p/a%2Fb/catalog', `/p/${'a'.repeat(61)}/catalog`]) assert.equal(splitProjectPath(u), null, u);
});

test('only project routes are deprecated, with the successor link', () => {
  assert.deepEqual(deprecationHeaders('/health', 'NH753B'), {});
  assert.deepEqual(deprecationHeaders('/setup', 'NH753B'), {});
  const h = deprecationHeaders('/catalog?x=1', 'NH753B');
  assert.equal(h.deprecation, 'true');
  assert.equal(h.link, '</api/dpr/p/NH753B/catalog?x=1>; rel="successor-version"');
  assert.deepEqual(deprecationHeaders('/catalog', ''), {deprecation: 'true'});
});

test('project check caches hits, re-reads on a miss, null when the sidecar is down', async () => {
  let calls = 0, t = 0, list = ['A'];
  const check = makeProjectCheck(async () => (calls++, list ? {ok: true, result: {projects: list.map(id => ({id}))}} : {ok: false}), {ttlMs: 100, now: () => t});
  assert.equal(await check('A'), true); assert.equal(await check('A'), true); assert.equal(calls, 1);
  list = ['A', 'B'];
  assert.equal(await check('B'), true); assert.equal(calls, 2);      // a new project is seen at once
  assert.equal(await check('Z'), false);
  t = 1000; list = null;
  assert.equal(await check('A'), null);                              // expired + sidecar down: no guess
});

test('scoped tools and review cannot be pointed at another project', () => {
  const s = {project: 'A', scoped: true}, legacy = {project: 'A', scoped: false};
  assert.deepEqual(scopeToolArgs('dpr_findings', {project: 'B'}, s), {project: 'A'});
  assert.deepEqual(scopeToolArgs('dpr_evidence_search', {query: 'q', project: 'B'}, s), {query: 'q', project: 'A'});
  assert.deepEqual(scopeToolArgs('dpr_standards_search', {query: 'q', edition: 'E'}, s), {query: 'q', edition: 'E'});
  assert.deepEqual(scopeToolArgs('dpr_findings', {project: 'B'}, legacy), {project: 'B'});
  assert.deepEqual(scopeReviewUrl('/review', s), ['/review?project=A', null]);
  assert.deepEqual(scopeReviewUrl('/review?project=A', s), ['/review?project=A', null]);
  assert.equal(scopeReviewUrl('/review?project=B', s)[1], 'project in the query does not match the path');
  assert.deepEqual(scopeReviewUrl('/review?project=B', legacy), ['/review?project=B', null]);
  assert.deepEqual(scopeReviewUrl('/review?finding_id=f1', s), ['/review?finding_id=f1&project=A', null]);  // follow-up: id lookups are project-checked
});

const DSN = process.env.HYPERION_TEST_DSN, SIDE = process.env.T85_SIDECAR_DIR;
test('AC8.5 two seeded projects: each path reads only its own data', {skip: !(DSN && SIDE) && 'needs HYPERION_TEST_DSN + T85_SIDECAR_DIR'}, async () => {
  const root = mkdtempSync(join(tmpdir(), 't85-'));
  const py = process.env.HYPERION_PYTHON || 'python3';
  const ids = JSON.parse(execFileSync(py, ['-c', `
import json, uuid, pymupdf, sys
from pathlib import Path
from hyperion_extract import db, project_setup, registry
c = db.connect(); db.migrate(c)
out = []
for tag in ("A", "B"):
    pid = "T85" + tag + uuid.uuid4().hex[:6].upper()
    project_setup.create(c, {"id": pid, "name": "t85 " + tag, "nh": "NH-985" + tag, "state": "Gujarat"}); c.commit()
    p = Path(sys.argv[1]) / f"{pid}.pdf"; d = pymupdf.open(); d.new_page().insert_text((72, 72), "synthetic " + pid); d.save(p)
    registry.register_document(c, pid, p, "main_report")
    out.append(pid)
print(json.dumps(out))`, root], {cwd: SIDE, env: {...process.env, HYPERION_DSN: DSN}}).toString().trim().split('\n').pop());
  process.env.HYPERION_DSN = DSN;
  process.env.HYPERION_PROJECT = ids[0];
  const {createApi, stopWorkers} = await import('../server/dpr-bridge.mjs');
  const {makeServer} = await import('../server/main.mjs');
  const s = makeServer({dist: root, api: createApi({cwd: SIDE})});
  await new Promise(r => s.listen(0, '127.0.0.1', r));
  const b = `http://127.0.0.1:${s.address().port}/api/dpr`;
  try {
    const docs = async p => (await (await fetch(`${b}/p/${p}/catalog`)).json()).result.documents.map(d => d.filename);
    const [a, bb] = await Promise.all([docs(ids[0]), docs(ids[1])]);
    assert.deepEqual(a, [`${ids[0]}.pdf`]);
    assert.deepEqual(bb, [`${ids[1]}.pdf`]);
    let r = await fetch(`${b}/p/T85NOPE/catalog`); assert.equal(r.status, 404); assert.equal((await r.json()).error, 'unknown project');
    r = await fetch(`${b}/p/${ids[1]}/tool`, {method: 'POST', headers: {'content-type': 'application/json', 'x-saarthi-client': 'workbench'},
      body: JSON.stringify({name: 'dpr_findings', args: {project: ids[0]}})});
    assert.equal((await r.json()).result.project, ids[1]);           // the path wins over the body
    r = await fetch(`${b}/catalog`);                                  // old route: still works, deprecated
    assert.equal(r.headers.get('deprecation'), 'true');
    assert.deepEqual((await r.json()).result.documents.map(d => d.filename), [`${ids[0]}.pdf`]);
    assert.equal((await fetch(`${b}/health`)).headers.get('deprecation'), null);
  } finally { s.close(); stopWorkers(); }
});
