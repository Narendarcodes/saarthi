// Spec 08 T8.6 (AC8.6): a remote model is refused unless llm.allowRemote AND SAARTHI_ALLOW_REMOTE_LLM=1.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, writeFileSync, readFileSync, readdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {llmFor, isLocal} from '../server/llm-providers.mjs';
import {llmState, authHeader} from '../server/llm-ask.mjs';

const dir = mkdtempSync(join(tmpdir(), 't86-'));
process.env.HYPERION_SETTINGS_FILE = join(dir, 'absent.json');
function settings(llm) { const f = join(dir, `s${Math.random()}.json`); writeFileSync(f, JSON.stringify({llm: {revision: 1, user: llm}})); return f; }
const mistral = allowRemote => ({providers: {mistral: {name: 'Mistral', api: 'openai-completions', baseUrl: 'https://api.mistral.ai/v1', apiKeyEnv: 'MISTRAL_API_KEY', models: [{id: 'mistral-small'}]}},
  routes: {ask: 'mistral/mistral-small'}, ...(allowRemote === undefined ? {} : {allowRemote})});
const env = extra => ({MISTRAL_API_KEY: 'k-test', ...extra});

test('AC8.6 all four opt-in combinations for https://api.mistral.ai', () => {
  for (const [allow, flag, ok] of [[false, undefined, false], [true, undefined, false], [false, '1', false], [true, '1', true]]) {
    const opts = {file: settings(mistral(allow)), env: env(flag ? {SAARTHI_ALLOW_REMOTE_LLM: flag} : {}), credFile: join(dir, 'none.json')};
    if (ok) assert.equal(llmFor('ask', opts).baseUrl, 'https://api.mistral.ai/v1');
    else assert.throws(() => llmFor('ask', opts), e => e.code === 'REMOTE_LLM_BLOCKED' && /REMOTE_LLM_BLOCKED/.test(e.message), `allow=${allow} flag=${flag}`);
  }
  const opts = {file: settings(mistral(true)), env: env({SAARTHI_ALLOW_REMOTE_LLM: 'true'}), credFile: join(dir, 'none.json')};
  assert.throws(() => llmFor('ask', opts), {code: 'REMOTE_LLM_BLOCKED'});  // only exactly "1"
});

test('the env base layer is gated too, and llmState reports the block without throwing', () => {
  const e = {HYPERION_LLM_BASE_URL: 'https://api.mistral.ai/v1', HYPERION_LLM_MODEL: 'm', HYPERION_LLM_API_KEY: 'k', HYPERION_SETTINGS_FILE: join(dir, 'absent.json')};
  const st = llmState(e);
  assert.equal(st.cfg, null); assert.equal(st.blocked, 'REMOTE_LLM_BLOCKED');
});

test('no injected key: remote without a key is not configured; local runs keyless with no auth header', () => {
  const opts = {file: settings(mistral(true)), env: {SAARTHI_ALLOW_REMOTE_LLM: '1'}, credFile: join(dir, 'none.json')};
  assert.equal(llmFor('ask', opts), null);
  const local = {providers: {ollama: {name: 'Ollama', api: 'openai-completions', baseUrl: 'http://127.0.0.1:11434/v1', models: [{id: 'q'}]}}, routes: {ask: 'ollama/q'}};
  const c = llmFor('ask', {file: settings(local), env: {}, credFile: join(dir, 'none.json')});
  assert.equal(c.apiKey, null); assert.equal(c.local, true);
  assert.deepEqual(authHeader(c), {});
  assert.deepEqual(authHeader({apiKey: 'k'}), {authorization: 'Bearer k'});
  for (const f of readdirSync(new URL('../server/', import.meta.url))) if (f.endsWith('.mjs'))
    assert.doesNotMatch(readFileSync(new URL(`../server/${f}`, import.meta.url), 'utf8'), /['"]injected['"]/, f);
});

test('directory reports both halves of the opt-in', async () => {
  const {directory} = await import('../server/llm-providers.mjs');
  const d = await directory({file: settings(mistral(true)), env: {SAARTHI_ALLOW_REMOTE_LLM: '1'}, credFile: join(dir, 'none.json'), detectImpl: async () => []});
  assert.equal(d.allowRemote, true); assert.equal(d.remoteEnv, true);
  const e = await directory({file: settings(mistral(false)), env: {}, credFile: join(dir, 'none.json'), detectImpl: async () => []});
  assert.equal(e.allowRemote, false); assert.equal(e.remoteEnv, false);
});

test('local means loopback or LAN-private', () => {
  for (const u of ['http://localhost:11434', 'http://127.0.0.1:8080', 'http://[::1]:1', 'http://10.0.0.5', 'http://192.168.1.9', 'http://172.20.0.2', 'http://[fd12::1]'])
    assert.equal(isLocal(u), true, u);
  for (const u of ['https://api.mistral.ai', 'http://172.32.0.1', 'http://8.8.8.8', 'http://127.0.0.1.nip.io', 'http://localhost.evil.com', 'not a url'])
    assert.equal(isLocal(u), false, u);
});

test('review #27: LLM calls never follow a redirect (a 307 cannot forward DPR text to another host)', async () => {
  const {createServer} = await import('node:http');
  const {probeLlm, askLlm} = await import('../server/llm-ask.mjs');
  let hits = 0;
  const target = createServer((req, res) => { hits++; res.end('{"data":[],"choices":[{"message":{"content":"x"}}]}'); });
  await new Promise(r => target.listen(0, '127.0.0.1', r));
  const relay = createServer((req, res) => { res.writeHead(307, {location: `http://127.0.0.1:${target.address().port}${req.url}`}); res.end(); });
  await new Promise(r => relay.listen(0, '127.0.0.1', r));
  const cfg = {baseUrl: `http://127.0.0.1:${relay.address().port}/v1`, model: 'm', apiKey: ''};
  try {
    await probeLlm({cfg, now: Date.now() + 1e9, ttlMs: 0}).catch(() => {});
    await askLlm('q', {}, async () => ({}), {cfg, log: () => {}}).catch(() => {});
    assert.equal(hits, 0);
  } finally { relay.close(); target.close(); }
  for (const f of ['llm-ask.mjs', 'letter-llm.mjs', 'llm-providers.mjs']) {
    const s = readFileSync(new URL(`../server/${f}`, import.meta.url), 'utf8');
    const calls = (s.match(/fetchImpl[^(]*\)?\(`/g) || []).length, guarded = (s.match(/redirect: 'error'/g) || []).length;
    assert.ok(guarded >= calls && guarded > 0, `${f}: ${guarded} guarded of ${calls}`);
  }
});
