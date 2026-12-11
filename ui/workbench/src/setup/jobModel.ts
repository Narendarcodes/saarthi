// Spec 08 T8.4: the setup job as the New project page shows it. Pure, so it is tested without a browser.
export type Job = {id: string; state: 'queued' | 'running' | 'done' | 'failed' | 'cancelled'; progress: number; message: string | null;
  result?: {documents?: {file: string; error?: string}[]} | null; cancel_requested?: boolean};

export const ACTIVE = new Set(['queued', 'running']);
export const POLL_MS = 1000;
/** localStorage key that lets a running import survive a page reload. */
export const jobKey = (project: string) => `saarthi.job.setup_import.${project}`;
export const jobsUrl = (project: string, id?: string, cancel = false) =>
  `/api/dpr/p/${encodeURIComponent(project)}/jobs${id ? `/${id}` : ''}${cancel ? '/cancel' : ''}`;

export function jobLine(j: Job | null): {label: string; done: boolean; errors: string[]} {
  if (!j) return {label: '', done: true, errors: []};
  if (j.state === 'done') return {label: 'Import finished', done: true, errors: (j.result?.documents ?? []).filter(d => d.error).map(d => `${d.file}: ${d.error}`)};
  if (j.state === 'cancelled') return {label: 'Import cancelled. Documents already imported are kept; the one in progress was not saved.', done: true, errors: []};
  if (j.state === 'failed') return {label: 'Import failed', done: true, errors: [j.message ?? 'Import failed']};
  if (j.cancel_requested) return {label: 'Cancelling…', done: false, errors: []};
  return {label: j.state === 'queued' ? 'Waiting to start' : `Importing ${j.message ?? ''}`.trim(), done: false, errors: []};
}
