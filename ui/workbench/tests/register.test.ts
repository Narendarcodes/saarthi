// node --experimental-strip-types --test tests/register.test.ts  (synthetic data only)
import {test} from 'node:test';
import assert from 'node:assert/strict';
import type {Check} from '../src/review/areas.ts';
import {categoryOf, resultOf} from '../src/review/areas.ts';
import {LIFECYCLE, bareTcsQuestion, cardSeverities, R1_PLACEHOLDER, buildRegister, exportMatrix, exportSheet, proposedSeverity, rowsFor} from '../src/review/register.ts';
import {crc32, xlsxBytes} from '../src/register/xlsx.ts';
import type {LogEntry} from '../src/review/decisions.ts';

let n = 0;
const TR = 'Syn Traffic.pdf (R0)', PV = 'Syn Pavement.pdf (R0)', SB = 'Schedule B SYN.pdf', TS = 'TCS Schedule SYN.pdf';
function chk(ruleId: string, state: string, vals: [string, string, string, number][], message = '', proposed = false): Check {
  return {key: `k${n++}`, ruleId, title: ruleId, message, area: categoryOf(ruleId), result: resultOf(state), proposed, clause: null,
    values: vals.map(([label, value, doc, page]) => ({label, value, source: {doc, page}}))};
}
const sample = () => [
  chk('T2P-01', 'Failed', [['VDF lcv', '6.5', TR, 134], ['VDF lcv', '0.02', PV, 15]]),
  chk('T2P-01', 'Failed', [['VDF bus', '0.02', TR, 134], ['VDF bus', '6.5', PV, 15]]),
  chk('TCS-C7', 'Failed', [['ref', '{"tcs_id": "TCS-13"}', SB, 28], ['tcs.row 83', 'x', TS, 3]], 'row 16 (148+500 to 149+560, TCS-13): no row'),
  chk('TCS-C7', 'Failed', [['ref', '{"tcs_id": "TCS-13A"}', SB, 26], ['tcs.row 83', 'x', TS, 3]], 'row 12 (148+250 to 149+560, TCS-13A): mismatch'),
  chk('XDOC-02', 'Failed', [['c', '20', SB, 10], ['r', '21', SB, 7]]),
  chk('TCS-05', 'Inconclusive', [['tcs.row 1', '', TS, 1]]),
  chk('T2P-02', 'Passed', [['x', '1', TR, 1]]),
  chk('TCS-C5', 'FAIL', [['Stretch', 'p. 1', SB, 1]], '', true),
];

test('VDF swap merges; inconclusive, passed and proposed checks are not rows', () => {
  const rows = buildRegister(sample(), null);
  assert.equal(rows.length, 4);
  assert.equal(rows[0].id, 'vdf-swap'); assert.equal(rows[0].findingIds.length, 2);
  assert.deepEqual(rows.map(r => r.no), [1, 2, 3, 4]);
});

test('Where: primary + secondary from a different document, page kept, revision tag dropped', () => {
  const r = buildRegister(sample(), null)[0];
  assert.deepEqual(r.where.primary, {doc: 'Syn Traffic.pdf', page: 134});
  assert.deepEqual(r.where.secondary, {doc: 'Syn Pavement.pdf', page: 15});
  const same = buildRegister(sample(), null)[3];   // XDOC-02 within one document: secondary is the other page
  assert.deepEqual(same.where.secondary, {doc: SB, page: 7});
});

test('IRC-based severity, no RFP penalty wording', () => {
  assert.equal(proposedSeverity('T2P-01').severity, 'Critical');
  assert.match(proposedSeverity('T2P-01').basis, /IRC:37/);
  for (const r of buildRegister(sample(), null)) assert.doesNotMatch(r.severityBasis, /penalt|PBG|RFP/i);
  assert.equal(proposedSeverity('ZZZ-9').severity, 'Advisory');
});

test('only the bare TCS-13 row is flagged Owner?', () => {
  const rows = buildRegister(sample(), null);
  assert.deepEqual(rows.map(r => !!r.ownerQuestion), [false, true, false, false]);
});

