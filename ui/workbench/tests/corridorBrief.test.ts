// node --experimental-strip-types --test tests/corridorBrief.test.ts  (synthetic data, no NHAI values)
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {chainageOf, corridorDocId, defaultKm, extent, findingsAt, packRows, parseKm, placeFindings, statusWord, tally, whatDocsSay} from '../src/corridor/brief.ts';

const ev = (label: string, raw: string | null, extra: Record<string, unknown> = {}) => ({document: 'Syn B.pdf', doc_id: 'rev-b', revision: 'R0', revision_sha256: 'sha-b', pdf_page_index: 4,
  printed_page: null, label, raw_value: raw, normalized_value: null, unit: null, bbox: null, fact_status: 'accepted', engine: 'replay', extraction_mode: null, applicability: null, ...extra});
const fnd = (id: string, state: string, evidence: ReturnType<typeof ev>[]) => ({id, state, severity: 'error' as const, message: `${id} message`, review_status: 'open' as const, rule_id: id.toUpperCase(),
  rule_version: '1', title: 't', module: 'TCS' as const, approval_status: 'pending', internal_consistency: true, clause: null, evidence, lineage_problem: null});

const range = fnd('r1', 'Failed', [ev('xdoc.tcs_ref_row X-r2', '{"table": "Syn 6.1", "label": "2", "from": "11+200", "to": "11+900", "tcs_id": "TCS-7A"}'), ev('tcs.row 6', '{"sr": "6", "from": "11+000", "to": "11+500"}')]);
const point = fnd('p1', 'Failed', [ev('MSA table location', 'Location: Sagbara'), ev('MSA table location', 'Location: Ch. 10+400 (Near X)')]);
const wide = fnd('w1', 'Failed', [ev('xdoc.structure_total', '{"type": "Box Culvert", "count": 9}')]);
const passed = fnd('ok', 'Passed', [ev('xdoc.tcs_ref_row X-r9', '{"from": "10+100", "to": "10+300"}')]);
const inc = fnd('i1', 'Inconclusive', [ev('note', 'nothing here')]);
const snap = {schema: 'hyperion.workbench.v1' as const, project: 'SYN', sample: false, summary: {findings: 5, by_state: {}, lineage_violations: 0}, findings: [range, point, wide, passed, inc]};
const corridor = {schema: 'hyperion.corridor.v1' as const, project: 'SYN', doc: 'Syn B.pdf', doc_sha256: 'sha-b', doc_id: 'old-rev', start_km: 10, end_km: 12,
  tracks: [{id: 'tcs', label: 'TCS', doc: 'Syn B.pdf', segments: [{from: 10, to: 11.5, label: 'TCS-1', page: 3}, {from: 11.5, to: 12, label: 'TCS-13A', page: 4}]},
    {id: 'pavement', label: 'Pav', doc: 'Syn B.pdf', segments: [{from: 11.2, to: 11.9, label: 'Rigid (TCS-13A)', page: 9}]}],
  points: [{track: 'structures' as const, km: 11.3, label: 'Box culvert', page: 7}, {track: 'junctions' as const, km: 10.0, label: 'T-junction', page: 8}], checks: [], counts: {}};

