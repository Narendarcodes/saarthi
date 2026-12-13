/**
 * Evidence viewer (A20): modal over the real registered PDF, opened from an evidence chip.
 * Renders the cited page and its neighbours with pdf.js, scrolls the cited page into view and pulses a box
 * over the cited bbox (~1.8 s), then leaves a faint outline. No bbox: page-level highlight + note.
 * The PDF comes from the dev bridge (GET /api/dpr/doc/<docId>); project data never leaves the machine.
 */
import {useEffect, useRef, useState} from 'react';
import {bboxToViewport, type Rect} from './geometry';
import {formatSource, type EvidenceSource} from './source';
import {dprUrl} from '../data/api';
import {cellImageUrl, loadCell, outlineBox, refLabel, type BoqCell} from '../review/boq';
import {shortDocName} from "../review/sources";

export const docUrl = (docId: string) => dprUrl(`/doc/${encodeURIComponent(docId)}`);
/** The same PDF at the cited page, for the browser's own viewer (#page is 1-based). */
export const pageUrl = (docId: string, page: number) => `${docUrl(docId)}#page=${Math.max(1, Math.round(page) || 1)}`;
/** Open the cited page in a separate browser window (falls back to a tab if popups are blocked). */
export function openPdfWindow(docId: string, page: number) {
  const url = pageUrl(docId, page);
  // No 'noopener' feature here: with it window.open returns null and a blocked popup could not be detected.
  const w = window.open(url, `saarthi-pdf-${docId}`, 'popup=yes,width=980,height=1100');
  if (w) w.opener = null;
  else window.open(url, '_blank', 'noopener');
}

type PageView = {n: number; width: number; height: number; canvas: HTMLCanvasElement};

export async function loadPdfjs() {
  const pdfjs = await import('pdfjs-dist');
  const worker = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  pdfjs.GlobalWorkerOptions.workerSrc = worker;
  return pdfjs;
}

/** One fetch per document: StrictMode re-runs and reopened chips reuse the bytes (last 4 docs kept). */
const docCache = new Map<string, Promise<Uint8Array>>();
function docBytes(docId: string): Promise<Uint8Array> {
  const key = docUrl(docId);  // per project: the same revision id under two projects is two urls
  let p = docCache.get(key);
  if (!p) {
    p = fetch(key).then(r => {
      if (!r.ok) throw new Error(`Source page unavailable (HTTP ${r.status})`);
      return r.arrayBuffer();
    }).then(b => new Uint8Array(b));
    p.catch(() => docCache.delete(key));
    docCache.set(key, p);
    while (docCache.size > 4) docCache.delete(docCache.keys().next().value!);
  }
  return p;
}

function PageCanvas({view}: {view: PageView}) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    view.canvas.style.width = `${view.width}px`;
    view.canvas.style.height = `${view.height}px`;
    el.replaceChildren(view.canvas);
  }, [view]);
  return <div ref={host} />;
}

export function EvidenceViewer({source, onClose}: {source: EvidenceSource; onClose: () => void}) {
  const dlg = useRef<HTMLDialogElement>(null);
  const cited = useRef<HTMLDivElement>(null);
  const [pages, setPages] = useState<PageView[]>([]);
  const [error, setError] = useState<string | null>(null);
  const title = `${shortDocName(source.doc)} · p. ${source.page}${source.printed && source.printed !== String(source.page) ? ` (printed ${source.printed})` : ''}`;

  useEffect(() => {
    const d = dlg.current;
    if (d && !d.open) d.showModal();
  }, []);

  useEffect(() => {
    if (!source.docId) return;
    let cancelled = false;
    let destroy: (() => void) | undefined;
    (async () => {
      const pdfjs = await loadPdfjs();
      const bytes = await docBytes(source.docId!);
      if (cancelled) return;
      const task = pdfjs.getDocument({data: bytes.slice(0), disableRange: true, disableStream: true});
      destroy = () => void task.destroy();
      const pdf = await task.promise;
      const target = Math.min(Math.max(source.page, 1), pdf.numPages);
      const nums = [target - 1, target, target + 1].filter(n => n >= 1 && n <= pdf.numPages);
      const out: PageView[] = [];
      const maxW = Math.min(1100, window.innerWidth - 96);
      for (const n of nums) {
        const page = await pdf.getPage(n);
        const base = page.getViewport({scale: 1}); // honours the page's /Rotate (landscape stays landscape)
        const vp = page.getViewport({scale: maxW / base.width});
        const dpr = window.devicePixelRatio || 1;
        const canvas = document.createElement('canvas');
        canvas.width = Math.floor(vp.width * dpr);
        canvas.height = Math.floor(vp.height * dpr);
        await page.render({canvas, viewport: vp, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined}).promise;
        if (cancelled) return;
        out.push({n, width: vp.width, height: vp.height, canvas});
        if (n === target) setPages([...out]); // show the cited page as soon as it is ready
      }
      if (!cancelled) setPages(out);
    })().catch(e => !cancelled && setError(String(e?.message ?? e)));
    return () => {
      cancelled = true;
      destroy?.();
    };
  }, [source.docId, source.page]);

  const target = pages.find(p => p.n === source.page) ?? pages.find(p => p.n === Math.max(1, source.page));
  useEffect(() => {
    cited.current?.scrollIntoView({block: 'center'});
  }, [target, pages.length]);

  const box: Rect | null = target ? bboxToViewport(source.bbox, target) : null;

  return (
    <dialog
      ref={dlg}
      className="hy-viewer"
      aria-labelledby="hy-viewer-title"
      onClose={onClose}
      onClick={e => e.target === dlg.current && dlg.current?.close()}>
      <div className="hy-viewer__head">
        <h2 id="hy-viewer-title" className="hy-viewer__title">{title}</h2>
        {source.cell ? <span className="hy-viewer__cell">{source.cell}</span> : null}
        {target && !box ? <span className="hy-viewer__note" role="note">whole page cited</span> : null}
        {source.docId ? (
          <a className="hy-viewer__open" href={pageUrl(source.docId, source.page)} target="_blank" rel="noopener noreferrer"
            title="Open this PDF in a new window at the cited page"
            onClick={e => { e.preventDefault(); openPdfWindow(source.docId!, source.page); }}>
            <span aria-hidden="true">↗</span> <span className="hy-viewer__open-label">Open in new window</span>
          </a>
        ) : null}
        <button type="button" className="hy-viewer__close" aria-label="Close source viewer" onClick={() => dlg.current?.close()} autoFocus>
          ✕
        </button>
      </div>
      <div className="hy-viewer__body" aria-busy={!target && !error}>
        {!source.docId ? <p>Source document not available.</p> : null}
        {error ? <p role="alert">Could not open the source PDF: {error}</p> : null}
        {source.docId && !error && !target ? <p>Loading p. {source.page}…</p> : null}
        {pages.map(p => (
          <div
            key={p.n}
            ref={p === target ? cited : undefined}
            className="hy-viewer__page"
            data-cited={p === target ? 'true' : undefined}
            data-page-level={p === target && !box ? 'true' : undefined}
            style={{width: p.width, height: p.height}}
            aria-label={`Page ${p.n}${p === target ? ' (cited)' : ''}`}>
            <PageCanvas view={p} />
            {p === target && box ? (
              <div className="hy-viewer__box" data-testid="evidence-box" style={{left: box.left, top: box.top, width: box.width, height: box.height}} />
            ) : null}
          </div>
        ))}
      </div>
    </dialog>
  );
}

