/**
 * Spec 10 T10.2: decide from the register row. Confirm saves at once; Needs correction takes an optional note;
 * Dismiss needs a reason code (OTHER also a note). A merged row (VDF swap) writes one entry per finding.
 */
import {useState} from 'react';
import type {SnapshotFinding} from '../data/lineage';
import {currentState, decisionLabel, fmtIST, type LogDecision, type LogEntry} from '../review/decisions';
import {REASONS, ROW_ACTIONS, readableNote, rowDecision, validateRow, type ReasonCode, type RowAction} from '../review/reasons';
import type {SaveResult, SidecarStatus} from '../review/useReviewLog';

type Props = {
  findings: SnapshotFinding[];
  log: Map<string, LogEntry[]>;
  status: SidecarStatus;
  save: (f: SnapshotFinding, d: LogDecision, note: string, observation: string) => Promise<SaveResult>;
  onSaved: (text: string) => void;
};

const GLYPH: Record<RowAction, string> = {confirm: 'M3.5 8.5l3 3 6-7', correction: 'M3 13h3l7-7-3-3-7 7v3z', dismiss: 'M4 4l8 8M12 4l-8 8'};
function Glyph({id}: {id: RowAction}) {
  return <svg aria-hidden="true" viewBox="0 0 16 16" width="14" height="14"><path d={GLYPH[id]} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}

export function RowDecide({findings, log, status, save, onSaved}: Props) {
  const [open, setOpen] = useState<RowAction | null>(null);
  const [code, setCode] = useState<ReasonCode | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const state = currentState(log.get(findings[0]?.id ?? ''));
  const off = busy || status !== 'online' || !findings.length;
  const current: RowAction | null = state.decision === 'accept_observation' ? 'confirm' : state.decision === 'needs_site_verification' ? 'correction'
    : state.decision ? 'dismiss' : null;

  async function run(action: RowAction) {
    const bad = validateRow(action, code, note);
    if (bad) { setErr(bad); return; }
    const d = rowDecision(action, code, note);
    setBusy(true); setErr(null);
    for (const f of findings) {
      const obs = currentState(log.get(f.id)).observation ?? f.message;
      const r = await save(f, d.decision, d.note, obs);
      if (!r.ok) { setBusy(false); setErr(r.offline ? 'Not saved: offline' : `Not saved: ${r.error}`); return; }
    }
    setBusy(false); setOpen(null); setCode(null); setNote('');
    onSaved(`Decision saved: ${ROW_ACTIONS.find(a => a.id === action)!.label}`);
  }

  const last = state.last;
  return (
    <div className="hy-w5-decide" onKeyDown={e => e.stopPropagation()}>
      <p className="hy-w5-decide__now">
        <b>{state.decision ? decisionLabel(state.decision) : 'No decision'}</b>
        {last ? <span className="hy-w1__muted"> · {last.reviewer} · {fmtIST(last.created_at)}</span> : null}
        {last?.reason ? <span className="hy-w5-decide__why">{readableNote(last.reason)}</span> : null}
      </p>
      {state.locked ? <p className="hy-w1__muted">Locked. Open the finding to unlock (logged).</p> : (
        <div className="hy-w5-decide__acts" role="group" aria-label="Decide">
          {ROW_ACTIONS.map(a => (
            <button key={a.id} type="button" className="hy-act" data-act={a.id} disabled={off} aria-pressed={current === a.id}
              aria-expanded={a.id === 'confirm' ? undefined : open === a.id}
              onClick={() => (a.id === 'confirm' ? void run('confirm') : (setOpen(open === a.id ? null : a.id), setErr(null)))}>
              <Glyph id={a.id} />{a.label}</button>
          ))}
        </div>
      )}
      {open && !state.locked ? (
        <div className="hy-w5-decide__form">
          {open === 'dismiss' ? (
            <label>Reason
              <select value={code ?? ''} onChange={e => setCode((e.target.value || null) as ReasonCode | null)}>
                <option value="">Pick a reason…</option>
                {REASONS.map(r => <option key={r.code} value={r.code}>{r.label}</option>)}
              </select>
            </label>
          ) : null}
          <label>{open === 'dismiss' && code === 'OTHER' ? 'Note (required)' : 'Note (optional)'}
            <textarea rows={2} value={note} onChange={e => setNote(e.target.value)} />
          </label>
          <div className="hy-w5-decide__acts">
            <button type="button" className="hy-act" data-act={open} data-solid="true" disabled={off} onClick={() => void run(open)}>Save {open === 'dismiss' ? 'dismissal' : 'correction'}</button>
            <button type="button" className="hy-act" data-act="cancel" onClick={() => { setOpen(null); setErr(null); }}>Cancel</button>
          </div>
        </div>
      ) : null}
      {err ? <p className="hy-w4__msg" data-k="error" role="alert">{err}</p> : null}
      {status === 'offline' ? <p className="hy-w1__muted">Offline · decisions can't be saved.</p> : null}
    </div>
  );
}
