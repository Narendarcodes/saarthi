/**
 * Spec 15 (Ask Saarthi, Gemini-style): pure, JSX-free logic behind the expanded Ask view.
 * Node-testable (tests/spec15.test.ts). UI wiring lives in AskSidebar.tsx.
 * Nothing here invents content: every string is built from answer parts, sources or the current screen.
 */
import type {AnswerPart} from './answerRegistry';
import {shapeAnswer, type Tag} from './sections.ts';
import {shortDoc} from './followUps.ts';

type Src = {doc: string; page?: number | null; cell?: string | null; docId?: string | null};
type KV = {getItem(k: string): string | null; setItem(k: string, v: string): void};

/* AC15.1 Expand: panel <-> full-width view, centred column max 760 px; conversation is kept (state is outside the mode). */
export const EXPANDED_MAX_PX = 760;
export type AskMode = 'panel' | 'expanded';
const MODE_KEY = 'saarthi.ask.mode';
export const readAskMode = (s: KV): AskMode => (s.getItem(MODE_KEY) === 'expanded' ? 'expanded' : 'panel');
export const writeAskMode = (s: KV, m: AskMode) => s.setItem(MODE_KEY, m);
export const toggleAskMode = (m: AskMode): AskMode => (m === 'panel' ? 'expanded' : 'panel');

/* AC15.2 Empty state: greeting, context line, 4 suggestion cards from the current screen's open checks. */
export type OpenCheck = {id: string; title?: string; state?: string};
export const greeting = (displayName?: string | null) => `Hello, ${(displayName ?? '').trim() || 'there'}`;
export const contextLine = (screen: string, project?: string | null) =>
  `You are on ${screen}${project ? ` for ${project}` : ''}. Answers cite the report page or IRC clause.`;
const OPEN = /^(fail|failed|mismatch|review|needs_review|not_evaluated)$/i;
export function suggestionCards(screen: string, checks: readonly OpenCheck[] = []): string[] {
  const open = checks.filter(c => OPEN.test(c.state ?? 'FAIL'));
  const out: string[] = [];
  const add = (q: string) => { if (!out.includes(q) && out.length < 4) out.push(q); };
  if (open[0]) add(`Why did ${open[0].id} fail?`);
  if (open[0]) add(`Which IRC clause covers ${open[0].id}?`);
  if (open[1]) add(`Draft an observation for ${open[1].id}`);
  if (open.length > 1) add(`What should I review first on ${screen}?`);
  for (const q of ['Why did the checks fail?', 'Which numbers differ between traffic and pavement?', 'What should I review first?', `Summarise ${screen}`]) add(q);
  return out;
}

/* AC15.3 Composer: Enter sends, Shift+Enter newline, grows to 8 lines, send <-> stop. */
export const COMPOSER_MAX_ROWS = 8;
export function composerKey(e: {key: string; shiftKey?: boolean; isComposing?: boolean}): 'send' | 'newline' | null {
  if (e.key !== 'Enter' || e.isComposing) return null;
  return e.shiftKey ? 'newline' : 'send';
}
export const composerRows = (text: string) => Math.min(COMPOSER_MAX_ROWS, Math.max(1, text.split('\n').length));
export const sendButton = (pending: boolean): {label: 'Stop' | 'Send'; icon: 'stop' | 'send'} => (pending ? {label: 'Stop', icon: 'stop'} : {label: 'Send', icon: 'send'});

/* AC15.4 Turns: user = right rounded bubble; Saarthi = full width, no bubble, small avatar. */
export const turnLayout = (who: 'user' | 'saarthi') =>
  who === 'user' ? {align: 'end', bubble: true, avatar: false} as const : {align: 'stretch', bubble: false, avatar: true} as const;

