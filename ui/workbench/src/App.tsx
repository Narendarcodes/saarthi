import {AppShell} from '@astryxdesign/core/AppShell';
import {BreadcrumbItem, Breadcrumbs} from '@astryxdesign/core/Breadcrumbs';
import {Button} from '@astryxdesign/core/Button';
import {HStack} from '@astryxdesign/core/HStack';
import {Layout, LayoutContent, LayoutHeader, LayoutPanel} from '@astryxdesign/core/Layout';
import {AskSidebar, ASSISTANT_NAME} from './ask/AskSidebar';
import {readAskMode, writeAskMode} from './ask/gemini.ts';
import {ASK_WIDTH, clampAskWidth, readAskOpen, readAskWidth, writeAskOpen, writeAskWidth} from './ask/askPanel';
import {Saarthi} from './ask/Saarthi';
import {ColorModeContext} from './shell/colorMode';
import {AppNav} from './shell/AppNav';
import {lazy, Suspense, useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent} from 'react';
import {useNarrow} from './shell/useNarrow';
import {Documents} from './screens/Documents';
import {Spinner} from '@astryxdesign/core/Spinner';
import {hrefFor, screenLabel, useHashRoute, type Route} from './routes';

// Route-level code splitting: each screen is its own chunk.
const ProjectsHome = lazy(() => import('./screens/ProjectsHome').then(m => ({default: m.ProjectsHome})));
const IrcChecks = lazy(() => import('./screens/IrcChecks').then(m => ({default: m.IrcChecks})));
const Report = lazy(() => import('./screens/Report').then(m => ({default: m.Report})));
const ReviewRunW7 = lazy(() => import('./screens/ReviewRunW7').then(m => ({default: m.ReviewRunW7})));
const KnowledgeBase = lazy(() => import('./screens/KnowledgeBase').then(m => ({default: m.KnowledgeBase})));
const NewProject = lazy(() => import('./screens/NewProject').then(m => ({default: m.NewProject})));
const SettingsRoot = lazy(() => import('./settings/SettingsRoot').then(m => ({default: m.SettingsRoot})));
const ProjectHome = lazy(() => import('./screens/ProjectHome').then(m => ({default: m.ProjectHome})));
const Help = lazy(() => import('./screens/Help').then(m => ({default: m.Help})));
const EvaluationCentre = lazy(() => import('./screens/EvaluationCentre').then(m => ({default: m.EvaluationCentre})));

export type {ColorMode} from './shell/colorMode';
import type {ColorMode} from './shell/colorMode';

function Screen({route}: {route: Route}) {
  if (route.kind === 'workspace' && route.screen === 'projects') return <ProjectsHome />;
  if (route.kind === 'workspace' && route.screen === 'knowledge-base') return <KnowledgeBase />;
  if (route.kind === 'workspace' && route.screen === 'help') return <Help />;
  if (route.kind === 'workspace' && route.screen === 'new-project') return <NewProject />;
  // Spec 02 AC2.5: Review Desk and the old Corridor link both open the Evaluation Centre (parseHash maps them).
  if (route.kind === 'project' && route.screen === 'evaluation-centre') return <EvaluationCentre projectId={route.projectId} tab={route.tab} query={route.query} />;
  if (route.kind === 'project' && (route.screen === 'report' || route.screen === 'register')) return <Report projectId={route.projectId} tab="register" />;
  if (route.kind === 'project' && route.screen === 'irc-checks') return <IrcChecks />;
  if (route.kind === 'project' && route.screen === 'letter') return <Report projectId={route.projectId} tab="letter" />;
  if (route.kind === 'project' && route.screen === 'review-run') return <ReviewRunW7 projectId={route.projectId} />;
  if (route.kind === 'project' && route.screen === 'home') return <ProjectHome projectId={route.projectId} />;
  if (route.kind === 'project' && route.screen === 'documents') return <Documents projectId={route.projectId} />;
  if (route.kind === 'project') return <EvaluationCentre projectId={route.projectId} />;
  return <ProjectsHome />;
}

