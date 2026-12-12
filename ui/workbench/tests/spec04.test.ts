// Spec 04 AC4.1-4.5: Knowledge Base model + bridge handler.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {importErrors, readLines} from '../src/review/kbModel.ts';
import {handleKb} from '../server/kb.mjs';

test('AC4.2 read report says what was and was not read', () => {
  const r = readLines({issuer: 'IRC', clauses: 120, tables: 14, equations_text_layer: 3, equations_need_extraction: 2, pages: 80, pages_with_text: 78,
    figure_pages: 9, passages: 300, embedder: null, embedder_is_mock: true});
  assert.match(r.ok[0], /120 clauses and 14 tables/);
  assert.ok(r.gaps.some(g => /2 equations not in the text layer/.test(g)));
  assert.ok(r.gaps.some(g => /9 pages with figures or images: not read/.test(g)));
  assert.ok(r.gaps.some(g => /2 pages without a text layer/.test(g)));
  assert.ok(r.gaps.some(g => /mock/.test(g)));
  assert.match(readLines(null).gaps[0], /Re-import/);
  const real = {...{issuer: 'IRC', clauses: 1, tables: 0, equations_text_layer: 0, equations_need_extraction: 0, pages: 1, pages_with_text: 1, figure_pages: 0, passages: 1}, embedder: 'gemma', embedder_is_mock: false};
  assert.ok(readLines(real, null).gaps.some(g => /searches now use a mock/.test(g)));
  assert.ok(readLines(real, 'gemma').ok.some(g => /Search vectors: gemma/.test(g)));
});

test('AC4.1 import form', () => {
  assert.deepEqual(importErrors({issuer: 'IRC', edition: 'IRC:58-2015', pdf: '/x/a.pdf'}), []);
  assert.ok(importErrors({issuer: 'IRC', edition: 'IRC 58', pdf: '/x/a.pdf'}).length);
  assert.ok(importErrors({issuer: 'BIS', edition: 'x', pdf: 'a.pdf'}).includes('Choose IRC or MoRTH'));
  assert.deepEqual(importErrors({issuer: 'MoRTH', edition: 'MoRTH:SRBW-2013', pdf: '/x/m.pdf'}), []);
});

test('AC4.3 bridge adds the reviewer and checks the issuer', async () => {
  const calls: [string, any][] = [];
  const run = async (n: string, a: any) => { calls.push([n, a]); return {ok: true, result: {}}; };
  assert.equal((await handleKb('POST', '/kb', JSON.stringify({action: 'import', issuer: 'BIS'}), 'E', 'P', run))[0], 400);
  await handleKb('POST', '/kb', JSON.stringify({action: 'rule', rule_id: 'T2P-01', version: '1', decision: 'accept', reviewer: 'Mallory'}), 'Expert A', 'P', run);
  assert.deepEqual(calls.at(-1), ['dpr_kb_rule_review', {rule_id: 'T2P-01', version: '1', action: 'accept', reason: undefined, reviewer: 'Expert A'}]);
  // Spec 08 T8.7 follow-up: the signed-in id rides along; the page cannot set it.
  await handleKb('POST', '/kb', JSON.stringify({action: 'rule', rule_id: 'T2P-01', version: '1', decision: 'accept', reviewer_id: 'mallory'}), 'Expert A', 'P', run, 'asha');
  assert.equal(calls.at(-1)[1].reviewer_id, 'asha');
  await handleKb('GET', '/kb', '', 'E', 'NH753B', run);
  assert.deepEqual(calls.at(-1), ['dpr_kb_overview', {project: 'NH753B'}]);
});
