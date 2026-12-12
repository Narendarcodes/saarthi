// Spec 13 (A1 citations + A2 panel shell), replay answers only. node --experimental-strip-types --test tests/spec13.test.ts
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {NOT_VERIFIED, groupCitations, markerLabel, toCitedAnswer} from '../src/ask/citations.ts';
import {toParts} from '../src/ask/toolAnswer.ts';
import {MAX_THREADS, clearThreads, lastThread, listThreads, saveThread, threadTitle} from '../src/ask/threads.ts';
import {runTool, suggestionsFor} from '../src/ask/runTool.ts';

const src = (p: string) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8');

// Owner 13 Dec 2026: the latest spec wins. Spec 15 (Gemini-style Ask) replaced these Spec 13 panel contracts.
const SUPERSEDED = 'superseded by Spec 15 Gemini-style Ask (owner 13 Dec 2026: latest wins)';

test('AC13.1 every sourced tool-answer part becomes a segment whose citation ids resolve', () => {
  const ev = toParts({name: 'dpr_evidence_search', args: {project: 'P1', query: 'traffic'}}, {abstained: false, results: [
    {clause_no: null, page: 153, chunk_type: 'table', text: 'Design traffic 30 msa', document: 'Reports__Main Report (R1).pdf', printed_page: '154'},
    {clause_no: null, page: null, chunk_type: 'text', text: 'A hit with no page', document: 'Reports__Main Report (R1).pdf'}]});
  const std = toParts({name: 'dpr_standards_search', args: {query: 'irc clause', edition: 'IRC:37-2018'}}, {abstained: false, results: [
    {clause_no: '6.2', page: 21, chunk_type: 'clause', text: 'Design period shall be 20 years.'}]});
  const a = toCitedAnswer([...ev, ...std]);
  const ids = new Set(a.citations.map(c => c.id));
  assert.equal(a.segments.length, 3);
  for (const s of a.segments) for (const id of s.citation_ids) assert.ok(ids.has(id), `${id} does not resolve`);
  // text is copied, never written: each segment equals what the tool returned
  assert.equal(a.segments[0].text, 'Design traffic 30 msa');
  assert.equal(a.segments[2].text, 'Design period shall be 20 years.');
  const [doc, , clause] = a.segments.map(s => s.citation_ids.map(id => a.citations.find(c => c.id === id)!));
  assert.equal(doc[0].kind, 'doc');
  assert.equal(doc[0].locator.page, 154);
  assert.equal(markerLabel(doc), 'Main Report R1 p. 154');
  assert.equal(clause[0].kind, 'standard');
  assert.equal(markerLabel(clause), 'IRC:37-2018 cl. 6.2');
  // a part without sources: an unmarked segment plus the Not verified note
  assert.deepEqual(a.segments[1].citation_ids, []);
  assert.equal(a.unverified, true);
  assert.equal(NOT_VERIFIED, 'Not verified against project documents.');
});

test('AC13.1 several sources: first label + N; grouped as documents, standards, checks, observations', () => {
  const a = toCitedAnswer([
    {kind: 'FindingList', items: [{id: 'R1', severity: 'Major', text: 'Failed · CBR'}], sources: [{doc: 'Pavement.pdf', page: 3}, {doc: 'Traffic.pdf', page: 9}, {doc: 'Traffic.pdf', page: 10}]},
    {kind: 'ObservationDraft', severity: 'Minor', text: 'Revise CBR', sources: [{doc: 'Pavement.pdf', page: 3}]},
    {kind: 'FindingCards', items: [{id: 'R2', state: 'FAIL', title: 'MSA mismatch', message: '', values: [{label: 'MSA', value: '30', source: {doc: 'Traffic.pdf', page: 9}}]}]},
  ]);
  const first = a.segments[0].citation_ids.map(id => a.citations.find(c => c.id === id)!);
  assert.equal(markerLabel(first), 'Pavement p. 3 + 2');
  assert.deepEqual(groupCitations(a.citations).map(g => g.label), ['Checks', 'Observations']);
  assert.equal(a.unverified, false);
  assert.equal(markerLabel([]), '');
  assert.equal(markerLabel(toCitedAnswer([{kind: 'EvidenceCard', title: 't', text: 'x', sources: [{doc: 'Reports__NH 753B Traffic Survey Report.pdf (R0)', page: 134}]}]).citations), 'NH 753B Traffic Survey Report R0 p. 134');
});

