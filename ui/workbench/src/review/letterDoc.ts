/**
 * Spec 06 Observation letter: the letter as a DOCUMENT MODEL built from stored findings. Pure, Node-testable, no React.
 *
 *  - Every observation carries: severity (+ basis), the basis (IRC clause verbatim, or the internal-consistency rule),
 *    the DPR evidence (doc · page · printed page · table/row label · value), the stated vs computed values, and a
 *    required action. All of it is copied from the findings / requirement results: nothing is typed in or guessed.
 *  - Scope: 'accepted' = only observations the officer accepted (locked Accept); 'open' = every Failed / Needs-review
 *    observation the officer has not set aside (Disagree / Not applicable are always left out), each marked with its
 *    decision status, so the officer can read the full draft before deciding.
 *  - IRC requirement results (dynamic requirements, verbatim clause text) that failed, deviate ("should") or need the
 *    officer's judgement join as their own observations. Requirements an expert has not confirmed are left out.
 *  - Groups: by the document the observation's first evidence sits in; inside a group, worst severity first.
 *  - The narrative (summary + one "Observation" sentence per item) is either the deterministic template below or an
 *    LLM draft passed through the No-source-no-claim guard (server/letter-llm.mjs). The facts block never comes from
 *    the model.
 *  - letterParagraphs() turns the model into styled paragraphs; DOCX and PDF are written from those (not the screen).
 */
import type {Check} from './areas.ts';
import {currentState, type LogEntry} from './decisions.ts';
import {observations} from './projectHome.ts';
import {proposedSeverity, type Severity} from './register.ts';
import type {SnapshotFinding} from '../data/lineage.ts';
import type {DocxPara} from '../register/docx.ts';
import {readable} from '../corridor/brief.ts';
import {docRole, referenceName} from './sideLabels.ts';

export const PLACEHOLDER = {
  reference: '[Placeholder: letter reference number]',
  addressee: '[Placeholder: DPR consultant name and address]',
  format: 'Placeholder format: the NHAI observation-letter template is not confirmed. Confirm with an NHAI user before issue.',
} as const;
export const SIGNATORY = ['Yours faithfully,', '[Signature]', '[Name and designation of reviewing officer]', '[Office / PIU]'];
export const COMPLIANCE_ASK =
  'You are requested to submit an item-by-item compliance report against each observation above, stating for each the action taken and the revised document and page, together with the revised DPR volumes.';

export type LetterScope = 'accepted' | 'open';
export type Status = 'Accepted by officer' | 'Pending officer decision' | 'Needs site verification' | 'For officer judgement';
export type Evidence = {doc: string; page: number; printed: string | null; label: string; value: string};
export type Basis = {kind: 'clause'; ref: string; verbatim: string | null; strength?: string} | {kind: 'consistency'; ref: string; text: string};
export type LetterObs = {
  id: string;            // O1, O2 … stable within one build
  no: number;
  findingIds: string[];
  ruleIds: string[];
  title: string;
  severity: Severity;
  severityBasis: string;
  status: Status;
  basis: Basis;
  evidence: Evidence[];
  comparison: string[];  // stated vs computed, one line each
  statement: string;     // deterministic one-sentence finding (template narrative)
  action: string;
  officerNote: string | null;
  doc: string;           // group key: short name of the first evidence document
};
export type Fact = {id: string; label: string; value: string; doc: string; page: number};
export type Sentence = {text: string; refs: string[]; verified: boolean; reason?: string};
export type Narrative = {
  mode: 'llm' | 'template';
  model: string | null;
  summary: Sentence[];
  observations: Record<string, Sentence[]>;
  dropped: number;        // LLM sentences that failed the guard (kept on screen as UNVERIFIED, never exported)
  note: string | null;    // why the template was used, when it was
};
export type LetterDoc = {
  project: string;
  date: string;
  scope: LetterScope;
  subject: string;
  identity: Fact[];
  groups: {doc: string; items: LetterObs[]}[];
  items: LetterObs[];
  counts: {included: number; bySeverity: Record<Severity, number>; accepted: number; pending: number; setAside: number; notAccepted: number};
};

export type IrcResult = {req_id: string; clause_no: string; kind: string; strength: string; plain: string; verbatim: string; state: string;
  checks?: {fact: string; dpr: number; op: string; irc: number; ok: boolean; page?: number; doc?: string; quote?: string | null}[] | null};
