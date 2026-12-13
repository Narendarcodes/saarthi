import {PURPOSE} from '../review/purpose';
import {useEffect, useMemo, useRef, useState, type KeyboardEvent} from 'react';
import {createPortal} from 'react-dom';
import {buildChecks} from '../review/areas';
import {useReviewLog} from '../review/useReviewLog';
import {useEngine, useSnapshot} from '../data/useSnapshot';
import {useCorridor} from './AreaReview';
import {EXPORT_COLUMNS, EXPORT_NOTE, LIFECYCLE, buildRegister, cardSeverities, exportMatrix, exportSheet, fmtWhere, rowsFor, type Lifecycle, type Where} from '../review/register';
import {XLSX_MIME, approxKB, xlsxBytes} from '../register/xlsx';
import {EvidenceChip} from '../evidence/EvidenceChip';
import {RowDecide} from '../register/RowDecide';
import {EvidenceSide} from '../register/EvidenceSide';
import {dismissedCounts, dismissedSummary} from '../review/reasons';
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

/** Spec 10: split view when the register itself has >= 1024 px (so an open Ask sidebar falls back to the sheet). */
const SPLIT_PX = 1024;
function useWide() {
  const ref = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver !== 'function') return;
    const ro = new ResizeObserver(([e]) => setWide(e.contentRect.width >= SPLIT_PX));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, wide] as const;
}

export function RegisterW5({projectId}: {projectId: string}) {
  const {snapshot, loaded} = useSnapshot();
  const corridor = useCorridor();
  const review = useReviewLog(snapshot?.project ?? null);
  const [stage, setStage] = useState<Lifecycle>('Draft');
  const checks = useMemo(() => buildChecks(snapshot, corridor), [snapshot, corridor]);
  const {catalog} = useEngine();
  const cards = useMemo(() => cardSeverities(catalog?.rules), [catalog]);
  const all = useMemo(() => buildRegister(checks, review.status === 'online' ? review.log : null, cards), [checks, review.status, review.log, cards]);
  const rows = rowsFor(all, stage);
  const project = snapshot?.project ?? projectId;
  const xlsx = useMemo(() => { const s = exportSheet(project, stage, rows); return xlsxBytes('Register', s.rows, [s.header]); }, [project, stage, rows]);
  const meta = LIFECYCLE.find(l => l.id === stage)!;
  const stamp = new Date().toLocaleDateString('en-CA', {timeZone: 'Asia/Kolkata'});
  const byId = useMemo(() => new Map((snapshot?.findings ?? []).map(f => [f.id, f])), [snapshot]);
  const [hostRef, wide] = useWide();
  const [sel, setSel] = useState<string | null>(null);
  const [which, setWhich] = useState(0);
  const [sheet, setSheet] = useState(false);
  const [live, setLive] = useState('');
  const rowRefs = useRef(new Map<string, HTMLTableRowElement>());
  const selRow = rows.find(r => r.id === sel) ?? null;
  const selFinding = selRow ? byId.get(selRow.findingIds[0]) ?? null : null;
  const summary = review.status === 'online' ? dismissedSummary(dismissedCounts(review.log, rows.map(r => r.findingIds))) : null;
  const pick = (id: string, open: boolean) => { setSel(id); setWhich(0); if (open && !wide) setSheet(true); rowRefs.current.get(id)?.focus(); };
  const closeEv = () => { setSheet(false); if (sel) rowRefs.current.get(sel)?.focus(); };
  function onRowKey(e: KeyboardEvent, i: number) {
    const go = (j: number) => { const r = rows[Math.max(0, Math.min(rows.length - 1, j))]; if (r) { e.preventDefault(); pick(r.id, false); } };
    if (e.key === 'ArrowDown') go(i + 1);
    else if (e.key === 'ArrowUp') go(i - 1);
    else if (e.key === 'Enter' && e.target === e.currentTarget) { e.preventDefault(); pick(rows[i].id, true); }
  }

  if (loaded && !snapshot) {
    return <div className="hy-w4 hy-w1"><h2>Observations</h2><p className="hy-w1__muted">No review results for this project yet.</p></div>;
  }

  return (
    <div className="hy-w4 hy-w1 hy-w5" ref={hostRef}>
      <header className="hy-w1__head">
        <div>
          <p className="hy-w1__eyebrow">{project} · DPR review</p>
          <h2>Observations</h2>
          <p className="hy-s2-purpose">{PURPOSE.observations}</p>
          <p className="hy-w1__muted">{EXPORT_NOTE}. After the consultant replies, this table becomes the compliance matrix.</p>
        </div>
        <div className="hy-w1__actions">
          <button type="button" className="hy-w1-btn" disabled={!rows.length}
            onClick={() => save(`saarthi-register-${project}-${stage}-${stamp}.xlsx`, xlsx, XLSX_MIME)}>
            Export Excel (.xlsx, {approxKB(xlsx.length)})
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

      {summary ? <p className="hy-w5-sum" role="note">{summary}</p> : null}
      <p className="hy-sr-only" aria-live="polite">{live}</p>
      {rows.length ? (
        <div className="hy-w5-split" data-wide={wide ? 'true' : undefined}>
        <div className="hy-w5-scroll">
          <table className="hy-w5-table hy-stack" aria-label="Observations. Arrow keys move, Enter opens the source.">
            <thead>
              <tr><th>No.</th><th>Severity</th><th>Observation</th><th>Location</th><th>Rule / clause</th><th>Status</th><th>Decision</th></tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.id} tabIndex={0} ref={el => { if (el) rowRefs.current.set(r.id, el); else rowRefs.current.delete(r.id); }}
                  aria-selected={sel === r.id} data-sel={sel === r.id ? 'true' : undefined}
                  onClick={e => { if (!(e.target as HTMLElement).closest('button, select, textarea, a, label')) pick(r.id, true); }}
                  onKeyDown={e => onRowKey(e, i)}>
                  <td className="hy-mono" data-label="No.">{r.no}</td>
                  <td data-label="Severity"><span className="hy-w5-sev" data-sev={r.severity} title={r.severityBasis}>{r.severity}</span></td>
                  <td data-label="Observation">
                    <p className="hy-w5-title">{r.title}</p>
                    <p className="hy-w1-fix__meta">
                      {r.findingIds.length > 1 ? <span>{r.findingIds.length} checks, one observation</span> : null}
                      {r.ownerQuestion ? <span className="hy-w5-owner" title={r.ownerQuestion}>Owner?</span> : null}</p>
                  </td>
                  <td data-label="Location"><div className="hy-w5-where"><Chip w={r.where.primary} kind="Primary" /><Chip w={r.where.secondary} kind="Secondary" /></div></td>
                  <td data-label="Rule / clause"><span className="hy-mono" title={r.severityBasis}>{r.ruleIds.join(' + ')}</span><p className="hy-w1__muted hy-w5-basis">{r.severityBasis}</p></td>
                  <td data-label="Status">{r.status}</td>
                  <td data-label="Decision">
                    <RowDecide findings={r.findingIds.map(id => byId.get(id)).filter(f => !!f) as NonNullable<ReturnType<typeof byId.get>>[]}
                      log={review.log} status={review.status} save={review.save} onSaved={t => setLive(`${t}, row ${r.no}`)} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {wide || sheet ? <EvidenceSide finding={selFinding} title={selRow ? `${selRow.no}. ${selRow.title}` : ''} which={which} onWhich={setWhich} sheet={!wide} onClose={closeEv} /> : null}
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

