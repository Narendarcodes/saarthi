/**
 * Spec 13 A2: Ask threads, kept per project in SESSION storage (spec 13 default: gone when the tab
 * closes, so no DPR text stays in the browser after that). Pure, Node-testable with a fake store.
 */
export const THREADS_KEY = 'saarthi.ask.threads';
export const MAX_THREADS = 5;

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
export type Thread<T = unknown> = {id: string; title: string; updated: number; turns: T[]};

const key = (project: string) => `${THREADS_KEY}.${project}`;

/** Thread title: the first question, whitespace collapsed, trimmed to 60 characters. */
export function threadTitle(q: string): string {
  const s = q.replace(/\s+/g, ' ').trim();
  return s.length > 60 ? `${s.slice(0, 59).trimEnd()}…` : s;
}

export function listThreads<T>(store: Store | undefined, project: string): Thread<T>[] {
  try {
    const v = JSON.parse(store?.getItem(key(project)) ?? '[]');
    return Array.isArray(v) ? (v as Thread<T>[]).sort((a, b) => b.updated - a.updated).slice(0, MAX_THREADS) : [];
  } catch {
    return [];
  }
}

/** Insert or update a thread; only the newest MAX_THREADS of this project are kept. */
export function saveThread<T>(store: Store | undefined, project: string, t: Thread<T>): Thread<T>[] {
  const next = [t, ...listThreads<T>(store, project).filter(x => x.id !== t.id)].sort((a, b) => b.updated - a.updated).slice(0, MAX_THREADS);
  try { store?.setItem(key(project), JSON.stringify(next)); } catch { /* storage blocked or full: the chat still works, it is just not kept */ }
  return next;
}

export function clearThreads(store: Store | undefined, project: string): void {
  try { store?.removeItem(key(project)); } catch { /* nothing kept */ }
}

export const lastThread = <T,>(store: Store | undefined, project: string): Thread<T> | null => listThreads<T>(store, project)[0] ?? null;
