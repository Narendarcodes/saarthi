import {Spinner} from '@astryxdesign/core/Spinner';
import {useEngine} from '../data/useSnapshot';
import {EngineOffline} from './EngineOffline';
import '../review/engine.css';
import {SegmentedControl, SegmentedControlItem} from '@astryxdesign/core/SegmentedControl';
import {useColorMode, type ColorMode} from '../shell/colorMode';
import {roleLabel, useAuth} from '../auth/auth';

/**
 * Settings: what this workspace is actually configured to do, read from the running engine. The review rules
 * listed are enforced in code (letter.ts, decisions.ts, answerRegistry.tsx), so they are stated, not toggled.
 */
export function Settings() {
  const {health, loaded} = useEngine();
  const {mode, setMode} = useColorMode();
  const auth = useAuth();
  if (!loaded) return <Spinner label="Loading settings" />;
  return (
    <section className="hy-eng" aria-labelledby="hy-set">
      <header><h1 id="hy-set">Settings</h1></header>
      <section className="hy-eng__card" aria-labelledby="hy-set-d">
        <h2 id="hy-set-d">Display</h2>
        <SegmentedControl label="Display mode" size="sm" value={mode} onChange={v => setMode(v as ColorMode)}>
          <SegmentedControlItem value="light" label="Light" />
          <SegmentedControlItem value="dark" label="Dark" />
          <SegmentedControlItem value="system" label="Match device" />
        </SegmentedControl>
      </section>
      <section className="hy-eng__card" aria-labelledby="hy-set-a">
        <h2 id="hy-set-a">Account</h2>
        {auth.enabled && auth.user ? (
          <>
            <dl><dt>Signed in as</dt><dd>{auth.user.name}</dd><dt>Username</dt><dd>{auth.user.username}</dd><dt>Email</dt><dd style={{overflowWrap: "anywhere"}}>{auth.user.email || "—"}</dd><dt>Role</dt><dd>{roleLabel(auth.user.role)}</dd></dl>
            <p className="hy-eng__muted">{auth.user.role === 'admin' ? 'You can set up models, import standards and confirm or reject rules.' : 'You can review projects. Model setup, standards and rule decisions are for an Admin.'}</p>
            <button type="button" className="hy-hw__btn" onClick={() => void auth.signOut()}>Sign out</button>
          </>
        ) : <p className="hy-eng__muted">Sign-in is off on this machine, so the reviewing officer below is used for every decision. An Admin turns it on by adding accounts (Help, Sign-in and roles).</p>}
      </section>
      <section className="hy-eng__card" aria-labelledby="hy-set-w">
        <h2 id="hy-set-w">Workspace</h2>
        {health ? (
          <dl>
            <dt>Project</dt><dd>{health.project ?? 'Not set'}</dd>
            <dt>Reviewing officer</dt><dd>{health.reviewer}</dd>
            <dt>Standard edition</dt><dd>{health.edition}</dd>
            <dt>Assistant model</dt><dd>{health.llm ?? 'Not configured'}</dd>
            <dt>Decisions</dt><dd>{health.review ? 'Saved to the review log' : 'Not saved'}</dd>
          </dl>
        ) : <EngineOffline what="workspace settings" />}
      </section>
      <section className="hy-eng__card" aria-labelledby="hy-set-r">
        <h2 id="hy-set-r">Review rules</h2>
        <dl>
          <dt>Officer decision</dt><dd>Required on every finding before it can enter the letter.</dd>
          <dt>Locking</dt><dd>Accepted findings are locked. Unlocking needs a reason and is kept in the history.</dd>
          <dt>Notes</dt><dd>Required for Not applicable and Disagree.</dd>
          <dt>Sources</dt><dd>Assistant statements without a source page are marked Unverified and never counted.</dd>
          <dt>Data</dt><dd>Reports, findings and decisions stay on this device.</dd>
        </dl>
      </section>
    </section>
  );
}
