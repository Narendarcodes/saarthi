// node --experimental-strip-types --test tests/spec10.test.ts  (Spec 10, W3.7; synthetic data only)
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {REASONS, ROW_ACTIONS, dismissedCounts, dismissedSummary, parseNote, readableNote, rowDecision, validateRow} from '../src/review/reasons.ts';
import {DECISIONS, reviewArgs} from '../server/review.mjs';
import {auditTrail} from '../src/review/decisions.ts';
import type {LogEntry} from '../src/review/decisions.ts';

test('AC10.2 three row actions with the agreed labels', () => {
  assert.deepEqual(ROW_ACTIONS.map(a => a.label), ['Confirm', 'Needs correction', 'Dismiss']);
  assert.equal(rowDecision('confirm', null, '').decision, 'accept_observation');
  assert.equal(rowDecision('correction', null, ' check ch. 120 ').decision, 'needs_site_verification');
  assert.equal(rowDecision('correction', null, ' check ch. 120 ').note, 'check ch. 120');
});

test('AC10.3 every reason code maps to a decision the server accepts, with its tag', () => {
  const expected = {NOT_APPLICABLE: 'not_applicable', VALUE_ELSEWHERE: 'disagree', EXTRACTION_ERROR: 'disagree',
    RULE_OUTDATED: 'disagree', DUPLICATE: 'not_applicable', OTHER: 'disagree'};
  assert.equal(REASONS.length, 6);
  for (const r of REASONS) {
    const d = rowDecision('dismiss', r.code, r.code === 'OTHER' ? 'no such ramp' : '');
    assert.equal(d.decision, expected[r.code]);
    assert.ok(d.note.startsWith(`[RC:${r.code}]`));
    const s = reviewArgs({finding_id: 'f-1', decision: d.decision, note: d.note, rule_version: '1'}, 'officer');
    assert.equal(s.ok, true, r.code);
    assert.equal(s.args.action, DECISIONS[d.decision].action);
  }
});

test('AC10.3 dismiss needs a reason; OTHER needs a 5+ character note', () => {
  assert.match(validateRow('dismiss', null, 'anything') ?? '', /reason/);
  assert.equal(validateRow('dismiss', 'DUPLICATE', ''), null);
  assert.match(validateRow('dismiss', 'OTHER', 'abcd') ?? '', /5/);
  assert.equal(validateRow('dismiss', 'OTHER', 'abcde'), null);
  assert.equal(validateRow('confirm', null, ''), null);
});

test('AC10.4 tags round-trip to labels; untagged and unknown notes render unchanged', () => {
  const n = rowDecision('dismiss', 'EXTRACTION_ERROR', 'page 154 read 0.017 not 0.17').note;
  assert.equal(n, '[RC:EXTRACTION_ERROR] page 154 read 0.017 not 0.17');
  assert.deepEqual(parseNote(n), {code: 'EXTRACTION_ERROR', label: 'Saarthi read the value wrong', text: 'page 154 read 0.017 not 0.17'});
  assert.equal(readableNote(n), 'Saarthi read the value wrong: page 154 read 0.017 not 0.17');
  assert.equal(readableNote('[RC:DUPLICATE]'), 'Same as another observation');
  assert.equal(readableNote('old free text'), 'old free text');
  assert.equal(readableNote('[RC:BOGUS] x'), '[RC:BOGUS] x');
  assert.equal(readableNote(null), '');
});

const e = (id: string, fid: string, action: LogEntry['action'], decision: string, reason: string | null, t: string): LogEntry =>
  ({id, finding_id: fid, action, corrected_value: {decision: decision as never}, reviewer: 'officer', reason, created_at: t});

