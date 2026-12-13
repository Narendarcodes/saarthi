import {useMemo} from 'react';
import {Spinner} from '@astryxdesign/core/Spinner';
import {useEngine, useSnapshot} from '../data/useSnapshot';
import {AREAS, RESULTS, buildChecks, tally, type Check} from '../review/areas';
import {FILTERS, citesDoc, filterChecks, isFilter, shortDoc as short, type Filter} from '../review/evalFilter';
import {currentState, decisionLabel} from '../review/decisions';
import {documentsReceived} from '../review/projectHome';
import {checkSides, libraryOf, missingStandards, reportVsScheduleRules, type Library} from '../review/standards';
import {COMPARED_WITH} from '../review/sideLabels';
import {PURPOSE} from '../review/purpose';
import {cardSeverities, proposedSeverity, type CardSeverities} from '../review/register';
import {StatusMark} from '../review/StatusMark';
import {useReviewLog} from '../review/useReviewLog';
import {EvidenceChip} from '../evidence/EvidenceChip';
import {EVAL_TABS, evalHref, hrefFor, type EvalQuery, type EvalTab} from '../routes';
import {Drawer, useCorridor} from './AreaReview';
import {FindingDecision} from './FindingDecision';
import {CoverageMap} from './CoverageMap';
import {ChecklistW3} from './ChecklistW3';
import {Corridor} from './Corridor';
import {BoqTab} from './BoqTab';
import '../review/w1.css';
import '../review/w4.css';
import '../review/s02.css';

/**
 * Evaluation Centre (Spec 02 AC2.5-AC2.8): the single work list. Tabs By check / By document / By chainage
 * (the old Corridor screen) / BOQ (Spec 14 G4, cost workbook checks). Filters live in the link (?result=, ?check=, ?area=, ?doc=), so the Overview can
 * open it already filtered. Every row names its two sides "DPR" and "Standard". No sample data.
 */
const go = (href: string) => { window.location.hash = href; };

export function EvaluationCentre({projectId, tab = 'by-check', query = {}}: {projectId: string; tab?: EvalTab; query?: EvalQuery}) {
  const {snapshot, loaded} = useSnapshot();
  const corridor = useCorridor();
  const {catalog} = useEngine();
  const review = useReviewLog(snapshot?.project ?? null);
  const checks = useMemo(() => buildChecks(snapshot, corridor), [snapshot, corridor]);
  const lib = useMemo(() => libraryOf(catalog?.standards), [catalog]);
  const open = query.check ? checks.find(c => c.key === query.check) ?? null : null;
  const finding = open && !open.proposed ? snapshot?.findings.find(f => f.id === open.key) ?? null : null;
  const back = () => go(evalHref(projectId, tab, {...query, check: undefined}));

  if (finding && snapshot) {
    return <FindingDecision findings={snapshot.findings} finding={finding} entries={review.log.get(finding.id)} status={review.status}
      reviewer={review.reviewer} save={review.save} onBack={back} onOpenFinding={k => go(evalHref(projectId, tab, {...query, check: k}))} />;
  }
  if (!loaded && tab !== 'by-chainage' && tab !== 'boq') return <Spinner label="Loading checks" />;

  const openCount = checks.filter(c => c.result !== 'Passed').length;
  return (
    <div className="hy-w4 hy-w1 hy-s2 hy-ec">
      <header className="hy-w1__head">
        <div>
          <p className="hy-w1__eyebrow">{snapshot?.project ?? projectId} · {checks.length} checks</p>
          <h2>Evaluation Centre</h2>
          <p className="hy-s2-purpose">{PURPOSE.evaluation}</p>
        </div>
      </header>
      <nav className="hy-area__tabs hy-ec__tabs" aria-label="Evaluation Centre views">
        {EVAL_TABS.map(t => (
          <a key={t.id} href={evalHref(projectId, t.id)} aria-current={tab === t.id ? 'page' : undefined} data-active={tab === t.id || undefined}>
            {t.label}{t.id === 'by-check' && openCount ? <i>{openCount}</i> : null}
          </a>
        ))}
      </nav>

      {tab === 'by-chainage' ? (
        <div className="hy-ec__chainage"><Corridor projectId={projectId} /></div>
      ) : tab === 'boq' ? (
        <BoqTab projectId={projectId} query={query} />
      ) : !snapshot && !corridor ? (
        <p className="hy-w1__muted">No review results for this project yet. <a href="#/help#setup">How to add a project</a></p>
      ) : tab === 'by-document' ? (
        <ByDocument checks={checks} projectId={projectId} decidable={new Set((snapshot?.findings ?? []).map(f => f.id))}
          saved={review.log} onOpen={k => go(evalHref(projectId, 'by-check', {result: 'All', check: k}))} />
      ) : (
        <ByCheck checks={checks} query={query} projectId={projectId} lib={lib} log={review.log} cards={cardSeverities(catalog?.rules)} />
      )}

      {open && open.proposed ? <Drawer check={open} onClose={back} /> : null}
    </div>
  );
}

