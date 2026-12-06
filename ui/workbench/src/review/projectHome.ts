/**
 * W1 Project home model (wireframes/doc.md W1; observation grouping from W5). Pure functions, Node-testable.
 *
 * Every number here is computed from the checks (buildChecks) and the coverage map (buildCoverage); nothing is typed in.
 *  - Counts: tally() of the engine findings. Inconclusive is shown as "Couldn't confirm". Corridor checks are proposed
 *    (computed from Schedule B, not engine findings) and are reported separately, not added to the counts.
 *  - Observations: one per Failed check, except the one grouping doc.md W5 states: the LCV and Bus VDF swap
 *    (two T2P-01 failures whose values are each other's, swapped) is ONE observation. No other grouping is made.
 *  - Not checked: buildCoverage(...).rowsWithoutCoverage.
 *  - The review clock's due date is set by the PIU and is not in the data: it is a labelled placeholder, never a date.
 *  - "Letter issued" and "R1 re-check" are labelled placeholders until those steps exist.
 */
import {tally, type Check, type Tally} from './areas.ts';
import {ROWS, buildCoverage, rowsOfDoc} from './coverage.ts';

export type Observation = {id: string; title: string; checks: Check[]; result: 'Failed' | 'Needs review'; reason: string | null};

const vdfClass = (c: Check): string | null => {
  const m = /\bvdf[\s._-]*(lcv|bus)\b/i.exec(c.values[0]?.label ?? '');
  return m ? m[1].toLowerCase() : null;
};

/** The LCV/Bus VDF swap: two failed T2P-01 checks, one LCV and one Bus, each with the other's values. */
export function findVdfSwap(checks: Check[]): [Check, Check] | null {
  const f = checks.filter(c => c.result === 'Failed' && c.ruleId.toUpperCase() === 'T2P-01' && c.values.length >= 2);
  const lcv = f.filter(c => vdfClass(c) === 'lcv');
  const bus = f.filter(c => vdfClass(c) === 'bus');
  for (const a of lcv) for (const b of bus) {
    if (a.values[0].value === b.values[1].value && a.values[1].value === b.values[0].value && a.values[0].value !== a.values[1].value) return [a, b];
  }
  return null;
}

/** Failed + Needs review checks as draft observations, the VDF swap first, then Failed before Needs review, input order kept. */
export function observations(checks: Check[]): Observation[] {
  const swap = findVdfSwap(checks);
  const inSwap = new Set(swap ? swap.map(c => c.key) : []);
  const out: Observation[] = [];
  if (swap) out.push({id: 'vdf-swap', title: 'VDF for LCV and Bus are swapped between the Traffic report and the Pavement report',
    checks: swap, result: 'Failed', reason: 'LCV and Bus form one observation'});
  const rest = checks.filter(c => (c.result === 'Failed' || c.result === 'Needs review') && !inSwap.has(c.key));
  const rank = (c: Check) => (c.result === 'Failed' ? 0 : 1);
  rest.map((c, i) => ({c, i})).sort((x, y) => rank(x.c) - rank(y.c) || x.i - y.i)
    .forEach(({c}) => out.push({id: c.key, title: c.title, checks: [c], result: c.result as 'Failed' | 'Needs review', reason: null}));
  return out;
}

export type StepState = 'done' | 'current' | 'placeholder';
export type LifecycleStep = {id: string; label: string; state: StepState; detail: string};

export type ReceivedDoc = {name: string; revision: string | null; rows: string[]};

/** Documents cited by the checks' evidence (real names only). "Name (R0)" is split into name + revision. */
export function documentsReceived(checks: Check[]): ReceivedDoc[] {
  const seen = new Map<string, ReceivedDoc>();
  for (const c of checks) for (const v of c.values) {
    const raw = v.source.doc;
    if (!raw) continue;
    const m = /^(.*?)\s+\((R\d+)\)$/.exec(raw);
    const name = m ? m[1] : raw;
    const prev = seen.get(name);
    if (prev) { prev.revision ??= m ? m[2] : null; continue; }   // same file cited with and without a revision is one document
    seen.set(name, {name, revision: m ? m[2] : null, rows: rowsOfDoc(name)});
  }
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export type ProjectHome = {
  counts: Tally;
  total: number;
  failed: number;
  observations: Observation[];
  fixBeforeApproval: Observation[];
  proposedNotCounted: number;
  notChecked: {count: number; total: number; labels: string[]};
  documents: ReceivedDoc[];
  volumesWithoutDocument: string[];
  clock: {label: string; due: null; note: string};
  steps: LifecycleStep[];
};

/**
 * @param checks buildChecks(snapshot, corridor)
 * @param decided number of findings with an officer decision (useReviewLog), or null when the log is offline.
 */
export function buildProjectHome(checks: Check[], decided: number | null, opts: {extracted: boolean}): ProjectHome {
  const engine = checks.filter(c => !c.proposed);
  const counts = tally(engine);
  const obs = observations(engine);
  const cov = buildCoverage(engine, {includeProposed: true});
  const label = (id: string) => ROWS.find(r => r.id === id)?.label ?? id;
  const documents = documentsReceived(checks);
  const covered = new Set(documents.flatMap(d => d.rows));
  const decidable = engine.length;
  const steps: LifecycleStep[] = [
    {id: 'received', label: 'R0 received', state: documents.length ? 'done' : 'current', detail: `${documents.length} documents cited`},
    {id: 'extracted', label: 'Extracted', state: opts.extracted ? 'done' : 'current', detail: opts.extracted ? 'Values read with page references' : 'Not yet'},
    {id: 'checks', label: 'Checks run', state: engine.length ? 'done' : 'current', detail: `${engine.length} checks`},
    {id: 'officer', label: 'Officer review', state: decided !== null && decided >= decidable && decidable > 0 ? 'done' : 'current',
      detail: decided === null ? 'Decision log offline' : `${decided} of ${decidable} decided`},
    {id: 'letter', label: 'Letter issued', state: 'placeholder', detail: 'Placeholder: not built yet'},
    {id: 'r1', label: 'R1 re-check', state: 'placeholder', detail: 'Placeholder: not built yet'},
  ];
  return {
    counts, total: engine.length, failed: counts.Failed,
    observations: obs,
    fixBeforeApproval: obs,
    proposedNotCounted: checks.length - engine.length,
    notChecked: {count: cov.rowsWithoutCoverage.length, total: ROWS.length, labels: cov.rowsWithoutCoverage.map(label)},
    documents,
    volumesWithoutDocument: ROWS.filter(r => r.group === 'Volumes' && !covered.has(r.id)).map(r => r.label),
    clock: {label: 'Review due date', due: null, note: 'Set by PIU — not provided'},
    steps,
  };
}

/** "13 failed -> 12 draft observations" */
export function observationLine(h: Pick<ProjectHome, 'failed' | 'observations'>): string {
  const n = h.observations.filter(o => o.result === 'Failed').length;
  return `${h.failed} failed → ${n} draft observation${n === 1 ? '' : 's'}`;
}
