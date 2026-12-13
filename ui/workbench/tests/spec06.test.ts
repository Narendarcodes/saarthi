// node --experimental-strip-types --test tests/spec06.test.ts  (Spec 06 observation letter; synthetic data only, no NHAI data)
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buildChecks} from '../src/review/areas.ts';
import type {LogEntry} from '../src/review/decisions.ts';
import type {Snapshot, SnapshotFinding} from '../src/data/lineage.ts';
import {buildLetterDoc, identityFacts, letterParagraphs, orderFacts, templateNarrative, type IrcData, type Narrative} from '../src/review/letterDoc.ts';
import {pdfBytes} from '../src/register/pdf.ts';
import {docxBytes} from '../src/register/docx.ts';

const ev = (doc: string, page: number, label: string, raw: string | null, printed: string | null = null) => ({document: doc, doc_id: null, revision: 'R0', revision_sha256: 'x',
  pdf_page_index: page - 1, printed_page: printed, label, raw_value: raw, normalized_value: raw, unit: null, bbox: null, fact_status: 'verified', engine: null, extraction_mode: 'live', applicability: null});
let n = 0;
const fnd = (rule: string, state: string, message: string, evidence: ReturnType<typeof ev>[], computed: Record<string, unknown> = {}): SnapshotFinding =>
  ({id: `f${n++}`, state, severity: state === 'Failed' ? 'error' : 'info', message, review_status: 'open', rule_id: rule, rule_version: '1', title: `${rule} title`, module: 'T2P',
    approval_status: 'pending', internal_consistency: true, clause: null, evidence, lineage_problem: null, computed} as unknown as SnapshotFinding);

const TR = 'Reports__Syn Traffic.pdf', PV = 'Reports__Syn Pavement.pdf', MR = 'Reports__Syn Main.pdf', SB = 'Technical Schedules (PDF Files)__Syn Schedule B.pdf';
function sample() {
  return [
    fnd('T2P-01', 'Failed', 'VDF.lcv: a vs b', [ev(TR, 134, 'VDF lcv', '6.5', '79'), ev(PV, 15, 'VDF lcv', '0.02')], {a: '6.5', b: '0.02'}),
    fnd('T2P-01', 'Failed', 'VDF.bus: a vs b', [ev(TR, 134, 'VDF bus', '0.02', '79'), ev(PV, 15, 'VDF bus', '6.5')], {a: '0.02', b: '6.5'}),
    fnd('XDOC-01', 'Failed', 'Major Bridge: Syn Schedule B states 5; main_report Table 6-2 states 26', [ev(MR, 26, 'xdoc.structure_total X_MR_p026-r2', '{"type": "Major Bridge", "count": 26, "table": "Table 6-2"}'), ev(SB, 44, 'xdoc.structure_total X_SB_p044-r2', '{"type": "Major Bridge", "count": 5}')],
      {type: 'Major Bridge', counts: {'main_report:Table 6-2': 26, 'schedule_b:7.7 summary': 5}, severity: 'Major'}),
    fnd('XDOC-02', 'Failed', 'Main proposed structures: summary states 26 Minor Bridge but 0 rows are listed', [ev(MR, 26, 'xdoc.summary_count X_MR_p026-r3', '{"type": "Minor Bridge", "count": 26}')],
      {type: 'Minor Bridge', group: 'Main Report proposed structures', listed: 0, stated: 26, severity: 'Minor'}),
    fnd('XDOC-02', 'Failed', 'set aside by officer', [ev(SB, 10, 'xdoc.summary_count X_SA_p010-r1', '{"type": "Box Culvert", "count": 21}')], {listed: 0, stated: 21, severity: 'Major'}),
    fnd('T2P-02', 'Passed', 'ok', [ev(TR, 1, 'x', '1')]),
  ];
}
const snap = (fs: SnapshotFinding[]): Snapshot => ({schema: 'hyperion.workbench.v1', project: 'SYN', sample: false, summary: {findings: fs.length, by_state: {}, lineage_violations: 0}, findings: fs});
const e = (fid: string, decision: string, locked = true): LogEntry =>
  ({id: fid + decision, finding_id: fid, action: locked ? 'accept' : 'comment', corrected_value: {decision: decision as never, observation: null}, reviewer: 'o', reason: null, created_at: 'Thu 2026-12-10 4:00 PM IST (UTC+05:30)'});
