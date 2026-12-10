import {SideNav, SideNavHeading, SideNavItem, SideNavSection} from '@astryxdesign/core/SideNav';
import {Text} from '@astryxdesign/core/Text';
import {useSnapshot} from '../data/useSnapshot';
import {useAuth} from '../auth/auth';
import {PROJECT_SCREENS, WORKSPACE_SCREENS, hrefFor, type Route} from '../routes';

/** Two-level navigation: WORKSPACE always, PROJECT only when a project is open. */
export function AppNav({route, projectName}: {route: Route; projectName?: string}) {
  const {source, loaded} = useSnapshot();
  const status = !loaded ? 'Connecting…' : source === 'live' ? 'Live · engine connected' : source === 'export' ? 'Engine offline · last export' : 'No review data';
  const auth = useAuth();
  const activeWorkspace = route.kind === 'workspace' ? route.screen : 'projects';
  return (
    <SideNav
      header={
        <SideNavHeading
          heading="DPR Review"
          subheading="NHAI"
          // Owner 5 Dec 2026: NHAI logo everywhere in the shell; the Saarthi logo appears only in the Ask panel.
          icon={<img className="hy-nhai-logo" src="/brand/nhai.svg" alt="NHAI" />}
          headingHref="#/projects"
        />
      }
      footer={
        <div className="hy-navfoot">
          <a className="hy-navfoot__settings" href={hrefFor({kind: 'workspace', screen: 'settings'})} aria-current={route.kind === 'workspace' && route.screen === 'settings' ? 'page' : undefined}>⚙ Settings</a>
          {auth.enabled && auth.user ? (
            <div className="hy-navfoot__user">
              <span title={`${auth.user.username} · ${auth.user.role === 'admin' ? 'Admin' : 'Reviewer'}`}>{auth.user.name}</span>
              <button type="button" className="hy-navfoot__out" onClick={() => void auth.signOut()}>Sign out</button>
            </div>
          ) : null}
          <Text type="supporting" color="secondary"><span className="hy-live-dot" data-live={source === 'live' ? 'true' : undefined} aria-hidden="true" />{status}</Text>
        </div>
      }>
      {route.kind === 'project' ? (
        <SideNavSection title="">
          <SideNavItem label="← All projects" href={hrefFor({kind: 'workspace', screen: 'projects'})} isSelected={false} />
        </SideNavSection>
      ) : (
      <SideNavSection title="Workspace">
        {WORKSPACE_SCREENS.filter(s => s.nav).map(s => (
          <SideNavItem
            key={s.id}
            label={s.label}
            href={hrefFor({kind: 'workspace', screen: s.id})}
            isSelected={route.kind === 'workspace' ? activeWorkspace === s.id : false}
          />
        ))}
      </SideNavSection>
      )}
      {route.kind === 'project' ? (
        <SideNavSection title="Project" subtitle={projectName}>
          {PROJECT_SCREENS.filter(s => s.nav).map(s => (
            <SideNavItem
              key={s.id}
              label={s.label}
              href={hrefFor({kind: 'project', projectId: route.projectId, screen: s.id})}
              isSelected={route.screen === s.id || (s.id === 'report' && (route.screen === 'register' || route.screen === 'letter'))}
            />
          ))}
        </SideNavSection>
      ) : null}
    </SideNav>
  );
}
