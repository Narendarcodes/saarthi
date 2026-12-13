// Two-pane finding viewer (owner 13 Dec 2026): which two pages sit side by side.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import type {SnapshotEvidence, SnapshotFinding} from '../src/data/lineage.ts';
import {plainTitle, tableOf, twoPaneSides} from '../src/review/decisions.ts';
import {checkSides, reportVsScheduleRules} from '../src/review/standards.ts';

const ev = (document: string, idx: number, label: string, raw: string, revision = 'R1'): SnapshotEvidence => ({document, doc_id: `id-${document}`, revision, revision_sha256: 'a'.repeat(64),
  pdf_page_index: idx, printed_page: null, label, raw_value: raw, normalized_value: raw, unit: null, bbox: [0.1, 0.1, 0.2, 0.2], fact_status: 'verified', engine: 'synthetic', extraction_mode: 'replay', applicability: null});
const finding = (evidence: SnapshotEvidence[], extra: Partial<SnapshotFinding> = {}): SnapshotFinding => ({id: 'f', state: 'Failed', severity: 'warning', message: 'm', review_status: 'open',
  rule_id: 'XDOC-01', rule_version: '1', title: 't', module: 'T2P', approval_status: 'pending', internal_consistency: true, clause: null, evidence, lineage_problem: null, ...extra});

test('cross-document in one PDF: both pages show, each named by document + table', () => {
  const mr = 'Reports__NH 753B Draft DPR (Main Report)-R1.pdf';
  const f = finding([ev(mr, 25, 'xdoc.structure_total X_MR_p026-r1', '{"type": "Box Culvert", "count": "94 Nos.", "table": "Table 6-2"}'),
    ev(mr, 31, 'xdoc.structure_total X_MR_p032-r1', '{"type": "Box Culvert", "count": "95 Nos.", "table": "Table 6-8"}')]);
  const p = twoPaneSides(f);
  assert.deepEqual(p.map(s => [s.kind, s.source.page, s.source.docId]), [['document', 26, `id-${mr}`], ['document', 32, `id-${mr}`]]);
  assert.match(p[0].caption, /Main Report.* · Table 6-2 · p\. 26$/);
  assert.match(p[1].caption, /Main Report.* · Table 6-8 · p\. 32$/);
  assert.notEqual(p[0].key, p[1].key);
});

test('cross-document across PDFs (T2P-01): first side left, second side right, by document', () => {
  const f = finding([ev('Reports__NH 753B Traffic Survey Report.pdf', 133, 'VDF 2axle', '2.009', 'R0'), ev('Reports__NH 753B Traffic Survey Report.pdf', 150, 'VDF bus', '1.2', 'R0'),
    ev('Reports__NH 753B - Pavement Design Report.pdf', 14, 'VDF 2axle', '2.009', 'R0')], {rule_id: 'T2P-01'});
  const p = twoPaneSides(f);
  assert.deepEqual(p.map(s => s.source.page), [134, 15]);  // a second document beats a second page of the first
  assert.match(p[0].caption, /^NH 753B Traffic Survey Report R0 · p\. 134$/);
  assert.match(p[1].caption, /Pavement Design Report R0 · p\. 15$/);
  assert.ok(p.every(s => !/Report says/.test(s.caption)));
});

test('report vs IRC: report page left, standard edition at the clause page right', () => {
  const clause = {standard: 'IRC:37', edition: 'IRC:37-2018', clause_no: '4.2.2', page: 24, edition_id: 'ed-1'};
  const f = finding([ev('Pavement Design.pdf', 18, 'growth.bus', '5')], {rule_id: 'T2P-10', internal_consistency: false, clause, message: 'growth 5 vs minimum 5 per cent (cl. 4.2.2)'});
  const [l, r] = twoPaneSides(f);
  assert.equal(l.kind, 'report');
  assert.equal(l.caption, 'Report says · Pavement Design R1 · p. 19');
  assert.deepEqual([r.kind, r.source.docId, r.source.page, r.caption], ['standard', 'ed-1', 24, 'IRC requires · IRC:37-2018 cl. 4.2.2 · p. 24']);
  assert.equal(r.requirement, f.message);
  // no recorded clause page: labelled pane without a document, never a guessed page
  const np = twoPaneSides({...f, clause: {...clause, page: null}})[1];
  assert.equal(np.source.docId, null);
  assert.equal(np.caption, 'IRC requires · IRC:37-2018 cl. 4.2.2');
});

test('tableOf reads the table from data only', () => {
  assert.equal(tableOf({raw_value: '{"table": "Table 6-8"}', label: 'x'}), 'Table 6-8');
  assert.equal(tableOf({raw_value: '12', label: 'Total of Table 4.3 culverts'}), 'Table 4.3');
  assert.equal(tableOf({raw_value: '2.0', label: 'VDF 2axle'}), null);
});

