// Spec 02 (Overview, Evaluation Centre, Run history): acceptance-criteria tests. Synthetic data only.
// node --experimental-strip-types --test tests/spec02.test.ts
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {buildSummary, summaryText, NOT_FOUND, type ProjectFact} from '../src/review/summary.ts';
import {groupSources, SOURCE_GROUPS} from '../src/review/sources.ts';
import {buildActions, mainResults, type ActionState} from '../src/review/overview.ts';
import {filterChecks} from '../src/review/evalFilter.ts';
import {EVAL_TABS, evalHref, hrefFor, parseHash} from '../src/routes.ts';
import {checkSides, citedCodes, libraryOf, missingStandards, valueText} from '../src/review/standards.ts';
import {PURPOSE} from '../src/review/purpose.ts';
import {pdfBytes, wrap, winAnsi} from '../src/register/pdf.ts';
import {fmtMs, groupByDay, parseActivity, toolFamily} from '../src/review/activity.ts';
import {answerSources, answerSummary, askLogPayload} from '../src/ask/askLog.ts';
import {askLogArgs} from '../server/asklog.mjs';
import type {Check} from '../src/review/areas.ts';

const src = (f: string) => readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8');
const fact = (key: string, v: string, page = 9, extra: Partial<ProjectFact> = {}): ProjectFact =>
  ({fact_key: key, raw_value: v, page, filename: 'Main Report.pdf', revision_label: 'R0', doc_id: 'd-main', ...extra});
const FULL = [
  fact('project.lanes_existing', '2', 1), fact('project.lanes_proposed', '4', 1), fact('project.nh_no', 'NH-999X', 1),
  fact('project.from', 'Alpha Border (Beta)', 11), fact('project.to', 'Gamma', 11), fact('project.chainage_start', '10+250'),
  fact('project.chainage_end', '42+900'), fact('project.state', 'Examplestate'), fact('project.report_stage', 'Draft DPR (Main Report)', 1),
  fact('project.report_date', 'March 2031', 1), fact('project.consultant', 'Example Engineers (P) Ltd.', 1), fact('project.design_length', '32.650', 26, {unit: 'km'}),
];

test('AC2.1 summary: two sentences from extracted facts, each with its source', () => {
  const s = buildSummary(FULL);
  assert.deepEqual(summaryText(s), [
    'Upgrading the existing 2-lane highway to 4 lanes on NH-999X from Alpha Border (Beta) to Gamma, design chainage km 10+250 to km 42+900, in Examplestate.',
    'This is the Draft DPR (Main Report) dated March 2031, prepared by Example Engineers (P) Ltd.; design length 32.650 km.',
  ]);
  assert.equal(s.missing.length, 0);
  assert.equal(s.found, s.total);
  // one chip per (document, page): p.1, p.11, p.9 for sentence one
  assert.deepEqual(s.sentences[0].sources.map(x => x.page), [1, 11, 9]);
  assert.ok(s.sentences[0].sources.every(x => x.docId === 'd-main' && x.doc === 'Main Report.pdf (R0)'));
  assert.match(s.sentences[1].sources.find(x => x.page === 26)!.cell!, /design length = 32\.650 km/);
});

test('AC2.1 summary: a value that was not extracted reads "not found in the DPR", never a guess', () => {
  const s = buildSummary(FULL.filter(f => !['project.state', 'project.chainage_end', 'project.lanes_proposed'].includes(f.fact_key)));
  const [one] = summaryText(s);
  assert.match(one, new RegExp(`state: ${NOT_FOUND}\\.$`));
  assert.match(one, new RegExp(`km design chainage end: ${NOT_FOUND}`));
  assert.match(one, new RegExp(`^Upgrading the highway \\(2, proposed lanes: ${NOT_FOUND}\\)`));
  assert.deepEqual(s.missing.sort(), ['project.chainage_end', 'project.lanes_proposed', 'project.state']);
  // an empty value counts as missing too
  assert.ok(buildSummary([fact('project.state', '  ')]).missing.includes('project.state'));
  // no facts at all: every slot says not found, nothing is invented
  const none = buildSummary([]);
  assert.equal(none.found, 0);
  assert.ok(summaryText(none).every(l => l.includes(NOT_FOUND)));
  assert.ok(none.sentences.every(x => x.sources.length === 0));
});

