/**
 * Ask sidebar -> read-only dpr_* tools, deterministic (no model). Pure functions, Node-testable.
 * planQuestion picks one tool from the question; toParts maps the tool result to registered
 * answer parts. Every part carries sources from the result; a part without them renders UNVERIFIED.
 */
import type {AnswerPart} from './answerRegistry';
import type {EvidenceSource} from '../evidence/EvidenceChip';
import {toSource, type SnapshotFinding} from '../data/lineage.ts';
import type {FindingSeverity} from '../evidence/severity';

export type AskContext = {project: string | null; edition: string};
export type ToolCall = {name: 'dpr_findings' | 'dpr_standards_search' | 'dpr_evidence_search'; args: Record<string, unknown>};

const STANDARDS = /\b(clause|cl\.|irc|morth|standard|code says|as per)\b/i;
const FINDINGS = /\b(finding|findings|decision|decide|fail|failed|review|priority|first|issues?|observations?)\b/i;

/** Pick the tool. Null when a project-scoped tool is needed but no project is configured. */
export function planQuestion(q: string, ctx: AskContext): ToolCall | null {
  if (STANDARDS.test(q)) return {name: 'dpr_standards_search', args: {query: q, edition: ctx.edition}};
  if (!ctx.project) return null;
  if (FINDINGS.test(q)) return {name: 'dpr_findings', args: {project: ctx.project}};
  return {name: 'dpr_evidence_search', args: {project: ctx.project, query: q}};
}

const SEV: Record<string, FindingSeverity> = {error: 'Critical', warning: 'Major', info: 'Advisory'};
const RANK: Record<FindingSeverity, number> = {Critical: 0, Major: 1, Minor: 2, Advisory: 3};

type SearchHit = {clause_no: string | null; page: number | null; chunk_type: string; text: string;
  /** Source document filename (evidence) or edition (standards); older sidecars omit it. */
  document?: string | null; printed_page?: string | null};
type SearchResult = {abstained: boolean; results: SearchHit[]; mock_embeddings?: boolean; message?: string | null};

const unsourced = (title: string, text: string): AnswerPart => ({kind: 'EvidenceCard', title, text});

export function toParts(call: ToolCall, result: unknown): AnswerPart[] {
  if (call.name === 'dpr_findings') {
    const fs = ((result as {findings?: SnapshotFinding[]})?.findings ?? []).filter(f => f.review_status === 'open');
    if (!fs.length) return [unsourced('No open findings', 'dpr_findings returned no open finding for this project.')];
    const sorted = [...fs].sort((a, b) => RANK[SEV[a.severity] ?? 'Advisory'] - RANK[SEV[b.severity] ?? 'Advisory']);
    const parts: AnswerPart[] = [];
    const sourced = sorted.filter(f => f.evidence.length > 0 && !f.lineage_problem);
    if (sourced.length) {
      parts.push({
        kind: 'FindingList',
        items: sourced.map(f => ({id: f.id.slice(0, 8), severity: SEV[f.severity] ?? 'Advisory', text: `${f.state} · ${f.rule_id} ${f.title}`})),
        sources: dedupe(sourced.flatMap(f => f.evidence.map(toSource))).slice(0, 8),
      });
    }
    for (const f of sorted.filter(f => !sourced.includes(f))) {
      parts.push(unsourced(`${f.rule_id} ${f.title}`, `${f.state}: ${f.message} (lineage incomplete${f.lineage_problem ? `: ${f.lineage_problem}` : ''})`));
    }
    return parts;
  }
  const r = result as SearchResult;
  if (!r || r.abstained || !r.results?.length) return [unsourced('No source found', r?.message ?? 'The selected corpus returned nothing.')];
  if (call.name === 'dpr_standards_search') {
    const ed = String(call.args.edition);
    return r.results.slice(0, 3).map(h => ({
      kind: 'ClauseQuote' as const,
      clause: `${ed} cl. ${h.clause_no ?? '?'}`,
      quote: h.text,
      sources: h.page == null ? [] : [{doc: ed, page: h.page, cell: `cl. ${h.clause_no ?? '?'}`}],
    }));
  }
  return r.results.slice(0, 3).map(h => ({
    kind: 'EvidenceCard' as const,
    title: `Project evidence (${h.chunk_type})`,
    text: h.text,
    sources: h.page == null ? [] : [{doc: h.document ?? `${String(call.args.project)} evidence`, page: h.page + 1, printed: h.printed_page ?? null, cell: h.chunk_type}],
  }));
}

function dedupe(s: EvidenceSource[]): EvidenceSource[] {
  const seen = new Set<string>();
  return s.filter(x => {
    const k = `${x.doc}|${x.page}|${x.cell ?? ''}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
