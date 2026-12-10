import {Spinner} from '@astryxdesign/core/Spinner';
import {useEngine} from '../data/useSnapshot';
import {EngineOffline} from './EngineOffline';
import '../review/engine.css';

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
          <section className="hy-eng__card" aria-labelledby="hy-mh-e">
            <h2 id="hy-mh-e">Search embeddings</h2>
            {/* Audit P0-7: say what queries are embedded with right now, not only what is registered. */}
            <dl>
              <dt>Active for search</dt>
              <dd>{health?.embed ? health.embed : <>Mock (hashing) <span className="hy-eng__tag" data-k="warn">Mock</span></>}</dd>
            </dl>
            {!health?.embed ? <p className="hy-eng__muted">No embedding model is set for this server (HYPERION_EMBED_MODEL), so search matches words, not meaning.</p> : null}
            {catalog?.embedding_models.length ? (
              <table>
                <thead><tr><th scope="col">Model</th><th scope="col">Revision</th><th scope="col" className="num">Dimensions</th><th scope="col">Type</th></tr></thead>
                <tbody>{catalog.embedding_models.map(m => (
                  <tr key={m.id}><th scope="row">{m.name}</th><td className="hy-mono">{m.revision}</td><td className="num">{m.dims}</td>
                    <td><span className="hy-eng__tag" data-k={m.is_mock || !health?.embed ? 'warn' : 'ok'}>{m.is_mock ? 'Mock' : health?.embed ? 'Production' : 'Registered, not active'}</span></td></tr>
                ))}</tbody>
              </table>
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
