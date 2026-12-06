/**
 * Corridor drawer docked under W4 (owner idea, 6 Dec 10:17 IST): the timeline in compact form, with the
 * playhead on the open finding's chainage and that finding highlighted. Collapsible and resizable; both
 * choices are remembered on this machine. Reads public/data/corridor.json once per page load.
 */
import {useEffect, useMemo, useRef, useState, type PointerEvent} from 'react';
import type {SnapshotFinding} from '../data/lineage';
import {CORRIDOR_URL, parseCorridor, type LiveCorridor} from './liveCorridor';
import {chainageOf, extent, fmt, placeFindings} from './brief';
import {CorridorTimeline} from './CorridorTimeline';

let cache: Promise<LiveCorridor | null> | null = null;
export function loadCorridor(): Promise<LiveCorridor | null> {
  cache ??= fetch(CORRIDOR_URL, {cache: 'no-store'}).then(r => (r.ok ? r.json() : null)).catch(() => null).then(parseCorridor);
  return cache;
}

const KEY_OPEN = 'hyperion.dock.open', KEY_H = 'hyperion.dock.height';

export function CorridorDock({findings, finding, onOpen}: {findings: SnapshotFinding[]; finding: SnapshotFinding; onOpen?: (id: string) => void}) {
  const [corridor, setCorridor] = useState<LiveCorridor | null>(null);
  const [open, setOpen] = useState(() => localStorage.getItem(KEY_OPEN) !== 'false');
  const [height, setHeight] = useState(() => Math.max(150, Math.min(420, Number(localStorage.getItem(KEY_H)) || 230)));
  useEffect(() => { let on = true; void loadCorridor().then(c => on && setCorridor(c)); return () => { on = false; }; }, []);
  useEffect(() => localStorage.setItem(KEY_OPEN, String(open)), [open]);
  useEffect(() => localStorage.setItem(KEY_H, String(height)), [height]);

  const snap = useMemo(() => ({schema: 'hyperion.workbench.v1' as const, project: '', sample: false, summary: {findings: findings.length, by_state: {}, lineage_violations: 0}, findings}), [findings]);
  const {placed} = useMemo(() => placeFindings(snap), [snap]);
  const here = chainageOf(finding);
  const ext = extent(corridor, placed);
  const [km, setKm] = useState<number | null>(null);
  useEffect(() => setKm(here ? here.from : null), [finding.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const cur = km ?? here?.from ?? (ext ? (ext.a + ext.b) / 2 : 0);

  const drag = useRef<{y: number; h: number} | null>(null);
  const grip = {
    onPointerDown: (e: PointerEvent<HTMLDivElement>) => { (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId); drag.current = {y: e.clientY, h: height}; },
    onPointerMove: (e: PointerEvent<HTMLDivElement>) => { if (drag.current) setHeight(Math.max(150, Math.min(420, drag.current.h + (drag.current.y - e.clientY)))); },
    onPointerUp: () => { drag.current = null; },
  };

  return (
    <aside className="hy-dock" data-open={open ? 'true' : 'false'} aria-label="Corridor">
      {open ? <div className="hy-dock__grip" {...grip} role="separator" aria-orientation="horizontal" aria-label="Resize" title="Drag to resize" /> : null}
      <div className="hy-dock__head">
        <button type="button" className="hy-dock__toggle" aria-expanded={open} onClick={() => setOpen(o => !o)}>
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d={open ? 'M2 4l4 4 4-4' : 'M2 8l4-4 4 4'} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
          Corridor
        </button>
        <span className="hy-dock__where">
          {here ? <>Km {fmt(here.from)}{here.to > here.from ? ` to ${fmt(here.to)}` : ''}</> : <>Project-wide · no chainage</>}
          {here && km !== null && Math.abs(km - here.from) > 1e-6 ? <button type="button" className="hy-w8__open" onClick={() => setKm(here.from)}>Recentre</button> : null}
        </span>
      </div>
      {open ? (
        <div className="hy-dock__body" style={{height}}>
          {ext ? (
            <CorridorTimeline key={finding.id} corridor={corridor} placed={placed} bounds={{a: ext.a, b: ext.b}} km={cur} onKm={setKm}
              onOpen={id => onOpen?.(id)} selectedId={finding.id} compact initialSpan={here ? Math.max(3, (here.to - here.from) * 3) : undefined} />
          ) : <p className="hy-w8__placeholder">No corridor data for this project.</p>}
        </div>
      ) : null}
    </aside>
  );
}
