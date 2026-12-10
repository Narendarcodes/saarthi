import type {EvidenceSource} from './source';

/** Spec 01 AC1.11: give a source without a document id the id of the registered document it names. */
export type DocRef = {id: string; filename: string};

export const normDoc = (s: string) => s.toLowerCase()
  .replace(/\.pdf$/i, '').replace(/\s*\((?:r\d+|rev[^)]*)\)\s*$/i, '').replace(/^reports__/, '')
  .replace(/[^a-z0-9]+/g, ' ').trim();

export function resolveDocId(src: EvidenceSource, docs: readonly DocRef[]): string | null {
  if (src.docId) return src.docId;
  const want = normDoc(src.doc);
  if (!want) return null;
  const exact = docs.find(d => normDoc(d.filename) === want);
  if (exact) return exact.id;
  const part = docs.filter(d => { const n = normDoc(d.filename); return n.includes(want) || want.includes(n); });
  return part.length === 1 ? part[0].id : null;
}
