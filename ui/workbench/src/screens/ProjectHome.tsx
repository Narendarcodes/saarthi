import {useMemo} from 'react';
import {buildChecks, type Check} from '../review/areas';
import {currentState} from '../review/decisions';
import {buildProjectHome, observationLine, type Observation} from '../review/projectHome';
import {StatusMark} from '../review/StatusMark';
import {useReviewLog} from '../review/useReviewLog';
import {useSnapshot} from '../data/useSnapshot';
import {hrefFor} from '../routes';
import {useCorridor} from './AreaReview';
import '../review/w4.css';
import '../review/w1.css';

/**
 * W1 Project home (wireframes/doc.md W1). Counts, not a score; every number comes from review/projectHome.ts.
 * The review clock's due date is set by the PIU and is not in the data, so it is shown as a labelled placeholder.
 */
const SHOWN = 5;

function pageChip(c: Check): string | null {
  const v = c.values[0];
  if (!v) return null;
  const name = v.source.doc.replace(/\s+\(R\d+\)$/, '').replace(/\.pdf$/i, '');
  return `${name} · p. ${v.source.page}`;
}

function ObsItem({o}: {o: Observation}) {
  const chips = [...new Set(o.checks.map(pageChip).filter(Boolean))] as string[];
  return (
    <li className="hy-w1-fix__item">
      <StatusMark state={o.result} />
      <div>
        <p className="hy-w1-fix__title">{o.title}</p>
        <p className="hy-w1-fix__meta">
          <span className="hy-mono">{o.checks[0].ruleId}</span>
          {o.checks.length > 1 ? <span> · {o.checks.length} checks, one observation</span> : null}
          {chips.slice(0, 2).map(c => <span key={c} className="hy-w1-chip">{c}</span>)}
        </p>
      </div>
    </li>
  );
}

export function ProjectHome({projectId}: {projectId: string}) {
  const {snapshot, loaded} = useSnapshot();
  const corridor = useCorridor();
  const review = useReviewLog(snapshot?.project ?? null);
  const checks = useMemo(() => buildChecks(snapshot, corridor), [snapshot, corridor]);
  const decided = review.status === 'online'
    ? (snapshot?.findings ?? []).filter(f => currentState(review.log.get(f.id)).decision !== null).length
    : null;
  const h = useMemo(() => buildProjectHome(checks, decided, {extracted: !!snapshot}), [checks, decided, snapshot]);
  const coverageHref = hrefFor({kind: 'project', projectId, screen: 'evaluation-centre'});

  if (loaded && !snapshot && !corridor) {
    return <div className="hy-w4 hy-w1"><h2>Overview</h2><p className="hy-w1__muted">No review results for this project yet.</p></div>;
  }

  const fix = h.fixBeforeApproval.slice(0, SHOWN);
  const more = h.fixBeforeApproval.length - fix.length;

  return (
    <div className="hy-w4 hy-w1">
      <header className="hy-w1__head">
        <div>
          <p className="hy-w1__eyebrow">{snapshot?.project ?? projectId}</p>
          <h2>Overview</h2>
        </div>
        <div className="hy-w1__actions">
          <a className="hy-w1-btn hy-w1-btn--primary" href={coverageHref}>Open coverage map</a>
          <button type="button" className="hy-w1-btn" disabled aria-describedby="hy-w1-later">Re-run review</button>
          <button type="button" className="hy-w1-btn" disabled aria-describedby="hy-w1-later">Draft observation letter</button>
          <span id="hy-w1-later" className="hy-w1__muted">Coming soon</span>
        </div>
      </header>

      <section className="hy-w1-top" aria-label="Review status">
        <div className="hy-w1-card">
          <h3>Review clock</h3>
          <p className="hy-w1-clock">{h.clock.label}: <strong>{h.clock.note}</strong></p>
          <p className="hy-w1__muted">15-day comment window. Starts on the date set by the PIU.</p>
        </div>
        <div className="hy-w1-card">
          <h3>Results</h3>
          <ul className="hy-w1-counts">
            <li><StatusMark state="Failed" /><b>{h.counts.Failed}</b></li>
            <li><StatusMark state="Needs review" /><b>{h.counts['Needs review']}</b></li>
            <li><StatusMark state="Couldn't confirm" /><b>{h.counts["Couldn't confirm"]}</b></li>
            <li><StatusMark state="Passed" /><b>{h.counts.Passed}</b></li>
            <li><span className="hy-w1-nc">Not checked</span><b>{h.notChecked.count} of {h.notChecked.total} rows</b></li>
          </ul>
          <p className="hy-w1__muted">{observationLine(h)}. Counts only, no score.{h.proposedNotCounted ? ` ${h.proposedNotCounted} proposed corridor checks are not in these counts.` : ''}</p>
        </div>
      </section>

      <section className="hy-w1-card hy-w1-fix" aria-labelledby="hy-w1-fix-h">
        <h3 id="hy-w1-fix-h">Fix before approval</h3>
        {fix.length ? (
          <ol>{fix.map(o => <ObsItem key={o.id} o={o} />)}</ol>
        ) : <p className="hy-w1__muted">No failed or needs-review checks.</p>}
        {more > 0 ? <p className="hy-w1__muted">{more} more on the <a href={coverageHref}>coverage map</a>.</p> : null}
      </section>

      <section className="hy-w1-card" aria-labelledby="hy-w1-steps-h">
        <h3 id="hy-w1-steps-h">Where this DPR is</h3>
        <ol className="hy-w1-steps">
          {h.steps.map(s => (
            <li key={s.id} data-state={s.state}>
              <span className="hy-w1-steps__label">{s.label}</span>
              <span className="hy-w1-steps__state">{s.state === 'done' ? 'Done' : s.state === 'current' ? 'In progress' : 'Placeholder'}</span>
              <span className="hy-w1__muted">{s.detail}</span>
            </li>
          ))}
        </ol>
      </section>

      <section className="hy-w1-card" aria-labelledby="hy-w1-docs-h">
        <h3 id="hy-w1-docs-h">Documents received</h3>
        <p className="hy-w1__muted">Documents cited by checks.</p>
        <ul className="hy-w1-docs">
          {h.documents.map(d => <li key={`${d.name}|${d.revision}`}><span>{d.name}</span>{d.revision ? <span className="hy-w1-chip">{d.revision}</span> : null}</li>)}
        </ul>
        {h.volumesWithoutDocument.length ? (
          <p className="hy-w1__muted">RFP volumes with no cited document: {h.volumesWithoutDocument.join(', ')}.</p>
        ) : null}
      </section>
    </div>
  );
}
