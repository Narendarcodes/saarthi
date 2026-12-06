/**
 * W7 Review run (wireframes/doc.md W7), RECORDED-RUN version. Pure model, Node-testable, no React.
 *
 * The sidecar has no live event stream yet, so this screen replays the last exported run from the snapshot
 * (hyperion-workbench.json): extraction runs, then one step per rule in catalogue order with its real result
 * counts, then the lineage check. The step counts add up to the snapshot's finding total. Nothing is simulated:
 * no fake "thinking", no timers. Live streaming and Stop are not built (labelled on screen).
 */
import type {Snapshot} from '../data/lineage.ts';

export type RunStep = {id: string; label: string; detail: string; counts: Record<string, number>; total: number; docs: string[]};
export type RecordedRun = {project: string; steps: RunStep[]; total: number; byState: Record<string, number>; adds: boolean; lineageViolations: number;
  extraction: {engine: string; mode: string; n: number; status: string}[]};

const FAMILY = (id: string) => (id.startsWith('T2P-') ? 0 : id.startsWith('TCS-C') ? 2 : id.startsWith('TCS-') ? 1 : id.startsWith('XDOC-') ? 3 : 4);
const num = (id: string) => Number(/(\d+)/.exec(id)?.[1] ?? 0);

type SnapshotX = Snapshot & {extraction?: {runs?: {engine?: string; mode?: string; n?: number; status?: string}[]}};

export function recordedRun(s: SnapshotX): RecordedRun {
  const rules = [...new Set(s.findings.map(f => f.rule_id))].sort((a, b) => FAMILY(a) - FAMILY(b) || a.localeCompare(b, 'en', {numeric: true}) || num(a) - num(b));
  const steps: RunStep[] = rules.map(r => {
    const fs = s.findings.filter(f => f.rule_id === r);
    const counts: Record<string, number> = {};
    for (const f of fs) counts[f.state] = (counts[f.state] ?? 0) + 1;
    const docs = [...new Set(fs.flatMap(f => f.evidence.map(e => e.document)))];
    return {id: r, label: fs[0].title, detail: `${docs.length} document${docs.length === 1 ? '' : 's'} read`, counts, total: fs.length, docs};
  });
  const total = steps.reduce((n, x) => n + x.total, 0);
  return {
    project: s.project, steps, total, byState: s.summary?.by_state ?? {},
    adds: total === (s.summary?.findings ?? s.findings.length),
    lineageViolations: s.summary?.lineage_violations ?? 0,
    extraction: (s.extraction?.runs ?? []).map(r => ({engine: String(r.engine ?? '?'), mode: String(r.mode ?? '?'), n: Number(r.n ?? 0), status: String(r.status ?? '?')})),
  };
}
