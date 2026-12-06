// node --experimental-strip-types --test tests/checklist.test.ts  (synthetic checks; real MoRTH items)
import {test} from 'node:test';
import assert from 'node:assert/strict';
import type {Check} from '../src/review/areas.ts';
import {categoryOf, resultOf} from '../src/review/areas.ts';
import {CHECK_MAP, buildChecklist, byVolume, counts} from '../src/review/checklist.ts';
import {MORTH_ITEMS, MORTH_SOURCE} from '../src/review/morthChecklist.ts';

let n = 0;
const chk = (ruleId: string, state: string, page = 3, proposed = false): Check => ({key: `k${n++}`, ruleId, title: ruleId, message: '', area: categoryOf(ruleId),
  result: resultOf(state), proposed, clause: null, values: [{label: 'x', value: '1', source: {doc: 'Syn.pdf', page}}]});

test('MoRTH items: Stage 4 + Stage 5 from circular 130.247, unique ids, every mapped id exists', () => {
  assert.match(MORTH_SOURCE.circular, /^130\.247/);
  const ids = MORTH_ITEMS.map(i => i.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(MORTH_ITEMS.some(i => i.id === 'S4-5.10' && /Axle load survey as per IRC:SP:19/.test(i.item)));
  assert.ok(MORTH_ITEMS.some(i => i.id === 'S5-1' && i.item === 'Bid documents- EPC'));
  for (const id of Object.keys(CHECK_MAP)) assert.ok(ids.includes(id), id);
});

test('unmapped items are Manual, headings are sections, worst result wins, Y? only with cited pages', () => {
  const rows = buildChecklist([chk('T2P-01', 'Passed'), chk('T2P-03', 'Failed'), chk('TCS-05', 'Inconclusive', 0), chk('TCS-C7', 'FAIL', 5, true)]);
  const by = (id: string) => rows.find(r => r.item.id === id)!;
  assert.equal(by('S4-1').status, 'Section');
  assert.equal(by('S4-4.4').status, 'Manual');
  assert.equal(by('S4-5.10').status, 'Passed'); assert.equal(by('S4-5.10').action, 'Confirm'); assert.equal(by('S4-5.10').proposed, 'Y?');
  assert.equal(by('S4-10.10').status, 'Failed'); assert.equal(by('S4-10.10').action, 'Decide'); assert.equal(by('S4-10.10').open?.ruleId, 'T2P-03');
  assert.equal(by('S4-18.1').status, "Couldn't confirm"); assert.equal(by('S4-18.1').proposed, null);
  assert.equal(by('S5-1').status, 'Manual', 'proposed corridor checks never fill a MoRTH row');
});

test('volumes and counts', () => {
  const rows = buildChecklist([chk('XDOC-01', 'Failed')]);
  assert.deepEqual(byVolume(rows).map(v => v.stage), ['Stage 4', 'Stage 5']);
  const c = counts(rows);
  assert.equal(c.items, MORTH_ITEMS.filter(i => !i.heading).length);
  assert.equal(c.automated, 1); assert.equal(c.open, 1); assert.equal(c.manual, c.items - 1);
});
