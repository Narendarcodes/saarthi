import {useEffect, useMemo, useState} from 'react';
import {Spinner} from '@astryxdesign/core/Spinner';
import {EvidenceChip} from '../evidence/EvidenceChip';
import {KIND_LABEL, fmtMs, fmtTokens, groupByDay, parseActivity, timeIST, toolFamily, type Activity, type ActivityEvent} from '../review/activity';
import {PURPOSE} from '../review/purpose';
import '../review/engine.css';
import '../review/w4.css';
import '../review/w1.css';
import '../review/s02.css';
import {dprUrl} from '../data/api';

/**
 * Run history (Spec 02 AC2.10): two views of the engine's own records (GET /api/dpr/activity).
 * Activity is a friendly timeline (imports, extraction, check runs, decisions, Ask questions with their sources);
 * Telemetry is one row per recorded tool run (tool, duration, status, model, tokens when known).
 */
function useActivity(): {data: Activity | null; loaded: boolean} {
  const [s, setS] = useState<{data: Activity | null; loaded: boolean}>({data: null, loaded: false});
  useEffect(() => {
    let on = true;
    fetch(dprUrl('/activity'), {cache: 'no-store'}).then(r => r.json()).catch(() => null).then(j => on && setS({data: parseActivity(j), loaded: true}));
    return () => { on = false; };
  }, []);
  return s;
}

function EventItem({e}: {e: ActivityEvent}) {
  return (
    <li className="hy-rh__ev" data-kind={e.kind}>
      <span className="hy-rh__time hy-mono">{timeIST(e.at)}</span>
      <div className="hy-rh__body">
        <p className="hy-rh__title"><span className="hy-rh__kind">{KIND_LABEL[e.kind]}</span> {e.kind === 'ask' ? <q>{e.title}</q> : e.title}</p>
        <p className="hy-rh__detail">{e.kind === 'ask' ? <><b>Answer:</b> {e.detail}</> : e.detail}</p>
        {e.kind === 'ask' ? (
          <p className="hy-w1__muted">Asked by {e.reviewer ?? 'Unidentified'} · {e.mode === 'model' ? 'answered by the model' : 'answered from the review tools'}</p>
        ) : null}
        {e.kind === 'ask' && e.sources.length ? (
          <span className="hy-s2-chips">{e.sources.slice(0, 6).map((s, i) => <EvidenceChip key={i} source={{doc: s.doc, page: s.page ?? 1, docId: s.doc_id}} />)}
            {e.sources.length > 6 ? <span className="hy-w1__muted">+{e.sources.length - 6} more</span> : null}</span>
        ) : null}
      </div>
    </li>
  );
}

export function ReviewRunW7({projectId}: {projectId: string}) {
  const {data, loaded} = useActivity();
  const [view, setView] = useState<'activity' | 'telemetry'>('activity');
  const [family, setFamily] = useState<string>('All');
  const days = useMemo(() => (data ? groupByDay(data.events) : []), [data]);
  const families = useMemo(() => ['All', ...new Set((data?.telemetry ?? []).map(t => toolFamily(t.tool)))], [data]);
  const rows = (data?.telemetry ?? []).filter(t => family === 'All' || toolFamily(t.tool) === family);

  return (
    <div className="hy-w4 hy-w1 hy-s2 hy-rh">
      <header className="hy-w1__head">
        <div>
          <p className="hy-w1__eyebrow">{data?.project ?? projectId} · DPR review</p>
          <h2>Run history</h2>
          <p className="hy-s2-purpose">{PURPOSE.runHistory}</p>
        </div>
      </header>
      <div className="hy-area__tabs hy-ec__tabs" role="tablist" aria-label="Run history views">
        <button role="tab" type="button" aria-selected={view === 'activity'} onClick={() => setView('activity')}>Activity{data ? <span className="hy-mono"> {data.events.length}</span> : null}</button>
        <button role="tab" type="button" aria-selected={view === 'telemetry'} onClick={() => setView('telemetry')}>Telemetry{data ? <span className="hy-mono"> {data.telemetry.length}</span> : null}</button>
      </div>

      {!loaded ? <Spinner label="Reading the run history" /> : !data ? (
        <p className="hy-w1__muted">The review engine is not running, so the run history can’t be read.</p>
      ) : view === 'activity' ? (
        <section aria-label="Activity">
          <p className="hy-w1__muted">Newest first. Times in IST.</p>
          {days.length ? days.map(d => (
            <div key={d.day} className="hy-rh__day">
              <h3>{d.day}</h3>
              <ol className="hy-rh__list">{d.events.map((e, i) => <EventItem key={`${e.at}-${i}`} e={e} />)}</ol>
            </div>
          )) : <p className="hy-w1__muted">Nothing recorded for this project yet.</p>}
        </section>
      ) : (
        <section aria-label="Telemetry">
          <div className="hy-area__filters hy-ec__filters" role="group" aria-label="Filter by tool">
            {families.map(f => <button key={f} type="button" aria-pressed={family === f} onClick={() => setFamily(f)}>{f}</button>)}
          </div>
          <p className="hy-w1__muted">One row per recorded tool run, newest first. “—” means the run did not record it.</p>
          <div className="hy-rh__scroll">
            <table className="hy-rh__table hy-stack">
              <thead><tr><th scope="col">Time (IST)</th><th scope="col">Tool</th><th scope="col">Target</th><th scope="col" className="num">Duration</th><th scope="col">Status</th><th scope="col">Model</th><th scope="col" className="num">Tokens</th></tr></thead>
              <tbody>{rows.map((t, i) => (
                <tr key={i}>
                  <td data-label="Time" className="hy-mono">{new Date(t.at).toLocaleString('en-IN', {timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false})}</td>
                  <td data-label="Tool" className="hy-mono">{t.tool}</td>
                  <td data-label="Target" className="hy-rh__target">{t.target}</td>
                  <td data-label="Duration" className="num hy-mono">{fmtMs(t.ms)}</td>
                  <td data-label="Status"><span className="hy-eng__tag" data-k={/^(ok|Passed)$/.test(t.status) ? 'ok' : 'warn'}>{t.status}</span></td>
                  <td data-label="Model" className="hy-rh__model">{t.model ?? '—'}</td>
                  <td data-label="Tokens" className="num hy-mono">{fmtTokens(t.tokens)}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
