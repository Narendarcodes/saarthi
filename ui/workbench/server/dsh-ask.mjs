// Ask on the DSH agent runtime: one `dsh --profile headless --json` run per question with the `saarthi` agent preset
// (plugins/dsh-dpr-extract/preset/saarthi.patch.yml: dpr-checks skill + the four read-only dpr_* tools, no shell/fs/web).
// This module is glue only: it spawns the DSH CLI, maps its run events (session, status, tool_call, tool_result, text,
// final) onto the Ask stream's AG-UI-named events, and builds answer parts with the same source minting and
// components as llm-ask.mjs. The bridge falls back to llm-ask.mjs when this throws.
import {spawn} from 'node:child_process';
import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {componentsFor, mintSources, nextSteps, scopedArgs} from './llm-ask.mjs';
import {groundParts} from './quoted-numbers.mjs';
import {plainText} from './plain-names.mjs';

export const DSH_PRESET = 'saarthi';
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '../../..');
export const PRESET_DIR = join(REPO, 'plugins/dsh-dpr-extract/preset');
const READ_TOOLS = new Set(['dpr_findings', 'dpr_facts', 'dpr_evidence_search', 'dpr_standards_search', 'dpr_boq_findings', 'dpr_boq_items']);

/**
 * Where the DSH CLI runs from: SAARTHI_DSH_ROOT (an installed DSH checkout; default this repo) and SAARTHI_DSH_NODE
 * (Node >= 24.9; default `node`). Null when the checkout has no installed tsx, so the bridge keeps the old path.
 */
export function dshConfig(env = process.env) {
  if (env.SAARTHI_DSH === '0') return null;
  const root = env.SAARTHI_DSH_ROOT || REPO;
  const tsx = join(root, 'node_modules/tsx/dist/esm/index.mjs');
  const bin = join(root, 'apps/cli/src/bin.ts');
  if (!existsSync(tsx) || !existsSync(bin) || !existsSync(join(PRESET_DIR, 'saarthi.patch.yml'))) return null;
  return {root, node: env.SAARTHI_DSH_NODE || 'node', tsx, bin, timeoutMs: Number(env.SAARTHI_DSH_TIMEOUT_MS) || 90_000};
}

/** Render the preset overlay with absolute paths (plugin rows resolve from the profile, not from the patch file). */
export function renderPatch(text, presetDir = PRESET_DIR) {
  return text.replaceAll('@PRESET_DIR@', presetDir);
}
let rendered = null;
function patchFile() {
  const dir = join(tmpdir(), 'saarthi-dsh');
  mkdirSync(dir, {recursive: true});
  const file = join(dir, 'saarthi.rendered.patch.yml');
  const text = renderPatch(readFileSync(join(PRESET_DIR, 'saarthi.patch.yml'), 'utf8'));
  if (rendered !== text) { writeFileSync(file, text); rendered = text; }
  return {dir, file};
}

/** The task text: scope (project, edition) comes from the bridge env, never from the model. */
export const dshTask = (question, ctx) =>
  `Project: ${ctx.project ?? 'unknown'} (use exactly this project id in every dpr_* call). Standards edition: ${ctx.edition ?? 'IRC:37-2018'}.\nQuestion: ${question}`;

/** Step label for a DSH step: the first reads the question, later ones read tool results. */
export const stepLabel = step => (step <= 1 ? 'Reading your question (DSH · saarthi preset)' : 'Reading tool results');

const norm = x => String(x ?? '').toLowerCase().replace(/\(r\d+\)\s*$/, '').replace(/\.pdf\b/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

/** "[Doc.pdf, p. 1-2,11-12]" -> [{text, pages}] with ranges expanded (small ranges only). */
export function citations(line) {
  return [...String(line).matchAll(/\[([^\]]+)\]/g)].map(m => {
    const pages = new Set();
    for (const [, a, b] of m[1].matchAll(/(?:^|[^\w.])(\d{1,4})(?:\s*[-–]\s*(\d{1,4}))?(?![\w.])/g)) {
      const lo = Number(a), hi = b ? Number(b) : lo;
      for (let n = lo; n <= Math.min(hi, lo + 50); n++) pages.add(n);
    }
    return {text: norm(m[1]), pages};
  });
}

/**
 * Sources for one answer line from the pool of tool rows ({rule, doc, page, text, sources}).
 * Findings: a line naming an entry's rule id scores 5, each number it shares with the entry 1; the best entry with a
 * score >= 3 lends its sources. Search/fact rows: a "[document p.N]" citation naming the row's document and page.
 * No match leaves the line unsourced, which the UI renders as Unverified.
 */
