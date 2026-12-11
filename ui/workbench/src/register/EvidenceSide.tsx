/**
 * Spec 10 T10.3/T10.4: the selected row's evidence. Split pane at >= 1024 px; below that a full-screen sheet with Back.
 * Primary source first; a second document (cross-document clash) is one tab away. Esc closes / returns to the table.
 */
import {useEffect, useRef} from 'react';
import type {SnapshotFinding} from '../data/lineage';
import {paneSources} from '../review/decisions';
import {SourcePane} from '../evidence/SourcePane';

type Props = {finding: SnapshotFinding | null; title: string; which: number; onWhich: (i: number) => void; sheet: boolean; onClose: () => void};

export function EvidenceSide({finding, title, which, onWhich, sheet, onClose}: Props) {
  const ref = useRef<HTMLElement>(null);
  const panes = finding ? paneSources(finding) : [];
  const src = panes[Math.min(which, panes.length - 1)];
  useEffect(() => { if (sheet && finding) ref.current?.focus(); }, [sheet, finding]);
  if (!finding) {
    return sheet ? null : <aside className="hy-w5-ev hy-w5-ev--empty"><p className="hy-w1__muted">Select a row to see its source page.</p></aside>;
  }
  return (
    <aside ref={ref} tabIndex={-1} className={`hy-w5-ev${sheet ? ' hy-w5-ev--sheet' : ''}`} aria-label={`Evidence: ${title}`}
      role={sheet ? 'dialog' : undefined} aria-modal={sheet || undefined}
      onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); onClose(); } }}>
      <div className="hy-w5-ev__bar">
        {sheet ? <button type="button" onClick={onClose}>Back</button> : null}
        <p className="hy-w5-ev__title">{title}</p>
        {panes.length > 1 ? (
          <div role="tablist" aria-label="Source" className="hy-w5-ev__tabs">
            {panes.map((p, i) => (
              <button key={i} type="button" role="tab" aria-selected={i === which} onClick={() => onWhich(i)}>
                {i === 0 ? 'Primary' : 'Secondary'} · {p.doc.replace(/^Reports__/, '').replace(/\s*\(R\d+\)/, '').replace(/\.pdf$/i, '')} p. {p.page}
              </button>
            ))}
          </div>
        ) : null}
      </div>
      {src ? <SourcePane key={`${src.doc}-${src.page}`} source={src} caption={which === 0 ? 'Primary' : 'Secondary'} />
        : <p className="hy-w1__muted">No source page is cited for this observation.</p>}
    </aside>
  );
}