export type IrcData = {edition: string; results: IrcResult[]} | null;

const SEV_ORDER: Severity[] = ['Critical', 'Major', 'Minor', 'Advisory'];
export const shortDoc = (doc: string) => doc.replace(/\s+\(R\d+\)$/, '').replace(/^.*__/, '').replace(/\.pdf$/i, '').trim();

/** Severity: the engine's own per-row severity (computed.severity Major/Minor) wins over the rule-family default. */
function severityOf(fs: SnapshotFinding[], ruleIds: string[]): {severity: Severity; basis: string} {
  const prop = ruleIds.map(id => proposedSeverity(id)).sort((a, b) => SEV_ORDER.indexOf(a.severity) - SEV_ORDER.indexOf(b.severity))[0];
  const own = fs.map(f => String((f as unknown as {computed?: {severity?: unknown}}).computed?.severity ?? '')).filter(s => s === 'Major' || s === 'Minor' || s === 'Critical') as Severity[];
  if (own.length && prop.severity !== 'Critical') {
    const top = own.sort((a, b) => SEV_ORDER.indexOf(a) - SEV_ORDER.indexOf(b))[0];
    return {severity: top, basis: `Rule engine severity (${top}) for this row; ${prop.basis}`};
  }
  return prop;
}

const computedOf = (f: SnapshotFinding): Record<string, unknown> => ((f as unknown as {computed?: Record<string, unknown>}).computed ?? {});

/** Stated vs computed lines, built only from the evidence values and the engine's computed block. */
export function comparisonOf(fs: SnapshotFinding[]): string[] {
  const out: string[] = [];
  for (const f of fs) {
    const c = computedOf(f);
    if (c.counts && typeof c.counts === 'object') {
      const parts = Object.entries(c.counts as Record<string, number>).map(([k, v]) => `${k.replace(':', ' ')} states ${v}`);
      out.push(`${String(c.type ?? 'Count')}: ${parts.join('; ')}.`);
      continue;
    }
    if (typeof c.stated === 'number' && typeof c.listed === 'number') {
      out.push(`${String(c.group ?? 'Summary')}: summary states ${c.stated} ${String(c.type ?? '')}`.trimEnd() + `; rows listed and counted: ${c.listed}.`);
      continue;
    }
    const vals = f.evidence.filter(e => e.raw_value != null && e.raw_value !== '');
    if (vals.length >= 2 && 'a' in c && 'b' in c) {
      out.push(`${vals[0].label}: ${shortDoc(vals[0].document)} p. ${vals[0].pdf_page_index + 1} states ${vals[0].raw_value}${vals[0].unit ? ' ' + vals[0].unit : ''}; `
        + `${shortDoc(vals[1].document)} p. ${vals[1].pdf_page_index + 1} states ${vals[1].raw_value}${vals[1].unit ? ' ' + vals[1].unit : ''}.`);
      continue;
    }
    if (Array.isArray(c.overlapping_ids)) {
      out.push(`TCS schedule rows overlapping this stretch carry ids ${(c.overlapping_ids as string[]).join(', ')} (rows ${((c.overlapping_rows as string[]) ?? []).join(', ')}).`);
    }
  }
  return out;
}

const plainMessage = (m: string) => m.replace(/\b(?:Technical Schedules \(PDF Files\)|[A-Z][\w-]*)__/g, '').replace(/\.pdf/g, '').replace(/ p(\d+) =/g, ' p. $1 states').replace(/\s+/g, ' ').trim();

