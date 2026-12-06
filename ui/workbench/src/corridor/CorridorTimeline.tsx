/**
 * Corridor timeline, video-editor style (owner idea, 6 Dec 10:17 IST): chainage is the timecode, each
 * document is a track, the Km cursor is the playhead. Ctrl/Cmd + wheel (or pinch) zooms toward the pointer,
 * drag on the tracks pans, the ruler scrubs the playhead, and the overview bar on top shows the whole corridor
 * with a draggable window. Keyboard: arrows move the playhead (Shift = 1 km), + / - zoom, 0 fits, Home / End.
 * Used full size on the Corridor screen (W8) and compact in the corridor drawer under W4.
 *
 * Drag behaviour (owner 6 Dec 10:39 IST: make it feel like a real editor): a drag can start anywhere on the
 * tracks, including on a band (a band only opens when the pointer did not move); the playhead snaps to finding
 * edges and structures within 8 px (hold Alt to place freely); the overview window keeps the point you grabbed
 * under the pointer; Esc cancels a drag and restores the view and playhead; double-click zooms in at the pointer
 * (on a band, it frames that band). A hover line shows the Km under the pointer.
 */
import {useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent} from 'react';
import type {LiveCorridor} from './liveCorridor';
import {fmt, statusWord, type Placed} from './brief';
import {centreOn, clampView, dragWindow, fit, follow, fracOf, kmAt, panBy, snapKm, spanLabel, ticks, zoomAt, type Bounds, type View} from './timeline';
import {Icon} from '../review/StatusMark';

type Props = {
  corridor: LiveCorridor | null;
  placed: Placed[];
  bounds: Bounds;
  km: number;
  onKm: (km: number) => void;
  onOpen: (findingId: string) => void;
  selectedId?: string | null;
  compact?: boolean;
  /** Initial window width in km; the whole corridor when omitted. */
  initialSpan?: number;
};

const ZOOM_STEP = 1.6;

