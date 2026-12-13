/**
 * Spec 02 AC2.2: the registered documents grouped by type, with pages and status. Input is the engine
 * catalogue (dpr_catalog documents). Group order is fixed so an officer always finds the same thing in the
 * same place; a group with no registered document is kept and says so (e.g. no cost estimate received).
 * Owner 13 Dec 2026: the BOQ cost workbook is a catalogue document too (format xlsx, page_count = sheets); it has no
 * PDF page viewer, so it opens on the Evaluation Centre BOQ tab. Pure, Node-testable.
 */
import {evalHref} from '../routes.ts';

export type CatalogDoc = {id: string; filename: string; doc_type: string; revision_label: string; page_count: number; processing_status: string;
  facts?: number; format?: string};

export type GroupId = 'main' | 'traffic' | 'pavement' | 'schedules' | 'drawings' | 'cost' | 'other';
export const SOURCE_GROUPS: {id: GroupId; label: string}[] = [
  {id: 'main', label: 'Main report'},
  {id: 'traffic', label: 'Traffic'},
  {id: 'pavement', label: 'Pavement'},
  {id: 'schedules', label: 'Schedules A–D'},
  {id: 'drawings', label: 'Drawings'},
  {id: 'cost', label: 'Cost'},
  {id: 'other', label: 'Other documents'},
];

export function groupOf(docType: string): GroupId {
  const t = docType.toLowerCase();
  if (t === 'main_report' || t === 'main') return 'main';
  if (t.startsWith('traffic')) return 'traffic';
  if (t.startsWith('pavement')) return 'pavement';
  if (/^schedule_[a-h]$/.test(t)) return 'schedules';
  if (t.includes('drawing') || t === 'plan_profile' || t.startsWith('tcs')) return 'drawings';
  if (t.includes('cost') || t.includes('boq') || t.includes('estimate')) return 'cost';
  return 'other';
}

/** "Technical Schedules (PDF Files)__Schedule A (X).pdf" -> "Schedule A (X)". The full name stays in the title attribute. */
export const shortDocName = (filename: string) => filename.replace(/^.*__/, '').replace(/\.(pdf|xlsx|pptx)$/i, '').trim();

export type DocKind = 'pdf' | 'xlsx' | 'pptx';
/** Format from the catalogue (source_documents.format); older catalogues without it fall back to the file extension. */
export function kindOf(d: {format?: string; filename: string}): DocKind {
  const f = (d.format || d.filename.match(/\.(pdf|xlsx|pptx)$/i)?.[1] || 'pdf').toLowerCase();
  return f === 'xlsx' || f === 'pptx' ? f : 'pdf';
}
/** What page_count counts for this kind: PDF pages, workbook sheets, deck slides. */
export const unitOf = (kind: DocKind, n: number) => `${kind === 'xlsx' ? 'sheet' : kind === 'pptx' ? 'slide' : 'page'}${n === 1 ? '' : 's'}`;

const STATUS: Record<string, string> = {ingested: 'Read', registered: 'Registered, not read yet', failed: 'Could not be read', processing: 'Being read'};
// A workbook is read by the BOQ checks, not by PDF ingestion: ingested = the BOQ checks read this revision.
const WORKBOOK_STATUS: Record<string, string> = {ingested: 'Checked on the BOQ tab', registered: 'Registered, BOQ check not run yet'};
export const statusLabel = (s: string, kind: DocKind = 'pdf') => (kind === 'xlsx' ? WORKBOOK_STATUS[s] : undefined) ?? STATUS[s] ?? s;

export type SourceDoc = {id: string; name: string; filename: string; type: string; revision: string; pages: number; status: string; ok: boolean;
  kind: DocKind; unit: string; fallback?: boolean};
export type SourceGroup = {id: GroupId; label: string; docs: SourceDoc[]; pages: number};

