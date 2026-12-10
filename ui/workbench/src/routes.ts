import {useEffect, useState} from 'react';

/**
 * Screen ids and labels. Based on UI-PLAN.md (owner requirement 3); owner 6 Dec 10:39 IST asked for
 * product naming, so "Project home" reads "Overview", "Review run" reads "Run history", and Help is added.
 * `nav: false` keeps a route reachable by link but out of the side navigation (not built, or merged:
 * Review Desk opens the Evaluation Centre). Knowledge Base and Model Hub read the live engine (6 Dec 11:06).
 */
export const WORKSPACE_SCREENS = [
  {id: 'projects', label: 'Projects', nav: true},
  {id: 'knowledge-base', label: 'Knowledge Base', nav: true},
  {id: 'model-hub', label: 'Model Hub', nav: true},
  {id: 'settings', label: 'Settings', nav: true},
  {id: 'help', label: 'Help', nav: true},
] as const;

export const PROJECT_SCREENS = [
  {id: 'home', label: 'Overview', nav: true},
  {id: 'evaluation-centre', label: 'Evaluation Centre', nav: true},
  {id: 'corridor', label: 'Corridor', nav: true},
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

export type Route =
  | {kind: 'workspace'; screen: WorkspaceScreenId}
  | {kind: 'project'; projectId: string; screen: ProjectScreenId};

const DEFAULT_ROUTE: Route = {kind: 'workspace', screen: 'projects'};

/** Hash routes: #/projects, #/model-hub, #/p/<projectId>/review-desk ... */
export function parseHash(hash: string): Route {
  const parts = hash.replace(/^#\/?/, '').split('#')[0].split('/').filter(Boolean);
  if (parts[0] === 'p' && parts[1]) {
    const screen = PROJECT_SCREENS.find(s => s.id === parts[2])?.id ?? 'home';
    return {kind: 'project', projectId: decodeURIComponent(parts[1]), screen};
  }
  const ws = WORKSPACE_SCREENS.find(s => s.id === parts[0]);
  return ws ? {kind: 'workspace', screen: ws.id} : DEFAULT_ROUTE;
}

export function hrefFor(route: Route): string {
  return route.kind === 'workspace'
    ? `#/${route.screen}`
    : `#/p/${encodeURIComponent(route.projectId)}/${route.screen}`;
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
