// Spec 14 G4: BOQ cost check routes for the Evaluation Centre BOQ tab. Thin glue over the sidecar tools:
// GET /boq reads dpr_boq_findings + dpr_boq_items; POST /boq-run re-runs dpr_boq_check (engine 1 Python Decimal +
// engine 2 DSH office-kit LibreOffice recalc). No numbers are made here.
// Owner 13 Dec 2026: the workbook is a registered project document (catalog: doc_type cost_estimate, format xlsx, keyed on
// sha256). The sidecar reads it through that entry; HYPERION_BOQ_WORKBOOK (for HYPERION_BOQ_PROJECT, default
// HYPERION_PROJECT) is registered at start-up and on project load (registerBoqWorkbook) and is the fallback path.
// G2: GET /boq-cell?ref='Sheet'!G12 describes the office-kit picture of the cited cell's range (box of the cell in image
// pixels); GET /boq-cell.png?ref=... returns that picture.

/** dpr_boq_check runs engine 2 (WASM recalculation), so it gets a longer timeout than read-only tools. */
export const BOQ_RUN_TIMEOUT_MS = 600_000;
/** Two office-kit renders (range + cited cell) on a cold cache. */
export const BOQ_CELL_TIMEOUT_MS = 300_000;

/**
 * Handles /boq and /boq-run. Returns null for any other route.
 * @param {string} method HTTP method
 * @param {string} url request path below /api/dpr
 * @param {string} project HYPERION_PROJECT
 * @param {(name: string, args: object, timeout?: number) => Promise<any>} run sidecar tool runner
 * @param {Record<string, string | undefined>} env process environment (HYPERION_BOQ_WORKBOOK)
 * @returns {Promise<[number, object, string?]> | null} status and JSON body (a third element `image/png` means body.file
 *   is the picture to stream), or null when the route is not a BOQ route
 */
/**
 * The configured workbook path for this project, or '' when none is configured or it belongs to another project.
 * @param {string} project project id
 * @param {Record<string, string | undefined>} env process environment
 * @returns {string} workbook path or ''
 */
export function configuredWorkbook(project, env = process.env) {
  const path = (env.HYPERION_BOQ_WORKBOOK || '').trim();
  const owner = (env.HYPERION_BOQ_PROJECT || env.HYPERION_PROJECT || '').trim();
  return path && project && (!owner || owner === project) ? path : '';
}

/**
 * Registers the configured BOQ workbook as a project document (dpr_boq_register, idempotent on the file hash).
 * Called when the API starts and before every catalog read, so a server restart, a DB restore or a re-ingest
 * always ends with the workbook in the catalog. Resolves null when no workbook is configured for the project.
 * @param {string} project project id
 * @param {(name: string, args: object, timeout?: number) => Promise<any>} run sidecar tool runner
 * @param {Record<string, string | undefined>} env process environment
 * @returns {Promise<any>} the tool envelope or null
 */
export async function registerBoqWorkbook(project, run, env = process.env) {
  const path = configuredWorkbook(project, env);
  if (!path) return null;
  const r = await run('dpr_boq_register', {project, path});
  if (!r?.ok) console.log(`[boq] cost workbook not registered for ${project}: ${String(r?.error ?? 'sidecar failed').slice(0, 200)}`);
  return r;
}

const noWorkbook = r => /no cost workbook/i.test(String(r?.error ?? ''));

export function handleBoq(method, url, project, run, env = process.env) {
  const [path, qs = ''] = String(url || '').split('?');
  if (!['/boq', '/boq-run', '/boq-cell', '/boq-cell.png'].includes(path)) return null;
  return (async () => {
    if (!project) return [404, {ok: false, error: 'HYPERION_PROJECT not set'}];
    if (path === '/boq') {
      if (method !== 'GET') return [405, {ok: false, error: 'GET only'}];
      const [f, i] = await Promise.all([run('dpr_boq_findings', {project}), run('dpr_boq_items', {project, limit: 500})]);
      return [f.ok && i.ok ? 200 : 502, {ok: f.ok && i.ok, findings: f.result ?? f, items: i.result ?? i}];
    }
    // The sidecar reads the project's cost document from the catalog; the configured path is only the fallback.
    const workbook = configuredWorkbook(project, env);
    const at = workbook ? {project, path: workbook} : {project};
    if (path === '/boq-cell' || path === '/boq-cell.png') {
      if (method !== 'GET') return [405, {ok: false, error: 'GET only'}];
      const ref = new URLSearchParams(qs).get('ref') || '';
      if (!ref || ref.length > 200) return [400, {ok: false, error: 'ref required'}];
      const r = await run('dpr_boq_cell', {...at, ref}, BOQ_CELL_TIMEOUT_MS);
      if (!r.ok) return [noWorkbook(r) ? 409 : 502, {ok: false, error: r.error ?? 'cell render failed'}];
      const {png, ...cell} = r.result;
      if (path === '/boq-cell.png') return [200, {ok: true, file: png}, 'image/png'];
      return [200, {ok: true, ...cell, image: cellImageUrl(ref)}];
    }
    if (method !== 'POST') return [405, {ok: false, error: 'POST only'}];
    const r = await run('dpr_boq_check', at, BOQ_RUN_TIMEOUT_MS);
    return [r.ok ? 200 : noWorkbook(r) ? 409 : 502, r.ok ? {ok: true, run_at: r.result?.run_at ?? null, engine2: r.result?.engine2 ?? null} : {ok: false, error: r.error ?? 'BOQ check failed'}];
  })();
}

/** Picture URL for a cited cell (served by GET /api/dpr/boq-cell.png). */
export const cellImageUrl = ref => `/api/dpr/boq-cell.png?ref=${encodeURIComponent(ref)}`;
