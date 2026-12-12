import type {AnswerPart} from './answerRegistry';
import {shortDoc} from './followUps.ts';

/**
 * Gemini-parity source chip and "All sources" sheet (owner recording 10 Dec 2026).
 * One entry per distinct document page across an answer; nothing invented, every field comes from part.sources.
 */
type Src = {doc: string; page?: number | null; printed?: string | null; cell?: string | null; docId?: string | null};
export type SheetCite = {n: number; kind: string; title: string; where: string; resolved: boolean; src: Src};

/** Short document name for chips and the sheet: "Reports__NH 753B - Pavement Design Report.pdf" -> "Pavement Design". */
export function briefDoc(doc: string): string {
  let s = (doc.split('/').pop() ?? doc).split('(')[0].trim().replace(/\.pdf$/i, '').replace(/^Reports?_+/i, '');
  s = s.replace(/_+/g, ' ').replace(/\bNH[\s-]*\d+[A-Z]?\b/gi, ' ').replace(/\b(DPR|Report|Reports|Final|Draft)\b/gi, ' ').replace(/[-\u2013\u00b7]+/g, ' ').replace(/\s+/g, ' ').trim();
  const words = s.split(' ').filter(Boolean).slice(0, 3);
  return words.length ? words.join(' ') : doc;
}

export function numberSourcesForSheet(parts: readonly AnswerPart[]): SheetCite[] {
  const out: SheetCite[] = [];
  const seen = new Set<string>();
  for (const p of parts) {
    const list = [...((p.sources ?? []) as Src[])];
    if (p.kind === 'FindingCards') for (const i of p.items) for (const v of i.values) if (v.source) list.push(v.source as Src);
    for (const s of list) {
      if (!s?.doc) continue;
      const k = `${briefDoc(s.doc)}|${s.page ?? ''}`;
      if (seen.has(k)) continue;
      seen.add(k);
      const clause = s.cell && /^cl\./.test(s.cell) ? s.cell : null;
      out.push({n: out.length + 1, kind: clause ? 'IRC code' : 'DPR report', title: briefDoc(s.doc),
        where: [clause, typeof s.page === 'number' ? `p. ${s.page}` : null].filter(Boolean).join(' · ') || 'Whole document',
        resolved: !!s.doc, src: s});
    }
  }
  return out;
}

/** "NH753B Traffic Survey + 2": first document name and how many more, as Gemini's "Wikipedia + 2". */
export function sourcePill(sources: readonly Src[] | undefined): string | null {
  const docs = [...new Set((sources ?? []).filter(s => s?.doc).map(s => shortDoc(s.doc)))];
  if (!docs.length) return null;
  return docs.length === 1 ? docs[0] : `${docs[0]} + ${docs.length - 1}`;
}
