// node --experimental-strip-types --test tests/reviewRun.test.ts  (synthetic snapshot)
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {recordedRun} from '../src/review/reviewRun.ts';

const ev = (document: string) => ({document, revision: 'R0', pdf_page_index: 0, label: 'x', raw_value: '1', unit: null});
const f = (rule_id: string, state: string, doc = 'A.pdf') => ({id: rule_id + state + Math.random(), rule_id, state, title: rule_id + ' title', message: '', evidence: [ev(doc)]});

test('steps in family order with real counts that add up to the summary', () => {
  const s = {schema: 'hyperion.workbench.v1', project: 'SYN', sample: false,
    summary: {findings: 5, by_state: {Failed: 2, Passed: 3}, lineage_violations: 0},
    extraction: {runs: [{engine: 'benchmark-review', mode: 'replay', n: 9, status: 'ok'}]},
    findings: [f('XDOC-01', 'Failed'), f('TCS-C7', 'Failed', 'B.pdf'), f('TCS-02', 'Passed'), f('T2P-10', 'Passed'), f('T2P-2', 'Passed')]} as never;
  const r = recordedRun(s);
  assert.deepEqual(r.steps.map(x => x.id), ['T2P-2', 'T2P-10', 'TCS-02', 'TCS-C7', 'XDOC-01']);
  assert.equal(r.total, 5); assert.equal(r.adds, true);
  assert.deepEqual(r.extraction, [{engine: 'benchmark-review', mode: 'replay', n: 9, status: 'ok'}]);
});

test('synthetic snapshot fixture still sums', () => {
  const s = JSON.parse(readFileSync(new URL('./synthetic-snapshot.json', import.meta.url), 'utf8'));
  const r = recordedRun(s);
  assert.equal(r.total, s.findings.length);
});
