// t11 Models in Settings (spec05 AC5.18-5.23), after Hyperion ui-settings-models + dsh-llm + credentials.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, mkdtempSync, readFileSync, statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {mutate, describe} from '../server/settings.mjs';
import {directory, discoverModels, envBase, fixedStatus, llmFor} from '../server/llm-providers.mjs';
import {describe as credDescribe, set as credSet, unset as credUnset} from '../server/credentials.mjs';
import {roleFor} from '../server/auth.mjs';

const dir = mkdtempSync(join(tmpdir(), 'sa-llm-'));
const file = join(dir, 's.json'), credFile = join(dir, 'c.json');
const noDetect = async () => [];

test('AC5.18 the launch environment is the base layer: provider "deployment", both jobs routed, not removable', async () => {
  const env = {HYPERION_LLM_BASE_URL: 'https://api.mistral.ai/v1/', HYPERION_LLM_MODEL: 'mistral-small', HYPERION_LLM_API_KEY: 'sk-env'};
  assert.deepEqual(envBase({}), {});
  const c = llmFor('ask', {file, credFile, env});
  assert.deepEqual(c, {baseUrl: 'https://api.mistral.ai/v1', model: 'mistral-small', apiKey: 'sk-env', provider: 'deployment', local: false});
  const d = await directory({file, credFile, env, detectImpl: noDetect});
  assert.equal(d.rows[0].displayName, 'mistral.ai');
  assert.equal(d.rows[0].removable, false);
  assert.deepEqual(d.rows[0].credential, {configured: true, source: 'environment', writable: false});
  assert.equal(llmFor('ask', {file, credFile, env: {}}), null, 'nothing configured = no model');
});

test('AC5.19 credentials: value stored outside settings (mode 600), never described back; env-provided keys are read-only', () => {
  assert.equal(credSet('MISTRAL_KEY', 'sk-file', credFile, {})[0], 200);
  assert.equal((statSync(credFile).mode & 0o777).toString(8), '600');
  const d = credDescribe(['MISTRAL_KEY', 'NOPE_KEY'], credFile, {});
  assert.deepEqual(d, {MISTRAL_KEY: {configured: true, source: 'file', writable: true}, NOPE_KEY: {configured: false, source: null, writable: true}});
  assert.ok(!JSON.stringify(d).includes('sk-file'));
  assert.equal(credSet('MISTRAL_KEY', 'x', credFile, {MISTRAL_KEY: 'env'})[0], 409);
  assert.equal(credSet('bad name', 'x', credFile, {})[0], 400);
  assert.ok(!existsSync(file) || !readFileSync(file, 'utf8').includes('sk-file'), 'settings file never holds a key');
});

test('AC5.20 add a provider + catalog + routes through the llm namespace; job resolves to it with the stored key', async () => {
  const [code, body] = mutate({namespace: 'llm', expectedRevision: 0, ops: [
    {op: 'set', path: ['providers', 'mistral'], value: {name: 'Mistral', api: 'openai-completions', baseUrl: 'https://api.mistral.ai/v1', apiKeyEnv: 'MISTRAL_KEY', models: [{id: 'mistral-large-latest', contextWindow: 128000}]}},
    {op: 'set', path: ['routes', 'ask'], value: 'mistral/mistral-large-latest'},
  ]}, 'admin', file, {});
  assert.equal(code, 200, JSON.stringify(body));
  assert.deepEqual(llmFor('ask', {file, credFile, env: {}}), {baseUrl: 'https://api.mistral.ai/v1', model: 'mistral-large-latest', apiKey: 'sk-file', provider: 'mistral', local: false});
  assert.equal(llmFor('letter', {file, credFile, env: {}}), null, 'letter is routed separately');
  const d = await directory({file, credFile, env: {}, detectImpl: noDetect});
  assert.equal(d.rows[0].removable, true);
  assert.deepEqual(d.rows[0].credential, {configured: true, source: 'file', writable: true});
});