/** Where Open goes: a workbook opens on the BOQ tab (no PDF page viewer for xlsx); null = the evidence viewer at page 1. */
export const openHref = (projectId: string, d: Pick<SourceDoc, 'kind'>): string | null => (d.kind === 'xlsx' ? evalHref(projectId, 'boq') : null);

export function toSourceDoc(d: CatalogDoc): SourceDoc {
  const kind = kindOf(d);
  return {id: d.id, name: shortDocName(d.filename), filename: d.filename, type: d.doc_type, revision: d.revision_label,
    pages: d.page_count, status: statusLabel(d.processing_status, kind), ok: d.processing_status === 'ingested', kind, unit: unitOf(kind, d.page_count)};
}

export function groupSources(docs: CatalogDoc[]): SourceGroup[] {
  const groups = SOURCE_GROUPS.map(g => ({...g, docs: [] as SourceDoc[], pages: 0}));
  for (const d of docs) {
    const g = groups.find(x => x.id === groupOf(d.doc_type))!;
    const s = toSourceDoc(d);
    g.docs.push(s);
    if (s.kind === 'pdf') g.pages += d.page_count || 0;  // sheets and slides are not pages
  }
  for (const g of groups) g.docs.sort((a, b) => a.type.localeCompare(b.type) || a.name.localeCompare(b.name));
  // "Other" only appears when something is in it; every named group stays, empty or not.
  return groups.filter(g => g.id !== 'other' || g.docs.length);
}

/** Header line numbers: documents, PDF pages, and the workbooks with their sheets (counted apart, never as pages). */
export function sourceTotals(groups: SourceGroup[]): {documents: number; pdfs: number; pages: number; workbooks: number; sheets: number} {
  const all = groups.flatMap(g => g.docs);
  const books = all.filter(d => d.kind === 'xlsx');
  const pdfs = all.filter(d => d.kind === 'pdf');
  return {documents: all.length, pdfs: pdfs.length, pages: pdfs.reduce((n, d) => n + (d.pages || 0), 0),
    workbooks: books.length, sheets: books.reduce((n, d) => n + (d.pages || 0), 0)};
}

export function totalsText(t: ReturnType<typeof sourceTotals>): string {
  const docs = `${t.documents} document${t.documents === 1 ? '' : 's'} registered, ${t.pages.toLocaleString('en-IN')} pages`;
  if (!t.workbooks) return docs;
  return `${t.documents} document${t.documents === 1 ? '' : 's'} registered: ${t.pages.toLocaleString('en-IN')} pages in ${t.pdfs} PDF${t.pdfs === 1 ? '' : 's'}, ${t.sheets.toLocaleString('en-IN')} sheets in ${t.workbooks} workbook${t.workbooks === 1 ? '' : 's'}`;
}

/**
 * Fallback only (catalogue has no cost document): the workbook the BOQ tools last read, from GET /api/dpr/boq
 * findings.workbook ({path, sha256, sheets}). Returns null when the catalogue already lists a cost document or there is none.
 */
export function boqFallbackDoc(groups: SourceGroup[] | null, findings: {workbook?: {path?: string; sheets?: number; sha256?: string} | null; run_at?: string | null} | null): SourceDoc | null {
  if (!groups || groups.find(g => g.id === 'cost')?.docs.length) return null;
  const w = findings?.workbook;
  if (!w?.path) return null;
  const sheets = Number(w.sheets) || 0;
  return {id: `boq:${w.sha256 ?? w.path}`, name: shortDocName(String(w.path)), filename: String(w.path), type: 'cost_estimate', revision: '—',
    pages: sheets, status: statusLabel('ingested', 'xlsx'), ok: true, kind: 'xlsx', unit: unitOf('xlsx', sheets), fallback: true};
}

/** Groups with the fallback workbook placed in Cost (no-op when there is none). */
export function withFallback(groups: SourceGroup[], fb: SourceDoc | null): SourceGroup[] {
  return fb ? groups.map(g => (g.id === 'cost' ? {...g, docs: [...g.docs, fb]} : g)) : groups;
}
