// Spec 06: the observation letter's narrative drafted by the configured OpenAI-compatible model (HYPERION_LLM_*),
// under a strict "No source, no claim" guard. The model sees ONLY the structured observations and project facts the
// page built from stored findings (ids O1.. and F1..) and returns JSON sentences, each listing the ids it rests on.
// Guard (pure, tested): a sentence is kept only when (1) it cites at least one id, (2) every id exists, and (3) every
// number in it appears in the cited items. Anything else is returned flagged UNVERIFIED and is never exported.
// The facts block of the letter (values, pages, clauses, actions) is never written by the model.
import {authHeader} from './llm-ask.mjs';

const MAX_ITEMS = 80;
const s = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');

/** Compact, model-facing view of the letter input. Only fields already on the page. */
export function letterPrompt(input) {
  const items = (input.items ?? []).slice(0, MAX_ITEMS).map(i => ({
    id: s(i.id, 8), severity: s(i.severity, 12), status: s(i.status, 40), title: s(i.title, 200), finding: s(i.statement, 400),
    basis: s(i.basis, 500), values: (i.comparison ?? []).slice(0, 4).map(x => s(x, 300)),
    evidence: (i.evidence ?? []).slice(0, 4).map(x => s(x, 200)), action: s(i.action, 300),
  }));
  const facts = (input.facts ?? []).slice(0, 20).map(f => ({id: s(f.id, 6), label: s(f.label, 60), value: s(f.value, 200)}));
  if (input.counts) facts.push({id: 'C1', label: 'Observation counts', value: s(input.counts, 300)});
  return {items, facts, project: s(input.project, 80)};
}

export const LETTER_SYSTEM = `You draft the narrative of a formal observation letter from a highway authority's reviewing officer to a DPR consultant.
Use ONLY the JSON you are given: project facts (ids F1.., counts C1) and observations (ids O1..). Never add outside knowledge, causes, clauses, values or consequences that are not in that JSON.
Formal, precise Indian government correspondence English. No greetings, no closing; those are added separately.
Write:
- "summary": 2 to 4 sentences: what was reviewed (project identity from the facts) and what the observations show overall (themes, severities).
- "observations": for EVERY observation id, 1 or 2 sentences stating the observation to the consultant (what is inconsistent or non-compliant, with the values exactly as given). Do not restate the required action.
Every sentence must list in "refs" the ids it is based on. Copy every number exactly as it appears in the cited items.
Reply with JSON only:
{"summary":[{"text":"…","refs":["F1","O2"]}],"observations":{"O1":[{"text":"…","refs":["O1"]}]}}`;

const NUM = /\d+(?:[.,+]\d+)*/g;
const norm = t => String(t).replace(/,/g, '');
/** ID-like tokens (a word that starts with a letter and carries a digit: O3, F1, S2, T2P-12, TCS-C7, NH-753B) are names, not claims. */
const ID_TOKEN = /\b[A-Za-z][A-Za-z0-9]*(?:-[A-Za-z0-9]+)*\b/g;
const dropIds = t => t.replace(ID_TOKEN, w => (/\d/.test(w) ? ' ' : w));
/**
 * R4 (owner 13 Dec 2026): every number in the text, single digits included ("3 VUPs"), ID tokens excluded.
 * Matched as whole numbers, so "3" is not found inside "134".
 */
export function claimNumbers(text) {
  return norm(dropIds(String(text))).match(NUM) ?? [];
}
const sameNumber = (a, b) => a === b || (/^\d+(?:\.\d+)?$/.test(a) && /^\d+(?:\.\d+)?$/.test(b) && Number(a) === Number(b));

/** No-source-no-claim guard for one sentence. corpus: id -> the text the model was given for that id. */
export function checkSentence(sent, corpus) {
  const text = s(sent?.text, 1200).trim();
  const refs = Array.isArray(sent?.refs) ? sent.refs.map(String).filter(Boolean) : [];
  if (!text) return null;
  if (!refs.length) return {text, refs, verified: false, reason: 'no source cited'};
  const bad = refs.filter(r => !(r in corpus));
  if (bad.length) return {text, refs, verified: false, reason: `unknown source ${bad.join(', ')}`};
  const have = claimNumbers(refs.map(r => corpus[r]).join(' \n '));
  const missing = claimNumbers(text).filter(n => !have.some(h => sameNumber(n, h)));
  if (missing.length) return {text, refs, verified: false, reason: `number not in cited source: ${missing.slice(0, 3).join(', ')}`};
  return {text, refs, verified: true};
}

/** Parse + guard a model reply. Returns {summary, observations, dropped}. Missing observation ids stay absent (template fills). */
export function guardDraft(content, prompt) {
  const corpus = {};
  for (const f of prompt.facts) corpus[f.id] = `${f.label} ${f.value}`;
  for (const i of prompt.items) corpus[i.id] = [i.title, i.finding, i.basis, ...i.values, ...i.evidence, i.severity, i.status].join(' \n ');
  let j;
  try { j = JSON.parse(String(content).replace(/^```(?:json)?\s*|\s*```$/g, '')); } catch { return null; }
  if (!j || typeof j !== 'object') return null;
  let dropped = 0;
  const run = arr => (Array.isArray(arr) ? arr : []).map(x => checkSentence(x, corpus)).filter(Boolean).map(x => { if (!x.verified) dropped++; return x; });
  const summary = run(j.summary);
  const observations = {};
  for (const i of prompt.items) {
    const ss = run(j.observations?.[i.id]);
    // A sentence about O3 that cites only O5 is still sourced, but it belongs to O3's paragraph only if it cites O3.
    if (ss.length) observations[i.id] = ss.map(x => (x.verified && !x.refs.includes(i.id) ? {...x, verified: false, reason: `does not cite ${i.id}`} : x));
    dropped += observations[i.id]?.filter(x => !x.verified && x.reason?.startsWith('does not cite')).length ?? 0;
  }
  return {summary, observations, dropped};
}

/** One chat call (no tools). fetchImpl injectable for tests. Returns {model, tokens, ms, summary, observations, dropped}. */
export async function draftLetter(input, {cfg, fetchImpl = fetch, now = () => Date.now(), timeoutMs = 90_000} = {}) {
  if (!cfg) throw new Error('no LLM configured');
  const prompt = letterPrompt(input);
  if (!prompt.items.length) throw new Error('no observations to draft');
  const t0 = now();
  const body = {model: cfg.model, temperature: 0, response_format: {type: 'json_object'},
    messages: [{role: 'system', content: LETTER_SYSTEM}, {role: 'user', content: JSON.stringify(prompt)}]};
  const r = await fetchImpl(`${cfg.baseUrl}/chat/completions`, {method: 'POST', redirect: 'error', signal: AbortSignal.timeout(timeoutMs),
    headers: {'content-type': 'application/json', ...authHeader(cfg)}, body: JSON.stringify(body)});
  if (!r.ok) throw new Error(`LLM HTTP ${r.status}`);
  const reply = await r.json();
  const tokens = typeof reply?.usage?.total_tokens === 'number' ? reply.usage.total_tokens : null;
  const g = guardDraft(reply?.choices?.[0]?.message?.content ?? '', prompt);
  if (!g) throw new Error('model reply was not the JSON asked for');
  return {model: cfg.model, tokens, ms: now() - t0, ...g};
}
