import {Spinner} from '@astryxdesign/core/Spinner';
import {useEngine} from '../data/useSnapshot';
import {EngineOffline} from './EngineOffline';
import '../review/engine.css';
import {useEffect, useState} from 'react';
import {canAdmin, useAuth} from '../auth/auth';

type Server = {id: string; label: string; found: boolean; base_url?: string; models?: string[]; reason?: string};

/** Spec 05: model servers already running on this machine; an Admin can point the assistant at one. */
function Detected() {
  const admin = canAdmin(useAuth());
  const [servers, setServers] = useState<Server[] | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => { fetch('/api/dpr/models/detect').then(r => r.json()).then(j => setServers(j?.ok ? j.result.servers : [])).catch(() => setServers([])); }, []);
  const use = async (server: string, model: string) => {
    const j = await fetch('/api/dpr/models/use', {method: 'POST', headers: {'content-type': 'application/json', 'x-saarthi-client': 'workbench'}, body: JSON.stringify({server, model})}).then(r => r.json()).catch(() => null);
    setMsg(j?.ok ? `Assistant now uses ${model} on ${j.result.server} until the server restarts.` : (j?.error ?? 'Could not switch'));
  };
  return (
    <section className="hy-eng__card" aria-labelledby="hy-mh-d">
      <h2 id="hy-mh-d">Found on this machine</h2>
      <p className="hy-eng__sub">Saarthi looks for Ollama, LM Studio and vLLM or llama.cpp servers running locally. Nothing leaves this machine.</p>
      {msg ? <p role="status">{msg}</p> : null}
      {!servers ? <Spinner label="Looking for local models" /> : (
        <ul className="hy-kb__miss">{servers.map(s => (
          <li key={s.id}>
            <strong>{s.label}</strong> <span className="hy-eng__tag" data-k={s.found ? 'ok' : undefined}>{s.found ? `${s.models?.length ?? 0} models` : 'Not running'}</span>
            {s.found && s.models?.length ? (
              <div className="hy-kb__act">{s.models.slice(0, 8).map(m => admin
                ? <button key={m} type="button" className="hy-hw__btn" onClick={() => void use(s.id, m)}>Use {m}</button>
                : <span key={m} className="hy-eng__tag">{m}</span>)}</div>
            ) : null}
          </li>
        ))}</ul>
      )}
      {!admin ? <p className="hy-eng__muted">Only an Admin can change the assistant's model.</p> : null}
    </section>
  );
}

/** Model Hub: the models and extraction engines the review engine actually used, read live. Nothing is assumed. */
export function ModelHub() {
  const {catalog, health, loaded} = useEngine();
  if (!loaded) return <Spinner label="Loading models" />;
  return (
    <section className="hy-eng" aria-labelledby="hy-mh">
      <header>
        <h1 id="hy-mh">Model Hub</h1>
        <p className="hy-eng__sub">Models and extraction engines in use.</p>
      </header>
      {!catalog && !health ? <EngineOffline what="model details" /> : (
        <>
          <section className="hy-eng__card" aria-labelledby="hy-mh-a">
            <h2 id="hy-mh-a">Assistant</h2>
            <dl>
              <dt>Language model</dt><dd>{health?.llm ?? 'Not configured'}</dd>
              <dt>Standard edition</dt><dd>{health?.edition ?? '—'}</dd>
            </dl>
          </section>
          <Detected />
          <section className="hy-eng__card" aria-labelledby="hy-mh-e">
            <h2 id="hy-mh-e">Search embeddings</h2>
            {/* Audit P0-7: say what queries are embedded with right now, not only what is registered. */}
            <dl>
              <dt>Active for search</dt>
              <dd>{health?.embed ? health.embed : <>Mock (hashing) <span className="hy-eng__tag" data-k="warn">Mock</span></>}</dd>
            </dl>
            {!health?.embed ? <p className="hy-eng__muted">No embedding model is set for this server (HYPERION_EMBED_MODEL), so search matches words, not meaning.</p> : null}
            {catalog?.embedding_models.length ? (
              <div className="hy-eng__scroll"><table>
                <thead><tr><th scope="col">Model</th><th scope="col">Revision</th><th scope="col" className="num">Dimensions</th><th scope="col">Type</th></tr></thead>
                <tbody>{catalog.embedding_models.map(m => (
                  <tr key={m.id}><th scope="row">{m.name}</th><td className="hy-mono">{m.revision}</td><td className="num">{m.dims}</td>
                    <td><span className="hy-eng__tag" data-k={m.is_mock || !health?.embed ? 'warn' : 'ok'}>{m.is_mock ? 'Mock' : health?.embed ? 'Production' : 'Registered, not active'}</span></td></tr>
                ))}</tbody>
              </table></div>
            ) : <p className="hy-eng__muted">No embedding model registered.</p>}
          </section>
          <section className="hy-eng__card" aria-labelledby="hy-mh-x">
            <h2 id="hy-mh-x">Extraction</h2>
            {catalog?.extraction.runs.length ? (
              <table>
                <thead><tr><th scope="col">Engine</th><th scope="col">Mode</th><th scope="col">Status</th><th scope="col" className="num">Runs</th></tr></thead>
                <tbody>{catalog.extraction.runs.map((r, i) => (
                  <tr key={i}><th scope="row">{r.engine}</th><td>{MODE[r.mode] ?? r.mode}</td><td>{r.status}</td><td className="num">{r.n}</td></tr>
                ))}</tbody>
              </table>
            ) : <p className="hy-eng__muted">No extraction runs yet.</p>}
          </section>
        </>
      )}
    </section>
  );
}

const MODE: Record<string, string> = {live: 'Live', replay: 'Reviewed values (replay)', mock: 'Test'};
