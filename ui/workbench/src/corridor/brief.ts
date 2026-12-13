/**
 * W8 Corridor brief (wireframes/doc.md W8): pure functions only, Node-testable.
 * Places engine findings (hyperion-workbench.json) on the NH-753B chainage strip drawn from corridor.json.
 * A finding is placed ONLY where its own evidence states a chainage:
 *   - range: an evidence value that is a cited table row with "from"/"to" chainages (xdoc.tcs_ref_row), or
 *   - point: an evidence value that states "Ch. <km>+<m>" in the source text.
 * Nothing is inferred or invented: a finding with no chainage in its evidence is listed as "not tied to a chainage".
 */
import type {Snapshot, SnapshotEvidence, SnapshotFinding} from '../data/lineage.ts';
import {toSource} from '../data/lineage.ts';
import type {EvidenceSource} from '../evidence/source.ts';
import type {LiveCorridor, LivePoint, LiveSegment} from './liveCorridor.ts';

export type Basis = {kind: 'range' | 'point'; evidence: SnapshotEvidence; text: string};
export type Placed = {finding: SnapshotFinding; from: number; to: number; basis: Basis};
export type Placement = {placed: Placed[]; unplaced: SnapshotFinding[]};

const KM_RE = /^(\d{1,3})\+(\d{3})$/;
const CH_RE = /\bCh\.?\s*(\d{1,3}\+\d{3})\b/i;

/** "148+250" -> 148.25; anything else -> null. */
export function parseKm(s: unknown): number | null {
  if (typeof s !== 'string') return null;
  const m = s.trim().match(KM_RE);
  return m ? Math.round((Number(m[1]) + Number(m[2]) / 1000) * 1000) / 1000 : null;
}

