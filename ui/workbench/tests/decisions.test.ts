// node --experimental-strip-types --test tests/decisions.test.ts  (W4 model; synthetic findings, no NHAI data)
import {test} from 'node:test';
import assert from 'node:assert/strict';
import type {SnapshotEvidence, SnapshotFinding} from '../src/data/lineage.ts';
import {DECISION_OPTIONS, auditTrail, currentState, fmtIST, paneSources, reviewRequest, validateDecision, valueTable, type LogEntry} from '../src/review/decisions.ts';

const ev = (document: string, idx: number, label: string, raw: string): SnapshotEvidence => ({document, doc_id: `id-${document}`, revision: 'R0', revision_sha256: `${document === 'A.pdf' ? 'a' : 'b'}`.repeat(64),
  pdf_page_index: idx, printed_page: null, label, raw_value: raw, normalized_value: raw, unit: null, bbox: [0.1, 0.1, 0.2, 0.2], fact_status: 'verified', engine: 'synthetic', extraction_mode: 'replay', applicability: null});
const fnd = (id: string, label: string, a: string, b: string, state = a === b ? 'Passed' : 'Failed', rule = 'R-01'): SnapshotFinding => ({id, state, severity: 'warning', message: `${label}: ${a} vs ${b}`,
  review_status: 'open', rule_id: rule, rule_version: '3', title: 'Synthetic pair', module: 'T2P', approval_status: 'pending', internal_consistency: true, clause: null,
  evidence: [ev('A.pdf', 9, label, a), ev('B.pdf', 4, label, b)], lineage_problem: null});
const F = [fnd('f1', 'X one', '1.5', '2.5'), fnd('f2', 'X two', '2.5', '1.5'), fnd('f3', 'X three', '7', '7'), fnd('g1', 'Other', '1', '2', 'Failed', 'R-02')];
const log = (id: string, decision: string, at: string, reason: string | null = null): LogEntry => ({id, finding_id: 'f1', action: decision === 'accept_observation' ? 'accept' : 'comment',
  corrected_value: {decision: decision as never, observation: `obs ${id}`, rule_version: '3', revision_sha256: ['a'.repeat(64)]}, reviewer: 'officer.s', reason, created_at: at});

test('four decisions, notes required for N/A and Disagree', () => {
  assert.deepEqual(DECISION_OPTIONS.map(o => o.label), ['Accept as observation', 'Not applicable', 'Disagree', 'Needs site verification']);
  assert.ok(validateDecision('not_applicable', ' '));
  assert.ok(validateDecision('disagree', ''));
  assert.ok(validateDecision('unlock', ''));
  assert.equal(validateDecision('accept_observation', ''), null);
  assert.equal(validateDecision('needs_site_verification', ''), null);
  assert.equal(validateDecision('disagree', 'wrong page'), null);
});

test('request carries finding id, rule version and revision', () => {
  const r = reviewRequest(F[0], 'disagree', ' cell misread ', ' wording ');
  assert.deepEqual(r, {finding_id: 'f1', decision: 'disagree', note: 'cell misread', observation: 'wording', rule_version: '3', revision_sha256: ['a'.repeat(64), 'b'.repeat(64)]});
  assert.equal('reviewer' in r, false);
});

test('accept locks; explicit unlock reopens; last decision wins', () => {
  assert.deepEqual(currentState(undefined), {decision: null, locked: false, observation: null, last: null});
  const s1 = currentState([log('1', 'needs_site_verification', '2026-12-05T19:00:00Z'), log('2', 'accept_observation', '2026-12-05T19:30:00Z')]);
  assert.equal(s1.decision, 'accept_observation'); assert.equal(s1.locked, true); assert.equal(s1.observation, 'obs 2');
  const s2 = currentState([log('2', 'accept_observation', '2026-12-05T19:30:00Z'), log('3', 'unlock', '2026-12-05T19:40:00Z', 'reopen')]);
  assert.equal(s2.locked, false); assert.equal(s2.decision, 'accept_observation');
  const legacy = currentState([{...log('4', 'x', '2026-12-05T19:00:00Z'), action: 'accept', corrected_value: null}]);
  assert.equal(legacy.locked, true);
});

test('value table joins sibling findings on the same pages; other rules stay out', () => {
  const t = valueTable(F, F[1]);
  assert.deepEqual(t.columns.map(c => [c.doc, c.page]), [['A.pdf', 10], ['B.pdf', 5]]);
  assert.deepEqual(t.rows.map(r => [r.label, ...r.cells, r.current]), [['X one', '1.5', '2.5', false], ['X two', '2.5', '1.5', true], ['X three', '7', '7', false]]);
  const multi = {...F[3], evidence: [ev('A.pdf', 1, 'a', '1'), ev('A.pdf', 1, 'b', '2'), ev('B.pdf', 2, 'c', '3')]};
  const t2 = valueTable(F, multi);
  assert.equal(t2.columns.length, 2);
  assert.deepEqual(t2.rows.map(r => r.cells), [['1', null], ['2', null], [null, '3']]);
});

test('two panes, one per document', () => {
  const p = paneSources(F[0]);
  assert.deepEqual(p.map(s => [s.doc, s.page, s.docId]), [['A.pdf (R0)', 10, 'id-A.pdf'], ['B.pdf (R0)', 5, 'id-B.pdf']]);
});

test('audit trail: extracted -> rule -> result -> officer with time, user, rule version, revision', () => {
  const t = auditTrail(F[0], [log('2', 'accept_observation', '2026-12-05T19:30:00Z')]);
  assert.deepEqual(t.map(s => s.kind), ['Extracted', 'Extracted', 'Rule', 'Result', 'Officer']);
  const o = t[4];
  assert.equal(o.who, 'officer.s'); assert.equal(o.when, '06 Dec 2026, 01:00 IST'); assert.equal(o.ruleVersion, '3'); assert.equal(o.revision, 'a'.repeat(12));
  assert.equal(t[2].ruleVersion, '3');
  assert.equal(fmtIST('nope'), 'nope');
});

test('plain-words title names the item, the documents and both values', async () => {
  const {plainTitle} = await import('../src/review/decisions.ts');
  assert.equal(plainTitle(F[0]), 'X one does not match between reports (A p. 10: 1.5; B p. 5: 2.5)');
  assert.equal(plainTitle(F[2]), 'X three matches between reports (A p. 10: 7; B p. 5: 7)');
});
