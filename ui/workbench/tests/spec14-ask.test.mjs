// node --test tests/spec14-ask.test.mjs  (Spec 14 G1 AC14.15 / AC14.16: Ask on BOQ quotes tool numbers exactly; synthetic data)
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {numbersIn, unsourcedNumbers} from '../server/quoted-numbers.mjs';
import {PRESET_DIR, toDshParts} from '../server/dsh-ask.mjs';
import {ASK_TOOLS} from '../server/dpr-bridge.mjs';

// Shaped like dpr_boq_findings after omitKeys (synthetic values).
const FINDINGS = {project: 'SYN', workbook: {path: 'Cost Estimate (R9).xlsx', sheets: 12}, engine2: {numbers_compared: 40, mismatch_count: 0, agree: true},
  checks: [
    {check: 'BOQ-L1', state: 'Failed', message: 'workbook TCS covers 12345 m of 20000 m (short 7655 m)', formula: 'Σ(To−From) − DesignLength',
      inputs: [{ref: "'TCS Schedule'!B7:…B30", value: '24 rows'}], computed: {sum_m: '12345', design_m: '20000', short_m: '7655'}},
    {check: 'BOQ-A1', state: 'Failed', message: '58/60 priced items: Quantity × Rate = Amount (±₹1)', formula: 'Amount − Quantity × Rate',
      inputs: [], computed: {evaluated: 60, failed: ["'Abs-Road'!G12", "'Abs-Road'!G15"]}},
    {check: 'BOQ-A4', state: 'Passed', message: 'Σ 9 sub-estimates = 1234567890.12; Total Civil Cost 1234567890.1234; Δ 0.00', formula: 'TotalCivilCost − Σ SubEstimates',
      inputs: [{ref: "'RECAP'!C21", value: '1234567890.1234'}]},
    {check: 'BOQ-A7', state: 'Review required', message: '1 RECAP formula(s) to confirm', formula: 'formula form', inputs: [{ref: "'RECAP'!C28", value: '=500000000/1.18'}]},
  ]};

test('AC14.15 Ask can reach the BOQ tools: preset registers them read-only and the boq-checks skill routes to them', () => {
  const yml = readFileSync(join(PRESET_DIR, 'saarthi.patch.yml'), 'utf8');
  assert.match(yml, /tools: \[[^\]]*dpr_boq_findings, dpr_boq_items\]/);
  assert.match(yml, /follow the boq-checks skill: call dpr_boq_findings first/);
  const skill = readFileSync(join(PRESET_DIR, 'skills/boq-checks/SKILL.md'), 'utf8');
  assert.match(skill, /^name: boq-checks$/m);
  assert.match(skill, /digit for digit/);
  assert.ok(ASK_TOOLS.includes('dpr_boq_findings') && ASK_TOOLS.includes('dpr_boq_items'));
});

test('AC14.16 every number in a BOQ answer equals the tool output exactly', () => {
  const answer = [
    "BOQ-L1: the workbook TCS covers 12,345 m of 20,000 m, short 7,655 m ['TCS Schedule'!B7]",
    "BOQ-A1: 58/60 priced items match; Abs-Road!G12 and Abs-Road!G15 do not equal Quantity × Rate ['Abs-Road'!G12]",
    "BOQ-A7: RECAP C28 is a typed constant =500000000/1.18 ['RECAP'!C28]",
  ].join('\n');
  assert.deepEqual(unsourcedNumbers(answer, [FINDINGS]), []);
  assert.deepEqual(numbersIn(answer), ['12345', '20000', '7655', '58', '60', '500000000', '1.18']);
});

