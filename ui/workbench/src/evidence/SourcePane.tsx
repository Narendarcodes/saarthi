/**
 * W4 side-by-side source pane: one cited page rendered inline with pdf.js (same loader as the evidence viewer),
 * the stored bbox outlined. The PDF comes from the dev bridge; without it the pane is a labelled placeholder.
 */
import {useEffect, useRef, useState, type ReactNode} from 'react';
import {docUrl, loadPdfjs} from './EvidenceViewer';
import {bboxToViewport} from './geometry';
import {EvidenceChip} from './EvidenceChip';
import type {EvidenceSource} from './source';

/** kind 'standard' (owner 13 Dec 2026): the clause page of the standard edition; children = clause text under the page. */
export function SourcePane({source, caption, kind, children}: {source: EvidenceSource; caption: string; kind?: 'report' | 'document' | 'standard'; children?: ReactNode}) {
  const host = useRef<HTMLDivElement>(null);
  const canvasHost = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{width: number; height: number} | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!source.docId) return;
    let cancelled = false;
    let destroy: (() => void) | undefined;
    (async () => {
      const pdfjs = await loadPdfjs();
      const task = pdfjs.getDocument({url: docUrl(source.docId!), disableRange: true, disableStream: true});
      destroy = () => void task.destroy();
      const pdf = await task.promise;
      const page = await pdf.getPage(Math.min(Math.max(source.page, 1), pdf.numPages));
      const base = page.getViewport({scale: 1});
      const w = Math.max(240, host.current?.clientWidth ?? 480);
      const vp = page.getViewport({scale: w / base.width});
      const dpr = window.devicePixelRatio || 1;
      const canvas = document.createElement('canvas');
      canvas.width = Math.floor(vp.width * dpr);
      canvas.height = Math.floor(vp.height * dpr);
      canvas.style.width = `${vp.width}px`;
      canvas.style.height = `${vp.height}px`;
      await page.render({canvas, viewport: vp, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined}).promise;
      if (cancelled) return;
      canvasHost.current?.replaceChildren(canvas);
      setSize({width: vp.width, height: vp.height});
    })().catch(e => !cancelled && setError(String(e?.message ?? e)));
    return () => {
      cancelled = true;
      destroy?.();
    };
  }, [source.docId, source.page]);

  const box = size ? bboxToViewport(source.bbox, size) : null;
  return (
    <figure className="hy-w4-pane" data-kind={kind} ref={host} aria-label={caption}>
      <figcaption>
        <span className="hy-w4-pane__cap">{caption}</span>
        <EvidenceChip source={source} />
      </figcaption>
      {!source.docId || error ? (
        <div className="hy-w4-pane__placeholder" role="note">
          <b>Source page not available</b>
          <span>{!source.docId ? (kind === 'standard' ? 'No clause page is recorded for this clause.' : 'No source document is linked.') : 'The review engine is offline. Values below are from the last export.'}</span>
        </div>
      ) : (
        <div className="hy-w4-pane__page" style={size ? {width: size.width, height: size.height} : undefined} aria-busy={!size} aria-label={`${source.doc} page ${source.page}`}>
          {!size ? <span className="hy-w4-pane__loading">Loading p. {source.page}…</span> : null}
          <div ref={canvasHost} />
          {box ? <div className="hy-w4-pane__box" style={{left: box.left, top: box.top, width: box.width, height: box.height}} /> : null}
          {size && !box ? <span className="hy-w4-pane__note">{kind === 'standard' && source.cell ? `${source.cell} on this page` : 'Whole page cited'}</span> : null}
        </div>
      )}
      {children}
    </figure>
  );
}
