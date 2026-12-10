import {useCallback, useEffect, useMemo, useState} from 'react';
import {useSettingsDoc} from './store';

/**
 * t11 Models section, after Hyperion ui-settings-models (ModelsSection, ProviderEditor, ModelListEditor,
 * CustomProviderCard): rows come from the server's provider directory (llm settings namespace + credential status +
 * auto-detected local servers), never a list kept in this file. Writes are settings path ops on `llm`
 * (providers.<id>, routes.<job>) fenced by revision; a key goes to the credential store by reference and is never read back.
 */
type Model = {id: string; name?: string; contextWindow?: number; maxTokens?: number};
type Profile = {name: string; api?: string; baseUrl: string; apiKeyEnv?: string; models: Model[]};
type Cred = {configured: boolean; source: 'environment' | 'file' | null; writable: boolean} | null;
type Row = {provider: string; displayName: string; configured: boolean; removable: boolean; source: 'environment' | 'settings' | 'detected'; local: boolean; profile: Profile; credential: Cred};
type Fixed = {id: string; label: string; model: string; state: 'ok' | 'warn'; detail: string};
type Dir = {rows: Row[]; routes: Record<string, string | undefined>; fixed?: Fixed[]};
const H = {'content-type': 'application/json', 'x-saarthi-client': 'workbench'};
const post = (url: string, body: unknown) => fetch(url, {method: 'POST', headers: H, body: JSON.stringify(body)}).then(r => r.json()).catch(() => null);
/** Hyperion deriveKeyRef: the credential name a provider's key is stored under. */
export const deriveKeyRef = (provider: string) => `${provider.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}_API_KEY`;
const JOBS: {id: string; label: string; hint: string}[] = [
  {id: 'ask', label: 'Model for Ask', hint: 'Answers questions in the assistant panel'},
  {id: 'letter', label: 'Model for letters', hint: 'Drafts the observation letter narrative'},
];

function keyLabel(row: Row) {
  if (row.local && !row.profile.apiKeyEnv) return 'No key needed (this machine)';
  if (row.credential?.source === 'environment') return 'API key provided by the launch environment';
  return row.credential?.configured ? 'API key configured' : 'API key missing';
}

