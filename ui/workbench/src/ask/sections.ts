import type {AnswerPart} from './answerRegistry';
import {shortDoc} from './followUps.ts';

/**
 * Spec 01 AC1.12: Gemini-style answer. A one-line direct answer, then titled sections, each with tags
 * (check id, severity, clause, document) and its own parts. Built from the parts only; nothing invented.
 */
export type Tag = {kind: 'check' | 'severity' | 'clause' | 'doc' | 'state'; label: string};
export type Section = {heading: string; tags: Tag[]; parts: AnswerPart[]};
export type Shaped = {lead: string | null; sections: Section[]};

const HEADING: Record<AnswerPart['kind'], string> = {
  FindingCards: 'Checks', FindingList: 'Checks', ValueCompare: 'Values that disagree', ClauseQuote: 'What the standard says',
  ClauseCompare: 'Edition comparison', EvidenceCard: 'From the reports', ObservationDraft: 'Draft observation', PriorityList: 'Review order',
};

function tagsFor(p: AnswerPart): Tag[] {
  const t: Tag[] = [];
  const push = (x: Tag) => { if (!t.some(y => y.kind === x.kind && y.label === x.label)) t.push(x); };
  if (p.kind === 'FindingCards') p.items.slice(0, 4).forEach(i => push({kind: 'check', label: i.id}));
  if (p.kind === 'FindingList') p.items.slice(0, 4).forEach(i => { push({kind: 'check', label: i.id}); push({kind: 'severity', label: i.severity}); });
  if (p.kind === 'ObservationDraft') push({kind: 'severity', label: p.severity});
  if (p.kind === 'ClauseQuote') push({kind: 'clause', label: p.clause});
  // Document tags only where the part itself is not just its sources (avoids repeating the chips).
  if (p.kind === 'EvidenceCard' && !p.text) return t;
  for (const s of p.sources ?? []) {
    if (s.cell && /^cl\./.test(s.cell)) push({kind: 'clause', label: `${s.doc} ${s.cell}`});
    else push({kind: 'doc', label: shortDoc(s.doc)});
    if (t.length >= 6) break;
  }
  return t.slice(0, 6);
}

export function shapeAnswer(parts: readonly AnswerPart[]): Shaped {
  const rest = [...parts];
  let lead: string | null = null;
  // The model's first sentence is the direct answer when it is sourced text.
  const i = rest.findIndex(p => p.kind === 'EvidenceCard');
  if (i >= 0) {
    const p = rest[i] as Extract<AnswerPart, {kind: 'EvidenceCard'}>;
    lead = p.text;
    if (!p.sources?.length) rest.splice(i, 1); // an unsourced lead keeps its Unverified mark below via the lead line itself
    else rest.splice(i, 1, {...p, text: ''});
  }
  const sections: Section[] = [];
  for (const p of rest) {
    if (p.kind === 'EvidenceCard' && !p.text && !(p.sources?.length)) continue;
    const heading = HEADING[p.kind] ?? 'Details';
    const last = sections[sections.length - 1];
    if (last && last.heading === heading) { last.parts.push(p); last.tags = mergeTags(last.tags, tagsFor(p)); continue; }
    sections.push({heading, tags: tagsFor(p), parts: [p]});
  }
  return {lead, sections};
}

function mergeTags(a: Tag[], b: Tag[]): Tag[] {
  const out = [...a];
  for (const x of b) if (!out.some(y => y.kind === x.kind && y.label === x.label)) out.push(x);
  return out.slice(0, 8);
}
