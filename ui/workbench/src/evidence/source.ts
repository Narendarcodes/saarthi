/** Evidence source shape and its one-line label (shared by chips, Ask answers and the Register export). */
export type EvidenceSource = {
  doc: string;
  page: number;
  /** Number printed on the page, when it differs from the physical page (reports). */
  printed?: string | null;
  /** Table/cell or region reference, e.g. "T4 r3c2". Optional. */
  cell?: string;
  /** Registered revision id (core.document_revisions.id); the viewer fetches /api/dpr/doc/<docId>. */
  docId?: string | null;
  /** Normalised 0..1 bbox, top-left origin, page rotation applied (see evidence/geometry.ts). */
  bbox?: readonly number[] | null;
  /** True for placeholder sources that only demonstrate layout. */
  isSample?: boolean;
};

export function formatSource(s: EvidenceSource): string {
  const printed = s.printed && s.printed !== String(s.page) ? ` (printed ${s.printed})` : '';
  return [s.doc, `p. ${s.page}${printed}`, s.cell].filter(Boolean).join(' · ');
}
