/**
 * W8 Corridor brief for the reviewing officer (wireframes/doc.md W8; owner 6 Dec 09:45 IST: required).
 * Chainage is the shared index: findings from hyperion-workbench.json are plotted at the chainage their own
 * evidence states (src/corridor/brief.ts), over the Schedule B tracks from corridor.json, drawn as a zoomable
 * video-editor style timeline (src/corridor/CorridorTimeline.tsx). The playhead drives
 * "At Km X, what each document says". Clicking a finding opens W4 (FindingDecision). Every value carries an
 * evidence chip that opens its PDF page. Status is icon + word. Missing inputs are labelled placeholders.
 */
import {PURPOSE} from '../review/purpose';
import {useMemo, useState} from 'react';
import {EvidenceChip} from '../evidence/EvidenceChip';
import type {Snapshot, SnapshotFinding} from '../data/lineage';
import type {LiveCorridor} from '../corridor/liveCorridor';
import {chipsFor, corridorDocId, defaultKm, extent, fmt, placeFindings, shortDoc, statusWord, tally, whatDocsSay, type Placed} from '../corridor/brief';
import {CorridorTimeline} from '../corridor/CorridorTimeline';
import {useReviewLog} from '../review/useReviewLog';
import {currentState, decisionLabel} from '../review/decisions';
import {Icon} from '../review/StatusMark';
import {FindingDecision} from './FindingDecision';
import '../review/w8.css';


export function Status({state}: {state: string}) {
  const s = statusWord(state);
  return <span className="hy-w8-st" data-k={s.kind}><Icon name={s.kind} />{s.word}</span>;
}

function Chips({sources}: {sources: ReturnType<typeof chipsFor>}) {
  if (!sources.length) return <span className="hy-w8__none">No source page</span>;
  return <span className="hy-w8__chips">{sources.map((s, i) => <EvidenceChip key={`${s.doc}-${s.page}-${i}`} source={s} />)}</span>;
}

