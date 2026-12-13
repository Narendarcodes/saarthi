// node --test tests/letter-llm.test.mjs  (Spec 06: LLM letter narrative + No-source-no-claim guard; fake chat endpoint, synthetic data)
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {checkSentence, claimNumbers, draftLetter, guardDraft, letterPrompt, LETTER_SYSTEM} from '../server/letter-llm.mjs';

const input = {
  project: 'SYN', counts: '2 observations: 1 Critical, 1 Major',
  facts: [{id: 'F1', label: 'NH number', value: 'NH-999X'}, {id: 'F2', label: 'Design chainage to', value: '172+900'}],
  items: [
    {id: 'O1', severity: 'Critical', status: 'Pending officer decision', title: 'VDF swapped', statement: 'VDF for LCV and Bus are swapped.',
      basis: 'Internal consistency check', comparison: ['VDF lcv: Traffic p. 134 states 6.528; Pavement p. 15 states 0.017.'], evidence: ['Traffic p. 134 VDF lcv = 6.528'], action: 'Correct it.'},
    {id: 'O2', severity: 'Major', status: 'Pending officer decision', title: 'Major Bridge count', statement: 'Major Bridge: 26 vs 5.',
      basis: 'Internal consistency check', comparison: ['Major Bridge: Table 6-2 states 26; summary states 5.'], evidence: [], action: 'Reconcile.'},
  ],
};
const prompt = letterPrompt(input);

test('prompt carries only ids, structured values and the counts fact; the system prompt demands refs and forbids outside knowledge', () => {
  assert.deepEqual(prompt.facts.map(f => f.id), ['F1', 'F2', 'C1']);
  assert.deepEqual(Object.keys(prompt.items[0]).sort(), ['action', 'basis', 'evidence', 'finding', 'id', 'severity', 'status', 'title', 'values']);
  assert.match(LETTER_SYSTEM, /Never add outside knowledge/);
  assert.match(LETTER_SYSTEM, /"refs"/);
});

test('guard: no refs, unknown ref, or a number absent from the cited source -> UNVERIFIED; sourced numbers pass', () => {
  const corpus = {O1: 'VDF lcv 6.528 0.017 p. 134', F2: 'Design chainage to 172+900'};
  assert.equal(checkSentence({text: 'The VDF is wrong.', refs: []}, corpus).verified, false);
  assert.match(checkSentence({text: 'x', refs: ['O9']}, corpus).reason, /unknown source O9/);
  assert.match(checkSentence({text: 'The LCV VDF is 7.1.', refs: ['O1']}, corpus).reason, /number not in cited source: 7\.1/);
  assert.equal(checkSentence({text: 'The Traffic Survey Report (p. 134) gives 6.528 against 0.017.', refs: ['O1']}, corpus).verified, true);
  assert.equal(checkSentence({text: 'The road ends at km 172+900.', refs: ['F2']}, corpus).verified, true);
  assert.equal(checkSentence({text: 'The road ends at km 172+898.', refs: ['F2']}, corpus).verified, false);
});

test('guard: a sentence filed under O2 that does not cite O2 is flagged; bad JSON returns null', () => {
  const g = guardDraft(JSON.stringify({summary: [{text: 'NH-999X has 2 observations.', refs: ['F1', 'C1']}],
    observations: {O1: [{text: 'LCV 6.528 vs 0.017.', refs: ['O1']}], O2: [{text: 'LCV 6.528.', refs: ['O1']}]}}), prompt);
  assert.equal(g.summary[0].verified, true);
  assert.equal(g.observations.O1[0].verified, true);
  assert.equal(g.observations.O2[0].verified, false);
  assert.equal(g.dropped, 1);
  assert.equal(guardDraft('not json', prompt), null);
  assert.ok(guardDraft('```json\n{"summary":[],"observations":{}}\n```', prompt), 'code fences tolerated');
});

test('draftLetter: one chat call, temperature 0, JSON mode, tokens and model returned; HTTP error throws (page falls back to the template)', async () => {
  let sent;
  const fetchImpl = async (url, init) => { sent = {url, body: JSON.parse(init.body), auth: init.headers.authorization};
    return {ok: true, json: async () => ({usage: {total_tokens: 1234}, choices: [{message: {content: JSON.stringify({summary: [{text: 'NH-999X reviewed.', refs: ['F1']}], observations: {O1: [{text: 'Swapped: 6.528 and 0.017.', refs: ['O1']}]}})}}]})}; };
  let t = 1000;
  const out = await draftLetter(input, {cfg: {baseUrl: 'http://fake/v1', model: 'fake-small', apiKey: 'k'}, fetchImpl, now: () => (t += 250)});
  assert.equal(sent.url, 'http://fake/v1/chat/completions');
  assert.equal(sent.body.temperature, 0);
  assert.deepEqual(sent.body.response_format, {type: 'json_object'});
  assert.equal(sent.body.messages[1].content.includes('%PDF'), false);
  assert.equal(out.model, 'fake-small'); assert.equal(out.tokens, 1234); assert.equal(out.ms, 250);
  assert.equal(out.observations.O1[0].verified, true);
  await assert.rejects(draftLetter(input, {cfg: {baseUrl: 'http://fake', model: 'm', apiKey: 'k'}, fetchImpl: async () => ({ok: false, status: 401, text: async () => 'Unauthorized'})}), /LLM HTTP 401/);
  await assert.rejects(draftLetter(input, {cfg: null}), /no LLM configured/);
});

test('R4 (owner 13 Dec 2026): single digits are checked, ID tokens are not, and a number is matched whole', () => {
  const corpus = {O3: 'VUP count: Schedule B states 2 VUPs; Main Report p. 134 states 2.', F1: 'NH number NH-753B'};
  const bad = checkSentence({text: '3 VUPs are missing.', refs: ['O3']}, corpus);
  assert.equal(bad.verified, false);
  assert.match(bad.reason, /number not in cited source: 3/);           // not found inside "134"
  assert.equal(checkSentence({text: '2 VUPs are missing.', refs: ['O3']}, corpus).verified, true);
  assert.equal(checkSentence({text: 'O3: NH-753B shows 2 VUPs (see T2P-12, S2, TCS-C7).', refs: ['O3', 'F1']}, corpus).verified, true);
  assert.deepEqual(claimNumbers('O3 says 3 VUPs at p. 134; T2P-12 and S2 cite 4.2 and 172+900'), ['3', '134', '4.2', '172+900']);
});
