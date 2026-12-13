/**
 * Overview + area drill-down on the real local data (5 Dec plan v1, item 3).
 * Two levels only: Overview (readiness, tally, area tiles, fix-before-approval list) -> area tab
 * (result filters, passed collapsed but counted) -> check drawer (values side by side with page
 * chips, Accept / Not applicable / Disagree + note).
 * Data: public/data/hyperion-workbench.json (findings) + public/data/corridor.json (TCS-C* checks),
 * both git-ignored. W4 (6 Dec): opening an engine finding shows the full Finding and decision view
 * (FindingDecision); decisions go to the sidecar's dpr_review through /api/dpr/review. The old
 * localStorage store is gone: offline means "Not saved: sidecar offline", never a private copy.
 * Proposed corridor checks have no finding row yet, so they show values only.
 * W2 (6 Dec): the Coverage tab (CoverageMap, review/coverage.ts) opens first, before the findings.
 */
import {useEffect, useMemo, useState} from 'react';
import {EvidenceChip} from '../evidence/EvidenceChip';
import {CORRIDOR_URL, parseCorridor, type LiveCorridor} from '../corridor/liveCorridor';
import type {Snapshot} from '../data/lineage';
import {AREAS, RESULTS, buildChecks, readiness, tally, type Area, type Check, type Result} from '../review/areas';
import {currentState, decisionLabel, type LogEntry} from '../review/decisions';
import {useReviewLog} from '../review/useReviewLog';
import {FindingDecision} from './FindingDecision';
import {CoverageMap} from './CoverageMap';
import {ChecklistW3} from './ChecklistW3';

type Saved = Map<string, LogEntry[]>;

export function useCorridor(): LiveCorridor | null {
  const [c, setC] = useState<LiveCorridor | null>(null);
  useEffect(() => {
    let live = true;
    fetch(CORRIDOR_URL, {cache: 'no-store'}).then(r => (r.ok ? r.json() : null)).catch(() => null).then(j => live && setC(parseCorridor(j)));
    return () => {
      live = false;
    };
  }, []);
  return c;
}