function ByCheck({checks, query, projectId, lib, log, cards}: {checks: Check[]; query: EvalQuery; projectId: string; lib: Library;
  log: ReturnType<typeof useReviewLog>['log']; cards: CardSeverities}) {
  const result: Filter = isFilter(query.result) ? query.result : 'Open';
  const scoped = checks.filter(c => (!query.area || c.area === query.area) && (!query.doc || citesDoc(c, query.doc)));
  const t = tally(scoped);
  const n = (f: Filter) => (f === 'All' ? scoped.length : f === 'Open' ? scoped.length - t.Passed : t[f]);
  const shown = filterChecks(checks, {...query, result});
  const areas = AREAS.filter(a => checks.some(c => c.area === a.id));
  const vsSchedule = reportVsScheduleRules(checks);
  return (
    <section aria-label="Checks">
      <div className="hy-area__filters hy-ec__filters" role="group" aria-label="Filter by result">
        {FILTERS.map(f => (
          <a key={f} href={evalHref(projectId, 'by-check', {...query, result: f, check: undefined})} aria-pressed={result === f} data-active={result === f || undefined}>
            {f} <span className="hy-mono">{n(f)}</span>
          </a>
        ))}
      </div>
      {areas.length > 1 ? (
        <div className="hy-area__filters hy-ec__filters" role="group" aria-label="Filter by area">
          <a href={evalHref(projectId, 'by-check', {...query, area: undefined, check: undefined})} data-active={!query.area || undefined}>All areas</a>
          {areas.map(a => (
            <a key={a.id} href={evalHref(projectId, 'by-check', {...query, area: a.id, check: undefined})} data-active={query.area === a.id || undefined} title={a.blurb}>{a.label}</a>
          ))}
        </div>
      ) : null}
      {query.doc ? (
        <p className="hy-ec__docfilter">Only checks that read <b>{query.doc}</b> · <a href={evalHref(projectId, 'by-check', {...query, doc: undefined})}>show all documents</a></p>
      ) : null}
      {shown.length ? (
        <ol className="hy-ec__list">
          {shown.map(c => <CheckRow key={c.key} c={c} projectId={projectId} query={query} lib={lib} decided={currentState(log.get(c.key))} vsSchedule={vsSchedule} cards={cards} />)}
        </ol>
      ) : <p className="hy-w1__muted">No checks match this filter.</p>}
    </section>
  );
}

