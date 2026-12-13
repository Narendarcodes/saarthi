/**
 * W2 Coverage map model (wireframes/doc.md W2; UI brief 6 Dec, slice 2). Pure functions, Node-testable.
 *
 * Rows are the officer's own index: the RFP volumes and EPC Schedules A to H, not our rule modules.
 * Columns are the six check families from the W2 wireframe.
 *
 * How a check lands in a cell (no new rule-prefix mapping; owner rule):
 *  - ROW: every document the check's evidence cites, matched by document name (ROWS[].docs).
 *  - COLUMN: the check's area from the existing categoryOf() (areas.ts), through AREA_FAMILY.
 *    The 'other' area has no fixed family: it counts as Cross-doc only when its evidence really spans
 *    two or more documents; otherwise it is listed as "checked, family not set" (never hidden).
 *  - Owner decisions (6 Dec 01:29 IST): a single-document XDOC-02 check (a summary count vs its own rows)
 *    is Completeness, and TCS-06 (every TCS id exists in the drawing register) is Completeness.
 *  - No hand-written N/A cells: a cell with no source makes no claim.
 *  - A cell with no check is NOT CHECKED (never shown as a pass). Item 5 (owner 13 Dec 2026): the grid shows only rows
 *    with at least one automated check (checkedRows); an empty cell in such a row is plain and neutral, and the rows
 *    with no automated check are one counted line, "N documents for manual review" (manualReview).
 *  - Proposed rules (TCS-C*, XDOC-*, T2P-08..12) are not expert-approved yet; they count only when the
 *    officer turns on "Include proposed rules" (off by default).
 */
import type {Area, Check, Result} from './areas.ts';

export type FamilyId = 'complete' | 'cross-doc' | 'code' | 'chainage' | 'qty-cost' | 'land';
export const FAMILIES: {id: FamilyId; label: string; blurb: string}[] = [
  {id: 'complete', label: 'Completeness', blurb: 'Required sections, tables and annexures are present'},
  {id: 'cross-doc', label: 'Cross-doc', blurb: 'The same value agrees across documents'},
  {id: 'code', label: 'Code', blurb: 'Values meet IRC / MoRTH clauses'},
  {id: 'chainage', label: 'Chainage', blurb: 'Chainage ranges are continuous and agree'},
  {id: 'qty-cost', label: 'Qty / cost', blurb: 'Quantities, rates and cost add up'},
  {id: 'land', label: 'Land / clearances', blurb: 'Land acquisition, forest and other clearances'},
];

/** Area (from categoryOf) -> family. null = no fixed family (see header). */
export const AREA_FAMILY: Record<Area, FamilyId | null> = {
  'traffic-pavement': 'cross-doc',
  'cross-sections': 'chainage',
  corridor: 'chainage',
  other: null,
};

export type RowGroup = 'Volumes' | 'Schedules';
export type CoverageRow = {id: string; group: RowGroup; label: string; docs: RegExp[]; note?: string};
const sch = (l: string) => new RegExp(`\\bsch(?:edule)?[\\s._-]*${l}\\b`, 'i');
export const ROWS: CoverageRow[] = [
  {id: 'vol-1', group: 'Volumes', label: 'Vol I Main Report', docs: [/main report/i]},
  {id: 'traffic', group: 'Volumes', label: 'Traffic Survey Report', docs: [/traffic survey/i]},
  {id: 'pavement', group: 'Volumes', label: 'Pavement Design Report', docs: [/pavement design/i]},
  {id: 'vol-2', group: 'Volumes', label: 'Vol II Structures', docs: [/\bvol(?:ume)?[\s._-]*(?:ii|2)\b/i, /structures? design/i]},
  {id: 'vol-3', group: 'Volumes', label: 'Vol III Materials', docs: [/\bvol(?:ume)?[\s._-]*(?:iii|3)\b/i, /material/i]},
  {id: 'vol-6-8', group: 'Volumes', label: 'Vol VI–VIII Rates, cost, BOQ', docs: [/\bvol(?:ume)?[\s._-]*(?:vi|vii|viii|6|7|8)\b/i, /\bboq\b/i, /cost estimate/i, /rate analysis/i]},
  {id: 'vol-9', group: 'Volumes', label: 'Vol IX Drawings', docs: [/\bvol(?:ume)?[\s._-]*(?:ix|9)\b/i, /drawings?/i]},
  {id: 'sch-a', group: 'Schedules', label: 'Sch A Site', docs: [sch('a')]},
  {id: 'sch-b', group: 'Schedules', label: 'Sch B Development', docs: [sch('b'), /\btcs schedule\b/i], note: 'includes the TCS schedule'},
  {id: 'sch-c', group: 'Schedules', label: 'Sch C Project facilities', docs: [sch('c')]},
  {id: 'sch-d', group: 'Schedules', label: 'Sch D Specifications', docs: [sch('d')]},
  {id: 'sch-e', group: 'Schedules', label: 'Sch E Maintenance', docs: [sch('e')], note: 'label unverified'},
  {id: 'sch-f', group: 'Schedules', label: 'Sch F Applicable permits', docs: [sch('f')], note: 'label unverified'},
  {id: 'sch-g', group: 'Schedules', label: 'Sch G Guarantees', docs: [sch('g')], note: 'label unverified'},
  {id: 'sch-h', group: 'Schedules', label: 'Sch H Payment weightages', docs: [sch('h')]},
];

