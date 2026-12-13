/**
 * Spec 14 G4: view model for the Evaluation Centre BOQ tab. Every number shown comes from the sidecar snapshot
 * (GET /api/dpr/boq = dpr_boq_findings + dpr_boq_items); this module only selects, groups and labels it.
 * Engine 1 = Python Decimal (boq.py), engine 2 = DSH office-kit LibreOffice recalculation of the checks workbook.
 */

export type BoqState = 'Passed' | 'Failed' | 'Review required' | string;
export type BoqInput = {ref: string; value: string | number};
export type BoqCheck = {check: string; state: BoqState; message: string; formula: string; inputs: BoqInput[];
  computed: Record<string, unknown> | null; severity: string | null};
export type BoqEngine2 = {engine?: string; numbers_compared?: number; mismatch_count?: number; agree: boolean | null; error?: string | null};
export type BoqWorkbook = {path: string; sha256: string; sheets: number; abs_sheets: string[]};
export type BoqItem = {sheet: string; row: number; sr?: string; description: string; unit: string; qty: string; rate: string; amount: string;
  qty_ref: string; rate_ref: string; amount_ref: string; amount_formula?: string; ref_error?: boolean; kind: string; state: BoqState;
  recomputed: string | null; message: string};
export type BoqTcsRow = {row: number; from_m: string; to_m: string; length: string; tcs_id: string; ref: string};
export type BoqRecapLine = {row: number; label: string; ref: string; formula: string; value: string; old: string; diff_formula: string};
export type BoqSheetTotal = {sheet: string; state: BoqState; items: number; sum_items: string; total_ref: string; total: string; delta: string};
export type BoqFindings = {project: string; workbook: BoqWorkbook | null; run_at?: string; engine2?: BoqEngine2 | null; checks: BoqCheck[]; note?: string};
export type BoqItems = {project: string; count: number; items: BoqItem[]; sheet_totals: BoqSheetTotal[];
  recap: {sheet: string; lines: BoqRecapLine[]} | null; tcs: BoqTcsRow[]};
export type BoqData = {findings: BoqFindings; items: BoqItems};

export const BOQ_SECTIONS = ['lengths', 'items', 'recap'] as const;
export type BoqSection = (typeof BOQ_SECTIONS)[number];
export const SECTION_LABEL: Record<BoqSection, string> = {lengths: 'Lengths', items: 'Items', recap: 'RECAP'};
export const isSection = (s: string | undefined): s is BoqSection => !!s && (BOQ_SECTIONS as readonly string[]).includes(s);

/** `'Abs-Toll'!G12` or `TCS!B7` -> {sheet, cell}; anything else (a fact code, a sheet name) -> null. */
export function parseRef(ref: string): {sheet: string; cell: string} | null {
  const m = /^(?:'((?:[^']|'')+)'|([A-Za-z0-9_.\- ()]+))!(\$?[A-Z]{1,3}\$?\d+(?::\$?[A-Z]{1,3}\$?\d+)?)$/.exec(ref.trim());
  return m ? {sheet: (m[1] ?? m[2]).replace(/''/g, "'"), cell: m[3].replace(/\$/g, '')} : null;
}

/** Chip text for a cited cell: `Abs-Toll!G12`. */
export const refLabel = (ref: string) => { const p = parseRef(ref); return p ? `${p.sheet}!${p.cell}` : ref; };

/** Indian digit grouping for a numeric string from the tool; the digits themselves are never changed. */
export function groupDigits(v: string | number | null | undefined): string {
  if (v === null || v === undefined || v === '' || v === 'None') return '—';
  const s = String(v);
  const m = /^(-?)(\d+)(\.\d+)?$/.exec(s);
  if (!m) return s;
  const [, sign, int, frac = ''] = m;
  const last3 = int.slice(-3);
  const rest = int.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  return `${sign}${rest ? `${rest},${last3}` : last3}${frac}`;
}

/** R2 (owner 13 Dec 2026): status of a BOQ-A* / BOQ-L1 result when the second check (LibreOffice) did not run. */
export const PROVISIONAL = 'Second check not run — provisional';

/** Technical detail of the two calculators, shown as the proof line's tooltip. */
export const ENGINES_TITLE = 'Python Decimal + LibreOffice recalculation (DSH office-kit)';

/**
 * Header proof line (item 4, owner 13 Dec 2026), e.g. "Totals verified twice: 155 of 155 match"; the engine names live in
 * `title`. Counts come from the tool (numbers_compared, mismatch_count); only their difference is taken here.
 */
