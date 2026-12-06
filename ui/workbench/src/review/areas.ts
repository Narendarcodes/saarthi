/**
 * Overview + area drill-down model (5 Dec plan v1, item 3). Pure functions, Node-testable.
 * categoryOf(rule_id) is a FIXED mapping from the rule-id prefix (no model, no guessing), so area
 * tabs always match the rule catalogue. Corridor checks (TCS-C*, from public/data/corridor.json,
 * written by scripts/extract_corridor.py) join the findings list as PROPOSED checks.
 */
import type {EvidenceSource} from '../evidence/source.ts';
import type {LiveCorridor} from '../corridor/liveCorridor.ts';
import {fmtKm} from '../corridor/liveCorridor.ts';
import {toSource, type Snapshot} from '../data/lineage.ts';

export type Area = 'traffic-pavement' | 'cross-sections' | 'corridor' | 'other';
export const AREAS: {id: Area; label: string; blurb: string}[] = [
  {id: 'traffic-pavement', label: 'Traffic → Pavement', blurb: 'Values the pavement design takes from the traffic report'},
  {id: 'cross-sections', label: 'Cross-sections', blurb: 'Typical cross-section (TCS) schedule checks'},
  {id: 'corridor', label: 'Corridor & chainage', blurb: 'Chainage continuity and stretches across Schedule B (proposed checks)'},
  {id: 'other', label: 'Other', blurb: 'Checks outside the areas above'},
];

export function categoryOf(ruleId: string): Area {
  const id = ruleId.toUpperCase();
  if (id.startsWith('T2P-')) return 'traffic-pavement';
  if (/^TCS-C\d/.test(id)) return 'corridor';
  if (id.startsWith('TCS-')) return 'cross-sections';
  return 'other';
}

export type Result = 'Failed' | 'Needs review' | "Couldn't confirm" | 'Passed';
export const RESULTS: Result[] = ['Failed', 'Needs review', "Couldn't confirm", 'Passed'];
export function resultOf(state: string): Result {
  // Engine snapshots say "Failed" / "Review required" / "Passed"; corridor checks say FAIL / REVIEW / PASS.
  // A29 fix: before this, "Failed" and "Review required" fell through to "Couldn't confirm".
  const s = state.trim().toUpperCase().replace(/[\s-]+/g, '_');
  if (['FAIL', 'FAILED', 'MISMATCH', 'VIOLATION'].includes(s)) return 'Failed';
  if (['REVIEW', 'NEEDS_REVIEW', 'REVIEW_REQUIRED', 'WARNING'].includes(s)) return 'Needs review';
  if (['PASS', 'PASSED', 'MATCHED', 'OK'].includes(s)) return 'Passed';
  return "Couldn't confirm";
}

export type Check = {key: string; ruleId: string; title: string; message: string; area: Area; result: Result; proposed: boolean;
  values: {label: string; value: string; source: EvidenceSource}[]; clause: string | null};

/** Snapshot findings + corridor checks -> one list. A TCS-C id can repeat per stretch, so the key adds the chainage. */
export function buildChecks(snapshot: Snapshot | null, corridor: LiveCorridor | null): Check[] {
  const out: Check[] = [];
  for (const f of snapshot?.findings ?? []) {
    out.push({key: f.id, ruleId: f.rule_id, title: f.title, message: f.message, area: categoryOf(f.rule_id), result: resultOf(f.state), proposed: false,
      values: f.evidence.map(e => ({label: e.label, value: [e.raw_value, e.unit].filter(Boolean).join(' ') || '—', source: toSource(e)})),
      clause: f.clause ? `${f.clause.standard} cl. ${f.clause.clause_no}` : null});
  }
  for (const c of corridor?.checks ?? []) {
    const span = c.km_to > c.km_from ? `${fmtKm(c.km_from)} to ${fmtKm(c.km_to)}` : fmtKm(c.km_from);
    out.push({key: `${c.id}@${c.km_from}`, ruleId: c.id, title: c.title, message: c.message, area: categoryOf(c.id), result: resultOf(c.state), proposed: true,
      values: c.sources.map((s, i) => ({label: i === 0 ? `Stretch ${span}` : 'Also on', value: `p. ${s.page}`, source: {doc: s.doc, page: s.page, docId: corridor?.doc_id ?? null}})),
      clause: null});
  }
  return out;
}

export type Tally = Record<Result, number>;
export function tally(checks: Check[]): Tally {
  const t = Object.fromEntries(RESULTS.map(r => [r, 0])) as Tally;
  for (const c of checks) t[c.result]++;
  return t;
}

/** Readiness: share of checks passed; never "ready" while any check failed or needs review. */
export function readiness(checks: Check[]): {pct: number; blocked: boolean} {
  const t = tally(checks);
  const n = checks.length || 1;
  return {pct: Math.round((t.Passed / n) * 100), blocked: t.Failed + t['Needs review'] > 0};
}

export type Decision = 'Accept' | 'Not applicable' | 'Disagree';
