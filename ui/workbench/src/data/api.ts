// Spec 08 T8.5: API urls carry the project from the page's own route (#/p/<project>/...), so two tabs on two
// projects each read their own data. Pages outside a project keep the old unscoped url.
export function projectFromHash(hash: string = typeof location !== 'undefined' ? location.hash : ''): string | null {
  const m = /^#\/p\/([^/?#]+)/.exec(hash);
  if (!m) return null;
  try { return decodeURIComponent(m[1]); } catch { return null; }
}

export function dprUrl(path: string, project: string | null = projectFromHash()): string {
  return project ? `/api/dpr/p/${encodeURIComponent(project)}${path}` : `/api/dpr${path}`;
}
