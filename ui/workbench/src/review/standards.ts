/**
 * Spec 02 AC2.6 / AC2.7. Pure, Node-testable.
 *  - checkSides: every check row names its two sides from sideLabels.ts (spec 12, item 1 owner 13 Dec 2026):
 *    "Report says" (the values read from the DPR, with page) and "IRC requires" (the IRC/MoRTH clause or governing
 *    code it is judged against), or, for a cross-document check (no clause, no code), each side named by its document
 *    ("Compared with" when both values come from one document). Never "A" / "B".
 *  - missingStandards: codes cited in the check's clause, title or message that the Knowledge Base does not hold.
 *    A code with an edition (IRC:58-2015) must match an edition in the library; a bare code (IRC:58) matches any
 *    edition of that standard.
 */
import type {Check} from './areas.ts';
import type {EvidenceSource} from '../evidence/source.ts';
import {COMPARED_WITH, DPR, MUST_AGREE, docRole, docSide, referenceName, referenceRequires, requiresLabel} from './sideLabels.ts';

const CODE = /\b(IRC|MoRTH|MORTH)\s*:\s*((?:SP\s*:\s*)?\d+)(?:\s*[-–]\s*(\d{4}))?/gi;

/** Normalised code: "IRC:SP:84-2019", "IRC:37". */
export function normCode(issuer: string, num: string, year?: string): string {
  const i = /^morth$/i.test(issuer) ? 'MoRTH' : 'IRC';
  const n = num.replace(/\s+/g, '').toUpperCase().replace(/^SP:/, 'SP:');
  return `${i}:${n}${year ? `-${year}` : ''}`;
}

export function citedCodes(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(CODE)) out.push(normCode(m[1], m[2], m[3]));
  return [...new Set(out)];
}

export type Library = {editions: string[]; standards: string[]};

/** Library from the catalogue: standard_id "IRC:37", edition "IRC:37-2018". */
export function libraryOf(standards: {standard_id: string; edition: string}[] | null | undefined): Library {
  const norm = (s: string) => citedCodes(s)[0] ?? s;
  return {editions: (standards ?? []).map(s => norm(s.edition)), standards: (standards ?? []).map(s => norm(s.standard_id).replace(/-\d{4}$/, ''))};
}

export function inLibrary(code: string, lib: Library): boolean {
  if (/-\d{4}$/.test(code)) return lib.editions.includes(code);
  return lib.standards.includes(code) || lib.editions.some(e => e.startsWith(`${code}-`));
}

/** basis: the governing-code line the register gives the rule (register.ts proposedSeverity), when there is one. */
export function missingStandards(c: Pick<Check, 'clause' | 'title' | 'message'>, lib: Library, basis = ''): string[] {
  return citedCodes([c.clause ?? '', c.title, c.message, basis].join(' ')).filter(code => !inLibrary(code, lib));
}

const FIELD: Record<string, string> = {label: 'row', sr: 'row', from: 'from', to: 'to', length: 'length', tcs_id: 'TCS id', table: '', type: 'type', group: 'group', ref: 'ref', count: 'count'};

/**
 * A structured fact (a table row stored as JSON) read as words, keeping every value as extracted:
 * 'xdoc.tcs_ref_row X_SB_p026-r1' + '{"label":"1","from":"116+670","to":"120+620","tcs_id":""}' -> 'tcs ref row: row 1 · from 116+670 · to 120+620 · TCS id (blank)'.
 * Plain values pass through unchanged.
 */
export function valueText(label: string, value: string): string {
  const name = label.split(' ')[0].replace(/^.*\./, '').replace(/_/g, ' ');
  let obj: Record<string, unknown> | null = null;
  if (/^\s*\{/.test(value)) { try { const o = JSON.parse(value); if (o && typeof o === 'object' && !Array.isArray(o)) obj = o; } catch { obj = null; } }
  if (!obj) return `${label}: ${value}`;
  const parts: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    if (k === 'fid' || !(k in FIELD)) continue;
    const s = v === null || v === undefined ? '' : String(v).trim();
    const f = FIELD[k];
    parts.push(f ? (s ? `${f} ${s}` : `${f} (blank)`) : s);
  }
  return `${name}: ${parts.filter(Boolean).join(' · ')}`;
}

