/**
 * Corridor timeline view math (video-editor style): a visible window [lo, hi] in km over the corridor bounds.
 * Continuous zoom anchored at a km (keeps that km under the pointer), pan, fit, and the playhead.
 * Pure functions only, Node-testable.
 */
export type View = {lo: number; hi: number};
export type Bounds = {a: number; b: number};

/** Narrowest window: 200 m, so single structures stay apart. */
export const MIN_SPAN = 0.2;

const r3 = (x: number) => Math.round(x * 1000) / 1000;

/** Keep the window inside the bounds and no narrower than MIN_SPAN (or the whole corridor, if shorter). */
export function clampView(v: View, bd: Bounds): View {
  const full = bd.b - bd.a;
  const span = Math.min(full, Math.max(Math.min(MIN_SPAN, full), v.hi - v.lo));
  let lo = v.lo;
  if (lo < bd.a) lo = bd.a;
  if (lo + span > bd.b) lo = bd.b - span;
  return {lo: r3(lo), hi: r3(lo + span)};
}

export const fit = (bd: Bounds): View => ({lo: bd.a, hi: bd.b});

/** Zoom by factor (>1 zooms in) keeping `anchor` km at the same screen position. */
export function zoomAt(v: View, factor: number, anchor: number, bd: Bounds): View {
  const span = (v.hi - v.lo) / factor;
  const f = v.hi > v.lo ? (anchor - v.lo) / (v.hi - v.lo) : 0.5;
  return clampView({lo: anchor - f * span, hi: anchor - f * span + span}, bd);
}

/** Window of `span` km centred on `km`. */
export function centreOn(km: number, span: number, bd: Bounds): View {
  return clampView({lo: km - span / 2, hi: km + span / 2}, bd);
}

export const panBy = (v: View, dkm: number, bd: Bounds): View => clampView({lo: v.lo + dkm, hi: v.hi + dkm}, bd);

/** km under a 0..1 horizontal fraction of the lane, and back. */
export const kmAt = (v: View, frac: number): number => r3(v.lo + Math.max(0, Math.min(1, frac)) * (v.hi - v.lo));
export const fracOf = (v: View, km: number): number => (v.hi > v.lo ? (km - v.lo) / (v.hi - v.lo) : 0);

/** Ruler step: at most ~8 labels in the window. */
export function tickStep(span: number): number {
  return [0.1, 0.2, 0.5, 1, 2, 5, 10, 20].find(s => span / s <= 8) ?? 20;
}

export function ticks(v: View): number[] {
  const s = tickStep(v.hi - v.lo), out: number[] = [];
  for (let k = Math.ceil(v.lo / s - 1e-9) * s; k <= v.hi + 1e-9; k += s) out.push(r3(k));
  return out;
}

/** Keep the playhead visible: pan just enough when it leaves the window. */
export function follow(v: View, km: number, bd: Bounds): View {
  if (km >= v.lo && km <= v.hi) return v;
  const span = v.hi - v.lo;
  return clampView(km < v.lo ? {lo: km - span * 0.1, hi: km - span * 0.1 + span} : {lo: km - span * 0.9, hi: km + span * 0.1}, bd);
}

/** Human label for the window width: "56.2 km", "3.0 km", "400 m". */
export const spanLabel = (v: View): string => (v.hi - v.lo >= 1 ? `${(v.hi - v.lo).toFixed(1)} km` : `${Math.round((v.hi - v.lo) * 1000)} m`);

/**
 * Snap a dragged playhead to the nearest target (finding edges, structures) when it is within `tolKm`,
 * so it lands exactly on a chainage instead of a pixel's worth beside it. Returns the km unchanged otherwise.
 */
export function snapKm(km: number, targets: readonly number[], tolKm: number): number {
  let best = km, d = tolKm;
  for (const t of targets) {
    const e = Math.abs(t - km);
    if (e <= d) { d = e; best = t; }
  }
  return r3(best);
}

/** Overview drag: move the window so the point grabbed at `grabFrac` (0..1 inside the window) follows the pointer km. */
export function dragWindow(v: View, pointerKm: number, grabFrac: number, bd: Bounds): View {
  const span = v.hi - v.lo;
  return clampView({lo: pointerKm - grabFrac * span, hi: pointerKm - grabFrac * span + span}, bd);
}
