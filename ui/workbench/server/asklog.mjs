// Spec 02 AC2.11: POST /api/dpr/ask-log -> sidecar dpr_ask_log (append-only review log, target_type 'ask').
// Pure validation so the bridge contract is Node-testable without Postgres. The page sends what the answer showed;
// the project and reviewer come from the bridge, never from the page.
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const MODES = new Set(['model', 'tools', 'offline']);

export function askLogArgs(body, reviewer, project) {
  if (!body || typeof body !== 'object') return {ok: false, error: 'bad request'};
  const question = str(body.question, 2000);
  if (!question) return {ok: false, error: 'question required'};
  const p = str(project, 120);
  if (!p) return {ok: false, error: 'HYPERION_PROJECT not set'};
  const who = str(reviewer, 120);
  if (!who) return {ok: false, error: 'no reviewer configured'};
  const sources = (Array.isArray(body.sources) ? body.sources : []).slice(0, 24)
    .filter(s => s && typeof s === 'object' && str(s.doc, 300))
    .map(s => ({doc: str(s.doc, 300), page: Number.isInteger(s.page) && s.page >= 0 ? s.page : null, doc_id: str(s.doc_id, 64) || null}));
  const num = v => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v) : null);
  return {ok: true, args: {
    project: p, reviewer: who, question,
    answer: str(body.answer, 1200) || null,
    sources,
    mode: MODES.has(body.mode) ? body.mode : 'tools',
    model: str(body.model, 120) || null,
    tools: (Array.isArray(body.tools) ? body.tools : []).map(t => str(t, 60)).filter(Boolean).slice(0, 8),
    ms: num(body.ms), tokens: num(body.tokens),
    error: str(body.error, 300) || null,
    // Spec 15 AC15.8: thumbs up/down on an answer, kept with the entry.
    feedback: body.feedback && (body.feedback.vote === 'up' || body.feedback.vote === 'down') ? {vote: body.feedback.vote} : null,
  }};
}
