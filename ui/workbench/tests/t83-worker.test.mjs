// node --test tests/t83-worker.test.mjs  (Spec 08 T8.3: worker client; AC8.3 crash -> error envelope, then auto-restart)
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {makeToolWorker} from '../server/toolWorker.mjs';
import {HEAVY_TOOLS, ASK_TOOLS, toolLane, toolTimeoutMs, DEFAULT_TOOL_TIMEOUT_MS} from '../server/dpr-bridge.mjs';

// A stand-in tool server: same line protocol; "slow" never answers, "die" exits mid-request.
const FAKE = `
import json, sys, os
print(json.dumps({"id": 0, "ok": True, "ready": True}), flush=True)
for line in sys.stdin:
    r = json.loads(line)
    if r["name"] == "die": os._exit(3)
    if r["name"] == "slow": continue
    print(json.dumps({"id": r["id"], "ok": True, "tool": r["name"], "result": {"pid": os.getpid(), "args": r["args"]}}), flush=True)
`;
const mk = o => makeToolWorker({cmd: 'python3', args: ['-c', FAKE], backoffMs: [50], ...o});

test('answers concurrent calls on one process, matched by id', async () => {
  const w = mk();
  try {
    const rs = await Promise.all([1, 2, 3].map(n => w.call('dpr_x', {n})));
    assert.deepEqual(rs.map(r => r.result.args.n), [1, 2, 3]);
    assert.equal(new Set(rs.map(r => r.result.pid)).size, 1);
    assert.deepEqual(Object.keys(rs[0]).sort(), ['ok', 'result', 'tool']);
  } finally { w.stop(); }
});

test('AC8.3 a crash mid-request returns an error envelope within 2 s and the next call succeeds', async () => {
  const w = mk();
  try {
    const first = (await w.call('dpr_x')).result.pid;
    const t0 = Date.now();
    const r = await w.call('die');
    assert.equal(r.ok, false); assert.match(r.error, /stopped/);
    assert.ok(Date.now() - t0 < 2000);
    await new Promise(res => setTimeout(res, 80));
    const again = await w.call('dpr_x');
    assert.equal(again.ok, true); assert.notEqual(again.result.pid, first);
  } finally { w.stop(); }
});

test('a stuck call times out with an envelope and the worker restarts', async () => {
  const w = mk({timeoutMs: 200});
  try {
    const r = await w.call('slow');
    assert.equal(r.ok, false); assert.match(r.error, /timed out/);
    await new Promise(res => setTimeout(res, 120));
    assert.equal((await w.call('dpr_x')).ok, true);
  } finally { w.stop(); }
});

test('bridge uses the worker by default and the old per-call process when SAARTHI_WORKER=0', () => {
  const src = readFileSync(new URL('../server/dpr-bridge.mjs', import.meta.url), 'utf8');
  assert.match(src, /process\.env\.SAARTHI_WORKER !== '0'/);
  assert.match(src, /makeToolWorker\(\{cwd\}\)/);
});

test('T8.3b /snapshot uses the tool server export, and Ask cannot call it', async () => {
  const src = readFileSync(new URL('../server/dpr-bridge.mjs', import.meta.url), 'utf8');
  assert.match(src, /call\('__export_workbench', \{project\}, \{timeoutMs: toolTimeoutMs\('__export_workbench'\)\}\)/);
  const {ASK_TOOLS} = await import('../server/dpr-bridge.mjs');
  assert.ok(!ASK_TOOLS.some(t => t.startsWith('__')));
});

// #24 review: heavy tools get their own lane and per-tool timeouts.
test('#24 a per-call timeout overrides the worker default', async () => {
  const w = mk({timeoutMs: 10_000});
  try {
    const t0 = Date.now();
    const r = await w.call('slow', {}, {timeoutMs: 150});
    assert.equal(r.ok, false); assert.match(r.error, /timed out/);
    assert.ok(Date.now() - t0 < 2000);
  } finally { w.stop(); }
});

test('#24 a stuck heavy call on its own worker does not hold up a fast one', async () => {
  const heavy = mk(), fast = mk();
  try {
    const stuck = heavy.call('slow', {}, {timeoutMs: 3000});
    const t0 = Date.now();
    const r = await fast.call('dpr_x', {n: 1});
    assert.equal(r.ok, true); assert.ok(Date.now() - t0 < 1500);
    assert.equal((await stuck).ok, false);
  } finally { heavy.stop(); fast.stop(); }
});

test('#24 embedding search and the snapshot export run on the heavy lane; lookups stay fast', () => {
  for (const n of ['dpr_standards_search', 'dpr_evidence_search', '__export_workbench']) assert.equal(toolLane(n), 'heavy');
  for (const n of ['dpr_findings', 'dpr_facts', 'dpr_catalog', 'dpr_ask_log']) assert.equal(toolLane(n), 'fast');
  assert.ok(ASK_TOOLS.filter(n => HEAVY_TOOLS.has(n)).length === 2);
  assert.ok(toolTimeoutMs('dpr_findings') < toolTimeoutMs('dpr_evidence_search'));
  assert.ok(toolTimeoutMs('dpr_evidence_search') < toolTimeoutMs('__export_workbench'));
  assert.equal(toolTimeoutMs('dpr_unknown_tool'), DEFAULT_TOOL_TIMEOUT_MS);
});
