import {useCallback, useEffect, useMemo, useState} from 'react';
import '../review/w1.css';
import {dprUrl} from '../data/api';
import {IRC_COLUMNS as COL} from '../review/sideLabels';
import {EvidenceChip} from '../evidence/EvidenceChip';
import {plainParam} from '../../server/plain-names.mjs';

/**
 * IRC checks (owner decision 10 Dec 03:03 IST): dynamic requirements drafted from IRC clause text, one card per
 * requirement with the verbatim sentence beside it. Code computes each result from cited DPR values; the model
 * never decides. Data: /data/dynreq-results.json (sidecar scripts/dynreq_demo.py). Decisions: /api/dpr/requirements.
 */
type Check = {fact: string; dpr: number; op: string; irc: number; ok: boolean; page?: number; doc?: string; quote?: string; inputs?: Record<string, {value: number; page?: number}>};
type Res = {req_id: string; clause_no: string; kind: string; strength: string; plain: string; verbatim: string; applies_to?: string;
  state: string; needs?: string[]; problems?: string[]; checks?: Check[]; branch?: string};
type Data = {edition: string; project: string; assumed?: Record<string, string>; missing_standards?: {code: string; page: number; doc: string}[]; results: Res[]};
type Decision = {action: string; reviewer: string; reason?: string; created_at: string};

const ORDER = ['Failed', 'Deviation', 'Needs officer', 'Needs value', 'Draft rejected', 'Passed', 'Not applicable', 'Not a rule'];
const TONE: Record<string, string> = {Failed: 'bad', Deviation: 'warn', 'Needs officer': 'warn', 'Needs value': 'warn', 'Draft rejected': 'warn', Passed: 'ok'};
const LABEL: Record<string, string> = {'Draft rejected': 'Needs expert', Deviation: 'Deviation (should)'};
const DECIDED: Record<string, string> = {accept: 'Confirmed', reject: 'Rejected', modify: 'Edited'};
const short = (doc?: string) => (doc ?? '').replace(/^.*__/, '').replace(/\.pdf$/i, '');
/** "6 of 6 OK": a plain count of the rows code already marked OK (no model involved). */
export const okTally = (checks: {ok: boolean}[]) => `${checks.filter(c => c.ok).length} of ${checks.length} OK`;
const fmt = (n: number) => (Number.isInteger(n) ? String(n) : String(Math.round(n * 10000) / 10000));

