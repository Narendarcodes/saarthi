/**
 * Live engine data (owner 6 Dec 11:06 IST: everything real, nothing hard-coded).
 * Findings come from the engine through the dev bridge (GET /api/dpr/snapshot runs export-workbench on demand).
 * When the engine is not running, the last export written by the engine (public/data/hyperion-workbench.json)
 * is used and the screens say so. The catalogue (standards, rules, documents, runs, models) is live only.
 */
import {parseSnapshot, SNAPSHOT_URL, type Snapshot} from './lineage';
import {dprUrl, projectFromHash} from './api';

export type DataSource = 'live' | 'export' | 'none';

const getJson = (url: string) => fetch(url, {cache: 'no-store'}).then(r => (r.ok ? r.json() : null)).catch(() => null);

// T8.5: cached per project, so moving between projects in one tab never shows the previous project's data.
const snaps = new Map<string, Promise<{snapshot: Snapshot | null; source: DataSource}>>();
export function loadSnapshot(): Promise<{snapshot: Snapshot | null; source: DataSource}> {
  const project = projectFromHash();
  const key = project ?? '';
  if (!snaps.has(key)) snaps.set(key, getJson(dprUrl('/snapshot', project)).then(async j => {
    const live = parseSnapshot(j);
    if (live) return {snapshot: live, source: 'live' as const};
    // The static export is one project's; never show it under another project's route.
    const exp = parseSnapshot(await getJson(SNAPSHOT_URL));
    const mine = exp && (!project || exp.project === project) ? exp : null;
    return {snapshot: mine, source: mine ? ('export' as const) : ('none' as const)};
  }));
  return snaps.get(key)!;
}

export type CatalogStandard = {standard_id: string; title: string; issuer: string; edition: string; status: string; page_count: number;
  revision_sha256: string; clauses: number; chunks: number; clauses_verified: number; rules: number};
export type CatalogRule = {id: string; version: string; module: string; title: string; approval_status: string; internal_consistency: boolean;
  standard_id: string | null; edition: string | null; clause_no: string | null; last_state: string | null; runs: number;
  /** The rule card's severity_on_fail (e.g. "Major (the Schedule is the contract scope)"); absent from older engines. */
  severity_on_fail?: string | null};
export type CatalogDocument = {id: string; filename: string; doc_type: string; revision_label: string; sha256: string; bytes: number;
  page_count: number; processing_status: string; registered_at: string | null; format?: string; pages_classified: number; pages_text: number; facts: number; chunks: number};
export type CatalogRun = {engine: string; mode: string; vram_check: string; status: string; n: number};
export type Catalog = {project: string; standards: CatalogStandard[]; rules: CatalogRule[]; documents: CatalogDocument[];
  extraction: {runs: CatalogRun[]; live_runs: number}; embedding_models: {id: string; name: string; revision: string; dims: number; is_mock: boolean}[]};
export type Health = {ok: boolean; project: string | null; edition: string; llm: string | null; llm_local?: boolean | null; llm_ok?: boolean | null; llm_reason?: string | null; reviewer: string; review: boolean; embed?: string | null};

const cats = new Map<string, Promise<Catalog | null>>();
export function loadCatalog(): Promise<Catalog | null> {
  const project = projectFromHash();
  const key = project ?? '';
  if (!cats.has(key)) cats.set(key, getJson(dprUrl('/catalog', project)).then(j => (j?.ok && j.result && Array.isArray(j.result.documents) ? (j.result as Catalog) : null)));
  return cats.get(key)!;
}

let health: Promise<Health | null> | null = null;
export function loadHealth(): Promise<Health | null> {
  health ??= getJson('/api/dpr/health').then(j => (j?.ok ? (j as Health) : null));
  return health;
}
