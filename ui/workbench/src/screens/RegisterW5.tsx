import {useMemo, useState} from 'react';
import {createPortal} from 'react-dom';
import {buildChecks} from '../review/areas';
import {useReviewLog} from '../review/useReviewLog';
import {useSnapshot} from '../data/useSnapshot';
import {useCorridor} from './AreaReview';
import {EXPORT_COLUMNS, EXPORT_NOTE, LIFECYCLE, buildRegister, exportMatrix, exportSheet, fmtWhere, rowsFor, type Lifecycle, type Where} from '../review/register';
import {XLSX_MIME, approxKB, xlsxBytes} from '../register/xlsx';
import {EvidenceChip} from '../evidence/EvidenceChip';
import '../review/w4.css';
import '../review/w1.css';
import '../review/w5.css';

/**
 * W5 Observation register (wireframes/doc.md W5). Rows come from review/register.ts; only Draft is backed by data.
 * Exports (XLSX, PDF via print) contain exactly the visible rows, each with its source document and page.
 */
function Chip({w, kind}: {w: Where | null; kind: string}) {
  if (!w) return null;
  // Spec 01 AC1.11: the register's evidence opens its page like every other chip.
  return <span title={`${kind} evidence: ${fmtWhere(w)}`}><EvidenceChip source={{doc: w.doc, page: w.page}} /></span>;
}

function save(name: string, bytes: Uint8Array, mime: string) {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], {type: mime}));
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function RegisterW5({projectId}: {projectId: string}) {
  const {snapshot, loaded} = useSnapshot();
  const corridor = useCorridor();
  const review = useReviewLog(snapshot?.project ?? null);
  const [stage, setStage] = useState<Lifecycle>('Draft');
  const checks = useMemo(() => buildChecks(snapshot, corridor), [snapshot, corridor]);
  const all = useMemo(() => buildRegister(checks, review.status === 'online' ? review.log : null), [checks, review.status, review.log]);
  const rows = rowsFor(all, stage);
  const project = snapshot?.project ?? projectId;
  const xlsx = useMemo(() => { const s = exportSheet(project, stage, rows); return xlsxBytes('Register', s.rows, [s.header]); }, [project, stage, rows]);
  const meta = LIFECYCLE.find(l => l.id === stage)!;
  const stamp = new Date().toLocaleDateString('en-CA', {timeZone: 'Asia/Kolkata'});
  const pages = Math.max(1, Math.ceil(rows.length / 8));

  if (loaded && !snapshot) {
    return <div className="hy-w4 hy-w1"><h2>Observations</h2><p className="hy-w1__muted">No review results for this project yet.</p></div>;
  }

  return (
    <div className="hy-w4 hy-w1 hy-w5">
      <header className="hy-w1__head">
        <div>
          <p className="hy-w1__eyebrow">{project} · DPR review</p>
          <h2>Observations</h2>
          <p className="hy-w1__muted">{EXPORT_NOTE}. After the consultant replies, this table becomes the compliance matrix.</p>
        </div>
        <div className="hy-w1__actions">
          <button type="button" className="hy-w1-btn" disabled={!rows.length}
            onClick={() => save(`saarthi-register-${project}-${stage}-${stamp}.xlsx`, xlsx, XLSX_MIME)}>
            Export XLSX ({approxKB(xlsx.length)})
          </button>
          <button type="button" className="hy-w1-btn" disabled={!rows.length} onClick={() => window.print()}>
            Export PDF (print, ~{pages} page{pages === 1 ? '' : 's'})
          </button>
          <span className="hy-w1__muted">Exports hold the {rows.length} visible row{rows.length === 1 ? '' : 's'}, each with its source document and page.</span>
        </div>
      </header>

      {LIFECYCLE.filter(l => l.backed).length > 1 ? (
      <div className="hy-w5-tabs" role="group" aria-label="Lifecycle">
        {LIFECYCLE.filter(l => l.backed).map(l => {
          const n = rowsFor(all, l.id).length;
          return (
            <button key={l.id} type="button" aria-pressed={stage === l.id} onClick={() => setStage(l.id)}>
              {l.id} <span className="hy-mono">{l.backed ? n : '—'}</span>
            </button>
          );
        })}
      </div>
      ) : null}
      {review.status === 'offline' ? <p className="hy-w1__muted" role="status">Offline · officer decisions not shown.</p> : null}

      {rows.length ? (
        <div className="hy-w5-scroll">
          <table className="hy-w5-table hy-stack">
            <thead>
              <tr><th>No.</th><th>Observation</th><th>Where</th><th>Proposed severity</th><th>Status</th><th>Officer decision</th></tr>
            </thead>
            <tbody>
              {rows.map(r => (
                <tr key={r.id}>
                  <td className="hy-mono" data-label="No.">{r.no}</td>
                  <td data-label="Observation">
                    <p className="hy-w5-title">{r.title}</p>
                    <p className="hy-w1-fix__meta"><span className="hy-mono">{r.ruleIds.join(' + ')}</span>
                      {r.findingIds.length > 1 ? <span>· {r.findingIds.length} checks, one observation</span> : null}
                      {r.ownerQuestion ? <span className="hy-w5-owner" title={r.ownerQuestion}>Owner?</span> : null}</p>
                  </td>
                  <td data-label="Where"><div className="hy-w5-where"><Chip w={r.where.primary} kind="Primary" /><Chip w={r.where.secondary} kind="Secondary" /></div></td>
                  <td data-label="Proposed severity"><b>{r.severity}</b><p className="hy-w1__muted">{r.severityBasis}</p></td>
                  <td data-label="Status">{r.status}</td>
                  <td data-label="Officer decision">{r.decision}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="hy-w1-card hy-w5-empty"><p>{meta.empty}</p></div>
      )}
      <p className="hy-w1__muted">Severity is proposed from the governing IRC code. Confirm each row.</p>

      {createPortal(
        <div className="hy-print-only" aria-hidden="true">
          <h1>Observation register · {project} · {stage}</h1>
          <p>{EXPORT_NOTE}.</p>
          <table>
            <thead><tr>{EXPORT_COLUMNS.map(c => <th key={c}>{c}</th>)}</tr></thead>
            <tbody>{exportMatrix(rows).map(r => <tr key={r[0]}>{r.map((v, i) => <td key={i}>{v}</td>)}</tr>)}</tbody>
          </table>
        </div>,
        document.body,
      )}
    </div>
  );
}