function CheckRow({c, projectId, query, lib, decided, vsSchedule, cards}: {c: Check; projectId: string; query: EvalQuery; lib: Library; decided: ReturnType<typeof currentState>; vsSchedule: Set<string>; cards: CardSeverities}) {
  const basis = proposedSeverity(c.ruleId, cards).basis;
  const sides = checkSides(c, basis, 2, vsSchedule);
  const missing = missingStandards(c, lib, basis);
  return (
    <li className="hy-ec__row" data-r={c.result}>
      <a className="hy-ec__head" href={evalHref(projectId, 'by-check', {...query, check: c.key})}>
        <StatusMark state={c.result} />
        <span className="hy-mono hy-ec__id">{c.ruleId}</span>
        <span className="hy-ec__title">{c.title}{c.proposed ? <em> · proposed check</em> : null}</span>
        {decided.decision ? <span className="hy-ec__dec">{decisionLabel(decided.decision)}{decided.locked ? ' · locked' : ''}</span> : null}
      </a>
      <dl className="hy-ec__sides">
        <div>
          <dt>{sides.dpr.label}</dt>
          <dd>
            <SideValues items={sides.dpr.items} empty={sides.dpr.empty ?? 'No value read'} />
          </dd>
        </div>
        <div>
          <dt title={sides.standard.kind === 'compare' ? `${COMPARED_WITH} ${sides.dpr.label}` : undefined}>{sides.standard.label}</dt>
          <dd>
            {sides.standard.kind === 'compare' ? <>
              <SideValues items={sides.standard.items} empty="No second DPR value cited" />
              <span className="hy-ec__note">{sides.standard.note}</span>
            </> : <span><span className={c.clause ? 'hy-mono' : undefined}>{sides.standard.text}</span>
              {sides.standard.note ? <span className="hy-ec__note">: {sides.standard.note}</span> : null}</span>}
            {missing.map(code => (
              <span key={code} className="hy-ec__miss" role="note">
                Standard not in library: <b className="hy-mono">{code}</b> · <a href={hrefFor({kind: 'workspace', screen: 'knowledge-base'})}>Add it to the Knowledge Base</a>
              </span>
            ))}
          </dd>
        </div>
      </dl>
    </li>
  );
}

function SideValues({items, empty}: {items: ReturnType<typeof checkSides>['dpr']['items']; empty: string}) {
  return items.length ? <>{items.map((v, i) => (
    <span key={i} className="hy-ec__val"><span className="hy-ec__vtext">{v.text}</span> <EvidenceChip source={v.source} /></span>
  ))}</> : <span className="hy-w1__muted">{empty}</span>;
}

function ByDocument({checks, projectId, decidable, saved, onOpen}: {checks: Check[]; projectId: string; decidable: Set<string>;
  saved: ReturnType<typeof useReviewLog>['log']; onOpen: (key: string) => void}) {
  const docs = documentsReceived(checks);
  return (
    <div className="hy-ec__bydoc">
      <p className="hy-s2-purpose">{PURPOSE.byDocument}</p>
      <section aria-labelledby="hy-ec-docs">
        <h3 id="hy-ec-docs">Checks by document</h3>
        <ul className="hy-ec__docs">
          {docs.map(d => {
            const cs = checks.filter(c => citesDoc(c, short(d.name)));
            const t = tally(cs);
            return (
              <li key={d.name}>
                <span className="hy-ec__docname" title={d.name}>{short(d.name)}{d.revision ? <span className="hy-w1-chip">{d.revision}</span> : null}</span>
                <span className="hy-ec__doccounts">
                  {RESULTS.filter(r => t[r]).map(r => <span key={r}><StatusMark state={r} /> <span className="hy-mono">{t[r]}</span></span>)}
                </span>
                <a className="hy-w1-btn" href={evalHref(projectId, 'by-check', {result: 'All', doc: short(d.name)})}>Show {cs.length} check{cs.length === 1 ? '' : 's'}</a>
              </li>
            );
          })}
        </ul>
      </section>
      <CoverageMap checks={checks} saved={saved} decidable={decidable} onOpen={onOpen} onArea={a => go(evalHref(projectId, 'by-check', {area: a}))} />
      <details className="hy-ec__checklist">
        <summary>MoRTH checklist by volume and schedule</summary>
        <ChecklistW3 checks={checks} decidable={decidable} onOpen={onOpen} />
      </details>
    </div>
  );
}
