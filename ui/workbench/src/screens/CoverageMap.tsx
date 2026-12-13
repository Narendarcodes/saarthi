/**
 * W2 Coverage map (wireframes/doc.md W2; UI brief 6 Dec, slice 2). Shown before the findings.
 * Rows = RFP volumes and EPC Schedules A–H; columns = six check families. Real checks only (review/coverage.ts).
 * Item 5 (owner 13 Dec 2026): only rows with at least one automated check are drawn; an empty cell there is plain and
 * neutral (en dash, accessible name "Not checked"); rows with no automated check are one line "N documents for manual review".
 * A cell with one engine finding opens W4 (FindingDecision); any other checked cell lists its checks here,
 * each opening W4, with a link to its area list. Decided / locked badges come from the sidecar review log.
 */
import {useMemo, useState} from 'react';
import type {Area, Check} from '../review/areas';
import {AREAS} from '../review/areas';
import {FAMILIES, buildCoverage, cellKey, cellSummary, isProposedCheck, manualReviewLine, type CoverageCell} from '../review/coverage';
import {currentState, decisionLabel, type LogEntry} from '../review/decisions';
import {Icon, StatusMark} from '../review/StatusMark';
import '../review/w4.css';
import '../review/w2.css';

type Props = {
  checks: Check[];
  saved: Map<string, LogEntry[]>;
  /** Keys of checks that have an engine finding (W4 can take a decision on them). */
  decidable: Set<string>;
  onOpen: (key: string) => void;
  onArea: (a: Area) => void;
};

