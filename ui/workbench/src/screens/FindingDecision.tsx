/**
 * W4 Finding and officer decision (wireframes/doc.md W4; UI brief 6 Dec, slice 1).
 * Title in plain words -> side-by-side source pages with the stored bbox -> value table (real snapshot values,
 * numbers in mono) -> four decisions with an editable observation -> audit trail.
 * Decisions go to the sidecar's dpr_review via /api/dpr/review. No localStorage: offline = "Not saved".
 * Accept locks the item; unlocking is an explicit, logged action with a reason.
 */
import {useEffect, useState} from 'react';
import {SourcePane} from '../evidence/SourcePane';
import type {SnapshotFinding} from '../data/lineage';
import {DECISION_OPTIONS, auditTrail, currentState, decisionLabel, fmtIST, plainTitle, twoPaneSides, validateDecision, valueTable, type LogDecision, type LogEntry} from '../review/decisions';
import type {SaveResult, SidecarStatus} from '../review/useReviewLog';
import {Icon, StatusMark} from '../review/StatusMark';
import '../review/w4.css';
import '../review/w8.css';
import {CorridorDock} from '../corridor/CorridorDock';
import {shortDocName} from "../review/sources";

type Props = {
  findings: SnapshotFinding[];
  finding: SnapshotFinding;
  entries: LogEntry[] | undefined;
  status: SidecarStatus;
  reviewer: string | null;
  save: (f: SnapshotFinding, d: LogDecision, note: string, observation: string) => Promise<SaveResult>;
  onBack: () => void;
  /** Open another finding (from the corridor drawer). */
  onOpenFinding?: (id: string) => void;
};

