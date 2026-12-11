/**
 * Spec 12 (W3.5): the one place side labels are written. Every screen that names the two sides of a check
 * (Evaluation Centre rows, finding decision panes, IRC checks columns) imports its words from here.
 * Pure, Node-testable. Wording kept as live on 10 Dec ("DPR" / "Standard"); "Compared with" for a consistency
 * check (spec 12 default, owner wording still open).
 */
import type {SnapshotEvidence, SnapshotFinding} from '../data/lineage.ts';
import {shortDoc} from './evalFilter.ts';

export const DPR = 'DPR';
export const STANDARD = 'Standard';
export const COMPARED_WITH = 'Compared with';
/** Note on a consistency check: nothing is judged against a standard. */
export const MUST_AGREE = 'these DPR values must agree';

/** IRC checks table columns; the narrow-screen stacked rows (data-label) use the same words. */
export const IRC_COLUMNS = {value: 'DPR value', requires: 'Standard requires', result: 'Result', page: 'DPR page'} as const;

export type PaneSide =
  | {kind: 'dpr'; evidence: Pick<SnapshotEvidence, 'document' | 'revision' | 'pdf_page_index'>}
  | {kind: 'standard'; clause: Pick<NonNullable<SnapshotFinding['clause']>, 'edition' | 'clause_no' | 'page'>};

/**
 * Caption of a source pane, from data only (never from the file name):
 *  a pane built from finding.evidence is a DPR page -> "DPR · <short doc> <revision> · p. N";
 *  the clause pane -> "Standard · <edition> cl. <no> · p. N".
 */
export function paneCaption(p: PaneSide): string {
  if (p.kind === 'standard') {
    const c = p.clause;
    return [STANDARD, `${c.edition} cl. ${c.clause_no}`, c.page ? `p. ${c.page}` : null].filter(Boolean).join(' · ');
  }
  const e = p.evidence;
  return [DPR, [shortDoc(e.document) || e.document, e.revision].filter(Boolean).join(' '), `p. ${e.pdf_page_index + 1}`].join(' · ');
}
