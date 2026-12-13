/**
 * Spec 02 AC2.3 / AC2.4: the Overview's main results and the officer's to-do list. Pure, Node-testable.
 *  - mainResults: counts (failed, needs review, couldn't confirm, passed, not checked) from engine checks only
 *    (proposed corridor checks are not engine findings and are reported apart), plus the top 3 failed checks.
 *    Every count and every check links into the Evaluation Centre already filtered to it.
 *  - buildActions: a numbered to-do list computed from state. Each item has a button to the screen where it is
 *    done. Items appear only when there is something to do; nothing is a placeholder.
 */
import type {Check} from './areas.ts';
import {tally} from './areas.ts';
import {observations} from './projectHome.ts';
import {evalHref, hrefFor} from '../routes.ts';

export type CountLink = {id: 'Failed' | 'Needs review' | "Couldn't confirm" | 'Passed' | 'Not checked'; label: string; n: number; href: string; of?: number};
export type TopCheck = {key: string; ruleId: string; title: string; href: string; checks: number};
export type MainResults = {counts: CountLink[]; top: TopCheck[]; total: number; proposed: number};

export function mainResults(checks: Check[], projectId: string, notChecked: {count: number; total: number}): MainResults {
  const engine = checks.filter(c => !c.proposed);
  const t = tally(engine);
  const link = (result: string) => evalHref(projectId, 'by-check', {result});
  const counts: CountLink[] = [
    {id: 'Failed', label: 'Failed', n: t.Failed, href: link('Failed')},
    {id: 'Needs review', label: 'Needs review', n: t['Needs review'], href: link('Needs review')},
    {id: "Couldn't confirm", label: "Couldn't confirm", n: t["Couldn't confirm"], href: link("Couldn't confirm")},
    {id: 'Passed', label: 'Passed', n: t.Passed, href: link('Passed')},
    {id: 'Not checked', label: 'Not checked', n: notChecked.count, of: notChecked.total, href: evalHref(projectId, 'by-document')},
  ];
  // Top failed: the draft-observation order (the VDF swap first, then failed checks in engine order), one per observation.
  const top = observations(engine).filter(o => o.result === 'Failed').slice(0, 3).map(o => ({
    key: o.checks[0].key, ruleId: o.checks[0].ruleId, title: o.title, checks: o.checks.length,
    href: evalHref(projectId, 'by-check', {result: 'Failed', check: o.checks[0].key}),
  }));
  return {counts, top, total: engine.length, proposed: checks.length - engine.length};
}

export type ActionState = {
  projectId: string;
  /** Failed engine checks with no officer decision yet; null when the decision log is offline. */
  failedUndecided: number | null;
  failedTotal: number;
  unconfirmed: number;
  /** IRC requirement drafts not yet confirmed by an expert (IRC checks screen); null when not loaded. */
  draftRules: number | null;
  /** Codes the DPR cites that are not in the Knowledge Base. */
  missingStandards: string[];
  /** Model status from /api/dpr/health: configured model and whether it answered the live check. */
  model: {configured: boolean; ok: boolean | null; reason: string | null};
  /** Accepted observations (for the letter). */
  accepted: number;
};
export type Action = {n: number; text: string; button: string; href: string; why?: string};

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function buildActions(s: ActionState): Action[] {
  const p = s.projectId;
  const out: Omit<Action, 'n'>[] = [];
  if (s.failedUndecided === null && s.failedTotal > 0) {
    out.push({text: `Decide ${plural(s.failedTotal, 'failed check')}`, button: 'Open failed checks', href: evalHref(p, 'by-check', {result: 'Failed'}),
      why: 'The decision log is offline, so decisions already taken are not counted.'});
  } else if (s.failedUndecided) {
    out.push({text: `Decide ${plural(s.failedUndecided, 'failed check')}`, button: 'Open failed checks', href: evalHref(p, 'by-check', {result: 'Failed'})});
  }
  if (s.unconfirmed > 0) {
    out.push({text: `Look at ${plural(s.unconfirmed, 'check')} Saarthi couldn't confirm`, button: 'Open these checks', href: evalHref(p, 'by-check', {result: "Couldn't confirm"})});
  }
  if (s.draftRules) {
    out.push({text: `Confirm ${plural(s.draftRules, 'draft IRC rule')}`, button: 'Open IRC checks', href: hrefFor({kind: 'project', projectId: p, screen: 'irc-checks'})});
  }
  if (s.missingStandards.length) {
    const [first, ...rest] = s.missingStandards;
    out.push({text: rest.length ? `Add ${first} and ${plural(rest.length, 'other cited standard')} to the Knowledge Base` : `Add ${first} to the Knowledge Base`,
      button: 'Open Knowledge Base', href: hrefFor({kind: 'workspace', screen: 'knowledge-base'}),
      why: 'Checks against these codes cannot run until each edition is in the library.'});
  }
  if (s.model.configured && s.model.ok === false) {
    out.push({text: 'Fix the model key', button: 'Open Models settings', href: hrefFor({kind: 'workspace', screen: 'model-hub'}),
      why: `Model offline${s.model.reason ? `: ${s.model.reason}` : ''}. Ask answers from the review tools until then.`});
  }
  if (s.accepted > 0) {
    out.push({text: `Export the observation letter (${plural(s.accepted, 'accepted observation')})`, button: 'Open the letter', href: hrefFor({kind: 'project', projectId: p, screen: 'letter'})});
  }
  return out.map((a, i) => ({n: i + 1, ...a}));
}