export function FindingDecision({findings, finding: f, entries, status, reviewer, save, onBack, onOpenFinding}: Props) {
  const state = currentState(entries);
  const [observation, setObservation] = useState(state.observation ?? f.message);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{kind: 'error' | 'offline' | 'ok'; text: string} | null>(null);
  useEffect(() => {
    setObservation(currentState(entries).observation ?? f.message);
    setNote('');
    setMsg(null);
    // reset only when the finding changes, not on every log refresh
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [f.id]);

  const panes = twoPaneSides(f, findings);
  const table = valueTable(findings, f);
  const trail = auditTrail(f, entries);
  const offline = status === 'offline';
  const controlsOff = busy || state.locked || offline || status === 'checking';
  const clause = f.clause ? `${f.clause.standard} ${f.clause.edition} cl. ${f.clause.clause_no}` : 'Consistency check';

  async function submit(d: LogDecision) {
    const err = validateDecision(d, note);
    if (err) { setMsg({kind: 'error', text: err}); return; }
    setBusy(true);
    const r = await save(f, d, note, observation);
    setBusy(false);
    if (r.ok) { setMsg({kind: 'ok', text: `${decisionLabel(d)}: saved to the review log`}); setNote(''); }
    else setMsg({kind: r.offline ? 'offline' : 'error', text: r.offline ? 'Not saved: offline' : `Not saved: ${r.error}`});
  }

  return (
    <article className="hy-w4" aria-labelledby="hy-w4-title">
      <button type="button" className="hy-w4__back" onClick={onBack}>Back to checks</button>
      <header className="hy-w4__head">
        <h2 id="hy-w4-title">{plainTitle(f, findings)}</h2>
        <p className="hy-w4__engine">{f.message}</p>
        <div className="hy-w4__meta">
          <StatusMark state={f.state} />
          <span>Proposed severity: <b>{f.severity}</b></span>
          <span className="hy-mono">{f.rule_id}@{f.rule_version}</span>
          <span>{f.title}</span>
          <span>{clause}</span>
          <span className="hy-w4__machine">Draft</span>
        </div>
      </header>

      {/* Two-pane viewer (owner 13 Dec 2026): the page that was checked and what it was checked against, equal width >= 1024 px, stacked below */}
      <section aria-label="Source pages" className="hy-w4__panes" data-count={panes.length}>
        {panes.map(p => (
          <SourcePane key={p.key} source={p.source} caption={p.caption} kind={p.kind}>
            {p.kind === 'standard' ? (
              <div className="hy-w4__irc">
                <p className="hy-mono">{p.clause}</p>
                <p>{p.requirement}</p>
              </div>
            ) : null}
          </SourcePane>
        ))}
      </section>

      <section aria-labelledby="hy-w4-values">
        <h3 id="hy-w4-values">Values</h3>
        <table className="hy-w4-table">
          <thead>
            <tr>
              <th scope="col">Item</th>
              {table.columns.map(c => <th key={`${c.doc}-${c.page}`} scope="col">{shortDocName(c.doc)} <span className="hy-mono">p. {c.page}{c.printed && c.printed !== String(c.page) ? ` (printed ${c.printed})` : ''}</span></th>)}
              <th scope="col">Result</th>
            </tr>
          </thead>
          <tbody>
            {table.rows.map((r, i) => (
              <tr key={`${r.findingId}-${i}`} data-current={r.current ? 'true' : undefined}>
                <th scope="row">{r.label}{r.current && table.rows.length > 1 && table.rows.some(x => !x.current) ? <em> (this finding)</em> : null}</th>
                {r.cells.map((c, j) => <td key={j} className="hy-mono">{c ?? '—'}</td>)}
                <td><StatusMark state={r.state} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section aria-labelledby="hy-w4-decide" className="hy-w4__decide">
        <h3 id="hy-w4-decide">Officer decision</h3>
        <div className="hy-w4__sidecar" data-s={status} role="status">
          {status === 'online' ? <>Signed in as <b>{reviewer ?? 'officer'}</b></> : null}
          {status === 'checking' ? 'Connecting…' : null}
          {offline ? <><b>Offline</b> · decisions can't be saved until the review engine is running.</> : null}
        </div>
        {state.decision ? (
          <p className="hy-w4__current">
            {state.locked ? <Icon name="lock" /> : null}
            Current: <b>{decisionLabel(state.decision)}</b>{state.last ? ` · ${state.last.reviewer} · ${fmtIST(state.last.created_at)}` : ''}{state.locked ? ' · locked' : ''}
          </p>
        ) : null}
        <label className="hy-w4__field">
          Observation wording (goes into the letter)
          <textarea value={observation} onChange={e => setObservation(e.target.value)} rows={3} readOnly={state.locked} disabled={offline} />
        </label>
        <label className="hy-w4__field">
          {state.locked ? 'Reason for unlocking (required)' : 'Note (required for Not applicable and Disagree)'}
          <textarea value={note} onChange={e => setNote(e.target.value)} rows={2} disabled={offline || busy} />
        </label>
        <div className="hy-w4__acts" role="group" aria-label="Decision">
          {DECISION_OPTIONS.map(o => (
            <button key={o.id} type="button" title={o.hint} aria-pressed={state.decision === o.id} disabled={controlsOff} onClick={() => void submit(o.id)}>
              {o.label}{o.noteRequired ? <span className="hy-w4__req"> · note</span> : null}
            </button>
          ))}
          {state.locked ? <button type="button" className="hy-w4__unlock" disabled={busy || offline} onClick={() => void submit('unlock')}>Unlock (logged)</button> : null}
        </div>
        {msg ? <p className="hy-w4__msg" data-k={msg.kind} role={msg.kind === 'ok' ? 'status' : 'alert'}>{msg.text}</p> : null}
      </section>

      <section aria-labelledby="hy-w4-audit">
        <h3 id="hy-w4-audit">Audit trail</h3>
        <ol className="hy-w4-trail">
          {trail.map((s, i) => (
            <li key={i} data-kind={s.kind}>
              <span className="hy-w4-trail__kind">{s.kind}</span>
              <span className="hy-w4-trail__what">{s.what}</span>
              <span className="hy-w4-trail__meta">
                <span>{s.who}</span><span>{s.when}</span><span className="hy-mono">{s.ruleVersion === '—' ? 'rule n/a' : `rule v${s.ruleVersion}`}</span><span className="hy-mono">rev {s.revision}</span>
              </span>
            </li>
          ))}
          {!entries?.length ? <li data-kind="Officer"><span className="hy-w4-trail__kind">Officer</span><span className="hy-w4-trail__what">Decision required</span></li> : null}
        </ol>
      </section>
      <CorridorDock findings={findings} finding={f} onOpen={onOpenFinding} />
    </article>
  );
}