const facts = identityFacts([
  {label: 'Design chainage to', raw_value: '172+900', filename: 'Reports__Syn Main.pdf', page: 9},
  {label: 'NH number', raw_value: 'NH-999X', filename: 'Reports__Syn Main.pdf', page: 1},
  {label: 'From', raw_value: 'Alpha', filename: 'Reports__Syn Main.pdf', page: 11},
  {label: 'To', raw_value: 'Beta', filename: 'Reports__Syn Main.pdf', page: 11},
  {label: 'Design chainage from', raw_value: '116+670', filename: 'Reports__Syn Main.pdf', page: 9},
]);
const irc: IrcData = {edition: 'IRC:37-2018', results: [
  {req_id: 'R/a', clause_no: '4.2.2', kind: 'judgement', strength: 'shall', plain: 'Growth rate per category.', verbatim: 'Traffic growth rates shall be established for each category of commercial vehicles.', state: 'Needs officer', checks: []},
  {req_id: 'R/b', clause_no: '4.3.1', kind: 'limit', strength: 'shall', plain: 'Design period at least 30 years.', verbatim: 'the pavement shall be designed for a minimum period of 30 years.', state: 'Failed',
    checks: [{fact: 'pavement.design_period', dpr: 20, op: '>=', irc: 30, ok: false, page: 32, doc: PV}]},
  {req_id: 'R/c', clause_no: '4.5.1.5', kind: 'lookup', strength: 'should', plain: 'LDF 0.75.', verbatim: 'x', state: 'Passed', checks: []},
  {req_id: 'R/d', clause_no: '4.6.1', kind: 'formula', strength: 'should', plain: 'Rejected draft.', verbatim: 'y', state: 'Failed', checks: []},
]};

function build(scope: 'open' | 'accepted', logPairs: [number, string][] = []) {
  n = 0;
  const fs = sample();
  const checks = buildChecks(snap(fs), null);
  const log = new Map(logPairs.map(([i, d]) => [fs[i].id, [e(fs[i].id, d)]]));
  return {fs, doc: buildLetterDoc({project: 'SYN', date: '10 December 2026', scope, checks, findings: fs, log, facts, irc, ircDecisions: {'R/d': {action: 'reject'}}})};
}

test('AC6.1 every observation carries severity, basis, DPR evidence with page, stated-vs-computed values and a required action', () => {
  const {doc} = build('open', [[4, 'disagree']]);
  assert.ok(doc.items.length >= 4);
  for (const it of doc.items) {
    assert.ok(['Critical', 'Major', 'Minor', 'Advisory'].includes(it.severity), it.id);
    assert.ok(it.severityBasis.length > 5);
    assert.ok(it.basis.kind === 'clause' ? it.basis.ref.includes('cl.') : it.basis.text.includes('Internal consistency'));
    assert.ok(it.action.length > 20);
  }
  const swap = doc.items.find(i => i.findingIds.length === 2)!;
  assert.equal(swap.severity, 'Critical');
  assert.match(swap.action, /interchanged LCV and Bus/);
  assert.deepEqual(swap.evidence.map(x => [x.doc, x.page, x.printed]), [['Syn Traffic', 134, '79'], ['Syn Pavement', 15, null], ['Syn Traffic', 134, '79'], ['Syn Pavement', 15, null]]);
  assert.match(swap.comparison[0], /Syn Traffic p\. 134 states 6\.5; Syn Pavement p\. 15 states 0\.02/);
  const x1 = doc.items.find(i => i.ruleIds[0] === 'XDOC-01')!;
  assert.match(x1.comparison[0], /main_report Table 6-2 states 26; schedule_b 7\.7 summary states 5/);
  assert.equal(x1.evidence[0].label, 'Major Bridge = 26 (Table 6-2)', 'structured values are readable, no raw JSON or row ids');
  const x2 = doc.items.find(i => i.ruleIds[0] === 'XDOC-02')!;
  assert.match(x2.comparison[0], /summary states 26 Minor Bridge; rows listed and counted: 0/);
  assert.equal(x2.severity, 'Minor', 'engine row severity wins over the family default');
});