export function CorridorTimeline({corridor, placed, bounds, km, onKm, onOpen, selectedId, compact, initialSpan}: Props) {
  const [view, setView] = useState<View>(() => (initialSpan ? centreOn(km, initialSpan, bounds) : fit(bounds)));
  const [hover, setHover] = useState<number | null>(null);
  const [dragging, setDragging] = useState<Mode | null>(null);
  const lanes = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const mini = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const viewRef = useRef(view);
  viewRef.current = view;

  useEffect(() => setView(v => follow(clampView(v, bounds), km, bounds)), [km, bounds.a, bounds.b]); // eslint-disable-line react-hooks/exhaustive-deps

  const fracAt = (clientX: number) => {
    const r = lanes.current?.getBoundingClientRect();
    return r && r.width ? (clientX - r.left) / r.width : 0;
  };
  const laneW = () => lanes.current?.clientWidth || 800;

  // Snap targets: finding edges and structures. Tolerance is 8 px at the current zoom.
  const targets = useMemo(() => {
    const t: number[] = [];
    for (const p of placed) { t.push(p.from); if (p.to > p.from) t.push(p.to); }
    for (const p of corridor?.points ?? []) if (p.track === 'structures') t.push(p.km);
    return t;
  }, [placed, corridor]);
  const place = (clientX: number, v: View, free: boolean) => {
    const raw = kmAt(v, fracAt(clientX));
    return free ? raw : snapKm(raw, targets, (8 / laneW()) * (v.hi - v.lo));
  };

  // Wheel must be non-passive to stop the page zooming/scrolling while the timeline zooms or pans.
  useEffect(() => {
    const el = body.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        setView(v => zoomAt(v, Math.exp(-e.deltaY * 0.002), kmAt(v, fracAt(e.clientX)), bounds));
      } else if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        e.preventDefault();
        const d = e.shiftKey ? e.deltaY : e.deltaX;
        setView(v => panBy(v, (d / laneW()) * (v.hi - v.lo), bounds));
      }
    };
    el.addEventListener('wheel', onWheel, {passive: false});
    return () => el.removeEventListener('wheel', onWheel);
  }, [bounds.a, bounds.b]); // eslint-disable-line react-hooks/exhaustive-deps

  // Esc cancels the drag in progress and puts the view and playhead back.
  useEffect(() => {
    if (!dragging) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      const d = drag.current;
      if (e.key !== 'Escape' || !d) return;
      drag.current = null;
      setDragging(null);
      setView(d.view);
      onKm(d.km);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [dragging]); // eslint-disable-line react-hooks/exhaustive-deps

  const begin = (e: PointerEvent<HTMLElement>, mode: Mode, grab = 0.5) => {
    if (e.button !== 0) return;
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    drag.current = {x: e.clientX, view: viewRef.current, km, moved: false, mode, grab, band: null};
    setDragging(mode);
  };
  const end = () => { drag.current = null; setDragging(null); };

  const onTrackDown = (e: PointerEvent<HTMLDivElement>) => {
    begin(e, 'pan');
    // Pointer capture retargets later events to the track area, so remember the band pressed now.
    if (drag.current) drag.current.band = (e.target as HTMLElement).closest<HTMLElement>('[data-finding]')?.dataset.finding ?? null;
  };
  const onScrubDown = (e: PointerEvent<HTMLElement>) => {
    e.stopPropagation();
    begin(e, 'scrub');
    onKm(place(e.clientX, viewRef.current, e.altKey));
  };
  const onMove = (e: PointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d) { setHover(kmAt(viewRef.current, fracAt(e.clientX))); return; }
    if (Math.abs(e.clientX - d.x) > 3) d.moved = true;
    if (d.mode === 'scrub') onKm(place(e.clientX, d.view, e.altKey));
    else if (d.mode === 'pan' && d.moved) setView(panBy(d.view, -((e.clientX - d.x) / laneW()) * (d.view.hi - d.view.lo), bounds));
  };
  const onTrackUp = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    end();
    if (!d || d.mode !== 'pan' || d.moved) return;
    if (d.band) onOpen(d.band);
    else onKm(place(e.clientX, viewRef.current, e.altKey));
  };
  const onDouble = (e: MouseEvent<HTMLDivElement>) => {
    const band = (e.target as HTMLElement).closest<HTMLElement>('[data-finding]');
    const p = band ? placed.find(x => x.finding.id === band.dataset.finding) : null;
    if (p) setView(centreOn((p.from + p.to) / 2, Math.max(0.6, (p.to - p.from) * 1.6), bounds));
    else setView(v => zoomAt(v, 2, kmAt(v, fracAt(e.clientX)), bounds));
  };

  // Overview bar: drag the window by where you grabbed it; press outside it to jump there.
  const miniKm = (clientX: number) => {
    const r = mini.current?.getBoundingClientRect();
    return r && r.width ? bounds.a + Math.max(0, Math.min(1, (clientX - r.left) / r.width)) * (bounds.b - bounds.a) : bounds.a;
  };
  const onMiniDown = (e: PointerEvent<HTMLDivElement>) => {
    const k = miniKm(e.clientX), v = viewRef.current;
    const inside = k >= v.lo && k <= v.hi;
    const grab = inside ? (k - v.lo) / (v.hi - v.lo || 1) : 0.5;
    begin(e, 'mini', grab);
    if (!inside) setView(centreOn(k, v.hi - v.lo, bounds));
  };
  const onMiniMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (d?.mode === 'mini') setView(v => dragWindow(v, miniKm(e.clientX), d.grab, bounds));
  };

  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 1 : 0.1;
    const k = e.key;
    if (k === 'ArrowRight' || k === 'ArrowLeft') { e.preventDefault(); onKm(Math.max(bounds.a, Math.min(bounds.b, +(km + (k === 'ArrowRight' ? step : -step)).toFixed(3)))); }
    else if (k === '+' || k === '=') { e.preventDefault(); setView(v => zoomAt(v, ZOOM_STEP, km, bounds)); }
    else if (k === '-' || k === '_') { e.preventDefault(); setView(v => zoomAt(v, 1 / ZOOM_STEP, km, bounds)); }
    else if (k === '0') { e.preventDefault(); setView(fit(bounds)); }
    else if (k === 'Home') { e.preventDefault(); onKm(bounds.a); }
    else if (k === 'End') { e.preventDefault(); onKm(bounds.b); }
  };

  const pct = (x: number) => Math.max(0, Math.min(100, fracOf(view, x) * 100));
  const at = (x: number) => `calc(var(--tl-lab) + (100% - var(--tl-lab) - 16px) * ${pct(x) / 100})`;
  const vis = (x: number, y: number) => y >= view.lo && x <= view.hi;
  const band = (x: number, y: number) => ({left: `${pct(x)}%`, width: `max(8px, ${pct(y) - pct(x)}%)`});
  const rows = packBands(placed.filter(p => vis(p.from, p.to)), view);
  const nRows = Math.max(1, ...rows.map(r => r.row + 1));
  const tcs = corridor?.tracks.find(t => t.id === 'tcs')?.segments ?? [];
  const pav = corridor?.tracks.find(t => t.id === 'pavement')?.segments ?? [];
  const pts = corridor?.points ?? [];
  const cited = new Set(placed.map(p => tcsIdOf(p)).filter(Boolean));
  const miniPct = (x: number) => ((x - bounds.a) / (bounds.b - bounds.a)) * 100;
  const playheadIn = km >= view.lo && km <= view.hi;
  const showHover = hover !== null && !dragging && hover >= view.lo && hover <= view.hi;

  return (
    <div className="hy-tl" data-compact={compact ? 'true' : undefined} data-drag={dragging ?? undefined}>
      <div className="hy-tl__bar">
        <div className="hy-tl__tools" role="group" aria-label="Zoom">
          <button type="button" onClick={() => setView(v => zoomAt(v, 1 / ZOOM_STEP, km, bounds))} aria-label="Zoom out" title="Zoom out (−)">−</button>
          <button type="button" onClick={() => setView(v => zoomAt(v, ZOOM_STEP, km, bounds))} aria-label="Zoom in" title="Zoom in (+)">+</button>
          <button type="button" onClick={() => setView(fit(bounds))} title="Fit (0)">Fit</button>
          <button type="button" onClick={() => setView(centreOn(km, 3, bounds))} title="3 km around the playhead">3 km</button>
        </div>
        <span className="hy-tl__span" aria-live="polite">Km {fmt(view.lo)} – {fmt(view.hi)} · {spanLabel(view)}</span>
        {!compact ? <a className="hy-tl__help" href="#/help#timeline">Shortcuts</a> : null}
      </div>

      <div className="hy-tl__mini" ref={mini} onPointerDown={onMiniDown} onPointerMove={onMiniMove} onPointerUp={end} onPointerCancel={end}
        role="scrollbar" aria-orientation="horizontal" aria-label="Corridor overview" aria-controls="hy-tl-lanes"
        aria-valuemin={bounds.a} aria-valuemax={bounds.b} aria-valuenow={(view.lo + view.hi) / 2}>
        {placed.map(p => <i key={p.finding.id} className="hy-tl__mtick" data-k={statusWord(p.finding.state).kind} style={{left: `${miniPct(p.from)}%`, width: `max(2px, ${miniPct(p.to) - miniPct(p.from)}%)`}} />)}
        <i className="hy-tl__mhead" style={{left: `${miniPct(km)}%`}} />
        <span className="hy-tl__win" style={{left: `${miniPct(view.lo)}%`, width: `${miniPct(view.hi) - miniPct(view.lo)}%`}} />
      </div>

      <div className="hy-tl__body" ref={body} id="hy-tl-lanes" role="slider" tabIndex={0} aria-label="Playhead"
        aria-valuemin={bounds.a} aria-valuemax={bounds.b} aria-valuenow={km} aria-valuetext={`Km ${fmt(km)}`} onKeyDown={keys}
        onPointerLeave={() => setHover(null)}>
        <div className="hy-tl__row hy-tl__row--ruler" onPointerDown={onScrubDown} onPointerMove={onMove} onPointerUp={end} onPointerCancel={end}>
          <span className="hy-tl__lab">Km</span>
          <div className="hy-tl__lane" ref={lanes}>{ticks(view).filter(t => pct(t) > 2.5 && pct(t) < 97.5 && Math.abs(pct(t) - pct(km)) > 4 && !(showHover && Math.abs(pct(t) - pct(hover!)) < 9)).map(t => <span key={t} className="hy-tl__tick" style={{left: `${pct(t)}%`}}>{fmt(t)}</span>)}</div>
        </div>
        <div className="hy-tl__tracks" onPointerDown={onTrackDown} onPointerMove={onMove} onPointerUp={onTrackUp} onPointerCancel={end} onDoubleClick={onDouble}>
          <div className="hy-tl__row" style={{height: 10 + nRows * 30}}>
            <span className="hy-tl__lab">Findings</span>
            <div className="hy-tl__lane">
              {rows.map(({p, row}) => {
                const s = statusWord(p.finding.state);
                const label = `${s.word} · ${p.finding.rule_id}${tcsIdOf(p) ? ` · ${tcsIdOf(p)}` : ''}`;
                return (
                  <button key={p.finding.id} type="button" className="hy-w8__band" data-k={s.kind} data-finding={p.finding.id} data-sel={selectedId === p.finding.id ? 'true' : undefined}
                    style={{...band(p.from, p.to), top: 5 + row * 30}} aria-label={`${label} at Km ${fmt(p.from)}${p.to > p.from ? ` to ${fmt(p.to)}` : ''}. Open finding.`}
                    title={`${label} · Km ${fmt(p.from)}${p.to > p.from ? `–${fmt(p.to)}` : ''}`}
                    onClick={e => { if (e.detail === 0) onOpen(p.finding.id); /* keyboard; pointer opens on release */ }}>
                    <Icon name={s.kind} /><span>{label}</span>
                  </button>
                );
              })}
            </div>
          </div>
          <div className="hy-tl__row">
            <span className="hy-tl__lab">Cross-sections</span>
            <div className="hy-tl__lane">
              {corridor ? tcs.filter(s => vis(s.from, s.to)).map(s => (
                <span key={s.from} className="hy-w8__seg" data-hl={cited.has(s.label) ? 'true' : undefined} style={band(s.from, s.to)} title={`${s.label} · ${fmt(s.from)}–${fmt(s.to)} · p.${s.page}`}>
                  {pct(s.to) - pct(s.from) > 6 ? s.label : ''}
                </span>
              )) : <span className="hy-w8__ph">No data</span>}
            </div>
          </div>
          {!compact ? (
            <div className="hy-tl__row">
              <span className="hy-tl__lab">Pavement</span>
              <div className="hy-tl__lane">
                {corridor ? pav.filter(s => vis(s.from, s.to)).map(s => (
                  <span key={s.from} className="hy-w8__seg hy-w8__seg--pav" data-rigid={s.label.startsWith('Rigid') ? 'true' : undefined} style={band(s.from, s.to)} title={`${s.label} · ${fmt(s.from)}–${fmt(s.to)} · p.${s.page}`}>
                    {pct(s.to) - pct(s.from) > 8 ? s.label.split(' ')[0] : ''}
                  </span>
                )) : <span className="hy-w8__ph">No data</span>}
              </div>
            </div>
          ) : null}
          <div className="hy-tl__row">
            <span className="hy-tl__lab">Structures</span>
            <div className="hy-tl__lane">{pts.filter(p => p.track === 'structures' && vis(p.km, p.km)).map(p => <i key={`s${p.km}${p.label}`} className="hy-w8__pt" style={{left: `${pct(p.km)}%`}} title={`${p.label} · ${fmt(p.km)} · p.${p.page}`} />)}</div>
          </div>
          {!compact ? (
            <div className="hy-tl__row">
              <span className="hy-tl__lab">Junctions</span>
              <div className="hy-tl__lane">{pts.filter(p => p.track === 'junctions' && vis(p.km, p.km)).map(p => <i key={`j${p.km}${p.label}`} className="hy-w8__pt hy-w8__pt--j" style={{left: `${pct(p.km)}%`}} title={`${p.label} · ${fmt(p.km)} · p.${p.page}`} />)}</div>
            </div>
          ) : null}
        </div>
        {showHover ? <div className="hy-tl__hover" style={{left: at(hover!)}} aria-hidden="true"><span>{fmt(hover!)}</span></div> : null}
        {playheadIn ? (
          <div className="hy-tl__head" style={{left: at(km)}}>
            <span className="hy-tl__knob" title="Drag to move the playhead" aria-hidden="true"
              onPointerDown={onScrubDown} onPointerMove={onMove} onPointerUp={end} onPointerCancel={end} />
            <span className="hy-tl__flag" aria-hidden="true">Km {fmt(km)}</span>
          </div>
        ) : (
          <button type="button" className="hy-tl__off" data-side={km < view.lo ? 'left' : 'right'} onClick={() => setView(v => centreOn(km, v.hi - v.lo, bounds))}
            title="Show the playhead">{km < view.lo ? '◀ ' : ''}Km {fmt(km)}{km > view.hi ? ' ▶' : ''}</button>
        )}
      </div>
    </div>
  );
}

type Mode = 'pan' | 'scrub' | 'mini';
type Drag = {x: number; view: View; km: number; moved: boolean; mode: Mode; grab: number; band: string | null};

function tcsIdOf(p: Placed): string | null {
  try {
    const j = JSON.parse(p.basis.evidence.raw_value ?? '');
    return typeof j?.tcs_id === 'string' ? j.tcs_id : null;
  } catch {
    return null;
  }
}

/** Rows for bands so overlaps never hide each other; a band's minimum on-screen width counts as its extent. */
function packBands(placed: Placed[], v: View): {p: Placed; row: number}[] {
  const minKm = (v.hi - v.lo) * 0.12;
  const ends: number[] = [];
  return placed.map(p => {
    const to = Math.max(p.to, p.from + minKm);
    let row = ends.findIndex(e => e <= p.from);
    if (row < 0) { row = ends.length; ends.push(to); } else ends[row] = to;
    return {p, row};
  });
}
