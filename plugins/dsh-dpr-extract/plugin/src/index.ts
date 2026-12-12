/**
 * Saarthi DSH plugin: registers the `dpr_*` tools (ARCHITECTURE rev 5 §9.4). Every tool calls
 * the local Python sidecar; deterministic Python is authoritative and the model never approves
 * a rule. Answers must cite the evidence each result carries (document, revision SHA-256, page,
 * value, rule, clause); anything uncited is UNVERIFIED.
 * @module dsh-dpr-extract
 */
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { ParameterPropertySpec } from '@deepseek-ai/dsh-tools'
import { runSidecar } from './sidecar.ts'
import type { DprToolName, SidecarOptions } from './sidecar.ts'

export const name = 'dsh-dpr-extract'
export const inject = ['tools']

/** Plugin config. */
export interface Config {
  python?: string
  sidecarDir: string
  dsn?: string
  timeoutMs?: number
  /** Register only these tools (an agent preset's read-only subset); absent registers all. */
  tools?: string[]
  /** Keys dropped (at any depth, with null values) from the result the model reads; absent returns it unchanged. */
  omitKeys?: string[]
}

export const Config: z<Config> = z.object({
  python: z.string().default('python3'),
  sidecarDir: z.string().required(),
  dsn: z.string(),
  timeoutMs: z.number().default(300_000),
  tools: z.array(z.string()),
  omitKeys: z.array(z.string()),
})

/** Model-facing copy of a sidecar result without the `omit` keys and null values (lineage stays with the host). */
export function prune(value: unknown, omit: ReadonlySet<string>): unknown {
  if (Array.isArray(value)) return value.map(v => prune(v, omit))
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value).filter(([k, v]) => !omit.has(k) && v != null).map(([k, v]) => [k, prune(v, omit)]))
}

type Param = ParameterPropertySpec
const s = (description: string, required = true): Param =>
  required ? { type: 'string', description, required: true } : { type: 'string', description }

const CITE = ' Cite document, page, value and clause from the result; never state an outcome the result does not contain.'
const SPECS: ReadonlyArray<{ name: DprToolName; description: string; parameters: Record<string, Param>; readOnly: boolean }> = [
  { name: 'dpr_register', readOnly: false, description: 'Register one DPR PDF revision (registration only, idempotent by SHA-256).',
    parameters: { project: s('Project id'), pdf: s('Local PDF path'), doc_type: s('traffic_report | pavement_report | tcs_schedule | ...'), revision: s('Revision label, default R0', false) } },
  { name: 'dpr_ingest', readOnly: false, description: 'Run the ingestion pipeline for a registered revision.', parameters: { revision_id: s('Revision id from dpr_register') } },
  { name: 'std_ingest', readOnly: false, description: 'Admin: ingest a standards PDF kept locally (never redistributed).',
    parameters: { pdf: s('Local PDF path'), source_url: s('Where the PDF came from'), edition: s('e.g. IRC:37-2018') } },
  { name: 'dpr_facts', readOnly: true, description: 'Read active engineering facts with page lineage.' + CITE,
    parameters: { project: s('Project id'), prefix: s('parameter_code prefix, e.g. traffic.vdf', false) } },
  { name: 'dpr_evidence_search', readOnly: true, description: 'Search the Project Evidence corpus. A lead, never evidence for a numeric check.' + CITE,
    parameters: { project: s('Project id'), query: s('Search text') } },
  { name: 'dpr_standards_search', readOnly: true, description: 'Search the Standards corpus within one edition (editions never mixed).' + CITE,
    parameters: { query: s('Search text or "cl. 4.2.2"'), edition: s('e.g. IRC:37-2018') } },
  { name: 'dpr_applicability', readOnly: false, description: 'Resolve IRC:37 applicability: MATCHED / NEEDS_REVIEW / NOT_EVALUATED.', parameters: { project: s('Project id') } },
  { name: 'dpr_validate', readOnly: false, description: 'Run the deterministic T2P and TCS rules and record findings with lineage.',
    parameters: { project: s('Project id'), coverage: { type: 'array', description: '[from_chainage, to_chainage]', items: { type: 'string' } } } },
  { name: 'dpr_findings', readOnly: true, description: 'List findings with full lineage (document, revision SHA-256, page, value, rule, clause).' + CITE,
    parameters: { project: s('Project id'), finding_id: s('One finding id', false) } },
  { name: 'dpr_review', readOnly: false, description: 'Record an officer decision (accept / modify / reject / comment) on a finding. Only on explicit officer instruction.',
    parameters: { finding_id: s('Finding id'), action: s('accept | modify | reject | comment'), reviewer: s('Officer name'), reason: s('Required for modify/reject', false) } },
  { name: 'dpr_extract_status', readOnly: true, description: 'Extraction runs by engine and mode (mock/replay make no hardware claim).', parameters: { project: s('Project id') } },
  // Spec 14: BOQ cost check results. Numbers are deterministic tool output (Python Decimal, confirmed by a LibreOffice recalc).
  { name: 'dpr_boq_findings', readOnly: true, description: 'BOQ cost-workbook check results (BOQ-L* lengths, BOQ-A* arithmetic and RECAP): state, message, formula, cited Sheet!Cell inputs and computed values. Quote numbers exactly; never recompute.' + CITE,
    parameters: { project: s('Project id') } },
  { name: 'dpr_boq_items', readOnly: true, description: 'BOQ items (Quantity, Rate, Amount, recomputed Quantity x Rate, state, Sheet!Cell refs), TCS rows and RECAP lines. Quote numbers exactly; never recompute.' + CITE,
    parameters: { project: s('Project id'), sheet: s('Abs-* sheet name, e.g. Abs-Toll', false), state: s('Passed | Failed | Not evaluated', false) } },
]

/** Register all `dpr_*` tools on `ctx.tools`. */
export function apply(ctx: Context, config: Config): void {
  const opts: SidecarOptions = {
    python: config.python ?? 'python3', cwd: config.sidecarDir, timeoutMs: config.timeoutMs ?? 300_000,
    ...(config.dsn === undefined ? {} : { dsn: config.dsn }),
  }
  const only = config.tools?.length ? new Set(config.tools) : null
  const omit = config.omitKeys?.length ? new Set(config.omitKeys) : null
  for (const spec of SPECS) {
    if (only && !only.has(spec.name)) continue
    ctx.tools.register(defineTool({
      name: spec.name,
      description: spec.description,
      parameters: spec.parameters,
      output: { schema: { type: 'string' }, render: (_args, result) => [{ type: 'text', text: result }] },
      isConcurrencySafe: () => spec.readOnly,
      async execute(args, exec) {
        const res = await runSidecar(opts, spec.name, args as Record<string, unknown>, exec.signal)
        if (!res.ok) throw new Error(`${spec.name}: ${res.error}`)
        return JSON.stringify(omit ? prune(res.result, omit) : res.result)
      },
    }))
  }
}
