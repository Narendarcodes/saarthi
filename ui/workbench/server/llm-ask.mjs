// A14: optional LLM for the Ask sidebar (OpenAI-compatible chat completions with tool calling).
// Off unless HYPERION_LLM_BASE_URL and HYPERION_LLM_MODEL are set; then the A8 deterministic router is the
// fallback. The model only chooses read-only dpr_* tool calls (run through the bridge, scope forced
// from env) and writes sentences that must cite source ids (S1..Sn) minted from tool results.
// A sentence with no valid source id becomes an unsourced part, which the UI renders as UNVERIFIED.

import {llmFor} from './llm-providers.mjs';
import {groundParts} from './quoted-numbers.mjs';

/** t11: the Ask model = settings llm.routes.ask (the HYPERION_LLM_* env is the base layer), key from credentials. */
export function llmConfig(env = process.env, job = 'ask') {
  return llmState(env, job).cfg;
}
/** cfg (or null) plus why there is none: 'REMOTE_LLM_BLOCKED' or null (nothing set up). Never throws. */
export function llmState(env = process.env, job = 'ask') {
  try {
    const c = llmFor(job, {env});
    return {cfg: c ? {baseUrl: c.baseUrl, model: c.model, apiKey: c.apiKey, local: c.local} : null, blocked: null};
  } catch (e) {
    if (e?.code === 'REMOTE_LLM_BLOCKED') return {cfg: null, blocked: e.code, model: `${e.provider}/${e.model}`};
    throw e;
  }
}
/** Authorization header only when there is a key (a local model may have none). */
export const authHeader = cfg => (cfg?.apiKey ? {authorization: `Bearer ${cfg.apiKey}`} : {});

/**
 * Spec 01 AC1.9: a cheap live check of the configured model (GET <base>/models with the key), cached 5 minutes,
 * so the Ask header says "Connected" only when the model really answers. Never logs or returns the key.
 */
let probeCache = null;
export async function probeLlm({cfg = llmConfig(), fetchImpl = fetch, now = Date.now(), ttlMs = 300_000} = {}) {
  if (!cfg) return {ok: null, reason: null};
  if (probeCache && probeCache.model === cfg.model && now - probeCache.at < ttlMs) return probeCache.result;
  let result;
  try {
    const r = await fetchImpl(`${cfg.baseUrl}/models`, {redirect: 'error', headers: authHeader(cfg), signal: AbortSignal.timeout(8000)});
    result = r.ok ? {ok: true, reason: null}
      : {ok: false, reason: r.status === 401 || r.status === 403 ? `key rejected (${r.status})` : `model service answered ${r.status}`};
  } catch (e) {
    result = {ok: false, reason: `model service unreachable (${String(e?.name ?? 'error')})`};
  }
  probeCache = {model: cfg.model, at: now, result};
  return result;
}
export const resetProbeCache = () => { probeCache = null; };

const str = d => ({type: 'string', description: d});
export const ASK_SYSTEM_PROMPT = () => SYSTEM;
export const LLM_TOOLS = [
  {name: 'dpr_evidence_search', description: 'Search the project DPR evidence corpus (reports, schedules). Returns passages with page numbers, or abstains.',
    parameters: {type: 'object', properties: {query: str('Search text')}, required: ['query']}},
  {name: 'dpr_standards_search', description: 'Search the standards corpus (IRC:37, one edition). Use "cl. 4.5" style text for an exact clause.',
    parameters: {type: 'object', properties: {query: str('Search text or clause id, e.g. "cl. 4.5"')}, required: ['query']}},
  {name: 'dpr_findings', description: 'List the validation findings (checks) for the project: rule id, state (fail/review/pass), message, and the compared values with document and page. Call this FIRST for any question about checks, failures, mismatches or what to review.',
    parameters: {type: 'object', properties: {}}},
  {name: 'dpr_facts', description: 'Read extracted engineering values (facts) for the project, e.g. traffic.vdf.*, pavement.design_msa, with document, page and value. Use for questions about one value.',
    parameters: {type: 'object', properties: {prefix: str('parameter_code prefix, e.g. traffic.vdf')}}},
].map(f => ({type: 'function', function: f}));