export function engineProof(e: BoqEngine2 | null | undefined): {ok: boolean | null; text: string; title: string} {
  if (!e || e.agree === null || e.agree === undefined) {
    return {ok: null, text: PROVISIONAL, title: `${ENGINES_TITLE}: the LibreOffice recalculation did not run${e?.error ? ` (${e.error.slice(0, 80)})` : ''}, so Passed / Failed are not final`};
  }
  const n = e.numbers_compared ?? 0;
  const bad = e.mismatch_count ?? 0;
  return {ok: e.agree, text: `Totals verified twice: ${n - bad} of ${n} match`, title: `${ENGINES_TITLE}: ${n - bad}/${n} numbers agree`};
}

const byId = (checks: BoqCheck[], id: string) => checks.find(c => c.check === id);

export type BoqTile = {id: 'length' | 'arithmetic' | 'recap' | 'open'; label: string; value: string; state: BoqState; section: BoqSection};

/** The four header tiles (spec 14 §8): Length, Arithmetic, RECAP total, Open observations. */
export function boqTiles(f: BoqFindings): BoqTile[] {
  const l1 = byId(f.checks, 'BOQ-L1');
  const a1 = byId(f.checks, 'BOQ-A1');
  const a4 = byId(f.checks, 'BOQ-A4');
  const c = (k: string, from?: BoqCheck) => (from?.computed?.[k] ?? null) as string | number | null;
  const evaluated = Number(c('evaluated', a1) ?? 0);
  const failedRefs = a1?.computed?.failed;
  const failed = Array.isArray(failedRefs) ? failedRefs.length : 0;
  const open = f.checks.filter(x => x.state !== 'Passed').length;
  return [
    {id: 'length', label: 'Length', value: l1 ? `${groupDigits(c('sum_m', l1))} / ${groupDigits(c('design_m', l1))} m` : '—', state: l1?.state ?? 'Not run', section: 'lengths'},
    {id: 'arithmetic', label: 'Arithmetic', value: a1 ? `${evaluated - failed}/${evaluated} items` : '—', state: a1?.state ?? 'Not run', section: 'items'},
    // RECAP: Total Civil Cost as the tool read it (first input of BOQ-A4), state = Σ sub-estimates check.
    {id: 'recap', label: 'RECAP total', value: a4?.inputs[0] ? `₹${groupDigits(a4.inputs[0].value)}` : '—', state: a4?.state ?? 'Not run', section: 'recap'},
    {id: 'open', label: 'Open observations', value: String(open), state: open ? 'Review required' : 'Passed', section: 'lengths'},
  ];
}

/** Checks that belong to a section (L* to Lengths, A1/A2 to Items, A3..A7 to RECAP). */
export function sectionChecks(checks: BoqCheck[], s: BoqSection): BoqCheck[] {
  const want = s === 'lengths' ? /^BOQ-L/ : s === 'items' ? /^BOQ-A[12]$/ : /^BOQ-A[3-9]$/;
  return checks.filter(c => want.test(c.check));
}

/** Items in a sheet (or all) and of a state (or all), priced items only (LS / text rows stay in the tool output). */
export function filterItems(items: BoqItem[], sheet?: string, state?: string): BoqItem[] {
  return items.filter(i => (!sheet || i.sheet === sheet) && (!state || i.state === state));
}

/** Sheets that have items, in workbook order, with their failed count. */
export function itemSheets(d: BoqItems, order: string[]): {sheet: string; n: number; failed: number}[] {
  const names = order.filter(s => d.items.some(i => i.sheet === s));
  return names.map(s => ({sheet: s, n: d.items.filter(i => i.sheet === s).length, failed: d.items.filter(i => i.sheet === s && i.state === 'Failed').length}));
}

/** Gap/overlap bands for the chainage strip, from BOQ-L3's computed gaps (metres as given by the tool). */
export function lengthBands(checks: BoqCheck[]): {from_m: string; to_m: string; length_m: string}[] {
  const g = byId(checks, 'BOQ-L3')?.computed?.gaps;
  return Array.isArray(g) ? (g as {from_m: string; to_m: string; length_m: string}[]) : [];
}

/** Strip extent [start, end] in metres from BOQ-L3's project extent input ("116670–172900"). */
export function stripExtent(checks: BoqCheck[]): [number, number] | null {
  const v = byId(checks, 'BOQ-L3')?.inputs.find(i => i.ref.startsWith('project.chainage'))?.value;
  const m = /^(\d+(?:\.\d+)?)\s*[–-]\s*(\d+(?:\.\d+)?)$/.exec(String(v ?? ''));
  return m ? [Number(m[1]), Number(m[2])] : null;
}

