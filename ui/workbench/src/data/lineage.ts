/**
 * Local snapshot from `python -m hyperion_extract.cli export-workbench <project> public/data/hyperion-workbench.json`.
 * The file holds project data: it lives under public/data/ (git-ignored), never in git.
 * Pure functions only (no React) so they can be tested with plain Node.
 */
import type {EvidenceSource} from '../evidence/EvidenceChip';

export type SnapshotEvidence = {
  document: string;
  /** core.document_revisions.id (absent in snapshots exported before A20). */
  doc_id?: string | null;
  revision: string;
  revision_sha256: string;
  pdf_page_index: number;
  printed_page: string | null;
  label: string;
  raw_value: string | null;
  normalized_value: number | string | null;
  unit: string | null;
  /** Normalised 0..1, top-left origin, rotation applied; null when the fact has no region. */
  bbox?: number[] | null;
  fact_status: string;
  engine: string | null;
  extraction_mode: string | null;
  applicability: string | null;
};
export type SnapshotFinding = {
  id: string;
  state: string;
  severity: 'info' | 'warning' | 'error';
  message: string;
  review_status: 'open' | 'accepted' | 'modified' | 'rejected';
  rule_id: string;
  rule_version: string;
  title: string;
  module: 'T2P' | 'TCS';
  approval_status: string;
  internal_consistency: boolean;
  /** edition_id = standards.editions.id: the standard PDF the clause pane opens (GET /api/dpr/doc/<id>); absent in older snapshots. */
  clause: {standard: string; edition: string; clause_no: string; page: number | null; edition_id?: string | null} | null;
  evidence: SnapshotEvidence[];
  lineage_problem: string | null;
};
export type Snapshot = {
  schema: 'hyperion.workbench.v1';
  project: string;
  sample: boolean;
  summary: {findings: number; by_state: Record<string, number>; lineage_violations: number};
  findings: SnapshotFinding[];
};

export const SNAPSHOT_URL = '/data/hyperion-workbench.json';

/** Accept only a v1 snapshot; anything else means "no live data" and the screens stay on samples. */
export function parseSnapshot(raw: unknown): Snapshot | null {
  if (!raw || typeof raw !== 'object') return null;
  const s = raw as Partial<Snapshot>;
  if (s.schema !== 'hyperion.workbench.v1' || typeof s.project !== 'string' || !Array.isArray(s.findings)) return null;
  return s as Snapshot;
}

/** Evidence chip for one fact: document · p.N (1-based) · label = value. */
export function toSource(e: SnapshotEvidence): EvidenceSource {
  const value = [e.raw_value, e.unit].filter(Boolean).join(' ');
  return {doc: `${e.document} (${e.revision})`, page: e.pdf_page_index + 1, printed: e.printed_page, cell: value ? `${e.label} = ${value}` : e.label,
    docId: e.doc_id ?? null, bbox: e.bbox ?? null};
}

export type LineageStep = {kind: 'Extracted' | 'Applicability' | 'Rule' | 'Result' | 'Officer' | 'Problem'; text: string; source?: EvidenceSource};

/** The chain ARCHITECTURE §12 requires: fact (doc, revision SHA, page, engine/mode) -> applicability -> rule + clause -> result -> officer. */
export function lineageSteps(f: SnapshotFinding): LineageStep[] {
  const steps: LineageStep[] = f.evidence.map(e => ({
    kind: 'Extracted' as const,
    text: `${e.label}: ${e.raw_value ?? '—'} · rev ${e.revision_sha256.slice(0, 12)} · ${e.engine ?? 'manual'}${e.extraction_mode ? ` (${e.extraction_mode})` : ''} · fact ${e.fact_status}`,
    source: toSource(e),
  }));
  const appl = f.evidence.find(e => e.applicability)?.applicability;
  if (appl) steps.push({kind: 'Applicability', text: appl});
  const clause = f.clause ? ` · ${f.clause.edition} cl. ${f.clause.clause_no}${f.clause.page ? ` (p.${f.clause.page})` : ''}` : ' · internal consistency (no clause)';
  steps.push({kind: 'Rule', text: `${f.rule_id}@${f.rule_version} ${f.title}${clause} · rule ${f.approval_status}`});
  steps.push({kind: 'Result', text: `${f.state}: ${f.message}`});
  steps.push({kind: 'Officer', text: f.review_status === 'open' ? 'Decision required' : f.review_status});
  if (f.lineage_problem) steps.push({kind: 'Problem', text: `Lineage incomplete: ${f.lineage_problem} (UNVERIFIED)`});
  return steps;
}

/** Mock/replay extraction is labelled; nothing implies a hardware run. */
export function extractionLabel(f: SnapshotFinding): string {
  const modes = [...new Set(f.evidence.map(e => e.extraction_mode).filter(Boolean))];
  return modes.length ? `extraction: ${modes.join(', ')}` : 'extraction: manual/text layer';
}
