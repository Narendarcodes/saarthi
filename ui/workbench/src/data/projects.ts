/**
 * Projects list built from the local engine outputs only (owner 5 Dec 21:36: "working instead of hardcoded").
 * Inputs: public/data/hyperion-workbench.json (findings snapshot) and public/data/corridor.json (Schedule B corridor).
 * Both are git-ignored NHAI data. No sample rows: with neither file the list is empty.
 * Pure functions only, Node-testable.
 */
import type {Snapshot} from './lineage.ts';
import type {LiveCorridor} from '../corridor/liveCorridor.ts';
import {buildChecks, readiness, tally, type Check, type Tally} from '../review/areas.ts';

export type StripCell = 'fail' | 'review' | 'ok';
export type ProjectSummary = {
  id: string;
  name: string;
  docs: string[];
  extent: {from: number; to: number} | null;
  tally: Tally;
  total: number;
  readiness: {pct: number; blocked: boolean};
  status: 'Fix before approval' | 'Ready for decision' | 'No checks yet';
  /** Worst corridor-check result per equal stretch of the extent; null without corridor.json. */
  strip: StripCell[] | null;
  checks: Check[];
};

export const projectIdOf = (name: string) => name.trim().replace(/\s+/g, '-');

export function deriveProject(snapshot: Snapshot | null, corridor: LiveCorridor | null, bins = 16): ProjectSummary | null {
  if (!snapshot && !corridor) return null;
  const name = corridor?.project || snapshot?.project || 'Project';
  const checks = buildChecks(snapshot, corridor);
  const t = tally(checks);
  const r = readiness(checks);
  const docs = [...new Set([corridor?.doc, ...(snapshot?.findings ?? []).flatMap(f => f.evidence.map(e => e.document))].filter((d): d is string => !!d))];
  let strip: StripCell[] | null = null;
  if (corridor && corridor.end_km > corridor.start_km) {
    const {start_km: A, end_km: B} = corridor, w = (B - A) / bins;
    strip = Array.from({length: bins}, (_, i) => {
      const lo = A + i * w, hi = lo + w;
      const hit = corridor.checks.filter(c => c.state !== 'PASS' && c.km_to > c.km_from && c.km_from < hi && c.km_to > lo);
      return hit.some(c => c.state === 'FAIL') ? 'fail' : hit.length ? 'review' : 'ok';
    });
  }
  return {
    id: projectIdOf(name), name, docs,
    extent: corridor ? {from: corridor.start_km, to: corridor.end_km} : null,
    tally: t, total: checks.length, readiness: r,
    status: checks.length === 0 ? 'No checks yet' : r.blocked ? 'Fix before approval' : 'Ready for decision',
    strip, checks,
  };
}
