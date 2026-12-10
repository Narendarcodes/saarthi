/**
 * W6 Observation letter (wireframes/doc.md W6). Pure model, Node-testable, no React.
 *
 *  - Built ONLY from observations the officer accepted ("Accept as observation" in the sidecar decision log).
 *    An Accept the officer later unlocked counts as reopened, not accepted.
 *    A merged register row (the LCV + Bus VDF swap) goes in only when every one of its checks is accepted.
 *    Everything else (not decided, N/A, Disagree, Needs site verification, Mixed) is counted and left out.
 *  - Grouped by area: Traffic and pavement, Structures, Schedule B chainage, then Cross-sections / Other.
 *  - Each item keeps its page references (every cited doc · page, de-duplicated).
 *  - The letter ends by asking for an item-by-item compliance report.
 *  - The NHAI letter format is UNVERIFIED (no public template found): the reference number, addressee and
 *    format line are labelled placeholders, never invented values.
 */
import type {Check} from './areas.ts';
import {currentState, type LogEntry} from './decisions.ts';
import {buildRegister, type RegisterRow} from './register.ts';

export type LetterGroupId = 'traffic-pavement' | 'structures' | 'schedule-b' | 'cross-sections' | 'other';
export const LETTER_GROUPS: {id: LetterGroupId; label: string}[] = [
  {id: 'traffic-pavement', label: 'Traffic and pavement'},
  {id: 'structures', label: 'Structures'},
  {id: 'schedule-b', label: 'Schedule B chainage'},
  {id: 'cross-sections', label: 'Cross-sections'},
  {id: 'other', label: 'Other'},
];

/** Fixed mapping from the rule id (same idea as areas.categoryOf; no model). */
export function letterGroupOf(ruleId: string): LetterGroupId {
  const id = ruleId.toUpperCase();
  if (id.startsWith('T2P-')) return 'traffic-pavement';
  if (id.startsWith('XDOC-')) return 'structures';
  if (/^TCS-C\d/.test(id)) return 'schedule-b';
  if (id.startsWith('TCS-')) return 'cross-sections';
  return 'other';
}

export const PLACEHOLDER = {
  reference: '[Placeholder: letter reference number]',
  addressee: '[Placeholder: DPR consultant name and address]',
  format: 'Placeholder format: the NHAI observation-letter template is not confirmed. Confirm with an NHAI user before issue.',
} as const;
export const SIGNATORY = '[Name and designation of reviewing officer]';
export const COMPLIANCE_ASK =
  'Please submit an item-by-item compliance report against each observation above, stating for each the action taken and the revised document and page.';

export type LetterItem = {no: number; text: string; refs: string[]; ruleIds: string[]; registerNo: number};
export type LetterGroup = {id: LetterGroupId; label: string; items: LetterItem[]};
export type Letter = {
  project: string;
  date: string;
  subject: string;
  groups: LetterGroup[];
  accepted: number;
  leftOut: number;
  total: number;
};

const clean = (doc: string) => doc.replace(/\s+\(R\d+\)$/, '');

function refsOf(checks: Check[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const c of checks) for (const v of c.values) {
    const r = `${clean(v.source.doc)}, p. ${v.source.page}`;
    if (v.source.doc && !seen.has(r)) { seen.add(r); out.push(r); }
  }
  return out;
}

/** True when every check behind the register row carries a standing (locked) Accept; an unlocked Accept is reopened. */
export function isAccepted(row: RegisterRow, log: Map<string, LogEntry[]>): boolean {
  return row.findingIds.every(id => { const s = currentState(log.get(id)); return s.decision === 'accept_observation' && s.locked; });
}

/** The officer's own wording when one was saved with the decision, else the register title. */
function wording(row: RegisterRow, log: Map<string, LogEntry[]>): string {
  for (const id of row.findingIds) {
    const o = currentState(log.get(id)).observation;
    if (o && o.trim()) return o.trim();
  }
  return row.title;
}

export function buildLetter(checks: Check[], log: Map<string, LogEntry[]>, project: string, date: string): Letter {
  const rows = buildRegister(checks, log);
  const byKey = new Map(checks.map(c => [c.key, c]));
  const accepted = rows.filter(r => isAccepted(r, log));
  const groups: LetterGroup[] = LETTER_GROUPS.map(g => ({...g, items: []}));
  for (const r of accepted) {
    const g = groups.find(x => x.id === letterGroupOf(r.ruleIds[0]))!;
    const cs = r.findingIds.map(id => byKey.get(id)).filter((c): c is Check => !!c);
    g.items.push({no: 0, text: wording(r, log), refs: refsOf(cs), ruleIds: r.ruleIds, registerNo: r.no});
  }
  let n = 0;
  for (const g of groups) for (const it of g.items) it.no = ++n;
  return {
    project, date,
    subject: `Observations on the Detailed Project Report: ${project}`,
    groups: groups.filter(g => g.items.length),
    accepted: accepted.length, leftOut: rows.length - accepted.length, total: rows.length,
  };
}

/** The letter as plain paragraphs, in order. Used by the DOCX export and the print view. */
export function letterParagraphs(l: Letter): {text: string; style: 'title' | 'heading' | 'body' | 'item' | 'ref' | 'note'}[] {
  const out: ReturnType<typeof letterParagraphs> = [
    {text: PLACEHOLDER.format, style: 'note'},
    {text: `Ref.: ${PLACEHOLDER.reference}`, style: 'body'},
    {text: `Date: ${l.date}`, style: 'body'},
    {text: `To: ${PLACEHOLDER.addressee}`, style: 'body'},
    {text: `Subject: ${l.subject}`, style: 'title'},
    {text: `The DPR submitted for ${l.project} has been reviewed. The ${l.accepted} observation${l.accepted === 1 ? '' : 's'} below ${l.accepted === 1 ? 'was' : 'were'} accepted by the reviewing officer. Page references are to the documents as submitted.`, style: 'body'},
  ];
  for (const g of l.groups) {
    out.push({text: g.label, style: 'heading'});
    for (const it of g.items) {
      out.push({text: `${it.no}. ${it.text}`, style: 'item'});
      if (it.refs.length) out.push({text: `Reference: ${it.refs.join('; ')}`, style: 'ref'});
    }
  }
  out.push({text: COMPLIANCE_ASK, style: 'body'});
  out.push({text: SIGNATORY, style: 'body'});
  out.push({text: `Machine-assisted draft. ${l.leftOut} machine proposal${l.leftOut === 1 ? ' was' : 's were'} not accepted by the officer and ${l.leftOut === 1 ? 'is' : 'are'} not included.`, style: 'note'});
  return out;
}
