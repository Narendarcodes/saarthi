// node --test tests/llm-ask.test.mjs  (synthetic data; fake chat endpoint; no model, no NHAI data)
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {askLlm, componentsFor, llmConfig, mintSources, nextSteps, scopedArgs, toLlmParts, ASK_SYSTEM_PROMPT} from '../server/llm-ask.mjs';

const ctx = {project: 'SYN1', edition: 'IRC:37-2018'};
const reply = message => ({ok: true, json: async () => ({choices: [{message}]})});

test('no LLM env -> null config (deterministic router stays the default)', () => {
  assert.equal(llmConfig({}), null);
  // T8.6: a local model runs keyless (no injected key); a remote one is blocked without both opt-ins.
  assert.deepEqual(llmConfig({HYPERION_LLM_BASE_URL: 'http://127.0.0.1:1/v1/', HYPERION_LLM_MODEL: 'm'}), {baseUrl: 'http://127.0.0.1:1/v1', model: 'm', apiKey: null, local: true});
  assert.equal(llmConfig({HYPERION_LLM_BASE_URL: 'http://x/v1/', HYPERION_LLM_MODEL: 'm'}), null);
});

test('scope comes from env, never from the model', () => {
  assert.deepEqual(scopedArgs('dpr_evidence_search', {query: 'q', project: 'OTHER'}, ctx), {project: 'SYN1', query: 'q'});
  assert.deepEqual(scopedArgs('dpr_standards_search', {query: 'cl. 4.5', edition: 'IRC:37-2012'}, ctx), {query: 'cl. 4.5', edition: 'IRC:37-2018'});
});

test('model-chosen tool call -> cited part; uncited sentence stays unsourced (UNVERIFIED)', async () => {
  const seen = [];
  const replies = [
    reply({content: '', tool_calls: [{id: 't1', function: {name: 'dpr_evidence_search', arguments: '{"query":"design traffic"}'}}]}),
    reply({content: '{"answer":[{"text":"Design traffic is 20 msa.","sources":["S1"]},{"text":"Made-up claim.","sources":["S9"]}]}'}),
  ];
  const out = await askLlm('design traffic?', ctx, async (n, a) => { seen.push([n, a]); return {ok: true, result: {abstained: false, results: [{page: 4, chunk_type: 'narrative', text: 'design traffic 20 msa'}]}}; },
    {cfg: {baseUrl: 'http://fake', model: 'fake', apiKey: 'injected'}, fetchImpl: async () => replies.shift(), log: () => {}});
  assert.deepEqual(seen, [['dpr_evidence_search', {project: 'SYN1', query: 'design traffic'}]]);
  assert.deepEqual(out.parts[0].sources, [{doc: 'SYN1 evidence', page: 5, cell: 'narrative'}]);
  assert.equal(out.parts[1].sources, undefined);
});

test('unparseable model text is unsourced', () => {
  assert.equal(toLlmParts('Hans Zimmer composed it.', {})[0].sources, undefined);
});

test('A21: system prompt routes check questions to dpr_findings first', () => {
  assert.match(ASK_SYSTEM_PROMPT(), /call dpr_findings FIRST/);
});

test('A21: finding sources carry docId + bbox + printed page so Ask chips open the evidence viewer', () => {
  const f = {state: 'FAIL', rule_id: 'T2P-01', title: 'VDF match', message: 'differs', lineage_problem: null,
    evidence: [{document: 'Traffic.pdf', revision: 'R0', pdf_page_index: 133, printed_page: '79', label: 'VDF', raw_value: '2.009', unit: null,
      doc_id: '11111111-2222-3333-4444-555555555555', bbox: [0.1, 0.2, 0.3, 0.25]}]};
  const m = mintSources('dpr_findings', {project: 'SYN1'}, {findings: [f]}, 0);
  assert.deepEqual(m.sources.S1, {doc: 'Traffic.pdf (R0)', page: 134, printed: '79', cell: 'T2P-01', docId: '11111111-2222-3333-4444-555555555555', bbox: [0.1, 0.2, 0.3, 0.25]});
  assert.match(m.digest, /VDF=2\.009 \(Traffic\.pdf p\.134\)/);
});

