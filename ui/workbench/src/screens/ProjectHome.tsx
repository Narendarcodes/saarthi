import {useMemo, useState} from 'react';
import {useBoqFallback} from '../data/useBoqFallback';
import {buildChecks} from '../review/areas';
import {currentState} from '../review/decisions';
import {buildProjectHome} from '../review/projectHome';
import {buildSummary, type Summary} from '../review/summary';
import {boqFallbackDoc, groupSources, openHref, sourceTotals, totalsText, withFallback, type SourceDoc} from '../review/sources';
import {buildActions, mainResults} from '../review/overview';
import {PURPOSE} from '../review/purpose';
import {StatusMark} from '../review/StatusMark';
import {useReviewLog} from '../review/useReviewLog';
import {useEngine, useSnapshot} from '../data/useSnapshot';
import {useIrcState, useProjectFacts} from '../data/useOverview';
import {EvidenceChip} from '../evidence/EvidenceChip';
import {EvidenceViewer} from '../evidence/EvidenceViewer';
import {useCorridor} from './AreaReview';
import '../review/w4.css';
import '../review/w1.css';
import '../review/s02.css';

/**
 * Spec 02 Overview: what the DPR is (AC2.1), which documents it was read from (AC2.2), the main results (AC2.3)
 * and what the officer needs to do (AC2.4). Every value comes from the engine; nothing here is typed in.
 */
function SummaryBlock({summary}: {summary: Summary}) {
  return (
    <div className="hy-s2-summary">
      {summary.sentences.map((s, i) => (
        <p key={i} className="hy-s2-summary__line">
          {s.pieces.map((p, j) => (p.missing ? <em key={j} className="hy-s2-missing">{p.text}</em> : p.value ? <b key={j}>{p.text}</b> : <span key={j}>{p.text}</span>))}
          {s.sources.length ? <span className="hy-s2-chips">{s.sources.map(src => <EvidenceChip key={`${src.doc}|${src.page}`} source={src} />)}</span> : null}
        </p>
      ))}
      {summary.missing.length ? (
        <p className="hy-w1__muted">{summary.missing.length} of {summary.total} values were not found in the DPR, so they are not shown.</p>
      ) : null}
    </div>
  );
}

function DocRow({d, projectId, onOpen}: {d: SourceDoc; projectId: string; onOpen: (d: SourceDoc) => void}) {
  // Owner 13 Dec 2026: a workbook (xlsx) has no PDF page viewer; it opens on the Evaluation Centre BOQ tab.
  const href = openHref(projectId, d);
  return (
    <li className="hy-s2-doc" data-kind={d.kind}>
      {href ? (
        <a className="hy-s2-doc__open" href={href} title={`${d.filename}: open on the BOQ tab`}>
          <span aria-hidden="true">▦</span> <span className="hy-s2-doc__name">{d.name}</span>
        </a>
      ) : (
        <button type="button" className="hy-s2-doc__open" title={`${d.filename}: open the document`} onClick={() => onOpen(d)}>
          <span aria-hidden="true">▤</span> <span className="hy-s2-doc__name">{d.name}</span>
        </button>
      )}
      <span className="hy-s2-doc__meta">{d.kind === 'xlsx' ? 'Excel workbook · ' : ''}<span className="hy-mono">{d.pages}</span> {d.unit}
        {d.fallback ? ' · read by the BOQ checks, not in the document register' : ` · ${d.revision}`} · <span data-ok={d.ok ? 'true' : 'false'} className="hy-s2-doc__status">{d.status}</span></span>
    </li>
  );
}

