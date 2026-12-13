// node --experimental-strip-types --test tests/coverage.test.ts  (synthetic data only)
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import type {Check} from '../src/review/areas.ts';
import {categoryOf, resultOf} from '../src/review/areas.ts';
import {FAMILIES, ROWS, buildCoverage, cellKey, cellSummary, isProposedRule, manualReviewLine, rowsOfDoc} from '../src/review/coverage.ts';

let n = 0;
function chk(ruleId: string, state: string, docs: string[], proposed = false): Check {
  return {key: `k${n++}`, ruleId, title: ruleId, message: '', area: categoryOf(ruleId), result: resultOf(state), proposed, clause: null,
    values: docs.map((d, i) => ({label: `v${i}`, value: '1', source: {doc: d, page: i + 1}}))};
}
const TRAFFIC = 'Syn Traffic Survey Report.pdf', PAVE = 'Syn - Pavement Design Report.pdf', MAIN = 'Syn Draft DPR (Main Report)-R1.pdf';
const SCHA = 'Schedule A (SYN).pdf', SCHB = 'Schedule B (SYN).pdf', TCS = 'TCS Schedule SYN.pdf';

test('grid is RFP volumes + Schedules A–H by six families', () => {
  assert.equal(FAMILIES.length, 6);
  for (const l of 'ABCDEFGH') assert.ok(ROWS.some(r => r.label.startsWith(`Sch ${l} `)), `Sch ${l}`);
  assert.ok(ROWS.some(r => r.label === 'Vol I Main Report'));
});

test('documents map to rows by name; TCS schedule sits under Sch B; "Schedule NH-" is not a schedule letter', () => {
  assert.deepEqual(rowsOfDoc(TRAFFIC), ['traffic']);
  assert.deepEqual(rowsOfDoc(PAVE), ['pavement']);
  assert.deepEqual(rowsOfDoc(MAIN), ['vol-1']);
  assert.deepEqual(rowsOfDoc(SCHA), ['sch-a']);
  assert.deepEqual(rowsOfDoc('TCS Schedule NH-753B (02-09-2026).pdf'), ['sch-b']);
  assert.deepEqual(rowsOfDoc('Unrelated memo.pdf'), []);
});

test('proposed rules: TCS-C*, XDOC, T2P-08..12 only', () => {
  assert.deepEqual(['TCS-C7', 'XDOC-01', 'T2P-08', 'T2P-12', 'T2P-07', 'T2P-13', 'TCS-08', 'T2P-01'].map(isProposedRule),
    [true, true, true, true, false, false, false, false]);
});

test('cells come from categoryOf areas; unchecked cells say Not checked; worst result wins', () => {
  const checks = [chk('T2P-01', 'Passed', [PAVE, TRAFFIC]), chk('T2P-01', 'Failed', [PAVE, TRAFFIC]), chk('TCS-01', 'Passed', [TCS]), chk('TCS-05', 'Inconclusive', [TCS])];
  const cov = buildCoverage(checks, {includeProposed: false});
  const t = cov.cells.get(cellKey('traffic', 'cross-doc'))!;
  assert.equal(t.status, 'Failed'); assert.equal(t.checks.length, 2); assert.equal(cellSummary(t), '1 of 2 open');
  assert.equal(cov.cells.get(cellKey('pavement', 'cross-doc'))!.status, 'Failed');
  const b = cov.cells.get(cellKey('sch-b', 'chainage'))!;
  assert.equal(b.status, "Couldn't confirm"); assert.equal(cellSummary(b), '1 of 2 unconfirmed');
  assert.equal(cov.cells.get(cellKey('sch-b', 'code'))!.status, 'Not checked');
  assert.equal(cellSummary(cov.cells.get(cellKey('vol-9', 'land'))!), 'Not checked');
  assert.equal(cov.cells.size, ROWS.length * FAMILIES.length);
  assert.equal(cov.rowsWithoutCoverage.length, ROWS.length - 3);
  assert.equal(cov.counted, 4); assert.equal(cov.unplaced.length, 0);
});