export function sourcesForLine(line, pool) {
  const nums = new Set(String(line).match(/\d+(?:\.\d+)?/g) ?? []);
  let best = null, bestScore = 0;
  for (const e of pool.filter(x => x.rule)) {
    let s = String(line).includes(e.rule) ? 5 : 0;
    for (const n of new Set(String(e.text).match(/\d+(?:\.\d+)?/g) ?? [])) if (nums.has(n)) s += 1;
    for (const w of e.words ?? []) if (String(line).toLowerCase().includes(w)) s += 2;
    if (s > bestScore) { best = e; bestScore = s; }
  }
  const out = best && bestScore >= 3 ? [...best.sources] : [];
  const cites = citations(line);
  for (const e of pool.filter(x => x.doc && x.page != null)) {
    const stem = norm(e.doc).slice(0, 16);
    if (cites.some(c => stem && c.text.includes(stem) && c.pages.has(Number(e.page)))) out.push(...e.sources);
  }
  const seen = new Set();
  return out.filter(x => { const k = `${x.doc}|${x.page}`; if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 4);
}

/** Pool entries from one read-only tool result (same rows mintSources cites). */
export function poolFor(name, args, result) {
  const minted = mintSources(name, args, result, 0).sources;
  if (name === 'dpr_findings') {
    return (result?.findings ?? []).filter(f => !f.lineage_problem).map(f => ({rule: String(f.rule_id ?? ''),
      text: `${f.message ?? ''} ${(f.evidence ?? []).map(e => `${e.raw_value ?? ''} ${(e.pdf_page_index ?? -2) + 1}`).join(' ')}`,
      words: [...new Set((f.evidence ?? []).map(e => String(e.raw_value ?? '').trim().toLowerCase()).filter(v => v.length >= 4 && !/\d/.test(v) && !/^[\[{]/.test(v)))],
      sources: (f.evidence ?? []).filter(e => e.pdf_page_index != null).map(e => Object.fromEntries(Object.entries({doc: `${e.document}${e.revision ? ` (${e.revision})` : ''}`,
        page: e.pdf_page_index + 1, printed: e.printed_page ?? null, cell: f.rule_id, docId: e.doc_id ?? null, bbox: e.bbox ?? null}).filter(([, v]) => v != null)))}))
      .filter(e => e.sources.length);
  }
  return Object.values(minted).map(s => ({rule: name === 'dpr_facts' && s.cell ? String(s.cell) : '', doc: s.doc, page: s.page, text: `${s.page}`, sources: [s]}));
}

/** Final DSH text -> EvidenceCard parts, one per non-empty line, each with its matched sources. */
export function toDshParts(text, pool) {
  const lines = String(text ?? '').split('\n').map(l => l.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').trim()).filter(Boolean);
  if (!lines.length) return [{kind: 'EvidenceCard', title: 'Answer', text: 'No answer text.'}];
  return lines.slice(0, 12).map(line => {
    const src = sourcesForLine(line, pool);
    // A sourced line shows its PDF chips, so the model's trailing "[document p.N]" text is dropped; an unsourced
    // line keeps it so the officer still sees what was claimed (rendered Unverified).
    // A workbook has no pages: a "[<file>.xlsx p.N]" the model appends to a BOQ line is dropped (its [Sheet!Cell] stays).
    const noXlsxPage = line.replace(/\s*\[[^\]]*\.xls[xm]?\b[^\]]*\bp\.?\s?\d+[^\]]*\]/gi, '').trim() || line;
    const shown = src.length ? noXlsxPage.replace(/(?:\s*\[[^\]]*\bp\.?\s?\d[^\]]*\])+(\s*[.;]?)\s*$/i, '$1').trim() || noXlsxPage : noXlsxPage;
    const part = {kind: 'EvidenceCard', title: 'Answer', text: plainText(shown)};
    return src.length ? {...part, sources: src} : part;
  });
}

/**
 * One question through the DSH `saarthi` preset. emit gets the Ask stream events; run(name, args) is the bridge's
 * sidecar call, used only to mint the clickable sources/components for the tool calls the agent made.
 * Throws (so the bridge can fall back) when DSH cannot start or ends without an answer.
 */
