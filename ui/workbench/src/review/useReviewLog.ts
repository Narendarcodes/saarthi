import {useCallback, useEffect, useState} from 'react';
import type {SnapshotFinding} from '../data/lineage';
import {dprUrl} from '../data/api';
import {byFinding, reviewRequest, type LogDecision, type LogEntry} from './decisions';

export type SidecarStatus = 'checking' | 'online' | 'offline';
export type SaveResult = {ok: true} | {ok: false; offline: boolean; error: string};

type Envelope<T> = {ok: boolean; result?: T; error?: string};

/**
 * The officer decision log, read from and written to the sidecar via the dev bridge (/api/dpr/review).
 * There is deliberately no local fallback: offline means nothing is saved, and the screen says so.
 */
export function useReviewLog(project: string | null) {
  const [status, setStatus] = useState<SidecarStatus>('checking');
  const [reviewer, setReviewer] = useState<string | null>(null);
  const [log, setLog] = useState<Map<string, LogEntry[]>>(new Map());
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const h = (await fetch('/api/dpr/health', {cache: 'no-store'}).then(r => r.json())) as {ok?: boolean; review?: boolean; reviewer?: string};
      if (!h?.ok || !h.review) throw new Error('bridge has no review endpoint');
      setReviewer(h.reviewer ?? null);
      if (!project) { setStatus('online'); return; }
      const env = (await fetch(dprUrl('/review', project), {cache: 'no-store'}).then(r => r.json())) as Envelope<{decisions: LogEntry[]}>;
      if (!env.ok) throw new Error(env.error ?? 'review log unavailable');
      setLog(byFinding(env.result?.decisions ?? []));
      setError(null);
      setStatus('online');
    } catch (e) {
      setError(String((e as Error)?.message ?? e));
      setStatus('offline');
    }
  }, [project]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const save = useCallback(async (f: SnapshotFinding, decision: LogDecision, note: string, observation: string): Promise<SaveResult> => {
    let env: Envelope<unknown>;
    try {
      const r = await fetch(dprUrl('/review', project), {method: 'POST', headers: {'content-type': 'application/json', 'x-saarthi-client': 'workbench'}, body: JSON.stringify(reviewRequest(f, decision, note, observation))});
      env = (await r.json()) as Envelope<unknown>;
    } catch (e) {
      setStatus('offline');
      return {ok: false, offline: true, error: String((e as Error)?.message ?? e)};
    }
    if (!env.ok) {
      const offline = /sidecar failed|bridge disabled/i.test(env.error ?? '');
      if (offline) setStatus('offline');
      return {ok: false, offline, error: env.error ?? 'not saved'};
    }
    await refresh();
    return {ok: true};
  }, [refresh]);

  return {status, reviewer, log, error, refresh, save};
}