/* AC15.5 Tag pills: check -> Evaluation Centre filter, clause -> KB, doc -> source page; severity coloured. */
export function tagHref(t: Tag, projectId: string, docPage?: (doc: string) => string | null): string | null {
  const p = `#/p/${encodeURIComponent(projectId)}`;
  if (t.kind === 'check') return `${p}/evaluation-centre?check=${encodeURIComponent(t.label)}`;
  if (t.kind === 'clause') return `${p}/knowledge-base?q=${encodeURIComponent(t.label)}`;
  if (t.kind === 'doc') return docPage?.(t.label) ?? null;
  return null;
}
const SEV_TONE: Record<string, string> = {critical: 'danger', high: 'danger', major: 'warning', medium: 'warning', minor: 'info', low: 'info'};
export const severityTone = (label: string) => SEV_TONE[label.toLowerCase()] ?? 'neutral';
/** Streaming reveal: split text into word chunks so the lead appears progressively; joining gives the text back. */
export const streamChunks = (text: string, size = 3): string[] => {
  const w = text.split(/(\s+)/);
  const out: string[] = [];
  for (let i = 0; i < w.length; i += size * 2) out.push(w.slice(i, i + size * 2).join(''));
  return out.filter(Boolean);
};

/* AC15.6 Citations: one number per distinct source across the answer; chips per section; Sources footer. */
export type Cite = {n: number; doc: string; page: number | null; docId: string | null; resolved: boolean; label: string};
export function numberSources(parts: readonly AnswerPart[], resolve: (s: Src) => string | null): {cites: Cite[]; bySection: number[][]} {
  const cites: Cite[] = [];
  const key = (s: Src) => `${s.doc}|${s.page ?? ''}`;
  const index = new Map<string, number>();
  const cite = (s: Src) => {
    const k = key(s);
    if (!index.has(k)) {
      const docId = s.docId ?? resolve(s);
      const resolved = !!docId;
      cites.push({n: cites.length + 1, doc: s.doc, page: typeof s.page === 'number' ? s.page : null, docId: docId ?? null, resolved,
        label: resolved ? `${shortDoc(s.doc)}${typeof s.page === 'number' ? ` p.${s.page}` : ''}` : 'Source not in library'});
      index.set(k, cites.length);
    }
    return index.get(k)!;
  };
  const {sections} = shapeAnswer(parts);
  const bySection = sections.map(sec => {
    const ns: number[] = [];
    for (const p of sec.parts) for (const s of (p.sources ?? []) as Src[]) { const n = cite(s); if (!ns.includes(n)) ns.push(n); }
    return ns;
  });
  return {cites, bySection};
}
export const inlineMarkers = (ns: readonly number[]) => ns.map(n => `[${n}]`).join('');

/* AC15.7 "How I got this": tools and model or deterministic router; collapsed by default. */
export function howIGotThis(t: {model?: string | null; viaTools?: boolean; calls?: {name: string; sourced: number}[]; tool?: string}): {open: false; lines: string[]} {
  const via = t.viaTools || !t.model ? 'Deterministic router (no language model)' : `Model: ${t.model}`;
  const calls = t.calls?.length ? t.calls : t.tool ? t.tool.split(' + ').filter(Boolean).map(name => ({name, sourced: NaN})) : [];
  return {open: false, lines: [via, ...calls.map(c => `Tool ${c.name}${Number.isFinite(c.sourced) ? ` · ${c.sourced} source${c.sourced === 1 ? '' : 's'}` : ''}`)]};
}

/* AC15.8 Action row: copy (with sources), regenerate, thumbs (logged), Add to letter on observation drafts. */
export function copyText(parts: readonly AnswerPart[], cites: readonly Cite[]): string {
  const {lead, sections} = shapeAnswer(parts);
  const lines: string[] = [];
  if (lead) lines.push(lead);
  for (const s of sections) lines.push(`\n${s.heading}`);
  if (cites.length) lines.push('\nSources', ...cites.map(c => `[${c.n}] ${c.label === 'Source not in library' ? `${c.doc} (not in library)` : c.label}`));
  return lines.join('\n').trim();
}
export type Feedback = {question: string; vote: 'up' | 'down'; model: string | null; at: string};
export const feedbackPayload = (question: string, vote: 'up' | 'down', model: string | null, now = new Date()): Feedback =>
  ({question: question.trim(), vote, model, at: now.toISOString()});
