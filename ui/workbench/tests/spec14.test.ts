// Spec 14 G4 (BOQ tab): one test per AC on a synthetic snapshot (no NHAI data). node --experimental-strip-types --test tests/spec14.test.ts
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as b from '../src/review/boq.ts';
import {EVAL_TABS, evalHref, parseHash} from '../src/routes.ts';

const checks: b.BoqCheck[] = [
  {check: 'BOQ-L1', state: 'Failed', message: 'workbook TCS covers 300 m of 1000 m (short 700 m)', formula: 'Σ(To−From) − DesignLength',
    inputs: [{ref: "'TCS Schedule'!B7:…B8", value: '2 rows'}], computed: {sum_m: '300', design_m: '1000', short_m: '700'}, severity: 'Critical'},
  {check: 'BOQ-L3', state: 'Failed', message: '1 gap', formula: 'walk rows', inputs: [{ref: 'project.chainage_start/end', value: '10000–11000'}],
    computed: {gaps: [{from_m: '10300', to_m: '11000', length_m: '700'}]}, severity: 'Major'},
  {check: 'BOQ-A1', state: 'Failed', message: '2/3 priced items', formula: 'Amount − Quantity × Rate', inputs: [],
    computed: {evaluated: 3, failed: ["'Abs-X'!G9"], not_evaluated: 0}, severity: 'Major'},
  {check: 'BOQ-A2', state: 'Passed', message: '1/1 sheet totals', formula: 'SheetTotal − Σ', inputs: [], computed: null, severity: null},
  {check: 'BOQ-A4', state: 'Passed', message: 'Σ = total', formula: 'TotalCivilCost − Σ SubEstimates', inputs: [{ref: "'RECAP'!C9", value: '1234567.5'}], computed: null, severity: null},
  {check: 'BOQ-A6', state: 'Review required', message: '1 Diff', formula: 'Diff', inputs: [], computed: {cells: [{ref: "'RECAP'!G5", formula: '=C5-F5+C6'}]}, severity: 'Minor'},
  {check: 'BOQ-A7', state: 'Review required', message: '1 formula', formula: 'form', inputs: [], computed: {flags: [{ref: "'RECAP'!C6", flag: 'typed constant (not a link)'}]}, severity: 'Minor'},
];
const findings: b.BoqFindings = {project: 'SYN', workbook: {path: 'synthetic.xlsx', sha256: 'ab'.repeat(32), sheets: 4, abs_sheets: ['Abs-X', 'Abs-Y']},
  run_at: '2026-12-13T00:00:00+00:00', engine2: {engine: 'dsh-office-kit (LibreOffice)', numbers_compared: 12, mismatch_count: 0, agree: true}, checks};
const item = (sheet: string, row: number, state: string): b.BoqItem => ({sheet, row, description: 'd', unit: 'm', qty: '2', rate: '10', amount: '20',
  qty_ref: `'${sheet}'!B${row}`, rate_ref: `'${sheet}'!F${row}`, amount_ref: `'${sheet}'!G${row}`, kind: 'item', state, recomputed: '20.00', message: ''});
const items: b.BoqItems = {project: 'SYN', count: 3, items: [item('Abs-X', 8, 'Passed'), item('Abs-X', 9, 'Failed'), item('Abs-Y', 4, 'Passed')], sheet_totals: [],
  recap: {sheet: 'RECAP', lines: [{row: 3, label: 'Description', ref: "'RECAP'!C3", formula: 'Amount', value: 'None', old: 'None', diff_formula: 'Diff'},
    {row: 5, label: 'Sub 1', ref: "'RECAP'!C5", formula: "='Abs-X'!G20", value: '1000', old: '900', diff_formula: '=C5-F5+C6'},
    {row: 6, label: 'Utility', ref: "'RECAP'!C6", formula: '=500/1.18', value: '423.73', old: '0', diff_formula: '=C6-F6'}]},
  tcs: [{row: 7, from_m: '10000', to_m: '10200', length: '200', tcs_id: 'TCS-1', ref: "'TCS Schedule'!B7"}]};

