// Spec 03: New project flow over the sidecar's dpr_setup_* tools. Pure request -> [status, body] handler (Node-testable).
// GET  /setup                      -> every project + completeness
// GET  /setup/docs?project=<id>    -> a project's documents + completeness
// POST /setup {action:'create', name, nh, state, from_km, to_km}
// POST /setup {action:'import', project, folder}
// POST /setup {action:'doc-type', project, revision_id, doc_type}   (reviewer added here, never by the page)
const clip = (v, n) => (v == null ? undefined : String(v).slice(0, n));

export async function handleSetup(method, url, body, reviewer, run) {
  const u = new URL(url, 'http://x');
  if (method === 'GET' && u.pathname === '/setup') return wrap(await run('dpr_setup_projects', {}));
  if (method === 'GET' && u.pathname === '/setup/docs') {
    const project = u.searchParams.get('project');
    if (!project) return [400, {ok: false, error: 'project is required'}];
    return wrap(await run('dpr_setup_documents', {project}));
  }
  if (method !== 'POST' || u.pathname !== '/setup') return [404, {ok: false, error: 'not found'}];
  let b;
  try { b = JSON.parse(body || '{}'); } catch { return [400, {ok: false, error: 'bad json'}]; }
  if (b.action === 'create') {
    return wrap(await run('dpr_setup_create', {name: clip(b.name, 200), nh: clip(b.nh, 20), state: clip(b.state, 60),
      from_km: b.from_km === '' ? undefined : b.from_km, to_km: b.to_km === '' ? undefined : b.to_km}), 400);
  }
  if (b.action === 'import') return wrap(await run('dpr_setup_import', {project: clip(b.project, 60), folder: clip(b.folder, 500)}), 400);
  if (b.action === 'doc-type') {
    return wrap(await run('dpr_setup_doc_type', {project: clip(b.project, 60), revision_id: clip(b.revision_id, 40), doc_type: clip(b.doc_type, 40), reviewer}), 400);
  }
  return [400, {ok: false, error: 'action must be create, import or doc-type'}];
}

function wrap(env, failCode = 502) {
  return [env && env.ok ? 200 : failCode, env];
}