/* AC15.8 Add to letter: the Ask answer hands one sourced observation draft to the letter screen through localStorage. */
export const LETTER_PENDING_KEY = 'saarthi.letter.pending';
export type PendingDraft = {severity: string; text: string; sources: {doc: string; page: number; printed?: string | null; docId?: string | null}[]};
export function readPendingDraft(s: KV | undefined | null): PendingDraft | null {
  let v: unknown;
  try { v = JSON.parse(s?.getItem(LETTER_PENDING_KEY) ?? 'null'); } catch { return null; }
  if (!v || typeof v !== 'object') return null;
  const d = v as Record<string, unknown>;
  const sources = Array.isArray(d.sources) ? d.sources.filter((x): x is PendingDraft['sources'][number] =>
    !!x && typeof x === 'object' && typeof (x as {doc?: unknown}).doc === 'string' && Number.isInteger((x as {page?: unknown}).page)) : [];
  if (d.kind !== 'ObservationDraft' || typeof d.text !== 'string' || !d.text.trim() || !sources.length) return null;
  return {severity: typeof d.severity === 'string' ? d.severity : 'Advisory', text: d.text.trim(), sources};
}
export const clearPendingDraft = (s: {removeItem(k: string): void} | undefined | null) => { s?.removeItem(LETTER_PENDING_KEY); };
export const canAddToLetter = (parts: readonly AnswerPart[]) => parts.some(p => p.kind === 'ObservationDraft' && (p.sources?.length ?? 0) > 0);

/* AC15.10 Chat history per project: new chat, list titled by first question, persisted. */
export type Thread<T = unknown> = {id: string; title: string; updated: number; turns: T[]};
const threadsKey = (projectId: string) => `saarthi.ask.threads.${projectId}`;
export const threadTitle = (firstQuestion?: string) => {
  const q = (firstQuestion ?? '').trim().replace(/\s+/g, ' ');
  return q ? (q.length > 60 ? `${q.slice(0, 59).trimEnd()}…` : q) : 'New chat';
};
export function readThreads<T>(s: KV, projectId: string): Thread<T>[] {
  try {
    const v = JSON.parse(s.getItem(threadsKey(projectId)) ?? '[]');
    return Array.isArray(v) ? (v as Thread<T>[]).sort((a, b) => b.updated - a.updated) : [];
  } catch { return []; }
}
export function saveThread<T extends {question?: string}>(s: KV, projectId: string, th: Thread<T>, now = Date.now(), cap = 30): Thread<T>[] {
  const next = {...th, title: threadTitle(th.turns[0]?.question), updated: now};
  const all = [next, ...readThreads<T>(s, projectId).filter(x => x.id !== th.id)].filter(x => x.turns.length).slice(0, cap);
  s.setItem(threadsKey(projectId), JSON.stringify(all));
  return all;
}
export const newThread = <T>(now = Date.now()): Thread<T> => ({id: `t${now.toString(36)}`, title: 'New chat', updated: now, turns: []});

/* AC15.11 Honesty: offline banner text; AC15.12 no Ask on Model Hub. */
export const offlineBanner = (bridgeUp: boolean) => (bridgeUp ? null : 'Assistant is offline. Answers need the review engine; nothing will be guessed.');
export const askAllowedOn = (screen: string) => !/model[- ]?hub/i.test(screen);

/**
 * Mascot action for the latest Ask turn (owner 13 Dec 2026: "different actions while generating").
 * reading = the question is being read (no tool yet); searching = a dpr_* tool is running;
 * thinking = tool results are being read / the answer is being composed; writing = the lead is streaming;
 * replying = one wave when the answer has landed; idle otherwise.
 */
export type MascotAction = 'idle' | 'reading' | 'searching' | 'thinking' | 'writing' | 'replying';
export function mascotAction(t: {pending?: boolean; steps?: {key: string; done: boolean}[]}, streaming = false, waving = false): MascotAction {
  if (t.pending) {
    const steps = t.steps ?? [];
    const open = [...steps].reverse().find(s => !s.done);
    if (open?.key.startsWith('tool-')) return 'searching';
    return steps.some(s => s.key.startsWith('tool-')) ? 'thinking' : 'reading';
  }
  if (streaming) return 'writing';
  return waving ? 'replying' : 'idle';
}