test('AC6.2 scope: open draft marks undecided items; accepted-only keeps locked Accepts; Disagree / N/A always left out', () => {
  const open = build('open', [[2, 'accept_observation'], [4, 'disagree']]).doc;
  assert.equal(open.counts.setAside, 1);
  assert.ok(!open.items.some(i => i.statement.includes('set aside by officer')));
  assert.equal(open.items.find(i => i.ruleIds[0] === 'XDOC-01')!.status, 'Accepted by officer');
  assert.equal(open.items.find(i => i.ruleIds[0] === 'XDOC-02')!.status, 'Pending officer decision');
  const acc = build('accepted', [[2, 'accept_observation'], [4, 'not_applicable']]).doc;
  assert.deepEqual(acc.items.map(i => i.ruleIds[0]), ['XDOC-01']);
  assert.equal(acc.items[0].id, 'O1');
});

test('AC6.3 grouped by document, worst severity first, numbering continuous', () => {
  const {doc} = build('open');
  const order = ['Critical', 'Major', 'Minor', 'Advisory'];
  for (const g of doc.groups) for (let i = 1; i < g.items.length; i++) assert.ok(order.indexOf(g.items[i - 1].severity) <= order.indexOf(g.items[i].severity));
  assert.equal(doc.groups[0].doc, 'Syn Traffic');
  assert.deepEqual(doc.items.map(i => i.no), doc.items.map((_, k) => k + 1));
  assert.deepEqual(doc.items.map(i => i.id), doc.items.map((_, k) => `O${k + 1}`));
});

test('AC6.4 IRC requirements: failed + officer-judgement items carry the clause verbatim; passed and expert-rejected are left out', () => {
  const {doc} = build('open');
  const ircItems = doc.items.filter(i => i.basis.kind === 'clause');
  assert.deepEqual(ircItems.map(i => i.ruleIds[0]).sort(), ['R/a', 'R/b']);
  const failed = ircItems.find(i => i.ruleIds[0] === 'R/b')!;
  assert.equal(failed.basis.kind === 'clause' && failed.basis.verbatim, 'the pavement shall be designed for a minimum period of 30 years.');
  assert.equal(failed.severity, 'Major');
  assert.match(failed.comparison[0], /DPR 20 >= IRC 30 → does not meet/);
  assert.equal(ircItems.find(i => i.ruleIds[0] === 'R/a')!.status, 'For officer judgement');
  assert.equal(build('accepted').doc.items.filter(i => i.basis.kind === 'clause').length, 0, 'IRC items are not in an accepted-only letter until accepted');
});

