// node --experimental-strip-types --test tests/letter.test.ts  (synthetic data only)
import {test} from 'node:test';
import assert from 'node:assert/strict';
import type {Check} from '../src/review/areas.ts';
import {categoryOf, resultOf} from '../src/review/areas.ts';
import type {LogEntry} from '../src/review/decisions.ts';
import {COMPLIANCE_ASK, PLACEHOLDER, SIGNATORY, buildLetter, letterGroupOf, letterParagraphs} from '../src/review/letter.ts';
import {docxBytes} from '../src/register/docx.ts';

let n = 0;
const TR = 'Syn Traffic.pdf (R0)', PV = 'Syn Pavement.pdf (R0)', SB = 'Schedule B SYN.pdf', TS = 'TCS Schedule SYN.pdf';
function chk(ruleId: string, state: string, vals: [string, string, string, number][], message = ''): Check {
  return {key: `k${n++}`, ruleId, title: ruleId, message, area: categoryOf(ruleId), result: resultOf(state), proposed: false, clause: null,
    values: vals.map(([label, value, doc, page]) => ({label, value, source: {doc, page}}))};
}
const sample = () => [
  chk('T2P-01', 'Failed', [['VDF lcv', '6.5', TR, 134], ['VDF lcv', '0.02', PV, 15]]),
  chk('T2P-01', 'Failed', [['VDF bus', '0.02', TR, 134], ['VDF bus', '6.5', PV, 15]]),
  chk('TCS-C7', 'Failed', [['ref', '{"tcs_id": "TCS-8A"}', SB, 28], ['tcs.row 79', 'x', TS, 3]], 'row 14 mismatch'),
  chk('XDOC-01', 'Failed', [['Box culvert', '92', SB, 44], ['Box culvert', '94', 'Main Report.pdf (R1)', 26]], 'Box culvert count differs'),
  chk('XDOC-02', 'Failed', [['c', '20', SB, 10], ['r', '21', SB, 7]], 'summary 20 vs 21 rows'),
  chk('T2P-02', 'Passed', [['x', '1', TR, 1]]),
];
const e = (fid: string, decision: string, observation: string | null = null, t = 'Sun 2026-12-06 5:30 AM IST (UTC+05:30)'): LogEntry =>
  ({id: fid + decision + t, finding_id: fid, action: 'accept', corrected_value: {decision: decision as never, observation}, reviewer: 'o', reason: null, created_at: t});

test('group mapping is fixed by rule id', () => {
  assert.equal(letterGroupOf('T2P-03'), 'traffic-pavement');
  assert.equal(letterGroupOf('XDOC-01'), 'structures');
  assert.equal(letterGroupOf('TCS-C7'), 'schedule-b');
  assert.equal(letterGroupOf('TCS-05'), 'cross-sections');
  assert.equal(letterGroupOf('COST-01'), 'other');
});

test('only accepted observations go in; others are counted and left out', () => {
  const cs = sample();
  const log = new Map([[cs[3].key, [e(cs[3].key, 'accept_observation')]], [cs[4].key, [e(cs[4].key, 'disagree')]], [cs[2].key, [e(cs[2].key, 'needs_site_verification')]]]);
  const l = buildLetter(cs, log, 'SYN', '6 December 2026');
  assert.equal(l.total, 4); assert.equal(l.accepted, 1); assert.equal(l.leftOut, 3);
  assert.deepEqual(l.groups.map(g => g.id), ['structures']);
  assert.deepEqual(l.groups[0].items[0].refs, ['Schedule B SYN.pdf, p. 44', 'Main Report.pdf, p. 26']);
});

test('merged VDF row needs every check accepted; officer wording wins; numbering runs across groups', () => {
  const cs = sample();
  const half = new Map([[cs[0].key, [e(cs[0].key, 'accept_observation')]]]);
  assert.equal(buildLetter(cs, half, 'SYN', 'd').accepted, 0);
  const all = new Map([
    [cs[0].key, [e(cs[0].key, 'accept_observation', 'VDF for LCV and Bus are interchanged.')]], [cs[1].key, [e(cs[1].key, 'accept_observation')]],
    [cs[2].key, [e(cs[2].key, 'accept_observation')]], [cs[4].key, [e(cs[4].key, 'accept_observation')]]]);
  const l = buildLetter(cs, all, 'SYN', 'd');
  assert.deepEqual(l.groups.map(g => g.id), ['traffic-pavement', 'structures', 'schedule-b']);
  assert.equal(l.groups[0].items[0].text, 'VDF for LCV and Bus are interchanged.');
  assert.deepEqual(l.groups.flatMap(g => g.items.map(i => i.no)), [1, 2, 3]);
});

test('unlocked accept is no longer accepted', () => {
  const cs = sample();
  const log = new Map([[cs[3].key, [e(cs[3].key, 'accept_observation'), e(cs[3].key, 'unlock', null, 'Sun 2026-12-06 5:31 AM IST (UTC+05:30)')]]]);
  assert.equal(buildLetter(cs, log, 'SYN', 'd').accepted, 0);
});

test('paragraphs: placeholders labelled, compliance ask and signatory at the end, no invented reference', () => {
  const cs = sample();
  const l = buildLetter(cs, new Map([[cs[3].key, [e(cs[3].key, 'accept_observation')]]]), 'SYN', '6 December 2026');
  const ps = letterParagraphs(l);
  assert.equal(ps[0].text, PLACEHOLDER.format);
  assert.ok(ps.some(p => p.text.includes(PLACEHOLDER.reference)));
  assert.ok(ps.some(p => p.text.includes(PLACEHOLDER.addressee)));
  const texts = ps.map(p => p.text);
  assert.ok(texts.indexOf(COMPLIANCE_ASK) > texts.findIndex(t => t.startsWith('1. ')));
  assert.equal(texts.at(-2), SIGNATORY);
  assert.match(texts.at(-1)!, /3 machine proposals were not accepted/);
});

test('DOCX is a stored zip with document.xml holding the escaped text', () => {
  const b = docxBytes([{text: 'A & B <c>', style: 'body'}]);
  assert.equal(new DataView(b.buffer).getUint32(0, true), 0x04034b50);
  const s = new TextDecoder().decode(b);
  assert.match(s, /word\/document\.xml/);
  assert.match(s, /A &amp; B &lt;c&gt;/);
});