export {formatSource};

/** Open a cited workbook cell's picture in a separate browser window (falls back to a tab if popups are blocked). */
export function openCellWindow(ref: string) {
  const url = cellImageUrl(ref);
  // Same as openPdfWindow: no 'noopener' feature, so a blocked popup is detected.
  const w = window.open(url, `saarthi-cell-${ref.replace(/[^A-Za-z0-9]/g, '_')}`, 'popup=yes,width=1240,height=720');
  if (w) w.opener = null;
  else window.open(url, '_blank', 'noopener');
}

/**
 * Spec 14 G2 (AC14.17): a BOQ citation opens DSH office-kit's picture of the cited Sheet!range from the consultant
 * workbook, with the cited cell outlined. The picture is display only; every number still comes from the BOQ tools.
 */
export function CellViewer({cellRef, onClose}: {cellRef: string; onClose: () => void}) {
  const dlg = useRef<HTMLDialogElement>(null);
  const [cell, setCell] = useState<BoqCell | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const d = dlg.current;
    if (d && !d.open) d.showModal();
  }, []);
  useEffect(() => {
    let on = true;
    void loadCell(cellRef).then(c => { if (!on) return; if ('error' in c) setError(c.error); else setCell(c); });
    return () => { on = false; };
  }, [cellRef]);
  return (
    <dialog ref={dlg} className="hy-viewer hy-cellview" aria-labelledby="hy-cellview-title" onClose={onClose} onClick={e => e.target === dlg.current && dlg.current?.close()}>
      <div className="hy-viewer__head">
        <h2 id="hy-cellview-title" className="hy-viewer__title">{refLabel(cellRef)}</h2>
        {cell ? <span className="hy-viewer__cell">{cell.sheet}!{cell.range}</span> : null}
        <a className="hy-viewer__open" href={cellImageUrl(cellRef)} target="_blank" rel="noopener noreferrer"
          title="Open this cell picture in a new window" onClick={e => { e.preventDefault(); openCellWindow(cellRef); }}>
          <span aria-hidden="true">↗</span> <span className="hy-viewer__open-label">Open in new window</span>
        </a>
        <button type="button" className="hy-viewer__close" aria-label="Close cell viewer" onClick={() => dlg.current?.close()} autoFocus>✕</button>
      </div>
      <div className="hy-viewer__body" aria-busy={!cell && !error}>
        {error ? <p role="alert">Could not render the cell: {error}</p> : null}
        {!cell && !error ? <p>Rendering {refLabel(cellRef)} with LibreOffice…</p> : null}
        {cell ? (
          <>
            <figure className="hy-cellview__fig" aria-label={`${refLabel(cellRef)} in ${cell.sheet}!${cell.range} (cited cell outlined)`}>
              <img src={cell.image} alt={`${cell.sheet} ${cell.range}`} width={cell.width} height={cell.height} />
              <span className="hy-cellview__box" style={outlineBox(cell)} />
            </figure>
            <p className="hy-cellview__note">Saved values of the consultant workbook, drawn by {cell.engine}. The BOQ tab quotes the same saved values.</p>
          </>
        ) : null}
      </div>
    </dialog>
  );
}