function ProviderEditor({row, isNew, onDone}: {row: Row | null; isNew: boolean; onDone: (saved: boolean) => void}) {
  const {doc, mutate} = useSettingsDoc();
  const [id, setId] = useState(row?.provider ?? '');
  const [name, setName] = useState(row?.profile.name ?? '');
  const [baseUrl, setBaseUrl] = useState(row?.profile.baseUrl ?? '');
  const [key, setKey] = useState('');
  const [models, setModels] = useState<Model[]>(row?.profile.models ?? []);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const envKey = row?.credential?.source === 'environment';
  const keyRef = row?.profile.apiKeyEnv ?? (id ? deriveKeyRef(id) : '');
  const setModel = (i: number, patch: Partial<Model>) => setModels(ms => ms.map((m, j) => (j === i ? {...m, ...patch} : m)));
  const find = async () => {
    setBusy('find'); setError(null);
    if (key && keyRef) { const s = await post('/api/dpr/credentials/set', {ref: keyRef, value: key}); if (!s?.ok) { setBusy(null); return setError(s?.error ?? 'Could not store the key'); } setKey(''); }
    const j = await post('/api/dpr/llm/discover', {baseUrl, apiKeyEnv: key || row?.credential?.configured ? keyRef : undefined});
    setBusy(null);
    if (!j?.ok) return setError(j?.error ?? 'Could not list models');
    const have = new Set(models.map(m => m.id));
    setModels(ms => [...ms, ...(j.result.models as string[]).filter(m => !have.has(m)).map(m => ({id: m}))]);
  };
  const apply = async () => {
    setError(null);
    if (!/^[a-z0-9][a-z0-9-]{1,31}$/.test(id)) return setError('Identifier: 2-32 lowercase letters, digits or -');
    if (!name.trim()) return setError('Enter a name');
    setBusy('apply');
    if (key && keyRef && !envKey) {
      const s = await post('/api/dpr/credentials/set', {ref: keyRef, value: key});
      if (!s?.ok) { setBusy(null); return setError(s?.error ?? 'Could not store the key'); }
    }
    const hasKey = !!key || !!row?.credential?.configured;
    const profile: Profile = {name: name.trim(), api: 'openai-completions', baseUrl: baseUrl.trim(), ...(hasKey && keyRef ? {apiKeyEnv: keyRef} : {}),
      models: models.filter(m => m.id.trim()).map(m => ({id: m.id.trim(), ...(m.name?.trim() ? {name: m.name.trim()} : {}),
        ...(m.contextWindow ? {contextWindow: m.contextWindow} : {}), ...(m.maxTokens ? {maxTokens: m.maxTokens} : {})}))};
    const ok = await mutate('llm', [{op: 'set', path: ['providers', id], value: profile}]);
    setBusy(null);
    if (ok) onDone(true); else setError('The settings did not accept these values. Check the base URL and model IDs.');
  };
  const num = (v: string) => (v.trim() && /^\d+$/.test(v.trim()) ? Number(v.trim()) : undefined);
  return (
    <div className="hy-mod__editor" role="group" aria-label={isNew ? 'Add provider' : `Edit ${row?.displayName}`}>
      {isNew ? <label className="hy-mod__field"><span>Identifier</span><input value={id} onChange={e => setId(e.target.value)} placeholder="my-provider" /></label> : null}
      <label className="hy-mod__field"><span>Name</span><input value={name} onChange={e => setName(e.target.value)} /></label>
      <label className="hy-mod__field"><span>Base URL</span><input value={baseUrl} onChange={e => setBaseUrl(e.target.value)} placeholder="https://api.example.com/v1" inputMode="url" /></label>
      <label className="hy-mod__field"><span>API key</span>
        <input type="password" autoComplete="off" value={key} disabled={envKey} onChange={e => setKey(e.target.value)}
          placeholder={envKey ? 'Provided by the launch environment (read-only)' : row?.credential?.configured ? 'Configured — enter a new value to replace' : 'Enter your API key, or leave blank for a local server'} />
      </label>
      <div className="hy-mod__models">
        <div className="hy-mod__mhead"><span>Models</span>
          <button type="button" className="hy-mod__btn" disabled={!baseUrl || busy !== null} onClick={() => void find()}>{busy === 'find' ? 'Finding…' : 'Find models'}</button>
          <button type="button" className="hy-mod__btn" onClick={() => setModels(ms => [...ms, {id: ''}])}>Add model</button>
        </div>
        {models.length === 0 ? <p className="hy-mod__muted">No models listed. Find them from the provider, or add a model ID.</p> : null}
        {models.map((m, i) => (
          <div key={i} className="hy-mod__mrow">
            <input aria-label="Model ID" placeholder="Model ID" value={m.id} onChange={e => setModel(i, {id: e.target.value})} />
            <input aria-label="Display name" placeholder="Uses the model ID when empty" value={m.name ?? ''} onChange={e => setModel(i, {name: e.target.value})} />
            <input aria-label="Context window" placeholder="Context window" inputMode="numeric" value={m.contextWindow ?? ''} onChange={e => setModel(i, {contextWindow: num(e.target.value)})} />
            <input aria-label="Max output tokens" placeholder="Max output tokens" inputMode="numeric" value={m.maxTokens ?? ''} onChange={e => setModel(i, {maxTokens: num(e.target.value)})} />
            <button type="button" className="hy-mod__btn" aria-label={`Delete model ${m.id}`} onClick={() => setModels(ms => ms.filter((_, j) => j !== i))}>Delete</button>
          </div>
        ))}
      </div>
      {error ? <p role="alert" className="hy-set__err">{error}</p> : null}
      <div className="hy-mod__foot">
        <button type="button" className="hy-mod__btn" onClick={() => onDone(false)}>Cancel</button>
        <button type="button" className="hy-mod__btn hy-mod__btn--primary" disabled={busy !== null || !doc?.llm?.writable} onClick={() => void apply()}>{busy === 'apply' ? 'Applying…' : 'Apply'}</button>
      </div>
    </div>
  );
}

