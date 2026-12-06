import {Spinner} from '@astryxdesign/core/Spinner';
import {useEngine} from '../data/useSnapshot';
import {EngineOffline} from './EngineOffline';
import '../review/engine.css';

/**
 * Settings: what this workspace is actually configured to do, read from the running engine. The review rules
 * listed are enforced in code (letter.ts, decisions.ts, answerRegistry.tsx), so they are stated, not toggled.
 */
export function Settings() {
  const {health, loaded} = useEngine();
  if (!loaded) return <Spinner label="Loading settings" />;
  return (
    <section className="hy-eng" aria-labelledby="hy-set">
      <header><h1 id="hy-set">Settings</h1></header>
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
