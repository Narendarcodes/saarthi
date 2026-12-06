// node --experimental-strip-types --test tests/projectHome.test.ts  (synthetic data only)
import {test} from 'node:test';
import assert from 'node:assert/strict';
import type {Check} from '../src/review/areas.ts';
import {categoryOf, resultOf} from '../src/review/areas.ts';
import {ROWS} from '../src/review/coverage.ts';
import {buildProjectHome, documentsReceived, findVdfSwap, observationLine, observations} from '../src/review/projectHome.ts';

let n = 0;
const TRAFFIC = 'Syn Traffic Survey Report.pdf (R0)', PAVE = 'Syn - Pavement Design Report.pdf (R0)', TCS = 'TCS Schedule SYN.pdf (R0)', SCHA = 'Schedule A (SYN).pdf (R0)';
function chk(ruleId: string, state: string, vals: [string, string, string][], proposed = false, title = ruleId): Check {
  return {key: `k${n++}`, ruleId, title, message: '', area: categoryOf(ruleId), result: resultOf(state), proposed, clause: null,
    values: vals.map(([label, value, doc], i) => ({label, value, source: {doc, page: i + 1}}))};
}
const lcv = () => chk('T2P-01', 'Failed', [['VDF lcv', '6.5', TRAFFIC], ['VDF lcv', '0.02', PAVE]]);
const bus = () => chk('T2P-01', 'Failed', [['VDF bus', '0.02', TRAFFIC], ['VDF bus', '6.5', PAVE]]);

test('LCV + Bus VDF swap merges into one observation and sits first', () => {
  const checks = [chk('XDOC-01', 'Failed', [['total', '3', SCHA], ['total', '4', TCS]]), lcv(), bus(), chk('T2P-03', 'Failed', [['loc', 'a', TRAFFIC], ['loc', 'b', PAVE]])];
  const obs = observations(checks);
  assert.equal(obs.length, 3);
  assert.equal(obs[0].id, 'vdf-swap'); assert.equal(obs[0].checks.length, 2);
  assert.deepEqual(obs.slice(1).map(o => o.checks[0].ruleId), ['XDOC-01', 'T2P-03']);
});

test('no other grouping: two VDF failures that are not a swap stay separate', () => {
  const a = chk('T2P-01', 'Failed', [['VDF lcv', '6.5', TRAFFIC], ['VDF lcv', '0.02', PAVE]]);
  const b = chk('T2P-01', 'Failed', [['VDF bus', '1.1', TRAFFIC], ['VDF bus', '2.2', PAVE]]);
  assert.equal(findVdfSwap([a, b]), null);
  assert.equal(observations([a, b]).length, 2);
  // same rule failing several times is never merged
  const x = [1, 2, 3, 4].map(i => chk('TCS-C7', 'Failed', [['ch', String(i), TCS]]));
  assert.equal(observations(x).length, 4);
});

test('fix-before-approval: Failed then Needs review, VDF swap first; Passed/Couldn\'t confirm excluded', () => {
  const checks = [chk('TCS-05', 'Review required', [['g', '1', TCS]]), chk('TCS-06', 'Inconclusive', [['r', '1', TCS]]), chk('TCS-01', 'Passed', [['a', '1', TCS]]), bus(), lcv(), chk('XDOC-02', 'Failed', [['c', '1', SCHA]])];
  const h = buildProjectHome(checks, 0, {extracted: true});
  assert.deepEqual(h.fixBeforeApproval.map(o => o.id === 'vdf-swap' ? 'swap' : o.checks[0].ruleId), ['swap', 'XDOC-02', 'TCS-05']);
  assert.equal(h.fixBeforeApproval[2].result, 'Needs review');
});

test('counts come from tally; Inconclusive is "Couldn\'t confirm"; 13 failed -> 12 observations shape', () => {
  const fails = [lcv(), bus(), ...Array.from({length: 11}, (_, i) => chk('XDOC-01', 'Failed', [['t', String(i), SCHA], ['t', 'x', TCS]]))];
  const checks = [...fails, chk('TCS-05', 'Inconclusive', [['g', '1', TCS]]), chk('TCS-06', 'Inconclusive', [['r', '1', TCS]]),
    ...Array.from({length: 11}, () => chk('TCS-01', 'Passed', [['a', '1', TCS]])), chk('TCS-C3', 'REVIEW', [['s', 'p. 1', 'Schedule B (SYN).pdf']], true)];
  const h = buildProjectHome(checks, null, {extracted: true});
  assert.deepEqual(h.counts, {Failed: 13, 'Needs review': 0, "Couldn't confirm": 2, Passed: 11});
  assert.equal(h.total, 26); assert.equal(h.proposedNotCounted, 1);
  assert.equal(observationLine(h), '13 failed → 12 draft observations');
});

test('not-checked count is coverage rowsWithoutCoverage; clock has no date; letter and R1 are placeholders', () => {
  const h = buildProjectHome([chk('TCS-01', 'Passed', [['a', '1', TCS]])], 1, {extracted: true});
  assert.equal(h.notChecked.total, ROWS.length);
  assert.equal(h.notChecked.count, ROWS.length - 1);       // only Sch B has a check
  assert.ok(!h.notChecked.labels.includes('Sch B Development'));
  assert.equal(h.clock.due, null); assert.equal(h.clock.note, 'Set by PIU — not provided');
  const s = Object.fromEntries(h.steps.map(x => [x.id, x]));
  assert.equal(s.letter.state, 'placeholder'); assert.equal(s.r1.state, 'placeholder');
  assert.equal(s.officer.detail, '1 of 1 decided'); assert.equal(s.officer.state, 'done');
  assert.equal(buildProjectHome([], null, {extracted: false}).steps.find(x => x.id === 'officer')!.detail, 'Decision log offline');
});

test('documents received: real cited names, revision split off, mapped to coverage rows', () => {
  const docs = documentsReceived([lcv(), chk('TCS-01', 'Passed', [['a', '1', TCS]]), chk('TCS-C3', 'PASS', [['s', 'p. 1', 'TCS Schedule SYN.pdf']], true)]);
  assert.deepEqual(docs.map(d => [d.name, d.revision, d.rows]), [
    ['Syn - Pavement Design Report.pdf', 'R0', ['pavement']],
    ['Syn Traffic Survey Report.pdf', 'R0', ['traffic']],
    ['TCS Schedule SYN.pdf', 'R0', ['sch-b']],
  ]);
});
