// Saarthi credentials, after Hyperion packages/credentials (+ credentials-local): settings refer to a secret by
// name (apiKeyEnv); the value lives in the launch environment or in one local file outside the repo
// (HYPERION_CREDENTIALS_FILE, default ~/.saarthi-credentials.json, mode 600) and is NEVER sent to the browser.
// An environment value wins and is read-only here ("Provided by the launch environment").
import {existsSync, readFileSync, writeFileSync, chmodSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';

export const REF = /^[A-Z][A-Z0-9_]{1,63}$/;
export const credentialsFile = (env = process.env) => env.HYPERION_CREDENTIALS_FILE || join(homedir(), '.saarthi-credentials.json');
const read = file => { if (!existsSync(file)) return {}; try { const d = JSON.parse(readFileSync(file, 'utf8')); return d && typeof d === 'object' ? d : {}; } catch { return {}; } };

/** {ref: {configured, source: 'environment'|'file'|null, writable}} — no values. */
export function describe(refs, file = credentialsFile(), env = process.env) {
  const d = read(file);
  return Object.fromEntries((refs ?? []).filter(r => REF.test(r)).map(r => {
    const source = env[r] ? 'environment' : d[r] ? 'file' : null;
    return [r, {configured: !!source, source, writable: source !== 'environment'}];
  }));
}
/** Server-side lookup only. */
export const resolveSecret = (ref, file = credentialsFile(), env = process.env) => (ref && REF.test(ref) ? env[ref] || read(file)[ref] || null : null);

export function set(ref, value, file = credentialsFile(), env = process.env) {
  if (!REF.test(ref ?? '')) return [400, {ok: false, error: 'bad credential name'}];
  if (env[ref]) return [409, {ok: false, error: 'Provided by the launch environment (read-only)'}];
  if (typeof value !== 'string' || !value.trim() || value.length > 4096) return [400, {ok: false, error: 'enter the key'}];
  const d = read(file); d[ref] = value.trim();
  writeFileSync(file, JSON.stringify(d, null, 2)); try { chmodSync(file, 0o600); } catch { /* best effort */ }
  return [200, {ok: true, result: describe([ref], file, env)[ref]}];
}
export function unset(ref, file = credentialsFile(), env = process.env) {
  if (!REF.test(ref ?? '')) return [400, {ok: false, error: 'bad credential name'}];
  if (env[ref]) return [409, {ok: false, error: 'Provided by the launch environment (read-only)'}];
  const d = read(file); delete d[ref];
  writeFileSync(file, JSON.stringify(d, null, 2)); try { chmodSync(file, 0o600); } catch { /* best effort */ }
  return [200, {ok: true, result: describe([ref], file, env)[ref]}];
}
