/**
 * Spec 02 AC2.2: the registered documents grouped by type, with pages and status. Input is the engine
 * catalogue (dpr_catalog documents). Group order is fixed so an officer always finds the same thing in the
 * same place; a group with no registered document is kept and says so (e.g. no cost estimate received).
 * Pure, Node-testable.
 */
export type CatalogDoc = {id: string; filename: string; doc_type: string; revision_label: string; page_count: number; processing_status: string; facts?: number};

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
export const shortDocName = (filename: string) => filename.replace(/^.*__/, '').replace(/\.pdf$/i, '').trim();

const STATUS: Record<string, string> = {ingested: 'Read', registered: 'Registered, not read yet', failed: 'Could not be read', processing: 'Being read'};
export const statusLabel = (s: string) => STATUS[s] ?? s;

export type SourceDoc = {id: string; name: string; filename: string; type: string; revision: string; pages: number; status: string; ok: boolean};
export type SourceGroup = {id: GroupId; label: string; docs: SourceDoc[]; pages: number};

export function groupSources(docs: CatalogDoc[]): SourceGroup[] {
  const groups = SOURCE_GROUPS.map(g => ({...g, docs: [] as SourceDoc[], pages: 0}));
  for (const d of docs) {
    const g = groups.find(x => x.id === groupOf(d.doc_type))!;
    g.docs.push({id: d.id, name: shortDocName(d.filename), filename: d.filename, type: d.doc_type, revision: d.revision_label,
      pages: d.page_count, status: statusLabel(d.processing_status), ok: d.processing_status === 'ingested'});
    g.pages += d.page_count || 0;
  }
  for (const g of groups) g.docs.sort((a, b) => a.type.localeCompare(b.type) || a.name.localeCompare(b.name));
  // "Other" only appears when something is in it; every named group stays, empty or not.
  return groups.filter(g => g.id !== 'other' || g.docs.length);
}
