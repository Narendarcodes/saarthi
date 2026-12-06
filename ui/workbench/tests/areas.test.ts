// node --experimental-strip-types --test tests/areas.test.ts  (synthetic data only)
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buildChecks, categoryOf, readiness, resultOf, tally} from '../src/review/areas.ts';

test('categoryOf is a fixed prefix mapping', () => {
  assert.equal(categoryOf('T2P-01'), 'traffic-pavement');
  assert.equal(categoryOf('TCS-08'), 'cross-sections');
  assert.equal(categoryOf('TCS-C6'), 'corridor');
  assert.equal(categoryOf('XYZ-1'), 'other');
});

test('states map to plain results', () => {
  assert.deepEqual(['FAIL', 'REVIEW', 'PASS', 'NOT_EVALUATED'].map(resultOf), ['Failed', 'Needs review', 'Passed', "Couldn't confirm"]);
});

test('corridor checks join the list; repeated TCS-C ids get distinct keys; readiness blocked while any review is open', () => {
  const corridor = {schema: 'hyperion.corridor.v1', project: 'SYN', doc: 'Syn.pdf', doc_sha256: 'x', start_km: 0, end_km: 10, tracks: [], points: [], counts: {},
    checks: [
      {id: 'TCS-C6', state: 'REVIEW', severity: 'warning', title: 'Rigid stretch disagrees', message: 'm', km_from: 4.25, km_to: 5.56, sources: [{doc: 'Syn.pdf', page: 26}, {doc: 'Syn.pdf', page: 18}]},
      {id: 'TCS-C6', state: 'PASS', severity: 'info', title: 'Rigid stretch matches', message: 'm', km_from: 1.62, km_to: 2.8, sources: [{doc: 'Syn.pdf', page: 26}]},
      {id: 'TCS-C5', state: 'PASS', severity: 'info', title: 'Lengths', message: 'm', km_from: 0, km_to: 10, sources: [{doc: 'Syn.pdf', page: 2}]},
    ]} as never;
  const checks = buildChecks(null, corridor);
  assert.equal(new Set(checks.map(c => c.key)).size, 3);
  assert.equal(checks[0].values[0].label, 'Stretch 4+250 to 5+560');
  assert.equal(checks[0].values[1].source.page, 18);
  assert.ok(checks.every(c => c.area === 'corridor' && c.proposed));
  assert.deepEqual(tally(checks), {Failed: 0, 'Needs review': 1, "Couldn't confirm": 0, Passed: 2});
  assert.deepEqual(readiness(checks), {pct: 67, blocked: true});
});

test('A29: engine state words map to the right result', async () => {
  const {resultOf} = await import('../src/review/areas.ts');
  assert.equal(resultOf('Failed'), 'Failed');
  assert.equal(resultOf('Review required'), 'Needs review');
  assert.equal(resultOf('Passed'), 'Passed');
  assert.equal(resultOf('Insufficient evidence'), "Couldn't confirm");
});
