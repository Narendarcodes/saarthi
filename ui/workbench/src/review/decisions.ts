/**
 * W4 Finding and officer decision: pure model (Node-testable, no React).
 * Decisions are written to the sidecar's append-only review log (validation.review_decisions via dpr_review)
 * through the dev bridge (server/review.mjs). Nothing here touches localStorage: when the sidecar is not
 * reachable the screen says "Not saved: sidecar offline" instead of keeping a private copy.
 */
import type {EvidenceSource} from '../evidence/source.ts';
import {toSource, type SnapshotEvidence, type SnapshotFinding} from '../data/lineage.ts';
import {readable} from '../corridor/brief.ts';
import {readableNote} from './reasons.ts';
import {REPORT_SAYS, docRole, paneCaption, referenceName, referenceRequires} from './sideLabels.ts';

export type DecisionId = 'accept_observation' | 'not_applicable' | 'disagree' | 'needs_site_verification';
export type LogDecision = DecisionId | 'unlock';

export const DECISION_OPTIONS: {id: DecisionId; label: string; noteRequired: boolean; hint: string}[] = [
  {id: 'accept_observation', label: 'Accept as observation', noteRequired: false, hint: 'Locks the item. The wording below goes into the letter.'},
  {id: 'not_applicable', label: 'Not applicable', noteRequired: true, hint: 'Note required: why the check does not apply here.'},
  {id: 'disagree', label: 'Disagree', noteRequired: true, hint: 'Note required: why the result is wrong.'},
  {id: 'needs_site_verification', label: 'Needs site verification', noteRequired: false, hint: 'Keeps the item open until it is checked on site.'},
];

export const decisionLabel = (d: LogDecision | null | undefined): string =>
  d === 'unlock' ? 'Unlocked' : (DECISION_OPTIONS.find(o => o.id === d)?.label ?? 'No decision');

export const needsNote = (d: LogDecision): boolean => d === 'unlock' || !!DECISION_OPTIONS.find(o => o.id === d)?.noteRequired;

/** Client-side check mirroring the bridge's (server/review.mjs); returns an error message or null. */
export function validateDecision(d: LogDecision, note: string): string | null {
  if (needsNote(d) && !note.trim()) return d === 'unlock' ? 'Say why you are unlocking this item.' : `A note is required for "${decisionLabel(d)}".`;
  return null;
}

/** One row of validation.review_decisions as dpr_review_history returns it. */
export type LogEntry = {
  id: string;
  finding_id: string;
  action: 'accept' | 'modify' | 'reject' | 'comment';
  corrected_value: {decision?: LogDecision; observation?: string | null; rule_version?: string; revision_sha256?: string[]} | null;
  reviewer: string;
  reason: string | null;
  created_at: string;
};

/** Body for POST /api/dpr/review. The reviewer is added by the bridge, never by the page. */
export function reviewRequest(f: SnapshotFinding, decision: LogDecision, note: string, observation: string) {
  return {
    finding_id: f.id,
    decision,
    note: note.trim(),
    observation: observation.trim(),
    rule_version: f.rule_version,
    revision_sha256: [...new Set(f.evidence.map(e => e.revision_sha256))],
  };
}

export function byFinding(entries: LogEntry[]): Map<string, LogEntry[]> {
  const m = new Map<string, LogEntry[]>();
  for (const e of entries) {
    const list = m.get(e.finding_id) ?? [];
    list.push(e);
    m.set(e.finding_id, list);
  }
  for (const list of m.values()) list.sort((a, b) => a.created_at.localeCompare(b.created_at));
  return m;
}

const decisionOf = (e: LogEntry): LogDecision | null => {
  const d = e.corrected_value?.decision;
  if (d) return d;
  // Rows written outside the workbench (CLI/tests) carry only the dpr_review action.
  return e.action === 'accept' ? 'accept_observation' : null;
};

