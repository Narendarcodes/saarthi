// Saarthi settings service, after Hyperion packages/settings/settings + settings-file:
// owners register a namespace with a schema (and optionally a composition `base` and a `validate`), the user
// document stores only overrides, and the resolved value = schema defaults -> base -> user. Writes are path ops
// fenced by the namespace revision (stale = 409 conflict). Stored in one file outside the repo
// (HYPERION_SETTINGS_FILE, default ~/.saarthi-settings.json, mode 600). Admin namespaces refuse a Reviewer.
import {existsSync, readFileSync, writeFileSync, chmodSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {S, check, defaultOf, merge, getPath, setPath, unsetPath} from './schema.mjs';

const registry = new Map();

/** Register a namespace (Hyperion settings.register). base(env) is the composition layer; validate refuses writes. */
export function register(ns, {schema, admin = false, base = () => ({}), validate, applies = 'live'}) {
  if (!/^[a-z][a-z0-9-]*$/.test(ns)) throw new Error(`bad namespace ${ns}`);
  registry.set(ns, {schema, admin, base, validate, applies});
  return () => registry.delete(ns);
}
export const namespaces = () => [...registry.keys()];

// General preferences (ui-theme, ui-chat). Owners outside this file register theirs (llm-providers.mjs).
register('theme', {schema: S.object({appearance: S.enum(['light', 'dark', 'system'], 'system'), fontSize: S.int(12, 20, 14)})});
register('ask', {schema: S.object({transcriptView: S.enum(['normal', 'compact'], 'compact')})});

export const settingsFile = (env = process.env) => env.HYPERION_SETTINGS_FILE || join(homedir(), '.saarthi-settings.json');

function readDoc(file) {
  if (!existsSync(file)) return {};
  try { const d = JSON.parse(readFileSync(file, 'utf8')); return d && typeof d === 'object' && !Array.isArray(d) ? d : {}; } catch { return {}; }
}

function resolve(ns, user, env) {
  const r = registry.get(ns);
  return merge(merge(defaultOf(r.schema), r.base(env) ?? {}), user);
}

/** One namespace as the browser sees it (Hyperion SettingsNamespaceView). A stored section that fails the schema is ignored. */
export function view(ns, doc, role = 'admin', env = process.env) {
  const r = registry.get(ns);
  const raw = doc[ns] && typeof doc[ns] === 'object' ? doc[ns] : {};
  let user = raw.user && typeof raw.user === 'object' ? raw.user : {};
  let value;
  try { value = resolve(ns, user, env); check(r.schema, value); r.validate?.(value); }
  catch { user = {}; value = resolve(ns, user, env); }
  return {namespace: ns, base: r.base(env) ?? {}, user, value, revision: Number(raw.revision) || 0,
    writable: !r.admin || role === 'admin', admin: r.admin, applies: r.applies, schema: r.schema};
}

/** Every namespace the role may read. Admin namespaces are left out for a Reviewer. */
export function describe(role = 'admin', file = settingsFile(), env = process.env) {
  const doc = readDoc(file);
  return Object.fromEntries(namespaces().filter(ns => !registry.get(ns).admin || role === 'admin').map(ns => [ns, view(ns, doc, role, env)]));
}

/** Resolved value for server-side owners (never fails: falls back to defaults + base). */
export function get(ns, file = settingsFile(), env = process.env) { return view(ns, readDoc(file), 'admin', env).value; }

/**
 * ops: [{op:'set', path:[...], value} | {op:'unset', path:[...]}] (legacy {field} = path [field]), applied in order,
 * atomically: the whole resolved section must pass the schema and the owner's validate, or nothing is written.
 */
export function mutate({namespace, ops, expectedRevision} = {}, role = 'admin', file = settingsFile(), env = process.env) {
  const r = registry.get(namespace);
  if (!r) return [400, {ok: false, error: `unknown settings namespace: ${namespace}`}];
  if (r.admin && role !== 'admin') return [403, {ok: false, error: 'Admin only'}];
  if (!Array.isArray(ops) || !ops.length) return [400, {ok: false, error: 'ops required'}];
  const doc = readDoc(file);
  const cur = view(namespace, doc, role, env);
  if (!Number.isInteger(expectedRevision) || expectedRevision !== cur.revision) {
    return [409, {ok: false, code: 'settings/conflict', error: 'Settings changed elsewhere. Showing the latest.', view: cur}];
  }
  let user = cur.user;
  for (const o of ops) {
    const path = Array.isArray(o?.path) ? o.path : typeof o?.field === 'string' ? [o.field] : null;
    if (!path?.length || !path.every(k => typeof k === 'string' && k.length && k !== '__proto__')) return [400, {ok: false, error: 'bad path'}];
    if (o.op === 'set') user = setPath(user, path, o.value);
    else if (o.op === 'unset') user = unsetPath(user, path);
    else return [400, {ok: false, error: `unknown op: ${o.op}`}];
  }
  const next = resolve(namespace, user, env);
  try { check(r.schema, next); r.validate?.(next); }
  catch (e) { return [400, {ok: false, error: `invalid: ${e.message}`}]; }
  doc[namespace] = {revision: cur.revision + 1, user};
  writeFileSync(file, JSON.stringify(doc, null, 2));
  try { chmodSync(file, 0o600); } catch { /* best effort */ }
  return [200, {ok: true, view: view(namespace, doc, role, env)}];
}
export {getPath};