export function askDsh(question, ctx, run, {cfg, dsh = dshConfig(), emit = () => {}, log = console.log, spawnImpl = spawn} = {}) {
  if (!dsh) return Promise.reject(new Error('DSH runtime not configured'));
  const {dir, file} = patchFile();
  const env = {...process.env, TSX_TSCONFIG_PATH: join(dsh.root, 'tsconfig.json'),
    HYPERION_LLM_BASE_URL: cfg.baseUrl, HYPERION_LLM_MODEL: cfg.model, SAARTHI_LLM_API_KEY: cfg.apiKey ?? ''};
  const argv = ['--import', dsh.tsx, dsh.bin, '--profile', 'headless', '--patch', file, '--json', '-'];
  const started = Date.now();
  return new Promise((resolveRun, reject) => {
    const child = spawnImpl(dsh.node, argv, {cwd: dir, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true});
    const timer = setTimeout(() => child.kill('SIGKILL'), dsh.timeoutMs);
    const calls = [], components = [], pending = new Map(), results = [];
    let pool = [], tokens = null, sessionId = null, final = null, buf = '', errTail = '', announced = false, n = 0;
    const announce = () => { if (!announced) { announced = true; emit({type: 'RUN_STARTED', model: cfg.model, runtime: 'dsh', preset: DSH_PRESET, sessionId}); } };
    const onEvent = ev => {
      if (ev.type === 'session') { sessionId = ev.sessionId ?? null; announce(); return; }
      announce();
      if (ev.type === 'status' && ev.phase === 'step_start') emit({type: 'STEP_STARTED', step: stepLabel(ev.step), round: ev.step});
      else if (ev.type === 'status' && ev.phase === 'step_end' && typeof ev.usage?.totalTokens === 'number') tokens = (tokens ?? 0) + ev.usage.totalTokens;
      else if (ev.type === 'tool_call') {
        const name = String(ev.tool);
        emit({type: 'TOOL_CALL_START', id: ev.callId, name, args: ev.input});
        if (READ_TOOLS.has(name)) {
          const args = scopedArgs(name, ev.input, ctx);
          pending.set(ev.callId, {name, args, env: run(name, args)});
        } else pending.set(ev.callId, {name, args: ev.input, env: null});
      } else if (ev.type === 'tool_result') {
        const p = pending.get(ev.callId);
        if (!p) return;
        const done = (async () => {
          const res = p.env ? await p.env : null;
          const ok = ev.status === 'completed' && (!p.env || !!res?.ok);
          let sourced = 0, made = [];
          if (p.env && res?.ok) {
            const minted = mintSources(p.name, p.args, res.result, n);
            n = minted.next; sourced = Object.keys(minted.sources).length;
            results.push(res.result);
            pool = [...pool, ...poolFor(p.name, p.args, res.result)];
            made = componentsFor(p.name, res.result);
            components.push(...made);
          }
          if (p.env) calls.push({name: p.name, args: p.args, sourced, ok});
          emit({type: 'TOOL_CALL_RESULT', id: ev.callId, name: p.name, ok, sourced, components: made});
        })();
        p.done = done;
      } else if (ev.type === 'final') final = ev;
    };
    child.stdout.on('data', c => {
      buf += c;
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        try { onEvent(JSON.parse(line)); } catch { /* skip a malformed line */ }
      }
    });
    child.stderr.on('data', c => { errTail = (errTail + c).slice(-4000); });
    child.on('error', e => { clearTimeout(timer); reject(e); });
    child.on('close', async code => {
      clearTimeout(timer);
      await Promise.all([...pending.values()].map(p => p.done).filter(Boolean));
      if (!final || final.reason?.kind !== 'completed' || !String(final.text ?? '').trim()) {
        const why = final?.reason?.kind === 'error' ? `${final.reason.error?.code ?? 'error'}: ${final.reason.error?.message ?? ''}`
          : (errTail.split('\n').filter(l => /^dsh: /.test(l)).pop() ?? `exit ${code}`);
        return reject(new Error(`DSH run failed (${why.slice(0, 200)})`));
      }
      const ms = Date.now() - started;
      // R3: every number in an answer line must be in the tool data (or the question / scope); otherwise Unverified.
      const grounded = groundParts(toDshParts(final.text, pool), [...results, dshTask(question, ctx)]);
      log(`[ask-dsh] preset=${DSH_PRESET} model=${cfg.model} session=${sessionId} ${calls.length} tool call(s) ${ms} ms, ${grounded.flagged.length} unverified number(s)`);
      const out = {model: cfg.model, runtime: 'dsh', preset: DSH_PRESET, sessionId, dshMs: ms, tokens, calls,
        unverifiedNumbers: grounded.flagged, parts: [...grounded.parts, ...components], ...nextSteps(calls)};
      emit({type: 'STEP_FINISHED', step: 'Writing the answer', round: 0});
      emit({type: 'RUN_FINISHED', ...out});
      resolveRun(out);
    });
    child.stdin.end(dshTask(question, ctx));
  });
}
