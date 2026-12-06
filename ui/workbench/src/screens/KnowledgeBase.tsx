import {Spinner} from '@astryxdesign/core/Spinner';
import {useEngine} from '../data/useSnapshot';
import {EngineOffline} from './EngineOffline';
import '../review/engine.css';

/** Knowledge Base: the standards the engine has ingested and the rules that cite them, read live from the engine. */
export function KnowledgeBase() {
  const {catalog, loaded} = useEngine();
  if (!loaded) return <Spinner label="Loading standards" />;
  const approved = catalog?.rules.filter(r => r.approval_status === 'expert_confirmed').length ?? 0;
  return (
    <section className="hy-eng" aria-labelledby="hy-kb">
      <header>
        <h1 id="hy-kb">Knowledge Base</h1>
        <p className="hy-eng__sub">Standards and rules the review engine uses.</p>
      </header>
      {!catalog ? <EngineOffline what="standards and rules" /> : (
        <>
          <ul className="hy-eng__stats">
            <li><b>{catalog.standards.length}</b><span>Standards</span></li>
            <li><b>{catalog.standards.reduce((n, s) => n + s.clauses, 0)}</b><span>Clauses</span></li>
            <li><b>{catalog.rules.length}</b><span>Rules</span></li>
            <li><b>{approved}</b><span>Expert-approved rules</span></li>
          </ul>
          <section className="hy-eng__card" aria-labelledby="hy-kb-std">
            <h2 id="hy-kb-std">Standards</h2>
            {catalog.standards.length ? (
              <table>
                <thead><tr><th scope="col">Code</th><th scope="col">Title</th><th scope="col">Edition</th><th scope="col">Status</th><th scope="col" className="num">Pages</th><th scope="col" className="num">Clauses</th><th scope="col" className="num">Passages</th><th scope="col" className="num">Rules</th></tr></thead>
                <tbody>{catalog.standards.map(s => (
                  <tr key={`${s.standard_id}-${s.edition}`}>
                    <th scope="row">{s.standard_id}</th><td>{s.title}</td><td>{s.edition}</td>
                    <td><span className="hy-eng__tag" data-k={s.status === 'current' ? 'ok' : undefined}>{s.status === 'current' ? 'Current' : s.status}</span></td>
                    <td className="num">{s.page_count}</td><td className="num">{s.clauses}</td><td className="num">{s.chunks}</td><td className="num">{s.rules}</td>
                  </tr>
                ))}</tbody>
              </table>
            ) : <p className="hy-eng__muted">No standards ingested yet.</p>}
          </section>
          <section className="hy-eng__card" aria-labelledby="hy-kb-rules">
            <h2 id="hy-kb-rules">Rules</h2>
            <div className="hy-eng__scroll">
              <table>
                <thead><tr><th scope="col">Rule</th><th scope="col">Check</th><th scope="col">Basis</th><th scope="col">Approval</th><th scope="col">Last result</th></tr></thead>
                <tbody>{catalog.rules.map(r => (
                  <tr key={`${r.id}@${r.version}`}>
                    <th scope="row" className="hy-mono">{r.id}<span className="hy-eng__muted"> v{r.version}</span></th>
                    <td>{r.title}</td>
                    <td>{r.internal_consistency ? 'Consistency check' : `${r.edition ?? r.standard_id ?? ''}${r.clause_no ? ` cl. ${r.clause_no}` : ''}`}</td>
                    <td><span className="hy-eng__tag" data-k={r.approval_status === 'expert_confirmed' ? 'ok' : 'warn'}>{APPROVAL[r.approval_status] ?? r.approval_status}</span></td>
                    <td>{r.last_state ?? 'Not run'}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </section>
  );
}

const APPROVAL: Record<string, string> = {pending_expert_verification: 'Awaiting expert', expert_confirmed: 'Approved', rejected: 'Rejected'};
