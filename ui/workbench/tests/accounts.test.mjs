// node --test tests/accounts.test.mjs  (saarthi-accounts: slice 1 My account profile + change password; slice 2 Admin accounts + UI helpers)
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync, statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {addUser, loadUsers, login, sessionFrom, updateProfile, changePassword, listAccounts, createAccount, setRole, setDisabled,
  resetPassword, unlockAccount, roleFor, gate} from '../server/auth.mjs';
import {accountAvailable, passwordProblem, enabledAdminCount, setAccountRole} from '../src/settings/accounts.ts';
import {registerSection, visibleSections, probeSections} from '../src/settings/registry.ts';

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

// ---- slice 2: Admin accounts ----

test('admin: list shows status and never a hash or salt; add refuses a taken username; first account must be Admin', () => {
  const {dir, file} = setup();
  try {
    const l = listAccounts(file);
    assert.deepEqual(l.map(a => [a.username, a.role, a.disabled, a.locked]), [['asha', 'reviewer', false, false], ['ravi', 'admin', false, false]]);
    assert.ok(!/salt|hash/.test(JSON.stringify(l)));
    assert.throws(() => createAccount({username: 'ASHA', email: 'x@nhai.test', name: 'X Y', role: 'reviewer', password: 'long-enough-1'}, file), /taken/);
    assert.throws(() => createAccount({username: 'meena', email: 'ravi@nhai.test', name: 'Meena', role: 'reviewer', password: 'long-enough-1'}, file), /already used/);
    assert.throws(() => createAccount({username: 'meena', email: 'm@nhai.test', name: 'Meena', role: 'reviewer', password: 'short'}, file), /10 characters/);
    createAccount({username: 'meena', email: 'm@nhai.test', name: 'Meena', role: 'reviewer', password: 'long-enough-1'}, file);
    assert.equal(login('meena', 'long-enough-1', loadUsers(file)).ok, true);
    const empty = join(dir, 'empty.json');
    assert.throws(() => createAccount({username: 'first', email: 'f@nhai.test', name: 'First', role: 'reviewer', password: 'long-enough-1'}, empty), /first account must be an Admin/);
    createAccount({username: 'first', email: 'f@nhai.test', name: 'First', role: 'admin', password: 'long-enough-1'}, empty);
    assert.equal(loadUsers(empty).length, 1);
  } finally { rmSync(dir, {recursive: true}); }
});

test('admin: the last enabled Admin can never be demoted or disabled (server-enforced)', () => {
  const {dir, file} = setup();
  try {
    assert.throws(() => setRole('ravi', 'reviewer', file), /last enabled Admin cannot be demoted/);
    assert.throws(() => setDisabled('ravi', true, {file}), /last enabled Admin cannot be disabled/);
    setRole('asha', 'admin', file);
    setDisabled('asha', true, {by: 'ravi', file});           // a disabled Admin does not count
    assert.throws(() => setRole('ravi', 'reviewer', file), /last enabled Admin/);
    assert.throws(() => setDisabled('ravi', true, {file}), /last enabled Admin/);
    setDisabled('asha', false, {file});
    setRole('ravi', 'reviewer', file);                       // two enabled Admins: one may step down
    assert.throws(() => setRole('asha', 'reviewer', file), /last enabled Admin/);
    assert.equal(loadUsers(file).filter(u => u.role === 'admin' && !u.disabled).length, 1);
    assert.throws(() => setRole('nobody', 'admin', file), /not found/);
    assert.throws(() => setRole('ravi', 'owner', file), /role must be/);
  } finally { rmSync(dir, {recursive: true}); }
});

test('admin: disable signs out and refuses sign-in; nobody disables themselves; role change reaches live sessions', () => {
  const {dir, file} = setup();
  try {
    addUser({username: 'kiran', email: 'kiran@nhai.test', name: 'Kiran', role: 'admin', password: 'correct-horse-3'}, file);
    const s = login('asha', 'correct-horse-1', loadUsers(file));
    setRole('asha', 'admin', file);
    assert.equal(sessionFrom(hdr(s.cookie)).role, 'admin');
    assert.throws(() => setDisabled('ravi', true, {by: 'RAVI', file}), /your own account/);
    setDisabled('asha', true, {by: 'ravi', file});
    assert.equal(sessionFrom(hdr(s.cookie)), null);
    const r = login('asha', 'correct-horse-1', loadUsers(file));
    assert.equal(r.ok, false); assert.match(r.error, /disabled/);
    setDisabled('asha', false, {by: 'ravi', file});
    assert.equal(login('asha', 'correct-horse-1', loadUsers(file)).ok, true);
  } finally { rmSync(dir, {recursive: true}); }
});