export function IrcChecks() {
  const [data, setData] = useState<Data | null | undefined>(undefined);
  const [dec, setDec] = useState<Record<string, Decision>>({});
  const [showNA, setShowNA] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { fetch('/data/dynreq-results.json').then(r => (r.ok ? r.json() : null)).then(setData).catch(() => setData(null)); }, []);
  const loadDec = useCallback(() => fetch(dprUrl('/requirements')).then(r => r.json()).then(j => setDec(j?.result?.decisions ?? {})).catch(() => {}), []);
  useEffect(() => { loadDec(); }, [loadDec]);
  const decide = async (req_id: string, action: 'accept' | 'reject') => {
    const reason = action === 'reject' ? window.prompt('Why reject this requirement?') : undefined;
    if (action === 'reject' && !reason) return;
    setErr(null);
    const r = await fetch(dprUrl('/requirements'), {method: 'POST', headers: {'content-type': 'application/json', 'x-saarthi-client': 'workbench'}, body: JSON.stringify({req_id, action, reason})});
    const j = await r.json().catch(() => null);
    if (!j?.ok) setErr(j?.error ?? 'Could not save the decision'); else loadDec();
  };
  const rows = useMemo(() => (data?.results ?? []).slice().sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state) || a.req_id.localeCompare(b.req_id)), [data]);
  if (data === undefined) return <p className="hy-w1__muted">Loading…</p>;
  if (!data) return <div className="hy-w1"><h2>IRC checks</h2><p className="hy-w1__muted">No IRC check results yet for this project.</p></div>;
  const count = (s: string) => rows.filter(r => r.state === s).length;
  const shown = rows.filter(r => showNA || (r.state !== 'Not applicable' && r.state !== 'Not a rule'));
  const confirmed = rows.filter(r => dec[r.req_id]?.action === 'accept').length;
  return (
    <div className="hy-w4 hy-w1 hy-irc">
      <header className="hy-w1__head">
        <div>
          <p className="hy-w1__eyebrow">{data.project} · {data.edition} · traffic and design-period clauses</p>
          <h2>IRC checks</h2>
          <p className="hy-w1__muted">Each rule was drafted from the IRC sentence shown beside it. Saarthi’s deterministic calculators compute each result from DPR values with their page; the language model never guesses a calculation. Rules stay “draft” until an expert confirms them once for this edition.</p>
        </div>
      </header>
      <p className="hy-irc__summary" role="status">
        <b>{count('Passed')}</b> passed · <b>{count('Failed') + count('Deviation')}</b> off the code · <b>{count('Needs officer')}</b> for the officer · <b>{count('Draft rejected') + count('Needs value')}</b> need an expert or a value · <b>{count('Not applicable')}</b> not applicable to this road · <b>{confirmed}</b> of {rows.length} rules confirmed
      </p>
      {data.assumed ? <p className="hy-w1__muted">Assumed for this run: {Object.entries(data.assumed).map(([k, v]) => `${k.replace('_', ' ')} = ${v}`).join('; ')}.</p> : null}
      {err ? <p className="hy-irc__err" role="alert">{err}</p> : null}
      <label className="hy-irc__toggle"><input type="checkbox" checked={showNA} onChange={e => setShowNA(e.target.checked)} /> Show rules that do not apply to this road</label>
      <ol className="hy-irc__list">
        {shown.map(r => {
          const d = dec[r.req_id];
          return (
            <li key={r.req_id} className="hy-irc__card" data-tone={TONE[r.state]}>
              <details className="hy-irc__fold">
              <summary className="hy-irc__top">
                <span className="hy-mono">{data.edition} cl. {r.clause_no}</span>
                <span className="hy-irc__what">{r.plain}</span>
                <span className="hy-irc__state">{LABEL[r.state] ?? r.state}</span>
                {r.checks?.length ? <span className="hy-irc__tally">{okTally(r.checks)}</span> : null}
              </summary>
              <blockquote className="hy-irc__quote">“{r.verbatim}”</blockquote>
              <p className="hy-irc__plain"><b>Saarthi checks:</b> {r.plain}</p>
              <p className="hy-w1__muted">Applies to: {r.applies_to ?? 'all roads'} · Strength: {r.strength} · Type: {r.kind}</p>
              {r.checks?.length ? (
                <table className="hy-irc__tbl hy-stack"><thead><tr><th>{COL.value}</th><th>{COL.requires}</th><th>{COL.result}</th><th>{COL.page}</th></tr></thead>
                  <tbody>{r.checks.map((c, i) => (
                    <tr key={i}><td data-label={COL.value}><span className="hy-mono">{fmt(c.dpr)}</span> <span className="hy-w1__muted">{plainParam(c.fact)}</span></td>
                      <td data-label={COL.requires}><span className="hy-mono">{c.op} {fmt(c.irc)}</span> <span className="hy-w1__muted">{data.edition} cl. {r.clause_no}</span></td><td data-label={COL.result}>{c.ok ? 'OK' : 'Off'}</td>
                      <td data-label={COL.page}>{c.page && c.doc ? <span title={c.quote ?? ''}><EvidenceChip source={{doc: c.doc, page: c.page, cell: plainParam(c.fact)}} /></span> : c.page ? `p. ${c.page}` : '—'}</td></tr>
                  ))}</tbody></table>
              ) : null}
              {r.checks?.[0]?.inputs ? <p className="hy-w1__muted">Inputs: {Object.entries(r.checks[0].inputs).map(([k, v]) => `${k} = ${fmt(v.value)}`).join(', ')}</p> : null}
              {r.needs?.length ? <p className="hy-irc__needs">{r.state === 'Needs officer' ? 'Officer decides: ' : 'Needs: '}{r.needs.join(', ')}</p> : null}
              {r.problems?.length ? <p className="hy-irc__needs">Expert input needed: {r.problems.join('; ')}</p> : null}
              <div className="hy-irc__act">
                {d ? <span className="hy-w1__muted">{DECIDED[d.action] ?? d.action} by {d.reviewer}{d.reason ? `: ${d.reason}` : ''}</span> : <span className="hy-w1__muted">Draft rule, not yet confirmed</span>}
                <button type="button" className="hy-w1-btn" onClick={() => decide(r.req_id, 'accept')}>Confirm rule</button>
                <button type="button" className="hy-w1-btn" onClick={() => decide(r.req_id, 'reject')}>Reject</button>
              </div>
              </details>
            </li>
          );
        })}
      </ol>
      {data.missing_standards?.length ? (
        <section className="hy-w1-card">
          <h3>Standards the DPR cites that are not in the library ({data.missing_standards.length})</h3>
          <p className="hy-w1__muted">Checks against these codes cannot run until each edition is added to the Knowledge Base.</p>
          <ul className="hy-irc__miss">{data.missing_standards.map(m => <li key={m.code}><span className="hy-mono">{m.code}</span> <span className="hy-w1__muted">first cited in {short(m.doc)} p. {m.page}</span></li>)}</ul>
        </section>
      ) : null}
    </div>
  );
}
