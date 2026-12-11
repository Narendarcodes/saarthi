// W4 officer decisions -> sidecar dpr_review (append-only validation.review_decisions). Pure helpers so the
// bridge contract is Node-testable without Postgres. The Ask sidebar stays read-only: only these explicit
// endpoints write, and only the four W4 decisions plus an explicit unlock are accepted.
//
// Mapping onto the existing dpr_review actions (no schema change, no rule logic touched):
//   accept_observation      -> accept   (finding.review_status = accepted; the item locks in the UI)
//   not_applicable          -> reject   (reason = the officer's note; required)
//   disagree                -> reject   (reason = the officer's note; required; feeds rule tuning)
//   needs_site_verification -> comment  (review_status unchanged)
//   unlock                  -> comment  (reason required; logged so an unlock is never silent)
// corrected_value carries {decision, observation, rule_version, revision_sha256, ui}; reviewer + created_at
// come from the row itself, so user, time, decision, note, rule version, revision and finding id are all stored.

export const DECISIONS = {
  accept_observation: {action: 'accept', noteRequired: false},
  not_applicable: {action: 'reject', noteRequired: true},
  disagree: {action: 'reject', noteRequired: true},
  needs_site_verification: {action: 'comment', noteRequired: false},
  unlock: {action: 'comment', noteRequired: true},
};

const UUIDISH = /^[0-9A-Za-z-]{1,64}$/;
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** Validate a POST /api/dpr/review body and build the dpr_review args. reviewer comes from the bridge, never the page. */
export function reviewArgs(body, reviewer, reviewerId = null, project = null) {
  if (!body || typeof body !== 'object') return {ok: false, error: 'bad request'};
  const findingId = str(body.finding_id, 64);
  if (!UUIDISH.test(findingId)) return {ok: false, error: 'finding_id required'};
  const spec = DECISIONS[body.decision];
  if (!spec) return {ok: false, error: `decision must be one of ${Object.keys(DECISIONS).join(', ')}`};
  const note = str(body.note, 4000);
  if (spec.noteRequired && !note) return {ok: false, error: 'a note is required for this decision'};
  const ruleVersion = str(body.rule_version, 32);
  if (!ruleVersion) return {ok: false, error: 'rule_version required'};
  const revisions = Array.isArray(body.revision_sha256)
    ? body.revision_sha256.filter(r => typeof r === 'string' && /^[0-9a-f]{8,64}$/.test(r)).slice(0, 16)
    : [];
  const who = str(reviewer, 120);
  if (!who) return {ok: false, error: 'no reviewer configured'};
  const args = {
    finding_id: findingId,
    action: spec.action,
    reviewer: who,
    ...(reviewerId ? {reviewer_id: str(reviewerId, 120)} : {}),
    ...(project ? {project: str(project, 120)} : {}),
    corrected: {decision: body.decision, observation: str(body.observation, 4000) || null, rule_version: ruleVersion,
      revision_sha256: revisions, ui: 'workbench-w4'},
  };
  if (note) args.reason = note;
  return {ok: true, args};
}

/** GET /api/dpr/review?project=X or ?finding_id=Y -> dpr_review_history args. */
export function historyArgs(url) {
  const q = new URL(String(url), 'http://local').searchParams;
  const project = str(q.get('project'), 120), findingId = str(q.get('finding_id'), 64);
  if (findingId && UUIDISH.test(findingId)) return {ok: true, args: {finding_id: findingId, ...(project ? {project} : {})}};
  if (project) return {ok: true, args: {project}};
  return {ok: false, error: 'project or finding_id required'};
}

/**
 * Route one /review request. runTool(name, args) -> {ok, result|error} (the sidecar CLI envelope).
 * Returns [status, body]; never throws.
 */
export async function handleReview(method, url, rawBody, reviewer, runTool, reviewerId = null, project = null) {
  try {
    if (method === 'GET') {
      const h = historyArgs(url);
      if (!h.ok) return [400, h];
      return [200, await runTool('dpr_review_history', h.args)];
    }
    if (method !== 'POST') return [404, {ok: false, error: 'not found'}];
    let body;
    try { body = JSON.parse(rawBody); } catch { return [400, {ok: false, error: 'bad json'}]; }
    const r = reviewArgs(body, reviewer, reviewerId, project);
    if (!r.ok) return [400, r];
    return [200, await runTool('dpr_review', r.args)];
  } catch (e) {
    return [200, {ok: false, error: `sidecar failed: ${String(e?.message ?? e)}`}];
  }
}