test('admin: reset password (10+) signs the account out and clears a lock; unlock clears a lock', () => {
  const {dir, file} = setup();
  try {
    addUser({username: 'lena', email: 'lena@nhai.test', name: 'Lena', role: 'reviewer', password: 'correct-horse-4'}, file);
    const s = login('lena', 'correct-horse-4', loadUsers(file));
    for (let i = 0; i < 5; i++) login('lena', 'wrong-guess', loadUsers(file));
    assert.equal(listAccounts(file).find(a => a.username === 'lena').locked, true);
    assert.match(login('lena', 'correct-horse-4', loadUsers(file)).error, /Too many/);
    unlockAccount('lena', file);
    assert.equal(listAccounts(file).find(a => a.username === 'lena').locked, false);
    assert.equal(login('lena', 'correct-horse-4', loadUsers(file)).ok, true);
    assert.throws(() => resetPassword('lena', 'short', file), /10 characters/);
    for (let i = 0; i < 5; i++) login('lena', 'wrong-guess', loadUsers(file));
    resetPassword('lena', 'brand-new-pass-1', file);
    assert.equal(sessionFrom(hdr(s.cookie)), null);
    assert.equal(login('lena', 'correct-horse-4', loadUsers(file)).ok, false);
    assert.equal(login('lena', 'brand-new-pass-1', loadUsers(file)).ok, true);
    assert.ok(!JSON.stringify(loadUsers(file)).includes('brand-new-pass-1'));
    assert.throws(() => unlockAccount('nobody', file), /not found/);
  } finally { rmSync(dir, {recursive: true}); }
});

test('admin: /accounts is Admin-only (reads included); /account stays open to any signed-in user', () => {
  const {dir, file} = setup();
  try {
    for (const m of ['GET', 'POST']) for (const u of ['/accounts', '/accounts/asha/role', '/accounts?x=1']) assert.equal(roleFor(m, u), 'admin');
    assert.equal(roleFor('GET', '/account'), null);
    assert.equal(roleFor('POST', '/account/password'), null);
    const users = loadUsers(file);
    const rev = login('asha', 'correct-horse-1', users), adm = login('ravi', 'correct-horse-2', users);
    assert.equal(gate('GET', '/accounts', hdr(rev.cookie), users)[0], 403);
    assert.equal(gate('POST', '/accounts/ravi/disable', hdr(rev.cookie), users)[0], 403);
    assert.equal(gate('GET', '/accounts', {}, users)[0], 401);
    assert.equal(gate('GET', '/accounts', hdr(adm.cookie), users), null);
    assert.equal(gate('GET', '/account', hdr(rev.cookie), users), null);
  } finally { rmSync(dir, {recursive: true}); }
});

test('bridge: /accounts routes sit behind the gate and map every action', async () => {
  const {readFileSync} = await import('node:fs');
  const src = readFileSync(new URL('../server/dpr-bridge.mjs', import.meta.url), 'utf8');
  const route = src.indexOf("req.url.startsWith('/accounts/')"), gateAt = src.indexOf('const denied = gate(');
  assert.ok(gateAt > 0 && route > gateAt);
  for (const fn of ['listAccounts()', 'createAccount(', 'setRole(who', 'setDisabled(who', 'resetPassword(who', 'unlockAccount(who']) assert.ok(src.includes(fn), fn);
  assert.match(src, /role\|disable\|reset-password\|unlock/);
});

// ---- UI helpers (src/settings/accounts.ts, registry probes) ----

const fakeFetch = (status, body) => async () => ({ok: status < 400, status, json: async () => body});

test('ui: My account is hidden when GET /account answers 409 (sign-in off) and shown otherwise', async () => {
  assert.equal(await accountAvailable(fakeFetch(409, {ok: false})), false);
  assert.equal(await accountAvailable(fakeFetch(200, {ok: true, user: {}})), true);
  assert.equal(await accountAvailable(async () => { throw new Error('down'); }), false);
  registerSection({id: 'acct-probe-yes', order: 1, label: 'Yes', available: async () => true, render: () => null});
  registerSection({id: 'acct-probe-no', order: 2, label: 'No', available: async () => false, render: () => null});
  registerSection({id: 'acct-probe-err', order: 3, label: 'Err', available: async () => { throw new Error('x'); }, render: () => null});
  const ok = await probeSections();
  assert.ok(ok.has('acct-probe-yes') && !ok.has('acct-probe-no') && !ok.has('acct-probe-err'));
  const ids = visibleSections(true, ok).map(s => s.id), none = visibleSections(true).map(s => s.id);
  assert.ok(ids.includes('acct-probe-yes') && !ids.includes('acct-probe-no'));
  assert.ok(!none.includes('acct-probe-yes'));   // hidden until its probe says yes
});

