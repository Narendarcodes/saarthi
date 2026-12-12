// Saarthi model providers, after Hyperion dsh-llm (listProviders / listConfigurableProviders / discoverModels)
// and ui-settings-models: providers are rows of the Admin-only `llm` settings namespace (providers.<id>), each an
// OpenAI-compatible endpoint with a credential REFERENCE and a model catalog; `routes` picks the model each job
// uses (ask, letter). The deployment's HYPERION_LLM_* env is the composition `base` layer (not removable here).
// Local model servers found by auto-detect (models.mjs) are offered as dormant rows an Admin can add.
import {S, getPath} from './schema.mjs';
import {register, get} from './settings.mjs';
import {describe as describeCredentials, resolveSecret} from './credentials.mjs';
import {detect} from './models.mjs';

const ID = /^[a-z0-9][a-z0-9-]{1,31}$/;
const MODEL = S.object({id: S.string({max: 120}), name: S.optional(S.string({max: 80})), contextWindow: S.optional(S.int(1, 10_000_000, undefined)), maxTokens: S.optional(S.int(1, 1_000_000, undefined))});
const PROVIDER = S.object({
  name: S.string({max: 60}),
  api: S.enum(['openai-completions'], 'openai-completions'),
  baseUrl: S.string({pattern: /^https?:\/\/[^\s]+$/, max: 300}),
  apiKeyEnv: S.optional(S.string({pattern: /^[A-Z][A-Z0-9_]{1,63}$/, max: 64})),
  models: S.list(MODEL, 200),
});
const ROUTE = S.optional(S.string({pattern: /^[a-z0-9][a-z0-9-]{1,31}\/.+$/, max: 160}));
// allowRemote: Admin opt-in to a non-local model; it only counts together with SAARTHI_ALLOW_REMOTE_LLM=1 (spec 08 T8.6).
export const LLM_SCHEMA = S.object({providers: S.dict(PROVIDER, ID), routes: S.object({ask: ROUTE, letter: ROUTE}), allowRemote: S.optional(S.enum([true, false], false))});
export const JOBS = ['ask', 'letter'];

/** Composition layer from the launch environment (HYPERION_LLM_BASE_URL + HYPERION_LLM_MODEL). */
export function envBase(env = process.env) {
  const baseUrl = env.HYPERION_LLM_BASE_URL, model = env.HYPERION_LLM_MODEL;
  if (!baseUrl || !model) return {};
  let host = 'Deployment model'; try { host = new URL(baseUrl).hostname.replace(/^api\./, ''); } catch { /* keep */ }
  return {providers: {deployment: {name: host, api: 'openai-completions', baseUrl: baseUrl.replace(/\/+$/, ''),
    ...(env.HYPERION_LLM_API_KEY ? {apiKeyEnv: 'HYPERION_LLM_API_KEY'} : {}), models: [{id: model}]}},
  routes: {ask: `deployment/${model}`, letter: `deployment/${model}`}};
}

/** Owner validate: a route must name a configured provider. */
export function validateLlm(v) {
  for (const job of JOBS) {
    const r = v.routes?.[job];
    if (r && !v.providers?.[r.split('/')[0]]) throw new Error(`routes.${job}: provider ${r.split('/')[0]} is not set up`);
  }
}

register('llm', {schema: LLM_SCHEMA, admin: true, base: envBase, validate: validateLlm});

// Loopback or LAN-private (RFC 1918, IPv6 ULA/link-local). Anything else is remote.
export const isLocal = url => {
  let h; try { h = new URL(url).hostname.toLowerCase().replace(/^\[|\]$/g, ''); } catch { return false; }
  if (h === 'localhost' || h === '::1') return true;  // #27: exact localhost only (*.localhost is not ours to trust)
  const m = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(h);
  if (m) { const [a, b] = [+m[1], +m[2]]; return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31); }
  return /^f[cd][0-9a-f]{2}:/.test(h) || /^fe[89ab][0-9a-f]:/.test(h);
};

/** Spec 08 T8.6: thrown by llmFor() for a remote model without both opt-ins. */
export class RemoteLlmBlocked extends Error {
  constructor(provider, model) { super(`REMOTE_LLM_BLOCKED: ${provider}/${model} is not a local model; set llm.allowRemote and SAARTHI_ALLOW_REMOTE_LLM=1 to allow it`); this.code = 'REMOTE_LLM_BLOCKED'; this.provider = provider; this.model = model; }
}
export const remoteAllowed = (v, env = process.env) => v?.allowRemote === true && env.SAARTHI_ALLOW_REMOTE_LLM === '1';