test('proposed toggle off by default excludes TCS-C*/XDOC/corridor checks and counts them', () => {
  const checks = [chk('XDOC-01', 'Failed', [MAIN, SCHB]), chk('XDOC-02', 'Failed', [SCHA]), chk('TCS-C7', 'Failed', [SCHB, TCS]), chk('TCS-C6', 'PASS', [SCHB], true)];
  const off = buildCoverage(checks, {includeProposed: false});
  assert.equal(off.counted, 0); assert.equal(off.excludedProposed, 4);
  assert.equal(off.rowsWithoutCoverage.length, ROWS.length);
  const on = buildCoverage(checks, {includeProposed: true});
  assert.equal(on.cells.get(cellKey('vol-1', 'cross-doc'))!.status, 'Failed');   // 'other' spanning two docs -> Cross-doc
  assert.equal(on.cells.get(cellKey('sch-b', 'cross-doc'))!.status, 'Failed');
  assert.equal(on.cells.get(cellKey('sch-b', 'chainage'))!.status, 'Failed');    // corridor area -> Chainage
  assert.equal(on.cells.get(cellKey('sch-a', 'cross-doc'))!.status, 'Not checked');
  // owner decision: a single-document XDOC-02 check is Completeness, not unplaced
  assert.equal(on.cells.get(cellKey('sch-a', 'complete'))!.status, 'Failed');
  assert.equal(on.unplaced.length, 0);
});

test('TCS-06 (drawing register) is Completeness; other single-document "other" checks stay unplaced', () => {
  const cov = buildCoverage([chk('TCS-06', 'Inconclusive', [TCS]), chk('ZZZ-01', 'Failed', [SCHA])], {includeProposed: false});
  assert.equal(cov.cells.get(cellKey('sch-b', 'complete'))!.status, "Couldn't confirm");
  assert.equal(cov.cells.get(cellKey('sch-b', 'chainage'))!.status, 'Not checked');
  assert.deepEqual(cov.unplaced.map(u => [u.check.ruleId, u.reason]), [['ZZZ-01', 'no-family']]);
});

test('Sch E/F/G labels carry "label unverified"; no row or cell says N/A', () => {
  for (const id of ['sch-e', 'sch-f', 'sch-g']) assert.equal(ROWS.find(r => r.id === id)!.note, 'label unverified');
  assert.ok(!ROWS.some(r => /n\/a/i.test(`${r.label} ${r.note ?? ''}`)));
});

test('a check whose documents match no row is listed as unplaced', () => {
  const cov = buildCoverage([chk('T2P-02', 'Passed', ['Unrelated memo.pdf'])], {includeProposed: false});
  assert.deepEqual(cov.unplaced.map(u => u.reason), ['no-row']);
});

test('item 5 (owner 13 Dec 2026): grid rows = documents with an automated check; the rest is one counted manual-review line', () => {
  const cov = buildCoverage([chk('T2P-01', 'Failed', [PAVE, TRAFFIC]), chk('TCS-01', 'Passed', [TCS])], {includeProposed: false});
  assert.deepEqual(cov.checkedRows.map(r => r.id), ['traffic', 'pavement', 'sch-b']);
  assert.equal(cov.manualReview, ROWS.length - 3);
  assert.equal(cov.manualReview, cov.rowsWithoutCoverage.length);
  assert.ok(cov.checkedRows.every(r => FAMILIES.some(f => cov.cells.get(cellKey(r.id, f.id))!.status !== 'Not checked')));
  assert.equal(manualReviewLine(cov.manualReview), `${ROWS.length - 3} documents for manual review`);
  assert.equal(manualReviewLine(1), '1 document for manual review');
  const view = readFileSync(new URL('../src/screens/CoverageMap.tsx', import.meta.url), 'utf8');
  assert.ok(!view.includes('hy-w2-swatch') && !/Hatched/i.test(view), 'no hatched legend item or copy');
  assert.ok(view.includes('cov.checkedRows'), 'grid draws checkedRows only');
  const css = readFileSync(new URL('../src/review/w2.css', import.meta.url), 'utf8');
  assert.ok(!/\.hy-w2-cell__none\s*\{[^}]*background-image/.test(css), 'empty cells are not hatched');
});