test('AC5.21 refused: route to a provider that is not set up, bad URL, bad id; Reviewer cannot read or write', () => {
  const rev = describe('admin', file, {}).llm.revision;
  for (const ops of [
    [{op: 'set', path: ['routes', 'letter'], value: 'ghost/m'}],
    [{op: 'set', path: ['providers', 'x2'], value: {name: 'X', baseUrl: 'ftp://x', models: []}}],
    [{op: 'set', path: ['providers', 'Bad Id'], value: {name: 'X', baseUrl: 'http://x', models: []}}],
    [{op: 'unset', path: ['providers', 'mistral']}],
  ]) assert.equal(mutate({namespace: 'llm', expectedRevision: rev, ops}, 'admin', file, {})[0], 400, JSON.stringify(ops));
  assert.equal(mutate({namespace: 'llm', expectedRevision: rev, ops: [{op: 'unset', path: ['routes', 'ask']}]}, 'reviewer', file, {})[0], 403);
  assert.ok(!('llm' in describe('reviewer', file, {})));
  for (const [m, u] of [['GET', '/llm/providers'], ['POST', '/llm/discover'], ['POST', '/credentials/set']]) assert.equal(roleFor(m, u), 'admin');
  assert.equal(credUnset('MISTRAL_KEY', credFile, {})[0], 200);
});

test('AC5.22 plugin auto-detect kept: running local servers appear as dormant rows, hidden once added', async () => {
  const detectImpl = async () => [{id: 'ollama', label: 'Ollama', found: true, base_url: 'http://127.0.0.1:11434/v1', models: ['qwen2.5:7b']}, {id: 'vllm', label: 'vLLM', found: false}];
  let d = await directory({file, credFile, env: {}, detectImpl});
  const o = d.rows.find(r => r.provider === 'ollama');
  assert.equal(o.configured, false);
  assert.equal(o.source, 'detected');
  assert.deepEqual(o.profile.models, [{id: 'qwen2.5:7b'}]);
  const rev = describe('admin', file, {}).llm.revision;
  assert.equal(mutate({namespace: 'llm', expectedRevision: rev, ops: [{op: 'set', path: ['providers', 'ollama'], value: {name: 'Ollama', baseUrl: 'http://127.0.0.1:11434/v1', models: [{id: 'qwen2.5:7b'}]}}]}, 'admin', file, {})[0], 200);
  d = await directory({file, credFile, env: {}, detectImpl});
  assert.deepEqual(d.rows.filter(r => r.provider === 'ollama').map(r => r.source), ['settings']);
  assert.equal(d.rows.find(r => r.provider === 'ollama').local, true);
});

test('AC5.23 Find models lists what the endpoint offers, with the stored key, and reports refusals plainly', async () => {
  credSet('MISTRAL_KEY', 'sk-file', credFile, {});
  let seen;
  const fetchImpl = async (url, init) => { seen = {url, auth: init.headers.authorization}; return {ok: true, json: async () => ({data: [{id: 'a'}, {id: 'b'}]})}; };
  const [, ok] = await discoverModels({baseUrl: 'https://api.mistral.ai/v1/', apiKeyEnv: 'MISTRAL_KEY'}, {credFile, env: {}, fetchImpl});
  assert.deepEqual(ok.result.models, ['a', 'b']);
  assert.deepEqual(seen, {url: 'https://api.mistral.ai/v1/models', auth: 'Bearer sk-file'});
  const [, no] = await discoverModels({baseUrl: 'https://x/v1'}, {credFile, env: {}, fetchImpl: async () => ({ok: false, status: 401})});
  assert.equal(no.error, 'The provider refused the key (401)');
  assert.equal((await discoverModels({baseUrl: 'nope'}))[0], 400);
});

test('AC5.25 fixed models (embedding, OCR) show status only, from what the engine recorded', () => {
  const kb = {editions: [{parse_report: {pages: 96, pages_with_text: 92, embedder: 'google/embeddinggemma', embedder_is_mock: false}}]};
  const f = fixedStatus(kb, {});
  assert.deepEqual(f.map(x => [x.id, x.state]), [['embed-search', 'warn'], ['embed-standards', 'ok'], ['ocr', 'warn']]);
  assert.equal(f[1].model, 'google/embeddinggemma');
  assert.match(f[2].detail, /92 of 96/);
  assert.equal(fixedStatus(kb, {HYPERION_EMBED_MODEL: 'm', HYPERION_EMBED_DEVICE: 'cuda'})[0].detail, 'Runs on cuda');
  assert.equal(fixedStatus(null, {})[1].state, 'warn');
});
