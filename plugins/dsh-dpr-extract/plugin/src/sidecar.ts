/**
 * Runs one `dpr_*` tool in the local Python sidecar:
 * `python -m hyperion_extract.cli tool <name> '<json>'`. No shell, no network: the sidecar
 * itself refuses a non-local database (tools.ensure_local_dsn).
 * Pure Node so it can be tested without the DSH runtime.
 */
import { execFile } from 'node:child_process'

/** Where and how the sidecar runs. */
export interface SidecarOptions {
  /** Python executable (default `python3`). */
  python: string
  /** Sidecar directory (`plugins/dsh-dpr-extract/sidecar`), used as cwd. */
  cwd: string
  /** Local Postgres DSN passed as HYPERION_DSN; never logged. */
  dsn?: string
  /** Per-call timeout in ms. */
  timeoutMs: number
}

/** The sidecar's JSON envelope. */
export type SidecarResult =
  | { ok: true; tool: string; result: unknown }
  | { ok: false; tool: string; error: string }

/** Tool names the plugin may call (mirrors sidecar `tools.TOOLS`). */
export const DPR_TOOLS = [
  'dpr_register', 'dpr_ingest', 'std_ingest', 'dpr_facts', 'dpr_evidence_search', 'dpr_standards_search',
  'dpr_applicability', 'dpr_validate', 'dpr_findings', 'dpr_review', 'dpr_extract_status', 'dpr_catalog',
  'dpr_boq_findings', 'dpr_boq_items',
] as const
export type DprToolName = typeof DPR_TOOLS[number]

/** argv for one call; exported for tests. */
export function sidecarArgv(name: DprToolName, args: Record<string, unknown>): string[] {
  if (!(DPR_TOOLS as readonly string[]).includes(name)) throw new Error(`unknown dpr tool ${name}`)
  return ['-m', 'hyperion_extract.cli', 'tool', name, JSON.stringify(args)]
}

/** Run one tool and parse its envelope. Rejects only on spawn/timeout/garbled output. */
export function runSidecar(
  opts: SidecarOptions, name: DprToolName, args: Record<string, unknown>, signal?: AbortSignal,
): Promise<SidecarResult> {
  const env = { ...process.env, ...(opts.dsn === undefined ? {} : { HYPERION_DSN: opts.dsn }) }
  return new Promise((resolve, reject) => {
    execFile(opts.python, sidecarArgv(name, args), {
      cwd: opts.cwd, env, timeout: opts.timeoutMs, maxBuffer: 32 * 1024 * 1024, signal, windowsHide: true,
    }, (err, stdout, stderr) => {
      const text = stdout.trim().split('\n').pop() ?? ''
      try {
        const parsed = JSON.parse(text) as SidecarResult
        if (typeof parsed === 'object' && parsed !== null && 'ok' in parsed) return resolve(parsed)
      } catch { /* fall through */ }
      reject(new Error(`sidecar ${name} failed${err ? `: ${err.message}` : ''}${stderr ? `\n${stderr.slice(-2000)}` : ''}`))
    })
  })
}
