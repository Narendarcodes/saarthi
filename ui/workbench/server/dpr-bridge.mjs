// Dev-only local bridge: Ask sidebar -> read-only dpr_* tools in the Python sidecar.
// Enabled only when HYPERION_SIDECAR_DIR is set; loopback callers only; no shell. Optional LLM (A14):
// POST /ask runs llm-ask.mjs only when HYPERION_LLM_BASE_URL + HYPERION_LLM_MODEL are set.
// Same argv contract as plugins/dsh-dpr-extract/plugin/src/sidecar.ts.
import {execFile} from 'node:child_process';
import {makeToolWorker} from './toolWorker.mjs';
import {createReadStream, mkdtempSync, readFileSync, rmSync, statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {askLlm, llmConfig, llmState, probeLlm} from './llm-ask.mjs';
import {askDsh, dshConfig, DSH_PRESET} from './dsh-ask.mjs';
import {startUpload, uploadStatus, MAX_UPLOAD_BYTES} from './upload.mjs';
import {handleBoq, registerBoqWorkbook} from './boq.mjs';
import {handleReview} from './review.mjs';
import {askLogArgs} from './asklog.mjs';
import {draftLetter} from './letter-llm.mjs';
import {handleSetup} from './setup.mjs';
import {isJobsUrl, makeJobs, spawnPythonRunner} from './jobs.mjs';
import {deprecationHeaders, makeProjectCheck, requirementArgs, scopeReviewUrl, scopeSetupRequest, scopeToolArgs, splitProjectPath} from './projectPath.mjs';
import {handleKb} from './kb.mjs';
import {authEnabled, gate, login, logout, sessionFrom, publicUser, updateProfile, changePassword, listAccounts, createAccount, setRole, setDisabled, resetPassword, unlockAccount} from './auth.mjs';
import {describe as describeSettings, mutate as mutateSettings} from './settings.mjs';
import {detect} from './models.mjs';
import {directory as llmDirectory, discoverModels} from './llm-providers.mjs';
import {set as setCredential, unset as unsetCredential} from './credentials.mjs';

export const ASK_TOOLS = ['dpr_findings', 'dpr_standards_search', 'dpr_evidence_search', 'dpr_facts', 'dpr_boq_findings', 'dpr_boq_items'];
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

// Spec 08 T8.3: long-lived tool servers per sidecar dir; SAARTHI_WORKER=0 keeps the old process-per-call path.
// #24 review: one server answers one request at a time, so heavy tools (embedding search, the /snapshot export) run
// on a second server ("heavy" lane) and never hold up fast lookups. Each tool has its own timeout.
export const HEAVY_TOOLS = new Set(['dpr_standards_search', 'dpr_evidence_search', '__export_workbench']);
export const DEFAULT_TOOL_TIMEOUT_MS = 120_000;
export const TOOL_TIMEOUT_MS = Object.freeze({
  dpr_catalog: 30_000, dpr_facts: 30_000, dpr_findings: 30_000, dpr_ask_log: 15_000,
  dpr_standards_search: 60_000, dpr_evidence_search: 60_000, __export_workbench: 180_000,
});
export const toolLane = name => (HEAVY_TOOLS.has(name) ? 'heavy' : 'fast');
export const toolTimeoutMs = name => TOOL_TIMEOUT_MS[name] ?? DEFAULT_TOOL_TIMEOUT_MS;
const workers = new Map();
const jobRunners = new Map();
/** Stops every tool server this process started (tests, shutdown). */
export function stopWorkers() { for (const w of workers.values()) w.stop(); workers.clear(); }
function workerFor(cwd, lane) {
  const key = `${lane}\u0000${cwd}`;
  if (!workers.has(key)) workers.set(key, makeToolWorker({cwd}));
  return workers.get(key);
}
// Spec 14: a call that asks for longer than its tool's worker timeout (BOQ check, cell render, ingest) runs as its own process.
function runTool(cwd, name, args, timeout) {
  if (process.env.SAARTHI_WORKER !== '0' && !(timeout > toolTimeoutMs(name))) return workerFor(cwd, toolLane(name)).call(name, args, {timeoutMs: toolTimeoutMs(name)});
  return runToolOnce(cwd, name, args, timeout ?? toolTimeoutMs(name));
}

function runToolOnce(cwd, name, args, timeout = toolTimeoutMs(name)) {
  return new Promise(resolve => {
    execFile(process.env.HYPERION_PYTHON || 'python3', ['-m', 'hyperion_extract.cli', 'tool', name, JSON.stringify(args)],
      {cwd, timeout, maxBuffer: 32 * 1024 * 1024, windowsHide: true}, (err, stdout) => {
        const line = String(stdout).trim().split('\n').pop() || '';
        try {
          const env = JSON.parse(line);
          if (env && typeof env === 'object' && 'ok' in env) return resolve(env);
        } catch { /* fall through */ }
        resolve({ok: false, tool: name, error: `sidecar failed${err ? `: ${err.message.split('\n')[0]}` : ''}`});
      });
  });
}

/**
 * Ask answer: the DSH agent runtime with the `saarthi` preset first (dsh-ask.mjs); the direct llm-ask.mjs loop only
 * when DSH is not configured or its run fails. RUN_FINISHED says which path answered (runtime, preset, fallback).
 */
export async function askAnswer(q, ctx, run, cfg, emit = () => {}, {dsh = dshConfig(), dshAsk = askDsh, llmAsk = askLlm} = {}) {
  let fallback = dsh ? null : 'DSH runtime not configured';
  if (dsh) {
    try { return await dshAsk(q, ctx, run, {cfg, dsh, emit}); }
    catch (e) {
      fallback = String(e?.message ?? e).slice(0, 200);
      console.log(`[ask] DSH saarthi preset failed, falling back to the direct model loop: ${fallback}`);
      emit({type: 'STEP_STARTED', step: 'DSH runtime unavailable, answering on the direct model path', round: 99});
    }
  }
  const tag = ev => (ev.type === 'RUN_STARTED' || ev.type === 'RUN_FINISHED' ? {...ev, runtime: 'direct', fallback} : ev);
  const out = await llmAsk(q, ctx, run, {cfg, emit: ev => emit(tag(ev))});
  return {...out, runtime: 'direct', fallback};
}

/** Evidence viewer: id = core.document_revisions.id (UUID). The sidecar returns only a registered storage path. */
export const DOC_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function sidecarDocPath(cwd, id, project = null) {
  return new Promise(resolve => {
    execFile(process.env.HYPERION_PYTHON || 'python3', ['-m', 'hyperion_extract.cli', 'doc-path', id, ...(project ? ['--project', project] : [])],
      {cwd, timeout: 30_000, windowsHide: true}, (_err, stdout) => {
        try {
          const env = JSON.parse(String(stdout).trim().split('\n').pop() || '');
          resolve(env?.ok && typeof env.path === 'string' ? env.path : null);
        } catch { resolve(null); }
      });
  });
}

const DOC_TYPES = {'.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation'};
/** Content type of a registered source by its extension (PDF unless it is an Office source). */
export const docContentType = path => DOC_TYPES[String(path).toLowerCase().match(/\.[a-z]+$/)?.[0] ?? ''] ?? 'application/pdf';

/** GET /doc/<id>: stream the registered PDF. 404 for a malformed id (incl. any path), unknown id or missing file. */
export async function serveDoc(url, res, resolvePath) {
  const id = decodeURIComponent(String(url).slice('/doc/'.length).split('?')[0]);
  if (!DOC_ID.test(id)) return send(res, 404, {ok: false, error: 'unknown document'});
  const path = await resolvePath(id);
  let size;
  try { const st = path ? statSync(path) : null; size = st?.isFile() ? st.size : undefined; } catch { size = undefined; }
  if (size === undefined) return send(res, 404, {ok: false, error: 'unknown document'});
  res.statusCode = 200;
  const type = docContentType(path);
  res.setHeader('content-type', type);
  if (type !== 'application/pdf') res.setHeader('content-disposition', 'attachment');  // a workbook downloads; it has no page viewer
  res.setHeader('content-length', String(size));
  res.setHeader('cache-control', 'no-store');
  createReadStream(path).pipe(res);
}

/** Stream a picture a sidecar tool wrote (Spec 14 G2 cell render). 404 unless it is an existing .png file. */
export function servePicture(res, file, type) {
  let size;
  try { const st = typeof file === 'string' && file.endsWith('.png') ? statSync(file) : null; size = st?.isFile() ? st.size : undefined; } catch { size = undefined; }
  if (size === undefined) return send(res, 404, {ok: false, error: 'picture not found'});
  res.statusCode = 200;
  res.setHeader('content-type', type);
  res.setHeader('content-length', String(size));
  res.setHeader('cache-control', 'no-store');
  createReadStream(file).pipe(res);
}

function send(res, code, body) {
  res.statusCode = code;
  res.setHeader('content-type', 'application/json');
  res.setHeader('cache-control', 'no-store');
  res.end(JSON.stringify(body));
}

/** Live snapshot (findings + extraction status) straight from the engine: the same JSON export-workbench writes. */
function liveSnapshot(cwd, project) {
  if (process.env.SAARTHI_WORKER !== '0') { // Spec 08 T8.3b: same export, served by the long-lived tool server
    return workerFor(cwd, toolLane('__export_workbench')).call('__export_workbench', {project}, {timeoutMs: toolTimeoutMs('__export_workbench')}).then(env => (env.ok && env.result && typeof env.result === 'object' ? env.result : null));
  }
  return new Promise(resolve => {
    const dir = mkdtempSync(join(tmpdir(), 'hy-snap-'));
    const out = join(dir, 'snapshot.json');
    execFile(process.env.HYPERION_PYTHON || 'python3', ['-m', 'hyperion_extract.cli', 'export-workbench', project, out],
      {cwd, timeout: 120_000, windowsHide: true}, err => {
        let snap = null;
        try { if (!err) snap = JSON.parse(readFileSync(out, 'utf8')); } catch { snap = null; }
        rmSync(dir, {recursive: true, force: true});
        resolve(snap);
      });
  });
}

/**
 * DNS-rebinding guard: the API answers only when the Host header names this machine. A page on another site can
 * point its own hostname at 127.0.0.1, so a loopback socket alone does not prove the caller is the workbench.
 * Allowed: localhost, 127.0.0.1, [::1], the SAARTHI_HOST bind address, and SAARTHI_ALLOWED_HOSTS (comma list). Any port.
 */
export function hostAllowed(hostHeader, env = process.env) {
  const raw = String(hostHeader || '').trim().toLowerCase();
  if (!raw) return false;
  const name = raw.startsWith('[') ? raw.slice(0, raw.indexOf(']') + 1) : raw.replace(/:\d+$/, '');
  const ok = new Set(['localhost', '127.0.0.1', '[::1]']);
  const bind = String(env.SAARTHI_HOST || '').trim().toLowerCase();
  if (bind && bind !== '0.0.0.0' && bind !== '::') ok.add(bind.includes(':') && !bind.startsWith('[') ? `[${bind}]` : bind);
  for (const h of String(env.SAARTHI_ALLOWED_HOSTS || '').split(',')) if (h.trim()) ok.add(h.trim().toLowerCase());
  return ok.has(name);
}
/** Officer identity recorded on every decision (W4). Set by whoever runs the bridge, never by the page. */
/** CSRF stop-gap for POSTs: x-saarthi-client: workbench, and Origin (when sent) must match Host. */
export function postAllowed(h) {
  if (String(h['x-saarthi-client'] || '') !== 'workbench') return false;
  const origin = h.origin;
  if (!origin) return true;
  try { const host = new URL(origin).host; return host === h.host || host === h['x-forwarded-host']; } catch { return false; }
}
export const reviewerName = () => (process.env.HYPERION_REVIEWER || '').trim() || 'Unidentified';
/** Spec 08 T8.7: who a write is recorded as. Sign-in on: the session's display name + its username as the id.
 *  Sign-in off: HYPERION_REVIEWER (or Unidentified) and no id. The page never chooses either. */
export function actorFrom(headers, authOn = authEnabled()) {
  const s = authOn ? sessionFrom(headers) : null;
  return s ? {name: s.name || s.username, id: s.username} : {name: reviewerName(), id: null};
}

/** Vite plugin. Health: GET /api/dpr/health. Live data: GET /api/dpr/snapshot (findings), GET /api/dpr/catalog (standards, rules, documents, runs, models). Decisions (W4): GET|POST /api/dpr/review. Spec 02: GET /api/dpr/project-facts, GET /api/dpr/activity, POST /api/dpr/ask-log. Spec 06: POST /api/dpr/letter-draft. Spec 14: GET /api/dpr/boq, POST /api/dpr/boq-run, GET /api/dpr/boq-cell[.png]?ref=. Call: POST /api/dpr/tool {name, args}. Source PDF: GET /api/dpr/doc/<revision id>. */
/**
 * Spec 08 T8.1: the /api/dpr handler as a plain (req, res) function, so a standalone server can mount the same
 * code the Vite plugin uses. `req.url` is the path after /api/dpr (connect strips the mount prefix). No behaviour change.
 */
export function createApi({cwd = process.env.HYPERION_SIDECAR_DIR} = {}) {
  const known = makeProjectCheck(() => runTool(cwd, 'dpr_setup_projects', {}));
  // Owner 13 Dec 2026: the BOQ workbook is registered in the project's document catalog at start-up (hash-keyed, idempotent).
  if (cwd && process.env.HYPERION_PROJECT) void registerBoqWorkbook(process.env.HYPERION_PROJECT, (n, a) => runTool(cwd, n, a)).catch(() => null);
  // Spec 08 T8.5: /p/:project/<route> is checked against the registry and handled with that project; the old
  // unscoped routes use HYPERION_PROJECT and carry a Deprecation header. Job routes check their project themselves.
  const api = async (req, res) => {
    const sp = isJobsUrl(req.url) ? null : splitProjectPath(req.url);
    if (!sp) {
      for (const [k, v] of Object.entries(deprecationHeaders(req.url, process.env.HYPERION_PROJECT))) res.setHeader(k, v);
      return handle(req, res, {project: process.env.HYPERION_PROJECT || '', scoped: false});
    }
    if (!LOOPBACK.has(req.socket.remoteAddress || '')) return send(res, 403, {ok: false, error: 'loopback only'});
    if (!hostAllowed(req.headers.host)) return send(res, 403, {ok: false, error: 'host not allowed'});
    if (!cwd) return send(res, 404, {ok: false, error: 'bridge disabled: HYPERION_SIDECAR_DIR not set'});
    const denied = gate(req.method, sp.rest, req.headers);  // signed-out callers learn nothing about which projects exist
    if (denied) return send(res, denied[0], denied[1]);
    const ok = await known(sp.project);
    if (ok === null) return send(res, 502, {ok: false, error: 'sidecar unavailable'});
    if (!ok) return send(res, 404, {ok: false, error: 'unknown project'});
    req.url = sp.rest;
    return handle(req, res, {project: sp.project, scoped: true});
  };
  const handle = (req, res, scope) => {
    if (!LOOPBACK.has(req.socket.remoteAddress || '')) return send(res, 403, {ok: false, error: 'loopback only'});
    if (!hostAllowed(req.headers.host)) return send(res, 403, {ok: false, error: 'host not allowed'});
    if (!cwd) return send(res, 404, {ok: false, error: 'bridge disabled: HYPERION_SIDECAR_DIR not set'});
    // Audit P0-4 stop-gap: every write/POST must carry the workbench header and come from this origin.
    // A cross-site form or fetch cannot set a custom header without a CORS preflight, which we never grant.
    if (req.method !== 'GET' && req.method !== 'HEAD' && !postAllowed(req.headers)) return send(res, 403, {ok: false, error: 'workbench header or origin check failed'});
    // Spec 05: local sign-in. who() = the signed-in name (or HYPERION_REVIEWER when sign-in is off).
    const who = () => actorFrom(req.headers).name;
    const whoId = () => actorFrom(req.headers).id;
    const readBody = fn => { let b = ''; req.on('data', c => { b += c; if (b.length > 8192) req.destroy(); }); req.on('end', () => fn(b)); };
    if (req.url === '/auth/me') return send(res, 200, {ok: true, enabled: authEnabled(), user: sessionFrom(req.headers) ? publicUser(sessionFrom(req.headers)) : null});
    if (req.method === 'POST' && req.url === '/auth/logout') { res.setHeader('set-cookie', logout(req.headers)); return send(res, 200, {ok: true}); }
    if (req.method === 'POST' && req.url === '/auth/login') {
      return readBody(b => {
        let j; try { j = JSON.parse(b); } catch { return send(res, 400, {ok: false, error: 'bad json'}); }
        const r = login(j?.identifier ?? j?.name, j?.password);
        if (!r.ok) return send(res, 401, r);
        res.setHeader('set-cookie', r.cookie);
        send(res, 200, {ok: true, user: r.user});
      });
    }
    const denied = gate(req.method, req.url, req.headers);
    if (denied) return send(res, denied[0], denied[1]);
    // saarthi-accounts: My account. Needs sign-in on; acts only on the signed-in user.
    if (req.url === '/account' || req.url.startsWith('/account/')) {
      const me = sessionFrom(req.headers);
      if (!authEnabled() || !me) return send(res, 409, {ok: false, error: 'sign-in is off: add the first Admin in Settings > Accounts'});
      if (req.method === 'GET' && req.url === '/account') return send(res, 200, {ok: true, user: publicUser(me)});
      if (req.method === 'POST' && (req.url === '/account/profile' || req.url === '/account/password')) {
        return readBody(b => {
          let j; try { j = JSON.parse(b); } catch { return send(res, 400, {ok: false, error: 'bad json'}); }
          try {
            if (req.url === '/account/profile') return send(res, 200, {ok: true, user: updateProfile(me.username, {name: j?.name, email: j?.email})});
            changePassword(me.username, j?.current, j?.next, {keepToken: me.token});
            send(res, 200, {ok: true});
          } catch (e) { send(res, 400, {ok: false, error: e.message}); }
        });
      }
      return send(res, 404, {ok: false, error: 'unknown account route'});
    }
    // saarthi-accounts slice 2: Admin accounts (gate() + roleFor make every /accounts route Admin-only when sign-in is on).
    // With sign-in off the list is empty and the only allowed write is adding the first account, which must be an Admin.
    if (req.url === '/accounts' || req.url.startsWith('/accounts/')) {
      if (req.method === 'GET' && req.url === '/accounts') return send(res, 200, {ok: true, enabled: authEnabled(), accounts: listAccounts()});
      const m = /^\/accounts(?:\/([^/]+)\/(role|disable|reset-password|unlock))?$/.exec(req.url);
      if (req.method !== 'POST' || !m) return send(res, 404, {ok: false, error: 'unknown accounts route'});
      const me = sessionFrom(req.headers);
      // review C1/M3: enforce here too, not only via gate()/roleFor. Sign-in on: an Admin session is required.
      // Sign-in off (no accounts): the only write is adding the first account.
      if (authEnabled()) { if (me?.role !== 'admin') return send(res, 403, {ok: false, error: 'Admin only'}); }
      else if (m[1]) return send(res, 409, {ok: false, error: 'sign-in is off: add the first Admin first'});
      return readBody(b => {
        let j; try { j = b ? JSON.parse(b) : {}; } catch { return send(res, 400, {ok: false, error: 'bad json'}); }
        try {
          if (!m[1]) return send(res, 200, {ok: true, user: createAccount({username: j?.username, email: j?.email, name: j?.name, role: j?.role, password: j?.password})});
          const who = decodeURIComponent(m[1]);
          if (m[2] === 'role') return send(res, 200, {ok: true, user: setRole(who, j?.role)});
          if (m[2] === 'disable') return send(res, 200, {ok: true, user: setDisabled(who, j?.disabled, {by: me?.username})});
          if (m[2] === 'reset-password') return send(res, 200, resetPassword(who, j?.password));
          send(res, 200, unlockAccount(who));
        } catch (e) { send(res, e.status ?? 400, {ok: false, error: e.message}); }
      });
    }
    // t12: settings document (Hyperion ui-settings describe/mutate). Role = signed-in role, Admin when sign-in is off.
    const settingsRole = () => (authEnabled() ? sessionFrom(req.headers)?.role ?? 'reviewer' : 'admin');
    if (req.method === 'GET' && req.url === '/settings') return send(res, 200, {ok: true, settings: describeSettings(settingsRole())});
    if (req.method === 'POST' && req.url === '/settings/mutate') {
      return readBody(b => {
        let j; try { j = JSON.parse(b); } catch { return send(res, 400, {ok: false, error: 'bad json'}); }
        const [code, body] = mutateSettings(j, settingsRole());
        send(res, code, body);
      });
    }
    // Spec 05: Model Hub auto-detect (read for anyone signed in; switching the model is Admin only via gate()).
    if (req.method === 'GET' && req.url === '/models/detect') return void detect().then(d => send(res, 200, {ok: true, result: {servers: d}}));
    // t11: Settings > Models (Admin; gate() enforces). Provider directory joined with credential status (no values).
    if (req.method === 'GET' && req.url === '/llm/providers') return void llmDirectory().then(d => send(res, 200, {ok: true, result: d}));
    if (req.method === 'POST' && ['/llm/discover', '/credentials/set', '/credentials/unset'].includes(req.url)) {
      return readBody(async b => {
        let j; try { j = JSON.parse(b); } catch { return send(res, 400, {ok: false, error: 'bad json'}); }
        const [c, o] = req.url === '/llm/discover' ? await discoverModels(j)
          : req.url === '/credentials/set' ? setCredential(j?.ref, j?.value) : unsetCredential(j?.ref);
        send(res, c, o);
      });
    }
    if (req.method === 'GET' && req.url === '/health') {
      return void probeLlm().then(p => send(res, 200, {ok: true, project: scope.project || null,
        edition: process.env.HYPERION_STD_EDITION || 'IRC:37-2018', tools: ASK_TOOLS, ...(st => ({llm: st.cfg?.model ?? st.model ?? null, llm_local: st.cfg ? st.cfg.local : null, llm_ok: st.blocked ? false : p.ok, llm_reason: st.blocked ?? p.reason}))(llmState()),
        runtime: dshConfig() ? `dsh:${DSH_PRESET}` : 'direct', upload: true,
        review: true, reviewer: who(), auth: authEnabled(), embed: process.env.HYPERION_EMBED_MODEL || null}));
    }
    if (req.method === 'GET' && req.url?.startsWith('/doc/')) return serveDoc(req.url, res, id => sidecarDocPath(cwd, id, scope.scoped ? scope.project : null));  // #26: path project owns the doc
    const project = scope.project;
    if (req.method === 'GET' && (req.url === '/snapshot' || req.url === '/catalog')) {
      if (!project) return send(res, 404, {ok: false, error: 'HYPERION_PROJECT not set'});
      // Project load: (re)register the configured BOQ workbook first (no-op when its hash is in the catalog), so a DB restore never loses it.
      if (req.url === '/catalog') return void registerBoqWorkbook(project, (n, a) => runTool(cwd, n, a)).catch(() => null)
        .then(() => runTool(cwd, 'dpr_catalog', {project})).then(env => send(res, env.ok ? 200 : 502, env));
      return void liveSnapshot(cwd, project).then(snap => (snap ? send(res, 200, snap) : send(res, 502, {ok: false, error: 'export failed'})));
    }
    // Spec 02: project identity facts (AC2.1) and the activity/telemetry log (AC2.10), read-only.
    if (req.method === 'GET' && (req.url === '/project-facts' || req.url === '/activity')) {
      if (!project) return send(res, 404, {ok: false, error: 'HYPERION_PROJECT not set'});
      const call = req.url === '/activity' ? ['dpr_activity', {project}] : ['dpr_facts', {project, prefix: 'project.'}];
      return void runTool(cwd, call[0], call[1]).then(env => send(res, env.ok ? 200 : 502, env));
    }
    // Spec 14: BOQ cost check results (GET /boq) and re-run (POST /boq-run) for the Evaluation Centre BOQ tab.
    const boq = handleBoq(req.method, req.url, project, (n, a, t) => runTool(cwd, n, a, t));
    if (boq) return void boq.then(([code, out, type]) => (type ? servePicture(res, out.file, type) : send(res, code, out)));
    // Spec 02 AC2.11: an Ask question + answer summary + sources goes to the review log. Reviewer and project from the bridge.
    if (req.method === 'POST' && req.url === '/ask-log') {
      let body = '';
      req.on('data', c => { body += c; if (body.length > 65536) req.destroy(); });
      req.on('end', async () => {
        let b;
        try { b = JSON.parse(body); } catch { return send(res, 400, {ok: false, error: 'bad json'}); }
        const a = askLogArgs(b, who(), project);
        if (!a.ok) return send(res, 400, a);
        const env = await runTool(cwd, 'dpr_ask_log', a.args);
        send(res, env.ok ? 200 : 502, env);
      });
      return;
    }
    // Spec 06: the observation letter's narrative drafted by the configured model under the No-source-no-claim guard.
    // The page sends the structured observations it built from stored findings; the draft is logged (model, ms, tokens).
    if (req.method === 'POST' && req.url === '/letter-draft') {
      const {cfg, blocked} = llmState(process.env, 'letter');
      let body = '';
      req.on('data', c => { body += c; if (body.length > 400_000) req.destroy(); });
      req.on('end', async () => {
        let b;
        try { b = JSON.parse(body); } catch { return send(res, 400, {ok: false, error: 'bad json'}); }
        if (!cfg) return send(res, 200, {ok: false, offline: true, error: blocked ?? 'no LLM configured'});
        const p = await probeLlm();
        if (p.ok === false) return send(res, 200, {ok: false, offline: true, model: cfg.model, error: p.reason});
        const log = extra => runTool(cwd, 'dpr_ask_log', {...askLogArgs({question: 'Draft observation letter', mode: 'model', model: cfg.model, tools: ['letter_draft'], ...extra}, who(), project).args});
        try {
          const out = await draftLetter(b, {cfg});
          await log({answer: (out.summary.find(x => x.verified)?.text ?? '').slice(0, 600) || `Letter drafted (${out.dropped} sentences dropped)`, ms: out.ms, tokens: out.tokens});
          send(res, 200, {ok: true, ...out});
        } catch (e) {
          const error = String(e?.message ?? e).slice(0, 200);
          await log({error});
          send(res, 200, {ok: false, model: cfg.model, error});
        }
      });
      return;
    }
    if (req.method === 'POST' && req.url === '/ask') {
      const {cfg, blocked} = llmState();
      if (!cfg) return send(res, blocked ? 403 : 404, {ok: false, error: blocked ?? 'no LLM configured'});
      let body = '';
      req.on('data', c => { body += c; if (body.length > 65536) req.destroy(); });
      req.on('end', async () => {
        let q;
        try { q = String(JSON.parse(body).question ?? '').trim(); } catch { return send(res, 400, {ok: false, error: 'bad json'}); }
        const ctx = {project: scope.project || null, edition: process.env.HYPERION_STD_EDITION || 'IRC:37-2018'};
        const run = (n, a) => runTool(cwd, n, a);
        if (String(req.headers.accept || '').includes('application/x-ndjson')) {
          // Phase 2: stream AG-UI-named events as NDJSON so the sidebar shows real steps while the model works.
          res.statusCode = 200;
          res.setHeader('content-type', 'application/x-ndjson');
          res.setHeader('cache-control', 'no-store');
          const emit = ev => res.write(JSON.stringify(ev) + '\n');
          try { await askAnswer(q, ctx, run, cfg, emit); }
          catch (e) { emit({type: 'RUN_ERROR', error: String(e?.message ?? e)}); }
          return res.end();
        }
        try { send(res, 200, {ok: true, ...(await askAnswer(q, ctx, run, cfg))}); }
        catch (e) { send(res, 200, {ok: false, error: String(e?.message ?? e)}); }
      });
      return;
    }
    if (req.url === '/requirements') {
      // Dynamic IRC requirements: GET latest expert decision per requirement; POST {req_id, action, reason} records one.
      if (req.method === 'GET') return void runTool(cwd, 'dpr_requirement_decisions', requirementArgs(scope)).then(env => send(res, env.ok ? 200 : 502, env));
      let body = '';
      req.on('data', c => { body += c; if (body.length > 16384) req.destroy(); });
      req.on('end', async () => {
        let b;
        try { b = JSON.parse(body); } catch { return send(res, 400, {ok: false, error: 'bad json'}); }
        const env = await runTool(cwd, 'dpr_requirement_review', {...(scope.project ? {project: scope.project} : {}), req_id: String(b.req_id ?? ''), action: String(b.action ?? ''), reason: b.reason ? String(b.reason).slice(0, 500) : undefined, reviewer: who(), ...(whoId() ? {reviewer_id: whoId()} : {})});
        send(res, env.ok ? 200 : 400, env);
      });
      return;
    }
    // Spec 04: Knowledge Base import (IRC / MoRTH) + expert Confirm / Reject on rules.
    if (req.url === '/kb' || req.url?.startsWith('/kb?')) {
      let body = '';
      req.on('data', c => { body += c; if (body.length > 16384) req.destroy(); });
      req.on('end', async () => {
        const [code, out] = await handleKb(req.method, req.url, body, who(), project, (n, a) => runTool(cwd, n, a), whoId());
        send(res, code, out);
      });
      return;
    }
    // Spec 08 T8.4: background jobs with progress and cancel (one runner process per job).
    if (isJobsUrl(req.url)) {
      if (!jobRunners.has(cwd)) jobRunners.set(cwd, makeJobs({run: (n, a) => runTool(cwd, n, a), spawnRunner: spawnPythonRunner(cwd)}));
      let body = '';
      req.on('data', c => { body += c; if (body.length > 16384) req.destroy(); });
      req.on('end', async () => {
        const [code, out] = await jobRunners.get(cwd).handle(req.method, req.url, body, who());
        send(res, code, out);
      });
      return;
    }
    // Spec 03: New project flow (create, import + classify, officer type changes, completeness).
    if (req.url === '/setup' || req.url?.startsWith('/setup/') || req.url?.startsWith('/setup?')) {
      let body = '';
      req.on('data', c => { body += c; if (body.length > 16384) req.destroy(); });
      req.on('end', async () => {
        const [url, scopedBody, bad] = scopeSetupRequest(req.url, body, scope);  // #26
        if (bad) return send(res, 400, {ok: false, error: bad});
        const [code, out] = await handleSetup(req.method, url, scopedBody, who(), (n, a) => runTool(cwd, n, a));
        send(res, code, out);
      });
      return;
    }
    if (req.url === '/review' || req.url?.startsWith('/review?')) {
      const [reviewUrl, bad] = scopeReviewUrl(req.url, scope);
      if (bad) return send(res, 400, {ok: false, error: bad});
      req.url = reviewUrl;
      // W4: the only write path. Ask (/tool) stays read-only; dpr_review is reachable only from here.
      let body = '';
      req.on('data', c => { body += c; if (body.length > 65536) req.destroy(); });
      req.on('end', async () => {
        const [code, out] = await handleReview(req.method, req.url, body, who(), (n, a) => runTool(cwd, n, a), whoId(), scope.scoped ? scope.project : null);
        send(res, code, out);
      });
      return;
    }
    if (req.method === 'GET' && req.url?.startsWith('/upload/status')) {
      return send(res, ...uploadStatus(new URL(req.url, 'http://x').searchParams.get('id')));
    }
    if (req.method === 'POST' && req.url === '/upload') {
      // Ask "+" > Upload files: raw PDF body; register now, ingest in the background (upload.mjs).
      const chunks = []; let size = 0;
      req.on('data', c => { size += c.length; if (size > MAX_UPLOAD_BYTES) { send(res, 413, {ok: false, error: 'file is larger than 80 MB'}); req.destroy(); } else chunks.push(c); });
      req.on('end', async () => {
        if (size > MAX_UPLOAD_BYTES) return;
        try { send(res, ...(await startUpload(Buffer.concat(chunks), req.headers['x-file-name'], project, (n, a, t) => runTool(cwd, n, a, t)))); }
        catch (e) { send(res, 500, {ok: false, error: String(e?.message ?? e).slice(0, 200)}); }
      });
      return;
    }
    if (req.method !== 'POST' || req.url !== '/tool') return send(res, 404, {ok: false, error: 'not found'});
    let body = '';
    req.on('data', c => { body += c; if (body.length > 65536) req.destroy(); });
    req.on('end', async () => {
      let msg;
      try { msg = JSON.parse(body); } catch { return send(res, 400, {ok: false, error: 'bad json'}); }
      if (!ASK_TOOLS.includes(msg?.name)) return send(res, 400, {ok: false, error: 'tool not allowed from Ask (read-only tools only)'});
      send(res, 200, await runTool(cwd, msg.name, scopeToolArgs(msg.name, msg.args && typeof msg.args === 'object' ? msg.args : {}, scope)));
    });
  };
  return api;
}

export function dprBridge() {
  return {
    name: 'saarthi-dpr-bridge',
    configureServer(server) {
      server.middlewares.use('/api/dpr', createApi());
    },
  };
}
