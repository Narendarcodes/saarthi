// Spec 15 (Ask Saarthi, Gemini-style): one test per AC. node --experimental-strip-types --test tests/spec15.test.ts
import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as g from '../src/ask/gemini.ts';
import {followUpsFromParts} from '../src/ask/followUps.ts';
import {askStatus} from '../src/ask/status.ts';

const mem = () => { const m = new Map<string, string>(); return {getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v)}; };
const src = (doc: string, page = 3, extra = {}) => ({doc, page, ...extra});
const lead = {kind: 'EvidenceCard', title: 'Answer', text: 'Two checks failed.', sources: [src('Reports__Traffic Survey Report.pdf (R0)', 134)]} as never;
const cards = {kind: 'FindingCards', items: [{id: 'T2P-01', state: 'FAIL', title: 'VDF', message: '', values: []}], sources: [src('Pavement Design Report (R0)', 12), src('IRC:99-2099', 1)]} as never;
const draft = {kind: 'ObservationDraft', severity: 'major', text: 'VDF differs.', sources: [src('Pavement Design Report (R0)', 12)]} as never;
const resolve = (s: {doc: string}) => (s.doc.startsWith('IRC:99') ? null : `id:${s.doc}`);

test('AC15.1 expand to a full-width view (max 760 px) and back; mode remembered', () => {
  const s = mem();
  assert.equal(g.readAskMode(s), 'panel');
  g.writeAskMode(s, g.toggleAskMode('panel'));
  assert.equal(g.readAskMode(s), 'expanded');
  assert.equal(g.toggleAskMode('expanded'), 'panel');
  assert.equal(g.EXPANDED_MAX_PX, 760);
});

test('AC15.2 empty state: greeting with display name, context line, 4 cards from open checks', () => {
  assert.equal(g.greeting('Narendar'), 'Hello, Narendar');
  assert.equal(g.greeting(''), 'Hello, there');
  assert.match(g.contextLine('Evaluation Centre', 'NH753B'), /Evaluation Centre for NH753B/);
  const c = g.suggestionCards('Evaluation Centre', [{id: 'T2P-01', state: 'FAIL'}, {id: 'XC-A01', state: 'REVIEW'}, {id: 'OK-1', state: 'PASS'}]);
  assert.equal(c.length, 4);
  assert.equal(c[0], 'Why did T2P-01 fail?');
  assert.ok(c.includes('Draft an observation for XC-A01'));
  assert.ok(!c.some(x => x.includes('OK-1')));
  assert.equal(g.suggestionCards('Home').length, 4);
});

test('AC15.3 composer: Enter sends, Shift+Enter newline, grows to 8 lines, send<->stop', () => {
  assert.equal(g.composerKey({key: 'Enter'}), 'send');
  assert.equal(g.composerKey({key: 'Enter', shiftKey: true}), 'newline');
  assert.equal(g.composerKey({key: 'Enter', isComposing: true}), null);
  assert.equal(g.composerKey({key: 'a'}), null);
  assert.equal(g.composerRows('a'), 1);
  assert.equal(g.composerRows('a\nb\nc'), 3);
  assert.equal(g.composerRows('x\n'.repeat(20)), 8);
  assert.equal(g.sendButton(false).label, 'Send');
  assert.equal(g.sendButton(true).label, 'Stop');
});

test('AC15.4 turns: user right bubble; Saarthi full width, no bubble, avatar', () => {
  assert.deepEqual(g.turnLayout('user'), {align: 'end', bubble: true, avatar: false});
  assert.deepEqual(g.turnLayout('saarthi'), {align: 'stretch', bubble: false, avatar: true});
});

test('AC15.5 streamed lead; tag pills link to Evaluation Centre / KB / source; severity coloured', () => {
  const text = 'Two checks failed on the pavement design report today.';
  const ch = g.streamChunks(text);
  assert.ok(ch.length > 1);
  assert.equal(ch.join(''), text);
  assert.equal(g.tagHref({kind: 'check', label: 'T2P-01'}, 'p1'), '#/p/p1/evaluation-centre?check=T2P-01');
  assert.equal(g.tagHref({kind: 'clause', label: 'IRC:37 cl. 4.6'}, 'p1'), '#/p/p1/knowledge-base?q=IRC%3A37%20cl.%204.6');
  assert.equal(g.tagHref({kind: 'doc', label: 'Traffic'}, 'p1', d => `#/doc/${d}`), '#/doc/Traffic');
  assert.equal(g.severityTone('Major'), 'warning');
  assert.equal(g.severityTone('critical'), 'danger');
});