export type DprSide = {label: string; items: SideItem[]; empty?: string};
type SideItem = {text: string; source: EvidenceSource};
/**
 * Second column: the standard the check is judged against ("IRC requires"), or, for a cross-document / consistency
 * check, the value it must agree with, labelled by its document (item 1, owner 13 Dec 2026).
 */
export type StandardSide =
  | {kind: 'standard'; label: string; text: string; note?: string}
  | {kind: 'compare'; label: string; items: SideItem[]; note: string};

/**
 * The two sides of a check. Report says: the values read from the DPR (up to two, each with its page).
 * IRC requires: the code clause, or the governing code when no clause is linked yet (single-document checks).
 * A cross-document check (two documents, no clause) names each side by its document; a single-document check
 * with no clause or code keeps "Compared with" for the second value.
 */
/**
 * Rules whose checks compare a report value with a Schedule value (at least one check cites both sides), from data.
 * A check of such a rule that cites only the Schedule (the report has no row) still reads "Report says / Schedule B
 * requires"; a rule that only reads the Schedule (a summary inside it) does not.
 */
export function reportVsScheduleRules(checks: Pick<Check, 'ruleId' | 'values'>[]): Set<string> {
  const isRef = (v: Check['values'][number]) => !!referenceName(docRole(v.value));
  return new Set(checks.filter(c => c.values.some(isRef) && c.values.some(v => !isRef(v))).map(c => c.ruleId));
}

export function checkSides(c: Pick<Check, 'values' | 'clause'> & {ruleId?: string}, basis = '', max = 2, vsSchedule: Set<string> | null = null): {dpr: DprSide; standard: StandardSide} {
  const items = c.values.slice(0, max).map(v => ({text: valueText(v.label, v.value), source: v.source}));
  const codes = citedCodes(basis);
  const agree = c.values.length > 1 ? 'the DPR values must agree with each other' : 'consistency check within the DPR';
  if (c.clause) return {dpr: {label: DPR, items}, standard: {kind: 'standard', label: requiresLabel(c.clause), text: c.clause}};
  // Report vs Schedule (owner 13 Dec 2026): the Schedule side is what the report is checked against, so it sits right.
  const refName = (v: Check['values'][number]) => referenceName(docRole(v.value));
  const refs = c.values.filter(v => refName(v));
  if (refs.length && (refs.length < c.values.length || (!!c.ruleId && !!vsSchedule?.has(c.ruleId)))) {
    const name = refName(refs[0])!;
    const mk = (v: Check['values'][number]) => ({text: valueText(v.label, v.value), source: v.source});
    return {dpr: {label: DPR, items: c.values.filter(v => !refName(v)).slice(0, max).map(mk), empty: 'No row in the report'},
      standard: {kind: 'compare', label: referenceRequires(name), items: refs.slice(0, max).map(mk), note: `the report must match ${name}`}};
  }
  const [a, b] = items;
  const crossDoc = !!a && !!b && docSide(a.source.doc) !== docSide(b.source.doc);
  if (codes.length && !crossDoc) return {dpr: {label: DPR, items}, standard: {kind: 'standard', label: requiresLabel(codes[0]), text: codes.join(' / '), note: `governing code, no clause linked yet; ${agree}`}};
  // Cross-document / consistency check: each side is named by its document; same document twice keeps "Compared with".
  const first = docSide(a?.source.doc);
  const second = b ? (docSide(b.source.doc) === first ? COMPARED_WITH : docSide(b.source.doc)) : COMPARED_WITH;
  return {dpr: {label: a ? first : DPR, items: items.slice(0, 1)},
    standard: {kind: 'compare', label: second, items: items.slice(1),
      note: `${c.values.length > 1 ? MUST_AGREE : 'consistency check within the DPR'}${codes.length ? ` (governing code ${codes.join(' / ')})` : ''}`}};
}
