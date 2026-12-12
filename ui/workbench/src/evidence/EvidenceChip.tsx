/**
 * Evidence chips (UI-PLAN owner requirement 2).
 * A claim is either sourced (doc · page · table/cell) or it is UNVERIFIED.
 * UNVERIFIED claims are never counted or exported; callers must check isSourced().
 */
import {useEffect, useState} from 'react';
import {loadCatalog} from '../data/live';
import {resolveDocId, type DocRef} from './resolve.ts';
import {formatSource, type EvidenceSource} from './source';
import {EvidenceViewer} from './EvidenceViewer';

export {formatSource, type EvidenceSource};

export function isSourced(sources: readonly EvidenceSource[] | undefined): boolean {
  return !!sources && sources.length > 0;
}

/** Registered documents, loaded once, so a chip without a document id can still open its page (Spec 01 AC1.11). */
let docRefs: DocRef[] | null = null;
export function useDocRefs(): DocRef[] | null {
  const [refs, setRefs] = useState(docRefs);
  useEffect(() => {
    if (docRefs) return;
    let on = true;
    void loadCatalog().then(c => { docRefs = c?.documents.map(d => ({id: d.id, filename: d.filename})) ?? []; if (on) setRefs(docRefs); });
    return () => { on = false; };
  }, []);
  return refs;
}

/** Short on-screen label (full reference stays in the tooltip and in exports). */
export function chipLabel(s: EvidenceSource): string {
  const doc = s.doc.replace(/^Reports__/, '').replace(/^Technical Schedules \(PDF Files\)__/, '').replace(/\s*\(R\d+\)$/, '').replace(/\.pdf$/i, '').trim();
  const printed = s.printed && s.printed !== String(s.page) ? ` (printed ${s.printed})` : '';
  return [doc, `p. ${s.page}${printed}`].join(' · ');
}

const isStandard = (doc: string) => /^(IRC|MoRTH|MORTH|IS)[:\s-]/i.test(doc);

export function EvidenceChip({source: raw}: {source: EvidenceSource}) {
  const refs = useDocRefs();
  const docId = raw.isSample ? null : raw.docId ?? (refs ? resolveDocId(raw, refs) : null);
  const source = docId ? {...raw, docId} : raw;
  const text = formatSource(source);
  const short = chipLabel(source);
  const [open, setOpen] = useState(false);
  if (docId && !source.isSample) {
    return (
      <>
        <button type="button" className="hy-chip hy-chip--evidence hy-chip--link" title={`${text}: open source page`} aria-haspopup="dialog" onClick={() => setOpen(true)}>
          <span aria-hidden="true">▤</span>
          {short}
        </button>
        {open ? <EvidenceViewer source={source} onClose={() => setOpen(false)} /> : null}
      </>
    );
  }
  const missing = !source.isSample && refs !== null;
  return (
    <span
      className="hy-chip hy-chip--evidence"
      data-sample={source.isSample ? 'true' : undefined}
      data-missing={missing ? 'true' : undefined}
      title={source.isSample ? `${text} (sample source, not a real document)` : missing ? `${text}: ${isStandard(source.doc) ? 'this standard is not in the Knowledge Base' : 'source document not in the library'}, so it cannot be opened` : text}>
      <span aria-hidden="true">▤</span>
      {short}
      {source.isSample ? <em> (sample)</em> : missing ? <em className="hy-chip__miss"> · not in library</em> : null}
    </span>
  );
}

export function UnverifiedChip({reason}: {reason?: string}) {
  return (
    <span className="hy-chip hy-chip--unverified" title={reason ?? 'No source page'}>
      Unverified
    </span>
  );
}

/** Renders the chips for a claim; no sources means the UNVERIFIED guardrail. */
export function EvidenceChips({sources}: {sources?: readonly EvidenceSource[]}) {
  if (!isSourced(sources)) return <UnverifiedChip />;
  return (
    <span style={{display: 'inline-flex', flexWrap: 'wrap', gap: 4}}>
      {sources!.map((s, i) => (
        <EvidenceChip key={`${s.doc}-${s.page}-${s.cell ?? ''}-${i}`} source={s} />
      ))}
    </span>
  );
}

/** Banner-style label for any placeholder content. */
export function SampleLabel({what = 'Placeholder content'}: {what?: string}) {
  return (
    <span className="hy-chip hy-chip--unverified" title={`${what}: not real NHAI data`}>
      Sample / Unverified
    </span>
  );
}