// Phase 2 (A25): generative components come from tool output; events stream in AG-UI order.
const synFinding = (rule, state, vals) => ({rule_id: rule, state, title: `${rule} title`, message: 'm', lineage_problem: null,
  evidence: vals.map(([label, v, page]) => ({document: 'Syn.pdf', revision: 'R0', pdf_page_index: page, label, raw_value: v, unit: null, doc_id: 'd1', bbox: [0, 0, 1, 1]}))});

test('A25: dpr_findings -> FindingCards (fail first) + ValueCompare for two-value findings; unsourced rows dropped', () => {
  const res = {findings: [synFinding('R-PASS', 'PASS', [['x', '1', 1]]), synFinding('R-FAIL', 'FAIL', [['a', '148+250', 25], ['b', '148+500', 17]]),
    {rule_id: 'R-NOSRC', state: 'FAIL', title: 't', message: 'm', evidence: [{document: 'Syn.pdf', label: 'z', raw_value: '9'}]}]};
  const parts = componentsFor('dpr_findings', res);
  assert.equal(parts[0].kind, 'FindingCards');
  assert.deepEqual(parts[0].items.map(i => i.id), ['R-FAIL', 'R-PASS']);
  assert.equal(parts[0].items[0].values[0].source.page, 26);
  assert.equal(parts[0].items[0].values[1].source.docId, 'd1');
  assert.equal(parts[1].kind, 'ValueCompare');
  assert.deepEqual([parts[1].a.value, parts[1].b.value], ['148+250', '148+500']);
  assert.deepEqual(componentsFor('dpr_facts', {facts: []}), []);
});

test('A25: askLlm emits RUN_STARTED, STEP, TOOL_CALL_START/RESULT, RUN_FINISHED with components, follow-ups and actions', async () => {
  const replies = [
    reply({content: '', tool_calls: [{id: 't1', function: {name: 'dpr_findings', arguments: '{}'}}]}),
    reply({content: '{"answer":[{"text":"One check failed.","sources":["S1"]}]}'}),
  ];
  const events = [];
  const out = await askLlm('Why did the checks fail?', ctx, async () => ({ok: true, result: {findings: [synFinding('R-FAIL', 'FAIL', [['a', '1', 2], ['b', '2', 3]])]}}),
    {cfg: {baseUrl: 'http://fake', model: 'fake', apiKey: 'injected'}, fetchImpl: async () => replies.shift(), log: () => {}, emit: e => events.push(e)});
  assert.deepEqual(events.map(e => e.type), ['RUN_STARTED', 'STEP_STARTED', 'TOOL_CALL_START', 'TOOL_CALL_RESULT', 'STEP_STARTED', 'STEP_FINISHED', 'RUN_FINISHED']);
  assert.equal(events[3].components[0].kind, 'FindingCards');
  assert.deepEqual(out.parts.map(p => p.kind), ['EvidenceCard', 'FindingCards', 'ValueCompare']);
  assert.ok(out.followUps.length >= 2);
  assert.deepEqual(out.actions.map(a => a.screen), ['evaluation-centre', 'corridor']);
  assert.deepEqual(nextSteps([]).actions, []);
});

test('statefix: sidecar states Failed/Inconclusive/Passed order fail first; no ValueCompare for Passed', () => {
  const res = {findings: [synFinding('R-P', 'Passed', [['a', '1', 1], ['b', '1', 2]]), synFinding('R-I', 'Inconclusive', [['x', '2', 3]]),
    synFinding('R-F', 'Failed', [['c', '20', 4], ['d', '21', 5]])]};
  const parts = componentsFor('dpr_findings', res);
  assert.deepEqual(parts[0].items.map(i => i.id), ['R-F', 'R-I', 'R-P']);
  assert.deepEqual(parts.filter(p => p.kind === 'ValueCompare').map(p => p.label.split(' ')[0]), ['R-F']);
});