test('AC15.6 citations: numbered per section + footer; unresolvable = "Source not in library"', () => {
  const {cites, bySection} = g.numberSources([lead, cards], resolve);
  assert.deepEqual(cites.map(c => c.n), [1, 2, 3]);
  assert.equal(cites.find(c => c.doc.startsWith('IRC:99'))!.label, 'Source not in library');
  assert.equal(cites[0].resolved, true);
  assert.deepEqual(bySection, [[1], [2, 3]]);
  assert.equal(g.inlineMarkers(bySection[1]), '[2][3]');
});

test('AC15.7 "How I got this" names model or deterministic router + tools; collapsed by default', () => {
  const m = g.howIGotThis({model: 'mistral-small', calls: [{name: 'dpr_findings', sourced: 2}]});
  assert.equal(m.open, false);
  assert.deepEqual(m.lines, ['Model: mistral-small', 'Tool dpr_findings · 2 sources']);
  assert.equal(g.howIGotThis({viaTools: true, tool: 'dpr_findings'}).lines[0], 'Deterministic router (no language model)');
});

test('AC15.8 actions: copy carries sources; thumbs payload for Run history; Add to letter only on sourced drafts', () => {
  const {cites} = g.numberSources([lead, cards], resolve);
  const t = g.copyText([lead, cards], cites);
  assert.match(t, /^Two checks failed\./);
  assert.match(t, /Sources\n\[1\] Traffic Survey Report p\.134/);
  assert.match(t, /\[3\] IRC:99-2099 \(not in library\)/);
  const f = g.feedbackPayload(' Why? ', 'down', null, new Date('2026-12-13T00:00:00Z'));
  assert.deepEqual(f, {question: 'Why?', vote: 'down', model: null, at: '2026-12-13T00:00:00.000Z'});
  assert.equal(g.canAddToLetter([draft]), true);
  assert.equal(g.canAddToLetter([cards]), false);
});

test('AC15.9 follow-ups still come from the latest answer (keeps AC1.10)', () => {
  assert.deepEqual(followUpsFromParts([cards]).slice(0, 1), ['Which IRC clause covers T2P-01?']);
});

test('AC15.10 chat history per project: new chat, titled by first question, persisted, newest first', () => {
  const s = mem();
  const a = g.newThread<{question: string}>(1);
  assert.equal(a.title, 'New chat');
  g.saveThread(s, 'p1', {...a, turns: [{question: 'Why did T2P-01 fail?'}]}, 10);
  const b = g.newThread<{question: string}>(2);
  g.saveThread(s, 'p1', {...b, turns: [{question: 'Which clause?'}]}, 20);
  g.saveThread(s, 'p1', g.newThread(3), 30); // empty chats are not stored
  const list = g.readThreads<{question: string}>(s, 'p1');
  assert.deepEqual(list.map(x => x.title), ['Which clause?', 'Why did T2P-01 fail?']);
  assert.equal(g.readThreads(s, 'p2').length, 0, 'history is per project');
  assert.equal(g.threadTitle('x'.repeat(80)).length, 60);
});

test('AC15.11 honesty kept: offline banner, AC1.9 status unchanged', () => {
  assert.match(g.offlineBanner(false)!, /offline/);
  assert.equal(g.offlineBanner(true), null);
  assert.equal(askStatus({llm: 'm', llm_ok: true}).label, 'Connected');
  assert.equal(askStatus({llm: 'm'}).label, 'Checking model…');
});

test('AC15.12 no Ask on Model Hub', () => {
  assert.equal(g.askAllowedOn('Model Hub'), false);
  assert.equal(g.askAllowedOn('model-hub'), false);
  assert.equal(g.askAllowedOn('Evaluation Centre'), true);
});

