// Spec 03 AC3.6-3.9: New project screen model + bridge handler.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {completenessLine, docRow, formErrors, typeLabel} from '../src/setup/setupModel.ts';
import {handleSetup} from '../server/setup.mjs';

test('AC3.7 rows show type, confidence and the quoted basis with its page', () => {
  const r = docRow({revision_id: 'r1', file: 'vol2.pdf', pages: 120, doc_type: 'traffic_report', status: 'classified', confidence: 0.91,
    basis: 'title text', evidence: [{page: 1, quote: 'TRAFFIC SURVEY REPORT', source: 'text'}], by: 'saarthi'});
  assert.equal(r.typeLabel, 'Traffic report');
  assert.equal(r.confidence, '91%');
  assert.equal(r.quote, 'TRAFFIC SURVEY REPORT');
  assert.equal(r.page, 1);
  assert.equal(r.needsCheck, false);
  const s = docRow({revision_id: 'r2', file: 'scan.pdf', pages: 4, doc_type: 'other', status: 'needs_officer', confidence: 0, basis: 'file name only (no text layer)', evidence: [], by: 'saarthi'});
  assert.equal(s.needsCheck, true);
  assert.equal(s.who, 'Needs your check');
});

test('AC3.9 completeness line', () => {
  assert.deepEqual(completenessLine({complete: false, reasons: ['2 documents need your check', 'No main report'], documents: 5, pending: 2}),
    {label: 'Incomplete', text: '2 documents need your check · No main report'});
  assert.equal(completenessLine({complete: true, reasons: [], documents: 10, pending: 0}).label, 'Complete');
  assert.equal(completenessLine(null).label, 'Incomplete');
});

test('AC3.6 form checks', () => {
  assert.deepEqual(formErrors({name: '', from_km: '', to_km: ''}), ['Project name is required']);
  assert.ok(formErrors({name: 'x', from_km: '172.9', to_km: '116.67'}).includes("Chainage 'to' must be after 'from'"));
  assert.deepEqual(formErrors({name: 'x', from_km: '116.67', to_km: '172.9'}), []);
  assert.equal(typeLabel('schedule_b'), 'Schedule B');
});

test('AC3.8 bridge adds the reviewer, never the page', async () => {
  const calls: [string, any][] = [];
  const run = async (n: string, a: any) => { calls.push([n, a]); return {ok: true, result: {}}; };
  const [code] = await handleSetup('POST', '/setup', JSON.stringify({action: 'doc-type', project: 'P', revision_id: 'r', doc_type: 'other', reviewer: 'Mallory'}), 'Officer A', run);
  assert.equal(code, 200);
  assert.equal(calls[0][0], 'dpr_setup_doc_type');
  assert.equal(calls[0][1].reviewer, 'Officer A');
  assert.equal((await handleSetup('POST', '/setup', '{"action":"drop"}', 'A', run))[0], 400);
  assert.equal((await handleSetup('GET', '/setup/docs', '', 'A', run))[0], 400);
  await handleSetup('GET', '/setup/docs?project=NH753B', '', 'A', run);
  assert.deepEqual(calls.at(-1), ['dpr_setup_documents', {project: 'NH753B'}]);
});
