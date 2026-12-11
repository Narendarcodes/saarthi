/**
 * Spec 11 T11.2: Documents tab. Every registered revision for the project (engine catalogue, dpr_catalog),
 * grouped like Overview > Sources, with type, revision, pages and status; Open shows page 1 in the evidence viewer.
 */
import {useMemo} from 'react';
import {useEngine} from '../data/useSnapshot';
import {groupSources} from '../review/sources';
import {EvidenceChip} from '../evidence/EvidenceChip';
import '../review/w1.css';
import '../review/w5.css';

export function Documents({projectId}: {projectId: string}) {
  const {catalog, loaded} = useEngine();
  const groups = useMemo(() => groupSources(catalog?.documents ?? []).filter(g => g.docs.length), [catalog]);
  const total = groups.reduce((n, g) => n + g.docs.length, 0);
  const pages = groups.reduce((n, g) => n + g.pages, 0);
  return (
    <div className="hy-w1 hy-w5 hy-docs">
      <header className="hy-w1__head">
        <div>
          <p className="hy-w1__eyebrow">{catalog?.project ?? projectId} · DPR review</p>
          <h2>Documents</h2>
          <p className="hy-w1__muted">{loaded && !catalog ? 'Review engine offline · the document list needs the engine.'
            : `${total} registered volume${total === 1 ? '' : 's'}, ${pages.toLocaleString('en-IN')} pages.`}</p>
        </div>
      </header>
      {total ? (
        <div className="hy-w5-scroll">
          <table className="hy-w5-table hy-stack">
            <thead><tr><th>Document</th><th>Group</th><th>Revision</th><th>Pages</th><th>Status</th><th>Open</th></tr></thead>
            <tbody>
              {groups.flatMap(g => g.docs.map(d => (
                <tr key={d.id}>
                  <td data-label="Document"><span className="hy-w5-title" title={d.filename}>{d.name}</span></td>
                  <td data-label="Group">{g.label}</td>
                  <td data-label="Revision" className="hy-mono">{d.revision}</td>
                  <td data-label="Pages" className="hy-mono">{d.pages}</td>
                  <td data-label="Status"><span className="hy-docs__st" data-ok={d.ok || undefined}>{d.status}</span></td>
                  <td data-label="Open"><EvidenceChip source={{doc: d.name, page: 1, docId: d.id}} /></td>
                </tr>
              )))}
            </tbody>
          </table>
        </div>
      ) : loaded && catalog ? <div className="hy-w1-card hy-w5-empty"><p>No documents registered for this project yet.</p></div> : null}
    </div>
  );
}
