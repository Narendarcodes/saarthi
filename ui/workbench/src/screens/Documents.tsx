/**
 * Spec 11 T11.2: Documents tab. Every registered revision for the project (engine catalogue, dpr_catalog),
 * grouped like Overview > Sources, with type, revision, pages and status; Open shows page 1 in the evidence viewer.
 * Owner 13 Dec 2026: the BOQ cost workbook is a catalogue document (xlsx, sheets); Open takes it to the BOQ tab.
 * GET /api/dpr/boq is read only when the catalogue has no cost document.
 */
import {useMemo} from 'react';
import {useEngine} from '../data/useSnapshot';
import {useBoqFallback} from '../data/useBoqFallback';
import {boqFallbackDoc, groupSources, openHref, sourceTotals, totalsText, withFallback} from '../review/sources';
import {EvidenceChip} from '../evidence/EvidenceChip';
import '../review/w1.css';
import '../review/w5.css';

export function Documents({projectId}: {projectId: string}) {
  const {catalog, loaded} = useEngine();
  const base = useMemo(() => (catalog ? groupSources(catalog.documents) : null), [catalog]);
  const fb = useBoqFallback(projectId, !!base && !base.find(g => g.id === 'cost')?.docs.length);
  const groups = useMemo(() => (base ? withFallback(base, boqFallbackDoc(base, fb)) : []).filter(g => g.docs.length), [base, fb]);
  const total = groups.reduce((n, g) => n + g.docs.length, 0);
  return (
    <div className="hy-w1 hy-w5 hy-docs">
      <header className="hy-w1__head">
        <div>
          <p className="hy-w1__eyebrow">{catalog?.project ?? projectId} · DPR review</p>
          <h2>Documents</h2>
          <p className="hy-w1__muted">{loaded && !catalog ? 'Review engine offline · the document list needs the engine.'
            : `${totalsText(sourceTotals(base ?? []))}.`}</p>
        </div>
      </header>
      {total ? (
        <div className="hy-w5-scroll">
          <table className="hy-w5-table hy-stack">
            <thead><tr><th>Document</th><th>Group</th><th>Revision</th><th>Pages</th><th>Status</th><th>Open</th></tr></thead>
            <tbody>
              {groups.flatMap(g => g.docs.map(d => {
                const href = openHref(projectId, d);
                return (
                  <tr key={d.id} data-kind={d.kind}>
                    <td data-label="Document"><span className="hy-w5-title" title={d.filename}>{d.kind === 'xlsx' ? '▦ ' : ''}{d.name}</span>
                      {d.fallback ? <span className="hy-w1__muted"> · read by the BOQ checks, not in the document register</span> : null}</td>
                    <td data-label="Group">{g.label}</td>
                    <td data-label="Revision" className="hy-mono">{d.revision}</td>
                    <td data-label="Pages"><span className="hy-mono">{d.pages}</span>{d.kind === 'pdf' ? '' : ` ${d.unit}`}</td>
                    <td data-label="Status"><span className="hy-docs__st" data-ok={d.ok || undefined}>{d.status}</span></td>
                    <td data-label="Open">{href ? <a href={href} title={`${d.filename}: open on the BOQ tab`}>BOQ tab</a>
                      : <EvidenceChip source={{doc: d.name, page: 1, docId: d.id}} />}</td>
                  </tr>
                );
              }))}
            </tbody>
          </table>
        </div>
      ) : loaded && catalog ? <div className="hy-w1-card hy-w5-empty"><p>No documents registered for this project yet.</p></div> : null}
    </div>
  );
}