test('AC2.2 sources grouped by type in a fixed order, with pages and status; empty groups say so', () => {
  const docs = [
    {id: '1', filename: 'Reports__Traffic Survey Report.pdf', doc_type: 'traffic_report', revision_label: 'R0', page_count: 158, processing_status: 'ingested'},
    {id: '2', filename: 'Technical Schedules (PDF Files)__Schedule B (X).pdf', doc_type: 'schedule_b', revision_label: 'R0', page_count: 61, processing_status: 'ingested'},
    {id: '3', filename: 'Technical Schedules (PDF Files)__Schedule A (X).pdf', doc_type: 'schedule_a', revision_label: 'R0', page_count: 19, processing_status: 'registered'},
    {id: '4', filename: 'Reports__Main Report-R1.pdf', doc_type: 'main_report', revision_label: 'R0', page_count: 77, processing_status: 'ingested'},
    {id: '5', filename: 'plan_profile.pdf', doc_type: 'plan_profile', revision_label: 'R0', page_count: 83, processing_status: 'ingested'},
    {id: '6', filename: 'Typical Cross Sections__TCS Schedule (x).pdf', doc_type: 'tcs_schedule', revision_label: 'R0', page_count: 5, processing_status: 'ingested'},
    {id: '7', filename: 'Reports__Pavement Design Report.pdf', doc_type: 'pavement_report', revision_label: 'R0', page_count: 133, processing_status: 'ingested'},
  ];
  const g = groupSources(docs);
  assert.deepEqual(g.map(x => x.label), ['Main report', 'Traffic', 'Pavement', 'Schedules A–D', 'Drawings', 'Cost']);
  assert.deepEqual(SOURCE_GROUPS.slice(0, 6).map(x => x.label), g.map(x => x.label));
  const sched = g.find(x => x.id === 'schedules')!;
  assert.deepEqual(sched.docs.map(d => d.name), ['Schedule A (X)', 'Schedule B (X)']);
  assert.equal(sched.pages, 80);
  assert.equal(sched.docs[0].status, 'Registered, not read yet');
  assert.equal(sched.docs[0].ok, false);
  assert.deepEqual(g.find(x => x.id === 'drawings')!.docs.map(d => d.id), ['5', '6']);
  assert.equal(g.find(x => x.id === 'cost')!.docs.length, 0); // kept, and the screen says none is registered
  assert.ok(g.every(x => x.docs.every(d => d.id && d.pages >= 0)));  // each one opens by its revision id
});

const chk = (key: string, ruleId: string, result: Check['result'], extra: Partial<Check> = {}): Check => ({key, ruleId, title: `${ruleId} title`, message: '',
  area: 'other', result, proposed: false, clause: null, values: [{label: 'VDF', value: '2.1', source: {doc: 'Reports__Traffic.pdf (R0)', page: 5}},
    {label: 'VDF', value: '3.4', source: {doc: 'Reports__Pavement.pdf (R0)', page: 9}}], ...extra});
const CHECKS: Check[] = [
  chk('f1', 'XDOC-02', 'Failed'), chk('f2', 'XDOC-01', 'Failed'), chk('f3', 'TCS-C7', 'Failed'), chk('f4', 'XDOC-02', 'Failed'),
  chk('r1', 'T2P-03', "Couldn't confirm"), chk('p1', 'T2P-02', 'Passed'), chk('p2', 'TCS-01', 'Passed', {area: 'cross-sections'}),
  chk('x1', 'TCS-C1', 'Failed', {proposed: true}),
];

