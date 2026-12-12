/**
 * Spec 13 A2 (AC13.6): one deterministic tool call with Stop. Aborting the signal ends the request at
 * once and resolves {stopped: true}; nothing the tool sends afterwards is used. Pure, Node-testable.
 */
import type {ToolCall} from './toolAnswer';
import {dprUrl} from '../data/api.ts';

type Fetch = (url: string, init: RequestInit) => Promise<{json: () => Promise<unknown>}>;
export type ToolOutcome = {ok: true; result: unknown} | {ok: false; error: string} | {stopped: true};

export async function runTool(call: ToolCall, fetchFn: Fetch, signal: AbortSignal): Promise<ToolOutcome> {
  if (signal.aborted) return {stopped: true};
  const stopped = new Promise<ToolOutcome>(res => signal.addEventListener('abort', () => res({stopped: true}), {once: true}));
  const work = (async (): Promise<ToolOutcome> => {
    try {
      const r = await fetchFn(dprUrl('/tool'), {method: 'POST', headers: {'content-type': 'application/json', 'x-saarthi-client': 'workbench'}, body: JSON.stringify(call), signal});
      const env = (await r.json()) as {ok?: boolean; result?: unknown; error?: unknown} | null;
      return env?.ok ? {ok: true, result: env.result} : {ok: false, error: String(env?.error ?? 'tool failed')};
    } catch (e) {
      return signal.aborted ? {stopped: true} : {ok: false, error: String(e)};
    }
  })();
  return Promise.race([work, stopped]);
}

/** Screen-aware suggestions for the empty state (spec 13 A2.2). Each is routed by planQuestion as today. */
export const SCREEN_SUGGESTIONS: Record<string, string[]> = {
  home: ['What should I review first?', 'Which checks failed?', 'Summarise the open findings'],
  'evaluation-centre': ['Why did the checks fail?', 'Which findings are critical?', 'What needs review first?'],
  report: ['Which observations go in the letter?', 'List the open findings', 'Which issues need a decision?'],
  'irc-checks': ['What does IRC:37 say about design traffic?', 'Which clause covers subgrade CBR?', 'As per IRC, what is the design period?'],
};
export const DEFAULT_SUGGESTIONS = ['Why did the checks fail?', 'Which numbers differ between traffic and pavement?', 'What should I review first?'];
export function suggestionsFor(screen: string | undefined): string[] {
  const s = screen === 'register' || screen === 'letter' ? 'report' : screen === 'corridor' || screen === 'review-desk' ? 'evaluation-centre' : screen;
  return (s && SCREEN_SUGGESTIONS[s]) || DEFAULT_SUGGESTIONS;
}
