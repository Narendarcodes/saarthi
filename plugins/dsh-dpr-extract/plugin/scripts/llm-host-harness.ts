/**
 * Minimal host harness for test 4: loads this plugin exactly as a DSH host would (`apply(ctx, {sidecarDir, dsn})`),
 * exposes the registered read-only dpr_* tools to an OpenAI-compatible chat model (HYPERION_LLM_BASE_URL /
 * HYPERION_LLM_MODEL / HYPERION_LLM_API_KEY) and runs one prompt through a tool-calling loop. Every tool call and
 * result is written to a JSONL transcript. This is NOT the DSH runtime: it stands in for the host's tool loop so the
 * plugin -> sidecar -> model path can be exercised without the full monorepo install.
 *
 * Run (Node >= 22.6):  node --experimental-strip-types scripts/llm-host-harness.ts "<prompt>" <transcript.jsonl>
 * Env: HYPERION_SIDECAR_DIR, HYPERION_DSN, HYPERION_PROJECT (default NH753B), HYPERION_LLM_*; behind an HTTP proxy
 * also NODE_USE_ENV_PROXY=1. The transcript holds project data: keep it out of git.
 */
import { appendFileSync, writeFileSync } from 'node:fs'
import { apply } from '../src/index.ts'

type Spec = { type: string; description?: string; required?: boolean; items?: unknown }
type Tool = { name: string; description: string; parameters: Record<string, Spec>; isConcurrencySafe: () => boolean
  execute: (args: unknown, exec: { signal?: AbortSignal }) => Promise<string> }

const [prompt, transcript = 'llm-host-transcript.jsonl'] = process.argv.slice(2)
if (!prompt) throw new Error('usage: llm-host-harness.ts "<prompt>" [transcript.jsonl]')
const base = (process.env.HYPERION_LLM_BASE_URL ?? '').replace(/\/$/, '')
const model = process.env.HYPERION_LLM_MODEL ?? ''
if (!base || !model) throw new Error('HYPERION_LLM_BASE_URL and HYPERION_LLM_MODEL are required')
const project = process.env.HYPERION_PROJECT ?? 'NH753B'

const tools: Tool[] = []
const dsn = process.env.HYPERION_DSN
apply({ tools: { register: (t: Tool) => { tools.push(t) } } } as never,
  { sidecarDir: process.env.HYPERION_SIDECAR_DIR ?? '../sidecar', ...(dsn ? { dsn } : {}) })
const readOnly = tools.filter((t) => t.isConcurrencySafe())

const toJsonSchema = (p: Record<string, Spec>) => ({
  type: 'object',
  properties: Object.fromEntries(Object.entries(p).map(([k, v]) => [k, { type: v.type, description: v.description, ...(v.items ? { items: v.items } : {}) }])),
  required: Object.entries(p).filter(([, v]) => v.required).map(([k]) => k),
})

export const SYSTEM = [
  `You review the Detailed Project Report of project ${project} for NHAI. Answer only from dpr_* tool results.`,
  'Call tools before answering. Cite every number as [document, p.<pdf page> (printed <label>)] using the document,',
  'pdf_page_index (+1 for a 1-based page) and printed_page fields of the result. Anything without a citation is UNVERIFIED.',
  'Tables: read the column header and its unit before quoting a cell. Vehicle counts (vehicles/day) are not msa;',
  'design traffic is the CUMULATIVE msa at the end of the design period, not a yearly value or a traffic count.',
  'For any question about agreement, consistency or checks, call dpr_findings first: its states (Passed/Failed/',
  'Inconclusive/Review required) are the deterministic outcome and override your own comparison of values.',
  'Never state a pass/fail outcome a tool result does not contain.',
].join(' ')

const log = (o: unknown) => appendFileSync(transcript, JSON.stringify(o) + '\n')
writeFileSync(transcript, '')
log({ event: 'host_start', model, base, tools_registered: tools.map((t) => t.name), tools_exposed: readOnly.map((t) => t.name) })

const messages: Array<Record<string, unknown>> = [{ role: 'system', content: SYSTEM }, { role: 'user', content: prompt }]
for (let turn = 0; turn < 8; turn++) {
  const res = await fetch(`${base}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.HYPERION_LLM_API_KEY ?? ''}` },
    body: JSON.stringify({ model, temperature: 0, messages,
      tools: readOnly.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: toJsonSchema(t.parameters) } })) }),
  })
  if (!res.ok) throw new Error(`LLM HTTP ${res.status}: ${(await res.text()).slice(0, 500)}`)
  const msg = (await res.json() as { choices: Array<{ message: Record<string, unknown> & { tool_calls?: Array<{ id: string; function: { name: string; arguments: string } }> } }> }).choices[0]!.message
  messages.push(msg)
  if (!msg.tool_calls?.length) { log({ event: 'answer', turn, content: msg.content }); console.log(String(msg.content)); break }
  for (const call of msg.tool_calls) {
    const tool = readOnly.find((t) => t.name === call.function.name)
    let out: string
    try {
      if (!tool) throw new Error(`tool ${call.function.name} not exposed`)
      out = await tool.execute(JSON.parse(call.function.arguments || '{}'), {})
    } catch (e) { out = JSON.stringify({ error: String(e) }) }
    if (out.length > 24000) out = out.slice(0, 24000) + '…[truncated]'
    log({ event: 'tool_call', turn, name: call.function.name, args: call.function.arguments, result_chars: out.length, result: out })
    messages.push({ role: 'tool', tool_call_id: call.id, name: call.function.name, content: out })
  }
}
