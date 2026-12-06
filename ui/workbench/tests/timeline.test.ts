// node --experimental-strip-types --test tests/timeline.test.ts
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {MIN_SPAN, centreOn, clampView, fit, follow, fracOf, kmAt, panBy, dragWindow, snapKm, spanLabel, tickStep, ticks, zoomAt} from '../src/corridor/timeline.ts';

const bd = {a: 100, b: 150};
test('clamp keeps the window inside the corridor and at least 200 m wide', () => {
  assert.deepEqual(clampView({lo: 90, hi: 95}, bd), {lo: 100, hi: 105});
  assert.deepEqual(clampView({lo: 148, hi: 155}, bd), {lo: 143, hi: 150});
  assert.equal(+(clampView({lo: 120, hi: 120.05}, bd).hi - clampView({lo: 120, hi: 120.05}, bd).lo).toFixed(3), MIN_SPAN);
  assert.deepEqual(clampView({lo: 0, hi: 999}, bd), fit(bd));
});
test('zoom keeps the anchor under the pointer', () => {
  const v = zoomAt(fit(bd), 2, 110, bd);
  assert.equal(+(v.hi - v.lo).toFixed(3), 25);
  assert.equal(+fracOf(v, 110).toFixed(6), +fracOf(fit(bd), 110).toFixed(6));
  const out = zoomAt(v, 1 / 100, 110, bd);
  assert.deepEqual(out, fit(bd));
});
test('pan, centre and follow', () => {
  assert.deepEqual(panBy({lo: 110, hi: 120}, 5, bd), {lo: 115, hi: 125});
  assert.deepEqual(panBy({lo: 110, hi: 120}, 50, bd), {lo: 140, hi: 150});
  assert.deepEqual(centreOn(149, 3, bd), {lo: 147, hi: 150});
  assert.deepEqual(follow({lo: 110, hi: 120}, 115, bd), {lo: 110, hi: 120});
  assert.deepEqual(follow({lo: 110, hi: 120}, 125, bd), {lo: 116, hi: 126});
  assert.deepEqual(follow({lo: 110, hi: 120}, 105, bd), {lo: 104, hi: 114});
});
test('km under the pointer and ruler ticks', () => {
  assert.equal(kmAt({lo: 110, hi: 120}, 0.25), 112.5);
  assert.equal(kmAt({lo: 110, hi: 120}, 2), 120);
  assert.equal(tickStep(50), 10);
  assert.equal(tickStep(3), 0.5);
  assert.equal(tickStep(0.4), 0.1);
  assert.deepEqual(ticks({lo: 110.3, hi: 112}), [110.5, 111, 111.5, 112]);
  assert.equal(spanLabel({lo: 110, hi: 113}), '3.0 km');
  assert.equal(spanLabel({lo: 110, hi: 110.4}), '400 m');
});
test('snap lands on the nearest target inside the tolerance only', () => {
  assert.equal(snapKm(120.27, [120.28, 121.88], 0.05), 120.28);
  assert.equal(snapKm(120.2, [120.28, 121.88], 0.05), 120.2);
  assert.equal(snapKm(121.0, [120.98, 121.03], 0.05), 120.98);
  assert.equal(snapKm(121.0, [], 0.05), 121);
});
test('overview drag keeps the grabbed point under the pointer', () => {
  assert.deepEqual(dragWindow({lo: 110, hi: 120}, 130, 0.5, bd), {lo: 125, hi: 135});
  assert.deepEqual(dragWindow({lo: 110, hi: 120}, 112, 0.2, bd), {lo: 110, hi: 120});
  assert.deepEqual(dragWindow({lo: 110, hi: 120}, 149, 0.5, bd), {lo: 140, hi: 150});
});
