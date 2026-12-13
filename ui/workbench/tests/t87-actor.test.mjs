// Spec 08 T8.7 (AC8.7): review decisions record the signed-in user's id when auth is on.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const dir = mkdtempSync(join(tmpdir(), 't87-'));
process.env.HYPERION_USERS_FILE = join(dir, 'users.json');
const {addUser, login} = await import('../server/auth.mjs');
const {actorFrom} = await import('../server/dpr-bridge.mjs');
const {reviewArgs, handleReview} = await import('../server/review.mjs');

const body = {finding_id: '0b2b7c1e-1111-4222-8333-444455556666', decision: 'accept_observation', rule_version: '1'};

test('auth on: the session username is the id, the display name is the reviewer', () => {
  addUser({username: 'asha', email: 'asha@example.org', name: 'Asha Rao', role: 'reviewer', password: 'correct horse 1'});
  const r = login('asha@example.org', 'correct horse 1');
  assert.ok(r.ok, r.error);
  const headers = {cookie: r.cookie.split(';')[0]};
  assert.deepEqual(actorFrom(headers, true), {name: 'Asha Rao', id: 'asha'});
  assert.deepEqual(actorFrom({}, true), {name: actorFrom({}, false).name, id: null});
});

test('auth off: HYPERION_REVIEWER, no id, even with a session cookie', () => {
  process.env.HYPERION_REVIEWER = 'Desk officer';
  const r = login('asha', 'correct horse 1');
  assert.deepEqual(actorFrom({cookie: r.cookie.split(';')[0]}, false), {name: 'Desk officer', id: null});
});

test('the decision write carries reviewer_id only when there is one; the page cannot set it', async () => {
  assert.equal(reviewArgs({...body, reviewer_id: 'mallory'}, 'Asha Rao', 'asha').args.reviewer_id, 'asha');
  assert.equal('reviewer_id' in reviewArgs({...body, reviewer_id: 'mallory'}, 'Desk officer').args, false);
  const seen = [];
  await handleReview('POST', '/review', JSON.stringify(body), 'Asha Rao', async (n, a) => (seen.push([n, a]), {ok: true, result: {}}), 'asha');
  assert.equal(seen[0][0], 'dpr_review');
  assert.equal(seen[0][1].reviewer, 'Asha Rao');
  assert.equal(seen[0][1].reviewer_id, 'asha');
  assert.equal('project' in seen[0][1], false);
  await handleReview('POST', '/review', JSON.stringify(body), 'Asha Rao', async (n, a) => (seen.push([n, a]), {ok: true, result: {}}), 'asha', 'NH753B');
  assert.equal(seen[1][1].project, 'NH753B');
});
