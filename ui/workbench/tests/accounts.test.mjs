// node --test tests/accounts.test.mjs  (saarthi-accounts slice 1: My account profile + change password)
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync, statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {addUser, loadUsers, login, sessionFrom, updateProfile, changePassword} from '../server/auth.mjs';

const setup = () => {
  const dir = mkdtempSync(join(tmpdir(), 'sa-acc-')), file = join(dir, 'users.json');
  addUser({username: 'asha', email: 'asha@nhai.test', name: 'Asha R', role: 'reviewer', password: 'correct-horse-1'}, file);
  addUser({username: 'ravi', email: 'ravi@nhai.test', name: 'Ravi K', role: 'admin', password: 'correct-horse-2'}, file);
  return {dir, file};
};
const hdr = cookie => ({cookie: cookie.split(';')[0]});

test('profile: name and email change; username, role and password stay; live session updated', () => {
  const {dir, file} = setup();
  try {
    const s = login('asha', 'correct-horse-1', loadUsers(file));
    const u = updateProfile('asha', {name: 'Asha Rao', email: 'asha.rao@nhai.test'}, file);
    assert.deepEqual(u, {username: 'asha', email: 'asha.rao@nhai.test', name: 'Asha Rao', role: 'reviewer'});
    assert.equal(sessionFrom(hdr(s.cookie)).name, 'Asha Rao');
    assert.equal(login('asha.rao@nhai.test', 'correct-horse-1', loadUsers(file)).ok, true);
    assert.equal(statSync(file).mode & 0o777, 0o600);
  } finally { rmSync(dir, {recursive: true}); }
});

test('profile: rejects a bad email, a bad name, and an email another account uses', () => {
  const {dir, file} = setup();
  try {
    assert.throws(() => updateProfile('asha', {email: 'nope'}, file), /email/);
    assert.throws(() => updateProfile('asha', {name: '<x>'}, file), /name/);
    assert.throws(() => updateProfile('asha', {email: 'RAVI@nhai.test'}, file), /already used/);
    assert.throws(() => updateProfile('asha', {email: 'ravi'}, file), /email/);
  } finally { rmSync(dir, {recursive: true}); }
});

test('password: needs the current one, 10+ chars, a change; signs out other sessions only', () => {
  const {dir, file} = setup();
  try {
    const a = login('asha', 'correct-horse-1', loadUsers(file)), b = login('asha', 'correct-horse-1', loadUsers(file));
    const other = login('ravi', 'correct-horse-2', loadUsers(file));
    assert.throws(() => changePassword('asha', 'wrong-password', 'new-password-9', {file}), /current password/);
    assert.throws(() => changePassword('asha', 'correct-horse-1', 'short', {file}), /10 characters/);
    assert.throws(() => changePassword('asha', 'correct-horse-1', 'correct-horse-1', {file}), /differ/);
    const keep = sessionFrom(hdr(a.cookie)).token;
    changePassword('asha', 'correct-horse-1', 'new-password-9', {keepToken: keep, file});
    assert.ok(sessionFrom(hdr(a.cookie)));
    assert.equal(sessionFrom(hdr(b.cookie)), null);
    assert.ok(sessionFrom(hdr(other.cookie)));
    assert.equal(login('asha', 'correct-horse-1', loadUsers(file)).ok, false);
    assert.equal(login('asha', 'new-password-9', loadUsers(file)).ok, true);
    assert.ok(!JSON.stringify(loadUsers(file)).includes('new-password-9'));
  } finally { rmSync(dir, {recursive: true}); }
});

test('bridge: /account routes sit behind the gate and act only on the signed-in user', async () => {
  const {readFileSync} = await import('node:fs');
  const src = readFileSync(new URL('../server/dpr-bridge.mjs', import.meta.url), 'utf8');
  const route = src.indexOf("req.url.startsWith('/account/')"), gateAt = src.indexOf('const denied = gate(');
  assert.ok(gateAt > 0 && route > gateAt);
  assert.match(src, /updateProfile\(me\.username/);
  assert.match(src, /changePassword\(me\.username, j\?\.current, j\?\.next, \{keepToken: me\.token\}\)/);
});
