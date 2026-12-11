// Spec 08 T8.5: project in the path. /api/dpr/p/:project/<route> scopes a request to one project; the old
// unscoped routes keep working for one release (they read HYPERION_PROJECT) and answer with a Deprecation header.
export const PROJECT_PATH = /^\/p\/([A-Za-z0-9][A-Za-z0-9_.-]{0,59})(\/[^?#]*)(\?[^#]*)?$/;
/** Routes that read or write one project's data; only these are deprecated when called without /p/:project. */
export const SCOPED_ROUTES = new Set(['/snapshot', '/catalog', '/project-facts', '/activity', '/ask-log', '/letter-draft', '/ask', '/tool', '/kb', '/review']);

export function splitProjectPath(url) {
  const m = PROJECT_PATH.exec(String(url || ''));
  return m ? {project: m[1], rest: m[2] + (m[3] ?? '')} : null;
}

export function deprecationHeaders(url, project) {
  const path = String(url || '').split('?')[0];
  if (!SCOPED_ROUTES.has(path)) return {};
  const h = {deprecation: 'true'};
  if (project) h.link = `</api/dpr/p/${encodeURIComponent(project)}${url}>; rel="successor-version"`;
  return h;
}

/** Project ids from the registry (dpr_setup_projects), cached for ttlMs; an unknown id re-reads it once.
 *  Resolves true / false, or null when the sidecar could not answer. */
export function makeProjectCheck(list, {ttlMs = 30_000, now = Date.now} = {}) {
  let ids = new Set(), at = -Infinity;
  return async id => {
    if (ids.has(id) && now() - at < ttlMs) return true;
    const env = await list();
    if (!env?.ok || !Array.isArray(env.result?.projects)) return null;
    ids = new Set(env.result.projects.map(p => String(p.id)));
    at = now();
    return ids.has(id);
  };
}

/** Ask tools that read one project's data: the scoped project always wins over what the page sent. */
export const PROJECT_TOOLS = new Set(['dpr_findings', 'dpr_facts', 'dpr_evidence_search']);
export function scopeToolArgs(name, args, scope) {
  return scope.scoped && PROJECT_TOOLS.has(name) ? {...args, project: scope.project} : args;
}

/** GET /review?project=X under /p/:project: X must be the scoped project (or absent, then it is filled in). */
export function scopeReviewUrl(url, scope) {
  if (!scope.scoped) return [url, null];
  const u = new URL(url, 'http://x');
  const q = u.searchParams.get('project');
  if (q && q !== scope.project) return [null, 'project in the query does not match the path'];
  u.searchParams.set('project', scope.project);  // with finding_id too: the sidecar ANDs them, so another project's finding reads empty
  return [u.pathname + (u.search || ''), null];
}