test('ui: password form checks and server errors come back as text', async () => {
  assert.match(passwordProblem('', 'long-enough-1', 'long-enough-1'), /current/);
  assert.match(passwordProblem('old-pass-123', 'short', 'short'), /10 characters/);
  assert.match(passwordProblem('old-pass-123', 'long-enough-1', 'long-enough-2'), /do not match/);
  assert.match(passwordProblem('long-enough-1', 'long-enough-1', 'long-enough-1'), /differ/);
  assert.equal(passwordProblem('old-pass-123', 'long-enough-1', 'long-enough-1'), null);
  const r = await setAccountRole('ravi', 'reviewer', fakeFetch(409, {ok: false, error: 'the last enabled Admin cannot be demoted'}));
  assert.deepEqual(r, {ok: false, error: 'the last enabled Admin cannot be demoted'});
  assert.equal(enabledAdminCount([{role: 'admin'}, {role: 'admin', disabled: true}, {role: 'reviewer'}]), 1);
});

// saarthi-accounts review fixes (C1 defence, M3, M4, M5)
test('review M5: passwords must be strings of 10-256 chars', async () => {
  const {checkPassword} = await import('../server/auth.mjs');
  assert.throws(() => checkPassword({a: 1}), /must be text/);
  assert.throws(() => checkPassword(12345678901), /must be text/);
  assert.throws(() => checkPassword('short'), /at least 10/);
  assert.throws(() => checkPassword('x'.repeat(257)), /at most 256/);
  checkPassword('x'.repeat(10)); checkPassword('x'.repeat(256));
});

// ---- review 12 Dec (re-review M2): behavioural tests for C1 (sign-in-off /accounts guard) and M3 (strict boolean) ----
test('re-review M3: setDisabled refuses non-boolean values', () => {
  const {dir, file} = setup();
  try {
    for (const v of ['true', 1, 0, null, undefined, 'false']) assert.throws(() => setDisabled('asha', v, {by: 'ravi', file}), /true or false/);
    assert.ok(!loadUsers(file).find(u => u.username === 'asha').disabled);
  } finally { rmSync(dir, {recursive: true}); }
});

test('re-review C1/M3: bridge /accounts behaviour with sign-in off and on', async () => {
  const {EventEmitter} = await import('node:events');
  const {writeFileSync} = await import('node:fs');
  const {dprBridge} = await import('../server/dpr-bridge.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'acc-bridge-')), file = join(dir, 'users.json');
  const env = {d: process.env.HYPERION_SIDECAR_DIR, u: process.env.HYPERION_USERS_FILE};
  process.env.HYPERION_SIDECAR_DIR = dir; process.env.HYPERION_USERS_FILE = file;
  writeFileSync(file, '[]');
  let handler; dprBridge().configureServer({middlewares: {use: (p, fn) => { if (p === '/api/dpr') handler = fn; }}});
  const call = (method, url, body, cookie) => new Promise(resolve => {
    const req = new EventEmitter();
    Object.assign(req, {method, url, socket: {remoteAddress: '127.0.0.1'}, destroy() {},
      headers: {'x-saarthi-client': 'workbench', host: 'localhost', ...(cookie ? {cookie} : {})}});
    const res = {statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, writeHead(c, h) { this.statusCode = c; Object.assign(this.headers, h || {}); },
      end(s) { let j = {}; try { j = JSON.parse(String(s ?? '{}')); } catch { /* not json */ } resolve({code: this.statusCode, body: j, headers: this.headers}); }};
    handler(req, res, () => resolve({code: 'next'}));
    setImmediate(() => { if (body !== undefined) req.emit('data', JSON.stringify(body)); req.emit('end'); });
  });
  try {
    // sign-in off: every per-account action is refused; only adding the first account (an Admin) is allowed
    for (const a of ['role', 'disable', 'reset-password', 'unlock']) assert.equal((await call('POST', `/accounts/asha/${a}`, {})).code, 409);
    assert.equal((await call('POST', '/accounts', {username: 'rev1', email: 'rev1@nhai.test', name: 'Rev One', role: 'reviewer', password: 'correct-horse-1'})).code, 400);
    const first = await call('POST', '/accounts', {username: 'boss', email: 'boss@nhai.test', name: 'Boss', role: 'admin', password: 'correct-horse-1'});
    assert.equal(first.code, 200);
    // sign-in on: no session -> refused; Admin session -> strict boolean enforced
    assert.notEqual((await call('POST', '/accounts/boss/unlock', {})).code, 200);
    createAccount({username: 'asha', email: 'asha@nhai.test', name: 'Asha', role: 'reviewer', password: 'correct-horse-2'}, file);
    const s = login('boss', 'correct-horse-1', loadUsers(file));
    const ck = String(s.cookie).split(';')[0];
    const bad = await call('POST', '/accounts/asha/disable', {disabled: 'true'}, ck);
    assert.equal(bad.code, 400); assert.match(bad.body.error, /true or false/);
    assert.equal((await call('POST', '/accounts/asha/disable', {disabled: true}, ck)).code, 200);
  } finally {
    if (env.d === undefined) delete process.env.HYPERION_SIDECAR_DIR; else process.env.HYPERION_SIDECAR_DIR = env.d;
    if (env.u === undefined) delete process.env.HYPERION_USERS_FILE; else process.env.HYPERION_USERS_FILE = env.u;
    rmSync(dir, {recursive: true});
  }
});