/** Spec 01 AC1.6: drag handle on the Ask panel's left edge (pointer + arrow keys; double-click resets). */
function AskResizeHandle({width, onWidth}: {width: number; onWidth: (w: number) => void}) {
  const drag = useRef<{x: number; w: number} | null>(null);
  const down = (e: PointerEvent<HTMLDivElement>) => { drag.current = {x: e.clientX, w: width}; e.currentTarget.setPointerCapture(e.pointerId); };
  const move = (e: PointerEvent<HTMLDivElement>) => { if (drag.current) onWidth(clampAskWidth(drag.current.w + (drag.current.x - e.clientX))); };
  const up = () => { drag.current = null; };
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 40 : 16;
    if (e.key === 'ArrowLeft') { e.preventDefault(); onWidth(clampAskWidth(width + step)); }
    if (e.key === 'ArrowRight') { e.preventDefault(); onWidth(clampAskWidth(width - step)); }
    if (e.key === 'Home') { e.preventDefault(); onWidth(ASK_WIDTH.def); }
  };
  return (
    <div className="hy-ask-resize" role="separator" aria-orientation="vertical" aria-label="Resize assistant panel" tabIndex={0}
      aria-valuemin={ASK_WIDTH.min} aria-valuemax={ASK_WIDTH.max} aria-valuenow={width} title="Drag to resize · double-click to reset"
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onDoubleClick={() => onWidth(ASK_WIDTH.def)} onKeyDown={key} />
  );
}

