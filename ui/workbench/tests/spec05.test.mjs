// Spec 05 AC5.1-5.4 (+ t10 AC5.8-5.10): local sign-in by username or email, roles, gate, Model Hub detect.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, statSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {addUser, findUser, gate, hashPassword, loadUsers, login, logout, parseAddArgs, parseCookie, roleFor, sessionFrom, verifyPassword} from '../server/auth.mjs';
import {detect, useModel} from '../server/models.mjs';

const dir = mkdtempSync(join(tmpdir(), 'sa-auth-'));
const file = join(dir, 'users.json');
const asha = {username: 'asha', email: 'Asha.Rao@nhai.example', name: 'Asha Rao', role: 'admin', password: 'correct horse 1'};
const ravi = {username: 'ravi_r', email: 'ravi@nhai.example', name: 'Ravi Kumar', role: 'reviewer', password: 'battery staple 2'};

test('AC5.1 users file keeps hashes only, never the password', () => {
  addUser(asha, file);
  addUser(ravi, file);
  const raw = readFileSync(file, 'utf8');
  assert.ok(!raw.includes('correct horse'));
  assert.equal((statSync(file).mode & 0o777).toString(8), '600');
  assert.equal(loadUsers(file).length, 2);
  assert.throws(() => addUser({...asha, username: 'xy2', email: 'xy2@a.io', password: 'short'}, file), /10 characters/);
  assert.throws(() => addUser({...asha, username: 'bob', email: 'bob@a.io', role: 'owner'}, file), /role/);
  assert.ok(verifyPassword('correct horse 1', loadUsers(file)[0]));
  assert.ok(!verifyPassword('wrong', loadUsers(file)[0]));
});

test('AC5.8 an account has a username, an email and a display name, all validated and unique', () => {
  const u = loadUsers(file).find(x => x.username === 'asha');
  assert.deepEqual({username: u.username, email: u.email, name: u.name, role: u.role}, {username: 'asha', email: 'Asha.Rao@nhai.example', name: 'Asha Rao', role: 'admin'});
  assert.throws(() => addUser({...ravi, username: 'a b'}, file), /username/);
  assert.throws(() => addUser({...ravi, username: 'neo', email: 'not-an-email'}, file), /email/);
  assert.throws(() => addUser({...ravi, username: 'neo', name: ''}, file), /name/);
  assert.throws(() => addUser({...ravi, username: 'neo', email: 'ASHA.RAO@nhai.example'}, file), /already used/);
  assert.throws(() => addUser({...ravi, username: 'ravi@nhai.example', email: 'z@z.io'}, file), /username/); // no @ in a username, so a username can never equal an email
  // same username (any case) replaces the account rather than duplicating it
  addUser({...ravi, username: 'RAVI_R', name: 'Ravi K'}, file);
  assert.equal(loadUsers(file).filter(x => x.username.toLowerCase() === 'ravi_r').length, 1);
  addUser(ravi, file);
  // pre-t10 records (name only) still load: the name becomes the username
  const legacy = join(dir, 'legacy.json');
  writeFileSync(legacy, JSON.stringify([{name: 'Old Officer', role: 'reviewer', ...hashPassword('legacy pass 99')}]));
  assert.equal(loadUsers(legacy)[0].username, 'Old Officer');
});

test('AC5.9 CLI flags --username --email --name --role', () => {
  assert.deepEqual(parseAddArgs(['--username', 'asha', '--email', 'a@b.io', '--name', 'Asha Rao', '--role', 'admin']), {username: 'asha', email: 'a@b.io', name: 'Asha Rao', role: 'admin'});
  assert.deepEqual(parseAddArgs(['--username=asha', '--email=a@b.io', '--name=Asha Rao', '--role=reviewer']).role, 'reviewer');
  assert.throws(() => parseAddArgs(['--username', 'asha', '--role', 'admin']), /missing --email/);
  assert.throws(() => parseAddArgs(['Asha', 'admin']), /unknown argument/);
});

test('AC5.2/AC5.10 sign-in by username OR email, case-insensitive; display name does not sign in', () => {
  const users = loadUsers(file);
  assert.equal(login('asha', 'nope', users).ok, false);
  for (const id of ['asha', 'ASHA', ' Asha ', 'asha.rao@nhai.example', 'ASHA.RAO@NHAI.EXAMPLE']) {
    const r = login(id, 'correct horse 1', users);
    assert.ok(r.ok, `identifier ${id}`);
    assert.deepEqual(r.user, {username: 'asha', email: 'Asha.Rao@nhai.example', name: 'Asha Rao', role: 'admin'});
  }
  assert.equal(login('Asha Rao', 'correct horse 1', users).ok, false, 'display name is not a sign-in identifier');
  assert.equal(findUser('', users), undefined);
  const r = login('asha', 'correct horse 1', users);
  assert.ok(/HttpOnly; SameSite=Strict/.test(r.cookie));
  const cookie = r.cookie.split(';')[0];
  const s = sessionFrom({cookie});
  assert.deepEqual({username: s.username, name: s.name, role: s.role}, {username: 'asha', name: 'Asha Rao', role: 'admin'});
  logout({cookie});
  assert.equal(sessionFrom({cookie}), null);
  assert.match(login('nobody', 'x', users).error, /Username, email or password is wrong/);
  // lockout is per account, whichever identifier was used
  for (let i = 0; i < 3; i++) login('ravi_r', 'bad', users);
  for (let i = 0; i < 2; i++) login('RAVI@nhai.example', 'bad', users);
  assert.match(login('ravi_r', 'battery staple 2', users).error, /Too many/);
  assert.equal(parseCookie('a=1; b=x%20y').b, 'x y');
});

test('AC5.3 gate: signed out is 401, Reviewer cannot do Admin actions, sign-in off lets all through', () => {
  const users = loadUsers(file);
  assert.equal(gate('GET', '/catalog', {}, users)[0], 401);
  assert.equal(gate('GET', '/health', {}, users), null);
  assert.equal(gate('GET', '/catalog', {}, []), null);
  const admin = login('asha', 'correct horse 1', users).cookie.split(';')[0];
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