function json(raw: string | null): Record<string, unknown> | null {
  if (!raw || raw[0] !== '{') return null;
  try {
    const v = JSON.parse(raw);
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** The chainage a finding's own evidence states, or null. Cited-row ranges win over a stated point. */
export function chainageOf(f: SnapshotFinding): {from: number; to: number; basis: Basis} | null {
  for (const e of f.evidence) {
    if (!e.label.startsWith('xdoc.tcs_ref_row')) continue;
    const j = json(e.raw_value);
    const a = parseKm(j?.from), b = parseKm(j?.to);
    if (a !== null && b !== null && b >= a) {
      const what = [j?.table, j?.label ? `row ${j.label}` : null].filter(Boolean).join(' ');
      return {from: a, to: b, basis: {kind: 'range', evidence: e, text: `${what || 'cited row'} gives ${j!.from} to ${j!.to}`}};
    }
  }
  for (const e of f.evidence) {
    const m = (e.raw_value ?? '').match(CH_RE);
    const k = m ? parseKm(m[1]) : null;
    if (k !== null) return {from: k, to: k, basis: {kind: 'point', evidence: e, text: `${shortDoc(e.document)} states Ch. ${m![1]}`}};
  }
  return null;
}

export function placeFindings(s: Snapshot | null): Placement {
  const placed: Placed[] = [], unplaced: SnapshotFinding[] = [];
  for (const f of s?.findings ?? []) {
    const c = chainageOf(f);
    if (c) placed.push({finding: f, ...c});
    else unplaced.push(f);
  }
  placed.sort((a, b) => a.from - b.from || a.to - b.to);
  return {placed, unplaced};
}

/** Findings whose band contains the chainage (points within tol km). */
export function findingsAt(placed: Placed[], km: number, tol = 0.05): Placed[] {
  return placed.filter(p => (p.from === p.to ? Math.abs(p.from - km) <= tol : km >= p.from - 1e-9 && km <= p.to + 1e-9));
}

/** Status shown as icon + word; the word is the engine state, "Inconclusive" read as needing review. */
export function statusWord(state: string): {kind: 'fail' | 'pass' | 'review' | 'unknown'; word: string} {
  const s = state.toUpperCase();
  if (s.startsWith('FAIL')) return {kind: 'fail', word: 'Failed'};
  if (s.startsWith('PASS')) return {kind: 'pass', word: 'Passed'};
  if (s.startsWith('INCONCLUSIVE')) return {kind: 'review', word: 'Inconclusive'};
  if (s.includes('REVIEW')) return {kind: 'review', word: 'Needs review'};
  return {kind: 'unknown', word: state || 'Not evaluated'};
}

export function tally(placed: Placed[]): {fail: number; review: number; pass: number} {
  const t = {fail: 0, review: 0, pass: 0};
  for (const p of placed) {
    const k = statusWord(p.finding.state).kind;
    if (k === 'fail') t.fail++;
    else if (k === 'pass') t.pass++;
    else t.review++;
  }
  return t;
}

/** Short name: drops .pdf, a leading highway number and a bracketed one, for any NH (was typed for NH-753B before the 13 Dec 2026 audit). */
export const shortDoc = (d: string) => shortOf(d.replace(/\.pdf$/i, ''));
const shortOf = (b: string) => b.replace(/^NH[\s-]*\d+[A-Z]?\s*-?\s*/i, '').replace(/\s*\(NH[\s-]*\d+[A-Z]?\)/i, '').trim() || b;

/**
 * Sidecar revision id for chips drawn from corridor.json. corridor.json carries the id it was extracted with;
 * when the snapshot has the same document at the same SHA-256 with a different id (a re-registered DB), the
 * snapshot's id is the live one. Never matched on name alone.
 */
export function corridorDocId(c: LiveCorridor, s: Snapshot | null): {docId: string | null; stale: boolean} {
  const ev = s?.findings.flatMap(f => f.evidence).find(e => e.document === c.doc);
  if (!ev) return {docId: c.doc_id ?? null, stale: false};
  if (ev.revision_sha256 && ev.revision_sha256 === c.doc_sha256) return {docId: ev.doc_id ?? c.doc_id ?? null, stale: false};
  return {docId: c.doc_id ?? null, stale: !!ev.doc_id && ev.doc_id !== c.doc_id};
}

export type AtRow = {what: string; says: string; sources: EvidenceSource[]; placeholder?: boolean};

/** "At Km X, what each document says" (W8 item 4): one row per document track plus one per finding here. */
export function whatDocsSay(c: LiveCorridor | null, placed: Placed[], km: number, docId: string | null): {rows: AtRow[]; here: Placed[]} {
  const rows: AtRow[] = [];
  if (!c) {
    rows.push({what: 'Schedule B', says: 'No corridor data loaded.', sources: [], placeholder: true});
  } else {
    const src = (page: number, cell?: string): EvidenceSource => ({doc: shortDoc(c.doc), page, cell, docId});
    const seg = (id: string) => c.tracks.find(t => t.id === id)?.segments ?? [];
    const at = (segs: LiveSegment[]) => segs.find(s => km >= s.from && km < s.to) ?? segs.find(s => s.to === km);
    const tcs = at(seg('tcs')), pav = at(seg('pavement'));
    rows.push({what: 'Cross-section (TCS)', says: tcs ? `${tcs.label}, ${fmt(tcs.from)} to ${fmt(tcs.to)}` : 'No TCS row covers this chainage', sources: tcs ? [src(tcs.page, 'TCS')] : []});
    rows.push({what: 'Pavement reconstruction', says: pav ? `${pav.label}, ${fmt(pav.from)} to ${fmt(pav.to)}` : 'Not in the reconstruction list', sources: pav ? [src(pav.page, '5.4')] : []});
    const near = (t: LivePoint['track']) => c.points.filter(p => p.track === t && Math.abs(p.km - km) <= 0.15).sort((a, b) => Math.abs(a.km - km) - Math.abs(b.km - km));
    const st = near('structures'), ju = near('junctions');
    rows.push({what: 'Structures within 150 m', says: st.length ? st.slice(0, 3).map(p => `${p.label} at ${fmt(p.km)}`).join('; ') : 'None', sources: st.slice(0, 3).map(p => src(p.page))});
    rows.push({what: 'Junctions within 150 m', says: ju.length ? ju.slice(0, 2).map(p => `${p.label} at ${fmt(p.km)}`).join('; ') : 'None', sources: ju.slice(0, 2).map(p => src(p.page))});
  }
  const here = findingsAt(placed, km);
  return {rows, here};
}

/** Evidence chips for a finding: every value with its page (opens the PDF page when the doc id is known). */
export const chipsFor = (f: SnapshotFinding): EvidenceSource[] => (f.lineage_problem ? [] : f.evidence.map(e => ({...toSource(e), doc: shortDoc(e.document), cell: readable(e)})));

/** A chip's value in words: structured (JSON) facts become "row 2: 120+280 to 121+880, TCS-7A", never raw JSON. */
export function readable(e: SnapshotEvidence): string {
  const j = json(e.raw_value);
  const name = e.label.replace(/^(xdoc|tcs)\.[a-z_]+\s*/i, '').trim();
  if (!j) {
    const v = [e.raw_value, e.unit].filter(Boolean).join(' ');
    return v ? `${e.label} = ${v}` : e.label;
  }
  const row = j.sr ? `TCS row ${j.sr}` : j.label ? `row ${j.label}` : name || e.label;
  if (typeof j.from === 'string' && typeof j.to === 'string') return `${row}: ${j.from} to ${j.to}${j.tcs_id ? `, ${j.tcs_id}` : ''}`;
  if (j.type !== undefined && j.count !== undefined) return `${j.type} = ${j.count}${name ? ` (${name})` : ''}`;
  if (j.count !== undefined) return `${name || e.label} = ${j.count}`;
  return name || e.label;
}

/** Default cursor: the first failed finding on the corridor, else the corridor midpoint. */
export function defaultKm(c: LiveCorridor | null, placed: Placed[]): number {
  const first = placed.find(p => statusWord(p.finding.state).kind === 'fail') ?? placed[0];
  if (first) return first.from;
  return c ? Math.round(((c.start_km + c.end_km) / 2) * 1000) / 1000 : 0;
}

/** Extent: corridor.json's, else the placed findings' (labelled as such by the screen). */
export function extent(c: LiveCorridor | null, placed: Placed[]): {a: number; b: number; fromCorridor: boolean} | null {
  if (c) return {a: c.start_km, b: c.end_km, fromCorridor: true};
  if (!placed.length) return null;
  return {a: Math.min(...placed.map(p => p.from)), b: Math.max(...placed.map(p => p.to)), fromCorridor: false};
}

/** Lane packing so overlapping bands never hide each other: returns a row index per placed finding. */
export function packRows(placed: Placed[], minWidthKm = 0): number[] {
  const ends: number[] = [];
  return placed.map(p => {
    const to = Math.max(p.to, p.from + minWidthKm);
    let r = ends.findIndex(e => e <= p.from);
    if (r < 0) { r = ends.length; ends.push(to); } else ends[r] = to;
    return r;
  });
}

export function fmt(km: number): string {
  const w = Math.floor(km + 1e-9);
  return `${w}+${String(Math.round((km - w) * 1000)).padStart(3, '0')}`;
}
