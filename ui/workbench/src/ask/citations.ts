/**
 * Spec 13 A1: citation contract for Ask answers (pure, Node-testable).
 * An answer is segments ({text, citation_ids}) plus citations. The adapter reads today's tool-answer
 * parts (toolAnswer.ts output, unchanged) and only re-shapes them: no text or number is written here,
 * every segment's text is copied from its part and every citation from that part's sources.
 */
import type {AnswerPart} from './answerRegistry';
import type {EvidenceSource} from '../evidence/source';

export type CitationKind = 'doc' | 'standard' | 'check' | 'observation';
export type Locator = {doc_id: string | null; page: number; bbox?: readonly number[] | null; cell?: string; chainage?: string};
export type Citation = {id: string; kind: CitationKind; title: string; locator: Locator; quote: string; revision_id: string | null;
  /** The original source, kept so Open hands EvidenceViewer exactly what a chip would. */
  source: EvidenceSource};
export type Segment = {text: string; citation_ids: string[]; part_index: number};
export type CitedAnswer = {segments: Segment[]; citations: Citation[]; unverified: boolean};

export const NOT_VERIFIED = 'Not verified against project documents.';

const STANDARD = /^(IRC|MoRTH|MORTH|IS)[:\s-]/i;
export const shortDoc = (s: string) => s.replace(/^Reports__/, '').replace(/^Technical Schedules \(PDF Files\)__/, '').replace(/\.pdf(\s*\(R\d+\))?$/i, '$1').trim();

export function citationKind(s: EvidenceSource, partKind: AnswerPart['kind']): CitationKind {
  if (STANDARD.test(s.doc)) return 'standard';
  if (partKind === 'ObservationDraft') return 'observation';
  if (partKind === 'FindingList' || partKind === 'FindingCards') return 'check';
  return 'doc';
}
export const citationKey = (s: EvidenceSource, kind: CitationKind) => `${kind}|${s.doc}|${s.page}|${s.cell ?? ''}`;

/** Text a part states, copied verbatim (used for the segment and as the popover quote). */
export function partText(p: AnswerPart): string {
  switch (p.kind) {
    case 'FindingList': return p.items.map(i => `${i.id} ${i.text}`).join('; ');
    case 'EvidenceCard': return p.text;
    case 'ClauseQuote': return p.quote;
    case 'ValueCompare': return `${p.label}: ${p.a.doc} ${p.a.value}; ${p.b.doc} ${p.b.value}`;
    case 'ObservationDraft': return p.text;
    case 'ClauseCompare': return `${p.left.edition}: ${p.left.text} / ${p.right.edition}: ${p.right.text}`;
    case 'PriorityList': return p.items.join('; ');
    case 'FindingCards': return p.items.map(i => `${i.id} ${i.title}`).join('; ');
  }
}

/** Sources a part carries; FindingCards keeps one per value row. */
export function partSources(p: AnswerPart): EvidenceSource[] {
  if (p.kind === 'FindingCards') return p.items.flatMap(i => i.values.map(v => v.source));
  return p.sources ?? [];
}

const clip = (s: string, n = 220) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export function toCitedAnswer(parts: readonly AnswerPart[]): CitedAnswer {
  const citations: Citation[] = [];
  const byKey = new Map<string, string>();
  const segments = parts.map((p, part_index) => {
    const ids: string[] = [];
    for (const s of partSources(p)) {
      const kind = citationKind(s, p.kind);
      const key = citationKey(s, kind);
      let id = byKey.get(key);
      if (!id) {
        id = `c${citations.length + 1}`;
        byKey.set(key, id);
        citations.push({id, kind, title: shortDoc(s.doc), quote: clip(p.kind === 'FindingCards' ? (p.items.find(i => i.values.some(v => v.source === s))?.title ?? partText(p)) : partText(p)),
          revision_id: s.docId ?? null, source: s,
          locator: {doc_id: s.docId ?? null, page: s.page, ...(s.bbox ? {bbox: s.bbox} : {}), ...(s.cell ? {cell: s.cell} : {})}});
      }
      if (!ids.includes(id)) ids.push(id);
    }
    return {text: partText(p), citation_ids: ids, part_index};
  });
  return {segments, citations, unverified: segments.some(s => s.text.trim() !== '' && s.citation_ids.length === 0)};
}

/** Short source label: "Main Report R1 p. 154", "IRC:37-2018 cl. 6.2". */
export function sourceLabel(c: Pick<Citation, 'kind' | 'title' | 'locator'>): string {
  if (c.kind === 'standard' && c.locator.cell && /^cl\./.test(c.locator.cell)) return `${c.title} ${c.locator.cell}`;
  return `${c.title.replace(/\s*\((R\d+)\)$/, ' $1')} p. ${c.locator.page}`;
}

/** Marker label: the first source, plus "+ N" for the rest. Empty when there is nothing to cite. */
export function markerLabel(cs: readonly Citation[]): string {
  if (!cs.length) return '';
  return cs.length === 1 ? sourceLabel(cs[0]) : `${sourceLabel(cs[0])} + ${cs.length - 1}`;
}

export const GROUPS: {kind: CitationKind; label: string}[] = [
  {kind: 'doc', label: 'Project documents'}, {kind: 'standard', label: 'Standards'}, {kind: 'check', label: 'Checks'}, {kind: 'observation', label: 'Observations'},
];
export function groupCitations(cs: readonly Citation[]): {label: string; kind: CitationKind; items: Citation[]}[] {
  return GROUPS.map(g => ({...g, items: cs.filter(c => c.kind === g.kind)})).filter(g => g.items.length > 0);
}

/** Copy reference: the full one-line reference (same fields an export uses). */
export function referenceText(c: Citation): string {
  const s = c.source;
  const printed = s.printed && s.printed !== String(s.page) ? ` (printed ${s.printed})` : '';
  return [s.doc, `p. ${s.page}${printed}`, s.cell].filter(Boolean).join(' · ');
}