const SYSTEM = `You answer questions about one highway DPR project and IRC standards for a review officer.
Use the tools to look things up; you may call several. Answer ONLY from tool results. Never use outside knowledge.
Tool routing (A21, follow it):
- Questions about checks, findings, failures, errors, mismatches, differences between documents, what to review or
  decide first: call dpr_findings FIRST. Findings already carry the compared values and their pages.
- Questions about one engineering value (VDF, msa, CBR, growth rate, design life, chainage, lengths): call dpr_facts
  (use a parameter_code prefix such as "traffic." or "pavement." when you can), then dpr_findings if it is compared.
- Clause or "as per IRC" questions: dpr_standards_search.
- Use dpr_evidence_search only for free text that the tools above do not cover, or when they return nothing.
Tool results label each source as S1, S2, ... Reply with JSON only:
{"answer":[{"text":"one short sentence","sources":["S1"]}]}
Every sentence must list the source ids it is based on. Copy numbers exactly as the tool results give them.
If every tool abstains or returns nothing relevant, reply
{"answer":[{"text":"No source found in the project or standards corpus.","sources":[]}]}`;

/** Force scope from env, never from the model. */
export function scopedArgs(name, args, ctx) {
  const a = {...(args && typeof args === 'object' ? args : {})};
  if (name === 'dpr_standards_search') return {query: String(a.query ?? ''), edition: ctx.edition};
  if (name === 'dpr_findings') return {project: ctx.project};
  if (name === 'dpr_facts') return {project: ctx.project, ...(a.prefix ? {prefix: String(a.prefix)} : {})};
  return {project: ctx.project, query: String(a.query ?? '')};
}

/** Mint source ids for a tool result; returns {sources: {S1: EvidenceSource}, digest: text the model sees}. */
export function mintSources(name, args, result, start) {
  const sources = {}, lines = [];
  let n = start;
  const add = (raw, text) => { const src = Object.fromEntries(Object.entries(raw).filter(([, v]) => v != null)); const id = `S${++n}`; sources[id] = src; lines.push(`${id} [${src.doc} p.${src.page}${src.cell ? ' ' + src.cell : ''}] ${String(text).slice(0, 600)}`); };
  if (name === 'dpr_evidence_search' || name === 'dpr_standards_search') {
    if (!result || result.abstained || !result.results?.length) return {sources, digest: 'ABSTAINED: no source found.', next: n};
    for (const h of result.results.slice(0, 5)) {
      if (h.page == null) continue;
      if (name === 'dpr_standards_search') add({doc: args.edition, page: h.page, cell: `cl. ${h.clause_no ?? '?'}`, docId: h.doc_id ?? null}, h.text);
      else add({doc: h.document ?? `${args.project} evidence`, page: h.page + 1, printed: h.printed_page ?? null, cell: h.chunk_type, docId: h.doc_id ?? h.revision_id ?? null}, h.text);
    }
  } else if (name === 'dpr_findings') {
    for (const f of (result?.findings ?? []).slice(0, 12)) {
      const e = (f.evidence ?? [])[0];
      if (e && !f.lineage_problem && e.pdf_page_index != null) add({doc: `${e.document} (${e.revision})`, page: e.pdf_page_index + 1, printed: e.printed_page ?? null, cell: f.rule_id, docId: e.doc_id ?? null, bbox: e.bbox ?? null}, `${f.state} ${f.rule_id} ${f.title}: ${f.message} | values: ${(f.evidence ?? []).map(x => `${x.label}=${x.raw_value ?? ''}${x.unit ? ' ' + x.unit : ''} (${x.document} p.${(x.pdf_page_index ?? 0) + 1})`).join('; ')}`);
    }
  } else if (name === 'dpr_facts') {
    for (const f of (result?.facts ?? []).slice(0, 20)) {
      if (f.pdf_page_index == null) continue;
      add({doc: f.document ?? f.doc_type ?? 'DPR', page: f.pdf_page_index + 1, printed: f.printed_page ?? null, cell: f.parameter_code, docId: f.doc_id ?? null, bbox: f.bbox ?? null}, `${f.parameter_code} = ${f.value ?? f.value_text ?? ''} ${f.unit ?? ''}`);
    }
  }
  return {sources, digest: lines.join('\n') || 'No sourced rows.', next: n};
}