test('AC13.2 Ask marker CSS: no background, border or pill radius; colour is --sa-muted', () => {
  const css = src('ask/a1a2.css');
  const rule = css.match(/\n\.sa-cite \{([^}]*)\}/)![1];
  assert.match(rule, /background: none/);
  assert.match(rule, /border: 0/);
  assert.match(rule, /border-radius: 0/);
  assert.match(rule, /font-size: 12px/);
  assert.match(rule, /color: var\(--sa-muted\)/);
  assert.match(css, /\.sa-cite:focus-visible \{ outline: 2px solid var\(--sa-accent\)/);
});

test('AC13.2 EvidenceChip is not imported or rendered anywhere under ask/', {skip: SUPERSEDED}, () => {
  for (const f of readdirSync(new URL('../src/ask/', import.meta.url))) {
    const s = src(`ask/${f}`);
    assert.doesNotMatch(s, /import\s*\{[^}]*\bEvidenceChips?\b[^}]*\}/, `${f} imports EvidenceChip`);
    assert.doesNotMatch(s, /<EvidenceChips?\b/, `${f} renders EvidenceChip`);
  }
  // chips stay outside Ask
  assert.match(src('evidence/EvidenceChip.tsx'), /export function EvidenceChip\(/);
});

test('AC13.4 marker is a focusable button labelled "Source: <label>"; Esc closes and returns focus', () => {
  const s = src('ask/CiteMarker.tsx');
  assert.match(s, /<button ref=\{btn\} type="button" className="sa-cite" aria-label=\{`Source: \$\{label\}`\}/);
  assert.match(s, /e\.key === 'Escape'\) \{ e\.stopPropagation\(\); close\(true\)/);
  assert.match(s, /if \(refocus\) btn\.current\?\.focus\(\)/);
});

const mem = () => {
  const m = new Map<string, string>();
  return {getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m};
};

test('AC13.5 threads: recent 5 per project, continue here, clear; project A never shows in project B', () => {
  const s = mem();
  for (let i = 1; i <= 7; i++) saveThread(s, 'A', {id: `a${i}`, title: threadTitle(`question ${i}`), updated: i, turns: [{q: i}]});
  saveThread(s, 'B', {id: 'b1', title: 'only in B', updated: 100, turns: []});
  const a = listThreads(s, 'A');
  assert.equal(a.length, MAX_THREADS);
  assert.deepEqual(a.map(t => t.id), ['a7', 'a6', 'a5', 'a4', 'a3']);
  assert.ok(!a.some(t => t.id === 'b1'));
  assert.deepEqual(listThreads(s, 'B').map(t => t.id), ['b1']);
  assert.equal(lastThread(s, 'A')!.id, 'a7');
  saveThread(s, 'A', {id: 'a3', title: 'question 3', updated: 50, turns: []});
  assert.equal(lastThread(s, 'A')!.id, 'a3');
  clearThreads(s, 'A');
  assert.deepEqual(listThreads(s, 'A'), []);
  assert.equal(listThreads(s, 'B').length, 1);
  assert.equal(threadTitle('  why   did\nit fail?  '), 'why did it fail?');
  assert.equal(threadTitle('x'.repeat(80)).length, 60);
  const broken = {getItem: () => { throw new Error('no'); }, setItem: () => { throw new Error('no'); }, removeItem: () => { throw new Error('no'); }};
  assert.deepEqual(listThreads(broken, 'A'), []);
  assert.doesNotThrow(() => saveThread(broken, 'A', {id: 'x', title: 'x', updated: 1, turns: []}));
});

