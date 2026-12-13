/**
 * W5 Observation register (wireframes/doc.md W5). Pure model, Node-testable, no React.
 *
 *  - Rows come from observations() (projectHome.ts): one per Failed / Needs-review engine check, the LCV + Bus VDF swap
 *    merged into one row. Nothing is typed in.
 *  - "Where": primary evidence (first cited page) + secondary (first page in a different document, else another page).
 *  - Proposed severity is IRC-based where an IRC document governs the value; otherwise it says "no IRC clause cited".
 *    RFP penalty families are deliberately NOT cited (owner decision still open).
 *  - Lifecycle: only Draft is backed by data. Issued / Replied / Closed exist only after the letter (W6) and the
 *    consultant's reply, so they are empty-state placeholders, never fake rows.
 *  - R1 re-check: no R1 exists, every row says "Awaiting R1".
 *  - A row citing a bare TCS id while lettered ids of that family exist (TCS-13 vs 13A / 13B) is flagged "Owner?" until the owner decides it.
 */
import type {Check} from './areas.ts';
import {observations, type Observation} from './projectHome.ts';
import {currentState, decisionLabel, type LogEntry} from './decisions.ts';

export type Severity = 'Critical' | 'Major' | 'Minor' | 'Advisory';
export type Lifecycle = 'Draft' | 'Issued' | 'Replied' | 'Closed';
export const LIFECYCLE: {id: Lifecycle; backed: boolean; empty: string}[] = [
  {id: 'Draft', backed: true, empty: 'No draft observations: no check failed or needs review.'},
  {id: 'Issued', backed: false, empty: 'Nothing issued yet. Observations are issued with the letter.'},
  {id: 'Replied', backed: false, empty: "Placeholder: filled when the consultant's compliance reply arrives."},
  {id: 'Closed', backed: false, empty: 'Filled when observations close after R1.'},
];
export const R1_PLACEHOLDER = 'Awaiting R1';
export const EXPORT_NOTE = 'Machine-generated, pending officer review';

export type Where = {doc: string; page: number};
export type RegisterRow = {
  no: number;
  id: string;
  ruleIds: string[];
  findingIds: string[];
  title: string;
  where: {primary: Where | null; secondary: Where | null};
  severity: Severity;
  severityBasis: string;
  status: Lifecycle;
  decision: string;
  ownerQuestion: string | null;
  r1: string;
};

const SEVERITY_RULES: {test: RegExp; severity: Severity; basis: string}[] = [
  {test: /^T2P-01$/, severity: 'Critical', basis: 'IRC:37-2018: VDF sets the design traffic (msa), which sets pavement thickness'},
  {test: /^T2P-0[2-9]$/, severity: 'Major', basis: 'IRC:37-2018 / IRC:108-2015: design traffic must come from the adopted counts'},
  {test: /^XDOC-01$/, severity: 'Major', basis: 'Structure scope differs between volumes; no IRC clause cited'},
  {test: /^XDOC-02$/, severity: 'Minor', basis: 'Summary count does not match its rows; no IRC clause cited'},
  {test: /^TCS-/, severity: 'Minor', basis: 'Schedule B and TCS schedule chainages disagree; no IRC clause cited'},
];

/** Rule id -> the rule card's severity_on_fail, from the engine catalogue (audit 13 Dec 2026). */
export type CardSeverities = Map<string, string>;
export const cardSeverities = (rules: {id: string; severity_on_fail?: string | null}[] | null | undefined): CardSeverities =>
  new Map((rules ?? []).filter(r => r.severity_on_fail).map(r => [r.id.toUpperCase(), String(r.severity_on_fail)]));

/**
 * Proposed severity: the reviewed table above first; a rule it does not list (a new card such as XDOC-SCH-01) takes
 * the severity its own card states (severity_on_fail, first word Critical / Major / Minor / Advisory), so a rule added
 * to the engine needs no UI edit. Neither -> Advisory, officer to set.
 */
export function proposedSeverity(ruleId: string, cards?: CardSeverities | null): {severity: Severity; basis: string} {
  const id = ruleId.toUpperCase();
  const hit = SEVERITY_RULES.find(r => r.test.test(id));
  if (hit) return {severity: hit.severity, basis: hit.basis};
  const card = cards?.get(id);
  const m = card ? /^\s*(Critical|Major|Minor|Advisory)\b\s*(?:\((.*)\))?/i.exec(card) : null;
  if (m) return {severity: (m[1][0].toUpperCase() + m[1].slice(1).toLowerCase()) as Severity, basis: `Rule card: ${m[2]?.trim() || card!.trim()}`};
  return {severity: 'Advisory', basis: 'No severity rule for this check; officer to set'};
}

const clean = (doc: string) => doc.replace(/\s+\(R\d+\)$/, '');