/** Rules not yet expert-approved. The officer chooses whether they count. */
export function isProposedRule(ruleId: string): boolean {
  const id = ruleId.trim().toUpperCase();
  if (/^TCS-C\d/.test(id) || /^XDOC-/.test(id)) return true;
  const m = /^T2P-(\d+)/.exec(id);
  return !!m && Number(m[1]) >= 8 && Number(m[1]) <= 12;
}
export const isProposedCheck = (c: Check): boolean => c.proposed || isProposedRule(c.ruleId);

export function rowsOfDoc(doc: string): string[] {
  return ROWS.filter(r => r.docs.some(rx => rx.test(doc))).map(r => r.id);
}

export function docsOf(c: Check): string[] {
  return [...new Set(c.values.map(v => v.source.doc).filter(Boolean))];
}

/** Rule-level families set by the owner; they win over the area mapping. */
export const RULE_FAMILY: Record<string, FamilyId> = {'TCS-06': 'complete'};

export function familyOf(c: Check): FamilyId | null {
  const id = c.ruleId.trim().toUpperCase();
  if (RULE_FAMILY[id]) return RULE_FAMILY[id];
  const f = AREA_FAMILY[c.area];
  if (f) return f;
  if (docsOf(c).length >= 2) return 'cross-doc';
  return id === 'XDOC-02' ? 'complete' : null;
}

/** Worst first. A cell shows its worst result. */
const ORDER: Result[] = ['Failed', 'Needs review', "Couldn't confirm", 'Passed'];
export type CellStatus = Result | 'Not checked';

export type CoverageCell = {rowId: string; family: FamilyId; checks: Check[]; status: CellStatus; counts: Record<Result, number>};
export type Unplaced = {check: Check; reason: 'no-family' | 'no-row'; docs: string[]};
export type Coverage = {
  rows: CoverageRow[];
  cells: Map<string, CoverageCell>;
  unplaced: Unplaced[];
  /** Checks counted (after the proposed toggle) and how many proposed ones the toggle left out. */
  counted: number;
  excludedProposed: number;
  rowsWithoutCoverage: string[];
  /** Item 5: rows with at least one automated check, in ROWS order (the only rows the grid draws). */
  checkedRows: CoverageRow[];
  /** Item 5: how many rows have no automated check (= rowsWithoutCoverage.length), for "N documents for manual review". */
  manualReview: number;
};

export const cellKey = (rowId: string, family: FamilyId) => `${rowId}|${family}`;

function zero(): Record<Result, number> {
  return {Failed: 0, 'Needs review': 0, "Couldn't confirm": 0, Passed: 0};
}

export function buildCoverage(checks: Check[], opts: {includeProposed: boolean}): Coverage {
  const cells = new Map<string, CoverageCell>();
  for (const r of ROWS) for (const f of FAMILIES) cells.set(cellKey(r.id, f.id), {rowId: r.id, family: f.id, checks: [], status: 'Not checked', counts: zero()});
  const unplaced: Unplaced[] = [];
  let counted = 0, excludedProposed = 0;
  for (const c of checks) {
    if (!opts.includeProposed && isProposedCheck(c)) { excludedProposed++; continue; }
    counted++;
    const docs = docsOf(c);
    const fam = familyOf(c);
    const rows = [...new Set(docs.flatMap(rowsOfDoc))];
    if (!fam) { unplaced.push({check: c, reason: 'no-family', docs}); continue; }
    if (!rows.length) { unplaced.push({check: c, reason: 'no-row', docs}); continue; }
    for (const r of rows) {
      const cell = cells.get(cellKey(r, fam))!;
      cell.checks.push(c);
      cell.counts[c.result]++;
    }
  }
  for (const cell of cells.values()) {
    if (cell.checks.length) cell.status = ORDER.find(r => cell.counts[r] > 0)!;
  }
  const rowsWithoutCoverage = ROWS.filter(r => FAMILIES.every(f => cells.get(cellKey(r.id, f.id))!.status === 'Not checked')).map(r => r.id);
  const checkedRows = ROWS.filter(r => !rowsWithoutCoverage.includes(r.id));
  return {rows: ROWS, cells, unplaced, counted, excludedProposed, rowsWithoutCoverage, checkedRows, manualReview: rowsWithoutCoverage.length};
}

/** "1 document for manual review" / "N documents for manual review" (N from buildCoverage, never typed). */
export const manualReviewLine = (n: number) => `${n} document${n === 1 ? '' : 's'} for manual review`;

/** One-line plain-words summary of a cell, used as its text and accessible name. */
export function cellSummary(cell: CoverageCell): string {
  if (cell.status === 'Not checked') return 'Not checked';
  const n = cell.checks.length;
  const bad = cell.counts.Failed + cell.counts['Needs review'];
  if (cell.status === 'Passed') return `${n} passed`;
  if (cell.status === "Couldn't confirm") return `${cell.counts["Couldn't confirm"]} of ${n} unconfirmed`;
  return `${bad} of ${n} open`;
}
