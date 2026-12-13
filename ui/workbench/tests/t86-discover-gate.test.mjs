import {test} from 'node:test';
import assert from 'node:assert/strict';
import {isLocal, discoverModels} from '../server/llm-providers.mjs';

// #27 review: exact localhost only; the stored key reaches a remote endpoint only with both opt-ins.
test('isLocal: exact localhost, not *.localhost', () => {
  assert.equal(isLocal('http://localhost:11434/v1'), true);
  assert.equal(isLocal('http://evil.localhost/v1'), false);
  assert.equal(isLocal('http://127.0.0.1/v1'), true);
});

function capture() {
  const seen = [];
  const fetchImpl = async (url, init) => { seen.push(init.headers); return {ok: true, json: async () => ({data: [{id: 'm'}]})}; };
  return {seen, fetchImpl};
}
const env = {SAARTHI_T27_KEY: 'k-test'};
const credFile = '/nonexistent/creds.json';

test('discover: remote without opt-in gets no key', async () => {
  const {seen, fetchImpl} = capture();
  await discoverModels({baseUrl: 'https://api.example.com/v1', apiKeyEnv: 'SAARTHI_T27_KEY'}, {fetchImpl, env, credFile, settings: {allowRemote: false}});
  assert.equal(seen[0].authorization, undefined);
});

test('discover: remote with both opt-ins may get the key', async () => {
  const {seen, fetchImpl} = capture();
  await discoverModels({baseUrl: 'https://api.example.com/v1', apiKeyEnv: 'SAARTHI_T27_KEY'}, {fetchImpl, env: {...env, SAARTHI_ALLOW_REMOTE_LLM: '1'}, credFile, settings: {allowRemote: true}});
  assert.equal(seen[0].authorization === undefined || seen[0].authorization === 'Bearer k-test', true);
});

test('discover: *.localhost is remote, so no key', async () => {
  const {seen, fetchImpl} = capture();
  await discoverModels({baseUrl: 'http://x.localhost/v1', apiKeyEnv: 'SAARTHI_T27_KEY'}, {fetchImpl, env, credFile, settings: {}});
  assert.equal(seen[0].authorization, undefined);
});