export function ProjectHome({projectId}: {projectId: string}) {
  const {snapshot, loaded} = useSnapshot();
  const corridor = useCorridor();
  const {catalog, health, loaded: engineLoaded} = useEngine();
  const {facts, loaded: factsLoaded} = useProjectFacts();
  const {irc} = useIrcState();
  const review = useReviewLog(snapshot?.project ?? null);
  const [openDoc, setOpenDoc] = useState<SourceDoc | null>(null);

  const checks = useMemo(() => buildChecks(snapshot, corridor), [snapshot, corridor]);
  const home = useMemo(() => buildProjectHome(checks, null, {extracted: !!snapshot}), [checks, snapshot]);
  const results = useMemo(() => mainResults(checks, projectId, home.notChecked), [checks, projectId, home.notChecked]);
  const summary = useMemo(() => (facts ? buildSummary(facts) : null), [facts]);
  // Owner 13 Dec 2026: the Cost group comes from the catalogue (the BOQ workbook is a registered document); GET /boq is the
  // fallback only when the catalogue has no cost document.
  const baseGroups = useMemo(() => (catalog ? groupSources(catalog.documents) : null), [catalog]);
  const boqFb = useBoqFallback(projectId, !!baseGroups && !baseGroups.find(g => g.id === 'cost')?.docs.length);
  const groups = useMemo(() => (baseGroups ? withFallback(baseGroups, boqFallbackDoc(baseGroups, boqFb)) : null), [baseGroups, boqFb]);

  const online = review.status === 'online';
  const engineFindings = snapshot?.findings ?? [];
  const failedIds = engineFindings.filter(f => checks.find(c => c.key === f.id)?.result === 'Failed').map(f => f.id);
  const actions = buildActions({
    projectId,
    failedUndecided: online ? failedIds.filter(id => currentState(review.log.get(id)).decision === null).length : null,
    failedTotal: failedIds.length,
    unconfirmed: results.counts.find(c => c.id === "Couldn't confirm")?.n ?? 0,
    draftRules: irc ? irc.total - irc.confirmed : null,
    missingStandards: irc?.missing ?? [],
    model: {configured: !!health?.llm, ok: health?.llm_ok ?? null, reason: health?.llm_reason ?? null},
    accepted: online ? engineFindings.filter(f => currentState(review.log.get(f.id)).decision === 'accept_observation').length : 0,
  });

  if (loaded && !snapshot && !corridor && engineLoaded && !catalog) {
    return <div className="hy-w4 hy-w1"><h2>Overview</h2><p className="hy-w1__muted">No review results for this project yet.</p></div>;
  }

  return (
    <div className="hy-w4 hy-w1 hy-s2">
      <header className="hy-w1__head">
        <div>
          <p className="hy-w1__eyebrow">{snapshot?.project ?? projectId} · DPR review</p>
          <h2>Overview</h2>
          <p className="hy-s2-purpose">{PURPOSE.overview}</p>
        </div>
      </header>

      <section className="hy-w1-card" aria-labelledby="hy-s2-what">
        <h3 id="hy-s2-what">What this DPR is</h3>
        {summary ? <SummaryBlock summary={summary} />
          : factsLoaded ? <p className="hy-w1__muted">The review engine is not running, so the project details can't be read from the DPR.</p>
          : <p className="hy-w1__muted">Reading the main report…</p>}
      </section>

      <div className="hy-s2-two">
        <section className="hy-w1-card" aria-labelledby="hy-s2-res">
          <h3 id="hy-s2-res">Main results</h3>
          <ul className="hy-s2-counts">
            {results.counts.map(c => (
              <li key={c.id}>
                <a href={c.href} className="hy-s2-count" aria-label={`${c.n} ${c.label}: open in Evaluation Centre`}>
                  {c.id === 'Not checked' ? <span className="hy-w1-nc">Not checked</span> : <StatusMark state={c.id} />}
                  <b className="hy-mono">{c.n}{c.of ? <span className="hy-s2-of"> of {c.of} volumes &amp; schedules</span> : null}</b>
                </a>
              </li>
            ))}
          </ul>
          <p className="hy-w1__muted">Counts of {results.total} engine checks, no score.{results.proposed ? ` ${results.proposed} proposed corridor checks are counted apart.` : ''}</p>
          <h4 className="hy-s2-sub">Top failed checks</h4>
          {results.top.length ? (
            <ol className="hy-s2-top">
              {results.top.map(t => (
                <li key={t.key}>
                  <a href={t.href}><span className="hy-mono">{t.ruleId}</span> {t.title}{t.checks > 1 ? ` (${t.checks} checks)` : ''}</a>
                </li>
              ))}
            </ol>
          ) : <p className="hy-w1__muted">No failed checks.</p>}
        </section>

        <section className="hy-w1-card" aria-labelledby="hy-s2-act">
          <h3 id="hy-s2-act">Your actions</h3>
          {actions.length ? (
            <ol className="hy-s2-actions">
              {actions.map(a => (
                <li key={a.n}>
                  <span className="hy-s2-actions__n" aria-hidden="true">{a.n}</span>
                  <div className="hy-s2-actions__body">
                    <p className="hy-s2-actions__text">{a.text}</p>
                    {a.why ? <p className="hy-w1__muted">{a.why}</p> : null}
                  </div>
                  <a className="hy-w1-btn" href={a.href}>{a.button}</a>
                </li>
              ))}
            </ol>
          ) : <p className="hy-w1__muted">Nothing waiting for you on this project.</p>}
          {review.status === 'offline' ? <p className="hy-w1__muted">Decision log offline: decisions already taken are not counted.</p> : null}
        </section>
      </div>

      <section className="hy-w1-card" aria-labelledby="hy-s2-src">
        <h3 id="hy-s2-src">Sources</h3>
        {groups ? (
          <>
            <p className="hy-w1__muted">{totalsText(sourceTotals(baseGroups ?? []))}. Open one to read it.</p>
            <div className="hy-s2-groups">
              {groups.map(g => (
                <div key={g.id} className="hy-s2-group" data-empty={g.docs.length ? undefined : 'true'}>
                  <h4>{g.label}</h4>
                  {g.docs.length ? <ul>{g.docs.map(d => <DocRow key={d.id} d={d} projectId={projectId} onOpen={setOpenDoc} />)}</ul>
                    : <p className="hy-w1__muted">No document of this type registered.</p>}
                </div>
              ))}
            </div>
          </>
        ) : <p className="hy-w1__muted">{engineLoaded ? 'The review engine is not running, so the document list can’t be shown.' : 'Loading documents…'}</p>}
      </section>

      {openDoc ? <EvidenceViewer source={{doc: `${openDoc.filename} (${openDoc.revision})`, page: 1, docId: openDoc.id}} onClose={() => setOpenDoc(null)} /> : null}
    </div>
  );
}