test('AC14.16 a number the model computed, rounded or converted is caught', () => {
  const tool = [FINDINGS];
  assert.deepEqual(unsourcedNumbers('BOQ-L1: 61.7% of the length is in the workbook', tool), ['61.7']);
  assert.deepEqual(unsourcedNumbers('BOQ-A4: total ₹1,234,567,890.12', tool), []);
  assert.deepEqual(unsourcedNumbers('BOQ-A4: total ₹123.46 crore', tool), ['123.46']);
  assert.deepEqual(unsourcedNumbers('BOQ-L1: short 7656 m', tool), ['7656']);
  assert.deepEqual(numbersIn('BOQ-L1 G12 R4 p.15 Δ 0.00 ₹7,90,07,95,909.51'), ['0.00', '7900795909.51']);
});

test('AC14.15 BOQ lines cite only [Sheet!Cell]: persona and skill forbid p.N, and a "[workbook.xlsx p.N]" the model adds is dropped', () => {
  const yml = readFileSync(join(PRESET_DIR, 'saarthi.patch.yml'), 'utf8');
  assert.match(yml, /\[Sheet!Cell\] only, never a \[document p\.N\]/);
  const skill = readFileSync(join(PRESET_DIR, 'skills/boq-checks/SKILL.md'), 'utf8');
  assert.match(skill, /cite only \[Sheet!Cell\], never `\[document p\.N\]`/);
  const parts = toDshParts([
    "BOQ-L1: workbook TCS covers 34723 m of 56230 m (short 21507 m) ['TCS Schedule'!B7:B59] [Cost Estimate - Road works (R4) (15.09.2026).xlsx p.1]",
    "BOQ-A1: 140/144 priced items [Abs-* sheets] [Cost Estimate (R4).XLSX p. 3].",
    'TR-3: traffic differs [Main Report (R2) p.15]',
  ].join('\n'), []);
  assert.equal(parts[0].text, "BOQ-L1: workbook TCS covers 34723 m of 56230 m (short 21507 m) ['TCS Schedule'!B7:B59]");
  assert.equal(parts[1].text, 'BOQ-A1: 140/144 priced items [Abs-* sheets].');
  assert.equal(parts[2].text, 'TR-3: traffic differs [Main Report (R2) p.15]');
  assert.ok(parts.every(p => !/xlsx p\.\d/i.test(p.text)));
});

test('R3 (owner 13 Dec 2026): live Ask grounding marks a line Unverified when a number is not in the tool data', async () => {
  const {groundParts, withoutCitations} = await import('../server/quoted-numbers.mjs');
  const S2 = {facts: [{parameter_code: 'pavement.vdf.MCV', value: '4.2', pdf_page_index: 11, document: 'Pavement Design Report.pdf'}]};
  const src = {doc: 'Pavement Design Report.pdf', page: 12};
  const parts = [
    {kind: 'EvidenceCard', title: 'Answer', text: 'VDF is 4.5 [S2]', sources: [src]},
    {kind: 'EvidenceCard', title: 'Answer', text: 'VDF is 4.2 [Pavement Design Report.pdf p. 12]', sources: [src]},
    {kind: 'FindingCards', items: [], sources: [src]},
  ];
  const g = groundParts(parts, [S2, 'Question: what is the VDF?']);
  assert.deepEqual(g.flagged, ['4.5']);
  assert.deepEqual(g.parts[0].unverifiedNumbers, ['4.5']);
  assert.equal(g.parts[0].sources, undefined, 'an ungrounded line loses its sources, so every view renders it Unverified');
  assert.equal(g.parts[0].text, 'VDF is 4.5 [S2]', 'the claim stays visible');
  assert.deepEqual(g.parts[1].sources, [src], 'page refs and citation brackets are not numbers to ground');
  assert.equal(g.parts[2], parts[2], 'components built from tool output pass through');
  assert.equal(withoutCitations('see p. 12 and pp. 3-4 [S2]').match(/\d/), null);
  // the number the officer asked about is given data, not a model claim
  assert.deepEqual(groundParts([{kind: 'EvidenceCard', title: 'Answer', text: 'It is 4.2, not 4.5.', sources: [src]}], [S2, 'Is the VDF 4.5?']).flagged, []);
});