test('AC2.3 main results: counts and top 3 failed, each linking into the Evaluation Centre already filtered', () => {
  const m = mainResults(CHECKS, 'P 1', {count: 7, total: 15});
  assert.deepEqual(m.counts.map(c => [c.id, c.n]), [['Failed', 4], ['Needs review', 0], ["Couldn't confirm", 1], ['Passed', 2], ['Not checked', 7]]);
  assert.equal(m.total, 7);
  assert.equal(m.proposed, 1);   // a proposed corridor check is not an engine result
  assert.deepEqual(m.top.map(t => t.key), ['f1', 'f2', 'f3']);
  for (const c of m.counts.filter(c => c.id !== 'Not checked')) {
    const r = parseHash(c.href);
    assert.ok(r.kind === 'project' && r.screen === 'evaluation-centre' && r.tab === 'by-check' && r.query?.result === c.id && r.projectId === 'P 1');
    const shown = filterChecks(CHECKS.filter(x => !x.proposed), r.query!);
    assert.equal(shown.length, c.n);
    assert.ok(shown.every(x => x.result === c.id));
  }
  const top = parseHash(m.top[1].href);
  assert.ok(top.kind === 'project' && top.query?.check === 'f2' && top.query.result === 'Failed');
  assert.deepEqual(filterChecks(CHECKS, top.query!).map(c => c.key).includes('f2'), true);
  assert.equal(parseHash(m.counts[4].href).kind === 'project' && (parseHash(m.counts[4].href) as {tab?: string}).tab, 'by-document');
});

test('AC2.3 filter links: no result means open checks; area and document filters combine', () => {
  assert.deepEqual(filterChecks([CHECKS[4], ...CHECKS], {}).map(c => c.key), ['f1', 'f2', 'f3', 'f4', 'x1', 'r1', 'r1']);  // worst first, engine order kept
  assert.deepEqual(filterChecks(CHECKS, {result: 'All', area: 'cross-sections'}).map(c => c.key), ['p2']);
  assert.equal(filterChecks(CHECKS, {result: 'All', doc: 'Pavement'}).length, CHECKS.length);
  assert.equal(filterChecks(CHECKS, {result: 'All', doc: 'Nope'}).length, 0);
  const h = evalHref('P1', 'by-check', {result: "Couldn't confirm", area: 'other'});
  assert.deepEqual(parseHash(h), {kind: 'project', projectId: 'P1', screen: 'evaluation-centre', tab: 'by-check', query: {result: "Couldn't confirm", area: 'other'}});
});

const BASE: ActionState = {projectId: 'P1', failedUndecided: 28, failedTotal: 28, unconfirmed: 0, draftRules: 10,
  missingStandards: ['IRC:58-2015', ...Array.from({length: 16}, (_, i) => `IRC:${100 + i}-2020`)],
  model: {configured: true, ok: false, reason: 'key rejected (401)'}, accepted: 0};

test('AC2.4 your actions: a numbered to-do list computed from state, each with a button to the right screen', () => {
  const a = buildActions(BASE);
  assert.deepEqual(a.map(x => x.text), ['Decide 28 failed checks', 'Confirm 10 draft IRC rules',
    'Add IRC:58-2015 and 16 other cited standards to the Knowledge Base', 'Fix the model key']);
  assert.deepEqual(a.map(x => x.n), [1, 2, 3, 4]);
  assert.deepEqual(a.map(x => x.href), ['#/p/P1/evaluation-centre/by-check?result=Failed', '#/p/P1/irc-checks', '#/knowledge-base', '#/model-hub']);
  assert.ok(a.every(x => x.button && !/coming soon/i.test(x.button + x.text)));
  assert.match(a[3].why!, /key rejected \(401\)/);
});

