/**
 * Evidence bbox -> pdf.js viewport pixels (pure; tested with plain Node).
 *
 * Stored bboxes (core.engineering_facts.bbox) are normalised 0..1, TOP-LEFT origin, y down, in the page's
 * DISPLAYED space (its /Rotate already applied): the same space as a pdf.js viewport, so they scale directly.
 * A bbox in PDF points can be given too: top-left origin in the UNROTATED page (width x height pt, e.g. a
 * landscape Traffic report page 841.68 x 595.44); it is normalised, then turned by the page rotation.
 */
export type BBox = readonly [number, number, number, number];
export type ViewportSize = {width: number; height: number};
export type PointsSource = {units: 'pt'; pageWidth: number; pageHeight: number; rotation?: number};
export type Rect = {left: number; top: number; width: number; height: number};

const clamp = (v: number) => Math.min(1, Math.max(0, v));

/** Normalised (unrotated, top-left) box turned clockwise by rotation (0/90/180/270), still normalised. */
export function rotateNorm(b: BBox, rotation = 0): BBox {
  const [x0, y0, x1, y1] = b;
  switch (((rotation % 360) + 360) % 360) {
    case 90: return [1 - y1, x0, 1 - y0, x1];
    case 180: return [1 - x1, 1 - y1, 1 - x0, 1 - y0];
    case 270: return [y0, 1 - x1, y1, 1 - x0];
    default: return b;
  }
}

/** Pixel rect over a viewport; null for a missing or degenerate bbox (caller falls back to a page-level highlight). */
export function bboxToViewport(bbox: readonly number[] | null | undefined, vp: ViewportSize, src?: PointsSource): Rect | null {
  if (!bbox || bbox.length !== 4 || bbox.some(v => typeof v !== 'number' || !Number.isFinite(v))) return null;
  let n: BBox = [Math.min(bbox[0], bbox[2]), Math.min(bbox[1], bbox[3]), Math.max(bbox[0], bbox[2]), Math.max(bbox[1], bbox[3])];
  if (src?.units === 'pt') {
    if (!(src.pageWidth > 0 && src.pageHeight > 0)) return null;
    n = rotateNorm([n[0] / src.pageWidth, n[1] / src.pageHeight, n[2] / src.pageWidth, n[3] / src.pageHeight], src.rotation);
  }
  const [x0, y0, x1, y1] = n.map(clamp);
  if (x1 <= x0 || y1 <= y0) return null;
  return {left: x0 * vp.width, top: y0 * vp.height, width: (x1 - x0) * vp.width, height: (y1 - y0) * vp.height};
}