export function CorridorW8({snapshot, corridor}: {snapshot: Snapshot | null; corridor: LiveCorridor | null}) {
  const {placed, unplaced} = useMemo(() => placeFindings(snapshot), [snapshot]);
  const ext = extent(corridor, placed);
  const [km, setKm] = useState(() => defaultKm(corridor, placed));
  const [focus, setFocus] = useState(0);
  const [open, setOpen] = useState<string | null>(null);
  const review = useReviewLog(snapshot?.project ?? null);
  const doc = corridor ? corridorDocId(corridor, snapshot) : {docId: null, stale: false};

  const sel = open && snapshot ? snapshot.findings.find(f => f.id === open) ?? null : null;
  if (sel && snapshot) {
    return <FindingDecision findings={snapshot.findings} finding={sel} entries={review.log.get(sel.id)} status={review.status}
      reviewer={review.reviewer} save={review.save} onBack={() => setOpen(null)} onOpenFinding={setOpen} />;
  }

  if (!ext) {
    return (
      <section className="hy-w8">
        <h3 className="hy-w8__title">By chainage</h3>
        <p className="hy-s2-purpose">{PURPOSE.byChainage}</p>
        <p className="hy-w8__placeholder">No corridor data for this project yet. <a href="#/help#setup">How to add it</a></p>
      </section>
    );
  }

  const {a: A, b: B} = ext;
  const bounds = {a: A, b: B};
  const t = tally(placed);
  const {rows: says, here} = whatDocsSay(corridor, placed, km, doc.docId);
  const failedElsewhere = unplaced.filter(f => statusWord(f.state).kind !== 'pass');
  const passedElsewhere = unplaced.length - failedElsewhere.length;
  const go = (p: Placed) => { setKm(p.from); setFocus(n => n + 1); };

  return (
    <section className="hy-w8" aria-labelledby="hy-w8-title">
      <header className="hy-w8__head">
        <div>
          <h3 id="hy-w8-title" className="hy-w8__title">By chainage</h3>
          <p className="hy-s2-purpose">{PURPOSE.byChainage}</p>
          <p className="hy-w8__sub">
            {corridor?.project ?? snapshot?.project ?? 'Project'} · Km {fmt(A)} – {fmt(B)} · {(B - A).toFixed(1)} km
            {corridor ? <> · Source: {shortDoc(corridor.doc)}</> : <> · Corridor data not loaded</>}
          </p>
        </div>
      </header>

      {doc.stale ? <p className="hy-w8__placeholder" role="note"><b>Out of date.</b> Corridor data comes from an older Schedule B revision. Re-run the review to refresh it.</p> : null}

      <p className="hy-w8__tally">
        <span className="hy-w8__muted">On the corridor</span>
        {t.fail ? <span className="hy-w8-st" data-k="fail"><Icon name="fail" />{t.fail} Failed</span> : null}
        {t.review ? <span className="hy-w8-st" data-k="review"><Icon name="review" />{t.review} Needs review</span> : null}
        {t.pass ? <span className="hy-w8-st" data-k="pass"><Icon name="pass" />{t.pass} Passed</span> : null}
        {!placed.length ? <span className="hy-w8__muted">None</span> : null}
        <span className="hy-w8__muted">· {unplaced.length} project-wide</span>
      </p>

      <CorridorTimeline key={focus} corridor={corridor} placed={placed} bounds={bounds} km={km} onKm={setKm} onOpen={setOpen} initialSpan={focus ? 3 : undefined} />

      <div className="hy-w8__grid">
        <section className="hy-w8__card" aria-labelledby="hy-w8-at">
          <h2 id="hy-w8-at">At Km {fmt(km)}</h2>
          <table className="hy-w8__table">
            <tbody>
              {says.map(r => (
                <tr key={r.what} data-ph={r.placeholder ? 'true' : undefined}><th scope="row">{r.what}</th><td>{r.says}</td><td><Chips sources={r.sources} /></td></tr>
              ))}
              {here.map(p => (
                <tr key={p.finding.id} className="hy-w8__finding-row">
                  <th scope="row"><Status state={p.finding.state} /> {p.finding.rule_id}</th>
                  <td>{p.finding.message}<br /><button type="button" className="hy-w8__open" onClick={() => setOpen(p.finding.id)}>Open finding</button></td>
                  <td><Chips sources={chipsFor(p.finding)} /></td>
                </tr>
              ))}
              {!here.length ? <tr><th scope="row">Findings</th><td>None here</td><td /></tr> : null}
            </tbody>
          </table>
        </section>

        <section className="hy-w8__card" aria-labelledby="hy-w8-list">
          <h2 id="hy-w8-list">Findings in chainage order</h2>
          <ol className="hy-w8__list">
            {placed.map(p => <FindingItem key={p.finding.id} p={p} decided={decisionText(review.log.get(p.finding.id))} onGo={() => go(p)} onOpen={() => setOpen(p.finding.id)} />)}
            {!placed.length ? <li className="hy-w8__placeholder">No findings with a chainage.</li> : null}
          </ol>
        </section>
      </div>

      <section className="hy-w8__card" aria-labelledby="hy-w8-wide">
        <h2 id="hy-w8-wide">Project-wide</h2>
        <p className="hy-w8__muted">Not tied to a chainage. {passedElsewhere} passed checks not listed.</p>
        <ul className="hy-w8__wide">
          {failedElsewhere.map(f => (
            <li key={f.id}>
              <button type="button" className="hy-w8__open" onClick={() => setOpen(f.id)}><Status state={f.state} /> {f.rule_id}</button>
              <span>{f.message}</span>
              <Chips sources={chipsFor(f).slice(0, 3)} />
            </li>
          ))}
        </ul>
      </section>
      {review.status === 'offline' ? <p className="hy-w8__muted">Offline · decisions can't be saved.</p> : null}
    </section>
  );
}

function FindingItem({p, decided, onGo, onOpen}: {p: Placed; decided: string | null; onGo: () => void; onOpen: () => void}) {
  const f: SnapshotFinding = p.finding;
  return (
    <li className="hy-w8__item">
      <div className="hy-w8__item-head">
        <Status state={f.state} />
        <b>{f.rule_id}</b>
        <button type="button" className="hy-w8__km" onClick={onGo} aria-label={`Go to Km ${fmt(p.from)}`}>Km {fmt(p.from)}{p.to > p.from ? ` to ${fmt(p.to)}` : ''}</button>
        {decided ? <span className="hy-w8__decided">{decided}</span> : null}
      </div>
      <p>{f.message}</p>
      <p className="hy-w8__muted">{shortDoc(p.basis.evidence.document)}, p. {p.basis.evidence.pdf_page_index + 1} · {p.basis.text}</p>
      <div className="hy-w8__item-foot"><Chips sources={chipsFor(f)} /><button type="button" className="hy-w8__open" onClick={onOpen}>Open finding</button></div>
    </li>
  );
}

function decisionText(entries: Parameters<typeof currentState>[0]): string | null {
  const s = currentState(entries);
  return s.decision ? decisionLabel(s.decision) : null;
}
