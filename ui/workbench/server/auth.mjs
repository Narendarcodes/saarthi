// Spec 05: local sign-in with two roles. Admin: configures models, imports standards, confirms or rejects rules.
// Reviewer: reviews projects (findings, letters, new projects). Users live in a JSON file OUTSIDE the repo
// (HYPERION_USERS_FILE, default ~/.saarthi-users.json) with scrypt hashes; passwords are never stored or logged.
// Sessions are in memory (a restart signs everyone out), HttpOnly + SameSite=Strict cookie, 12 h.
// Sign-in is off when the users file is missing or empty (single-officer dev mode, as before).
// t10: an account has a username, an email and a display name. Sign-in takes the username OR the email
// (case-insensitive); the display name is only what the review log and Settings show.
import {randomBytes, scryptSync, timingSafeEqual} from 'node:crypto';
import {existsSync, readFileSync, writeFileSync, chmodSync} from 'node:fs';
import {homedir} from 'node:os';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

export const ROLES = ['admin', 'reviewer'];
export const COOKIE = 'saarthi_session';
const TTL_MS = 12 * 3600 * 1000;
const sessions = new Map();
const fails = new Map();

export const usersFile = (env = process.env) => env.HYPERION_USERS_FILE || join(homedir(), '.saarthi-users.json');

export function loadUsers(file = usersFile()) {
  if (!existsSync(file)) return [];
  try {
    const u = JSON.parse(readFileSync(file, 'utf8'));
    if (!Array.isArray(u)) return [];
    // Records from before t10 had only a name: it becomes the username until the Admin re-adds the account.
    return u.filter(x => x && typeof x.name === 'string' && ROLES.includes(x.role) && x.salt && x.hash)
      .map(x => ({...x, username: String(x.username ?? x.name), email: String(x.email ?? '')}));
  } catch { return []; }
}

export const authEnabled = (users = loadUsers()) => users.length > 0;

export function hashPassword(password, salt = randomBytes(16).toString('hex')) {
  return {salt, hash: scryptSync(String(password), salt, 64).toString('hex')};
}