test('AC14.19 the BOQ tab sits in the Evaluation Centre and renders four tiles from tool output', () => {
  assert.deepEqual(EVAL_TABS.map(t => t.id), ['by-check', 'by-document', 'by-chainage', 'boq']);
  const t = b.boqTiles(findings);
  assert.deepEqual(t.map(x => x.label), ['Length', 'Arithmetic', 'RECAP total', 'Open observations']);
  assert.equal(t[0].value, '300 / 1,000 m');
  assert.equal(t[0].state, 'Failed');
  assert.equal(t[1].value, '2/3 items');
  assert.equal(t[2].value, '₹12,34,567.5');
  assert.equal(t[2].state, 'Passed');
  assert.equal(t[3].value, '5');
  assert.deepEqual(b.BOQ_SECTIONS.map(s => b.SECTION_LABEL[s]), ['Lengths', 'Items', 'RECAP']);
  assert.deepEqual(b.sectionChecks(checks, 'items').map(c => c.check), ['BOQ-A1', 'BOQ-A2']);
  assert.deepEqual(b.sectionChecks(checks, 'recap').map(c => c.check), ['BOQ-A4', 'BOQ-A6', 'BOQ-A7']);
});

test('AC14.19 header carries the engine-2 proof; numbers are shown exactly as the tool gave them', () => {
  // item 4 (owner 13 Dec 2026): product wording, engine names in the tooltip
  assert.deepEqual(b.engineProof(findings.engine2), {ok: true, text: 'Totals verified twice: 12 of 12 match', title: `${b.ENGINES_TITLE}: 12/12 numbers agree`});
  assert.equal(b.engineProof({agree: false, numbers_compared: 12, mismatch_count: 2}).text, 'Totals verified twice: 10 of 12 match');
  // R2: LibreOffice missing or failed -> provisional, never a final Passed / Failed
  const np = b.engineProof({agree: null, error: 'HYPERION_DSOFFICE_DIR not set'});
  assert.equal(np.ok, null);
  assert.equal(np.text, 'Second check not run — provisional');
  assert.equal(np.title.includes('Python Decimal + LibreOffice recalculation'), true);
  assert.equal(b.engineProof(undefined).text, b.PROVISIONAL);
  assert.equal(b.groupDigits('7900795909.508741'), '7,90,07,95,909.508741');
  assert.equal(b.groupDigits('-0.00'), '-0.00');
  assert.equal(b.groupDigits('None'), '—');
  assert.equal(b.groupDigits('#REF!'), '#REF!');
  assert.equal(b.groupDigits('21507').replace(/,/g, ''), '21507');
});

test('AC14.20 cited cells become Sheet!Cell chips; non-cell inputs stay text', () => {
  assert.deepEqual(b.parseRef("'Abs-Toll'!G12"), {sheet: 'Abs-Toll', cell: 'G12'});
  assert.deepEqual(b.parseRef("'RECAP (EPC)'!$C$28"), {sheet: 'RECAP (EPC)', cell: 'C28'});
  assert.deepEqual(b.parseRef("'O''Brien'!A1:B2"), {sheet: "O'Brien", cell: 'A1:B2'});
  assert.equal(b.parseRef('project.design_length'), null);
  assert.equal(b.refLabel("'Abs-Drain'!G14"), 'Abs-Drain!G14');
  assert.equal(b.refLabel('tcs.row facts'), 'tcs.row facts');
});

