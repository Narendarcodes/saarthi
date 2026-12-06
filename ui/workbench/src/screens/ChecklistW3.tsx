import {useMemo, useRef, useState, type KeyboardEvent} from 'react';
import type {Check} from '../review/areas';
import {StatusMark} from '../review/StatusMark';
import {MAPPING_NOTE, buildChecklist, byVolume, counts, type ChecklistRow} from '../review/checklist';
import {MORTH_SOURCE} from '../review/morthChecklist';
import '../review/w3.css';

/**
 * W3 Checklist by volume / schedule. MoRTH rows are the spine; Saarthi checks hang off them.
 * J/K move between rows, Enter runs the row's action (opens W4). The officer Y/N/NA is not stored yet.
 */
export function ChecklistW3({checks, decidable, onOpen}: {checks: Check[]; decidable: Set<string>; onOpen: (key: string) => void}) {
  const rows = useMemo(() => buildChecklist(checks), [checks]);
  const vols = useMemo(() => byVolume(rows), [rows]);
  const [vol, setVol] = useState(vols[0]?.stage ?? 'Stage 4');
  const shown = vols.find(v => v.stage === vol)?.rows ?? [];
  const c = counts(rows);
  const refs = useRef<(HTMLTableRowElement | null)[]>([]);

  const act = (r: ChecklistRow) => { if (r.open && decidable.has(r.open.key)) onOpen(r.open.key); };
  const onKey = (e: KeyboardEvent<HTMLTableRowElement>, i: number, r: ChecklistRow) => {
    const step = e.key === 'j' || e.key === 'ArrowDown' ? 1 : e.key === 'k' || e.key === 'ArrowUp' ? -1 : 0;
    if (step) {
      e.preventDefault();
      for (let j = i + step; j >= 0 && j < shown.length; j += step) if (refs.current[j]) { refs.current[j]!.focus(); break; }
    } else if (e.key === 'Enter') { e.preventDefault(); act(r); }
  };

  return (
    <section className="hy-w4 hy-w3" aria-labelledby="hy-w3-title">
      <header>
        <h2 id="hy-w3-title">MoRTH checklist</h2>
        <p className="hy-w3__lede">{c.items} MoRTH items: {c.automated} with a check, {c.manual} manual, {c.open} to decide. J / K to move, Enter to decide.</p>
        <p className="hy-w3__src">Source: MoRTH circular {MORTH_SOURCE.circular}, DPR checklists (Pavements), {MORTH_SOURCE.pages}. {MAPPING_NOTE}</p>
      </header>
      <div className="hy-w3__body">
        <nav className="hy-w3__tree" aria-label="Volumes">
          {vols.map(v => (
            <button key={v.stage} type="button" aria-pressed={vol === v.stage} onClick={() => setVol(v.stage)}>
              <b>{v.stage}</b><span>{v.volume}</span>
            </button>
          ))}
        </nav>
        <div className="hy-w3__wrap">
          <table className="hy-w3__table">
            <thead>
              <tr><th>S.No</th><th>Section of the report</th><th>Yes / No / NA</th><th>Check</th><th>Officer</th></tr>
            </thead>
            <tbody>
              {shown.map((r, i) => r.status === 'Section' ? (
                <tr key={r.item.id} className="hy-w3__sec"><td className="hy-mono">{r.item.no}</td><td colSpan={4}>{r.item.item}</td></tr>
              ) : (
                <tr key={r.item.id} ref={el => { refs.current[i] = el; }} tabIndex={0} onKeyDown={e => onKey(e, i, r)} data-s={r.status}>
                  <td className="hy-mono">{r.item.no}</td>
                  <td>{r.item.item}</td>
                  <td>{r.proposed ? <span className="hy-w3__prop" title="Suggested: a linked check cites pages for this section.">Y?</span> : <span className="hy-w3__blank">Officer</span>}</td>
                  <td>
                    {r.status === 'Manual' ? <span className="hy-w3__manual">Manual</span> : (
                      <>
                        <StatusMark state={r.status} />
                        <p className="hy-w3__rules"><span className="hy-mono">{[...new Set(r.checks.map(x => x.ruleId))].join(', ')}</span> · {r.checks.length} check{r.checks.length === 1 ? '' : 's'}</p>
                        {r.why ? <p className="hy-w3__why">{r.why}</p> : null}
                      </>
                    )}
                  </td>
                  <td>
                    {r.action && r.open && decidable.has(r.open.key)
                      ? <button type="button" className="hy-w1-btn" tabIndex={-1} onClick={() => act(r)}>{r.action}</button>
                      : <span className="hy-w3__blank">—</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="hy-w3__note">Yes / No / NA answers aren't saved yet. Decisions on checks are saved from each finding.</p>
        </div>
      </div>
    </section>
  );
}
