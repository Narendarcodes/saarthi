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
export const LLM_SCHEMA = S.object({providers: S.dict(PROVIDER, ID), routes: S.object({ask: ROUTE, letter: ROUTE})});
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

const isLocal = url => /^https?:\/\/(localhost|127\.|\[::1\])/.test(url ?? '');

/** The model a job uses, resolved from settings + credentials (null when none is set). */
export function llmFor(job = 'ask', opts = {}) {
  const v = get('llm', opts.file, opts.env ?? process.env);
  const route = v.routes?.[job];
  if (!route) return null;
  const slash = route.indexOf('/');
  const p = v.providers?.[route.slice(0, slash)];
  if (!p) return null;
  const key = p.apiKeyEnv ? resolveSecret(p.apiKeyEnv, opts.credFile, opts.env ?? process.env) : null;
  return {baseUrl: p.baseUrl.replace(/\/+$/, ''), model: route.slice(slash + 1), apiKey: key || 'injected', provider: route.slice(0, slash), local: isLocal(p.baseUrl)};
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
  return {rows: [...rows, ...detected], routes: v.routes ?? {}};
}

/**
 * Fixed models (owner 10 Dec: embedding and OCR are not configurable here, only their status is shown).
 * Read from what the engine actually recorded: the standards index's embedder (dpr_kb_overview parse_report),
 * the live search embedder (HYPERION_EMBED_MODEL; unset = test embedder), and the PDF text-layer coverage.
 */
export function fixedStatus(kb, env = process.env) {
  const eds = kb?.editions ?? [];
  const rep = eds.map(e => e.parse_report ?? {});
  const pages = rep.reduce((n, r) => n + (r.pages ?? 0), 0), withText = rep.reduce((n, r) => n + (r.pages_with_text ?? 0), 0);
  const idx = rep.find(r => r.embedder);
  return [
    {id: 'embed-search', label: 'Embedding model (evidence search)', model: env.HYPERION_EMBED_MODEL || 'Test embedder',
      state: env.HYPERION_EMBED_MODEL ? 'ok' : 'warn', detail: env.HYPERION_EMBED_MODEL ? `Runs on ${env.HYPERION_EMBED_DEVICE || 'CPU'}` : 'No embedding model set on this server; search ranks by keywords and a test embedder'},
    {id: 'embed-standards', label: 'Embedding model (standards index)', model: idx?.embedder ?? 'Not indexed yet',
      state: !idx ? 'warn' : idx.embedder_is_mock ? 'warn' : 'ok', detail: idx ? `${eds.length} edition${eds.length === 1 ? '' : 's'} indexed${idx.embedder_is_mock ? ' with a test embedder' : ''}` : 'Import a standard in Knowledge Base'},
    {id: 'ocr', label: 'Text reading (OCR)', model: 'PDF text layer',
      state: pages && withText < pages ? 'warn' : 'ok', detail: pages ? `${withText} of ${pages} standards pages have readable text; scanned pages are flagged for manual check (no live OCR engine)` : 'No live OCR engine; scanned pages are flagged for manual check'},
  ];
}

/** List models an endpoint offers (Hyperion discoverModels). Key comes from the credential store, never the browser. */
export async function discoverModels({baseUrl, apiKeyEnv} = {}, opts = {}) {
  if (!/^https?:\/\/[^\s]+$/.test(baseUrl ?? '')) return [400, {ok: false, error: 'enter a valid base URL'}];
  const key = apiKeyEnv ? resolveSecret(apiKeyEnv, opts.credFile, opts.env ?? process.env) : null;
  try {
    const r = await (opts.fetchImpl ?? fetch)(`${baseUrl.replace(/\/+$/, '')}/models`, {headers: key ? {authorization: `Bearer ${key}`} : {}, signal: AbortSignal.timeout(8000)});
    if (!r.ok) return [200, {ok: false, error: r.status === 401 ? 'The provider refused the key (401)' : `The provider answered HTTP ${r.status}`}];
    const j = await r.json();
    const models = (j.data ?? j.models ?? []).map(m => (typeof m === 'string' ? m : m.id ?? m.name)).filter(x => typeof x === 'string').slice(0, 200);
    return [200, {ok: true, result: {models}}];
  } catch { return [200, {ok: false, error: 'Could not reach the provider'}]; }
}
export {getPath};
