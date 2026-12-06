// node --experimental-strip-types --test tests/corridor.test.ts  (synthetic data, no NHAI values)
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {checksAt, fmtKm, near, parseCorridor, segAt, tcsFamily} from '../src/corridor/liveCorridor.ts';

const c = {schema: 'hyperion.corridor.v1', project: 'SYN', doc: 'Syn.pdf', doc_sha256: 'x', start_km: 10, end_km: 12,
  tracks: [{id: 'tcs', label: 'TCS', doc: 'Syn.pdf', segments: [{from: 10, to: 11, label: 'TCS-1', page: 3}, {from: 11, to: 12, label: 'TCS-13A', page: 4}]}],
  points: [{track: 'structures', km: 10.5, label: 'Culvert', page: 7}, {track: 'junctions', km: 11.9, label: 'T', page: 8}],
  checks: [{id: 'TCS-C6', state: 'REVIEW', severity: 'warning', title: 't', message: 'm', km_from: 10.8, km_to: 11.2, sources: [{doc: 'Syn.pdf', page: 4}]}],
  counts: {}};

test('parse accepts only hyperion.corridor.v1', () => {
  assert.ok(parseCorridor(c));
  assert.equal(parseCorridor({...c, schema: 'x'}), null);
  assert.equal(parseCorridor(null), null);
});
test('segment, nearby points and checks at a chainage', () => {
  const d = parseCorridor(c)!;
  assert.equal(segAt(d.tracks[0].segments, 11)?.label, 'TCS-13A');
  assert.equal(segAt(d.tracks[0].segments, 12)?.label, 'TCS-13A');
  assert.deepEqual(near(d.points, 'structures', 10.6).map(p => p.page), [7]);
  assert.equal(near(d.points, 'structures', 11).length, 0);
  assert.equal(checksAt(d.checks, 11).length, 1);
});
test('formatting', () => {
  assert.equal(fmtKm(148.25), '148+250');
  assert.equal(fmtKm(116.67), '116+670');
  assert.equal(tcsFamily('TCS-13B'), '13');
});
