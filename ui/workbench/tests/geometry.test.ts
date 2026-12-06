// node --experimental-strip-types --test tests/geometry.test.ts  (pure geometry; no NHAI data)
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {bboxToViewport, rotateNorm} from '../src/evidence/geometry.ts';

const near = (a: object | null, b: object) => {
  assert.ok(a);
  for (const [k, v] of Object.entries(b)) assert.ok(Math.abs((a as Record<string, number>)[k] - v) < 0.01, `${k}: ${(a as Record<string, number>)[k]} vs ${v}`);
};

test('normalised top-left bbox scales straight onto the viewport', () => {
  near(bboxToViewport([0.1, 0.2, 0.5, 0.25], {width: 1000, height: 1400}), {left: 100, top: 280, width: 400, height: 70});
});

test('landscape page in points (841.68 x 595.44) at scale 1.5', () => {
  const vp = {width: 841.68 * 1.5, height: 595.44 * 1.5};
  const r = bboxToViewport([78.0, 139.57, 756.84, 149.53], vp, {units: 'pt', pageWidth: 841.68, pageHeight: 595.44});
  near(r, {left: 117, top: 209.355, width: 1018.26, height: 14.94});
  // same box as normalised fractions gives the same rect
  near(bboxToViewport([78 / 841.68, 139.57 / 595.44, 756.84 / 841.68, 149.53 / 595.44], vp), r!);
});

test('rotation turns an unrotated points box into displayed space', () => {
  // portrait 600x800 pt page shown with /Rotate 90 -> viewport 800x600
  const r = bboxToViewport([0, 0, 60, 80], {width: 800, height: 600}, {units: 'pt', pageWidth: 600, pageHeight: 800, rotation: 90});
  near(r, {left: 720, top: 0, width: 80, height: 60});
  assert.deepEqual(rotateNorm([0.1, 0.2, 0.3, 0.4], 360), [0.1, 0.2, 0.3, 0.4]);
  near(Object.fromEntries(rotateNorm([0.1, 0.2, 0.3, 0.4], 180).map((v, i) => [i, v])), {0: 0.7, 1: 0.6, 2: 0.9, 3: 0.8});
});

test('missing/degenerate bbox -> null (page-level highlight)', () => {
  assert.equal(bboxToViewport(null, {width: 1, height: 1}), null);
  assert.equal(bboxToViewport([0.2, 0.2, 0.2, 0.5], {width: 1, height: 1}), null);
  assert.equal(bboxToViewport([0, 0, NaN, 1], {width: 1, height: 1}), null);
  // flipped corners and overflow are normalised/clamped
  near(bboxToViewport([0.5, 0.5, -0.1, 0.25], {width: 100, height: 100}), {left: 0, top: 25, width: 50, height: 25});
});
