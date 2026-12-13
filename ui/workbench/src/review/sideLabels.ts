/**
 * Spec 12 (W3.5): the one place side labels are written. Every screen that names the two sides of a check
 * (Evaluation Centre rows, finding decision panes, IRC checks columns) imports its words from here.
 * Pure, Node-testable. Wording (owner 13 Dec 2026): "Report says" / "IRC requires" for report-vs-IRC checks; a
 * cross-document check names each side by its document.
 */
import type {SnapshotEvidence, SnapshotFinding} from '../data/lineage.ts';
import {shortDoc} from './evalFilter.ts';

/**
 * Item 1 (owner 13 Dec 2026): a report-vs-IRC check reads "Report says" (the DPR value with its page) against
 * "IRC requires" (clause and limit); a cross-document check (report vs report) names each side by its document.
 * DPR / STANDARD keep their spec 12 names so every importer follows the new words.
 */
export const REPORT_SAYS = 'Report says';
export const IRC_REQUIRES = 'IRC requires';
export const DPR = REPORT_SAYS;
export const STANDARD = IRC_REQUIRES;
export const COMPARED_WITH = 'Compared with';
/** Note on a consistency check: nothing is judged against a standard. */
export const MUST_AGREE = 'these DPR values must agree';

/**
 * Owner rule (13 Dec 2026): left = the report, right = what it is checked against (a schedule or a standard).
 * A structured fact names the document role it was read from ({"doc": "schedule_b"}); a contract Schedule role
 * makes that side the reference. From data only, never from the file name.
 */
export function docRole(raw: string | null | undefined): string | null {
  if (!raw || !/^\s*\{/.test(raw)) return null;
  try { const d = (JSON.parse(raw) as {doc?: unknown}).doc; return typeof d === 'string' && d.trim() ? d.trim() : null; } catch { return null; }
}
/** 'schedule_b' -> 'Schedule B' (same words as the sidecar's structures.doc_role_label); null for a report role. */
export function referenceName(role: string | null | undefined): string | null {
  const m = /^schedule_([a-z])$/i.exec(role ?? '');
  return m ? `Schedule ${m[1].toUpperCase()}` : null;
}
/** "Schedule B requires": the reference side of a report-vs-schedule check. */
export const referenceRequires = (name: string): string => `${name} requires`;

/** "IRC requires" for an IRC clause or code; "MoRTH requires" when the code is MoRTH's. */
export const requiresLabel = (code: string | null | undefined): string => (/\bmorth\b/i.test(code ?? '') ? 'MoRTH requires' : IRC_REQUIRES);

/** A cross-document side is named by its document (short name, revision kept). */
export const docSide = (doc: string | null | undefined): string => (doc ? shortDoc(doc) || doc : REPORT_SAYS);

/** IRC checks table columns; the narrow-screen stacked rows (data-label) use the same words. */
export const IRC_COLUMNS = {value: REPORT_SAYS, requires: IRC_REQUIRES, result: 'Result', page: 'Report page'} as const;

export type PaneSide =
  | {kind: 'dpr'; evidence: Pick<SnapshotEvidence, 'document' | 'revision' | 'pdf_page_index'>; role?: 'report' | 'document'; where?: string | null; lead?: string}
  | {kind: 'standard'; clause: Pick<NonNullable<SnapshotFinding['clause']>, 'edition' | 'clause_no' | 'page'>};

/**
 * Caption of a source pane, from data only (never from the file name):
 *  report-vs-IRC: the DPR page -> "Report says · <short doc> <revision> · p. N";
 *  cross-document (role 'document'): "<short doc> <revision> · p. N" ("· Table 6-2 ·" before the page when the fact names its table);
 *  the clause -> "IRC requires · <edition> cl. <no> · p. N".
 */
export function paneCaption(p: PaneSide): string {
  if (p.kind === 'standard') {
    const c = p.clause;
    return [requiresLabel(c.edition), `${c.edition} cl. ${c.clause_no}`, c.page ? `p. ${c.page}` : null].filter(Boolean).join(' · ');
  }
  const e = p.evidence;
  const doc = [shortDoc(e.document) || e.document, e.revision].filter(Boolean).join(' ');
  return [p.lead ?? (p.role === 'document' ? null : REPORT_SAYS), doc, p.where || null, `p. ${e.pdf_page_index + 1}`].filter(Boolean).join(' · ');
}
