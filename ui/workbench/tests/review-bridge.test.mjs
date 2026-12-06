// node --test tests/review-bridge.test.mjs  (W4 decision API; fake sidecar, synthetic ids, no NHAI data)
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DECISIONS, handleReview, historyArgs, reviewArgs} from '../server/review.mjs';

const FID = '0f8fad5b-d9cb-469f-a165-70867728950e';
const base = {finding_id: FID, rule_version: '1', revision_sha256: ['4d150a04d957ff2a', 'not-a-sha'], observation: ' wording '};

test('four decisions + unlock map onto dpr_review actions', () => {
  assert.deepEqual(Object.keys(DECISIONS).sort(), ['accept_observation', 'disagree', 'needs_site_verification', 'not_applicable', 'unlock']);
  const a = reviewArgs({...base, decision: 'accept_observation'}, 'officer.a');
  assert.equal(a.ok, true);
  assert.equal(a.args.action, 'accept');
  assert.equal(a.args.reviewer, 'officer.a');
  assert.deepEqual(a.args.corrected, {decision: 'accept_observation', observation: 'wording', rule_version: '1', revision_sha256: ['4d150a04d957ff2a'], ui: 'workbench-w4'});
  assert.equal('reason' in a.args, false);
  assert.equal(reviewArgs({...base, decision: 'not_applicable', note: 'n/a here'}, 'o').args.action, 'reject');
  assert.equal(reviewArgs({...base, decision: 'disagree', note: 'wrong cell'}, 'o').args.reason, 'wrong cell');
  assert.equal(reviewArgs({...base, decision: 'needs_site_verification'}, 'o').args.action, 'comment');
  assert.equal(reviewArgs({...base, decision: 'unlock', note: 'reopen'}, 'o').args.action, 'comment');
});

test('note required for N/A, Disagree and unlock; other inputs validated', () => {
  for (const d of ['not_applicable', 'disagree', 'unlock']) {
    const r = reviewArgs({...base, decision: d, note: '   '}, 'o');
    assert.equal(r.ok, false, d);
    assert.match(r.error, /note is required/);
  }
  assert.equal(reviewArgs({...base, decision: 'Accept'}, 'o').ok, false);
  assert.equal(reviewArgs({...base, finding_id: 'bad id!', decision: 'accept_observation'}, 'o').ok, false);
  assert.equal(reviewArgs({...base, rule_version: '', decision: 'accept_observation'}, 'o').ok, false);
  assert.equal(reviewArgs({...base, decision: 'accept_observation'}, '').ok, false);
  assert.equal(reviewArgs(null, 'o').ok, false);
});

test('reviewer comes from the bridge, not the request body', () => {
  const r = reviewArgs({...base, decision: 'accept_observation', reviewer: 'spoofed'}, 'bridge-user');
  assert.equal(r.args.reviewer, 'bridge-user');
});

test('history args: finding or project', () => {
  assert.deepEqual(historyArgs(`/review?finding_id=${FID}`), {ok: true, args: {finding_id: FID}});
  assert.deepEqual(historyArgs('/review?project=SYN1'), {ok: true, args: {project: 'SYN1'}});
  assert.equal(historyArgs('/review').ok, false);
});

test('handleReview routes POST to dpr_review and GET to dpr_review_history', async () => {
  const calls = [];
  const run = async (n, a) => { calls.push([n, a]); return {ok: true, tool: n, result: {decision_id: 'd1'}}; };
  const [c1, b1] = await handleReview('POST', '/review', JSON.stringify({...base, decision: 'accept_observation'}), 'o', run);
  assert.equal(c1, 200); assert.equal(b1.ok, true); assert.equal(calls[0][0], 'dpr_review');
  const [c2] = await handleReview('GET', '/review?project=SYN1', '', 'o', run);
  assert.equal(c2, 200); assert.deepEqual(calls[1], ['dpr_review_history', {project: 'SYN1'}]);
  const [c3, b3] = await handleReview('POST', '/review', '{bad', 'o', run);
  assert.equal(c3, 400); assert.equal(b3.ok, false);
  const [c4, b4] = await handleReview('POST', '/review', JSON.stringify({...base, decision: 'disagree'}), 'o', run);
  assert.equal(c4, 400); assert.match(b4.error, /note/);
  assert.equal(calls.length, 2, 'invalid requests never reach the sidecar');
  assert.equal((await handleReview('DELETE', '/review', '', 'o', run))[0], 404);
});

test('a failing sidecar is reported, not thrown (UI shows "Not saved: sidecar offline")', async () => {
  const [code, body] = await handleReview('POST', '/review', JSON.stringify({...base, decision: 'accept_observation'}), 'o', async () => { throw new Error('spawn python3 ENOENT'); });
  assert.equal(code, 200);
  assert.equal(body.ok, false);
  assert.match(body.error, /^sidecar failed/);
});
