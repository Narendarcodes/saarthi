// Spec 05: local sign-in with two roles. Admin: configures models, imports standards, confirms or rejects rules.
// Reviewer: reviews projects (findings, letters, new projects). Users live in a JSON file OUTSIDE the repo
// (HYPERION_USERS_FILE, default ~/.saarthi-users.json) with scrypt hashes; passwords are never stored or logged.
// Sessions are in memory (a restart signs everyone out), HttpOnly + SameSite=Strict cookie, 12 h.
// Sign-in is off when the users file is missing or empty (single-officer dev mode, as before).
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
    return Array.isArray(u) ? u.filter(x => x && typeof x.name === 'string' && ROLES.includes(x.role) && x.salt && x.hash) : [];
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

export function addUser(name, role, password, file = usersFile()) {
  name = String(name || '').trim();
  if (!/^[\p{L}\p{N} ._-]{2,60}$/u.test(name)) throw new Error('name: 2-60 letters, digits, space . _ -');
  if (!ROLES.includes(role)) throw new Error(`role must be ${ROLES.join(' or ')}`);
  if (String(password || '').length < 10) throw new Error('password must be at least 10 characters');
  const users = loadUsers(file).filter(u => u.name.toLowerCase() !== name.toLowerCase());
  users.push({name, role, ...hashPassword(password), created_at: new Date().toISOString()});
  writeFileSync(file, JSON.stringify(users, null, 2));
  try { chmodSync(file, 0o600); } catch { /* best effort */ }
  return {name, role};
}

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
  return {name: s.name, role: s.role, token: t};
}

/** Returns {ok, user, cookie} or {ok:false, error}. Five failures for a name lock it for 5 minutes. */
export function login(name, password, users = loadUsers(), now = Date.now()) {
  const key = String(name || '').toLowerCase();
  const f = fails.get(key);
  if (f && f.n >= 5 && now - f.at < 5 * 60_000) return {ok: false, error: 'Too many attempts. Try again in 5 minutes.'};
  const u = users.find(x => x.name.toLowerCase() === key);
  if (!verifyPassword(password, u)) {
    fails.set(key, {n: (f && now - f.at < 5 * 60_000 ? f.n : 0) + 1, at: now});
    return {ok: false, error: 'Name or password is wrong.'};
  }
  fails.delete(key);
  const token = randomBytes(32).toString('hex');
  sessions.set(token, {name: u.name, role: u.role, exp: now + TTL_MS});
  return {ok: true, user: {name: u.name, role: u.role}, cookie: `${COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${TTL_MS / 1000}`};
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

// CLI: SAARTHI_NEW_PASSWORD=... node server/auth.mjs add "<name>" admin|reviewer   (or the password on stdin)
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href && process.argv[2] === 'add') {
  const [, , , name, role] = process.argv;
  const pw = process.env.SAARTHI_NEW_PASSWORD ?? readFileSync(0, 'utf8').trim();
  try { console.log(JSON.stringify(addUser(name, role, pw))); } catch (e) { console.error(String(e.message)); process.exit(1); }
}