test('AC14.21 deep link ?section=items&sheet=Abs-X opens the BOQ tab on that sheet', () => {
  const href = evalHref('SYN', 'boq', {section: 'items', sheet: 'Abs-X'});
  assert.equal(href, '#/p/SYN/evaluation-centre/boq?section=items&sheet=Abs-X');
  const r = parseHash(href);
  assert.equal(r.kind === 'project' && r.tab, 'boq');
  assert.deepEqual(r.kind === 'project' && r.query, {section: 'items', sheet: 'Abs-X'});
  assert.ok(b.isSection('recap') && !b.isSection('nope'));
  assert.deepEqual(b.filterItems(items.items, 'Abs-X').map(i => i.row), [8, 9]);
  assert.deepEqual(b.itemSheets(items, findings.workbook!.abs_sheets), [{sheet: 'Abs-X', n: 2, failed: 1}, {sheet: 'Abs-Y', n: 1, failed: 0}]);
});

test('Lengths strip and RECAP flags come straight from BOQ-L3 / BOQ-A6 / BOQ-A7', () => {
  assert.deepEqual(b.stripExtent(checks), [10000, 11000]);
  assert.deepEqual(b.lengthBands(checks), [{from_m: '10300', to_m: '11000', length_m: '700'}]);
  assert.equal(b.pct('10300', [10000, 11000]), 30);
  assert.equal(b.chainage('136100'), '136+100');
  assert.equal(b.chainage(116670), '116+670');
  const rows = b.recapRows(items.recap);
  assert.deepEqual(rows.map(r => [r.row, r.diff_ref]), [[5, "'RECAP'!G5"], [6, "'RECAP'!G6"]]);
  const f = b.recapFlags(checks);
  assert.deepEqual(f.get("'RECAP'!G5"), ['Diff not C−F']);
  assert.deepEqual(f.get("'RECAP'!C6"), ['typed constant']);
});

test('BOQ tab uses --sa-* tokens only (no raw colours) and never computes a number', () => {
  const css = readFileSync(new URL('../src/review/boq.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.equal(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i.test(css), false, 'raw colour in boq.css');
  // An Astryx variable may only appear as the fallback of a --sa-* token (tokens.css is not on this branch yet).
  const bare = css.replace(/var\(--sa-[a-z0-9-]+, var\(--color-[a-z-]+\)\)/g, '');
  assert.equal(/var\(--color-/.test(bare), false, 'Astryx var used without a --sa-* token');
  assert.ok((css.match(/var\(--sa-/g) ?? []).length > 40);
  const tsx = readFileSync(new URL('../src/screens/BoqTab.tsx', import.meta.url), 'utf8');
  assert.equal(/Number\(|parseFloat|\breduce\(/.test(tsx), false, 'BoqTab must not compute numbers');
});

test('loadBoq / rerunBoq call the bridge with the workbench header', async () => {
  const calls: [string, RequestInit | undefined][] = [];
  const fake: b.Fetcher = async (u, init) => { calls.push([u, init]);
    return {ok: true, status: 200, json: async () => (u.endsWith('boq-run') ? {ok: true} : {ok: true, findings, items})}; };
  const d = await b.loadBoq(fake);
  assert.ok(!('error' in d) && d.findings.project === 'SYN');
  assert.deepEqual(await b.rerunBoq(fake), {ok: true});
  assert.equal(calls[1][0], '/api/dpr/boq-run');
  assert.equal(calls[1][1]?.method, 'POST');
  assert.equal((calls[1][1]?.headers as Record<string, string>)['x-saarthi-client'], 'workbench');
});

test('AC14.17 a cell chip opens the office-kit picture with the cited cell outlined', () => {
  assert.equal(b.cellImageUrl("'Abs-Toll'!G12"), `/api/dpr/boq-cell.png?ref=${encodeURIComponent("'Abs-Toll'!G12")}`);
  assert.deepEqual(b.outlineBox({width: 2000, height: 500, outline: {x: 1000, y: 100, width: 200, height: 50}}),
    {left: '50.000%', top: '20.000%', width: '10.000%', height: '10.000%'});
  const viewer = readFileSync(new URL('../src/evidence/EvidenceViewer.tsx', import.meta.url), 'utf8');
  assert.match(viewer, /export function CellViewer/);
  assert.match(viewer, /openCellWindow\(cellRef\)/);
  assert.match(viewer, /Open in new window/);
});