/** Percent position of a chainage on the strip, for layout only (never shown as a number). */
export const pct = (m: number | string, [a, b]: [number, number]) => Math.max(0, Math.min(100, ((Number(m) - a) / (b - a)) * 100));

/** Chainage label from metres: 136100 -> "136+100". */
export function chainage(m: string | number): string {
  const n = Math.round(Number(m));
  if (!Number.isFinite(n)) return String(m);
  return `${Math.floor(n / 1000)}+${String(n % 1000).padStart(3, '0')}`;
}

/** RECAP flags by cell, from BOQ-A6 (Diff form) and BOQ-A7 (typed constants, ROUNDUP digits). */
export function recapFlags(checks: BoqCheck[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const add = (ref: string, flag: string) => out.set(ref, [...(out.get(ref) ?? []), flag]);
  const a6 = byId(checks, 'BOQ-A6')?.computed?.cells;
  if (Array.isArray(a6)) for (const c of a6 as {ref: string}[]) add(c.ref, 'Diff not C−F');
  const a7 = byId(checks, 'BOQ-A7')?.computed?.flags;
  if (Array.isArray(a7)) for (const c of a7 as {ref: string; flag: string}[]) add(c.ref, c.flag.replace(/\s*\(.*$/, ''));
  return out;
}

/** RECAP rows to show: lines with a value (header rows dropped), with the Diff cell ref in column G. */
export function recapRows(r: BoqItems['recap']): (BoqRecapLine & {diff_ref: string})[] {
  if (!r) return [];
  return r.lines.filter(l => l.value !== 'None' && l.value !== null).map(l => ({...l, diff_ref: l.ref.replace(/![A-Z]+(\d+)$/, '!G$1')}));
}

/** The part of fetch these calls use (tests pass a fake). */
export type Fetcher = (url: string, init?: RequestInit) => Promise<Pick<Response, 'ok' | 'status' | 'json'>>;

const H = {'content-type': 'application/json', 'x-saarthi-client': 'workbench'};

/** GET /api/dpr/boq. Null when the bridge or the snapshot is unavailable. */
export async function loadBoq(fetcher: Fetcher = fetch): Promise<BoqData | {error: string}> {
  try {
    const r = await fetcher('/api/dpr/boq');
    const j = await r.json();
    if (!r.ok || !j?.ok) return {error: String(j?.error ?? j?.findings?.error ?? `HTTP ${r.status}`)};
    return {findings: j.findings, items: j.items};
  } catch (e) { return {error: String((e as Error)?.message ?? e)}; }
}

/** POST /api/dpr/boq-run: re-run every BOQ check (engine 1 + engine 2) on the configured workbook. */
export async function rerunBoq(fetcher: Fetcher = fetch): Promise<{ok: boolean; error?: string}> {
  try {
    const r = await fetcher('/api/dpr/boq-run', {method: 'POST', headers: H, body: '{}'});
    const j = await r.json();
    return r.ok && j?.ok ? {ok: true} : {ok: false, error: String(j?.error ?? `HTTP ${r.status}`)};
  } catch (e) { return {ok: false, error: String((e as Error)?.message ?? e)}; }
}

/** G2: office-kit picture of a cited cell's range, with the cell's box in image pixels (GET /api/dpr/boq-cell). */
export type BoqCell = {ref: string; sheet: string; range: string; cited: string; width: number; height: number;
  outline: {x: number; y: number; width: number; height: number}; engine: string; image: string};

/** Picture URL for a cited cell (the bridge renders it with DSH office-kit). */
export const cellImageUrl = (ref: string) => `/api/dpr/boq-cell.png?ref=${encodeURIComponent(ref)}`;

/** GET /api/dpr/boq-cell?ref=... */
export async function loadCell(ref: string, fetcher: Fetcher = fetch): Promise<BoqCell | {error: string}> {
  try {
    const r = await fetcher(`/api/dpr/boq-cell?ref=${encodeURIComponent(ref)}`);
    const j = await r.json();
    return r.ok && j?.ok ? j : {error: String(j?.error ?? `HTTP ${r.status}`)};
  } catch (e) { return {error: String((e as Error)?.message ?? e)}; }
}

/** The cited cell's box as percentages of the picture, so it stays on the cell at any display width. */
export function outlineBox(c: Pick<BoqCell, 'outline' | 'width' | 'height'>): {left: string; top: string; width: string; height: string} {
  const p = (v: number, of: number) => `${Math.max(0, Math.min(100, (v / of) * 100)).toFixed(3)}%`;
  return {left: p(c.outline.x, c.width), top: p(c.outline.y, c.height), width: p(c.outline.width, c.width), height: p(c.outline.height, c.height)};
}
