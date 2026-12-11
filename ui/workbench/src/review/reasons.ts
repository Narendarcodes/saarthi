/**
 * Spec 10 (W3.7) T10.1 + T10.5: row decisions and dismissal reason codes. Pure, Node-testable, no React.
 * Reason codes ride inside the existing free-text note as a leading tag, e.g. "[RC:EXTRACTION_ERROR] p. 154 read 0.017",
 * so the append-only review log needs no schema change. Old notes without a tag render unchanged.
 */
import type {DecisionId, LogEntry} from './decisions.ts';

export type ReasonCode = 'NOT_APPLICABLE' | 'VALUE_ELSEWHERE' | 'EXTRACTION_ERROR' | 'RULE_OUTDATED' | 'DUPLICATE' | 'OTHER';

export const REASONS: {code: ReasonCode; label: string; decision: DecisionId}[] = [
  {code: 'NOT_APPLICABLE', label: "Clause doesn't apply to this stretch", decision: 'not_applicable'},
  {code: 'VALUE_ELSEWHERE', label: 'Correct value is given elsewhere in the DPR', decision: 'disagree'},
  {code: 'EXTRACTION_ERROR', label: 'Saarthi read the value wrong', decision: 'disagree'},
  {code: 'RULE_OUTDATED', label: 'Rule or edition is wrong', decision: 'disagree'},
  {code: 'DUPLICATE', label: 'Same as another observation', decision: 'not_applicable'},
  {code: 'OTHER', label: 'Other (note required)', decision: 'disagree'},
];

export type RowAction = 'confirm' | 'correction' | 'dismiss';
export const ROW_ACTIONS: {id: RowAction; label: string}[] = [
  {id: 'confirm', label: 'Confirm'},
  {id: 'correction', label: 'Needs correction'},
  {id: 'dismiss', label: 'Dismiss'},
];

const TAG = /^\[RC:([A-Z_]+)\]\s*/;
export const reasonOf = (code: string | null | undefined) => REASONS.find(r => r.code === code) ?? null;

/** Validate a row action; returns an error message or null. */
export function validateRow(action: RowAction, code: ReasonCode | null, note: string): string | null {
  if (action !== 'dismiss') return null;
  if (!reasonOf(code)) return 'Pick a reason to dismiss.';
  if (code === 'OTHER' && note.trim().length < 5) return 'Say why in at least 5 characters.';
  return null;
}

/** Row action -> the server decision and the note to store. Call validateRow first. */
export function rowDecision(action: RowAction, code: ReasonCode | null, note: string): {decision: DecisionId; note: string} {
  const text = note.trim();
  if (action === 'confirm') return {decision: 'accept_observation', note: text};
  if (action === 'correction') return {decision: 'needs_site_verification', note: text};
  const r = reasonOf(code)!;
  return {decision: r.decision, note: `[RC:${r.code}]${text ? ` ${text}` : ''}`};
}

/** A stored note -> its reason (when tagged) and the officer's own words. Unknown tags stay as text. */
export function parseNote(note: string | null | undefined): {code: ReasonCode | null; label: string | null; text: string} {
  const s = note ?? '';
  const m = TAG.exec(s);
  const r = m ? reasonOf(m[1]) : null;
  return r ? {code: r.code, label: r.label, text: s.slice(m![0].length)} : {code: null, label: null, text: s};
}

/** A note as people read it: "Saarthi read the value wrong: p. 154 read 0.017". */
export function readableNote(note: string | null | undefined): string {
  const p = parseNote(note);
  return p.label ? (p.text ? `${p.label}: ${p.text}` : p.label) : p.text;
}

/** T10.5: dismissed register rows by reason; a row counts once, from its first finding's latest decision. */
export function dismissedCounts(log: Map<string, LogEntry[]>, rows: string[][]): Map<ReasonCode, number> {
  const out = new Map<ReasonCode, number>();
  for (const ids of rows) {
    const last = (log.get(ids[0]) ?? []).filter(e => e.corrected_value?.decision !== 'unlock').at(-1);
    const code = last && last.action === 'reject' ? parseNote(last.reason).code : null;
    if (code) out.set(code, (out.get(code) ?? 0) + 1);
  }
  return out;
}

const SHORT: Record<ReasonCode, string> = {NOT_APPLICABLE: 'not applicable', VALUE_ELSEWHERE: 'value elsewhere',
  EXTRACTION_ERROR: 'extraction error', RULE_OUTDATED: 'rule outdated', DUPLICATE: 'duplicate', OTHER: 'other'};

/** "3 dismissed: 2 extraction error, 1 duplicate", or null when nothing is dismissed. */
export function dismissedSummary(counts: Map<ReasonCode, number>): string | null {
  const parts = [...counts].sort((a, b) => b[1] - a[1]).map(([c, n]) => `${n} ${SHORT[c]}`);
  const total = [...counts.values()].reduce((a, b) => a + b, 0);
  return total ? `${total} dismissed: ${parts.join(', ')}` : null;
}
