import {useMemo} from 'react';
import {useEngine, useSnapshot} from '../data/useSnapshot';
import '../review/engine.css';
import {StatusMark} from '../review/StatusMark';
import {recordedRun} from '../review/reviewRun';
import '../review/w4.css';
import '../review/w1.css';
import '../review/w7.css';

/** W7 Run history: the engine's run as a timeline with real counts, and every document it checked (live catalogue). */
export function ReviewRunW7({projectId}: {projectId: string}) {
  const {snapshot, loaded, source} = useSnapshot();
  const {catalog} = useEngine();
  const run = useMemo(() => (snapshot ? recordedRun(snapshot) : null), [snapshot]);
  if (loaded && !run) return <div className="hy-w4 hy-w1"><h2>Run history</h2><p className="hy-w1__muted">No review run for this project yet.</p></div>;
  if (!run) return null;
  return (
    <div className="hy-w4 hy-w1 hy-w7">
      <header className="hy-w1__head">
        <div>
          <p className="hy-w1__eyebrow">{run.project || projectId} · DPR review</p>
          <h2>Run history</h2>
          <p className="hy-w1__muted">{source === 'live' ? 'Read live from the review engine.' : 'Last export. The review engine is not running.'}</p>
        </div>
      </header>
      <ol className="hy-w7__line">
        <li>
          <span className="hy-w7__dot" aria-hidden="true" />
          <div>
            <p className="hy-w7__step">Extraction</p>
            <p className="hy-w1__muted">{run.extraction.length ? run.extraction.map(e => `${e.engine} (${e.mode}): ${e.n} pages, ${e.status}`).join('; ') : 'No extraction runs in the export.'}</p>
          </div>
        </li>
        {run.steps.map(s => (
          <li key={s.id}>
            <span className="hy-w7__dot" aria-hidden="true" />
            <div>
              <p className="hy-w7__step"><span className="hy-mono">{s.id}</span> {s.label}</p>
              <p className="hy-w7__counts">
                {Object.entries(s.counts).map(([st, n]) => <span key={st}><StatusMark state={st} /> <span className="hy-mono">{n}</span></span>)}
              </p>
              <p className="hy-w1__muted">{s.detail}: {s.docs.join(', ')}</p>
            </div>
          </li>
        ))}
        <li>
          <span className="hy-w7__dot" aria-hidden="true" />
          <div>
            <p className="hy-w7__step">Lineage check</p>
            <p className="hy-w1__muted">{run.lineageViolations === 0 ? 'Every finding links document, page, value and rule.' : `${run.lineageViolations} finding(s) with broken lineage.`}</p>
          </div>
        </li>
      </ol>
      <p className="hy-w7__total" role="status">
        Steps add up to <span className="hy-mono">{run.total}</span> checks{run.adds ? '' : ' (does not match the export summary)'}:
        {' '}{Object.entries(run.byState).map(([k, v]) => `${v} ${k}`).join(', ')}.
      </p>
      <section className="hy-eng" aria-labelledby="hy-w7-docs" style={{marginTop: 24}}>
        <h2 id="hy-w7-docs">Documents checked</h2>
        {catalog ? (
          <div className="hy-eng__scroll">
            <table>
              <thead><tr><th scope="col">Document</th><th scope="col">Type</th><th scope="col">Revision</th><th scope="col" className="num">Pages</th><th scope="col" className="num">Pages with text</th><th scope="col" className="num">Values read</th><th scope="col" className="num">Passages</th><th scope="col">Status</th></tr></thead>
              <tbody>{catalog.documents.map(d => (
                <tr key={d.id}>
                  <th scope="row">{d.filename.replace(/\.pdf$/i, '')}</th><td>{d.doc_type}</td><td className="hy-mono">{d.revision_label} · {d.sha256.slice(0, 8)}</td>
                  <td className="num">{d.page_count}</td><td className="num">{d.pages_text}</td><td className="num">{d.facts}</td><td className="num">{d.chunks}</td>
                  <td><span className="hy-eng__tag" data-k={d.processing_status === 'ingested' ? 'ok' : 'warn'}>{d.processing_status}</span></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        ) : <p className="hy-eng__muted">The review engine is not running, so the document list can't be shown.</p>}
      </section>
    </div>
  );
}
