// node --experimental-strip-types --test tests/lineage.test.ts  (synthetic snapshot; no NHAI data)
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {extractionLabel, lineageSteps, parseSnapshot, toSource} from '../src/data/lineage.ts';

const raw = JSON.parse(readFileSync(new URL('./synthetic-snapshot.json', import.meta.url), 'utf8'));

test('rejects anything that is not a v1 snapshot', () => {
  assert.equal(parseSnapshot(null), null);
  assert.equal(parseSnapshot({schema: 'other', project: 'x', findings: []}), null);
  assert.ok(parseSnapshot(raw));
});

test('every finding resolves to document, revision SHA, page, value, rule and result', () => {
  const s = parseSnapshot(raw)!;
  for (const f of s.findings) {
    const steps = lineageSteps(f);
    const extracted = steps.filter(x => x.kind === 'Extracted');
    assert.ok(extracted.length > 0);
    for (const e of extracted) assert.match(e.text, /rev [0-9a-f]{12}/);
    assert.ok(steps.some(x => x.kind === 'Rule' && x.text.startsWith(f.rule_id)));
    assert.equal(steps.at(-1)!.kind, 'Officer');
    assert.match(extractionLabel(f), /mock|manual/);
  }
});

test('clause rules cite edition and clause; internal-consistency rules say so', () => {
  const s = parseSnapshot(raw)!;
  const t209 = s.findings.find(f => f.rule_id === 'T2P-09')!;
  assert.match(lineageSteps(t209).find(x => x.kind === 'Rule')!.text, /IRC:37-2018 cl\. 4\.5\.1/);
  const t201 = s.findings.find(f => f.rule_id === 'T2P-01')!;
  assert.match(lineageSteps(t201).find(x => x.kind === 'Rule')!.text, /internal consistency/);
});

test('page is 1-based and the chip carries label = value', () => {
  const e = parseSnapshot(raw)!.findings[0].evidence[0];
  const src = toSource(e);
  assert.equal(src.page, e.pdf_page_index + 1);
  assert.ok(src.cell!.includes('='));
});

test('a lineage problem is surfaced as UNVERIFIED', () => {
  const f = {...parseSnapshot(raw)!.findings[0], lineage_problem: 'missing clause link'};
  assert.match(lineageSteps(f).at(-1)!.text, /UNVERIFIED/);
});
