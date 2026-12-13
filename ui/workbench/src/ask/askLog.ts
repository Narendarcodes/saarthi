/**
 * Spec 02 AC2.11: what one Ask turn leaves in the review log: the question, a short answer summary built from the
 * answer parts (never from free text the parts do not carry), the sources the answer cited, how it was answered
 * (model or review tools), the tools used, duration and tokens when the model reported them. Pure, Node-testable.
 * The reviewer is added by the bridge, never by the page.
 */
import type {AnswerPart} from './answerRegistry';
import {shapeAnswer} from './sections.ts';

export type AskLogSource = {doc: string; page: number | null; doc_id: string | null};
export type AskLogPayload = {question: string; answer: string | null; sources: AskLogSource[]; mode: 'model' | 'tools' | 'offline';
  model: string | null; tools: string[]; ms: number | null; tokens: number | null; error: string | null};

// Same words as the answer cards (answerRegistry.stateWord), kept here so this module stays JSX-free for Node tests.
const WORD: Record<string, string> = {FAIL: 'Failed', FAILED: 'Failed', MISMATCH: 'Failed', REVIEW: 'Needs review', NEEDS_REVIEW: 'Needs review',
  NOT_EVALUATED: "Couldn't confirm", INCONCLUSIVE: "Couldn't confirm", PASS: 'Passed', PASSED: 'Passed', MATCHED: 'Passed'};
const stateWord = (s: string) => WORD[s.toUpperCase()] ?? s;
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

function partLine(p: AnswerPart): string | null {
  switch (p.kind) {
    case 'EvidenceCard': return p.text || null;
    case 'FindingCards': {
      const by = new Map<string, number>();
      for (const i of p.items) by.set(stateWord(i.state), (by.get(stateWord(i.state)) ?? 0) + 1);
      return `${p.items.length} check${p.items.length === 1 ? '' : 's'}: ${[...by].map(([k, n]) => `${n} ${k.toLowerCase()}`).join(', ')}`;
    }
    case 'FindingList': return `${p.items.length} finding${p.items.length === 1 ? '' : 's'}: ${p.items.slice(0, 3).map(i => i.id).join(', ')}`;
    case 'ValueCompare': return `${p.label}: ${p.a.value} (${p.a.doc}) vs ${p.b.value} (${p.b.doc})`;
    case 'ClauseQuote': return `${p.clause}: “${clip(p.quote, 160)}”`;
    case 'ObservationDraft': return p.text;
    case 'PriorityList': return p.items.slice(0, 3).join('; ');
    case 'ClauseCompare': return `${p.left.edition} vs ${p.right.edition}`;
    default: return null;
  }
}

export function answerSummary(parts: readonly AnswerPart[]): string | null {
  const s = shapeAnswer(parts);
  const lines = [s.lead, ...parts.filter(p => !(p.kind === 'EvidenceCard' && p.text === s.lead)).map(partLine)].filter((x): x is string => !!x && !!x.trim());
  return lines.length ? clip(lines.slice(0, 3).join(' · '), 600) : null;
}

export function answerSources(parts: readonly AnswerPart[]): AskLogSource[] {
  const out: AskLogSource[] = [];
  const seen = new Set<string>();
  const push = (s: {doc: string; page?: number | null; docId?: string | null}) => {
    const k = `${s.doc}|${s.page ?? ''}`;
    if (!s.doc || seen.has(k)) return;
    seen.add(k);
    out.push({doc: s.doc, page: typeof s.page === 'number' ? s.page : null, doc_id: s.docId ?? null});
  };
  for (const p of parts) {
    for (const s of p.sources ?? []) push(s);
    if (p.kind === 'FindingCards') for (const i of p.items) for (const v of i.values) push(v.source);
  }
  return out.slice(0, 24);
}

export function askLogPayload(t: {question: string; parts?: readonly AnswerPart[]; error?: string; model?: string; viaTools?: boolean;
  tool?: string; calls?: {name: string}[]; ms?: number; tokens?: number | null}, bridgeUp: boolean): AskLogPayload {
  const parts = t.parts ?? [];
  const tools = t.calls?.length ? t.calls.map(c => c.name) : t.tool ? t.tool.split(' + ').filter(x => /^dpr_/.test(x)) : [];
  return {
    question: t.question.trim(),
    answer: t.error ? null : answerSummary(parts),
    sources: answerSources(parts),
    mode: !bridgeUp ? 'offline' : t.viaTools || !t.model ? 'tools' : 'model',
    model: t.viaTools ? null : t.model || null,
    tools: [...new Set(tools)],
    ms: typeof t.ms === 'number' ? Math.round(t.ms) : null,
    tokens: typeof t.tokens === 'number' ? t.tokens : null,
    error: t.error ?? null,
  };
}