/** Required action: fixed wording per rule family (no model). */
export function actionFor(ruleIds: string[], fs: SnapshotFinding[], swap: boolean): string {
  const id = (ruleIds[0] ?? '').toUpperCase();
  const c = fs[0] ? computedOf(fs[0]) : {};
  if (swap) return 'Correct the interchanged LCV and Bus VDF values so both reports carry the values from the axle-load survey, then recompute the design traffic (msa) and confirm or revise the pavement composition.';
  if (id === 'T2P-01') return 'Reconcile the VDF between the Traffic Survey Report and the Pavement Design Report, state which value is adopted and its axle-load survey basis, and recompute the design traffic (msa) if it changes.';
  if (/^T2P-0[2-9]$/.test(id)) return 'Use the traffic data of the count location adopted for projection consistently in the Pavement Design Report, cite the source table, and revise the design traffic if it changes.';
  if (id === 'XDOC-01') return `Reconcile the number of ${String(c.type ?? 'structures')} across the Main Report tables and Schedule B, and furnish one consistent list by chainage.`;
  if (id === 'XDOC-SCH-01') {
    // the Schedule's name and the structure come from the finding's own facts (audit 13 Dec 2026)
    const ev = fs.flatMap(f => f.evidence);
    const sched = ev.map(e => referenceName(docRole(e.raw_value))).find(Boolean) ?? 'the Schedule';
    const type = (() => { for (const e of ev) { try { const t = JSON.parse(e.raw_value ?? '').type; if (t) return String(t); } catch { /* not JSON */ } } return String(c.type ?? 'structures'); })();
    return `Make the number of ${type} in the DPR structures table agree with ${sched} (the contract scope), or state the change of scope and revise ${sched}.`;
  }
  if (id === 'XDOC-02') return `Make the ${String(c.type ?? 'structure')} count in the ${String(c.group ?? 'summary')} equal to the structures listed, or list every structure the summary counts.`;
  if (/^TCS-C\d/.test(id)) return 'Align the Schedule B stretch with the typical cross-section (TCS) schedule: correct the TCS id cited or the chainages, so both documents give the same start and end.';
  if (id === 'XDOC-03') return 'Confirm the design chainage end and correct the document that differs, so the cover, the Main Report and the tables state the same chainage.';
  if (id.startsWith('TCS-')) return 'Review and correct the typical cross-section schedule entry cited above.';
  return 'Review the values cited above and confirm or correct them in the revised DPR.';
}

function statementOf(fs: SnapshotFinding[], title: string, swap: boolean): string {
  if (swap) return title + '.';
  const m = plainMessage(fs[0]?.message ?? '');
  return m ? (m.endsWith('.') ? m : m + '.') : title + '.';
}

