// Spec 14 G4: BOQ cost check routes for the Evaluation Centre BOQ tab. Thin glue over the sidecar tools:
// GET /boq reads dpr_boq_findings + dpr_boq_items; POST /boq-run re-runs dpr_boq_check (engine 1 Python Decimal +
// engine 2 DSH office-kit LibreOffice recalc) on the workbook named by HYPERION_BOQ_WORKBOOK. No numbers are made here.

/** dpr_boq_check runs engine 2 (WASM recalculation), so it gets a longer timeout than read-only tools. */
export const BOQ_RUN_TIMEOUT_MS = 600_000;

/**
 * Handles /boq and /boq-run. Returns null for any other route.
 * @param {string} method HTTP method
 * @param {string} url request path below /api/dpr
 * @param {string} project HYPERION_PROJECT
 * @param {(name: string, args: object, timeout?: number) => Promise<any>} run sidecar tool runner
 * @param {Record<string, string | undefined>} env process environment (HYPERION_BOQ_WORKBOOK)
 * @returns {Promise<[number, object]> | null} status and JSON body, or null when the route is not a BOQ route
 */
export function handleBoq(method, url, project, run, env = process.env) {
  const path = String(url || '').split('?')[0];
  if (path !== '/boq' && path !== '/boq-run') return null;
  return (async () => {
    if (!project) return [404, {ok: false, error: 'HYPERION_PROJECT not set'}];
    if (path === '/boq') {
      if (method !== 'GET') return [405, {ok: false, error: 'GET only'}];
      const [f, i] = await Promise.all([run('dpr_boq_findings', {project}), run('dpr_boq_items', {project, limit: 500})]);
      return [f.ok && i.ok ? 200 : 502, {ok: f.ok && i.ok, findings: f.result ?? f, items: i.result ?? i}];
    }
    if (method !== 'POST') return [405, {ok: false, error: 'POST only'}];
    const workbook = (env.HYPERION_BOQ_WORKBOOK || '').trim();
    if (!workbook) return [409, {ok: false, error: 'no cost workbook configured (HYPERION_BOQ_WORKBOOK)'}];
    const r = await run('dpr_boq_check', {project, path: workbook}, BOQ_RUN_TIMEOUT_MS);
    return [r.ok ? 200 : 502, r.ok ? {ok: true, run_at: r.result?.run_at ?? null, engine2: r.result?.engine2 ?? null} : {ok: false, error: r.error ?? 'BOQ check failed'}];
  })();
}