test('AC13.5 threads live in session storage (spec 13 default), not local storage', {skip: SUPERSEDED}, () => {
  const s = src('ask/AskSidebar.tsx');
  assert.match(s, /globalThis\.sessionStorage/);
  assert.doesNotMatch(s, /localStorage/);
});

const call = {name: 'dpr_findings' as const, args: {project: 'P1'}};

test('AC13.6 Stop aborts a running tool call within 1 s and reports it stopped', async () => {
  const ac = new AbortController();
  const hang = (_u: string, init: RequestInit) => new Promise<never>((_, rej) => init.signal!.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError'))));
  const t0 = Date.now();
  const p = runTool(call, hang, ac.signal);
  setTimeout(() => ac.abort(), 50);
  assert.deepEqual(await p, {stopped: true});
  assert.ok(Date.now() - t0 < 1000);
  // a tool that ignores the signal is still cut off at once
  const ac2 = new AbortController();
  const p2 = runTool(call, () => new Promise(() => {}), ac2.signal);
  ac2.abort();
  assert.deepEqual(await p2, {stopped: true});
});

test('AC13.6 answer and error states (error offers Retry)', {skip: SUPERSEDED}, async () => {
  const ok = await runTool(call, async () => ({json: async () => ({ok: true, result: {findings: []}})}), new AbortController().signal);
  assert.deepEqual(ok, {ok: true, result: {findings: []}});
  const bad = await runTool(call, async () => ({json: async () => ({ok: false, error: 'engine down'})}), new AbortController().signal);
  assert.deepEqual(bad, {ok: false, error: 'engine down'});
  const thrown = await runTool(call, async () => { throw new Error('offline'); }, new AbortController().signal);
  assert.equal('ok' in thrown && thrown.ok, false);
  const s = src('ask/AskSidebar.tsx');
  assert.match(s, /<b>Stopped<\/b><button type="button" className="sa-shell__btn" onClick=\{\(\) => retry\(t\)\}>Retry<\/button>/);
  assert.match(s, /onClick=\{\(\) => stop\(t\.id\)\}>Stop<\/button>/);
  assert.match(s, /Not answered: \{t\.error\}<\/Text>\s*<button type=\"button\" className=\"sa-shell__btn\" onClick=\{\(\) => retry\(t\)\}>Retry/);
  assert.match(s, /const retry = \(t: Turn\) => \{ setTurns\(ts => ts\.filter\(x => x\.id !== t\.id\)\); onSubmit\(t\.question\); \}/);
});

test('A2.2 empty state: three suggestions chosen by the screen', () => {
  for (const sc of ['home', 'evaluation-centre', 'report', 'irc-checks', undefined]) assert.equal(suggestionsFor(sc).length, 3);
  assert.notDeepEqual(suggestionsFor('irc-checks'), suggestionsFor('home'));
  assert.deepEqual(suggestionsFor('letter'), suggestionsFor('report'));
});

test('AC13.7 the panel is absent while Settings / Model Hub is open (checked on the hash route)', () => {
  const app = src('App.tsx');
  assert.match(app, /const settingsOpen = hashRoute\.kind === 'workspace' && \(hashRoute\.screen === 'settings' \|\| hashRoute\.screen === 'model-hub'\)/);
  assert.match(app, /const askAllowed = !settingsOpen && /);
  assert.match(app, /const showAsk = askOpen && askAllowed/);
});

test('AC13.9 new CSS uses --sa-* tokens only', () => {
  const css = src('ask/a1a2.css').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i);
  for (const m of css.matchAll(/var\(--([a-z0-9-]+)\)/g)) assert.match(m[1], /^sa-/, `--${m[1]} is not a spec 07 token`);
});

test("AC13.5 the Ask panel remounts per project, so a switch cannot save project A's chat under project B", {skip: SUPERSEDED}, () => {
  const app = src("App.tsx");
  assert.match(app, /<AskSidebar key=\{route\.kind === .project. \? route\.projectId : ._workspace.\}/);
  assert.match(src("ask/AskSidebar.tsx"), /return \(\) => m\.forEach\(a => a\.abort\(\)\)/);
});