/**
 * Phase 2 generative Ask: UI components built from TOOL OUTPUT only (never from model text), so every
 * number on a card is the number the tool returned, with its own source. dpr_findings -> one FindingCards
 * part (non-pass findings first, max 6) + a ValueCompare for each finding that compares exactly two values.
 * dpr_facts -> nothing extra (the model sentences cite them). Unsourced rows are dropped, never shown.
 */
const STATE_ORDER = {FAIL: 0, FAILED: 0, MISMATCH: 0, REVIEW: 1, NEEDS_REVIEW: 1, 'REVIEW REQUIRED': 1, INCONCLUSIVE: 1, NOT_EVALUATED: 2, 'NOT EVALUATED': 2, PASS: 3, PASSED: 3, MATCHED: 3};
const srcOf = e => (e && e.pdf_page_index != null
  ? Object.fromEntries(Object.entries({doc: `${e.document}${e.revision ? ` (${e.revision})` : ''}`, page: e.pdf_page_index + 1, printed: e.printed_page ?? null,
    cell: e.label ?? null, docId: e.doc_id ?? null, bbox: e.bbox ?? null}).filter(([, v]) => v != null))
  : null);
export function componentsFor(name, result) {
  if (name !== 'dpr_findings') return [];
  const fs = (result?.findings ?? []).filter(f => !f.lineage_problem)
    .sort((a, b) => (STATE_ORDER[String(a.state).toUpperCase()] ?? 2) - (STATE_ORDER[String(b.state).toUpperCase()] ?? 2));
  const items = [], compares = [];
  for (const f of fs.slice(0, 6)) {
    const values = (f.evidence ?? []).map(e => ({label: String(e.label ?? ''), value: `${e.raw_value ?? ''}${e.unit ? ' ' + e.unit : ''}`.trim(), source: srcOf(e)})).filter(v => v.source);
    if (!values.length) continue;
    items.push({id: String(f.rule_id), state: String(f.state), title: String(f.title ?? f.rule_id), message: String(f.message ?? ''), severity: f.severity ?? null, values});
    if (values.length === 2 && !['PASS', 'PASSED', 'MATCHED'].includes(String(f.state).toUpperCase())) {
      compares.push({kind: 'ValueCompare', label: `${f.rule_id} · ${f.title ?? ''}`.trim(),
        a: {doc: values[0].source.doc, value: values[0].value}, b: {doc: values[1].source.doc, value: values[1].value},
        sources: values.map(v => v.source)});
    }
  }
  if (!items.length) return [];
  return [{kind: 'FindingCards', items, sources: items.flatMap(i => i.values.map(v => v.source))}, ...compares.slice(0, 2)];
}

/** Follow-up questions and action buttons offered after an answer, chosen from the tools that ran. */
export function nextSteps(calls) {
  const names = new Set(calls.map(c => c.name));
  const followUps = names.has('dpr_findings')
    ? ['Which IRC clause applies to the first failed check?', 'Draft an observation for the consultant', 'What should I review first?']
    : names.has('dpr_facts') ? ['Is this value checked against another document?', 'Why did the checks fail?']
      : ['Why did the checks fail?', 'Which numbers differ between traffic and pavement?'];
  const actions = names.has('dpr_findings')
    ? [{label: 'Open the findings', screen: 'evaluation-centre'}, {label: 'Show on the corridor', screen: 'corridor'}]
    : [];
  return {followUps, actions};
}

/** Model JSON -> AnswerPart[]; unknown/missing source ids leave the part unsourced (UNVERIFIED). */
export function toLlmParts(content, sources) {
  let items;
  try {
    const m = String(content ?? '').match(/\{[\s\S]*\}/);
    items = JSON.parse(m ? m[0] : '').answer;
  } catch { items = null; }
  if (!Array.isArray(items) || !items.length) return [{kind: 'EvidenceCard', title: 'Model reply (unparsed)', text: String(content ?? '').slice(0, 800)}];
  return items.map(it => {
    const src = (Array.isArray(it?.sources) ? it.sources : []).map(id => sources[String(id)]).filter(Boolean);
    const part = {kind: 'EvidenceCard', title: 'Answer', text: String(it?.text ?? '')};
    return src.length ? {...part, sources: src} : part;
  });
}