export function ModelsSection() {
  const {doc, mutate, error} = useSettingsDoc();
  const [dir, setDir] = useState<Dir | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null); // provider id, or '+' for a new one
  const load = useCallback(() => {
    fetch('/api/dpr/llm/providers').then(r => r.json()).then(j => (j?.ok ? setDir(j.result) : setLoadError(j?.error ?? 'Could not load providers')))
      .catch(() => setLoadError('Could not load providers: the review engine is not running'));
  }, []);
  useEffect(load, [load, doc?.llm?.revision]);
  const routes = doc?.llm?.value?.routes as Record<string, string | undefined> | undefined;
  const choices = useMemo(() => (dir?.rows ?? []).filter(r => r.configured).flatMap(r => r.profile.models.map(m => ({value: `${r.provider}/${m.id}`, label: `${r.displayName} · ${m.name ?? m.id}`}))), [dir]);
  const remove = async (row: Row) => {
    const ops: {op: 'unset'; path: string[]}[] = [{op: 'unset', path: ['providers', row.provider]}];
    for (const j of JOBS) if (routes?.[j.id]?.startsWith(`${row.provider}/`)) ops.push({op: 'unset', path: ['routes', j.id]});
    await mutate('llm', ops);
  };
  const addDetected = (row: Row) => mutate('llm', [{op: 'set', path: ['providers', row.provider], value: {name: row.profile.name, api: 'openai-completions', baseUrl: row.profile.baseUrl, models: row.profile.models}}]);
  if (loadError) return <p role="alert" className="hy-set__err">{loadError}</p>;
  if (!dir || !doc?.llm) return <p className="hy-mod__muted">Loading providers…</p>;
  const configured = dir.rows.filter(r => r.configured);
  const detected = dir.rows.filter(r => !r.configured);
  return (
    <div className="hy-mod" aria-label="Models">
      <p className="hy-mod__intro">Connect the model providers Saarthi may use, then choose which model does each job. Keys are stored on this machine and never shown again.</p>
      {configured.length === 0 ? <div className="hy-mod__welcome">No model is set up yet, so Ask answers straight from the review tools. Add a provider, or add a model server found on this machine.</div> : null}
      <div className="hy-mod__jobs">
        {JOBS.map(j => (
          <label key={j.id} className="hy-set__row hy-mod__job">
            <span className="hy-set__label"><span>{j.label}</span><small>{j.hint}</small></span>
            <select value={routes?.[j.id] ?? ''} disabled={!choices.length}
              onChange={e => void mutate('llm', [e.target.value ? {op: 'set', path: ['routes', j.id], value: e.target.value} : {op: 'unset', path: ['routes', j.id]}])}>
              <option value="">Not set</option>
              {choices.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
            </select>
          </label>
        ))}
      </div>
      <h3 className="hy-mod__h">Providers</h3>
      {configured.map(r => (
        <div key={r.provider} className="hy-mod__card">
          <div className="hy-mod__chead">
            <div className="hy-mod__cname"><strong>{r.displayName}</strong>
              <span className="hy-mod__tag">{r.source === 'environment' ? 'From the launch environment' : r.local ? 'On this machine' : 'Added'}</span></div>
            <div className="hy-mod__cact">
              {r.source !== 'environment' ? <button type="button" className="hy-mod__btn" onClick={() => setEditing(r.provider)}>Edit</button> : null}
              {r.removable ? <button type="button" className="hy-mod__btn" onClick={() => { if (confirm(`Delete ${r.displayName}? Its settings are removed${r.credential?.source === 'file' ? '; the stored key stays until you replace it' : ''}.`)) void remove(r); }}>Delete</button> : null}
            </div>
          </div>
          <div className="hy-mod__meta"><span>{r.profile.baseUrl}</span><span data-ok={r.credential?.configured || (r.local && !r.profile.apiKeyEnv) ? 'true' : 'false'}>{keyLabel(r)}</span><span>{r.profile.models.length} model{r.profile.models.length === 1 ? '' : 's'}</span></div>
          {editing === r.provider ? <ProviderEditor row={r} isNew={false} onDone={() => { setEditing(null); load(); }} /> : null}
        </div>
      ))}
      {editing === '+' ? <div className="hy-mod__card"><ProviderEditor row={null} isNew onDone={() => { setEditing(null); load(); }} /></div>
        : <button type="button" className="hy-mod__btn" onClick={() => setEditing('+')}>Add provider</button>}
      {detected.length ? (
        <>
          <h3 className="hy-mod__h">Found on this machine</h3>
          {detected.map(r => (
            <div key={r.provider} className="hy-mod__card">
              <div className="hy-mod__chead">
                <div className="hy-mod__cname"><strong>{r.displayName}</strong><span className="hy-mod__tag">{r.profile.models.length} models</span></div>
                <button type="button" className="hy-mod__btn" onClick={() => void addDetected(r)}>Add</button>
              </div>
              <div className="hy-mod__meta"><span>{r.profile.baseUrl}</span></div>
            </div>
          ))}
        </>
      ) : null}
      {dir.fixed?.length ? (
        <>
          <h3 className="hy-mod__h">Fixed models</h3>
          <p className="hy-mod__muted">Set by Saarthi and not changed here. Status only.</p>
          {dir.fixed.map(f => (
            <div key={f.id} className="hy-mod__card">
              <div className="hy-mod__cname"><strong>{f.label}</strong><span className="hy-mod__tag" data-state={f.state}>{f.state === 'ok' ? 'Working' : 'Needs attention'}</span></div>
              <div className="hy-mod__meta"><span>{f.model}</span><span>{f.detail}</span></div>
            </div>
          ))}
        </>
      ) : null}
      {error ? <p role="alert" className="hy-set__err">{error}</p> : null}
    </div>
  );
}
