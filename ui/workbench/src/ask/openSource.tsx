import {useState, type ReactNode} from 'react';
import {useDocRefs, type EvidenceSource} from '../evidence/EvidenceChip';
import {resolveDocId} from '../evidence/resolve.ts';
import {EvidenceViewer} from '../evidence/EvidenceViewer';

/** Wraps a source chip or Sources-sheet row: a click opens the PDF at the cited page (same viewer as EvidenceChip). */
export function OpenSource({source: raw, className, title, children}: {source: EvidenceSource; className?: string; title?: string; children: ReactNode}) {
  const refs = useDocRefs();
  const docId = raw.isSample ? null : raw.docId ?? (refs ? resolveDocId(raw, refs) : null);
  const [open, setOpen] = useState(false);
  if (!docId) return <span className={className} data-missing="true" title={title ? `${title}\nSource document not in the library` : 'Source document not in the library'}>{children}</span>;
  const source = {...raw, docId};
  return (
    <>
      <button type="button" className={className} title={title ? `${title}\nOpen the PDF at this page` : 'Open the PDF at this page'} aria-haspopup="dialog" onClick={() => setOpen(true)}>{children}</button>
      {open ? <EvidenceViewer source={source} onClose={() => setOpen(false)} /> : null}
    </>
  );
}
