import {test} from 'node:test';
import assert from 'node:assert/strict';
import {postAllowed} from '../server/dpr-bridge.mjs';

test('P0-4: POST needs the workbench header; Origin must match the forwarded or direct host', () => {
  assert.equal(postAllowed({host: '127.0.0.1:5199'}), false);
  assert.equal(postAllowed({'x-saarthi-client': 'workbench', host: '127.0.0.1:5199'}), true);
  assert.equal(postAllowed({'x-saarthi-client': 'workbench', host: '127.0.0.1:5199', origin: 'https://evil.example'}), false);
  assert.equal(postAllowed({'x-saarthi-client': 'workbench', host: '127.0.0.1:5199', 'x-forwarded-host': 'box.example:8080', origin: 'https://box.example:8080'}), true);
  assert.equal(postAllowed({'x-saarthi-client': 'workbench', host: '127.0.0.1:5199', origin: 'null'}), false);
});
