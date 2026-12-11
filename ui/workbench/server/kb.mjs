// Spec 04: Knowledge Base import + expert rule review over the sidecar's dpr_kb_* tools. Pure handler (Node-testable).
// GET  /kb                                                   -> parse reports + cited codes missing from the library
// POST /kb {action:'import', issuer:'IRC'|'MoRTH', edition, pdf}
// POST /kb {action:'rule', rule_id, version, decision:'accept'|'reject', reason}   (reviewer added here, never by the page)
const clip = (v, n) => (v == null ? undefined : String(v).slice(0, n));

export async function handleKb(method, url, body, reviewer, project, run, reviewerId = null) {
  const u = new URL(url, 'http://x');
  if (u.pathname !== '/kb') return [404, {ok: false, error: 'not found'}];
  if (method === 'GET') return wrap(await run('dpr_kb_overview', {project: project || undefined}));
  if (method !== 'POST') return [405, {ok: false, error: 'GET or POST'}];
  let b;
  try { b = JSON.parse(body || '{}'); } catch { return [400, {ok: false, error: 'bad json'}]; }
  if (b.action === 'import') {
    if (b.issuer !== 'IRC' && b.issuer !== 'MoRTH') return [400, {ok: false, error: 'choose IRC or MoRTH'}];
    return wrap(await run('dpr_kb_import', {issuer: b.issuer, edition: clip(b.edition, 40), pdf: clip(b.pdf, 500)}), 400);
  }
  if (b.action === 'rule') {
    return wrap(await run('dpr_kb_rule_review', {rule_id: clip(b.rule_id, 40), version: clip(b.version, 20), action: clip(b.decision, 10),
      reason: clip(b.reason, 500), reviewer, ...(reviewerId ? {reviewer_id: clip(reviewerId, 120)} : {})}), 400);
  }
  return [400, {ok: false, error: 'action must be import or rule'}];
}

function wrap(env, failCode = 502) {
  return [env && env.ok ? 200 : failCode, env];
}