test('AC10.4 audit trail shows the reason label, not the raw tag', () => {
  const f = {id: 'f1', rule_id: 'T2P-01', rule_version: '1', evidence: [], state: 'FAIL', message: 'm', title: 't'} as never;
  const trail = auditTrail(f, [e('1', 'f1', 'reject', 'disagree', '[RC:RULE_OUTDATED] 2018 edition', '2026-12-11T10:00:00Z')]);
  const officer = trail.find(s => s.kind === 'Officer')!;
  assert.match(officer.what, /Rule or edition is wrong: 2018 edition/);
  assert.doesNotMatch(officer.what, /\[RC:/);
});

test('AC10.5/T10.5 dismissed rows counted by reason; later decisions supersede', () => {
  const log = new Map<string, LogEntry[]>([
    ['a', [e('1', 'a', 'reject', 'disagree', '[RC:EXTRACTION_ERROR]', '2026-12-11T10:00:00Z')]],
    ['b', [e('2', 'b', 'reject', 'disagree', '[RC:EXTRACTION_ERROR] x', '2026-12-11T10:00:00Z')]],
    ['c', [e('3', 'c', 'reject', 'not_applicable', '[RC:DUPLICATE]', '2026-12-11T10:00:00Z')]],
    ['d', [e('4', 'd', 'reject', 'disagree', '[RC:DUPLICATE]', '2026-12-11T10:00:00Z'), e('5', 'd', 'accept', 'accept_observation', null, '2026-12-11T11:00:00Z')]],
    ['x', [e('6', 'x', 'reject', 'disagree', 'old untagged note', '2026-12-11T10:00:00Z')]],
  ]);
  const counts = dismissedCounts(log, [['a'], ['b', 'b2'], ['c'], ['d'], ['x'], ['none']]);
  assert.equal(dismissedSummary(counts), '3 dismissed: 2 extraction error, 1 duplicate');
  assert.equal(dismissedSummary(new Map()), null);
});

// T10.2-T10.4 wiring (static: the workbench has no DOM test runner; behaviour is checked in screenshots).
import {readFileSync} from 'node:fs';
const src = (p: string) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8');

test('AC10.1/AC10.6 split view at 1024 px of register width, arrow keys, Enter, Esc back to the table, aria-live', () => {
  const r = src('screens/RegisterW5.tsx'), ev = src('register/EvidenceSide.tsx');
  assert.match(r, /SPLIT_PX = 1024/);
  assert.match(r, /ResizeObserver/);
  assert.match(r, /ArrowDown[\s\S]*ArrowUp[\s\S]*Enter/);
  assert.match(r, /aria-live="polite"/);
  assert.match(ev, /Escape/);
  assert.match(ev, /paneSources/);
  assert.match(src('review/w5.css'), /tr:focus-visible[^}]*\{ outline: 2px solid var\(--sa-accent\)/);
});

test('AC10.2/AC10.5 decisions live in the row; evidence is a sheet with Back below 1024 px', () => {
  const r = src('screens/RegisterW5.tsx'), d = src('register/RowDecide.tsx'), ev = src('register/EvidenceSide.tsx');
  assert.match(r, /<RowDecide /);
  assert.match(d, /validateRow/);
  assert.match(d, /for \(const f of findings\)/);
  assert.match(ev, /hy-w5-ev--sheet/);
  assert.match(ev, />Back</);
  assert.doesNotMatch(d + r, /localStorage/);
  const css = src('review/w5.css');
  for (const a of ['confirm', 'correction', 'dismiss']) assert.match(css, new RegExp(`\\.hy-act\\[data-act='${a}'\\] \\{`), a);
  assert.match(css, /\.hy-act\[data-act='confirm'\] \{[^}]*var\(--sa-ok\)/);
  assert.doesNotMatch(css.slice(css.indexOf('.hy-act {')), /#[0-9a-f]{3,6}\b/i);
});

test('AC10.7 server unchanged: review.mjs accepts only the existing decisions', () => {
  assert.deepEqual(Object.keys(DECISIONS), ['accept_observation', 'not_applicable', 'disagree', 'needs_site_verification', 'unlock']);
});
