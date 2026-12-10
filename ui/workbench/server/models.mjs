// Spec 05: Model Hub auto-detect. Looks for model servers already running on this machine (loopback only),
// lists their models, and lets an Admin point the assistant at one for this server session.
const CANDIDATES = [
  {id: 'ollama', label: 'Ollama', base: 'http://127.0.0.1:11434', list: '/api/tags', pick: j => (j.models ?? []).map(m => m.name), openai: 'http://127.0.0.1:11434/v1'},
  {id: 'lmstudio', label: 'LM Studio', base: 'http://127.0.0.1:1234', list: '/v1/models', pick: j => (j.data ?? []).map(m => m.id), openai: 'http://127.0.0.1:1234/v1'},
  {id: 'vllm', label: 'vLLM / llama.cpp server', base: 'http://127.0.0.1:8000', list: '/v1/models', pick: j => (j.data ?? []).map(m => m.id), openai: 'http://127.0.0.1:8000/v1'},
];

export async function detect(fetchImpl = fetch, timeoutMs = 800) {
  return Promise.all(CANDIDATES.map(async c => {
    try {
      const r = await fetchImpl(c.base + c.list, {signal: AbortSignal.timeout(timeoutMs)});
      if (!r.ok) return {id: c.id, label: c.label, found: false, reason: `HTTP ${r.status}`};
      const models = c.pick(await r.json()).filter(x => typeof x === 'string').slice(0, 50);
      return {id: c.id, label: c.label, found: true, base_url: c.openai, models};
    } catch {
      return {id: c.id, label: c.label, found: false, reason: 'not running'};
    }
  }));
}

/** Admin: use a detected local model for the assistant until the server restarts. Only detected loopback servers. */
export async function useModel(body, env = process.env, fetchImpl = fetch) {
  const found = (await detect(fetchImpl)).find(d => d.id === body?.server && d.found);
  if (!found) return [400, {ok: false, error: 'that model server is not running here'}];
  if (!found.models.includes(body?.model)) return [400, {ok: false, error: 'model not offered by that server'}];
  env.HYPERION_LLM_BASE_URL = found.base_url;
  env.HYPERION_LLM_MODEL = body.model;
  delete env.HYPERION_LLM_API_KEY; // local servers need no key; the remote key is not reused
  return [200, {ok: true, result: {server: found.label, model: body.model, until: 'server restart'}}];
}
