import {test} from 'node:test';
import assert from 'node:assert/strict';
import {dprUrl, projectFromHash} from '../src/data/api.ts';

test('project comes from the page route', () => {
  assert.equal(projectFromHash('#/p/NH753B/evaluation-centre/by-check?result=Failed'), 'NH753B');
  assert.equal(projectFromHash('#/p/NH%20X/home'), 'NH X');
  assert.equal(projectFromHash('#/projects'), null);
  assert.equal(projectFromHash('#/p/%E0%A4/home'), null);
});
test('urls are scoped only inside a project', () => {
  assert.equal(dprUrl('/catalog', 'NH753B'), '/api/dpr/p/NH753B/catalog');
  assert.equal(dprUrl('/catalog', null), '/api/dpr/catalog');
  assert.equal(dprUrl('/catalog', 'a/b'), '/api/dpr/p/a%2Fb/catalog');
});
