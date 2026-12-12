// Ask "+" > Upload files: save one PDF under the sidecar's inputs, register it on the project with the sidecar's own
// Spec 03 import tool (dpr_setup_import = dpr_register + document classification), then run dpr_ingest in the
// background so the document becomes citable. Glue only: every step is an existing sidecar dpr_* tool.
// POST /upload            body = PDF bytes, header x-file-name -> {ok, id, file, revision_id, doc_type, status:'reading'}
// GET  /upload/status?id= -> {ok, id, file, status: 'reading'|'ready'|'failed', pages?, error?}
import {mkdirSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';

export const MAX_UPLOAD_BYTES = 80 * 1024 * 1024;
const jobs = new Map();

/** Upload root: HYPERION_UPLOAD_DIR, else <HYPERION_IMPORT_ROOT or the sidecar's default root>/src/inputs/uploads. */
export const uploadRoot = (env = process.env) => env.HYPERION_UPLOAD_DIR || join(env.HYPERION_IMPORT_ROOT || '/data/home/saarthi', 'src/inputs/uploads');

/** A safe PDF file name: last path segment, no control or path characters, ends in .pdf. */
export function safeName(raw) {
  let n = '';
  try { n = decodeURIComponent(String(raw ?? '')); } catch { n = String(raw ?? ''); }
  n = n.split(/[\\/]/).pop().replace(/[^\w .()&,+-]/g, '_').replace(/^\.+/, '').trim().slice(0, 140);
  if (!n) n = 'upload.pdf';
  return /\.pdf$/i.test(n) ? n : `${n}.pdf`;
}

export const isPdf = buf => buf.length > 5 && buf.subarray(0, 5).toString('latin1') === '%PDF-';

/**
 * Save + register now, ingest in the background. run(name, args, timeoutMs?) is the bridge's sidecar call.
 * @returns [status, body]
 */
export async function startUpload(buf, rawName, project, run, {root = uploadRoot(), now = Date.now()} = {}) {
  if (!project) return [400, {ok: false, error: 'no project selected'}];
  if (!buf?.length) return [400, {ok: false, error: 'empty file'}];
  if (buf.length > MAX_UPLOAD_BYTES) return [413, {ok: false, error: 'file is larger than 80 MB'}];
  if (!isPdf(buf)) return [415, {ok: false, error: 'only PDF files can be uploaded'}];
  const file = safeName(rawName);
  const id = `${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const folder = join(root, project, id);
  mkdirSync(folder, {recursive: true});
  writeFileSync(join(folder, file), buf);
  const reg = await run('dpr_setup_import', {project, folder});
  const doc = reg?.ok ? (reg.result?.documents ?? [])[0] : null;
  if (!doc || doc.error || !doc.revision_id) {
    const error = String(doc?.error ?? reg?.error ?? 'could not register the PDF').slice(0, 200);
    jobs.set(id, {id, file, status: 'failed', error});
    return [400, {ok: false, id, file, error}];
  }
  const job = {id, file, project, revision_id: doc.revision_id, doc_type: doc.doc_type ?? null, new: !!doc.new, status: 'reading', started: now};
  jobs.set(id, job);
  // Ingest can take minutes on a long report: never block the request on it.
  void run('dpr_ingest', {revision_id: doc.revision_id}, 30 * 60_000).then(env => {
    if (env?.ok) Object.assign(job, {status: 'ready', pages: env.result?.pages ?? env.result?.page_count ?? null});
    else Object.assign(job, {status: 'failed', error: String(env?.error ?? 'ingest failed').slice(0, 200)});
  });
  return [200, {ok: true, ...job}];
}

/** @returns [status, body] */
export function uploadStatus(id) {
  const job = jobs.get(String(id ?? ''));
  return job ? [200, {ok: true, ...job}] : [404, {ok: false, error: 'unknown upload'}];
}
