/**
 * Spec 02 AC2.10: Run history model. Two views of the engine's own records (sidecar dpr_activity):
 *   Activity  - friendly timeline grouped by day (IST): imports, extraction, check runs, decisions, Ask Q&A.
 *   Telemetry - one row per recorded tool run: tool, target, duration, status, model, tokens (when known).
 * Nothing is estimated here: a missing duration or token count shows as "—". Pure, Node-testable.
 */
export type ActivitySource = {doc: string; page: number | null; doc_id: string | null};
export type ActivityEvent = {at: string; kind: 'import' | 'extraction' | 'check_run' | 'decision' | 'ask'; title: string; detail: string;
  sources: ActivitySource[]; reviewer?: string; mode?: string | null; id?: string};
export type TelemetryRow = {at: string; tool: string; target: string; ms: number | null; status: string; model: string | null; tokens: number | null};
export type Activity = {project: string; events: ActivityEvent[]; telemetry: TelemetryRow[]; counts: {events: number; telemetry: number}};

export function parseActivity(raw: unknown): Activity | null {
  const r = raw as {ok?: boolean; result?: Activity} | null;
  if (!r?.ok || !r.result || !Array.isArray(r.result.events) || !Array.isArray(r.result.telemetry)) return null;
  return r.result;
}

const IST = 'Asia/Kolkata';
export const dayIST = (iso: string) => new Date(iso).toLocaleDateString('en-IN', {timeZone: IST, weekday: 'short', day: 'numeric', month: 'short', year: 'numeric'});
export const timeIST = (iso: string) => new Date(iso).toLocaleTimeString('en-IN', {timeZone: IST, hour: '2-digit', minute: '2-digit', hour12: false});

/** Events newest first, grouped by IST calendar day (order of days and of events within a day kept). */
export function groupByDay(events: ActivityEvent[]): {day: string; events: ActivityEvent[]}[] {
  const out: {day: string; events: ActivityEvent[]}[] = [];
  const sorted = [...events].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  for (const e of sorted) {
    const d = dayIST(e.at);
    const last = out[out.length - 1];
    if (last && last.day === d) last.events.push(e); else out.push({day: d, events: [e]});
  }
  return out;
}

export const KIND_LABEL: Record<ActivityEvent['kind'], string> = {import: 'Import', extraction: 'Extraction', check_run: 'Check run', decision: 'Decision', ask: 'Ask'};

export function fmtMs(ms: number | null): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return '—';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  const m = Math.floor(ms / 60_000), s = Math.round((ms % 60_000) / 1000);
  return `${m} min ${s} s`;
}

export const fmtTokens = (n: number | null) => (n === null || n === undefined ? '—' : n.toLocaleString('en-IN'));

/** Telemetry filter by tool family (ask / search / validate / extract / ingest). */
export function toolFamily(tool: string): string {
  if (tool.startsWith('ask')) return 'Ask';
  if (/_search$/.test(tool)) return 'Search';
  if (tool === 'dpr_validate') return 'Checks';
  if (tool.startsWith('extract')) return 'Extraction';
  if (tool === 'dpr_ingest') return 'Import';
  return 'Other';
}
