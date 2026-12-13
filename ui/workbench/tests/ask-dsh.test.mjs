// node --experimental-strip-types --test tests/ask-dsh.test.mjs
// Ask on the DSH `saarthi` preset (server/dsh-ask.mjs), its llm-ask fallback (askAnswer) and Ask uploads (server/upload.mjs).
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {mkdtempSync, readFileSync, existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {askDsh, dshTask, renderPatch, toDshParts, poolFor, PRESET_DIR} from '../server/dsh-ask.mjs';
import {askAnswer} from '../server/dpr-bridge.mjs';
import {safeName, isPdf, startUpload, uploadStatus} from '../server/upload.mjs';
import {applyUploadReply, runtimeLabel, uploadLabel} from '../src/ask/uploads.ts';

const FINDINGS = {findings: [
  {rule_id: 'T2P-01', state: 'Failed', title: 'VDF', message: 'VDF.bus: Traffic p134 = 0.017 vs Pavement p15 = 6.528',
    evidence: [{label: 'traffic', document: 'Traffic Survey Report.pdf', revision: 'R0', raw_value: '0.017', pdf_page_index: 133, doc_id: 'a'},
      {label: 'pavement', document: 'Pavement Design Report.pdf', revision: 'R0', raw_value: '6.528', pdf_page_index: 14, doc_id: 'b'}]},
  {rule_id: 'T2P-01', state: 'Failed', title: 'VDF', message: 'VDF.lcv: Traffic p134 = 6.528 vs Pavement p15 = 0.017',
    evidence: [{label: 'traffic', document: 'Traffic Survey Report.pdf', raw_value: '1.111', pdf_page_index: 133, doc_id: 'a'}]},
]};

test('the preset overlay declares one saarthi preset with only the read-only dpr tools (4 + 2 BOQ) and the dpr-checks / boq-checks skills', () => {
  const yml = readFileSync(join(PRESET_DIR, 'saarthi.patch.yml'), 'utf8');
  assert.match(yml, /name: '@deepseek-ai\/dsh-agent-preset'\n\s+config:\n\s+id: saarthi/);
  assert.match(yml, /tools: \[dpr_findings, dpr_facts, dpr_evidence_search, dpr_standards_search, dpr_boq_findings, dpr_boq_items\]/);
  for (const sk of ['dpr-checks', 'boq-checks']) {
    const body = readFileSync(join(PRESET_DIR, `skills/${sk}/SKILL.md`), 'utf8').split('---').slice(2).join('---').trim().split('\n');
    assert.ok(body.length <= 6, `${sk} skill body is ${body.length} lines`);
  }
  for (const off of ['tool-bash', 'tool-fs', 'tool-web', 'tool-subagent']) assert.match(yml, new RegExp(`- id: ${off}\\n  disabled: true`));
  assert.ok(existsSync(join(PRESET_DIR, 'skills/dpr-checks/SKILL.md')));
  const skill = readFileSync(join(PRESET_DIR, 'skills/dpr-checks/SKILL.md'), 'utf8').split('---').slice(2).join('---').trim().split('\n');
  assert.ok(skill.length <= 6, `dpr-checks skill body is ${skill.length} lines`);
  assert.match(readFileSync(join(PRESET_DIR, 'saarthi.patch.yml'), 'utf8'), /omitKeys: \[id,.*revision_sha256/s);
  assert.ok(!renderPatch(yml, '/x').includes('@PRESET_DIR@'));
  assert.match(renderPatch(yml, '/x'), /name: '\/x\/select-preset.ts'/);
});

test('each DSH answer line gets the sources of the finding it names', () => {
  const pool = poolFor('dpr_findings', {project: 'P'}, FINDINGS);
  const parts = toDshParts('- T2P-01: VDF.bus 0.017 vs 6.528 [Traffic p134, Pavement p15]\nSomething with no source', pool);
  assert.equal(parts.length, 2);
  assert.deepEqual(parts[0].sources.map(s => s.page), [134, 15]);
  // Owner 13 Dec 2026: parameter codes read as plain names on screen (matched on the code, shown in words).
  assert.equal(parts[0].text, 'T2P-01: Bus VDF 0.017 vs 6.528');
  assert.equal(parts[1].sources, undefined);
});

test('a line that names a finding by its quoted place name and number, without the rule id, still gets its pages', () => {
  const pool = poolFor('dpr_findings', {project: 'P'}, {findings: [{rule_id: 'T2P-03', state: 'Failed', message: 'Count location.msa: A p154 = Sagbara vs B p21 = 25.55',
    evidence: [{document: 'Traffic.pdf', pdf_page_index: 153, raw_value: 'Sagbara'}, {document: 'Pavement.pdf', pdf_page_index: 20, raw_value: '25.55'}]}]});
  const [part] = toDshParts('Location used for the MSA table: the Traffic Survey Report says Sagbara but the Pavement Design Report says 25.55.', pool);
  assert.deepEqual(part.sources.map(s => s.page), [154, 21]);
});

function fakeChild(lines, code = 0) {
  const child = new EventEmitter();
  child.stdout = new EventEmitter(); child.stderr = new EventEmitter();
  child.stdin = {end: () => setTimeout(() => { for (const l of lines) child.stdout.emit('data', JSON.stringify(l) + '\n'); child.emit('close', code); }, 0)};
  child.kill = () => {};
  return child;
}

test('a "[document, p. N-M]" citation picks the search hits of that document and page', () => {
  const pool = poolFor('dpr_evidence_search', {project: 'P'}, {results: [{document: 'Schedule D copy.pdf', page: 0, text: 'a', doc_id: 'x'},
    {document: 'Schedule D copy.pdf', page: 10, text: 'b', doc_id: 'x'}, {document: 'Other.pdf', page: 0, text: 'c'}]});
  const [part] = toDshParts('Schedule D covers standards [Schedule D copy.pdf, p. 1-2,11-12].', pool);
  assert.deepEqual(part.sources.map(s => [s.doc, s.page]), [['Schedule D copy.pdf', 1], ['Schedule D copy.pdf', 11]]);
  assert.equal(part.text, 'Schedule D covers standards.');
});

test('askDsh maps DSH run events onto the Ask stream and answers from the saarthi preset', async () => {
  const events = [];
  const lines = [{type: 'session', sessionId: 's1'}, {type: 'status', phase: 'step_start', step: 1},
    {type: 'tool_call', callId: 'c0', tool: 'skill', input: {name: 'dpr-checks'}}, {type: 'tool_result', callId: 'c0', status: 'completed', result: 'x'},
    {type: 'status', phase: 'step_start', step: 2}, {type: 'tool_call', callId: 'c1', tool: 'dpr_findings', input: {project: 'NH753B'}},
    {type: 'tool_result', callId: 'c1', status: 'completed', result: '{}'}, {type: 'status', phase: 'step_end', step: 2, usage: {totalTokens: 10}},
    {type: 'final', sessionId: 's1', reason: {kind: 'completed'}, text: 'T2P-01: VDF.bus 0.017 vs 6.528'}];
  const out = await askDsh('Why did the checks fail?', {project: 'P', edition: 'E'}, async () => ({ok: true, result: FINDINGS}),
    {cfg: {model: 'm', baseUrl: 'u', apiKey: 'k'}, dsh: {root: '/r', node: 'node', tsx: 't', bin: 'b', timeoutMs: 5000}, emit: e => events.push(e), log: () => {}, spawnImpl: () => fakeChild(lines)});
  assert.equal(out.runtime, 'dsh'); assert.equal(out.preset, 'saarthi');
  assert.deepEqual(events.map(e => e.type), ['RUN_STARTED', 'STEP_STARTED', 'TOOL_CALL_START', 'TOOL_CALL_RESULT', 'STEP_STARTED', 'TOOL_CALL_START', 'TOOL_CALL_RESULT', 'STEP_FINISHED', 'RUN_FINISHED']);
  assert.equal(events[0].runtime, 'dsh');
  assert.match(dshTask('Why?', {project: 'NH753B', edition: 'IRC:37-2018'}), /^Project: NH753B .*\nQuestion: Why\?$/);
  assert.deepEqual(out.calls.map(c => c.name), ['dpr_findings']);
  assert.ok(out.parts[0].sources.length);
  assert.ok(out.parts.some(p => p.kind === 'FindingCards'));
});

test('R3: askDsh flags an answer line whose number the tools never returned (VDF 4.5 when the tool says 0.017 / 6.528)', async () => {
  const lines = [{type: 'session', sessionId: 's1'}, {type: 'tool_call', callId: 'c1', tool: 'dpr_findings', input: {project: 'NH753B'}},
    {type: 'tool_result', callId: 'c1', status: 'completed', result: '{}'},
    {type: 'final', sessionId: 's1', reason: {kind: 'completed'}, text: 'T2P-01: VDF.bus 0.017 vs 6.528 [Traffic p134, Pavement p15]\nT2P-01: VDF.bus is 4.5 [Pavement p15]'}];
  const out = await askDsh('Why did the checks fail?', {project: 'P', edition: 'E'}, async () => ({ok: true, result: FINDINGS}),
    {cfg: {model: 'm', baseUrl: 'u', apiKey: 'k'}, dsh: {root: '/r', node: 'node', tsx: 't', bin: 'b', timeoutMs: 5000}, log: () => {}, spawnImpl: () => fakeChild(lines)});
  assert.ok(out.parts[0].sources.length && !out.parts[0].unverifiedNumbers);
  assert.deepEqual(out.parts[1].unverifiedNumbers, ['4.5']);
  assert.equal(out.parts[1].sources, undefined);
  assert.deepEqual(out.unverifiedNumbers, ['4.5']);
});

test('askAnswer falls back to the direct model loop when the DSH run fails, and says so', async () => {
  const events = [];
  const out = await askAnswer('q', {}, null, {model: 'm'}, e => events.push(e), {dsh: {}, dshAsk: async () => { throw new Error('DSH run failed (boom)'); },
    llmAsk: async (q, c, r, {emit}) => { emit({type: 'RUN_FINISHED', parts: []}); return {parts: []}; }});
  assert.equal(out.runtime, 'direct'); assert.match(out.fallback, /boom/);
  assert.equal(events.at(-1).runtime, 'direct');
  assert.equal(runtimeLabel(out), 'Direct model path (DSH fallback: DSH run failed (boom))');
  assert.equal(runtimeLabel({runtime: 'dsh', preset: 'saarthi'}), 'DSH agent runtime · saarthi preset');
});

test('uploads: only PDFs, safe names, registered at once and read in the background', async () => {
  assert.equal(safeName('..%2F..%2Fetc%2Fpasswd'), 'passwd.pdf');
  assert.equal(safeName('NH 753B Report.pdf'), 'NH 753B Report.pdf');
  assert.equal(isPdf(Buffer.from('%PDF-1.7 x')), true);
  assert.equal(isPdf(Buffer.from('hello')), false);
  const root = mkdtempSync(join(tmpdir(), 'up-'));
  let release;
  const calls = [];
  const run = (name, args) => { calls.push(name); return name === 'dpr_setup_import'
    ? Promise.resolve({ok: true, result: {documents: [{file: 'a.pdf', revision_id: 'r1', new: true, doc_type: 'schedule_d'}]}})
    : new Promise(res => { release = () => res({ok: true, result: {pages: 3}}); }); };
  const [code, body] = await startUpload(Buffer.from('%PDF-1.4 tiny'), 'a.pdf', 'NH753B', run, {root});
  assert.equal(code, 200); assert.equal(body.status, 'reading'); assert.deepEqual(calls, ['dpr_setup_import', 'dpr_ingest']);
  assert.ok(existsSync(join(root, 'NH753B', body.id, 'a.pdf')));
  release(); await new Promise(r => setTimeout(r, 0));
  assert.equal(uploadStatus(body.id)[1].status, 'ready');
  assert.equal((await startUpload(Buffer.from('nope'), 'x.pdf', 'NH753B', run, {root}))[0], 415);
  assert.equal(uploadLabel(applyUploadReply({key: 'k', file: 'a.pdf', status: 'uploading'}, body)), 'Being read · you can keep asking');
  assert.equal(applyUploadReply({key: 'k', file: 'a.pdf', status: 'uploading'}, null).status, 'failed');
});