test('AC2.4 your actions follow the state: done work disappears, new work appears', () => {
  const done = buildActions({...BASE, failedUndecided: 0, draftRules: 0, missingStandards: [], model: {configured: true, ok: true, reason: null}, accepted: 3});
  assert.deepEqual(done.map(x => x.text), ['Export the observation letter (3 accepted observations)']);
  assert.equal(done[0].href, '#/p/P1/letter');
  assert.deepEqual(buildActions({...BASE, failedUndecided: 1, draftRules: 1, missingStandards: ['IRC:58-2015'], model: {configured: false, ok: null, reason: null}}).map(x => x.text),
    ['Decide 1 failed check', 'Confirm 1 draft IRC rule', 'Add IRC:58-2015 to the Knowledge Base']);
  // decision log offline: still asks for the decisions, and says why the count may be high
  const off = buildActions({...BASE, failedUndecided: null, draftRules: null, missingStandards: [], model: {configured: false, ok: null, reason: null}});
  assert.equal(off[0].text, 'Decide 28 failed checks');
  assert.match(off[0].why!, /offline/);
  assert.deepEqual(buildActions({...BASE, failedUndecided: 0, failedTotal: 0, draftRules: 0, missingStandards: [], model: {configured: false, ok: null, reason: null}}), []);
  assert.equal(buildActions({...BASE, unconfirmed: 4})[1].text, "Look at 4 checks Saarthi couldn't confirm");
});

test('AC2.5 Evaluation Centre tabs; the old /corridor link opens By chainage; no Overview tab', () => {
  assert.deepEqual(EVAL_TABS.map(t => t.label), ['By check', 'By document', 'By chainage', 'BOQ']); // Spec 14 G4 adds BOQ
  assert.deepEqual(parseHash('#/p/P1/corridor'), {kind: 'project', projectId: 'P1', screen: 'evaluation-centre', tab: 'by-chainage', query: {}});
  assert.deepEqual(parseHash('#/p/P1/review-desk'), {kind: 'project', projectId: 'P1', screen: 'evaluation-centre', tab: 'by-check', query: {}});
  assert.deepEqual(parseHash('#/p/P1/evaluation-centre'), {kind: 'project', projectId: 'P1', screen: 'evaluation-centre', tab: 'by-check', query: {}});
  assert.equal(hrefFor({kind: 'project', projectId: 'P1', screen: 'corridor'}), '#/p/P1/corridor');
  const ec = src('screens/EvaluationCentre.tsx');
  assert.ok(!/>\s*Overview\s*</.test(ec) && !/'overview'/.test(ec));
  // Corridor is not a separate navigation item any more
  const routes = src('routes.ts');
  assert.match(routes, /\{id: 'corridor', label: 'Evaluation Centre', nav: false\}/);
});

test('AC2.6 + item 1 (owner 13 Dec 2026): sides read "Report says" / "IRC requires", or by document for a cross-document check; never A/B', () => {
  const s = checkSides({...CHECKS[0], clause: 'IRC:37-2018 cl. 4.6'});
  assert.equal(s.dpr.label, 'Report says');
  assert.equal(s.standard.label, 'IRC requires');
  assert.deepEqual(s.dpr.items.map(i => i.text), ['VDF: 2.1', 'VDF: 3.4']);
  assert.equal(s.standard.kind === 'standard' && s.standard.text, 'IRC:37-2018 cl. 4.6');
  // with no clause and no code the two sides are the two documents, not "Standard: No code clause"
  const x = checkSides(CHECKS[0]);
  assert.equal(x.standard.kind, 'compare');
  assert.notEqual(x.dpr.label, x.standard.label);
  assert.ok(/Traffic/.test(x.dpr.label) && /Pavement/.test(x.standard.label), `${x.dpr.label} / ${x.standard.label}`);
  // a row stored as JSON reads as words, every extracted value kept
  assert.equal(valueText('xdoc.tcs_ref_row X_SB_p026-r1', '{"label": "1", "from": "116+670", "to": "120+620", "tcs_id": "", "table": "Schedule B 5.4", "fid": "X"}'),
    'tcs ref row: row 1 · from 116+670 · to 120+620 · TCS id (blank) · Schedule B 5.4');
  assert.equal(valueText('VDF', '2.1'), 'VDF: 2.1');
  assert.equal(valueText('x', '{not json'), 'x: {not json');
  for (const f of ['screens/EvaluationCentre.tsx', 'screens/FindingDecision.tsx', 'review/standards.ts']) {
    assert.ok(!/\b(Source|Side|Value) [AB]\b/.test(src(f)), f);
  }
});

