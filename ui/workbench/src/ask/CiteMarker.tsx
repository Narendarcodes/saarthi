/**
 * Spec 13 A1: inline citation marker (muted text, never a chip), its popover, and the Sources list.
 * Open hands the cited source to the existing EvidenceViewer (page + bbox highlight).
 */
import {useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties} from 'react';
import {EvidenceViewer} from '../evidence/EvidenceViewer';
import {loadCatalog} from '../data/live';
import {resolveDocId, type DocRef} from '../evidence/resolve.ts';
import type {EvidenceSource} from '../evidence/source';
import {groupCitations, markerLabel, referenceText, sourceLabel, type Citation, type CitationKind} from './citations.ts';
import './a1a2.css';

const KIND_WORD: Record<CitationKind, string> = {doc: 'Project document', standard: 'Standard', check: 'Check', observation: 'Observation'};

let docRefs: DocRef[] | null = null;
function useOpenable(): (s: EvidenceSource) => EvidenceSource | null {
  const [refs, setRefs] = useState(docRefs);
  useEffect(() => {
    if (docRefs) return;
    let on = true;
    void loadCatalog().then(c => { docRefs = c?.documents.map(d => ({id: d.id, filename: d.filename})) ?? []; if (on) setRefs(docRefs); });
    return () => { on = false; };
  }, []);
  return s => {
    if (s.isSample) return null;
    const docId = s.docId ?? (refs ? resolveDocId(s, refs) : null);
    return docId ? {...s, docId} : null;
  };
}

function SourceRow({c, onOpen, copy = false}: {c: Citation; onOpen: (s: EvidenceSource) => void; copy?: boolean}) {
  const openable = useOpenable()(c.source);
  const [copied, setCopied] = useState(false);
  return (
    <li className="sa-src">
      <div className="sa-src__kind">{KIND_WORD[c.kind]}</div>
      <div className="sa-src__title">{c.title}</div>
      <div className="sa-src__loc">{sourceLabel(c)}{c.locator.cell && c.kind !== 'standard' ? ` · ${c.locator.cell}` : ''}</div>
      {c.quote ? <div className="sa-src__quote">{c.quote}</div> : null}
      <div className="sa-src__acts">
        <button type="button" className="sa-src__act" disabled={!openable} title={openable ? 'Open the cited page' : 'This source is not in the library, so it cannot be opened'}
          onClick={() => openable && onOpen(openable)}>Open</button>
        {copy ? (
          <button type="button" className="sa-src__act" onClick={() => { void navigator.clipboard?.writeText(referenceText(c)).then(() => setCopied(true), () => setCopied(false)); }}>
            {copied ? 'Copied' : 'Copy reference'}
          </button>
        ) : null}
      </div>
    </li>
  );
}

/** Muted inline marker after the sentence it supports. Enter/click/hover opens; Esc closes and returns focus. */
export function CiteMarker({cites}: {cites: readonly Citation[]}) {
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [viewing, setViewing] = useState<EvidenceSource | null>(null);
  const [pos, setPos] = useState<CSSProperties>({});
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const hoverOff = useRef<ReturnType<typeof setTimeout>>(undefined);
  const id = useId();
  const label = markerLabel(cites);

  const close = (refocus: boolean) => { setOpen(false); setPinned(false); if (refocus) btn.current?.focus(); };
  useLayoutEffect(() => {
    if (!open || !btn.current) return;
    const r = btn.current.getBoundingClientRect();
    const w = Math.min(320, innerWidth - 16);
    const left = Math.max(8, Math.min(r.left, innerWidth - w - 8));
    const below = innerHeight - r.bottom > 220;
    setPos(below ? {top: r.bottom + 4, left, width: w} : {bottom: innerHeight - r.top + 4, left, width: w});
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const key = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); close(true); } };
    const down = (e: MouseEvent) => { if (!pop.current?.contains(e.target as Node) && !btn.current?.contains(e.target as Node)) close(false); };
    document.addEventListener('keydown', key, true);
    document.addEventListener('mousedown', down);
    return () => { document.removeEventListener('keydown', key, true); document.removeEventListener('mousedown', down); };
  }, [open]);
  if (!label) return null;
  const hover = (on: boolean) => {
    clearTimeout(hoverOff.current);
    if (on) setOpen(true);
    else if (!pinned) hoverOff.current = setTimeout(() => setOpen(false), 200);
  };
  return (
    <span className="sa-cite-wrap" onMouseEnter={() => hover(true)} onMouseLeave={() => hover(false)}>
      {' '}
      <button ref={btn} type="button" className="sa-cite" aria-label={`Source: ${label}`} aria-expanded={open} aria-controls={open ? id : undefined}
        onClick={() => { if (open && pinned) close(false); else { setOpen(true); setPinned(true); } }}>{label}</button>
      {open ? (
        <div ref={pop} id={id} className="sa-cite-pop" role="dialog" aria-label={`Sources for this statement`} style={{position: 'fixed', ...pos}}
          onMouseEnter={() => hover(true)} onMouseLeave={() => hover(false)}>
          <ul className="sa-src-list">
            {cites.map(c => <SourceRow key={c.id} c={c} onOpen={s => { close(false); setViewing(s); }} />)}
          </ul>
        </div>
      ) : null}
      {viewing ? <EvidenceViewer source={viewing} onClose={() => { setViewing(null); btn.current?.focus(); }} /> : null}
    </span>
  );
}

/** Sources button under an answer: every citation, grouped, each with Open and Copy reference. */
export function SourcesButton({citations}: {citations: readonly Citation[]}) {
  const [open, setOpen] = useState(false);
  const [viewing, setViewing] = useState<EvidenceSource | null>(null);
  const id = useId();
  if (!citations.length) return null;
  return (
    <div className="sa-sources">
      <button type="button" className="sa-sources__btn" aria-expanded={open} aria-controls={id} onClick={() => setOpen(o => !o)}>
        Sources ({citations.length})
      </button>
      {open ? (
        <div id={id} className="sa-sources__panel">
          {groupCitations(citations).map(g => (
            <section key={g.kind} className="sa-sources__group">
              <h5 className="sa-sources__h">{g.label}</h5>
              <ul className="sa-src-list">{g.items.map(c => <SourceRow key={c.id} c={c} copy onOpen={setViewing} />)}</ul>
            </section>
          ))}
        </div>
      ) : null}
      {viewing ? <EvidenceViewer source={viewing} onClose={() => setViewing(null)} /> : null}
    </div>
  );
}