test('parseKm reads only km+metre chainages', () => {
  assert.equal(parseKm('148+250'), 148.25);
  assert.equal(parseKm('116+670'), 116.67);
  assert.equal(parseKm('148.25'), null);
  assert.equal(parseKm(undefined), null);
});
test('chainage comes only from the finding\'s own evidence', () => {
  assert.deepEqual([chainageOf(range)!.from, chainageOf(range)!.to, chainageOf(range)!.basis.kind], [11.2, 11.9, 'range']);
  assert.deepEqual([chainageOf(point)!.from, chainageOf(point)!.to, chainageOf(point)!.basis.kind], [10.4, 10.4, 'point']);
  assert.equal(chainageOf(wide), null);
  assert.equal(chainageOf(inc), null);
});
test('placement sorts by chainage and keeps the rest project-wide', () => {
  const {placed, unplaced} = placeFindings(snap);
  assert.deepEqual(placed.map(p => p.finding.id), ['ok', 'p1', 'r1']);
  assert.deepEqual(unplaced.map(f => f.id), ['w1', 'i1']);
  assert.deepEqual(tally(placed), {fail: 2, review: 0, pass: 1});
  assert.deepEqual(placeFindings(null), {placed: [], unplaced: []});
});
test('findings at a chainage, cursor default and extent', () => {
  const {placed} = placeFindings(snap);
  assert.deepEqual(findingsAt(placed, 11.5).map(p => p.finding.id), ['r1']);
  assert.deepEqual(findingsAt(placed, 10.42).map(p => p.finding.id), ['p1']);
  assert.equal(defaultKm(corridor, placed), 10.4);
  assert.deepEqual(extent(corridor, placed), {a: 10, b: 12, fromCorridor: true});
  assert.deepEqual(extent(null, placed), {a: 10.1, b: 11.9, fromCorridor: false});
  assert.equal(extent(null, []), null);
});
test('status is always a word', () => {
  assert.equal(statusWord('Failed').word, 'Failed');
  assert.equal(statusWord('Inconclusive').kind, 'review');
  assert.equal(statusWord('').word, 'Not evaluated');
});
test('overlapping bands go to separate rows', () => {
  const {placed} = placeFindings(snap);
  assert.deepEqual(packRows(placed), [0, 0, 0]);
  const two = placeFindings({...snap, findings: [range, fnd('r2', 'Failed', [ev('xdoc.tcs_ref_row', '{"from": "11+500", "to": "11+700"}')])]}).placed;
  assert.deepEqual(packRows(two), [0, 1]);
});
test('corridor chips use the live doc id only when the SHA matches', () => {
  assert.deepEqual(corridorDocId(corridor, snap), {docId: 'rev-b', stale: false});
  const other = {...snap, findings: [fnd('x', 'Failed', [ev('l', null, {revision_sha256: 'sha-other', doc_id: 'rev-new'})])]};
  assert.deepEqual(corridorDocId(corridor, other), {docId: 'old-rev', stale: true});
  assert.deepEqual(corridorDocId(corridor, null), {docId: 'old-rev', stale: false});
});
test('what each document says at a chainage, with a page for every value', () => {
  const {placed} = placeFindings(snap);
  const {rows, here} = whatDocsSay(corridor, placed, 11.3, 'rev-b');
  assert.deepEqual(rows.map(r => r.what), ['Cross-section (TCS)', 'Pavement reconstruction', 'Structures within 150 m', 'Junctions within 150 m']);
  assert.match(rows[0].says, /TCS-1, 10\+000 to 11\+500/);
  assert.deepEqual(rows[0].sources[0], {doc: 'Syn B', page: 3, cell: 'TCS', docId: 'rev-b'});
  assert.equal(rows[2].sources[0].page, 7);
  assert.equal(rows[3].says, 'None');
  assert.deepEqual(here.map(p => p.finding.id), ['r1']);
  const ph = whatDocsSay(null, placed, 11.3, null);
  assert.equal(ph.rows[0].placeholder, true);
});
test('chips read in words, never raw JSON', async () => {
  const {readable, chipsFor} = await import('../src/corridor/brief.ts');
  assert.equal(readable(range.evidence[0]), 'row 2: 11+200 to 11+900, TCS-7A');
  assert.equal(readable(range.evidence[1]), 'TCS row 6: 11+000 to 11+500');
  assert.equal(readable(wide.evidence[0]), 'Box Culvert = 9');
  assert.equal(readable(point.evidence[1]), 'MSA table location = Location: Ch. 10+400 (Near X)');
  const c = chipsFor(range)[0];
  assert.deepEqual([c.doc, c.page, c.docId], ['Syn B', 5, 'rev-b']);
});

test('shortDoc drops any highway number, not only NH-753B (audit 13 Dec 2026)', async () => {
  const {shortDoc} = await import('../src/corridor/brief.ts');
  assert.equal(shortDoc('NH 753B - Pavement Design Report.pdf'), 'Pavement Design Report');
  assert.equal(shortDoc('NH-48 Traffic Survey Report.pdf'), 'Traffic Survey Report');
  assert.equal(shortDoc('Schedule B (NH-16).pdf'), 'Schedule B');
  assert.equal(shortDoc('NH 7.pdf'), 'NH 7');
});