test('owner question comes from the cited ids, not a typed TCS-13 (audit 13 Dec 2026)', () => {
  const rows = buildRegister(sample(), null);
  assert.equal(rows.find(r => r.ownerQuestion)?.ownerQuestion, 'Owner? The Schedule cites "TCS-13", which is not in the TCS schedule (13A are)');
  const c = (key: string, tcs: string) => ({key, ruleId: 'TCS-C7', title: 't', message: 'm', area: 'corridor' as const, result: 'Failed' as const, proposed: false, clause: null,
    values: [{label: 'ref', value: JSON.stringify({tcs_id: tcs}), source: {doc: 'S.pdf', page: 1}}]});
  const all = [c('a', 'TCS-7'), c('b', 'TCS-7B'), c('d', 'TCS-7A'), c('e', 'TCS-9')];
  assert.equal(bareTcsQuestion(all[0], all), 'Owner? The Schedule cites "TCS-7", which is not in the TCS schedule (7A / 7B are)');
  assert.equal(bareTcsQuestion(all[3], all), null);
});

test('lifecycle: only Draft is data-backed; others empty, no fake rows; R1 placeholder', () => {
  const rows = buildRegister(sample(), null);
  assert.equal(rowsFor(rows, 'Draft').length, 4);
  for (const s of ['Issued', 'Replied', 'Closed'] as const) assert.equal(rowsFor(rows, s).length, 0);
  assert.deepEqual(LIFECYCLE.filter(l => l.backed).map(l => l.id), ['Draft']);
  assert.ok(rows.every(r => r.r1 === R1_PLACEHOLDER));
});

test('officer decision from the log; merged rows agree or show Mixed; offline says so', () => {
  const checks = sample();
  const e = (fid: string, decision: string): LogEntry => ({id: fid + decision, finding_id: fid, action: 'accept', corrected_value: {decision: decision as never}, reviewer: 'o', reason: null, created_at: '2026-12-06T00:00:00Z'});
  const log = new Map([[checks[0].key, [e(checks[0].key, 'accept_observation')]], [checks[2].key, [e(checks[2].key, 'disagree')]]]);
  const rows = buildRegister(checks, log);
  assert.equal(rows[0].decision, 'Mixed');
  assert.equal(rows[1].decision, 'Disagree');
  assert.equal(rows[2].decision, 'No decision');
  assert.equal(buildRegister(checks, null)[0].decision, 'Log offline');
});

test('export rows carry source doc/page and the pending-review note', () => {
  const m = exportMatrix(buildRegister(sample(), null));
  assert.equal(m[0][3], 'Syn Traffic.pdf · p. 134');
  assert.ok(m.every(r => r[11] === 'Machine-generated, pending officer review'));
  assert.match(exportSheet('P', 'Draft', []).rows[1][0], /pending officer review/);
});

test('xlsx: valid stored zip with the six parts and correct CRCs', () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
  const s = exportSheet('P', 'Draft', buildRegister(sample(), null));
  const z = xlsxBytes('Register', s.rows, [s.header]);
  const dv = new DataView(z.buffer, z.byteOffset, z.byteLength);
  assert.equal(dv.getUint32(0, true), 0x04034b50);
  const end = z.length - 22;
  assert.equal(dv.getUint32(end, true), 0x06054b50);
  assert.equal(dv.getUint16(end + 10, true), 6);
  const text = new TextDecoder().decode(z);
  assert.ok(text.includes('xl/worksheets/sheet1.xml') && text.includes('Syn Traffic.pdf · p. 134'));
});

test('a rule the severity table does not list takes its card severity from the catalogue (audit 13 Dec 2026)', () => {
  const cards = cardSeverities([{id: 'XDOC-SCH-01', severity_on_fail: 'Major (the Schedule is the contract scope)'}, {id: 'X-9', severity_on_fail: null}]);
  assert.deepEqual(proposedSeverity('XDOC-SCH-01', cards), {severity: 'Major', basis: 'Rule card: the Schedule is the contract scope'});
  assert.equal(proposedSeverity('XDOC-SCH-01').severity, 'Advisory');
  assert.equal(proposedSeverity('X-9', cards).severity, 'Advisory');
  assert.equal(proposedSeverity('T2P-01', cards).severity, 'Critical');
});
