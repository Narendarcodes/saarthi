import {useEffect, useMemo, useState} from 'react';
import {createPortal} from 'react-dom';
import {buildChecks} from '../review/areas';
import {useReviewLog} from '../review/useReviewLog';
import {useSnapshot} from '../data/useSnapshot';
import {useProjectFacts} from '../data/useOverview';
import {loadHealth, type Health} from '../data/live';
import {useCorridor} from './AreaReview';
import {buildLetterDoc, identityFacts, letterParagraphs, templateNarrative, type IrcData, type LetterDoc, type LetterScope, type Narrative, type Sentence} from '../review/letterDoc';
import {DOCX_MIME, docxBytes} from '../register/docx';
import {PDF_MIME, pdfBytes} from '../register/pdf';
import {PURPOSE} from '../review/purpose';
import {approxKB} from '../register/xlsx';
import {clearPendingDraft, readPendingDraft, type PendingDraft} from '../ask/gemini.ts';
import {formatSource} from '../evidence/source';
import '../review/s02.css';
import '../review/w4.css';
import '../review/w1.css';
import '../review/w5.css';
import '../review/w6.css';
import {dprUrl} from '../data/api';

/**
 * Spec 06 Observation letter. A document model built from the stored findings (letterDoc.ts): every observation with
 * severity, basis (clause verbatim or the consistency rule), DPR evidence, stated vs computed values and the required
 * action. The narrative is drafted by the configured model under the No-source-no-claim guard (POST /api/dpr/letter-draft)
 * or, when the model is off, by the deterministic template, labelled as such. Word and PDF are written from the model.
 */
function save(name: string, bytes: Uint8Array, mime: string) {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], {type: mime}));
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const getJson = (url: string) => fetch(url, {cache: 'no-store'}).then(r => (r.ok ? r.json() : null)).catch(() => null);
const signature = (d: LetterDoc) => d.items.map(i => `${i.id}:${i.findingIds.join('+')}`).join('|');

type Draft = {sig: string; nar: Narrative; tokens: number | null; ms: number | null};

