// node --experimental-strip-types --test tests/ask.test.ts  (synthetic data; no NHAI data, no model)
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {planQuestion, toParts} from '../src/ask/toolAnswer.ts';
import {formatSource, type EvidenceSource} from '../src/evidence/source.ts';

const snap = JSON.parse(readFileSync(new URL('./synthetic-snapshot.json', import.meta.url), 'utf8'));
const ctx = {project: 'SYN1', edition: 'IRC:37-2018'};

test('routes questions to read-only tools deterministically', () => {
  assert.equal(planQuestion('What does IRC clause 4.4 say?', ctx)?.name, 'dpr_standards_search');
  assert.equal(planQuestion('What needs my decision first?', ctx)?.name, 'dpr_findings');
  assert.equal(planQuestion('design traffic msa', ctx)?.name, 'dpr_evidence_search');
  assert.equal(planQuestion('What needs my decision first?', {project: null, edition: 'IRC:37-2018'}), null);
});

test('findings answer cites evidence; incomplete lineage stays unsourced', () => {
  const call = {name: 'dpr_findings' as const, args: {project: 'SYN1'}};
  const parts = toParts(call, {findings: snap.findings});
  assert.ok(parts.length > 0);
  for (const p of parts) {
    if (p.kind === 'FindingList') assert.ok((p.sources ?? []).length > 0);
    // Spec 01 AC1.12: the counted one-line answer cites the first check's evidence.
    else if (p.kind === 'EvidenceCard' && p.title === 'Answer') assert.ok((p.sources ?? []).length > 0);
    else assert.equal(p.sources, undefined);
  }
});

test('abstained search renders as an unsourced (UNVERIFIED) part', () => {
  const parts = toParts({name: 'dpr_standards_search', args: {query: 'x', edition: 'IRC:37-2018'}}, {abstained: true, results: [], message: 'No source found in the selected corpus.'});
  assert.equal(parts.length, 1);
  assert.equal(parts[0].sources, undefined);
});

test('standards hits become clause quotes with edition + page sources', () => {
  const parts = toParts({name: 'dpr_standards_search', args: {query: 'cl 4.4', edition: 'IRC:37-2018'}},
    {abstained: false, results: [{clause_no: '4.4', page: 12, chunk_type: 'clause', text: 'Synthetic clause text.'}]});
  assert.equal(parts[0].kind, 'ClauseQuote');
  assert.deepEqual(parts[0].sources, [{doc: 'IRC:37-2018', page: 12, cell: 'cl. 4.4'}]);
});

test('evidence chips name the source document and the printed page', () => {
  const call = {name: 'dpr_evidence_search', args: {project: 'P1', query: 'msa'}} as never;
  const parts = toParts(call, {abstained: false, results: [{clause_no: null, page: 155, chunk_type: 'narrative', text: 'x', document: 'Traffic.pdf', printed_page: '85'}]});
  const src = (parts[0] as {sources: EvidenceSource[]}).sources[0]!;
  assert.equal(formatSource(src), 'Traffic.pdf · p. 156 (printed 85) · narrative');
  assert.equal(formatSource({doc: 'A.pdf', page: 5, printed: '5'}), 'A.pdf · p. 5');
});

test('answer part headings are reader-facing, never component names', async () => {
  const {PART_LABEL, PART_KINDS} = await import('../src/ask/partLabels.ts');
  for (const k of PART_KINDS) {
    assert.ok(PART_LABEL[k], k);
    assert.notEqual(PART_LABEL[k], k);
  }
});
