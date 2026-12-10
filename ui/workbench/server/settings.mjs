// t12 Settings, after Hyperion-workbench packages/client/ui-settings (+ chat-settings.ts, locale-settings.ts):
// one settings document per machine, one namespace per feature, each namespace a schema of fields with
// allowed values and a default. A field present in `user` overrides the default; unset clears it. Every write is
// fenced by the namespace revision (expectedRevision), so a concurrent write from another tab is refused (409)
// instead of silently overwritten. File lives OUTSIDE the repo (HYPERION_SETTINGS_FILE, default
// ~/.saarthi-settings.json, mode 600). Namespaces marked admin are written by an Admin only.
import {existsSync, readFileSync, writeFileSync, chmodSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';

const oneOf = (values, def) => ({kind: 'enum', values, default: def});
const intRange = (min, max, def) => ({kind: 'int', min, max, default: def});

/** Namespace -> {admin, fields}. Features own their namespace, as in Hyperion (theme, ui-chat, ...). */
export const SCHEMAS = {
  // ui-theme: Appearance + Font size rows (font size affects Ask conversation text only).
  'theme': {admin: false, fields: {appearance: oneOf(['light', 'dark', 'system'], 'system'), fontSize: intRange(12, 20, 14)}},
  // ui-chat: completed-answer transcript view. compact = the worked steps stay folded (Hyperion default).
  'ask': {admin: false, fields: {transcriptView: oneOf(['normal', 'compact'], 'compact')}},
};

export const settingsFile = (env = process.env) => env.HYPERION_SETTINGS_FILE || join(homedir(), '.saarthi-settings.json');

function readDoc(file) {
  if (!existsSync(file)) return {};
  try { const d = JSON.parse(readFileSync(file, 'utf8')); return d && typeof d === 'object' && !Array.isArray(d) ? d : {}; } catch { return {}; }
}

export function validField(spec, v) {
  if (!spec) return false;
  if (spec.kind === 'enum') return spec.values.includes(v);
  if (spec.kind === 'int') return Number.isInteger(v) && v >= spec.min && v <= spec.max;
  return false;
}

const defaults = ns => Object.fromEntries(Object.entries(SCHEMAS[ns].fields).map(([k, s]) => [k, s.default]));
const fieldSchema = ns => Object.fromEntries(Object.entries(SCHEMAS[ns].fields).map(([k, s]) => [k, {...s}]));

/** One namespace as the browser sees it. Invalid stored values are dropped, never half-decoded. */
export function view(ns, doc, role = 'admin') {
  const raw = doc[ns] && typeof doc[ns] === 'object' ? doc[ns] : {};
  const user = {};
  for (const [k, v] of Object.entries(raw.user ?? {})) if (validField(SCHEMAS[ns].fields[k], v)) user[k] = v;
  const base = defaults(ns);
  return {namespace: ns, base, user, value: {...base, ...user}, revision: Number(raw.revision) || 0,
    writable: !SCHEMAS[ns].admin || role === 'admin', schema: fieldSchema(ns)};
}

/** Every namespace (settings.describe). role = signed-in role, or 'admin' when sign-in is off. */
export function describe(role = 'admin', file = settingsFile()) {
  const doc = readDoc(file);
  return Object.fromEntries(Object.keys(SCHEMAS).map(ns => [ns, view(ns, doc, role)]));
}

/** ops: [{op:'set', field, value} | {op:'unset', field}], applied in order, atomically. Returns [status, body]. */
export function mutate({namespace, ops, expectedRevision} = {}, role = 'admin', file = settingsFile()) {
  const s = SCHEMAS[namespace];
  if (!s) return [400, {ok: false, error: `unknown settings namespace: ${namespace}`}];
  if (s.admin && role !== 'admin') return [403, {ok: false, error: 'Admin only'}];
  if (!Array.isArray(ops) || !ops.length) return [400, {ok: false, error: 'ops required'}];
  const doc = readDoc(file);
  const cur = view(namespace, doc, role);
  if (!Number.isInteger(expectedRevision) || expectedRevision !== cur.revision) {
    return [409, {ok: false, error: 'Settings changed elsewhere. Showing the latest.', view: cur}];
  }
  const user = {...cur.user};
  for (const o of ops) {
    const f = s.fields[o?.field];
    if (!f) return [400, {ok: false, error: `unknown field: ${namespace}.${o?.field}`}];
    if (o.op === 'unset') delete user[o.field];
    else if (o.op === 'set') {
      if (!validField(f, o.value)) return [400, {ok: false, error: `invalid value for ${namespace}.${o.field}`}];
      user[o.field] = o.value;
    } else return [400, {ok: false, error: `unknown op: ${o.op}`}];
  }
  doc[namespace] = {revision: cur.revision + 1, user};
  writeFileSync(file, JSON.stringify(doc, null, 2));
  try { chmodSync(file, 0o600); } catch { /* best effort */ }
  return [200, {ok: true, view: view(namespace, doc, role)}];
}
