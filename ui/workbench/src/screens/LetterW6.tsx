import {useMemo} from 'react';
import {createPortal} from 'react-dom';
import {buildChecks} from '../review/areas';
import {useReviewLog} from '../review/useReviewLog';
import {useSnapshot} from '../data/useSnapshot';
import {useCorridor} from './AreaReview';
import {buildLetter, letterParagraphs, PLACEHOLDER} from '../review/letter';
import {DOCX_MIME, docxBytes} from '../register/docx';
import {PDF_MIME, pdfBytes} from '../register/pdf';
import {PURPOSE} from '../review/purpose';
import '../review/s02.css';
import {approxKB} from '../register/xlsx';
import '../review/w4.css';
import '../review/w1.css';
import '../review/w5.css';
import '../review/w6.css';

/**
 * W6 Observation letter (wireframes/doc.md W6). Built only from accepted observations in the sidecar decision log.
 * DOCX and PDF are real files built from the same paragraphs (Spec 02 AC2.9); the print stylesheet stays for Ctrl+P. The NHAI letter format is a labelled placeholder.
 */
function save(name: string, bytes: Uint8Array, mime: string) {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], {type: mime}));
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function LetterW6({projectId}: {projectId: string}) {
  const {snapshot, loaded} = useSnapshot();
  const corridor = useCorridor();
  const review = useReviewLog(snapshot?.project ?? null);
  const checks = useMemo(() => buildChecks(snapshot, corridor).filter(c => !c.proposed), [snapshot, corridor]);
  const project = snapshot?.project ?? projectId;
  const date = new Date().toLocaleDateString('en-IN', {timeZone: 'Asia/Kolkata', day: 'numeric', month: 'long', year: 'numeric'});
  const letter = useMemo(() => buildLetter(checks, review.log, project, date), [checks, review.log, project, date]);
  const paras = useMemo(() => letterParagraphs(letter), [letter]);
  const docx = useMemo(() => docxBytes(paras), [paras]);
  const pdf = useMemo(() => pdfBytes(paras, `Observation letter · ${project}`), [paras, project]);
  const stamp = new Date().toLocaleDateString('en-CA', {timeZone: 'Asia/Kolkata'});
  const online = review.status === 'online';
  const ready = online && letter.accepted > 0;

  if (loaded && !snapshot) {
    return <div className="hy-w4 hy-w1"><h2>Observation letter</h2><p className="hy-w1__muted">No review results for this project yet.</p></div>;
  }

  return (
    <div className="hy-w4 hy-w1 hy-w6">
      <header className="hy-w1__head">
        <div>
          <p className="hy-w1__eyebrow">{project} · DPR review</p>
          <h2>Observation letter</h2>
          <p className="hy-s2-purpose">{PURPOSE.letter}</p>
        </div>
        <div className="hy-w1__actions">
          <button type="button" className="hy-w1-btn" disabled={!ready}
            onClick={() => save(`saarthi-letter-${project}-${stamp}.docx`, docx, DOCX_MIME)}>
            Export Word (.docx, {approxKB(docx.length)})
          </button>
          <button type="button" className="hy-w1-btn" disabled={!ready}
            onClick={() => save(`saarthi-letter-${project}-${stamp}.pdf`, pdf, PDF_MIME)}>
            Export PDF ({approxKB(pdf.length)})
          </button>
        </div>
      </header>

      {review.status === 'checking' ? <p className="hy-w1__muted" role="status">Loading…</p> : null}
      {review.status === 'offline' ? (
        <div className="hy-w1-card hy-w5-empty" role="status"><p>Offline. The letter fills once the review engine is running.</p></div>
      ) : null}

      {online ? (
        <p className="hy-w6-count" role="status">
          <span className="hy-mono">{letter.accepted}</span> of <span className="hy-mono">{letter.total}</span> observations accepted and included.
          {' '}<span className="hy-mono">{letter.leftOut}</span> not accepted, left out.
        </p>
      ) : null}

      {online && !letter.accepted ? (
        <div className="hy-w1-card hy-w5-empty"><p>No accepted observations yet. Accepted findings appear here.</p></div>
      ) : null}

      {ready ? (
        <article className="hy-w6-paper" aria-label="Letter preview">
          <p className="hy-w6-ph">{PLACEHOLDER.format}</p>
          {paras.slice(1).map((p, i) => (
            p.style === 'heading' ? <h3 key={i}>{p.text}</h3>
              : <p key={i} className={`hy-w6-${p.style}`}>{p.text.includes('[Placeholder') ? <span className="hy-w6-ph">{p.text}</span> : p.text}</p>
          ))}
        </article>
      ) : null}

      {ready ? createPortal(
        <div className="hy-print-only hy-w6-print" aria-hidden="true">
          {paras.map((p, i) => (p.style === 'heading' ? <h2 key={i}>{p.text}</h2> : <p key={i} className={`hy-w6-${p.style}`}>{p.text}</p>))}
        </div>,
        document.body,
      ) : null}
    </div>
  );
}