/** Tool-calling loop. runTool(name, args) -> bridge envelope {ok, result|error}. fetchImpl for tests. */
export async function askLlm(question, ctx, runTool, {cfg = llmConfig(), fetchImpl = fetch, maxRounds = 4, log = console.log, emit = () => {}} = {}) {
  // AG-UI-named events (RUN_STARTED, STEP_STARTED/FINISHED, TOOL_CALL_START/RESULT, RUN_FINISHED); no dependency.
  emit({type: 'RUN_STARTED', model: cfg.model});
  const components = [];
  const messages = [{role: 'system', content: SYSTEM}, {role: 'user', content: question}];
  const calls = [];
  let sources = {}, n = 0;
  const results = [question];  // R3: what the model was given (question + tool results) for number grounding
  let tokens = null;   // Spec 02 AC2.10: summed usage.total_tokens when the model reports it, else null
  for (let round = 0; round <= maxRounds; round++) {
    emit({type: 'STEP_STARTED', step: round === 0 ? 'Reading your question and choosing tools' : 'Reading tool results', round});
    const body = {model: cfg.model, messages, temperature: 0, ...(round < maxRounds ? {tools: LLM_TOOLS, tool_choice: 'auto'} : {})};
    const r = await fetchImpl(`${cfg.baseUrl}/chat/completions`, {method: 'POST', redirect: 'error',
      headers: {'content-type': 'application/json', ...authHeader(cfg)}, body: JSON.stringify(body)});
    if (!r.ok) throw new Error(`LLM HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`);
    const reply = await r.json();
    if (typeof reply?.usage?.total_tokens === 'number') tokens = (tokens ?? 0) + reply.usage.total_tokens;
    const msg = reply.choices?.[0]?.message ?? {};
    const tcs = msg.tool_calls ?? [];
    if (!tcs.length) {
      const grounded = groundParts(toLlmParts(msg.content, sources), results);
      log(`[ask-llm] model=${cfg.model} final answer after ${calls.length} tool call(s), ${grounded.flagged.length} unverified number(s)`);
      const out = {model: cfg.model, tokens, calls, unverifiedNumbers: grounded.flagged, parts: [...grounded.parts, ...components], ...nextSteps(calls)};
      emit({type: 'STEP_FINISHED', step: 'Writing the answer', round});
      emit({type: 'RUN_FINISHED', ...out});
      return out;
    }
    messages.push({role: 'assistant', content: msg.content ?? '', tool_calls: tcs});
    for (const tc of tcs) {
      const name = tc.function?.name;
      let raw = {};
      try { raw = JSON.parse(tc.function?.arguments || '{}'); } catch { /* empty */ }
      let digest;
      if (!LLM_TOOLS.some(t => t.function.name === name)) digest = 'ERROR: tool not allowed.';
      else {
        const args = scopedArgs(name, raw, ctx);
        log(`[ask-llm] model chose tool ${name} ${JSON.stringify(args)}`);
        emit({type: 'TOOL_CALL_START', id: tc.id, name, args});
        const env = await runTool(name, args);
        const minted = env?.ok ? mintSources(name, args, env.result, n) : {sources: {}, digest: `ERROR: ${env?.error ?? 'tool failed'}`, next: n};
        sources = {...sources, ...minted.sources}; n = minted.next; digest = minted.digest;
        if (env?.ok) results.push(env.result, digest);
        calls.push({name, args, sourced: Object.keys(minted.sources).length, ok: !!env?.ok});
        const made = env?.ok ? componentsFor(name, env.result) : [];
        components.push(...made);
        emit({type: 'TOOL_CALL_RESULT', id: tc.id, name, ok: !!env?.ok, sourced: Object.keys(minted.sources).length, components: made});
      }
      messages.push({role: 'tool', tool_call_id: tc.id, name, content: digest});
    }
  }
  throw new Error('LLM did not finish');
}
