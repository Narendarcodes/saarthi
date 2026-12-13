// node --test tests/boq-bridge.test.mjs  (Spec 14 G4: GET /boq + POST /boq-run glue; fake sidecar, no NHAI data)
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {BOQ_CELL_TIMEOUT_MS, BOQ_RUN_TIMEOUT_MS, configuredWorkbook, handleBoq, registerBoqWorkbook} from '../server/boq.mjs';

const fake = (out = {}) => {
  const calls = [];
  const run = async (name, args, timeout) => { calls.push({name, args, timeout}); return out[name] ?? {ok: true, tool: name, result: {name}}; };
  return {calls, run};
};

test('other routes are not BOQ routes', () => {
  assert.equal(handleBoq('GET', '/snapshot', 'P', fake().run), null);
  assert.equal(handleBoq('GET', '/boqx', 'P', fake().run), null);
});

test('GET /boq reads dpr_boq_findings + dpr_boq_items (read-only) for the bridge project', async () => {
  const f = fake();
  const [code, body] = await handleBoq('GET', '/boq', 'P', f.run);
  assert.equal(code, 200);
  assert.deepEqual(f.calls.map(c => c.name), ['dpr_boq_findings', 'dpr_boq_items']);
  assert.deepEqual(f.calls[1].args, {project: 'P', limit: 500});
  assert.deepEqual(body, {ok: true, findings: {name: 'dpr_boq_findings'}, items: {name: 'dpr_boq_items'}});
  const bad = fake({dpr_boq_items: {ok: false, error: 'x'}});
  assert.equal((await handleBoq('GET', '/boq', 'P', bad.run))[0], 502);
  assert.equal((await handleBoq('POST', '/boq', 'P', f.run))[0], 405);
  assert.equal((await handleBoq('GET', '/boq', '', f.run))[0], 404);
});

test('POST /boq-run re-runs dpr_boq_check on the configured workbook with the long timeout', async () => {
  const f = fake({dpr_boq_check: {ok: true, result: {run_at: 't', engine2: {agree: true}, checks: []}}});
  const [code, body] = await handleBoq('POST', '/boq-run', 'P', f.run, {HYPERION_BOQ_WORKBOOK: '/w/book.xlsx'});
  assert.equal(code, 200);
  assert.deepEqual(body, {ok: true, run_at: 't', engine2: {agree: true}});
  assert.deepEqual(f.calls, [{name: 'dpr_boq_check', args: {project: 'P', path: '/w/book.xlsx'}, timeout: BOQ_RUN_TIMEOUT_MS}]);
});

test('POST /boq-run without a configured path reads the catalogue workbook; none anywhere = 409; GET is refused; failures surface', async () => {
  const f = fake();
  assert.equal((await handleBoq('POST', '/boq-run', 'P', f.run, {}))[0], 200);
  assert.deepEqual(f.calls.map(c => c.args), [{project: 'P'}]);  // the sidecar resolves the workbook through the catalogue
  const none = fake({dpr_boq_check: {ok: false, error: 'no cost workbook: none registered in this project\'s documents and no path given'}});
  assert.equal((await handleBoq('POST', '/boq-run', 'P', none.run, {}))[0], 409);
  const g = fake();
  assert.equal((await handleBoq('GET', '/boq-run', 'P', g.run, {HYPERION_BOQ_WORKBOOK: '/w'}))[0], 405);
  assert.equal(g.calls.length, 0);
  const bad = fake({dpr_boq_check: {ok: false, error: 'not a file'}});
  assert.deepEqual(await handleBoq('POST', '/boq-run', 'P', bad.run, {HYPERION_BOQ_WORKBOOK: '/w'}), [502, {ok: false, error: 'not a file'}]);
});

test('G2 GET /boq-cell renders the cited cell through dpr_boq_cell; the picture path never reaches the page', async () => {
  const cell = {ref: "'Abs-X'!G12", sheet: 'Abs-X', range: 'A8:H16', cited: 'G12', png: '/boq/render/x/page-0001.png', width: 100, height: 50, outline: {x: 1, y: 2, width: 3, height: 4}};
  const f = fake({dpr_boq_cell: {ok: true, result: cell}});
  const env = {HYPERION_BOQ_WORKBOOK: '/w/book.xlsx'};
  const [code, body] = await handleBoq('GET', `/boq-cell?ref=${encodeURIComponent("'Abs-X'!G12")}`, 'P', f.run, env);
  assert.equal(code, 200);
  assert.equal('png' in body, false);
  assert.equal(body.image, "/api/dpr/boq-cell.png?ref='Abs-X'!G12".replace("'Abs-X'!G12", encodeURIComponent("'Abs-X'!G12")));
  assert.deepEqual(f.calls[0], {name: 'dpr_boq_cell', args: {project: 'P', path: '/w/book.xlsx', ref: "'Abs-X'!G12"}, timeout: BOQ_CELL_TIMEOUT_MS});
  assert.deepEqual(await handleBoq('GET', `/boq-cell.png?ref=x`, 'P', f.run, env), [200, {ok: true, file: '/boq/render/x/page-0001.png'}, 'image/png']);
  assert.equal((await handleBoq('GET', '/boq-cell', 'P', f.run, env))[0], 400);
  const none = fake({dpr_boq_cell: {ok: false, error: 'no cost workbook: none registered'}});
  assert.equal((await handleBoq('GET', '/boq-cell?ref=x', 'P', none.run, {}))[0], 409);
  assert.deepEqual(none.calls[0].args, {project: 'P', ref: 'x'});
  assert.equal((await handleBoq('POST', '/boq-cell?ref=x', 'P', f.run, env))[0], 405);
});

test('owner 13 Dec 2026: the configured workbook is registered as a catalogue document for its own project only', async () => {
  const env = {HYPERION_BOQ_WORKBOOK: ' /w/book.xlsx ', HYPERION_PROJECT: 'NH753B'};
  assert.equal(configuredWorkbook('NH753B', env), '/w/book.xlsx');
  assert.equal(configuredWorkbook('OTHER', env), '');  // another project never gets NH753B's workbook
  assert.equal(configuredWorkbook('OTHER', {...env, HYPERION_BOQ_PROJECT: 'OTHER'}), '/w/book.xlsx');
  assert.equal(configuredWorkbook('NH753B', {}), '');
  const f = fake({dpr_boq_register: {ok: true, result: {new: false, document: {id: 'x'}}}});
  assert.deepEqual(await registerBoqWorkbook('NH753B', f.run, env), {ok: true, result: {new: false, document: {id: 'x'}}});
  assert.deepEqual(f.calls, [{name: 'dpr_boq_register', args: {project: 'NH753B', path: '/w/book.xlsx'}, timeout: undefined}]);
  const g = fake();
  assert.equal(await registerBoqWorkbook('OTHER', g.run, env), null);
  assert.equal(await registerBoqWorkbook('NH753B', g.run, {}), null);
  assert.equal(g.calls.length, 0);
  // another project's run/cell calls carry no path: the sidecar reads that project's own catalogue
  await handleBoq('POST', '/boq-run', 'OTHER', g.run, env);
  assert.deepEqual(g.calls[0].args, {project: 'OTHER'});
});