export function AreaReview({snapshot, corridorOverride}: {snapshot: Snapshot | null; corridorOverride?: LiveCorridor | null}) {
  const fetched = useCorridor();
  const corridor = corridorOverride ?? fetched;
  const checks = useMemo(() => buildChecks(snapshot, corridor), [snapshot, corridor]);
  const [area, setArea] = useState<Area | 'overview' | 'coverage' | 'checklist'>('coverage');
  const [filter, setFilter] = useState<Result | 'All'>('All');
  const [open, setOpen] = useState<string | null>(null);
  const review = useReviewLog(snapshot?.project ?? null);
  const saved = review.log;
  const ready = readiness(checks);
  const t = tally(checks);
  const areas = AREAS.filter(a => checks.some(c => c.area === a.id));
  const blockers = checks.filter(c => c.result === 'Failed' || c.result === 'Needs review');
  const inArea = checks.filter(c => area !== 'overview' && area !== 'coverage' && area !== 'checklist' && c.area === area);
  const decidable = useMemo(() => new Set((snapshot?.findings ?? []).map(f => f.id)), [snapshot]);
  const shown = inArea.filter(c => (filter === 'All' ? c.result !== 'Passed' : c.result === filter));
  const passedHidden = filter === 'All' ? inArea.filter(c => c.result === 'Passed').length : 0;
  const sel = checks.find(c => c.key === open) ?? null;
  const project = snapshot?.project ?? corridor?.project ?? 'project';
  const selFinding = sel && !sel.proposed ? snapshot?.findings.find(f => f.id === sel.key) ?? null : null;

  if (selFinding && snapshot) {
    return <FindingDecision findings={snapshot.findings} finding={selFinding} entries={saved.get(selFinding.id)} status={review.status}
      reviewer={review.reviewer} save={review.save} onBack={() => setOpen(null)} onOpenFinding={setOpen} />;
  }

  return (
    <div className="hy-area">
      <div className="hy-area__tabs" role="tablist" aria-label="Review areas">
        <button role="tab" aria-selected={area === 'coverage'} onClick={() => setArea('coverage')}>Coverage</button>
        <button role="tab" aria-selected={area === 'checklist'} onClick={() => setArea('checklist')}>MoRTH checklist</button>
        <button role="tab" aria-selected={area === 'overview'} onClick={() => setArea('overview')}>Overview</button>
        {areas.map(a => {
          const n = checks.filter(c => c.area === a.id && (c.result === 'Failed' || c.result === 'Needs review')).length;
          return <button key={a.id} role="tab" aria-selected={area === a.id} onClick={() => { setArea(a.id); setFilter('All'); }}>{a.label}{n ? <i>{n}</i> : null}</button>;
        })}
      </div>

      {area === 'coverage' ? (
        <CoverageMap checks={checks} saved={saved} decidable={decidable} onOpen={setOpen} onArea={a => { setArea(a); setFilter('All'); }} />
      ) : area === 'checklist' ? (
        <ChecklistW3 checks={checks} decidable={decidable} onOpen={setOpen} />
      ) : area === 'overview' ? (
        <div className="hy-area__overview">
          <div className="hy-area__head">
            <div className="hy-area__ready" data-blocked={ready.blocked ? 'true' : 'false'}>
              <b>{ready.pct}%</b><span>{ready.blocked ? `Not ready: ${blockers.length} to resolve` : 'Ready for officer sign-off'}</span>
            </div>
            <div className="hy-area__tally">
              {RESULTS.map(r => <span key={r} data-r={r}><b>{t[r]}</b>{r}</span>)}
            </div>
            <span className="hy-area__src">{project} · {checks.length} checks · draft</span>
          </div>
          <div className="hy-area__tiles">
            {areas.map(a => {
              const cs = checks.filter(c => c.area === a.id), at = tally(cs);
              return (
                <button key={a.id} className="hy-area__tile" onClick={() => setArea(a.id)}>
                  <span className="hy-area__tile-name">{a.label}</span>
                  <span className="hy-area__tile-blurb">{a.blurb}</span>
                  <span className="hy-area__tile-n">{at.Failed ? `${at.Failed} failed · ` : ''}{at['Needs review'] ? `${at['Needs review']} to review · ` : ''}{at.Passed} passed of {cs.length}</span>
                </button>
              );
            })}
          </div>
          <h3 className="hy-area__h">Fix before approval</h3>
          {blockers.length ? <CheckList checks={blockers} saved={saved} onOpen={setOpen} /> : <p className="hy-area__empty">Nothing is failing or waiting for review.</p>}
        </div>
      ) : (
        <div>
          <div className="hy-area__filters" role="group" aria-label="Filter by result">
            {(['All', ...RESULTS] as const).map(r => (
              <button key={r} aria-pressed={filter === r} onClick={() => setFilter(r)}>{r === 'All' ? 'Open' : r} {r === 'All' ? inArea.length - inArea.filter(c => c.result === 'Passed').length : inArea.filter(c => c.result === r).length}</button>
            ))}
          </div>
          {shown.length ? <CheckList checks={shown} saved={saved} onOpen={setOpen} /> : <p className="hy-area__empty">No checks with this result.</p>}
          {passedHidden ? <button className="hy-area__more" onClick={() => setFilter('Passed')}>{passedHidden} passed check{passedHidden === 1 ? '' : 's'} hidden · show</button> : null}
        </div>
      )}

      {sel ? <Drawer check={sel} onClose={() => setOpen(null)} /> : null}
    </div>
  );
}

function CheckList({checks, saved, onOpen}: {checks: Check[]; saved: Saved; onOpen: (k: string) => void}) {
  return (
    <ul className="hy-area__list">
      {checks.map(c => (
        <li key={c.key}>
          <button onClick={() => onOpen(c.key)} data-r={c.result}>
            <span className="hy-area__res">{c.result}</span>
            <span className="hy-mono">{c.ruleId}</span>
            <span className="hy-area__title">{c.title}{c.proposed ? <em> · proposed check</em> : null}</span>
            {currentState(saved.get(c.key)).decision ? <span className="hy-area__dec">{decisionLabel(currentState(saved.get(c.key)).decision)}{currentState(saved.get(c.key)).locked ? ' · locked' : ''}</span> : null}
          </button>
        </li>
      ))}
    </ul>
  );
}

export function Drawer({check, onClose}: {check: Check; onClose: () => void}) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <aside className="hy-drawer" role="dialog" aria-label={`${check.ruleId} details`}>
      <div className="hy-drawer__head">
        <span className="hy-area__res" data-r={check.result}>{check.result}</span>
        <span className="hy-mono">{check.ruleId}</span>
        <button className="hy-drawer__x" onClick={onClose} aria-label="Close">×</button>
      </div>
      <h3>{check.title}</h3>
      <p>{check.message}</p>
      {check.clause ? <p className="hy-mono">{check.clause}</p> : null}
      <div className="hy-drawer__vals">
        {check.values.map((v, i) => (
          <div key={i} className="hy-drawer__val">
            <span>{v.label}</span><b className="hy-mono">{v.value}</b><EvidenceChip source={v.source} />
          </div>
        ))}
      </div>
      <p className="hy-drawer__fine">Proposed check · no result to decide on yet.</p>
    </aside>
  );
}