export function verifyPassword(password, user) {
  if (!user) { scryptSync('x', 'x', 64); return false; } // same cost for unknown users
  const a = scryptSync(String(password), user.salt, 64), b = Buffer.from(user.hash, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

export const USERNAME_RE = /^[a-z0-9][a-z0-9._-]{2,31}$/i;
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const lc = v => String(v ?? '').trim().toLowerCase();
/** saarthi-accounts review M5: a password is a string of 10-256 characters (no coercion of objects or numbers). */
export function checkPassword(p, label = 'password') {
  if (typeof p !== 'string') throw new Error(`${label} must be text`);
  if (p.length < 10) throw new Error(`${label} must be at least 10 characters`);
  if (p.length > 256) throw new Error(`${label} must be at most 256 characters`);
}

/** Adds or replaces (same username) an account. {username, email, name, role, password}. */
export function addUser({username, email, name, role, password} = {}, file = usersFile()) {
  username = String(username || '').trim(); email = String(email || '').trim(); name = String(name || '').trim();
  if (!USERNAME_RE.test(username)) throw new Error('username: 3-32 letters, digits . _ - (starts with a letter or digit)');
  if (!EMAIL_RE.test(email) || email.length > 254) throw new Error('email: a valid address is required');
  if (!/^[\p{L}\p{N} ._-]{2,60}$/u.test(name)) throw new Error('name: 2-60 letters, digits, space . _ -');
  if (!ROLES.includes(role)) throw new Error(`role must be ${ROLES.join(' or ')}`);
  checkPassword(password);
  const others = loadUsers(file).filter(u => lc(u.username) !== lc(username));
  // One sign-in identifier must never match two accounts: no email or username may collide across accounts.
  if (others.some(u => lc(u.email) === lc(email) || lc(u.username) === lc(email))) throw new Error('email is already used by another account');
  if (others.some(u => lc(u.email) === lc(username))) throw new Error('username is already used as another account\'s email');
  others.push({username, email, name, role, ...hashPassword(password), created_at: new Date().toISOString()});
  writeFileSync(file, JSON.stringify(others, null, 2));
  try { chmodSync(file, 0o600); } catch { /* best effort */ }
  return {username, email, name, role};
}

/** saarthi-accounts (My account): the signed-in user edits their display name and email. Username and role stay.
 *  Live sessions of that user pick up the new values. Returns the public user. */
export function updateProfile(username, {name, email} = {}, file = usersFile()) {
  const users = loadUsers(file);
  const u = users.find(x => lc(x.username) === lc(username));
  if (!u) throw new Error('account not found');
  name = String(name ?? u.name).trim(); email = String(email ?? u.email).trim();
  if (!EMAIL_RE.test(email) || email.length > 254) throw new Error('email: a valid address is required');
  if (!/^[\p{L}\p{N} ._-]{2,60}$/u.test(name)) throw new Error('name: 2-60 letters, digits, space . _ -');
  if (users.some(x => x !== u && (lc(x.email) === lc(email) || lc(x.username) === lc(email)))) throw new Error('email is already used by another account');
  u.name = name; u.email = email; u.updated_at = new Date().toISOString();
  saveUsers(users, file);
  for (const s of sessions.values()) if (lc(s.username) === lc(u.username)) { s.name = name; s.email = email; }
  return publicUser(u);
}

/** saarthi-accounts (My account): change password. The current password is required; the new one has 10+ characters.
 *  Every other session of that user is signed out; keepToken (the caller's session) stays. */
export function changePassword(username, current, next, {keepToken, file = usersFile()} = {}) {
  const users = loadUsers(file);
  const u = users.find(x => lc(x.username) === lc(username));
  if (!verifyPassword(current, u)) throw new Error('current password is wrong');
  if (!u) throw new Error('account not found');
  checkPassword(next);
  if (String(next) === String(current)) throw new Error('new password must differ from the current one');
  Object.assign(u, hashPassword(next), {password_changed_at: new Date().toISOString()});
  saveUsers(users, file);
  for (const [t, s] of sessions) if (lc(s.username) === lc(u.username) && t !== keepToken) sessions.delete(t);
  return {ok: true};
}

// saarthi-accounts slice 2 (Admin accounts, settings plan v2 §3): list/add/role/disable/reset/unlock from Settings,
// replacing CLI-only `node server/auth.mjs add`. Nothing deletes an account. The server never lets the last enabled
// Admin be demoted or disabled, so a machine with sign-in on always keeps one Admin who can sign in.
const LOCK_MS = 5 * 60_000;
const isLocked = (u, now = Date.now()) => { const f = fails.get('u:' + lc(u.username)); return !!f && f.n >= 5 && now - f.at < LOCK_MS; };
const enabledAdmins = users => users.filter(u => u.role === 'admin' && !u.disabled);
const mustFind = (users, username) => {
  const u = users.find(x => lc(x.username) === lc(username));
  if (!u) throw Object.assign(new Error('account not found'), {status: 404});
  return u;
};
const guardLastAdmin = (users, u, what) => {
  if (u.role === 'admin' && !u.disabled && enabledAdmins(users).length <= 1) throw Object.assign(new Error(`the last enabled Admin cannot be ${what}`), {status: 409});
};
const dropSessions = (username, keep) => { for (const [t, s] of sessions) if (lc(s.username) === lc(username) && t !== keep) sessions.delete(t); };

/** Admin list: public fields plus status. Never hashes or salts. */
export function listAccounts(file = usersFile(), now = Date.now()) {
  return loadUsers(file).map(u => ({...publicUser(u), disabled: !!u.disabled, locked: isLocked(u, now), created_at: u.created_at ?? null}));
}

/** Admin add. Unlike addUser (the CLI, which replaces a same-name account) this refuses an existing username.
 *  The first account on a machine must be an Admin: it turns sign-in on, and someone must be able to manage it. */
export function createAccount(input = {}, file = usersFile()) {
  const users = loadUsers(file);
  if (users.some(u => lc(u.username) === lc(String(input.username ?? '').trim()))) throw Object.assign(new Error('username is already taken'), {status: 409});
  if (users.length === 0 && input.role !== 'admin') throw new Error('the first account must be an Admin');
  return addUser(input, file);
}

export function setRole(username, role, file = usersFile()) {
  if (!ROLES.includes(role)) throw new Error(`role must be ${ROLES.join(' or ')}`);
  const users = loadUsers(file), u = mustFind(users, username);
  if (u.role === role) return publicUser(u);
  if (role !== 'admin') guardLastAdmin(users, u, 'demoted');
  u.role = role; u.updated_at = new Date().toISOString();
  saveUsers(users, file);
  for (const s of sessions.values()) if (lc(s.username) === lc(u.username)) s.role = role;
  return publicUser(u);
}

/** Disable (signs the account out everywhere; sign-in refused) or enable again. An Admin cannot disable themselves. */
export function setDisabled(username, disabled, {by, file = usersFile()} = {}) {
  const users = loadUsers(file), u = mustFind(users, username);
  if (typeof disabled !== 'boolean') throw new Error('disabled must be true or false');
  if (disabled && by && lc(by) === lc(u.username)) throw new Error('you cannot disable your own account');
  if (disabled) guardLastAdmin(users, u, 'disabled');
  u.disabled = !!disabled; u.updated_at = new Date().toISOString();
  saveUsers(users, file);
  if (disabled) dropSessions(u.username);
  return {...publicUser(u), disabled: !!u.disabled};
}

/** Admin sets a new password (10+). Every session of that account is signed out, and a lock is cleared. */
export function resetPassword(username, password, file = usersFile()) {
  checkPassword(password);
  const users = loadUsers(file), u = mustFind(users, username);
  Object.assign(u, hashPassword(password), {password_changed_at: new Date().toISOString()});
  saveUsers(users, file);
  dropSessions(u.username);
  fails.delete('u:' + lc(u.username));
  return {ok: true};
}

/** Clears the five-failure lock on an account. */
export function unlockAccount(username, file = usersFile()) {
  const u = mustFind(loadUsers(file), username);
  fails.delete('u:' + lc(u.username));
  return {ok: true};
}

function saveUsers(users, file) {
  writeFileSync(file, JSON.stringify(users, null, 2));
  try { chmodSync(file, 0o600); } catch { /* best effort */ }
}

/** The account a sign-in identifier names: its username or its email, case-insensitive. */
export const findUser = (identifier, users) => {
  const k = lc(identifier);
  return k ? users.find(u => lc(u.username) === k || (u.email && lc(u.email) === k)) : undefined;
};

export function parseCookie(header) {
  const out = {};
  for (const p of String(header || '').split(';')) {
    const i = p.indexOf('=');
    if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim());
  }
  return out;
}

export function sessionFrom(headers, now = Date.now()) {
  const t = parseCookie(headers?.cookie)[COOKIE];
  const s = t && sessions.get(t);
  if (!s) return null;
  if (s.exp < now) { sessions.delete(t); return null; }
  return {username: s.username, email: s.email, name: s.name, role: s.role, token: t};
}

export const publicUser = u => ({username: u.username, email: u.email, name: u.name, role: u.role});

/** identifier = username or email. Returns {ok, user, cookie} or {ok:false, error}.
 *  Five failures lock the account (whichever identifier was used) for 5 minutes. */
export function login(identifier, password, users = loadUsers(), now = Date.now()) {
  const u = findUser(identifier, users);
  const key = u ? 'u:' + lc(u.username) : 'i:' + lc(identifier);
  const f = fails.get(key);
  if (f && f.n >= 5 && now - f.at < 5 * 60_000) return {ok: false, error: 'Too many attempts. Try again in 5 minutes.'};
  if (!verifyPassword(password, u)) {
    fails.set(key, {n: (f && now - f.at < 5 * 60_000 ? f.n : 0) + 1, at: now});
    return {ok: false, error: 'Username, email or password is wrong.'};
  }
  fails.delete(key);
  if (u.disabled) return {ok: false, error: 'This account is disabled. Ask your Admin.'};
  const token = randomBytes(32).toString('hex');
  sessions.set(token, {...publicUser(u), exp: now + TTL_MS});
  return {ok: true, user: publicUser(u), cookie: `${COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${TTL_MS / 1000}`};
}

export function logout(headers) {
  const s = sessionFrom(headers);
  if (s) sessions.delete(s.token);
  return `${COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`;
}

/** Which role a bridge request needs; null = any signed-in user. */
export function roleFor(method, url) {
  const path = String(url || '').split('?')[0];
  if (method !== 'GET' && (path === '/kb' || path.startsWith('/models'))) return 'admin';
  // Models settings (llm providers, credentials) are Admin-only, reads included (Hyperion: the Models section).
  if (path.startsWith('/llm/') || path.startsWith('/credentials/')) return 'admin';
  // saarthi-accounts: managing other accounts is Admin-only, reads included. (/account, singular, is any signed-in user.)
  if (path === '/accounts' || path.startsWith('/accounts/')) return 'admin';
  return null;
}

/** Gate for every /api/dpr request. Returns null to continue, or [status, body]. */
export function gate(method, url, headers, users = loadUsers()) {
  const path = String(url || '').split('?')[0];
  if (path === '/health' || path.startsWith('/auth/')) return null;
  if (!authEnabled(users)) return null;
  const s = sessionFrom(headers);
  if (!s) return [401, {ok: false, error: 'sign in required'}];
  const need = roleFor(method, url);
  if (need && s.role !== need) return [403, {ok: false, error: `${need === 'admin' ? 'Admin' : need} only`}];
  return null;
}

/** Parses `add --username u --email e --name "Display Name" --role admin|reviewer`. */
export function parseAddArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const m = /^--(username|email|name|role)(?:=(.*))?$/.exec(argv[i]);
    if (!m) throw new Error(`unknown argument: ${argv[i]}`);
    out[m[1]] = m[2] ?? argv[++i];
  }
  for (const k of ['username', 'email', 'name', 'role']) if (!out[k]) throw new Error(`missing --${k}`);
  return out;
}

// CLI: SAARTHI_NEW_PASSWORD=... node server/auth.mjs add --username asha --email asha@nhai.org --name "Asha Rao" --role admin
//      (or the password on stdin). The password is never echoed.
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href && process.argv[2] === 'add') {
  try {
    const a = parseAddArgs(process.argv.slice(3));
    const pw = process.env.SAARTHI_NEW_PASSWORD ?? readFileSync(0, 'utf8').trim();
    console.log(JSON.stringify(createAccount({...a, password: pw}))); // review M4: never replaces an account; change roles/passwords in Settings > Accounts
  } catch (e) { console.error(String(e.message)); process.exit(1); }
}
