// #26 review follow-up: /p/:project scoping for /setup and requirement decisions (unit, no DB).
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {requirementArgs, scopeSetupRequest, SCOPED_ROUTES} from '../server/projectPath.mjs';

const S = {project: 'NH753B', scoped: true};

test('setup: unscoped requests pass through untouched', () => {
  assert.deepEqual(scopeSetupRequest('/setup/docs?project=X', '', {project: '', scoped: false}), ['/setup/docs?project=X', '', null]);
});

test('setup: query project must match the path, absent one is filled in', () => {
  assert.deepEqual(scopeSetupRequest('/setup/docs', '', S), ['/setup/docs?project=NH753B', '', null]);
  assert.deepEqual(scopeSetupRequest('/setup/docs?project=NH753B', '', S), ['/setup/docs?project=NH753B', '', null]);
  assert.equal(scopeSetupRequest('/setup/docs?project=OTHER', '', S)[2], 'project in the query does not match the path');
});

test('setup: body project must match the path; create is refused under /p/:project', () => {
  const [, body] = scopeSetupRequest('/setup', JSON.stringify({action: 'doc-type', revision_id: 'r', doc_type: 'tcs'}), S);
  assert.equal(JSON.parse(body).project, 'NH753B');
  assert.equal(scopeSetupRequest('/setup', JSON.stringify({action: 'import', project: 'OTHER', folder: '/x'}), S)[2], 'project in the body does not match the path');
  assert.match(scopeSetupRequest('/setup', JSON.stringify({action: 'create', name: 'n'}), S)[2], /create a project/);
  assert.deepEqual(scopeSetupRequest('/setup', '{bad', S), ['/setup', '{bad', null]);
});

test('requirement decisions are per project; only the legacy project sees pre-#26 decisions', () => {
  assert.deepEqual(requirementArgs({project: '', scoped: false}, 'NH753B'), {});
  assert.deepEqual(requirementArgs(S, 'NH753B'), {project: 'NH753B', include_legacy: true});
  assert.deepEqual(requirementArgs({project: 'B2', scoped: true}, 'NH753B'), {project: 'B2', include_legacy: false});
  assert.ok(SCOPED_ROUTES.has('/requirements'));
});