/** The model a job uses, resolved from settings + credentials (null when none is set, or a key it needs is missing).
 *  A remote model throws RemoteLlmBlocked unless both opt-ins are set. A local model may run without a key (apiKey null). */
export function llmFor(job = 'ask', opts = {}) {
  const v = get('llm', opts.file, opts.env ?? process.env);
  const route = v.routes?.[job];
  if (!route) return null;
  const slash = route.indexOf('/');
  const p = v.providers?.[route.slice(0, slash)];
  if (!p) return null;
  const env = opts.env ?? process.env, provider = route.slice(0, slash), model = route.slice(slash + 1), local = isLocal(p.baseUrl);
  if (!local && !remoteAllowed(v, env)) throw new RemoteLlmBlocked(provider, model);
  const key = p.apiKeyEnv ? resolveSecret(p.apiKeyEnv, opts.credFile, env) || null : null;
  if (!key && (p.apiKeyEnv || !local)) return null;  // needs a key and has none: not configured
  return {baseUrl: p.baseUrl.replace(/\/+$/, ''), model, apiKey: key, provider, local};
}

/** Directory rows (Hyperion ProviderDirectoryEntry + ProviderRow), joined with credential status (no values). */
export async function directory(opts = {}) {
  const env = opts.env ?? process.env;
  const v = get('llm', opts.file, env);
  const base = envBase(env).providers ?? {};
  const rows = Object.entries(v.providers ?? {}).map(([id, p]) => ({
    provider: id, displayName: p.name, settingsNs: 'llm', settingsPath: ['providers', id], configured: true,
    removable: !(id in base), source: id in base ? 'environment' : 'settings', local: isLocal(p.baseUrl), profile: p,
  }));
  const refs = [...new Set(rows.map(r => r.profile.apiKeyEnv).filter(Boolean))];
  const creds = describeCredentials(refs, opts.credFile, env);
  for (const r of rows) r.credential = r.profile.apiKeyEnv ? creds[r.profile.apiKeyEnv] : null;
  const found = await (opts.detectImpl ?? detect)();
  const taken = new Set(rows.map(r => r.profile.baseUrl.replace(/\/+$/, '')));
  const detected = found.filter(d => d.found && !taken.has(d.base_url)).map(d => ({
    provider: d.id, displayName: d.label, settingsNs: 'llm', settingsPath: ['providers', d.id], configured: false, removable: false,
    source: 'detected', local: true, profile: {name: d.label, api: 'openai-completions', baseUrl: d.base_url, models: d.models.map(id => ({id}))}, credential: null,
  }));
  // T8.6 follow-up: the page shows both halves of the remote opt-in; it can only change the Admin half.
  return {rows: [...rows, ...detected], routes: v.routes ?? {}, allowRemote: v.allowRemote === true, remoteEnv: env.SAARTHI_ALLOW_REMOTE_LLM === '1'};
}

/** List models an endpoint offers (Hyperion discoverModels). Key comes from the credential store, never the browser. */
export async function discoverModels({baseUrl, apiKeyEnv} = {}, opts = {}) {
  if (!/^https?:\/\/[^\s]+$/.test(baseUrl ?? '')) return [400, {ok: false, error: 'enter a valid base URL'}];
  const env = opts.env ?? process.env;
  // #27: the stored key goes only to a local endpoint, or to a remote one when both remote opt-ins are set.
  const v = opts.settings ?? get('llm', opts.file, env);
  const mayKey = isLocal(baseUrl) || remoteAllowed(v, env);
  const key = apiKeyEnv && mayKey ? resolveSecret(apiKeyEnv, opts.credFile, env) : null;
  try {
    const r = await (opts.fetchImpl ?? fetch)(`${baseUrl.replace(/\/+$/, '')}/models`, {redirect: 'error', headers: key ? {authorization: `Bearer ${key}`} : {}, signal: AbortSignal.timeout(8000)});
    if (!r.ok) return [200, {ok: false, error: r.status === 401 ? 'The provider refused the key (401)' : `The provider answered HTTP ${r.status}`}];
    const j = await r.json();
    const models = (j.data ?? j.models ?? []).map(m => (typeof m === 'string' ? m : m.id ?? m.name)).filter(x => typeof x === 'string').slice(0, 200);
    return [200, {ok: true, result: {models}}];
  } catch { return [200, {ok: false, error: 'Could not reach the provider'}]; }
}
export {getPath};