export function whereOf(o: Observation): RegisterRow['where'] {
  const all = o.checks.flatMap(c => c.values.map(v => ({doc: clean(v.source.doc), page: v.source.page}))).filter(w => w.doc);
  const primary = all[0] ?? null;
  const secondary = primary ? (all.find(w => w.doc !== primary.doc) ?? all.find(w => w.page !== primary.page) ?? null) : null;
  return {primary, secondary};
}

/** TCS ids a check cites, from its values ({"tcs_id": ...}) and its message. */
const tcsIds = (c: Check): string[] => {
  const out = new Set<string>();
  for (const m of c.message.matchAll(/\bTCS-\d+[A-Z]?(?![A-Z0-9])/g)) out.add(m[0]);
  for (const v of c.values) for (const m of v.value.matchAll(/"tcs_id":\s*"(TCS-\d+[A-Z]?)"/g)) out.add(m[1]);
  return [...out];
};

/**
 * Owner question (data-driven; was a typed "TCS-13" before 13 Dec 2026): a check cites a bare TCS id (no letter
 * suffix) while the checks also cite lettered ids of that family (TCS-13 vs TCS-13A / TCS-13B), so which one is meant
 * is for the owner to decide. Null when no cited id is ambiguous.
 */
export function bareTcsQuestion(c: Check, all: Check[]): string | null {
  const known = new Set(all.flatMap(tcsIds));
  for (const id of tcsIds(c)) {
    if (/[A-Z]$/.test(id)) continue;
    const variants = [...known].filter(k => k.length === id.length + 1 && k.startsWith(id) && /[A-Z]$/.test(k)).sort();
    if (variants.length) return `Owner? The Schedule cites "${id}", which is not in the TCS schedule (${variants.map(v => v.slice(id.length - id.replace(/^TCS-/, '').length)).join(' / ')} are)`;
  }
  return null;
}

/** Kept for callers of the old name: true when the check cites an ambiguous bare TCS id. */
export function isTcs13Label(c: Check, all: Check[] = [c]): boolean {
  return bareTcsQuestion(c, all) !== null;
}

/** Officer decision for a row: one label when every merged check agrees, "Mixed" otherwise; null log = offline. */
export function rowDecision(o: Observation, log: Map<string, LogEntry[]> | null): string {
  if (!log) return 'Log offline';
  const labels = [...new Set(o.checks.map(c => decisionLabel(currentState(log.get(c.key)).decision)))];
  return labels.length === 1 ? labels[0] : 'Mixed';
}

export function buildRegister(checks: Check[], log: Map<string, LogEntry[]> | null, cards?: CardSeverities | null): RegisterRow[] {
  const engine = checks.filter(c => !c.proposed);
  return observations(engine).map((o, i) => {
    const sev = o.checks.map(c => proposedSeverity(c.ruleId, cards));
    const order: Severity[] = ['Critical', 'Major', 'Minor', 'Advisory'];
    const top = sev.sort((a, b) => order.indexOf(a.severity) - order.indexOf(b.severity))[0];
    return {
      no: i + 1,
      id: o.id,
      ruleIds: [...new Set(o.checks.map(c => c.ruleId))],
      findingIds: o.checks.map(c => c.key),
      title: o.checks.length > 1 ? o.title : (o.checks[0].message || o.title),
      where: whereOf(o),
      severity: top.severity,
      severityBasis: top.basis,
      status: 'Draft',
      decision: rowDecision(o, log),
      ownerQuestion: o.checks.map(c => bareTcsQuestion(c, engine)).find(Boolean) ?? null,
      r1: R1_PLACEHOLDER,
    };
  });
}

export function rowsFor(rows: RegisterRow[], stage: Lifecycle): RegisterRow[] {
  return rows.filter(r => r.status === stage);
}

export const fmtWhere = (w: Where | null) => (w ? `${w.doc} · p. ${w.page}` : '—');

export const EXPORT_COLUMNS = ['No.', 'Observation', 'Checks', 'Primary source (doc · page)', 'Secondary source (doc · page)',
  'Proposed severity', 'Severity basis', 'Status', 'Officer decision', 'Owner question', 'R1 re-check', 'Note'] as const;

export function exportMatrix(rows: RegisterRow[]): string[][] {
  return rows.map(r => [String(r.no), r.title, r.ruleIds.join(', '), fmtWhere(r.where.primary), fmtWhere(r.where.secondary),
    r.severity, r.severityBasis, r.status, r.decision, r.ownerQuestion ?? '', r.r1, EXPORT_NOTE]);
}

/** Sheet rows for the XLSX export; header row index is returned for bolding. */
export function exportSheet(project: string, stage: Lifecycle, rows: RegisterRow[]): {rows: string[][]; header: number} {
  return {rows: [[`Observation register · ${project} · ${stage}`], [`${EXPORT_NOTE}. Severity is proposed; RFP penalties are not cited.`], [],
    [...EXPORT_COLUMNS], ...exportMatrix(rows)], header: 3};
}