test('AC15.8 Add to letter: letter screen reads only a sourced pending draft, and Dismiss clears it', () => {
  const m = new Map<string, string>();
  const kv = {getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k)};
  assert.equal(g.readPendingDraft(kv), null);
  kv.setItem(g.LETTER_PENDING_KEY, '{bad json');
  assert.equal(g.readPendingDraft(kv), null);
  kv.setItem(g.LETTER_PENDING_KEY, JSON.stringify({kind: 'ObservationDraft', severity: 'Major', text: 'VDF differs', sources: []}));
  assert.equal(g.readPendingDraft(kv), null, 'unsourced draft is not shown');
  kv.setItem(g.LETTER_PENDING_KEY, JSON.stringify({kind: 'ObservationDraft', severity: 'Major', text: ' VDF differs ', sources: [{doc: 'Traffic.pdf', page: 134}]}));
  assert.deepEqual(g.readPendingDraft(kv), {severity: 'Major', text: 'VDF differs', sources: [{doc: 'Traffic.pdf', page: 134}]});
  g.clearPendingDraft(kv);
  assert.equal(g.readPendingDraft(kv), null);
});

test('AC15.8 thumbs: the ask-log bridge keeps a valid vote and drops anything else', async () => {
  const {askLogArgs} = await import('../server/asklog.mjs');
  assert.deepEqual(askLogArgs({question: 'q', feedback: g.feedbackPayload('q', 'down', null)}, 'Officer A', 'P1').args.feedback, {vote: 'down'});
  assert.equal(askLogArgs({question: 'q', feedback: {vote: 'meh'}}, 'Officer A', 'P1').args.feedback, null);
  assert.equal(askLogArgs({question: 'q'}, 'Officer A', 'P1').args.feedback, null);
});

// Gemini parity pass (owner recording 10 Dec 2026): source pill, All sources sheet, and the panel's Gemini layout.
import {numberSourcesForSheet, sourcePill} from '../src/ask/sourcesSheet.ts';
import {readFileSync as readGem} from 'node:fs';
test('Gemini parity: source pill reads "first doc + N" and the sheet numbers each page once', () => {
  assert.equal(sourcePill([src('Reports__Traffic Survey Report.pdf (R0)', 1), src('Reports__Traffic Survey Report.pdf (R0)', 2), src('Pavement Design Report (R0)', 12)]), 'Traffic Survey Report + 1');
  assert.equal(sourcePill([]), null);
  const sheet = numberSourcesForSheet([lead, cards, draft]);
  assert.deepEqual(sheet.map(c => c.n), [1, 2, 3]);
  assert.equal(sheet[0].title, 'Traffic Survey');
  assert.equal(sheet[0].where, 'p. 134');
  assert.ok(sheet.every(c => c.resolved));
});
test('Gemini parity: panel has the Gemini header, menus, starters, composer and action row', () => {
  const s = readGem(new URL('../src/ask/AskSidebar.tsx', import.meta.url), 'utf8');
  for (const t of ['G.greeting(auth.user?.name)', 'HalftoneShader motif="rangoli"', 'Pop-out chat', 'More chats', 'Settings and help', 'Move here', 'Sharing &lsquo;', 'To explore this further:',
    'Good response', 'Bad response', 'Redo', 'See response details', 'View sources', 'All sources', 'is AI and can make mistakes', 'Adapts to your question'])
    assert.ok(s.includes(t), t);
  assert.ok(!s.includes('motif="jaali"'), 'no halftone header strip; halftone only behind the greeting (owner 13 Dec)');
});
test('Item 6 (owner 13 Dec 2026): no halftone dots on the dashboard hero; the truck road scene stays', () => {
  const s = readGem(new URL('../src/screens/ProjectsHome.tsx', import.meta.url), 'utf8');
  assert.ok(!s.includes('HalftoneShader') && !s.includes('hy-halftone'), 'dashboard has no halftone layer');
  assert.ok(s.includes('<HighwayScene>'), 'truck road illustration kept');
});

test('Owner 13 Dec: the mascot acts out each generating phase (reading, searching, thinking, writing, wave)', () => {
  const step = (key: string, done: boolean) => ({key, done});
  assert.equal(g.mascotAction({pending: true, steps: []}), 'reading');
  assert.equal(g.mascotAction({pending: true, steps: [step('step-1', false)]}), 'reading');
  assert.equal(g.mascotAction({pending: true, steps: [step('step-1', true), step('tool-a', false)]}), 'searching');
  assert.equal(g.mascotAction({pending: true, steps: [step('tool-a', true), step('step-2', false)]}), 'thinking');
  assert.equal(g.mascotAction({pending: false}, true), 'writing');
  assert.equal(g.mascotAction({pending: false}, false, true), 'replying');
  assert.equal(g.mascotAction({pending: false}), 'idle');
});