test('AC2.7 a code cited by a check but missing from the Knowledge Base is named inline', () => {
  const lib = libraryOf([{standard_id: 'IRC:37', edition: 'IRC:37-2018'}]);
  assert.deepEqual(citedCodes('per IRC:SP:84-2019 and IRC: 58 - 2015, MoRTH:400'), ['IRC:SP:84-2019', 'IRC:58-2015', 'MoRTH:400']);
  assert.deepEqual(missingStandards({clause: 'IRC:58-2015 cl. 3.2', title: 't', message: ''}, lib), ['IRC:58-2015']);
  assert.deepEqual(missingStandards({clause: 'IRC:37-2018 cl. 4.6', title: 'also IRC:37', message: ''}, lib), []);
  assert.deepEqual(missingStandards({clause: 'IRC:37-2012 cl. 4', title: '', message: ''}, lib), ['IRC:37-2012']); // other edition is not in the library
  assert.deepEqual(missingStandards({clause: null, title: 'Consistency', message: 'no code'}, lib), []);
  // the rule's governing-code line counts too (register basis), e.g. a traffic check governed by IRC:37 and IRC:108
  const basis = 'IRC:37-2018 / IRC:108-2015: design traffic must come from the adopted counts';
  assert.deepEqual(missingStandards({clause: null, title: 't', message: ''}, lib, basis), ['IRC:108-2015']);
  const s = checkSides({...CHECKS[0], values: CHECKS[0].values.slice(0, 1)}, basis);
  assert.equal(s.standard.kind === 'standard' && s.standard.text, 'IRC:37-2018 / IRC:108-2015');
  assert.match(s.standard.note!, /no clause linked yet/);
  assert.match(checkSides(CHECKS[0], basis).standard.note!, /governing code IRC:37-2018 \/ IRC:108-2015/);  // cross-document keeps its two document sides
  const ec = src('screens/EvaluationCentre.tsx');
  assert.match(ec, /Standard not in library: /);
  assert.match(ec, /screen: 'knowledge-base'/);
});

test('AC2.8 a one-line purpose under each screen title', () => {
  for (const k of ['evaluation', 'observations', 'letter', 'byChainage'] as const) {
    assert.ok(PURPOSE[k].length > 20 && PURPOSE[k].length <= 120 && !PURPOSE[k].includes('\n'), k);
  }
  assert.match(src('screens/EvaluationCentre.tsx'), /PURPOSE\.evaluation/);
  assert.match(src('screens/RegisterW5.tsx'), /PURPOSE\.observations/);
  assert.match(src('screens/LetterW6.tsx'), /PURPOSE\.letter/);
  assert.match(src('screens/CorridorW8.tsx'), /PURPOSE\.byChainage/);
});

