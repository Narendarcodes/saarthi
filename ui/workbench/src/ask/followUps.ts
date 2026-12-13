import type {AnswerPart} from './answerRegistry';

/**
 * Spec 01 AC1.10: follow-up questions written from what the latest answer actually returned
 * (check ids, IRC clauses, compared values, documents), never a fixed list.
 */
const FAILED = /^(fail|failed|mismatch|review|needs_review|needs review|not_evaluated)$/i;

export function followUpsFromParts(parts: readonly AnswerPart[], max = 3): string[] {
  const out: string[] = [];
  const add = (q: string) => { if (q && !out.includes(q) && out.length < max) out.push(q); };
  for (const p of parts) {
    if (p.kind === 'FindingCards') {
      const open = p.items.filter(i => FAILED.test(i.state));
      const first = open[0] ?? p.items[0];
      if (first) add(`Which IRC clause covers ${first.id}?`);
      if (first) add(`Draft an observation for ${first.id}`);
      const second = open[1];
      if (second) add(`Why did ${second.id} fail?`);
    } else if (p.kind === 'ValueCompare') {
      add(`Which value is right for ${shortLabel(p.label)}?`);
    } else if (p.kind === 'ClauseQuote') {
      add(`Does the DPR meet ${p.clause}?`);
    } else if (p.kind === 'FindingList' && p.items[0]) {
      add(`Explain ${p.items[0].id}`);
    } else if (p.kind === 'EvidenceCard') {
      const src = p.sources?.[0];
      const clause = src?.cell && /^cl\./.test(src.cell) ? src.cell : null;
      if (clause) add(`Quote ${src!.doc} ${clause} in full`);
      else if (src?.cell && /^[a-z]+\.[a-z0-9_.]+$/i.test(src.cell)) add(`Is ${src.cell} checked against another document?`);
      else if (src) add(`What else does ${shortDoc(src.doc)} say on page ${src.page}?`);
    }
  }
  return out;
}

const shortLabel = (s: string) => s.split('·')[0].trim();
export const shortDoc = (s: string) => s.replace(/^Reports__/, '').replace(/\s*\(R\d+\)$/, '').replace(/\.pdf$/i, '').trim();
