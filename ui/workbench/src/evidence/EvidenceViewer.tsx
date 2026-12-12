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

export const docUrl = (docId: string) => dprUrl(`/doc/${encodeURIComponent(docId)}`);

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
  const title = `${source.doc} · p. ${source.page}${source.printed && source.printed !== String(source.page) ? ` (printed ${source.printed})` : ''}`;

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