function evidenceOf(fs: SnapshotFinding[]): Evidence[] {
  const seen = new Set<string>();
  const out: Evidence[] = [];
  for (const f of fs) for (const e of f.evidence) {
    const page = (e as unknown as {page?: number}).page ?? e.pdf_page_index + 1;
    const k = `${e.document}|${page}|${e.label}|${e.raw_value}`;
    if (seen.has(k) || !e.document) continue;
    seen.add(k);
    const structured = /^\s*[{[]/.test(e.raw_value ?? '');
    let table = '';
    if (structured) { try { const j = JSON.parse(e.raw_value ?? ''); table = typeof j?.table === 'string' ? ` (${j.table})` : ''; } catch { /* readable() copes */ } }
    out.push({doc: shortDoc(e.document), page, printed: e.printed_page && e.printed_page !== String(page) ? e.printed_page : null,
      label: (structured ? readable(e) + table : e.label).replace(/\s*\(X_[A-Z]+_p\d+-r\d+\)/g, '').replace(/^X_[A-Z]+_p\d+-r(\d+)/, 'listed row $1').replace(/ =\s*$/, ' = (blank)'), value: structured ? '' : [e.raw_value, e.unit].filter(Boolean).join(' ')});
  }
  return out;
}

function statusOf(ids: string[], log: Map<string, LogEntry[]> | null): {status: Status | null; note: string | null; accepted: boolean} {
  const st = ids.map(id => currentState(log?.get(id)));
  const note = st.map(s => s.observation?.trim()).find(Boolean) ?? null;
  if (st.some(s => s.decision === 'disagree' || s.decision === 'not_applicable')) return {status: null, note, accepted: false};
  if (st.every(s => s.decision === 'accept_observation' && s.locked)) return {status: 'Accepted by officer', note, accepted: true};
  if (st.some(s => s.decision === 'needs_site_verification')) return {status: 'Needs site verification', note, accepted: false};
  return {status: 'Pending officer decision', note, accepted: false};
}

const IRC_KEEP = new Set(['Failed', 'Deviation', 'Needs officer', 'Needs value']);
const ircSeverity = (state: string, strength: string): Severity => (state === 'Failed' && strength === 'shall' ? 'Major' : state === 'Failed' || state === 'Deviation' ? 'Minor' : 'Advisory');

export function buildLetterDoc(input: {
  project: string; date: string; scope: LetterScope; checks: Check[]; findings: SnapshotFinding[];
  log: Map<string, LogEntry[]> | null; facts?: Fact[]; irc?: IrcData; ircDecisions?: Record<string, {action: string}>;
}): LetterDoc {
  const {project, date, scope, checks, findings, log} = input;
  const byId = new Map(findings.map(f => [f.id, f]));
  const obs = observations(checks.filter(c => !c.proposed));
  const items: LetterObs[] = [];
  let accepted = 0, pending = 0, setAside = 0, notAccepted = 0;
  for (const o of obs) {
    const ids = o.checks.map(c => c.key);
    const fs = ids.map(id => byId.get(id)).filter((f): f is SnapshotFinding => !!f);
    if (!fs.length) continue;
    const s = statusOf(ids, log);
    if (!s.status) { setAside++; continue; }
    if (s.accepted) accepted++; else { pending++; notAccepted++; }
    if (scope === 'accepted' && !s.accepted) continue;
    const ruleIds = [...new Set(o.checks.map(c => c.ruleId))];
    const swap = o.id === 'vdf-swap';
    const sev = severityOf(fs, ruleIds);
    const cl = fs.find(f => f.clause)?.clause ?? null;
    const basis: Basis = cl
      ? {kind: 'clause', ref: `${cl.edition || cl.standard} cl. ${cl.clause_no}`, verbatim: null}
      : {kind: 'consistency', ref: ruleIds.join(', '), text: `Internal consistency check: ${fs[0].title}. No IRC clause is cited for this check.`};
    const evidence = evidenceOf(fs);
    items.push({id: '', no: 0, findingIds: ids, ruleIds, title: swap ? o.title : fs[0].title, severity: sev.severity, severityBasis: sev.basis,
      status: s.status, basis, evidence, comparison: comparisonOf(fs), statement: statementOf(fs, o.title, swap),
      action: actionFor(ruleIds, fs, swap), officerNote: s.note, doc: evidence[0]?.doc ?? 'Other'});
  }
  // IRC requirement results (dynamic requirements). Only in the open draft unless an officer accepted them (not yet modelled).
  if (scope === 'open') for (const r of input.irc?.results ?? []) {
    if (!IRC_KEEP.has(r.state)) continue;
    if (input.ircDecisions?.[r.req_id]?.action === 'reject') continue;
    const ev: Evidence[] = (r.checks ?? []).filter(c => c.doc && c.page).map(c => ({doc: shortDoc(c.doc!), page: c.page!, printed: null, label: c.fact, value: String(c.dpr)}));
    const comparison = (r.checks ?? []).map(c => `${c.fact}: DPR ${c.dpr} ${c.op} IRC ${c.irc} → ${c.ok ? 'meets' : 'does not meet'}.`);
    const judgement = r.state === 'Needs officer' || r.state === 'Needs value';
    items.push({id: '', no: 0, findingIds: [r.req_id], ruleIds: [r.req_id], title: r.plain,
      severity: ircSeverity(r.state, r.strength), severityBasis: `${input.irc!.edition} cl. ${r.clause_no} (${r.strength})`,
      status: judgement ? 'For officer judgement' : 'Pending officer decision',
      basis: {kind: 'clause', ref: `${input.irc!.edition} cl. ${r.clause_no}`, verbatim: r.verbatim, strength: r.strength},
      evidence: ev, comparison,
      statement: judgement ? `The values read from the DPR do not establish compliance with ${input.irc!.edition} cl. ${r.clause_no}; this needs the reviewing officer's judgement.` : `The DPR does not meet ${input.irc!.edition} cl. ${r.clause_no}: ${r.plain}`,
      action: judgement ? `Furnish the basis showing compliance with ${input.irc!.edition} cl. ${r.clause_no}, with the document and page.`
        : `Revise the design to satisfy ${input.irc!.edition} cl. ${r.clause_no}, or record the justification for the deviation.`,
      officerNote: null, doc: ev[0]?.doc ?? `${input.irc!.edition} requirements`});
  }
  // Group by document (first-seen order of the worst item), worst severity first inside.
  const groupsMap = new Map<string, LetterObs[]>();
  for (const it of [...items].sort((a, b) => SEV_ORDER.indexOf(a.severity) - SEV_ORDER.indexOf(b.severity))) {
    if (!groupsMap.has(it.doc)) groupsMap.set(it.doc, []);
    groupsMap.get(it.doc)!.push(it);
  }
  const groups = [...groupsMap.entries()].map(([doc, list]) => ({doc, items: list}));
  let n = 0;
  for (const g of groups) for (const it of g.items) { it.no = ++n; it.id = `O${n}`; }
  const ordered = groups.flatMap(g => g.items);
  const bySeverity = Object.fromEntries(SEV_ORDER.map(s => [s, ordered.filter(i => i.severity === s).length])) as Record<Severity, number>;
  const identity = orderFacts(input.facts ?? []).map((f, i) => ({...f, id: `F${i + 1}`}));
  const nh = identity.find(f => /NH number/i.test(f.label))?.value;
  return {project, date, scope,
    subject: `Observations on the ${identity.find(f => f.label === 'Report')?.value ?? 'Detailed Project Report'} for ${[nh ?? project, identity.find(f => f.label === 'From')?.value && identity.find(f => f.label === 'To')?.value ? `${identity.find(f => f.label === 'From')!.value} to ${identity.find(f => f.label === 'To')!.value} section` : ''].filter(Boolean).join(', ')}`,
    identity, groups, items: ordered,
    counts: {included: ordered.length, bySeverity, accepted, pending, setAside, notAccepted}};
}

const FACT_ORDER = ['NH number', 'From', 'To', 'State', 'Design chainage from', 'Design chainage to', 'Design length', 'Existing lanes', 'Proposed lanes', 'Report', 'Report date', 'Prepared by'];
/** Identity facts in reading order (unknown labels last, input order kept). */
export function orderFacts<T extends {label: string}>(fs: T[]): T[] {
  const r = (f: T) => { const i = FACT_ORDER.indexOf(f.label); return i < 0 ? 99 : i; };
  return fs.map((f, i) => ({f, i})).sort((a, b) => r(a.f) - r(b.f) || a.i - b.i).map(x => x.f);
}

/** Project facts from GET /api/dpr/project-facts -> letter identity facts (only verified text-layer reads). */
export function identityFacts(raw: {label: string; raw_value: string | null; filename?: string; page?: number; status?: string}[] | null): Fact[] {
  return (raw ?? []).filter(f => f.raw_value && f.status !== 'rejected')
    .map((f, i) => ({id: `F${i + 1}`, label: f.label, value: String(f.raw_value), doc: shortDoc(f.filename ?? ''), page: f.page ?? 0}));
}

const val = (facts: Fact[], label: string) => facts.find(f => f.label === label);

/** The deterministic narrative (used when the LLM is off or fails). Every sentence names the ids it is built from. */
export function templateNarrative(doc: LetterDoc, note: string | null): Narrative {
  const f = doc.identity;
  const summary: Sentence[] = [];
  const nh = val(f, 'NH number'), from = val(f, 'From'), to = val(f, 'To'), a = val(f, 'Design chainage from'), b = val(f, 'Design chainage to'),
    st = val(f, 'State'), by = val(f, 'Prepared by'), stage = val(f, 'Report'), len = val(f, 'Design length');
  const ids = (...x: (Fact | undefined)[]) => x.filter((y): y is Fact => !!y).map(y => y.id);
  if (nh || from || a) {
    const where = [from && to ? `from ${from.value} to ${to.value}` : '', a && b ? `(design chainage km ${a.value} to km ${b.value}${len ? `, ${len.value} km` : ''})` : '', st ? `in the State of ${st.value}` : ''].filter(Boolean).join(' ');
    summary.push({text: `The ${stage?.value ?? 'DPR'} for ${nh?.value ?? doc.project} ${where}${by ? `, prepared by ${by.value},` : ''} has been reviewed.`.replace(/\s+/g, ' '),
      refs: ids(stage, nh, from, to, a, b, len, st, by), verified: true});
  }
  const c = doc.counts.bySeverity;
  const sev = (['Critical', 'Major', 'Minor', 'Advisory'] as const).filter(s => c[s]).map(s => `${c[s]} ${s.toLowerCase()}`).join(', ');
  if (doc.items.length) summary.push({text: `The review found ${doc.items.length} observation${doc.items.length === 1 ? '' : 's'} (${sev}), set out below by document with the source page of each value.`,
    refs: doc.items.map(i => i.id), verified: true});
  const observationsOut: Record<string, Sentence[]> = {};
  for (const it of doc.items) observationsOut[it.id] = [{text: it.statement, refs: [it.id], verified: true}];
  return {mode: 'template', model: null, summary, observations: observationsOut, dropped: 0, note};
}

const statusTag = (s: Status) => (s === 'Accepted by officer' ? '' : ` [${s}]`);

/** The letter as styled paragraphs (DOCX + PDF are written from these). Unverified sentences are never exported. */
export function letterParagraphs(doc: LetterDoc, nar: Narrative): DocxPara[] {
  const ok = (ss: Sentence[] | undefined) => (ss ?? []).filter(s => s.verified).map(s => s.text).join(' ');
  const out: DocxPara[] = [
    {text: PLACEHOLDER.format, style: 'note'},
    {text: PLACEHOLDER.reference, style: 'body', label: 'Ref.: '},
    {text: doc.date, style: 'body', label: 'Date: '},
    {text: PLACEHOLDER.addressee, style: 'body', label: 'To: '},
    {text: doc.subject, style: 'title', label: 'Subject: '},
  ];
  if (doc.identity.length) {
    out.push({text: 'Project particulars (as stated in the DPR)', style: 'heading'});
    for (const f of doc.identity) out.push({text: `${f.value}${f.label === 'Design length' && /^[\d.]+$/.test(f.value) ? ' km' : ''} (${f.doc}, p. ${f.page})`, style: 'kv', label: `${f.label}: `});
  }
  out.push({text: 'Summary', style: 'heading'});
  out.push({text: ok(nar.summary) || `The DPR for ${doc.project} has been reviewed.`, style: 'body'});
  if (doc.scope === 'open' && doc.counts.notAccepted + doc.items.filter(i => i.status === 'For officer judgement').length > 0) {
    out.push({text: 'DRAFT: items marked [Pending officer decision], [Needs site verification] or [For officer judgement] have not been accepted by the reviewing officer. Remove or accept them before issue.', style: 'note'});
  }
  out.push({text: 'Observations', style: 'heading'});
  for (const g of doc.groups) {
    out.push({text: g.doc, style: 'subheading'});
    for (const it of g.items) {
      out.push({text: `${it.no}. [${it.severity}] ${it.title}${statusTag(it.status)}`, style: 'item'});
      out.push({text: ok(nar.observations[it.id]) || it.statement, style: 'kv', label: 'Observation: '});
      if (it.basis.kind === 'clause') out.push({text: `${it.basis.ref}${it.basis.verbatim ? `: “${it.basis.verbatim}”` : ' (clause text not loaded)'}`, style: 'kv', label: 'Basis: '});
      else out.push({text: it.basis.text, style: 'kv', label: 'Basis: '});
      for (const cmp of it.comparison) out.push({text: cmp, style: 'kv', label: 'Values: '});
      const ev = it.evidence.slice(0, 6).map(e => `${e.doc} p. ${e.page}${e.printed ? ` (printed ${e.printed})` : ''} · ${e.label}${e.value ? ` = ${e.value}` : ''}`);
      if (ev.length) out.push({text: ev.join('; ') + (it.evidence.length > 6 ? `; and ${it.evidence.length - 6} more rows` : ''), style: 'kv', label: 'DPR evidence: '});
      out.push({text: it.action, style: 'kv', label: 'Required action: '});
      if (it.officerNote) out.push({text: it.officerNote, style: 'kv', label: 'Officer note: '});
    }
  }
  out.push({text: 'Compliance', style: 'heading'});
  out.push({text: COMPLIANCE_ASK, style: 'body'});
  for (const s of SIGNATORY) out.push({text: s, style: 'body'});
  const how = nar.mode === 'llm'
    ? `Drafted with ${nar.model}; every narrative sentence is tied to an observation or project fact and was checked against it (No source, no claim)${nar.dropped ? `; ${nar.dropped} unsupported sentence${nar.dropped === 1 ? ' was' : 's were'} dropped` : ''}.`
    : `Template draft – LLM offline${nar.note ? ` (${nar.note})` : ''}.`;
  out.push({text: `Machine-assisted draft (Saarthi). ${how} Values, pages and clauses are copied from the stored findings. ${doc.counts.setAside} observation${doc.counts.setAside === 1 ? '' : 's'} the officer set aside (Disagree / Not applicable) ${doc.counts.setAside === 1 ? 'is' : 'are'} not included.`, style: 'note'});
  return out;
}