export function CoverageMap({checks, saved, decidable, onOpen, onArea}: Props) {
  // Owner 13 Dec 2026: on by default so this count matches the project Overview (which counts proposed checks too).
  const [includeProposed, setIncludeProposed] = useState(true);
  const [sel, setSel] = useState<string | null>(null);
  const cov = useMemo(() => buildCoverage(checks, {includeProposed}), [checks, includeProposed]);
  const selCell = sel ? cov.cells.get(sel) ?? null : null;
  const rowLabel = (id: string) => cov.rows.find(r => r.id === id)?.label ?? id;
  const famLabel = (id: string) => FAMILIES.find(f => f.id === id)?.label ?? id;

  function activate(cell: CoverageCell) {
    const k = cellKey(cell.rowId, cell.family);
    if (cell.checks.length === 1 && decidable.has(cell.checks[0].key)) { onOpen(cell.checks[0].key); return; }
    setSel(sel === k ? null : k);
  }

  const groups = ['Volumes', 'Schedules'] as const;
  return (
    <section className="hy-w4 hy-w2" aria-labelledby="hy-w2-title">
      <header>
        <h2 id="hy-w2-title">What was checked, and what was not</h2>
        <p className="hy-w2__lede">Documents with at least one automated check. The rest are listed for manual review.</p>
      </header>

      <div className="hy-w2__bar">
        <label className="hy-w2__toggle">
          <input type="checkbox" checked={includeProposed} onChange={e => { setIncludeProposed(e.target.checked); setSel(null); }} />
          <span>Include checks awaiting expert approval</span>
        </label>
        <p className="hy-w2__count" aria-live="polite">
          <b>{manualReviewLine(cov.manualReview)}</b> · {cov.counted} checks counted
          {cov.excludedProposed ? ` · ${cov.excludedProposed} awaiting expert approval not shown` : ''}
        </p>
      </div>

      <div className="hy-w2__wrap">
        <table className="hy-w2-grid">
          <caption className="hy-visually-hidden">Coverage by RFP volume or schedule (rows) and check family (columns). Each cell gives its status in words.</caption>
          <thead>
            <tr>
              <th scope="col">Volume / schedule</th>
              {FAMILIES.map(f => <th key={f.id} scope="col" title={f.blurb}>{f.label}</th>)}
            </tr>
          </thead>
          {groups.filter(g => cov.checkedRows.some(r => r.group === g)).map(g => (
            <tbody key={g}>
              <tr className="hy-w2-grid__group"><th scope="rowgroup" colSpan={FAMILIES.length + 1}>{g === 'Volumes' ? 'RFP volumes' : 'EPC schedules'}</th></tr>
              {cov.checkedRows.filter(r => r.group === g).map(r => (
                <tr key={r.id}>
                  <th scope="row">{r.label}{r.note ? <em>{r.note}</em> : null}</th>
                  {FAMILIES.map(f => {
                    const k = cellKey(r.id, f.id);
                    const cell = cov.cells.get(k)!;
                    if (cell.status === 'Not checked') {
                      return <td key={f.id} className="hy-w2-cell" data-s="none"><span className="hy-w2-cell__none"><span aria-hidden="true">–</span><span className="hy-visually-hidden">Not checked</span></span></td>;
                    }
                    const decided = cell.checks.filter(c => currentState(saved.get(c.key)).decision).length;
                    const locked = cell.checks.filter(c => currentState(saved.get(c.key)).locked).length;
                    return (
                      <td key={f.id} className="hy-w2-cell" data-s={cell.status}>
                        <button type="button" aria-pressed={sel === k} onClick={() => activate(cell)}
                          aria-label={`${r.label}, ${f.label}: ${cell.status}, ${cellSummary(cell)}${decided ? `, ${decided} decided` : ''}${locked ? `, ${locked} locked` : ''}`}>
                          <StatusMark state={cell.status} />
                          <span className="hy-w2-cell__n">{cellSummary(cell)}</span>
                          {decided ? <span className="hy-w2-cell__dec">{locked ? <Icon name="lock" /> : null}{decided} decided</span> : null}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>
      {cov.checkedRows.length === 0 ? <p className="hy-w2__hint">No document has an automated check yet.</p> : null}

      <ul className="hy-w2__legend" aria-label="Legend">
        <li><StatusMark state="Failed" /> at least one check failed</li>
        <li><StatusMark state="Needs review" /> waiting for review</li>
        <li><StatusMark state="Couldn't confirm" /> could not be confirmed</li>
        <li><StatusMark state="Passed" /> all checks passed</li>
      </ul>

      {selCell ? <CellDetail cell={selCell} rowLabel={rowLabel(selCell.rowId)} famLabel={famLabel(selCell.family)} saved={saved} decidable={decidable}
        onOpen={onOpen} onArea={onArea} onClose={() => setSel(null)} /> : null}

      {cov.unplaced.length ? (
        <div className="hy-w2__unplaced">
          <h3>Checked, but not placed on the map ({cov.unplaced.length})</h3>
          <p className="hy-w2__hint">These checks ran, but their area has no fixed family or their documents match no volume or schedule.</p>
          <CheckRows checks={cov.unplaced.map(u => u.check)} saved={saved} decidable={decidable} onOpen={onOpen} />
        </div>
      ) : null}

    </section>
  );
}

function CellDetail({cell, rowLabel, famLabel, saved, decidable, onOpen, onArea, onClose}: {cell: CoverageCell; rowLabel: string; famLabel: string;
  saved: Map<string, LogEntry[]>; decidable: Set<string>; onOpen: (k: string) => void; onArea: (a: Area) => void; onClose: () => void}) {
  const areas = AREAS.filter(a => cell.checks.some(c => c.area === a.id));
  return (
    <div className="hy-w2__detail" role="region" aria-label={`${rowLabel}, ${famLabel}`}>
      <div className="hy-w2__detail-head">
        <h3>{rowLabel} · {famLabel}</h3>
        <button type="button" className="hy-w4__back" onClick={onClose}>Close</button>
      </div>
      <CheckRows checks={cell.checks} saved={saved} decidable={decidable} onOpen={onOpen} />
      <p className="hy-w2__areas">Open area list: {areas.map((a, i) => (
        <span key={a.id}>{i ? ' · ' : ''}<button type="button" className="hy-w4__back" onClick={() => onArea(a.id)}>{a.label}</button></span>
      ))}</p>
    </div>
  );
}

function CheckRows({checks, saved, decidable, onOpen}: {checks: Check[]; saved: Map<string, LogEntry[]>; decidable: Set<string>; onOpen: (k: string) => void}) {
  return (
    <ul className="hy-w2__list">
      {checks.map(c => {
        const st = currentState(saved.get(c.key));
        return (
          <li key={c.key}>
            <button type="button" onClick={() => onOpen(c.key)}>
              <StatusMark state={c.result} />
              <span className="hy-mono">{c.ruleId}</span>
              <span className="hy-w2__title">{c.title}{isProposedCheck(c) ? <em> · proposed rule</em> : null}</span>
              {st.decision ? <span className="hy-w2-cell__dec">{st.locked ? <Icon name="lock" /> : null}{decisionLabel(st.decision)}{st.locked ? ' · locked' : ''}</span>
                : decidable.has(c.key) ? <span className="hy-w2__pending">Decide</span> : <span className="hy-w2__pending">Values only</span>}
            </button>
          </li>
        );
      })}
    </ul>
  );
}
