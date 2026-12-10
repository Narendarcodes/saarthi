import {AppShell} from '@astryxdesign/core/AppShell';
import {BreadcrumbItem, Breadcrumbs} from '@astryxdesign/core/Breadcrumbs';
import {Button} from '@astryxdesign/core/Button';
import {HStack} from '@astryxdesign/core/HStack';
import {Layout, LayoutContent, LayoutHeader, LayoutPanel} from '@astryxdesign/core/Layout';
import {SegmentedControl, SegmentedControlItem} from '@astryxdesign/core/SegmentedControl';
import {AskSidebar, ASSISTANT_NAME} from './ask/AskSidebar';
import {readAskOpen, writeAskOpen} from './ask/askPanel';
import {AppNav} from './shell/AppNav';
import {lazy, Suspense, useEffect, useState} from 'react';
import {useNarrow} from './shell/useNarrow';
import {Spinner} from '@astryxdesign/core/Spinner';
import {hrefFor, screenLabel, useHashRoute, type Route} from './routes';

// Route-level code splitting: each screen is its own chunk.
const ProjectsHome = lazy(() => import('./screens/ProjectsHome').then(m => ({default: m.ProjectsHome})));
const IrcChecks = lazy(() => import('./screens/IrcChecks').then(m => ({default: m.IrcChecks})));
const Report = lazy(() => import('./screens/Report').then(m => ({default: m.Report})));
const ReviewRunW7 = lazy(() => import('./screens/ReviewRunW7').then(m => ({default: m.ReviewRunW7})));
const Corridor = lazy(() => import('./screens/Corridor').then(m => ({default: m.Corridor})));
const KnowledgeBase = lazy(() => import('./screens/KnowledgeBase').then(m => ({default: m.KnowledgeBase})));
const ModelHub = lazy(() => import('./screens/ModelHub').then(m => ({default: m.ModelHub})));
const Settings = lazy(() => import('./screens/Settings').then(m => ({default: m.Settings})));
const ProjectHome = lazy(() => import('./screens/ProjectHome').then(m => ({default: m.ProjectHome})));
const Help = lazy(() => import('./screens/Help').then(m => ({default: m.Help})));
const EvaluationCentre = lazy(() => import('./screens/EvaluationCentre').then(m => ({default: m.EvaluationCentre})));

export type ColorMode = 'light' | 'dark' | 'system';

function Screen({route}: {route: Route}) {
  if (route.kind === 'workspace' && route.screen === 'projects') return <ProjectsHome />;
  if (route.kind === 'workspace' && route.screen === 'knowledge-base') return <KnowledgeBase />;
  if (route.kind === 'workspace' && route.screen === 'model-hub') return <ModelHub />;
  if (route.kind === 'workspace' && route.screen === 'settings') return <Settings />;
  if (route.kind === 'workspace' && route.screen === 'help') return <Help />;
  if (route.kind === 'project' && route.screen === 'review-desk') return <EvaluationCentre projectId={route.projectId} />;
  if (route.kind === 'project' && route.screen === 'corridor') return <Corridor projectId={route.projectId} />;
  if (route.kind === 'project' && (route.screen === 'report' || route.screen === 'register')) return <Report projectId={route.projectId} tab="register" />;
  if (route.kind === 'project' && route.screen === 'irc-checks') return <IrcChecks />;
  if (route.kind === 'project' && route.screen === 'letter') return <Report projectId={route.projectId} tab="letter" />;
  if (route.kind === 'project' && route.screen === 'review-run') return <ReviewRunW7 projectId={route.projectId} />;
  if (route.kind === 'project' && route.screen === 'home') return <ProjectHome projectId={route.projectId} />;
  if (route.kind === 'project') return <EvaluationCentre projectId={route.projectId} />;
  return <ProjectsHome />;
}

export function App({mode, onModeChange}: {mode: ColorMode; onModeChange: (m: ColorMode) => void}) {
  const route = useHashRoute();
  const projectName = route.kind === 'project' ? route.projectId : undefined;
  const label = screenLabel(route);
  const contextLabel = route.kind === 'project' ? `${label} · ${projectName}` : label;
  // On a phone-width screen the assistant starts closed so the page is visible first.
  const [askOpen, setAskOpen] = useState(() => readAskOpen(globalThis.localStorage) && !globalThis.matchMedia?.('(max-width: 1023px)').matches);
  useEffect(() => writeAskOpen(globalThis.localStorage, askOpen), [askOpen]);
  // Below 1024 px the assistant is an overlay over the screen, not a fixed 380 px column (audit P0-3).
  const narrow = useNarrow(1024);
  const ask = <AskSidebar contextLabel={contextLabel} projectId={route.kind === 'project' ? route.projectId : undefined} onClose={() => setAskOpen(false)} />;

  return (
    <AppShell sideNav={<AppNav route={route} projectName={projectName} />}>
      <Layout
        header={
          <LayoutHeader hasDivider padding={3}>
            <HStack hAlign="between" vAlign="center" gap={3}>
              <Breadcrumbs>
                <BreadcrumbItem href={hrefFor({kind: 'workspace', screen: 'projects'})} isCurrent={route.kind === 'workspace' && route.screen === 'projects'}>
                  Projects
                </BreadcrumbItem>
                {route.kind === 'project' ? <BreadcrumbItem href={hrefFor({kind: 'project', projectId: route.projectId, screen: 'home'})}>{projectName}</BreadcrumbItem> : null}
                {!(route.kind === 'workspace' && route.screen === 'projects') ? <BreadcrumbItem isCurrent>{label}</BreadcrumbItem> : null}
              </Breadcrumbs>
              <HStack gap={2} vAlign="center">
                {askOpen ? null : (
                  <Button label={`Ask ${ASSISTANT_NAME}`} tooltip="Open the assistant panel" variant="secondary" size="sm"
                    icon={<img className="hy-ask-btn__mark" src="/brand/saarthi-mark-32.png" alt="" aria-hidden="true" />} onClick={() => setAskOpen(true)} />
                )}
                <SegmentedControl label="Colour theme" size="sm" value={mode} onChange={v => onModeChange(v as ColorMode)}>
                  <SegmentedControlItem value="light" label="Light" />
                  <SegmentedControlItem value="dark" label="Dark" />
                  <SegmentedControlItem value="system" label="System" />
                </SegmentedControl>
              </HStack>
            </HStack>
          </LayoutHeader>
        }
        content={
          <LayoutContent padding={5} label="Screen">
            <Suspense fallback={<Spinner label="Loading screen" />}>
              <Screen route={route} />
            </Suspense>
            {askOpen && narrow ? (
              <div className="hy-ask-overlay" role="dialog" aria-label="Assistant">
                <div className="hy-ask-overlay__scrim" onClick={() => setAskOpen(false)} aria-hidden="true" />
                <div className="hy-ask-overlay__panel">{ask}</div>
              </div>
            ) : null}
          </LayoutContent>
        }
        end={askOpen && !narrow ? (
          <LayoutPanel width={380} hasDivider isScrollable={false} label="Assistant" role="complementary">
            {ask}
          </LayoutPanel>
        ) : undefined}
      />
    </AppShell>
  );
}