export type DecisionState = {decision: DecisionId | null; locked: boolean; observation: string | null; last: LogEntry | null};

/** Current state from the log (oldest first): last decision wins; Accept locks; an explicit unlock opens it again. */
export function currentState(entries: LogEntry[] | undefined): DecisionState {
  const s: DecisionState = {decision: null, locked: false, observation: null, last: null};
  for (const e of entries ?? []) {
    const d = decisionOf(e);
    s.last = e;
    if (e.corrected_value?.observation) s.observation = e.corrected_value.observation;
    if (d === 'unlock') { s.locked = false; continue; }
    if (d) { s.decision = d; s.locked = d === 'accept_observation'; }
  }
  return s;
}

/**
 * The evidence behind the two side-by-side panes (owner 13 Dec 2026): the first cited page of each distinct
 * document; when every fact sits in one PDF (XDOC-01 Box Culvert: Table 6-2 and Table 6-8 of the Main Report)
 * the second distinct page of that PDF fills the other pane, so both pages show. Up to two.
 */
function paneEvidence(f: SnapshotFinding): SnapshotEvidence[] {
  const out: SnapshotEvidence[] = [];
  for (const e of f.evidence) {
    if (out.length === 2) break;
    if (!out.some(o => o.document === e.document)) out.push(e);
  }
  for (const e of f.evidence) {
    if (out.length === 2) break;
    if (!out.some(o => o.document === e.document && o.pdf_page_index === e.pdf_page_index)) out.push(e);
  }
  return out;
}

/** Up to two side-by-side source panes (see paneEvidence). */
export function paneSources(f: SnapshotFinding): EvidenceSource[] {
  return paneEvidence(f).map(e => ({...toSource(e), cell: readable(e)}));
}

