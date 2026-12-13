// Two-pane finding viewer (owner 13 Dec 2026): which two pages sit side by side.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import type {SnapshotEvidence, SnapshotFinding} from '../src/data/lineage.ts';
import {tableOf, twoPaneSides} from '../src/review/decisions.ts';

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
