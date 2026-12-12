/**
 * Thin glue for the headless runner, which composes no preset roster: select one agent preset
 * for every fresh top-level Agent before its first turn. It calls the registry's own
 * `agentPresets.select` (the call the Web preset picker makes), so the Session log records
 * `agent-preset/selected` and the Agent runs that preset's composition.
 * @module saarthi-select-preset
 */
import type { Context } from '@deepseek-ai/cordis'

export const name = 'saarthi-select-preset'
export const inject = ['agentPresets']

/** Plugin config. */
export interface Config {
  /** Preset id declared on the agent-preset-registry. */
  preset: string
}

/** Select `config.preset` on `agent/created` for fresh, non-subagent Sessions. */
export function apply(ctx: Context, config: Config): void {
  ctx.on('agent/created', async ({ agent, source }) => {
    if (source !== 'startup' || agent.session.header.origin === 'subagent') return
    await ctx.agentPresets.select(agent, config.preset)
  })
}