// XDOC-SCH-01 (owner 13 Dec 2026): left = the report, right = the Schedule it is checked against, from the facts' doc role.
const mrRow = (type: string, count: string, idx = 9) => ev('Main Report.pdf', idx, 'xdoc.structure_count Table 9-9', JSON.stringify({type, count, doc: 'main_report', table: 'Table 9-9', row_no: 1}));
const sbRow = (type: string, count: string, idx = 4) => ev('Schedule B.pdf', idx, 'xdoc.structure_count para 1.1', JSON.stringify({type, count, doc: 'schedule_b', table: 'para 1.1', row_no: 2}), 'R0');

test('report vs Schedule: report page left (Report says), Schedule page right (Schedule B requires), whatever the evidence order', () => {
  for (const evidence of [[mrRow('Box Culvert', '95 Nos.'), sbRow('Box Culverts', '92')], [sbRow('Box Culverts', '92'), mrRow('Box Culvert', '95 Nos.')]]) {
    const f = finding(evidence, {rule_id: 'XDOC-SCH-01'});
    const [l, r] = twoPaneSides(f);
    assert.deepEqual([l.kind, l.source.page, l.source.bbox], ['report', 10, [0.1, 0.1, 0.2, 0.2]]);
    assert.equal(l.caption, 'Report says · Main Report R1 · Table 9-9 · p. 10');
    assert.deepEqual([r.source.page, r.caption], [5, 'Schedule B requires · Schedule B R0 · para 1.1 · p. 5']);
    assert.equal(plainTitle(f), 'Box Culvert: does not match Schedule B (report says 95 Nos.; Schedule B requires 92)');
  }
});

test('report vs Schedule, item only in the Schedule: left pane is the report table page from a sibling finding, no highlight', () => {
  const sib = finding([mrRow('Flyover', '2'), sbRow('Flyover', '2')], {id: 'sib', rule_id: 'XDOC-SCH-01', state: 'Passed'});
  const f = finding([sbRow('Canal Syphon', '02', 3)], {id: 'cs', rule_id: 'XDOC-SCH-01'});
  const [l, r] = twoPaneSides(f, [sib, f]);
  assert.deepEqual([l.kind, l.source.page, l.source.bbox], ['report', 10, null]);
  assert.equal(l.caption, 'Report says · Main Report R1 · Table 9-9 · p. 10 · no Canal Syphon row');
  assert.equal(r.caption, 'Schedule B requires · Schedule B R0 · para 1.1 · p. 4');
  assert.equal(plainTitle(f, [sib, f]), 'Canal Syphon: does not match Schedule B (not in the report; Schedule B requires 02)');
  // no sibling to borrow the page from: a labelled placeholder, never a guessed page
  // no report fact of this rule anywhere (a rule that only reads the Schedule): not a report-vs-Schedule pane pair
  assert.ok(twoPaneSides(f).every(p => !/requires/.test(p.caption)));
});

test('Evaluation Centre row: Report says left, Schedule B requires right; a structure only the Schedule lists says so', () => {
  const v = (e: SnapshotEvidence) => ({label: e.label, value: e.raw_value ?? '', source: {doc: e.document, page: e.pdf_page_index + 1}});
  const s = checkSides({clause: null, values: [v(sbRow('Box Culverts', '92')), v(mrRow('Box Culvert', '95 Nos.'))]});
  assert.equal(s.dpr.label, 'Report says');
  assert.match(s.dpr.items[0].text, /type Box Culvert · count 95 Nos\./);
  assert.equal(s.standard.label, 'Schedule B requires');
  assert.ok(s.standard.kind === 'compare' && /count 92/.test(s.standard.items[0].text));
  const both = {ruleId: 'XDOC-SCH-01', clause: null, values: [v(sbRow('Box Culverts', '92')), v(mrRow('Box Culvert', '95 Nos.'))]};
  const csOnly = {ruleId: 'XDOC-SCH-01', clause: null, values: [v(sbRow('Canal Syphon', '02'))]};
  const summary = {ruleId: 'XDOC-02', clause: null, values: [v(sbRow('PUP', '12'))]};
  const rules = reportVsScheduleRules([both, csOnly, summary]);
  assert.deepEqual([...rules], ['XDOC-SCH-01']);
  const only = checkSides(csOnly, '', 2, rules);
  assert.notEqual(checkSides(summary, '', 2, rules).standard.label, 'Schedule B requires');
  assert.deepEqual([only.dpr.items.length, only.dpr.empty, only.standard.label], [0, 'No row in the report', 'Schedule B requires']);
});
