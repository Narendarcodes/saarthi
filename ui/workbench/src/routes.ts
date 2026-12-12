import {useEffect, useState} from 'react';

/**
 * Screen ids and labels. Based on UI-PLAN.md (owner requirement 3); owner 6 Dec 10:39 IST asked for
 * product naming, so "Project home" reads "Overview", "Review run" reads "Run history", and Help is added.
 * `nav: false` keeps a route reachable by link but out of the side navigation (not built, or merged:
 * Review Desk opens the Evaluation Centre). Knowledge Base and Model Hub read the live engine (6 Dec 11:06).
 * Spec 02 AC2.5: Corridor is the Evaluation Centre's "By chainage" tab; the old /corridor link opens it.
 */
export const WORKSPACE_SCREENS = [
  {id: 'projects', label: 'Projects', nav: true},
  {id: 'knowledge-base', label: 'Knowledge Base', nav: true},
  {id: 'model-hub', label: 'Models', nav: false},
  {id: 'settings', label: 'Settings', nav: false},
  {id: 'help', label: 'Help', nav: true},
  {id: 'new-project', label: 'New project', nav: false},
] as const;

export const PROJECT_SCREENS = [
  {id: 'home', label: 'Overview', nav: true},
  {id: 'documents', label: 'Documents', nav: true},
  {id: 'evaluation-centre', label: 'Evaluation Centre', nav: true},
  {id: 'corridor', label: 'Evaluation Centre', nav: false},
  {id: 'irc-checks', label: 'IRC checks', nav: true},
  {id: 'review-desk', label: 'Review Desk', nav: false},
  // Owner 10 Dec 03:03: Register + Observation letter are one Report screen (two tabs). Old links still resolve.
  {id: 'report', label: 'Report', nav: true},
  {id: 'register', label: 'Report', nav: false},
  {id: 'letter', label: 'Report', nav: false},
  {id: 'review-run', label: 'Run history', nav: true},
] as const;

export type WorkspaceScreenId = (typeof WORKSPACE_SCREENS)[number]['id'];
export type ProjectScreenId = (typeof PROJECT_SCREENS)[number]['id'];

/** Evaluation Centre tabs (AC2.5). */
export const EVAL_TABS = [
  {id: 'by-check', label: 'By check'},
  {id: 'by-document', label: 'By document'},
  {id: 'by-chainage', label: 'By chainage'},
  // Spec 14 G4: BOQ cost check (cost workbook vs DPR; numbers from the BOQ tools only).
  {id: 'boq', label: 'BOQ'},
] as const;
export type EvalTab = (typeof EVAL_TABS)[number]['id'];

/** Filters carried in an Evaluation Centre link: ?result=Failed&check=<key>&area=<area>&doc=<name>; BOQ tab: ?section=items&sheet=<sheet>. */
export type EvalQuery = {result?: string; check?: string; area?: string; doc?: string; section?: string; sheet?: string};

export type Route =
  | {kind: 'workspace'; screen: WorkspaceScreenId}
  | {kind: 'project'; projectId: string; screen: ProjectScreenId; tab?: EvalTab; query?: EvalQuery};

const DEFAULT_ROUTE: Route = {kind: 'workspace', screen: 'projects'};
const QUERY_KEYS = ['result', 'check', 'area', 'doc', 'section', 'sheet'] as const;

function readQuery(q: string): EvalQuery {
  const p = new URLSearchParams(q);
  const out: EvalQuery = {};
  for (const k of QUERY_KEYS) { const v = p.get(k); if (v) out[k] = v; }
  return out;
}

/** Hash routes: #/projects, #/model-hub, #/p/<projectId>/evaluation-centre/by-check?result=Failed ... */
export function parseHash(hash: string): Route {
  const raw = hash.replace(/^#\/?/, '').split('#')[0];
  const [path, q = ''] = raw.split('?');
  const parts = path.split('/').filter(Boolean);
  if (parts[0] === 'p' && parts[1]) {
    const projectId = decodeURIComponent(parts[1]);
    const screen = PROJECT_SCREENS.find(s => s.id === parts[2])?.id ?? 'home';
    // AC2.5: the old Corridor screen is the Evaluation Centre's By chainage tab.
    if (screen === 'corridor') return {kind: 'project', projectId, screen: 'evaluation-centre', tab: 'by-chainage', query: readQuery(q)};
    if (screen === 'evaluation-centre' || screen === 'review-desk') {
      const tab = EVAL_TABS.find(t => t.id === parts[3])?.id ?? 'by-check';
      return {kind: 'project', projectId, screen: 'evaluation-centre', tab, query: readQuery(q)};
    }
    return {kind: 'project', projectId, screen};
  }
  const ws = WORKSPACE_SCREENS.find(s => s.id === parts[0]);
  return ws ? {kind: 'workspace', screen: ws.id} : DEFAULT_ROUTE;
}

export function hrefFor(route: Route): string {
  if (route.kind === 'workspace') return `#/${route.screen}`;
  const base = `#/p/${encodeURIComponent(route.projectId)}/${route.screen}`;
  if (route.screen !== 'evaluation-centre' || (!route.tab && !route.query)) return base;
  const q = new URLSearchParams();
  for (const k of QUERY_KEYS) { const v = route.query?.[k]; if (v) q.set(k, v); }
  const qs = q.toString();
  return `${base}/${route.tab ?? 'by-check'}${qs ? `?${qs}` : ''}`;
}

/** A link into the Evaluation Centre, already on a tab and filtered (AC2.3). */
export function evalHref(projectId: string, tab: EvalTab = 'by-check', query: EvalQuery = {}): string {
  return hrefFor({kind: 'project', projectId, screen: 'evaluation-centre', tab, query});
}

export function screenLabel(route: Route): string {
  const list = route.kind === 'workspace' ? WORKSPACE_SCREENS : PROJECT_SCREENS;
  return list.find(s => s.id === route.screen)?.label ?? '';
}

export function useHashRoute(): Route {
  const [route, setRoute] = useState<Route>(() => parseHash(window.location.hash));
  useEffect(() => {
    const onChange = () => setRoute(parseHash(window.location.hash));
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return route;
}