test('AC2.9 exports: Observations = Excel only; Letter = Word + PDF with its own buttons', () => {
  const reg = src('screens/RegisterW5.tsx'), let_ = src('screens/LetterW6.tsx');
  assert.match(reg, /Export Excel/);
  assert.ok(!/window\.print|Export PDF|docx/i.test(reg));
  assert.match(let_, /Export Word \(\.docx/);
  assert.match(let_, /Export PDF \(/);
  assert.ok(!/xlsxBytes|Export Excel|XLSX_MIME/.test(let_));
  const paras = [{text: 'Observation letter', style: 'title' as const}, {text: 'Area: Traffic → Pavement', style: 'heading' as const},
    ...Array.from({length: 60}, (_, i) => ({text: `${i + 1}. VDF for LCV differs (2.1 vs 3.4) – see p. ${i}; a long sentence that must wrap across the line width to test it.`, style: 'item' as const}))];
  const bytes = pdfBytes(paras, 'Letter');
  const s = String.fromCharCode(...bytes);
  assert.ok(s.startsWith('%PDF-1.4') && s.trimEnd().endsWith('%%EOF'));
  const pages = Number(/\/Type \/Pages \/Kids \[[^\]]*\] \/Count (\d+)/.exec(s)![1]);
  assert.ok(pages >= 2, `pages ${pages}`);
  // xref offsets point at their objects
  const xref = Number(/startxref\n(\d+)/.exec(s)![1]);
  assert.ok(s.slice(xref).startsWith('xref'));
  const offs = [...s.slice(xref).matchAll(/^(\d{10}) 00000 n $/gm)].map(m => Number(m[1]));
  offs.forEach((o, i) => assert.ok(s.slice(o).startsWith(`${i + 1} 0 obj`), `obj ${i + 1}`));
  assert.match(s, /\(Area: Traffic -> Pavement\) Tj/);
  assert.match(s, /\\226 see p\. 0/);           // en dash in WinAnsi
  assert.match(s, /page 1 of \d+/);
  assert.deepEqual(winAnsi('a→b ₹'), [...'a->b Rs. '].map(c => c.charCodeAt(0)));
  assert.ok(wrap('word '.repeat(80), 'F1', 11, 451).length > 1);
});

test('AC2.10 Run history: Activity grouped by IST day, Telemetry rows with honest blanks', () => {
  const a = parseActivity({ok: true, result: {project: 'P1', counts: {events: 3, telemetry: 2},
    events: [
      {at: '2026-12-09T10:00:00+00:00', kind: 'import', title: 'Document registered', detail: '', sources: []},
      {at: '2026-12-10T08:50:00+00:00', kind: 'ask', title: 'Why?', detail: '2 checks failed.', sources: [{doc: 'A.pdf', page: 3, doc_id: null}]},
      {at: '2026-12-09T20:14:36+00:00', kind: 'decision', title: 'Officer decision', detail: '', sources: []}],
    telemetry: [{at: '2026-12-10T08:50:00+00:00', tool: 'ask · review tools', target: 'dpr_findings', ms: 640, status: 'ok', model: null, tokens: null},
      {at: '2026-12-09T19:00:00+00:00', tool: 'dpr_evidence_search', target: 'q', ms: null, status: 'ok', model: 'mock', tokens: 12}]}});
  assert.ok(a);
  const days = groupByDay(a!.events);
  // 20:14 UTC on 9 Dec is 01:44 IST on 10 Dec, so it sits with the 10 Dec question; newest first.
  assert.equal(days.length, 2);
  assert.deepEqual(days.map(d => d.events.map(e => e.kind)), [['ask', 'decision'], ['import']]);
  assert.equal(fmtMs(null), '—');
  assert.equal(fmtMs(640), '640 ms');
  assert.equal(fmtMs(215_000), '3 min 35 s');
  assert.deepEqual(a!.telemetry.map(t => toolFamily(t.tool)), ['Ask', 'Search']);
  assert.equal(parseActivity({ok: false}), null);
  assert.equal(parseActivity(null), null);
});

test('AC2.11 an Ask turn becomes one review-log entry: question, answer summary, sources, time, reviewer', () => {
  const parts = [
    {kind: 'EvidenceCard', title: 'Answer', text: 'Two checks failed.', sources: [{doc: 'Traffic.pdf (R0)', page: 134, docId: 'r1'}]},
    {kind: 'FindingCards', items: [{id: 'T2P-01', state: 'FAIL', title: 'x', message: '', values: [{label: 'VDF', value: '2', source: {doc: 'Pavement.pdf (R0)', page: 15}}]},
      {id: 'T2P-02', state: 'PASS', title: 'y', message: '', values: []}], sources: [{doc: 'Traffic.pdf (R0)', page: 134, docId: 'r1'}]},
  ] as never[];
  assert.equal(answerSummary(parts), 'Two checks failed. · 2 checks: 1 failed, 1 passed');
  assert.deepEqual(answerSources(parts), [{doc: 'Traffic.pdf (R0)', page: 134, doc_id: 'r1'}, {doc: 'Pavement.pdf (R0)', page: 15, doc_id: null}]);
  const p = askLogPayload({question: ' Which checks failed? ', parts, viaTools: true, model: 'some-model', tool: 'dpr_findings', ms: 640.4}, true);
  assert.deepEqual({...p, sources: p.sources.length}, {question: 'Which checks failed?', answer: 'Two checks failed. · 2 checks: 1 failed, 1 passed', sources: 2,
    mode: 'tools', model: null, tools: ['dpr_findings'], ms: 640, tokens: null, error: null});
  const err = askLogPayload({question: 'q', error: 'tool failed'}, true);
  assert.equal(err.answer, null);
  assert.equal(err.error, 'tool failed');
  // bridge: reviewer and project come from the bridge, never the page; bad bodies are refused
  const a = askLogArgs({...p, reviewer: 'Someone else', project: 'Other'}, 'Officer A', 'P1');
  assert.ok(a.ok);
  assert.equal(a.args.reviewer, 'Officer A');
  assert.equal(a.args.project, 'P1');
  assert.equal(a.args.question, 'Which checks failed?');
  assert.deepEqual(a.args.sources[0], {doc: 'Traffic.pdf (R0)', page: 134, doc_id: 'r1'});
  assert.equal(askLogArgs({question: ''}, 'Officer A', 'P1').ok, false);
  assert.equal(askLogArgs({question: 'q'}, 'Officer A', '').ok, false);
  assert.equal(askLogArgs({question: 'q', mode: 'x'}, 'Officer A', 'P1').args.mode, 'tools');
  const bridge = readFileSync(new URL('../server/dpr-bridge.mjs', import.meta.url), 'utf8');
  assert.match(bridge, /req\.url === '\/ask-log'/);
  assert.match(bridge, /askLogArgs\(b, (?:reviewerName|who)\(\), project\)/);
  assert.match(src('ask/AskSidebar.tsx'), /dprUrl\('\/ask-log'\)/);  // T8.5: /api/dpr[/p/:project]/ask-log
});

test('AC2.10 tokens are recorded only when the model reports them', async () => {
  const {askLlm} = await import('../server/llm-ask.mjs');
  const cfg = {baseUrl: 'http://fake', model: 'fake', apiKey: 'injected'};
  const ctx = {project: 'SYN1', edition: 'IRC:37-2018'};
  const mk = (message: object, usage?: object) => ({ok: true, json: async () => ({choices: [{message}], ...(usage ? {usage} : {})})});
  const two = [mk({content: '', tool_calls: [{id: 't1', function: {name: 'dpr_evidence_search', arguments: '{"query":"q"}'}}]}, {total_tokens: 120}),
    mk({content: '{"answer":[{"text":"x","sources":[]}]}'}, {total_tokens: 30})];
  const run = async () => ({ok: true, result: {abstained: true, results: []}});
  const out = await askLlm('q', ctx, run, {cfg, fetchImpl: async () => two.shift(), log: () => {}});
  assert.equal(out.tokens, 150);
  const none = await askLlm('q', ctx, run, {cfg, fetchImpl: async () => mk({content: '{"answer":[{"text":"x"}]}'}), log: () => {}});
  assert.equal(none.tokens, null);
  assert.equal(askLogPayload({question: 'q', parts: [], model: 'fake', tokens: 150}, true).tokens, 150);
});
