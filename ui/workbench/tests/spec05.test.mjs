// Spec 05 AC5.1-5.4: local sign-in, roles, gate, Model Hub detect.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {addUser, gate, loadUsers, login, logout, parseCookie, roleFor, sessionFrom, verifyPassword} from '../server/auth.mjs';
import {detect, useModel} from '../server/models.mjs';

const dir = mkdtempSync(join(tmpdir(), 'sa-auth-'));
const file = join(dir, 'users.json');

test('AC5.1 users file keeps hashes only, never the password', () => {
  addUser('Asha Admin', 'admin', 'correct horse 1', file);
  addUser('Ravi Reviewer', 'reviewer', 'battery staple 2', file);
  const raw = readFileSync(file, 'utf8');
  assert.ok(!raw.includes('correct horse'));
  assert.equal((statSync(file).mode & 0o777).toString(8), '600');
  assert.equal(loadUsers(file).length, 2);
  assert.throws(() => addUser('x', 'admin', 'short', file));
  assert.throws(() => addUser('Bob', 'owner', 'long enough pw', file));
  assert.ok(verifyPassword('correct horse 1', loadUsers(file)[0]));
  assert.ok(!verifyPassword('wrong', loadUsers(file)[0]));
});

test('AC5.2 sign-in, session cookie, wrong password, lockout, sign-out', () => {
  const users = loadUsers(file);
  assert.equal(login('Asha Admin', 'nope', users).ok, false);
  const r = login('asha admin', 'correct horse 1', users);
  assert.ok(r.ok && /HttpOnly; SameSite=Strict/.test(r.cookie));
  const cookie = r.cookie.split(';')[0];
  assert.deepEqual({name: sessionFrom({cookie}).name, role: sessionFrom({cookie}).role}, {name: 'Asha Admin', role: 'admin'});
  logout({cookie});
  assert.equal(sessionFrom({cookie}), null);
  for (let i = 0; i < 5; i++) login('Ravi Reviewer', 'bad', users);
  assert.match(login('Ravi Reviewer', 'battery staple 2', users).error, /Too many/);
  assert.equal(parseCookie('a=1; b=x%20y').b, 'x y');
});

test('AC5.3 gate: signed out is 401, Reviewer cannot do Admin actions, sign-in off lets all through', () => {
  const users = loadUsers(file);
  assert.equal(gate('GET', '/catalog', {}, users)[0], 401);
  assert.equal(gate('GET', '/health', {}, users), null);
  assert.equal(gate('GET', '/catalog', {}, []), null);
  const admin = login('Asha Admin', 'correct horse 1', users).cookie.split(';')[0];
  assert.equal(gate('POST', '/kb', {cookie: admin}, users), null);
  assert.equal(roleFor('POST', '/models/use'), 'admin');
  assert.equal(roleFor('GET', '/kb'), null);
  assert.equal(roleFor('POST', '/review'), null);
});

test('AC5.4 Model Hub detects local servers and switches only to a detected model', async () => {
  const fake = async url => {
    if (url.includes(':11434')) return {ok: true, json: async () => ({models: [{name: 'qwen2.5:7b'}]})};
    throw new Error('refused');
  };
  const d = await detect(fake);
  assert.deepEqual(d.find(x => x.id === 'ollama'), {id: 'ollama', label: 'Ollama', found: true, base_url: 'http://127.0.0.1:11434/v1', models: ['qwen2.5:7b']});
  assert.equal(d.find(x => x.id === 'lmstudio').found, false);
  const env = {HYPERION_LLM_API_KEY: 'secret'};
  assert.equal((await useModel({server: 'ollama', model: 'llama3'}, env, fake))[0], 400);
  const [code] = await useModel({server: 'ollama', model: 'qwen2.5:7b'}, env, fake);
  assert.equal(code, 200);
  assert.equal(env.HYPERION_LLM_MODEL, 'qwen2.5:7b');
  assert.equal(env.HYPERION_LLM_API_KEY, undefined);
});
