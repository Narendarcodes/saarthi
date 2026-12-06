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
 *  - The Schedule B row citing the bare id "TCS-13" is flagged "Owner?" until the owner decides it.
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

export function proposedSeverity(ruleId: string): {severity: Severity; basis: string} {
  const id = ruleId.toUpperCase();
  const hit = SEVERITY_RULES.find(r => r.test.test(id));
  return hit ? {severity: hit.severity, basis: hit.basis} : {severity: 'Advisory', basis: 'No severity rule for this check; officer to set'};
}

const clean = (doc: string) => doc.replace(/\s+\(R\d+\)$/, '');

export function whereOf(o: Observation): RegisterRow['where'] {
  const all = o.checks.flatMap(c => c.values.map(v => ({doc: clean(v.source.doc), page: v.source.page}))).filter(w => w.doc);
  const primary = all[0] ?? null;
  const secondary = primary ? (all.find(w => w.doc !== primary.doc) ?? all.find(w => w.page !== primary.page) ?? null) : null;
  return {primary, secondary};
}

/** The Schedule B row that cites the bare id "TCS-13" (no A/B suffix). */
export function isTcs13Label(c: Check): boolean {
  return /\bTCS-13(?![A-Z0-9])/.test(c.message) || c.values.some(v => /"tcs_id":\s*"TCS-13"/.test(v.value));
}

/** Officer decision for a row: one label when every merged check agrees, "Mixed" otherwise; null log = offline. */
export function rowDecision(o: Observation, log: Map<string, LogEntry[]> | null): string {
  if (!log) return 'Log offline';
  const labels = [...new Set(o.checks.map(c => decisionLabel(currentState(log.get(c.key)).decision)))];
  return labels.length === 1 ? labels[0] : 'Mixed';
}

export function buildRegister(checks: Check[], log: Map<string, LogEntry[]> | null): RegisterRow[] {
  const engine = checks.filter(c => !c.proposed);
  return observations(engine).map((o, i) => {
    const sev = o.checks.map(c => proposedSeverity(c.ruleId));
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
      ownerQuestion: o.checks.some(isTcs13Label) ? 'Owner? Schedule B cites "TCS-13", which is not in the TCS schedule (13A / 13B are)' : null,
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
