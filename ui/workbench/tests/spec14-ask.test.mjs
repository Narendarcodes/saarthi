// node --test tests/spec14-ask.test.mjs  (Spec 14 G1 AC14.15 / AC14.16: Ask on BOQ quotes tool numbers exactly; synthetic data)
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {numbersIn, unsourcedNumbers} from '../server/quoted-numbers.mjs';
import {PRESET_DIR} from '../server/dsh-ask.mjs';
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