/** The table a fact was read from, from data only: the structured value's "table", else "Table 6-2" in its label. */
export function tableOf(e: Pick<SnapshotEvidence, 'raw_value' | 'label'>): string | null {
  const raw = e.raw_value ?? '';
  if (/^\s*\{/.test(raw)) {
    try { const t = (JSON.parse(raw) as {table?: unknown}).table; if (typeof t === 'string' && t.trim()) return t.trim(); } catch { /* not JSON */ }
  }
  return /\bTable\s+[A-Z]?\d+(?:[.-]\d+)*/i.exec(e.label ?? '')?.[0] ?? null;
}

/**
 * Spec 12 AC12.3: each pane with its caption, read from data. finding.evidence holds DPR facts only
 * (sidecar tools.py exports the finding lineage of project documents), so every pane here is a DPR page.
 */
export function decisionPanes(f: SnapshotFinding): {source: EvidenceSource; caption: string}[] {
  const role = isReportVsIrc(f) ? 'report' : 'document';
  return paneEvidence(f).map(e => ({source: {...toSource(e), cell: readable(e)}, caption: paneCaption({kind: 'dpr', evidence: e, role, where: role === 'document' ? tableOf(e) : null})}));
}

/** Item 1 (owner 13 Dec 2026): a finding judged against a code clause (not an internal-consistency check). */
export const isReportVsIrc = (f: Pick<SnapshotFinding, 'clause' | 'internal_consistency'>): boolean => !!f.clause && !f.internal_consistency;

/**
 * The "IRC requires" side of a report-vs-IRC finding: the clause (edition, number, page) and the requirement as the
 * engine stated it (the finding message carries the limit, e.g. "vs minimum 5 per cent (cl. 4.2.2)"). Null otherwise.
 */
export function requirementSide(f: SnapshotFinding): {caption: string; clause: string; requirement: string} | null {
  if (!isReportVsIrc(f) || !f.clause) return null;
  return {caption: paneCaption({kind: 'standard', clause: f.clause}), clause: `${f.clause.standard} ${f.clause.edition} cl. ${f.clause.clause_no}`.trim(), requirement: f.message};
}

/** One of the two panes of the finding detail. A standard pane carries the clause and the requirement as stated. */
export type TwoPaneSide = {key: string; kind: 'report' | 'document' | 'standard'; caption: string; source: EvidenceSource; clause?: string; requirement?: string};

/** The structure / item a structured fact is about ({"type": "Box Culvert"}), else null. */
export function itemOf(e: Pick<SnapshotEvidence, 'raw_value'>): string | null {
  const raw = e.raw_value ?? '';
  if (!/^\s*\{/.test(raw)) return null;
  try { const t = (JSON.parse(raw) as {type?: unknown}).type; return typeof t === 'string' && t.trim() ? t.trim() : null; } catch { return null; }
}

export type ReferenceSides = {
  /** Schedule name from the fact's document role, e.g. "Schedule B". */
  name: string;
  reference: SnapshotEvidence;
  /** The report fact; null when the report has no row for the item. */
  report: SnapshotEvidence | null;
  /** When report is null: a report fact of the same rule (its table page), shown without a highlight. */
  reportPage: SnapshotEvidence | null;
};

/**
 * Report vs Schedule (XDOC-SCH-01, owner 13 Dec 2026): a finding whose evidence includes a fact read from a contract
 * Schedule (doc role schedule_*) and the report side. When the report has no row for the item (only the Schedule
 * lists it), the report table page is taken from another finding of the same rule, so the left pane still shows
 * where the row would be. Null for every other finding.
 */
export function referenceSides(f: SnapshotFinding, all: SnapshotFinding[] = []): ReferenceSides | null {
  const isRef = (e: SnapshotEvidence) => !!referenceName(docRole(e.raw_value));
  const reference = f.evidence.find(isRef);
  if (!reference) return null;
  const report = f.evidence.find(e => !isRef(e) && docRole(e.raw_value) !== null) ?? f.evidence.find(e => !isRef(e)) ?? null;
  const reportPage = report ? null : all.filter(x => x.rule_id === f.rule_id && x.id !== f.id).flatMap(x => x.evidence).find(e => !isRef(e) && docRole(e.raw_value) !== null) ?? null;
  if (!report && !reportPage) return null;  // a rule that only reads the Schedule (e.g. a summary inside it) is not report vs Schedule
  return {name: referenceName(docRole(reference.raw_value))!, reference, report, reportPage};
}

/**
 * Two-pane finding viewer (owner 13 Dec 2026): which two pages sit side by side.
 *  report-vs-IRC: left = the DPR page that was checked ("Report says"), right = the standard edition's PDF at the
 *    clause page from standards.clauses ("IRC requires · IRC:37-2018 cl. X · p. M"); no page or edition id ->
 *    the right pane is labelled and shows the clause text only (SourcePane placeholder), never a guessed page;
 *  cross-document: left = first side's page, right = second side's page, each named by document (+ table),
 *    even when both sides are pages of the same PDF.
 */
export function twoPaneSides(f: SnapshotFinding, all: SnapshotFinding[] = []): TwoPaneSide[] {
  const ref = referenceSides(f, all);
  if (ref) {
    // Report vs Schedule: left "Report says" (the report page, its row outlined), right "Schedule B requires".
    const item = itemOf(ref.reference) ?? 'this item';
    const left = ref.report ?? ref.reportPage;
    const out: TwoPaneSide[] = [];
    if (left) {
      const source = ref.report ? {...toSource(left), cell: readable(left)} : {...toSource(left), cell: `no ${item} row`, bbox: null};
      const cap = paneCaption({kind: 'dpr', evidence: left, role: 'report', where: tableOf(left)});
      out.push({key: `r-${source.docId ?? source.doc}-${source.page}`, kind: 'report', caption: ref.report ? cap : `${cap} · no ${item} row`, source});
    } else {
      out.push({key: 'r-none', kind: 'report', caption: `${REPORT_SAYS} · no ${item} row in the report`, source: {doc: '', page: 1, cell: `no ${item} row`, docId: null, bbox: null}});
    }
    const r = ref.reference;
    const rs = {...toSource(r), cell: readable(r)};
    out.push({key: `s-${rs.docId ?? rs.doc}-${rs.page}`, kind: 'document', caption: paneCaption({kind: 'dpr', evidence: r, role: 'document', where: tableOf(r), lead: referenceRequires(ref.name)}), source: rs});
    return out;
  }
  const req = requirementSide(f);
  if (req && f.clause) {
    const c = f.clause;
    const left = decisionPanes(f).slice(0, 1).map(p => ({key: `r-${p.source.docId ?? p.source.doc}-${p.source.page}`, kind: 'report' as const, caption: p.caption, source: p.source}));
    const std: TwoPaneSide = {key: `s-${c.edition}-${c.clause_no}`, kind: 'standard', caption: req.caption, clause: req.clause, requirement: req.requirement,
      source: {doc: c.edition, page: c.page ?? 1, cell: `cl. ${c.clause_no}`, docId: c.page ? (c.edition_id ?? null) : null, bbox: null}};
    return [...left, std];
  }
  return decisionPanes(f).map(p => ({key: `d-${p.source.docId ?? p.source.doc}-${p.source.page}`, kind: 'document' as const, caption: p.caption, source: p.source}));
}

export type ValueTable = {columns: {doc: string; page: number; printed: string | null}[]; rows: {label: string; cells: (string | null)[]; current: boolean; state: string; findingId: string}[]};

const cite = (e: SnapshotEvidence) => `${e.document}#${e.pdf_page_index}`;
/** A cell value in words: structured (JSON) evidence reads like "TCS row 6: 120+200 to 120+620, TCS-11B", never raw JSON. */
const val = (e: SnapshotEvidence) => (/^\s*[{[]/.test(e.raw_value ?? '') ? readable(e) : [e.raw_value, e.unit].filter(Boolean).join(' ') || null);

/**
 * Value table for the finding. When the finding compares one value per document (T2P), sibling findings of the
 * same rule on the same pages join as rows, so VDF shows LCV, Bus, 2-axle... together. Otherwise each cited
 * value is one row under its document's column.
 */
export function valueTable(all: SnapshotFinding[], f: SnapshotFinding): ValueTable {
  const cols: SnapshotEvidence[] = [];
  for (const e of f.evidence) if (!cols.some(c => cite(c) === cite(e))) cols.push(e);
  const columns = cols.map(e => ({doc: e.document, page: e.pdf_page_index + 1, printed: e.printed_page}));
  const key = (x: SnapshotFinding) => `${x.rule_id}|${x.evidence.map(cite).join('|')}`;
  const paired = f.evidence.length === cols.length && cols.length >= 2;
  if (paired) {
    const sibs = all.filter(x => x.evidence.length === cols.length && key(x) === key(f));
    return {columns, rows: sibs.map(x => ({label: (x.evidence[0] && itemOf(x.evidence[0])) ?? x.evidence[0]?.label ?? x.rule_id, cells: x.evidence.map(val), current: x.id === f.id, state: x.state, findingId: x.id}))};
  }
  return {columns, rows: f.evidence.map(e => ({label: e.label, cells: cols.map(c => (cite(c) === cite(e) ? val(e) : null)), current: true, state: f.state, findingId: f.id}))};
}

const shortDoc = (d: string) => d.replace(/\.pdf$/i, '').replace(/^NH\s*\d+[A-Z]?\s*-?\s*/i, '').trim() || d;

/** Plain-words title: for a two-document comparison, what differs and where; otherwise the rule title. */
export function plainTitle(f: SnapshotFinding, all: SnapshotFinding[] = []): string {
  const ref = referenceSides(f, all);
  if (ref) {
    const item = itemOf(ref.report ?? ref.reference) ?? f.title;
    const count = (e: SnapshotEvidence) => { try { return String((JSON.parse(e.raw_value ?? '{}') as {count?: unknown}).count ?? '—'); } catch { return e.raw_value ?? '—'; } };
    const said = ref.report ? `report says ${count(ref.report)}` : 'not in the report';
    const s = f.state.toUpperCase();
    const verb = s.startsWith('FAIL') ? 'does not match' : s.startsWith('PASS') ? 'matches' : 'could not be confirmed against';
    return `${item}: ${verb} ${ref.name} (${said}; ${ref.name} requires ${count(ref.reference)})`;
  }
  const docs = [...new Set(f.evidence.map(e => e.document))];
  if (f.evidence.length === 2 && docs.length === 2) {
    const [a, b] = f.evidence;
    const where = `${shortDoc(a.document)} p. ${a.pdf_page_index + 1}: ${val(a) ?? '—'}; ${shortDoc(b.document)} p. ${b.pdf_page_index + 1}: ${val(b) ?? '—'}`;
    const s = f.state.toUpperCase();
    if (s.startsWith('FAIL')) return `${a.label} does not match between reports (${where})`;
    if (s.startsWith('PASS')) return `${a.label} matches between reports (${where})`;
    return `${a.label} could not be confirmed between reports (${where})`;
  }
  return `${f.title}: ${f.state.toLowerCase()}`;
}

/** IST wall-clock for an ISO timestamp, e.g. "06 Dec 2026, 01:00 IST". */
export function fmtIST(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const p = new Intl.DateTimeFormat('en-GB', {timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'}).formatToParts(d);
  const g = (t: string) => p.find(x => x.type === t)?.value ?? '';
  return `${g('day')} ${g('month')} ${g('year')}, ${g('hour')}:${g('minute')} IST`;
}

export type AuditStep = {kind: 'Extracted' | 'Rule' | 'Result' | 'Officer'; what: string; who: string; when: string; ruleVersion: string; revision: string};

const NOT_IN_SNAPSHOT = 'time not in snapshot';

/** Audit trail: extracted -> rule -> result -> officer. Every step names time, user, rule version and revision. */
export function auditTrail(f: SnapshotFinding, entries: LogEntry[] | undefined): AuditStep[] {
  const revs = [...new Set(f.evidence.map(e => e.revision_sha256.slice(0, 12)))].join(', ');
  const steps: AuditStep[] = f.evidence.map(e => ({
    kind: 'Extracted' as const,
    what: `${e.label} = ${val(e) ?? '—'} · ${e.document} p. ${e.pdf_page_index + 1} · fact ${e.fact_status}`,
    who: `${e.engine ?? 'manual'}${e.extraction_mode ? ` (${e.extraction_mode})` : ''}`,
    when: NOT_IN_SNAPSHOT,
    ruleVersion: '—',
    revision: `${e.revision} ${e.revision_sha256.slice(0, 12)}`,
  }));
  steps.push({kind: 'Rule', what: `${f.rule_id} ${f.title} · rule ${f.approval_status}`, who: 'rule engine', when: NOT_IN_SNAPSHOT, ruleVersion: f.rule_version, revision: revs});
  steps.push({kind: 'Result', what: `${f.state}: ${f.message}`, who: 'rule engine', when: NOT_IN_SNAPSHOT, ruleVersion: f.rule_version, revision: revs});
  for (const e of entries ?? []) {
    const d = decisionOf(e);
    steps.push({kind: 'Officer', what: `${d ? decisionLabel(d) : e.action}${e.reason ? ` · "${readableNote(e.reason)}"` : ''}`, who: e.reviewer, when: fmtIST(e.created_at),
      ruleVersion: e.corrected_value?.rule_version ?? '—', revision: (e.corrected_value?.revision_sha256 ?? []).map(r => r.slice(0, 12)).join(', ') || '—'});
  }
  return steps;
}
