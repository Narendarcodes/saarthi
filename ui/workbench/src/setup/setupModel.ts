/**
 * Spec 03: what the New project screen shows for each imported document, and the completeness line.
 * Pure functions only (Node-testable). Data comes from /api/dpr/setup (sidecar dpr_setup_* tools).
 */
export const DOC_TYPES = [
  ['main_report', 'Main report'], ['traffic_report', 'Traffic report'], ['pavement_report', 'Pavement design report'],
  ['schedule_a', 'Schedule A'], ['schedule_b', 'Schedule B'], ['schedule_c', 'Schedule C'], ['schedule_d', 'Schedule D'],
  ['plan_profile', 'Plan & profile'], ['tcs_drawing', 'Typical cross sections'], ['tcs_schedule', 'TCS schedule'],
  ['cost_estimate', 'Cost estimate'], ['other', 'Other'],
] as const;
export type DocType = (typeof DOC_TYPES)[number][0];
export const typeLabel = (t: string) => DOC_TYPES.find(([id]) => id === t)?.[1] ?? t;

export type SetupDoc = {revision_id: string; file: string; pages: number | null; doc_type: string; status: string;
  confidence: number | null; basis: string | null; evidence: {page: number | null; quote: string; source?: string}[]; by: string | null; error?: string};
export type Completeness = {complete: boolean; reasons: string[]; documents: number; pending: number};
export type SetupProject = {id: string; name: string; setup: {nh?: string | null; state?: string | null; from_km?: number; to_km?: number} | null;
  completeness: Completeness};

export type DocRow = {id: string; file: string; pages: string; type: string; typeLabel: string; who: string; confidence: string;
  basis: string; quote: string | null; page: number | null; needsCheck: boolean};

export function docRow(d: SetupDoc): DocRow {
  const needsCheck = d.status === 'needs_officer';
  const ev = d.evidence?.find(e => e.source !== 'filename') ?? d.evidence?.[0] ?? null;
  return {
    id: d.revision_id, file: d.file, pages: d.pages == null ? '—' : String(d.pages), type: d.doc_type, typeLabel: typeLabel(d.doc_type),
    who: d.by === 'officer' ? 'Set by officer' : d.by === 'legacy' ? 'Registered earlier' : needsCheck ? 'Needs your check' : 'Saarthi',
    confidence: d.confidence == null ? '—' : `${Math.round(d.confidence * 100)}%`,
    basis: d.basis ?? '—', quote: ev?.quote ?? null, page: ev?.page ?? null, needsCheck,
  };
}

export function completenessLine(c: Completeness | null): {label: 'Complete' | 'Incomplete'; text: string} {
  if (!c) return {label: 'Incomplete', text: 'No documents imported'};
  return c.complete ? {label: 'Complete', text: `${c.documents} document${c.documents === 1 ? '' : 's'} classified. Checks can run.`}
    : {label: 'Incomplete', text: c.reasons.join(' · ')};
}

/** Client-side form check before POST (the sidecar checks again). */
export function formErrors(f: {name: string; from_km: string; to_km: string}): string[] {
  const out: string[] = [];
  if (!f.name.trim()) out.push('Project name is required');
  const a = f.from_km.trim(), b = f.to_km.trim();
  if (a && Number.isNaN(Number(a))) out.push('Chainage from must be a number in km');
  if (b && Number.isNaN(Number(b))) out.push('Chainage to must be a number in km');
  if (a && b && Number(b) <= Number(a)) out.push("Chainage 'to' must be after 'from'");
  return out;
}
