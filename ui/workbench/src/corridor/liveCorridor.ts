/**
 * Real corridor data (schema hyperion.corridor.v1) written by scripts/extract_corridor.py from the
 * project's Schedule B into public/data/corridor.json (git-ignored: NHAI data never goes to git).
 * Pure functions only, Node-testable.
 */
export type LiveSegment = {from: number; to: number; label: string; page: number};
export type LivePoint = {track: 'structures' | 'junctions'; km: number; label: string; page: number};
export type LiveCheck = {id: string; state: 'FAIL' | 'REVIEW' | 'PASS'; severity: 'warning' | 'info' | 'error'; title: string; message: string;
  km_from: number; km_to: number; sources: {doc: string; page: number}[]};
export type LiveCorridor = {schema: 'hyperion.corridor.v1'; project: string; doc: string; doc_sha256: string;
  /** Sidecar revision id of the Schedule B PDF (extract_corridor.py --doc-id); lets chips open the viewer. */
  doc_id?: string | null; start_km: number; end_km: number;
  tracks: {id: string; label: string; doc: string; segments: LiveSegment[]}[]; points: LivePoint[]; checks: LiveCheck[];
  counts: Record<string, number>};

export const CORRIDOR_URL = '/data/corridor.json';

export function parseCorridor(raw: unknown): LiveCorridor | null {
  const c = raw as Partial<LiveCorridor> | null;
  if (!c || c.schema !== 'hyperion.corridor.v1' || typeof c.start_km !== 'number' || typeof c.end_km !== 'number' || !Array.isArray(c.tracks)) return null;
  return c as LiveCorridor;
}

export const segAt = (segs: LiveSegment[], km: number) => segs.find(s => km >= s.from && km < s.to) ?? segs.find(s => s.to === km);

/** Points within `tol` km of the cursor, nearest first. */
export function near(points: LivePoint[], track: LivePoint['track'], km: number, tol = 0.15): LivePoint[] {
  return points.filter(p => p.track === track && Math.abs(p.km - km) <= tol).sort((a, b) => Math.abs(a.km - km) - Math.abs(b.km - km));
}

export const checksAt = (checks: LiveCheck[], km: number) => checks.filter(c => c.km_to > c.km_from && km >= c.km_from && km <= c.km_to && c.id !== 'TCS-C5');

/** TCS family for colour: "TCS-13B" -> "13". */
export const tcsFamily = (label: string) => (label.match(/TCS-(\d+)/)?.[1] ?? '?');

export function fmtKm(km: number): string {
  const w = Math.floor(km + 1e-9);
  return `${w}+${String(Math.round((km - w) * 1000)).padStart(3, '0')}`;
}
