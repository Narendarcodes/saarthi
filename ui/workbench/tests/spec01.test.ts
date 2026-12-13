// Spec 01 (shell + Ask): acceptance-criteria tests. node --experimental-strip-types --test tests/spec01.test.ts
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {followUpsFromParts} from '../src/ask/followUps.ts';
import {shapeAnswer} from '../src/ask/sections.ts';
import {resolveDocId, normDoc} from '../src/evidence/resolve.ts';
import {askStatus} from '../src/ask/status.ts';
import {ASK_WIDTH, clampAskWidth, readAskWidth, writeAskWidth} from '../src/ask/askPanel.ts';

const src = (doc: string, page = 3, extra = {}) => ({doc, page, ...extra});
const cards = {kind: 'FindingCards', items: [
  {id: 'T2P-01', state: 'FAIL', title: 'VDF swap', message: '', values: []},
  {id: 'T2P-04', state: 'PASS', title: 'CBR', message: '', values: []},
  {id: 'XC-A01', state: 'REVIEW', title: 'Culverts', message: '', values: []},
], sources: [src('Pavement Design Report (R0)')]} as never;

test('AC1.10 follow-ups name what the latest answer returned, not a fixed list', () => {
  const f = followUpsFromParts([cards]);
  assert.deepEqual(f, ['Which IRC clause covers T2P-01?', 'Draft an observation for T2P-01', 'Why did XC-A01 fail?']);
  const g = followUpsFromParts([{kind: 'ClauseQuote', clause: 'IRC:37 cl. 4.6.1', quote: 'x', sources: [src('IRC:37-2018')]} as never]);
  assert.deepEqual(g, ['Does the DPR meet IRC:37 cl. 4.6.1?']);
  assert.notDeepEqual(f, g);
  assert.ok(followUpsFromParts([cards]).length <= 3);
});

test('AC1.12 answer is shaped: direct line first, then titled sections with tags', () => {
  const s = shapeAnswer([
    {kind: 'EvidenceCard', title: 'Answer', text: 'Two checks failed.', sources: [src('Reports__NH 753B Traffic Survey Report.pdf (R0)', 134)]} as never,
    cards,
    {kind: 'ValueCompare', label: 'T2P-01 · VDF', a: {doc: 'A', value: '3.84'}, b: {doc: 'B', value: '2.1'}, sources: [src('A'), src('B')]} as never,
  ]);
  assert.equal(s.lead, 'Two checks failed.');
  assert.deepEqual(s.sections.map(x => x.heading), ['From the reports', 'Checks', 'Values that disagree']);
  assert.ok(s.sections[1].tags.some(t => t.kind === 'check' && t.label === 'T2P-01'));
  // The lead's sources show once, as chips, not again as tags.
  assert.equal(s.sections[0].tags.length, 0);
  assert.ok(s.sections[2].tags.some(t => t.kind === 'doc' && t.label === 'A'));
});

test('AC1.11 a source without a document id resolves by document name', () => {
  const docs = [{id: 'd1', filename: 'Reports__NH 753B - Pavement Design Report.pdf'}, {id: 'd2', filename: 'Reports__NH 753B Traffic Survey Report.pdf'}];
  assert.equal(resolveDocId(src('Reports__NH 753B - Pavement Design Report (R0)'), docs), 'd1');
  assert.equal(resolveDocId(src('NH 753B Traffic Survey Report.pdf'), docs), 'd2');
  assert.equal(resolveDocId(src('IRC:58-2015'), docs), null);
  assert.equal(resolveDocId(src('x', 1, {docId: 'keep'}), docs), 'keep');
  assert.equal(normDoc('Reports__A (R1).pdf'), 'a');
});

test('AC1.9 "Connected" only after a live model check', () => {
  assert.equal(askStatus(null).label, 'Offline');
  assert.equal(askStatus({llm: 'm', llm_ok: false, llm_reason: 'key rejected (401)'}).label, 'Model offline');
  assert.equal(askStatus({llm: 'm', llm_ok: false}).useModel, false);
  assert.equal(askStatus({llm: 'm'}).label, 'Checking model…');
  assert.equal(askStatus({llm: 'm', llm_ok: true}).label, 'Connected');
  assert.equal(askStatus({llm: null}).useModel, false);
});

test('AC1.6 panel width is clamped to 320-720 and remembered', () => {
  const m = new Map<string, string>();
  const st = {getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v)};
  assert.equal(readAskWidth(st), ASK_WIDTH.def);
  writeAskWidth(st, 9999);
  assert.equal(readAskWidth(st), 720);
  writeAskWidth(st, 100);
  assert.equal(readAskWidth(st), 320);
  assert.equal(clampAskWidth(NaN), 380);
});

test('AC1.9 server probe: 401 means key rejected; cached; never returns the key', async () => {
  const {probeLlm, resetProbeCache} = await import('../server/llm-ask.mjs');
  resetProbeCache();
  let calls = 0;
  const cfg = {baseUrl: 'https://m.example', model: 'x', apiKey: 'SECRET'};
  const bad = await probeLlm({cfg, now: 1, fetchImpl: async (_u: string, i: {headers: Record<string, string>}) => { calls++; assert.equal(i.headers.authorization, 'Bearer SECRET'); return {ok: false, status: 401}; }});
  assert.deepEqual(bad, {ok: false, reason: 'key rejected (401)'});
  assert.ok(!JSON.stringify(bad).includes('SECRET'));
  await probeLlm({cfg, now: 2, fetchImpl: async () => { calls++; return {ok: true, status: 200}; }});
  assert.equal(calls, 1, 'cached within 5 minutes');
  const good = await probeLlm({cfg, now: 400_000, fetchImpl: async () => ({ok: true, status: 200})});
  assert.equal(good.ok, true);
  resetProbeCache();
  assert.deepEqual(await probeLlm({cfg: null}), {ok: null, reason: null});
});