export function LetterW6({projectId}: {projectId: string}) {
  const {snapshot, loaded} = useSnapshot();
  const corridor = useCorridor();
  const review = useReviewLog(snapshot?.project ?? null);
  const {facts} = useProjectFacts();
  const [irc, setIrc] = useState<IrcData>(null);
  const [ircDec, setIrcDec] = useState<Record<string, {action: string}>>({});
  const [health, setHealth] = useState<Health | null>(null);
  const [scope, setScope] = useState<LetterScope>('open');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [llmError, setLlmError] = useState<string | null>(null);
  // Spec 15 AC15.8: an observation drafted in Ask waits here for the officer; it is shown, not exported, until accepted as a finding.
  const [fromAsk, setFromAsk] = useState<PendingDraft | null>(() => readPendingDraft(globalThis.localStorage));
  useEffect(() => {
    void getJson('/data/dynreq-results.json').then(d => setIrc(d && Array.isArray(d.results) ? d : null));
    void getJson(dprUrl('/requirements')).then(j => setIrcDec(j?.result?.decisions ?? {}));
    void loadHealth().then(setHealth);
  }, []);

  const checks = useMemo(() => buildChecks(snapshot, corridor).filter(c => !c.proposed), [snapshot, corridor]);
  const project = snapshot?.project ?? projectId;
  const date = new Date().toLocaleDateString('en-IN', {timeZone: 'Asia/Kolkata', day: 'numeric', month: 'long', year: 'numeric'});
  const doc = useMemo(() => buildLetterDoc({project, date, scope, checks, findings: snapshot?.findings ?? [], log: review.status === 'online' ? review.log : null,
    facts: identityFacts(facts as never), irc, ircDecisions: ircDec}), [project, date, scope, checks, snapshot, review.log, review.status, facts, irc, ircDec]);
  const llmOn = !!health?.llm && health.llm_ok === true;
  const offlineWhy = !health?.llm ? 'no model configured' : health.llm_ok === false ? (health.llm_reason ?? 'model offline') : null;
  const nar: Narrative = draft && draft.sig === signature(doc) ? draft.nar : templateNarrative(doc, llmError ?? offlineWhy);
  const paras = useMemo(() => letterParagraphs(doc, nar), [doc, nar]);
  const docx = useMemo(() => docxBytes(paras), [paras]);
  const pdf = useMemo(() => pdfBytes(paras, `Observation letter · ${project}`), [paras, project]);
  const stamp = new Date().toLocaleDateString('en-CA', {timeZone: 'Asia/Kolkata'});
  const ready = doc.items.length > 0;

  const runDraft = async () => {
    setBusy(true); setLlmError(null);
    const body = {project, facts: doc.identity.map(f => ({id: f.id, label: f.label, value: f.value})),
      counts: `${doc.items.length} observations: ${Object.entries(doc.counts.bySeverity).filter(([, n]) => n).map(([s, n]) => `${n} ${s}`).join(', ')}`,
      items: doc.items.map(i => ({id: i.id, severity: i.severity, status: i.status, title: i.title, statement: i.statement,
        basis: i.basis.kind === 'clause' ? `${i.basis.ref}: ${i.basis.verbatim ?? ''}` : i.basis.text, comparison: i.comparison,
        evidence: i.evidence.slice(0, 4).map(e => `${e.doc} p. ${e.page} ${e.label} = ${e.value}`), action: i.action}))};
    const sig = signature(doc);
    try {
      const r = await fetch(dprUrl('/letter-draft'), {method: 'POST', headers: {'content-type': 'application/json', 'x-saarthi-client': 'workbench'}, body: JSON.stringify(body)});
      const j = await r.json();
      if (!j?.ok) { setLlmError(j?.error ?? 'model did not answer'); setDraft(null); return; }
      const tpl = templateNarrative(doc, null);
      const obs: Record<string, Sentence[]> = {};
      for (const it of doc.items) obs[it.id] = (j.observations?.[it.id]?.length ? j.observations[it.id] : tpl.observations[it.id]);
      setDraft({sig, tokens: j.tokens ?? null, ms: j.ms ?? null,
        nar: {mode: 'llm', model: j.model, summary: (j.summary ?? []).some((x: Sentence) => x.verified) ? j.summary : [...(j.summary ?? []), ...tpl.summary], observations: obs, dropped: j.dropped ?? 0, note: null}});
    } catch (e) {
      setLlmError(String((e as Error)?.message ?? e)); setDraft(null);
    } finally { setBusy(false); }
  };

  if (loaded && !snapshot) {
    return <div className="hy-w4 hy-w1"><h2>Observation letter</h2><p className="hy-w1__muted">No review results for this project yet.</p></div>;
  }

  const sentences = (ss: Sentence[] | undefined) => (ss ?? []).map((s, k) => (
    <span key={k} className={s.verified ? 'hy-w6-s' : 'hy-w6-s hy-w6-unv'} title={s.verified ? `Sources: ${s.refs.join(', ')}` : `UNVERIFIED: ${s.reason ?? ''}. Not exported.`}>
      {s.text}{!s.verified ? <em className="hy-w6-unv__tag"> UNVERIFIED</em> : null}{' '}
    </span>
  ));

  return (
    <div className="hy-w4 hy-w1 hy-w6">
      <header className="hy-w1__head">
        <div>
          <p className="hy-w1__eyebrow">{project} · DPR review</p>
          <h2>Observation letter</h2>
          <p className="hy-s2-purpose">{PURPOSE.letter}</p>
        </div>
        <div className="hy-w1__actions">
          <button type="button" className="hy-w1-btn" disabled={!ready} onClick={() => save(`saarthi-letter-${project}-${stamp}.docx`, docx, DOCX_MIME)}>
            Export Word (.docx, {approxKB(docx.length)})
          </button>
          <button type="button" className="hy-w1-btn" disabled={!ready} onClick={() => save(`saarthi-letter-${project}-${stamp}.pdf`, pdf, PDF_MIME)}>
            Export PDF ({approxKB(pdf.length)})
          </button>
        </div>
      </header>

      <div className="hy-w6-bar">
        <div className="hy-w6-scope" role="radiogroup" aria-label="Letter scope">
          <button type="button" role="radio" aria-checked={scope === 'open'} data-active={scope === 'open' || undefined} onClick={() => setScope('open')}>Full draft</button>
          <button type="button" role="radio" aria-checked={scope === 'accepted'} data-active={scope === 'accepted' || undefined} onClick={() => setScope('accepted')}>Accepted only</button>
        </div>
        <span className={`hy-w6-mode ${nar.mode === 'llm' ? 'is-llm' : 'is-tpl'}`} role="status">
          {nar.mode === 'llm'
            ? <>Drafted by {nar.model}{health?.llm_local === false ? ' · remote' : health?.llm_local ? ' · local' : ''}{draft?.tokens != null ? ` · ${draft.tokens} tokens` : ''}{nar.dropped ? ` · ${nar.dropped} unsupported sentence${nar.dropped === 1 ? '' : 's'} flagged` : ''}</>
            : <>Template draft – LLM offline{nar.note ? ` (${nar.note})` : ''}</>}
        </span>
        <button type="button" className="hy-w1-btn" disabled={!llmOn || !ready || busy} onClick={() => void runDraft()}
          title={llmOn ? `Send the structured observations (not the PDFs) to ${health?.llm}` : 'The model is offline'}>
          {busy ? 'Drafting…' : nar.mode === 'llm' ? 'Redraft with model' : `Draft with ${health?.llm ?? 'model'}`}
        </button>
      </div>

      {fromAsk ? (
        <section className="hy-w1-card hy-w6-fromask" aria-label="Observation from Ask">
          <p className="hy-w1__eyebrow">From Ask · {fromAsk.severity} · not in the exported letter</p>
          <p>{fromAsk.text}</p>
          <ul>{fromAsk.sources.map((s, k) => <li key={k}>{formatSource(s as never)}</li>)}</ul>
          <button type="button" className="hy-w1-btn" onClick={() => { clearPendingDraft(globalThis.localStorage); setFromAsk(null); }}>Dismiss</button>
        </section>
      ) : null}

      <p className="hy-w6-count" role="status">
        <span className="hy-mono">{doc.counts.included}</span> observation{doc.counts.included === 1 ? '' : 's'} in this letter
        ({(['Critical', 'Major', 'Minor', 'Advisory'] as const).filter(s => doc.counts.bySeverity[s]).map(s => `${doc.counts.bySeverity[s]} ${s.toLowerCase()}`).join(', ') || 'none'}).
        {' '}<span className="hy-mono">{doc.counts.accepted}</span> accepted by the officer, <span className="hy-mono">{doc.counts.pending}</span> not yet decided,
        {' '}<span className="hy-mono">{doc.counts.setAside}</span> set aside (not included).
        {review.status === 'offline' ? ' Decision log offline: every observation shows as not decided.' : ''}
      </p>

      {!ready ? (
        <div className="hy-w1-card hy-w5-empty"><p>{scope === 'accepted' ? 'No accepted observations yet. Accept findings in the Evaluation Centre, or switch to Full draft.' : 'No open observations: no check failed or needs review.'}</p></div>
      ) : (
        <article className="hy-w6-paper" aria-label="Letter preview">
          <p className="hy-w6-ph">{paras[0].text}</p>
          <p><b>Ref.: </b><span className="hy-w6-ph">{paras[1].text}</span></p>
          <p><b>Date: </b>{doc.date}</p>
          <p><b>To: </b><span className="hy-w6-ph">{paras[3].text}</span></p>
          <p className="hy-w6-title"><b>Subject: </b>{doc.subject}</p>
          {doc.identity.length ? (<>
            <h3>Project particulars (as stated in the DPR)</h3>
            <dl className="hy-w6-facts">{doc.identity.map(f => (<div key={f.id}><dt>{f.label}</dt><dd>{f.value} <span className="hy-w6-src">{f.doc}, p. {f.page}</span></dd></div>))}</dl>
          </>) : null}
          <h3>Summary</h3>
          <p>{sentences(nar.summary)}</p>
          {scope === 'open' && doc.counts.pending ? <p className="hy-w6-note">Draft: items tagged as not decided are not accepted by the reviewing officer yet. Remove or accept them before issue.</p> : null}
          <h3>Observations</h3>
          {doc.groups.map(g => (
            <section key={g.doc} className="hy-w6-group">
              <h4>{g.doc}</h4>
              <ol className="hy-w6-obs" start={g.items[0].no}>
                {g.items.map(it => (
                  <li key={it.id} id={`letter-${it.id}`}>
                    <p className="hy-w6-obs__head"><span className={`hy-w6-sev is-${it.severity.toLowerCase()}`}>{it.severity}</span> {it.title}
                      {it.status !== 'Accepted by officer' ? <span className="hy-w6-status">{it.status}</span> : null}</p>
                    <p><b>Observation: </b>{sentences(nar.observations[it.id])}</p>
                    <p><b>Basis: </b>{it.basis.kind === 'clause' ? <>{it.basis.ref}{it.basis.verbatim ? <q className="hy-w6-verbatim">{it.basis.verbatim}</q> : ' (clause text not loaded)'}</> : it.basis.text}</p>
                    {it.comparison.map((c, k) => <p key={k}><b>Values: </b>{c}</p>)}
                    {it.evidence.length ? <p className="hy-w6-ref"><b>DPR evidence: </b>{it.evidence.slice(0, 6).map(e => `${e.doc} p. ${e.page}${e.printed ? ` (printed ${e.printed})` : ''} · ${e.label}${e.value ? ` = ${e.value}` : ''}`).join('; ')}{it.evidence.length > 6 ? `; and ${it.evidence.length - 6} more rows` : ''}</p> : null}
                    <p><b>Required action: </b>{it.action}</p>
                    {it.officerNote ? <p><b>Officer note: </b>{it.officerNote}</p> : null}
                    <p className="hy-w6-sevbasis">Severity basis: {it.severityBasis}</p>
                  </li>
                ))}
              </ol>
            </section>
          ))}
          <h3>Compliance</h3>
          {paras.slice(paras.findIndex(p => p.text === 'Compliance') + 1).map((p, i) => <p key={i} className={p.style === 'note' ? 'hy-w6-note' : undefined}>{p.text}</p>)}
        </article>
      )}

      {ready ? createPortal(
        <div className="hy-print-only hy-w6-print" aria-hidden="true">
          {paras.map((p, i) => (p.style === 'heading' ? <h2 key={i}>{p.text}</h2> : <p key={i} className={`hy-w6-${p.style}`}>{p.label ? <b>{p.label}</b> : null}{p.text}</p>))}
        </div>,
        document.body,
      ) : null}
    </div>
  );
}
