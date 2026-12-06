/**
 * W3 Checklist by volume / schedule (wireframes/doc.md W3). Pure model, Node-testable, no React.
 *
 *  - The spine is the official MoRTH DPR checklist (morthChecklist.ts, transcribed from circular 130.247). No item
 *    is invented: every row is a MoRTH row.
 *  - CHECK_MAP links a MoRTH item to Saarthi rule ids. The mapping is Saarthi's own proposal (not MoRTH's) and is
 *    labelled so on screen. Items with no mapping say "Manual": never a blank that looks like a pass.
 *  - Proposed answer "Y?" only when a mapped engine check cites evidence pages (the section exists in the DPR).
 *    It stays a proposal; the officer's Y/N/NA is not stored yet (no sidecar table for checklist answers).
 */
import type {Check, Result} from './areas.ts';
import {MORTH_ITEMS, type MorthItem} from './morthChecklist.ts';

/** MoRTH item id -> Saarthi rule-id patterns. Proposal by the Saarthi UI agent, 6 Dec 2026. */
export const CHECK_MAP: Record<string, {rules: RegExp; why: string}> = {
  'S4-5.2': {rules: /^T2P-0[23]$/, why: 'LDF and the adopted count location feed the IRC:108 projection'},
  'S4-5.10': {rules: /^T2P-01$/, why: 'VDF comes from the axle load survey'},
  'S4-10.10': {rules: /^T2P-0[1-3]$/, why: 'Pavement design takes VDF, LDF and counts from the traffic report'},
  'S4-10.11': {rules: /^XDOC-01$/, why: 'Structure totals across the DPR volumes'},
  'S4-18.1': {rules: /^TCS-0\d$/, why: 'TCS schedule rows (chainage, length, order, coverage)'},
  'S5-1': {rules: /^(TCS-C7|XDOC-02)$/, why: 'Schedules A and B of the EPC agreement: TCS citations and summary counts'},
};
export const MAPPING_NOTE = 'Links to checks are suggestions, not part of the MoRTH checklist.';

export type RowStatus = Result | 'Manual' | 'Section';
export type ChecklistRow = {
  item: MorthItem;
  checks: Check[];
  status: RowStatus;
  proposed: 'Y?' | null;
  why: string | null;
  open: Check | null;       // the check "Decide" / "Confirm" opens in W4
  action: 'Decide' | 'Confirm' | null;
};

const ORDER: Result[] = ['Failed', 'Needs review', "Couldn't confirm", 'Passed'];

export function buildChecklist(checks: Check[], items: MorthItem[] = MORTH_ITEMS): ChecklistRow[] {
  const engine = checks.filter(c => !c.proposed);
  return items.map(item => {
    if (item.heading) return {item, checks: [], status: 'Section', proposed: null, why: null, open: null, action: null};
    const m = CHECK_MAP[item.id];
    const cs = m ? engine.filter(c => m.rules.test(c.ruleId.toUpperCase())) : [];
    if (!cs.length) return {item, checks: [], status: 'Manual', proposed: null, why: m?.why ?? null, open: null, action: null};
    const worst = ORDER.find(r => cs.some(c => c.result === r))!;
    const open = cs.find(c => c.result === worst) ?? null;
    const cited = cs.some(c => c.values.some(v => v.source.page > 0));
    return {item, checks: cs, status: worst, proposed: cited ? 'Y?' : null, why: m.why, open,
      action: worst === 'Passed' ? 'Confirm' : 'Decide'};
  });
}

export type Volume = {stage: MorthItem['stage']; volume: string; rows: ChecklistRow[]};
export function byVolume(rows: ChecklistRow[]): Volume[] {
  const out: Volume[] = [];
  for (const r of rows) {
    let v = out.find(x => x.stage === r.item.stage);
    if (!v) out.push((v = {stage: r.item.stage, volume: r.item.volume, rows: []}));
    v.rows.push(r);
  }
  return out;
}

export function counts(rows: ChecklistRow[]): {items: number; automated: number; manual: number; open: number} {
  const items = rows.filter(r => r.status !== 'Section');
  return {
    items: items.length,
    automated: items.filter(r => r.status !== 'Manual').length,
    manual: items.filter(r => r.status === 'Manual').length,
    open: items.filter(r => r.status === 'Failed' || r.status === 'Needs review').length,
  };
}
