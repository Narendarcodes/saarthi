import {useCallback, useEffect, useState} from 'react';
import {Spinner} from '@astryxdesign/core/Spinner';
import {useEngine} from '../data/useSnapshot';
import {EngineOffline} from './EngineOffline';
import '../review/engine.css';
import {canAdmin, useAuth} from '../auth/auth';
import {APPROVAL, importErrors, readLines, type KbEdition, type MissingCode} from '../review/kbModel';
import {dprUrl} from '../data/api';

/**
 * Knowledge Base (Spec 04): the standards the engine holds, what it could and could not read from each,
 * importing a new IRC or MoRTH standard, the codes the DPR cites that the library lacks, and expert
 * Confirm / Reject on rules awaiting an expert. EPC Schedules A–D are DPR documents and stay with the project.
 */
const H = {'content-type': 'application/json', 'x-saarthi-client': 'workbench'};
const post = (b: object) => fetch(dprUrl('/kb'), {method: 'POST', headers: H, body: JSON.stringify(b)}).then(r => r.json());

export function KnowledgeBase() {
  const {catalog, health, loaded} = useEngine();
  const admin = canAdmin(useAuth());
  const [kb, setKb] = useState<{editions: KbEdition[]; missing: MissingCode[]} | null>(null);
  const [form, setForm] = useState({issuer: 'IRC', edition: '', pdf: ''});
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{kind: 'err' | 'ok'; text: string[]} | null>(null);
  const [reject, setReject] = useState<{key: string; reason: string} | null>(null);
  const loadKb = useCallback(() => fetch(dprUrl('/kb')).then(r => r.json()).then(j => setKb(j?.ok ? j.result : null)).catch(() => {}), []);
  useEffect(() => { void loadKb(); }, [loadKb]);

  if (!loaded) return <Spinner label="Loading standards" />;
  const approved = catalog?.rules.filter(r => r.approval_status === 'expert_confirmed').length ?? 0;
  const reportFor = (edition: string) => kb?.editions.find(e => e.edition === edition)?.parse_report ?? null;

  const doImport = async () => {
    const e = importErrors(form);
    if (e.length) return setMsg({kind: 'err', text: e});
    setBusy('Importing standard'); setMsg(null);
    const j = await post({action: 'import', ...form}).catch(() => null);
    setBusy(null);
    if (!j?.ok) return setMsg({kind: 'err', text: [j?.error ?? 'Import failed']});
    const r = j.result;
    setMsg({kind: 'ok', text: [r.new ? `${r.edition} imported: ${r.report.clauses} clauses, ${r.report.tables} tables.` : `${r.edition} is already in the library.`, 'Reloading…']});
    setTimeout(() => window.location.reload(), 900);
  };
  const review = async (rule_id: string, version: string, decision: 'accept' | 'reject', reason?: string) => {
    setBusy('Saving decision');
    const j = await post({action: 'rule', rule_id, version, decision, reason}).catch(() => null);
    setBusy(null);
    if (!j?.ok) return setMsg({kind: 'err', text: [j?.error ?? 'Could not save the decision']});
    setReject(null);
    setMsg({kind: 'ok', text: [`${rule_id} ${decision === 'accept' ? 'approved' : 'rejected'}. ${j.result.note}`, 'Reloading…']});
    setTimeout(() => window.location.reload(), 900);
  };

  return (
    <section className="hy-eng hy-np" aria-labelledby="hy-kb">
      <header>
        <h1 id="hy-kb">Knowledge Base</h1>
        <p className="hy-eng__sub">Standards and rules the review engine uses. EPC Schedules A–D are DPR documents, so they stay with each project.</p>
      </header>
      {!catalog ? <EngineOffline what="standards and rules" /> : (
        <>
          <ul className="hy-eng__stats">
            <li><b>{catalog.standards.length}</b><span>Standards</span></li>
            <li><b>{catalog.standards.reduce((n, s) => n + s.clauses, 0)}</b><span>Clauses</span></li>
            <li><b>{catalog.rules.length}</b><span>Rules</span></li>
            <li><b>{approved}</b><span>Expert-approved rules</span></li>
          </ul>
          {busy ? <Spinner label={busy} /> : null}
          {msg ? <div role={msg.kind === 'err' ? 'alert' : 'status'} className={msg.kind === 'err' ? 'hy-np__err' : 'hy-np__ok'}>{msg.text.map(t => <p key={t}>{t}</p>)}</div> : null}
          <section className="hy-eng__card" aria-labelledby="hy-kb-imp">
            <h2 id="hy-kb-imp">Import a standard</h2>
            <p className="hy-eng__sub">The PDF must be on this machine. Saarthi checks the edition printed in the document against the one you enter.</p>
            <div className="hy-np__grid">
              <label className="hy-np__field"><span>Issuer</span>
                <select value={form.issuer} onChange={e => setForm({...form, issuer: e.target.value})}><option value="IRC">IRC</option><option value="MoRTH">MoRTH</option></select>
              </label>
              <label className="hy-np__field"><span>Edition</span>
                <input value={form.edition} onChange={e => setForm({...form, edition: e.target.value})} placeholder={form.issuer === 'IRC' ? 'IRC:58-2015' : 'MoRTH:SRBW-2013'} />
              </label>
              <label className="hy-np__field hy-np__field--grow"><span>PDF path</span>
                <input value={form.pdf} onChange={e => setForm({...form, pdf: e.target.value})} placeholder="/data/home/saarthi/src/inputs/IRC58-2015.pdf" />
              </label>
            </div>
            {admin ? <button type="button" className="hy-hw__btn hy-hw__btn--primary" onClick={doImport} disabled={!!busy}>Import and read</button>
              : <p className="hy-eng__muted">Only an Admin can import standards.</p>}
          </section>
          {kb?.missing.length ? (
            <section className="hy-eng__card" aria-labelledby="hy-kb-miss">
              <h2 id="hy-kb-miss">Cited by the DPR, not in the library</h2>
              <p className="hy-eng__sub">Checks that rely on these codes can't be confirmed until they are imported.</p>
              <ul className="hy-kb__miss">
                {kb.missing.map(m => (
                  <li key={m.code}>
                    <button type="button" className="hy-hw__btn" onClick={() => setForm({issuer: 'IRC', edition: m.code, pdf: form.pdf})}>{m.code}</button>
                    <span className="hy-eng__muted"> first cited in {m.doc}, p. {m.page}</span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          <section className="hy-eng__card" aria-labelledby="hy-kb-std">
            <h2 id="hy-kb-std">Standards and what Saarthi read</h2>
            {catalog.standards.length ? catalog.standards.map(s => {
              const lines = readLines(reportFor(s.edition), health?.embed ?? null);
              return (
                <article key={`${s.standard_id}-${s.edition}`} className="hy-kb__std">
                  <h3>{s.edition} <span className="hy-eng__muted">{s.title}</span></h3>
                  <p className="hy-eng__muted">{s.page_count} pages · {s.clauses} clauses · {s.chunks} passages · {s.rules} rules · {s.status === 'current' ? 'Current' : s.status}</p>
                  <ul>{lines.ok.map(t => <li key={t}>{t}</li>)}</ul>
                  <ul className="hy-kb__gaps">{lines.gaps.map(t => <li key={t}>{t}</li>)}</ul>
                </article>
              );
            }) : <p className="hy-eng__muted">No standards ingested yet.</p>}
          </section>
          <section className="hy-eng__card" aria-labelledby="hy-kb-rules">
            <h2 id="hy-kb-rules">Rules</h2>
            <p className="hy-eng__sub">A rule's Passed or Failed result counts only once an expert approves it. Changes reach findings at the next check run.{admin ? '' : ' Only an Admin can confirm or reject rules.'}</p>
            <table className="hy-stack hy-np__table">
              <thead><tr><th scope="col">Rule</th><th scope="col">Check</th><th scope="col">Basis</th><th scope="col">Approval</th></tr></thead>
              <tbody>{catalog.rules.map(r => {
                const key = `${r.id}@${r.version}`;
                return (
                  <tr key={key}>
                    <th scope="row" className="hy-mono">{r.id}<span className="hy-eng__muted"> v{r.version}</span></th>
                    <td>{r.title}</td>
                    <td>{r.internal_consistency ? 'Consistency check' : `${r.edition ?? r.standard_id ?? ''}${r.clause_no ? ` cl. ${r.clause_no}` : ''}`}</td>
                    <td>
                      <span className="hy-eng__tag" data-k={r.approval_status === 'expert_confirmed' ? 'ok' : 'warn'}>{APPROVAL[r.approval_status] ?? r.approval_status}</span>
                      {r.approval_status === 'pending_expert_verification' && admin ? (
                        <div className="hy-kb__act">
                          <button type="button" className="hy-hw__btn" disabled={!!busy} onClick={() => review(r.id, String(r.version), 'accept')}>Confirm</button>
                          <button type="button" className="hy-hw__btn" disabled={!!busy} onClick={() => setReject({key, reason: ''})}>Reject</button>
                        </div>
                      ) : null}
                      {reject?.key === key ? (
                        <div className="hy-kb__act">
                          <input aria-label={`Reason to reject ${r.id}`} placeholder="Reason (required)" value={reject.reason} onChange={e => setReject({key, reason: e.target.value})} />
                          <button type="button" className="hy-hw__btn hy-hw__btn--primary" disabled={!!busy || !reject.reason.trim()} onClick={() => review(r.id, String(r.version), 'reject', reject.reason)}>Reject rule</button>
                        </div>
                      ) : null}
                    </td>
                  </tr>
                );
              })}</tbody>
            </table>
          </section>
        </>
      )}
    </section>
  );
}
