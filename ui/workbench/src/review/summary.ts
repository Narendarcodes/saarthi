/**
 * Spec 02 AC2.1: two sentences on what the DPR is, built only from extracted facts (sidecar project_facts.py,
 * fact keys project.*). Every value carries its source (document, page). A value that was not extracted is
 * written as "<what>: not found in the DPR", never guessed or filled from elsewhere. Pure, Node-testable.
 */
import type {EvidenceSource} from '../evidence/source.ts';

export const NOT_FOUND = 'not found in the DPR';

/** One row of dpr_facts (prefix project.). */
export type ProjectFact = {fact_key: string; raw_value: string | null; unit?: string | null; page: number; printed_page_label?: string | null;
  filename?: string | null; revision_label?: string | null; doc_id?: string | null; evidence?: {quote?: string}[] | null};

export type Piece = {text: string; value?: boolean; missing?: boolean; source?: EvidenceSource};
export type Summary = {sentences: {pieces: Piece[]; sources: EvidenceSource[]}[]; missing: string[]; found: number; total: number};

const LABEL: Record<string, string> = {
  'project.lanes_existing': 'existing lanes', 'project.lanes_proposed': 'proposed lanes', 'project.nh_no': 'NH number',
  'project.from': 'start point', 'project.to': 'end point', 'project.chainage_start': 'design chainage start',
  'project.chainage_end': 'design chainage end', 'project.state': 'state', 'project.report_stage': 'report stage',
  'project.report_date': 'report date', 'project.consultant': 'consultant', 'project.design_length': 'design length',
};
export const SUMMARY_KEYS = Object.keys(LABEL);

function sourceOf(f: ProjectFact): EvidenceSource {
  const doc = `${f.filename ?? 'DPR'}${f.revision_label ? ` (${f.revision_label})` : ''}`;
  const value = [f.raw_value, f.unit && f.unit !== 'lanes' ? f.unit : null].filter(Boolean).join(' ');
  return {doc, page: f.page, printed: f.printed_page_label ?? null, cell: `${LABEL[f.fact_key] ?? f.fact_key} = ${value}`, docId: f.doc_id ?? null};
}

export function buildSummary(facts: ProjectFact[]): Summary {
  const by = new Map<string, ProjectFact>();
  for (const f of facts) if (f.raw_value && f.raw_value.trim() && !by.has(f.fact_key)) by.set(f.fact_key, f);
  const missing: string[] = [];
  const used: string[] = [];
  const v = (key: string, fmt: (s: string) => string = s => s): Piece => {
    used.push(key);
    const f = by.get(key);
    if (!f) { missing.push(key); return {text: `${LABEL[key]}: ${NOT_FOUND}`, missing: true}; }
    return {text: fmt(f.raw_value!.trim()), value: true, source: sourceOf(f)};
  };
  const t = (text: string): Piece => ({text});

  const lanesE = by.get('project.lanes_existing'), lanesP = by.get('project.lanes_proposed');
  const s1: Piece[] = lanesE && lanesP
    ? [t('Upgrading the existing '), v('project.lanes_existing', s => `${s}-lane`), t(' highway to '), v('project.lanes_proposed', s => `${s} lanes`)]
    : [t('Upgrading the highway ('), v('project.lanes_existing'), t(', '), v('project.lanes_proposed'), t(')')];
  s1.push(t(' on '), v('project.nh_no'), t(' from '), v('project.from'), t(' to '), v('project.to'),
    t(', design chainage km '), v('project.chainage_start'), t(' to km '), v('project.chainage_end'), t(', in '), v('project.state'), t('.'));

  const s2: Piece[] = [t('This is the '), v('project.report_stage'), t(' dated '), v('project.report_date'), t(', prepared by '),
    v('project.consultant'), t('; design length '), v('project.design_length', s => `${s} km`), t('.')];

  const srcs = (ps: Piece[]) => {
    const seen = new Set<string>();
    return ps.flatMap(p => (p.source ? [p.source] : [])).filter(s => { const k = `${s.doc}|${s.page}`; if (seen.has(k)) return false; seen.add(k); return true; });
  };
  const keys = [...new Set(used)];
  return {sentences: [{pieces: s1, sources: srcs(s1)}, {pieces: s2, sources: srcs(s2)}], missing: [...new Set(missing)],
    found: keys.filter(k => by.has(k)).length, total: keys.length};
}

/** Plain text of the summary (tests, exports, screen readers). */
export function summaryText(s: Summary): string[] {
  return s.sentences.map(x => x.pieces.map(p => p.text).join(''));
}
