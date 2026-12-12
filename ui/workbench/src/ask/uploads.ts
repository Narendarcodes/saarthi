/**
 * Ask "+" > Upload files (owner 13 Dec 2026): client side of POST /api/dpr/upload. A PDF is registered on the
 * project at once and read (dpr_ingest) in the background; the panel shows each file's status and polls until it
 * is ready to cite. Also the runtime line for "How I got this" (which path answered).
 */
export type UploadStatus = 'uploading' | 'reading' | 'ready' | 'failed';
export type Upload = {key: string; file: string; status: UploadStatus; id?: string; error?: string; docType?: string | null};

/** Status line for one upload. */
export function uploadLabel(u: Pick<Upload, 'status' | 'error'>): string {
  if (u.status === 'uploading') return 'Uploading…';
  if (u.status === 'reading') return 'Being read · you can keep asking';
  if (u.status === 'ready') return 'Ready · Saarthi can cite it';
  return `Not added: ${u.error ?? 'failed'}`;
}

/** Only PDFs go to the bridge; anything else is refused in the panel. */
export const acceptsFile = (f: {name: string; type?: string}) => /\.pdf$/i.test(f.name) || f.type === 'application/pdf';

/** Merge a bridge reply (POST /upload or GET /upload/status) into the upload row. */
export function applyUploadReply(u: Upload, env: {ok?: boolean; id?: string; status?: string; error?: string; doc_type?: string | null} | null): Upload {
  if (!env) return {...u, status: 'failed', error: 'bridge not reachable'};
  if (!env.ok) return {...u, status: 'failed', error: String(env.error ?? 'upload failed'), ...(env.id ? {id: env.id} : {})};
  const status = (['reading', 'ready', 'failed'] as const).find(s => s === env.status) ?? 'reading';
  return {...u, status, ...(env.id ? {id: env.id} : {}), ...(env.error ? {error: env.error} : {}), ...(env.doc_type !== undefined ? {docType: env.doc_type} : {})};
}

/** Which path answered a turn, for the step trace and response details. */
export function runtimeLabel(t: {runtime?: string; preset?: string; fallback?: string | null}): string | null {
  if (t.runtime === 'dsh') return `DSH agent runtime · ${t.preset ?? 'saarthi'} preset`;
  if (t.runtime === 'direct') return t.fallback ? `Direct model path (DSH fallback: ${t.fallback})` : 'Direct model path';
  return null;
}