test('AC6.5 structured sections and the template fallback label; identity facts in reading order with their pages', () => {
  const {doc} = build('open');
  assert.deepEqual(orderFacts(doc.identity).map(f => f.label), ['NH number', 'From', 'To', 'Design chainage from', 'Design chainage to']);
  assert.match(doc.subject, /for NH-999X, Alpha to Beta section/);
  const paras = letterParagraphs(doc, templateNarrative(doc, 'model offline'));
  const text = paras.map(p => (p.label ?? '') + p.text).join('\n');
  for (const s of ['Ref.: ', 'Date: 10 December 2026', 'Subject: ', 'Project particulars', 'Summary', 'Observations', 'Compliance', 'Yours faithfully,', '[Name and designation of reviewing officer]'])
    assert.ok(text.includes(s), s);
  assert.match(text, /from Alpha to Beta \(design chainage km 116\+670 to km 172\+900\)/);
  assert.match(text, /Template draft – LLM offline \(model offline\)/);
  assert.match(text, /Basis: IRC:37-2018 cl\. 4\.3\.1: “the pavement shall be designed/);
  assert.match(text, /Required action: /);
  assert.match(text, /DPR evidence: Syn Traffic p\. 134 \(printed 79\)/);
});

test('AC6.6 unverified (model) sentences are never exported; verified ones replace the template statement', () => {
  const {doc} = build('open');
  const nar: Narrative = {mode: 'llm', model: 'fake-model', dropped: 1, note: null,
    summary: [{text: 'Verified summary sentence.', refs: ['F1'], verified: true}, {text: 'Invented claim 99.', refs: [], verified: false, reason: 'no source cited'}],
    observations: {O1: [{text: 'The VDF values are interchanged.', refs: ['O1'], verified: true}]}};
  const text = letterParagraphs(doc, nar).map(p => (p.label ?? '') + p.text).join('\n');
  assert.ok(text.includes('Verified summary sentence.'));
  assert.ok(!text.includes('Invented claim'));
  assert.ok(text.includes('Observation: The VDF values are interchanged.'));
  assert.match(text, /Drafted with fake-model; every narrative sentence is tied to an observation or project fact.*1 unsupported sentence was dropped/);
});

test('AC6.7 real PDF and Word files from the document model (bold labels, A4, page footer), not a print of the screen', () => {
  const {doc} = build('open');
  const paras = letterParagraphs(doc, templateNarrative(doc, null));
  const pdf = Buffer.from(pdfBytes(paras, 'Observation letter · SYN')).toString('latin1');
  assert.ok(pdf.startsWith('%PDF-1.4'));
  assert.match(pdf, /\/F2 10 Tf [\d.]+ [\d.]+ Td \(Required action: \) Tj \/F1 10 Tf \(/, 'label is set bold, text continues in regular weight');
  assert.match(pdf, /\/MediaBox \[0 0 595\.28 841\.89\]/);
  assert.match(pdf, /page 1 of \d+/);
  const docx = Buffer.from(docxBytes(paras)).toString('latin1');
  assert.ok(docx.startsWith('PK'));
  assert.match(docx, /<w:b\/><w:sz w:val="20"\/><\/w:rPr><w:t xml:space="preserve">Required action: <\/w:t>/);
});

test('letter action for DPR vs Schedule names the structure and the Schedule from the facts (audit 13 Dec 2026)', async () => {
  const {actionFor} = await import('../src/review/letterDoc.ts');
  const e = (raw: object) => ({document: 'x.pdf', revision: 'R0', revision_sha256: 'a', pdf_page_index: 0, printed_page: null, label: 'xdoc.structure_count', raw_value: JSON.stringify(raw),
    normalized_value: null, unit: null, fact_status: 'verified', engine: null, extraction_mode: null, applicability: null});
  const f = {id: 'f', state: 'Failed', severity: 'error', message: 'm', review_status: 'open', rule_id: 'XDOC-SCH-01', rule_version: '1', title: 't', module: 'T2P', approval_status: 'p',
    internal_consistency: true, clause: null, lineage_problem: null, evidence: [e({type: 'Minor Bridge', count: '9', doc: 'main_report'}), e({type: 'Minor Bridges', count: '8', doc: 'schedule_c'})]};
  assert.equal(actionFor(['XDOC-SCH-01'], [f as never], false), 'Make the number of Minor Bridge in the DPR structures table agree with Schedule C (the contract scope), or state the change of scope and revise Schedule C.');
});