export function App({mode, onModeChange}: {mode: ColorMode; onModeChange: (m: ColorMode) => void}) {
  const hashRoute = useHashRoute();
  // t12: Settings is a modal (Hyperion SettingsRoot) over the screen you came from, not a screen of its own.
  const lastRoute = useRef<Route>({kind: 'workspace', screen: 'projects'} as Route);
  // t11: Model Hub is the Models section of Settings; the old #/model-hub link opens it there.
  const settingsOpen = hashRoute.kind === 'workspace' && (hashRoute.screen === 'settings' || hashRoute.screen === 'model-hub');
  const settingsSection = hashRoute.kind === 'workspace' && hashRoute.screen === 'model-hub' ? 'models' : undefined;
  if (!settingsOpen) lastRoute.current = hashRoute;
  const route = settingsOpen ? lastRoute.current : hashRoute;
  const closeSettings = useCallback(() => { location.hash = hrefFor(lastRoute.current); }, []);
  const projectName = route.kind === 'project' ? route.projectId : undefined;
  const label = screenLabel(route);
  const contextLabel = route.kind === 'project' ? `${label} · ${projectName}` : label;
  // On a phone-width screen the assistant starts closed so the page is visible first.
  const [askOpen, setAskOpen] = useState(() => readAskOpen(globalThis.localStorage) && !globalThis.matchMedia?.('(max-width: 1023px)').matches);
  useEffect(() => writeAskOpen(globalThis.localStorage, askOpen), [askOpen]);
  const [askWidth, setAskWidth] = useState(() => readAskWidth(globalThis.localStorage));
  useEffect(() => writeAskWidth(globalThis.localStorage, askWidth), [askWidth]);
  // Below 1024 px the assistant is a full-height sheet over the screen (AC1.7); below 640 px the header is compact (AC1.2).
  const narrow = useNarrow(1024);
  const phone = useNarrow(640);
  // AC1.8: Model Hub is configuration, not review, so it has no assistant.
  // Spec 13 A2.4: also hidden while Settings (incl. Settings › Models, the old Model Hub) is open, read from the hash route,
  // because `route` is swapped for the screen underneath and never shows model-hub (known bug).
  const askAllowed = !settingsOpen && !(route.kind === 'workspace' && route.screen === 'model-hub');
  const showAsk = askOpen && askAllowed;
  useEffect(() => {
    if (!(showAsk && narrow)) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = prev; };
  }, [showAsk, narrow]);
  // Spec 15 AC15.1: the assistant can expand to a full-width Ask view (centred column) and collapse back; the chat is kept.
  const [askExpanded, setAskExpanded] = useState(() => readAskMode(globalThis.localStorage) === 'expanded');
  useEffect(() => writeAskMode(globalThis.localStorage, askExpanded ? 'expanded' : 'panel'), [askExpanded]);
  // Spec 13 AC13.5: remount per project so no turn or thread id can carry into another project.
  const ask = <AskSidebar key={route.kind === 'project' ? route.projectId : '_workspace'} contextLabel={contextLabel} projectId={route.kind === 'project' ? route.projectId : undefined} onClose={() => setAskOpen(false)}
    expanded={askExpanded} onToggleExpand={() => setAskExpanded(v => !v)} />;
  const atHome = route.kind === 'workspace' && route.screen === 'projects';

  return (
    <ColorModeContext.Provider value={{mode, setMode: onModeChange}}>
    <AppShell sideNav={<AppNav route={route} projectName={projectName} />} mobileNav={{breakpoint: 'lg'}}>
      <Layout
        header={
          <LayoutHeader hasDivider padding={narrow ? 2 : 3}>
            <HStack hAlign="between" vAlign="center" gap={2}>
              {narrow ? (
                <div className="hy-head-compact">
                  {route.kind === 'project' && route.screen !== 'home'
                    ? <a className="hy-head-compact__back" href={hrefFor({kind: 'project', projectId: route.projectId, screen: 'home'})} aria-label={`Back to ${projectName} overview`}>‹ {projectName}</a>
                    : route.kind === 'project' || !atHome
                      ? <a className="hy-head-compact__back" href={hrefFor({kind: 'workspace', screen: 'projects'})} aria-label="Back to all projects">‹ Projects</a>
                      : null}
                  <h1 className="hy-head-compact__title">{atHome ? 'Projects' : label}</h1>
                </div>
              ) : (
                <Breadcrumbs>
                  <BreadcrumbItem href={hrefFor({kind: 'workspace', screen: 'projects'})} isCurrent={atHome}>
                    Projects
                  </BreadcrumbItem>
                  {route.kind === 'project' ? <BreadcrumbItem href={hrefFor({kind: 'project', projectId: route.projectId, screen: 'home'})}>{projectName}</BreadcrumbItem> : null}
                  {!atHome ? <BreadcrumbItem isCurrent>{label}</BreadcrumbItem> : null}
                </Breadcrumbs>
              )}
              {atHome && !narrow ? <img className="hy-head-logo" src="/brand/saarthi-logo.png" alt="Saarthi" /> : null}
              <div className="hy-head-actions">
              {/* Spec 11 AC11.4: Settings and Ask live in the header at every width. */}
              <Button className="hy-settings-btn" label="Settings" tooltip="Settings" variant="secondary" size="sm" isIconOnly={phone}
                icon={<svg aria-hidden="true" viewBox="0 0 16 16" width="16" height="16"><circle cx="8" cy="8" r="2.2" fill="none" stroke="currentColor" strokeWidth="1.5" /><path d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>}
                onClick={() => { location.hash = hrefFor({kind: 'workspace', screen: 'settings'}); }} />
              {askAllowed && !showAsk ? (
                <Button className="hy-ask-btn" label={`Ask ${ASSISTANT_NAME}`} tooltip="Open the assistant" variant="secondary" size="sm" isIconOnly={phone}
                  icon={<span className="hy-ask-btn__mark" aria-hidden="true"><Saarthi state="idle" size={22} bubble={false} label="" /></span>} onClick={() => setAskOpen(true)} />
              ) : null}
              </div>
            </HStack>
          </LayoutHeader>
        }
        content={
          <LayoutContent padding={phone ? 3 : narrow ? 4 : 5} label="Screen">
            <Suspense fallback={<Spinner label="Loading screen" />}>
              <Screen route={route} />
            </Suspense>
            {settingsOpen ? <Suspense fallback={null}><SettingsRoot onClose={closeSettings} initial={settingsSection} /></Suspense> : null}
            {showAsk && (narrow || askExpanded) ? (
              <div className={askExpanded ? 'hy-ask-overlay hy-ask-overlay--full' : 'hy-ask-overlay'} role="dialog" aria-modal="true" aria-label="Assistant">
                <div className="hy-ask-overlay__scrim" onClick={() => setAskOpen(false)} aria-hidden="true" />
                <div className="hy-ask-overlay__panel">{ask}</div>
              </div>
            ) : null}
          </LayoutContent>
        }
        end={showAsk && !narrow && !askExpanded ? (
          <LayoutPanel width={askWidth} hasDivider isScrollable={false} label="Assistant" role="complementary">
            <div className="hy-ask-dock">
              <AskResizeHandle width={askWidth} onWidth={setAskWidth} />
              {ask}
            </div>
          </LayoutPanel>
        ) : undefined}
      />
    </AppShell>
    </ColorModeContext.Provider>
  );
}
