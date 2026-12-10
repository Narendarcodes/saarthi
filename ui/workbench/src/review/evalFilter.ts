/** Spec 02 AC2.3 / AC2.5: Evaluation Centre "By check" filters, carried in the link. Pure, Node-testable. */
import {RESULTS, type Check, type Result} from './areas.ts';
import type {EvalQuery} from '../routes.ts';

export type Filter = 'Open' | 'All' | Result;
export const FILTERS: Filter[] = ['Open', 'Failed', 'Needs review', "Couldn't confirm", 'Passed', 'All'];
export const isFilter = (s: string | undefined): s is Filter => !!s && (FILTERS as string[]).includes(s);
export const shortDoc = (doc: string) => doc.replace(/^.*__/, '').replace(/\s*\(R\d+\)$/, '').replace(/\.pdf$/i, '').trim();
export const citesDoc = (c: Check, doc: string) => c.values.some(v => shortDoc(v.source.doc) === doc);

/** No result in the link means "Open": everything that is not Passed. Worst first (Failed, Needs review, Couldn't confirm, Passed), engine order kept within a result. */
export function filterChecks(checks: Check[], q: EvalQuery): Check[] {
  const r: Filter = isFilter(q.result) ? q.result : 'Open';
  const rank = (c: Check) => RESULTS.indexOf(c.result);
  return checks.map((c, i) => ({c, i})).sort((a, b) => rank(a.c) - rank(b.c) || a.i - b.i).map(x => x.c).filter(c => (r === 'All' ? true : r === 'Open' ? c.result !== 'Passed' : c.result === r)
    && (!q.area || c.area === q.area) && (!q.doc || citesDoc(c, q.doc)));
}
