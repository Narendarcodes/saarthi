// Review #29: the decision log reads and writes through the project-scoped route (spec 08 T8.5), never the
// deprecated unscoped /api/dpr/review that falls back to HYPERION_PROJECT.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {dprUrl} from '../src/data/api.ts';

test('useReviewLog uses dprUrl for GET and POST, with no unscoped review url left', () => {
  const s = readFileSync(new URL('../src/review/useReviewLog.ts', import.meta.url), 'utf8');
  assert.equal((s.match(/dprUrl\('\/review', project\)/g) || []).length, 2);
  assert.doesNotMatch(s, /fetch\([`']\/api\/dpr\/review/);
  assert.equal(dprUrl('/review', 'NH 753B'), '/api/dpr/p/NH%20753B/review');
});
