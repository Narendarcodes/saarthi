import {ASK_DEFAULTS, useSettingsScope} from '../settings/store';
import {useCallback, useEffect, useRef, useState} from 'react';
import {dprUrl} from '../data/api.ts';
import {Button} from '@astryxdesign/core/Button';
import {HStack} from '@astryxdesign/core/HStack';
import {Icon} from '@astryxdesign/core/Icon';
import {Text} from '@astryxdesign/core/Text';
import {UnverifiedChip, type EvidenceSource} from '../evidence/EvidenceChip';
import {OpenSource} from './openSource';
import {AnswerView, countableParts} from './answerRegistry';
import {planQuestion, toParts, type AskContext} from './toolAnswer';
import type {AnswerPart} from './answerRegistry';
import {Saarthi, ThinkingDots} from './Saarthi';
import {followUpsFromParts} from './followUps.ts';
import {askLogPayload} from './askLog.ts';
import '../review/s02.css';
import './ask15.css';
import './askGemini.css';
import {GIcon} from './gicons';
import {PdfIcon} from './pdfIcon';
import {HalftoneShader} from '../brand/HalftoneShader';
import {numberSourcesForSheet} from './sourcesSheet';
import {askStatus} from './status.ts';
import {useAuth} from '../auth/auth';
import * as G from './gemini.ts';
import {acceptsFile, applyUploadReply, runtimeLabel, uploadLabel, type Upload} from './uploads.ts';
import {micLabel, probeLocalAsr, recordingSupport, transcribeClip, withTranscript, type MicState} from './voice';

/**
 * Persistent right "Ask Saarthi" sidebar (UI-PLAN owner requirement 1).
 *
 * No model is connected. When the dev server runs with HYPERION_SIDECAR_DIR set, a loopback-only
 * bridge (server/dpr-bridge.mjs) exposes the read-only dpr_* tools; a question is routed
 * deterministically (toolAnswer.ts) to dpr_findings / dpr_standards_search / dpr_evidence_search
 * and the result renders only through registered answer parts, each with its sources. Without the
 * bridge, the sidebar stays "Not connected" and answers nothing.
 */
export const LOCAL_MODEL_ENDPOINT = 'http://127.0.0.1:11434';
export const ASK_CONNECTED = false as const;

type Turn = {id: number; question: string; tool?: string; model?: string; parts?: AnswerPart[]; error?: string; pending?: boolean;
  calls?: {name: string; sourced: number}[]; ms?: number; t0?: number; tokens?: number | null;
  /** Phase 2: live steps from streamed AG-UI-named events (real tool calls only). */
  steps?: {key: string; label: string; done: boolean}[]; followUps?: string[]; viaTools?: boolean; actions?: {label: string; screen: string}[];
  /** Which runtime answered: 'dsh' (DSH agent, saarthi preset) or 'direct' (llm-ask.mjs fallback). */
  runtime?: string; preset?: string; fallback?: string | null};

type AskEvent = {type: string; [k: string]: unknown};

/** Assistant persona: name confirmed by the owner 5 Dec 2026 20:45 IST; animated mascot in Saarthi.tsx. */
export const ASSISTANT_NAME = 'Saarthi';
const STEP_LABEL: Record<string, string> = {
  dpr_findings: 'Read the check results (findings)',
  dpr_facts: 'Read extracted values',
  dpr_standards_search: 'Searched IRC codes',
  dpr_evidence_search: 'Searched the DPR reports',
  skill: 'Loaded the dpr-checks skill',
};

type Bridge = AskContext & {llm?: string | null; llm_ok?: boolean | null; llm_reason?: string | null; runtime?: string | null; upload?: boolean};
function useBridge(): Bridge | null {
  const [ctx, setCtx] = useState<Bridge | null>(null);
  useEffect(() => {
    let live = true;
    fetch('/api/dpr/health', {cache: 'no-store'})
      .then(r => (r.ok ? r.json() : null))
      .catch(() => null)
      .then(j => live && j?.ok && setCtx({project: j.project ?? null, edition: String(j.edition), llm: j.llm ?? null, llm_ok: j.llm_ok ?? null, llm_reason: j.llm_reason ?? null, runtime: j.runtime ?? null, upload: !!j.upload}));
    return () => {
      live = false;
    };
  }, []);
  return ctx;
}

/** Mic on the local ASR path (voice.ts): record a clip, transcribe on this machine, append to the draft. */
function useVoice(onText: (text: string) => void): {state: MicState; reason?: string; error?: string; toggle: () => void} {
  const [state, setState] = useState<MicState>('unavailable');
  const [reason, setReason] = useState<string | undefined>('Checking for the local speech server…');
  const [error, setError] = useState<string>();
  const rec = useRef<MediaRecorder | null>(null);
  useEffect(() => {
    let live = true;
    const can = recordingSupport(globalThis as never);
    if (!can.ok) {
      setReason(can.reason);
      return;
    }
    probeLocalAsr((u, i) => fetch(u, i)).then(s => {
      if (!live) return;
      setState(s.ok ? 'idle' : 'unavailable');
      setReason(s.ok ? undefined : s.reason);
    });
    return () => {
      live = false;
      if (rec.current?.state === 'recording') rec.current.stop();
    };
  }, []);
  const toggle = useCallback(async () => {
    if (state === 'recording') return rec.current?.stop();
    if (state !== 'idle') return;
    setError(undefined);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({audio: true});
      const chunks: Blob[] = [];
      const mr = new MediaRecorder(stream);
      rec.current = mr;
      mr.ondataavailable = e => { if (e.data.size > 0) chunks.push(e.data); };
      mr.onstop = async () => {
        stream.getTracks().forEach(t => t.stop());
        rec.current = null;
        if (!chunks.length) return setState('idle');
        setState('transcribing');
        try {
          const text = await transcribeClip(new Blob(chunks, {type: 'audio/webm'}), (u, i) => fetch(u, i));
          if (text) onText(text);
          else setError('No speech was recognised.');
        } catch (e) {
          setError(`Not transcribed: ${String(e instanceof Error ? e.message : e)}`);
        } finally {
          setState('idle');
        }
      };
      mr.start(250);
      setState('recording');
    } catch {
      setError('Microphone permission was denied.');
      setState('idle');
    }
  }, [state, onText]);
  return {state, reason, error, toggle};
}

const store = () => globalThis.localStorage;
const activeKey = (pid: string) => `saarthi.ask.active.${pid}`;
const settled = (ts: Turn[]) => ts.filter(t => !t.pending);

export function AskSidebar({contextLabel, projectId = 'p1', onClose, expanded = false, onToggleExpand}: {contextLabel: string; projectId?: string; onClose?: () => void;
  expanded?: boolean; onToggleExpand?: () => void}) {
  // Spec 15 AC15.10: chat history per project; the active chat survives panel <-> expanded (AC15.1 "conversation kept").
  const [threadId, setThreadId] = useState<string>(() => store()?.getItem(activeKey(projectId)) ?? G.newThread().id);
  const [turns, setTurns] = useState<Turn[]>(() => settled(G.readThreads<Turn>(store(), projectId).find(t => t.id === threadId)?.turns ?? []));
  const [history, setHistory] = useState(() => G.readThreads<Turn>(store(), projectId));
  const [showHistory, setShowHistory] = useState(false);
  // Gemini parity (owner recording 10 Dec 2026): one open menu at a time, a Sources sheet, sharing the current screen.
  const [menu, setMenu] = useState<null | 'more' | 'plus' | 'model' | {turn: number}>(null);
  const [sheet, setSheet] = useState<number | null>(null);
  const [details, setDetails] = useState<Record<number, boolean>>({});
  const [sharing, setSharing] = useState(true);
  const [route, setRoute] = useState<'auto' | 'tools' | 'model'>('auto');
  // Ask "+" > Upload files: register a PDF now, read it in the background, poll until it can be cited.
  const [uploads, setUploads] = useState<Upload[]>([]);
  const fileInput = useRef<HTMLInputElement | null>(null);
  const setUpload = (key: string, f: (u: Upload) => Upload) => setUploads(us => us.map(u => (u.key === key ? f(u) : u)));
  const uploadFiles = (files: FileList | null) => {
    for (const file of Array.from(files ?? [])) {
      const key = `${Date.now()}-${file.name}`;
      if (!acceptsFile(file)) { setUploads(us => [...us, {key, file: file.name, status: 'failed', error: 'only PDF files can be uploaded'}]); continue; }
      setUploads(us => [...us, {key, file: file.name, status: 'uploading'}]);
      fetch(dprUrl('/upload'), {method: 'POST', headers: {'content-type': 'application/pdf', 'x-file-name': encodeURIComponent(file.name), 'x-saarthi-client': 'workbench'}, body: file})
        .then(r => r.json()).catch(() => null)
        .then(env => setUpload(key, u => applyUploadReply(u, env)));
    }
  };
  const reading = uploads.filter(u => u.status === 'reading' && u.id).map(u => `${u.key}|${u.id}`).join(',');
  useEffect(() => {
    if (!reading) return;
    const timer = setInterval(() => {
      for (const pair of reading.split(',')) {
        const [key, id] = pair.split('|');
        fetch(dprUrl(`/upload/status?id=${encodeURIComponent(id)}`), {cache: 'no-store'}).then(r => r.json()).catch(() => null)
          .then(env => env && setUpload(key, u => applyUploadReply(u, env)));
      }
    }, 3000);
    return () => clearInterval(timer);
  }, [reading]);
  useEffect(() => { store()?.setItem(activeKey(projectId), threadId); }, [projectId, threadId]);
  useEffect(() => {
    const done = settled(turns);
    if (done.length) setHistory(G.saveThread(store(), projectId, {id: threadId, title: '', updated: 0, turns: done}));
  }, [turns, projectId, threadId]);
  const openThread = (id: string) => { setThreadId(id); setTurns(settled(history.find(t => t.id === id)?.turns ?? [])); setShowHistory(false); setMenu(null); setSheet(null); };
  const newChat = () => { stop(); const t = G.newThread<Turn>(); setThreadId(t.id); setTurns([]); setShowHistory(false); setMenu(null); setSheet(null); };

  const [draft, setDraft] = useState('');
  const voice = useVoice(useCallback((text: string) => setDraft(d => withTranscript(d, text)), []));
  const bridge = useBridge();
  const auth = useAuth();
  const st = askStatus(bridge);
  const update = (id: number, patch: Partial<Turn>) => setTurns(ts => ts.map(t => (t.id === id ? {...t, ...patch} : t)));
  const abort = useRef<AbortController | null>(null);
  const stop = () => { abort.current?.abort(); abort.current = null; setTurns(ts => ts.map(t => (t.pending ? {...t, pending: false, error: 'Stopped'} : t))); };
  // Spec 02 AC2.11: each finished turn (answer or error) is saved once to the review log via the bridge.
  const [logged, setLogged] = useState<Record<number, string>>({});
  const sent = useRef(new Set<number>(turns.map(t => t.id)));
  useEffect(() => {
    if (!bridge) return;
    for (const t of turns) {
      if (t.pending || sent.current.has(t.id) || (!t.parts && !t.error)) continue;
      sent.current.add(t.id);
      fetch(dprUrl('/ask-log'), {method: 'POST', headers: {'content-type': 'application/json', 'x-saarthi-client': 'workbench'}, body: JSON.stringify(askLogPayload(t, true))})
        .then(r => r.json()).catch(() => null)
        .then(j => setLogged(s => ({...s, [t.id]: j?.ok ? 'saved' : String(j?.error ?? 'review engine not reachable')})));
    }
  }, [turns, bridge]);
  // AC15.8 thumbs: logged to Run history through the same review log, as a feedback entry.
  const [votes, setVotes] = useState<Record<number, string>>({});
  const vote = (t: Turn, v: 'up' | 'down') => {
    setVotes(s => ({...s, [t.id]: v}));
    if (!bridge) return;
    fetch(dprUrl('/ask-log'), {method: 'POST', headers: {'content-type': 'application/json', 'x-saarthi-client': 'workbench'},
      body: JSON.stringify({...askLogPayload(t, true), feedback: G.feedbackPayload(t.question, v, t.model ?? null)})}).catch(() => null);
  };

  const onSubmit = (value: string) => {
    const q = value.trim();
    if (!q || turns.some(t => t.pending)) return;
    setDraft('');
    const id = Date.now();
    const ac = new AbortController();
    abort.current = ac;
    const useModel = route === 'tools' ? false : route === 'model' ? !!bridge?.llm : st.useModel;
    if (bridge && useModel) {
      // Phase 2: the model picks dpr_* tools server-side; the bridge streams AG-UI-named events as NDJSON.
      setTurns(t => [...t, {id, question: q, tool: `${bridge.llm} (choosing tools)`, model: bridge.llm ?? undefined, pending: true, t0: performance.now(), steps: []}]);
      streamAsk(q, ev => setTurns(ts => ts.map(t => (t.id === id && t.pending ? applyEvent(t, ev) : t))), ac.signal)
        .catch(e => ac.signal.aborted ? undefined : update(id, {pending: false, error: String(e)}));
      return;
    }
    const call = bridge ? planQuestion(q, bridge) : null;
    const t0 = performance.now();
    setTurns(t => [...t, {id, question: q, ...(call ? {tool: call.name, pending: true} : {})}]);
    if (!bridge) return;
    if (!call) return update(id, {error: 'No project selected.'});
    fetch(dprUrl('/tool'), {method: 'POST', signal: ac.signal, headers: {'content-type': 'application/json', 'x-saarthi-client': 'workbench'}, body: JSON.stringify(call)})
      .then(r => r.json())
      .then(env => (env?.ok ? update(id, {pending: false, ms: performance.now() - t0, parts: toParts(call, env.result), viaTools: true, followUps: followUpsFromParts(toParts(call, env.result)),
              actions: call.name === 'dpr_findings' ? [{label: 'Open all checks in Evaluation Centre', screen: 'evaluation-centre'}] : []}) : update(id, {pending: false, ms: performance.now() - t0, error: String(env?.error ?? 'tool failed')})))
      .catch(e => ac.signal.aborted ? undefined : update(id, {pending: false, error: String(e)}));
  };
  const regenerate = (t: Turn) => { setTurns(ts => ts.filter(x => x.id !== t.id)); setTimeout(() => onSubmit(t.question), 0); };

  // Mascot state: thinking while any turn runs; a short 'replying' gesture when an answer lands.
  const anyPending = turns.some(t => t.pending);
  const [replying, setReplying] = useState(false);
  const wasPending = useRef(false);
  useEffect(() => {
    if (wasPending.current && !anyPending) {
      setReplying(true);
      const id = setTimeout(() => setReplying(false), 1600);
      wasPending.current = anyPending;
      return () => clearTimeout(id);
    }
    wasPending.current = anyPending;
  }, [anyPending]);
  const lastId = turns.length ? turns[turns.length - 1].id : null;
  const [justLanded, setJustLanded] = useState<number | null>(null);
  useEffect(() => { if (replying && lastId) setJustLanded(lastId); }, [replying, lastId]);
  const [streamDone, setStreamDone] = useState<number | null>(null);
  // Mascot wave once the lead has finished streaming (cleared after one wave).
  const [waving, setWaving] = useState<number | null>(null);
  const landed = (id: number) => { setStreamDone(id); setWaving(id); setTimeout(() => setWaving(w => (w === id ? null : w)), 1600); };

  const live = st.on;
  const status = st.label;
  const banner = G.offlineBanner(!!bridge);
  const btn = G.sendButton(anyPending);
  const title = turns.length ? G.threadTitle(turns[0].question) : '';
  const recent = history.filter(h => h.id !== threadId);
  const sheetTurn = sheet != null ? turns.find(t => t.id === sheet) : undefined;
  const close = () => setMenu(null);
  const routeLabel = route === 'auto' ? 'Auto' : route === 'tools' ? 'Tools' : 'Model';
  return (
    <div className="hy-ask hy-gem" data-mode={expanded ? 'expanded' : 'panel'} data-empty={turns.length === 0 ? 'true' : 'false'}>
      <div className="hy-ask__card">
        <div className="hy-gem__head">
          <div className="hy-gem__title" title={title}>{showHistory ? 'Chats' : sheetTurn ? '' : title}</div>
          <div className="hy-gem__hbtns">
            <button type="button" className="hy-gem__ib" aria-label="More options" title="More options" aria-expanded={menu === 'more'} onClick={() => setMenu(m => (m === 'more' ? null : 'more'))}><GIcon name="moreVert" /></button>
            {turns.length ? <button type="button" className="hy-gem__ib" aria-label="New chat" title="New chat" onClick={newChat}><GIcon name="newChat" /></button> : null}
            {onClose ? (
              <Button className="hy-gem__close" label="Close assistant" tooltip="Close" variant="ghost" size="sm" isIconOnly icon={<GIcon name="close" />} onClick={onClose} />
            ) : null}
          </div>
          {menu === 'more' ? (
            <div className="hy-gem__menu hy-gem__menu--more" role="menu" aria-label="More options">
              {onToggleExpand ? <button type="button" role="menuitem" className="hy-gem__mi" onClick={() => { close(); onToggleExpand(); }}><GIcon name="popOut" />{expanded ? 'Dock chat to the side' : 'Pop-out chat'}</button> : null}
              <div className="hy-gem__msep" />
              {[...history].slice(0, 5).map(h => (
                <button key={h.id} type="button" role="menuitem" className="hy-gem__mi" aria-current={h.id === threadId ? 'true' : undefined} onClick={() => { close(); openThread(h.id); }}><GIcon name="chat" /><span className="hy-gem__ell">{h.title}</span></button>
              ))}
              {history.length ? (
                <button type="button" role="menuitem" className="hy-gem__mi" onClick={() => { close(); setShowHistory(true); }}><GIcon name="moreHoriz" />More chats<GIcon name="chevronRight" className="hy-gem__end" /></button>
              ) : <div className="hy-gem__mi hy-gem__mi--muted">No earlier chats for this project</div>}
              <div className="hy-gem__msep" />
              <button type="button" role="menuitem" className="hy-gem__mi" disabled={!turns.length || !onToggleExpand || expanded} onClick={() => { close(); onToggleExpand?.(); }}><GIcon name="openNew" /><span className="hy-gem__ell">Continue chat in full view{title ? `: ${title}` : ''}</span></button>
              <a role="menuitem" className="hy-gem__mi" href="#/settings" onClick={close}><GIcon name="settings" />Settings and help<GIcon name="chevronRight" className="hy-gem__end" /></a>
            </div>
          ) : null}
        </div>
        {banner ? <div className="hy-ask__banner" role="status">{banner}</div> : null}
        <div className="hy-ask__body hy-gem__body" onClick={() => menu && setMenu(null)}>
          <div className="hy-ask__col">
          {showHistory ? (
            <nav className="hy-gem__chats" aria-label="Chat history">
              <button type="button" className="hy-gem__mi" onClick={newChat}><GIcon name="newChat" />New chat</button>
              {history.map(h => (
                <button key={h.id} type="button" className="hy-gem__mi" aria-current={h.id === threadId ? 'true' : undefined} onClick={() => openThread(h.id)}><GIcon name="chat" /><span className="hy-gem__ell">{h.title}</span></button>
              ))}
              <button type="button" className="hy-gem__back" onClick={() => setShowHistory(false)}>Back to chat</button>
            </nav>
          ) : sheetTurn?.parts ? (
            <SourcesSheet parts={sheetTurn.parts} onClose={() => setSheet(null)} />
          ) : turns.length === 0 ? (
            <div className="hy-gem__hello hy-halftone-host">
              <HalftoneShader motif="rangoli" intensity={0.5} />
              <div className="hy-ask__mascot"><Saarthi state={anyPending ? 'thinking' : 'idle'} size={expanded ? 120 : 96} label={ASSISTANT_NAME} /></div>
              <p className="hy-ask__greet">{G.greeting(auth.user?.name)}</p>
              <p className="hy-ask__intro">{G.contextLine(contextLabel)}</p>
            </div>
          ) : (
            <div className="hy-ask__turns">{turns.map(t => (
              <div key={t.id} className="hy-turn">
                <div className="hy-turn__user"><div className="hy-ask__q">{t.question}</div></div>
                <div className="hy-turn__ai">
                {t.id === lastId && (t.pending || t.parts) ? (() => {
                  const act = G.mascotAction(t, t.id === justLanded && streamDone !== t.id, waving === t.id);
                  return (
                    <div className="hy-gem__thinking" data-action={act}>
                      <Saarthi state={act} size={32} bubble={false} label={ASSISTANT_NAME} />
                      {t.pending ? <ThinkingDots label={`${ASSISTANT_NAME} is working`} /> : null}
                    </div>
                  );
                })() : null}
                {t.parts ? (
                  <div className="hy-gem__answer" data-streaming={t.id === justLanded && streamDone !== t.id ? 'true' : undefined}>
                    <AnswerView parts={t.parts} projectId={projectId} lead={t.id === justLanded ? <StreamedLead parts={t.parts} onDone={() => landed(t.id)} /> : undefined} />
                    {t.viaTools && bridge?.llm && route === 'auto' ? <p className="hy-ask__via">Answered straight from the review tools because the language model is offline.</p> : null}
                    {t.followUps?.length && t.id === lastId ? (
                      <div className="hy-gem__explore" aria-label="Suggested follow-up questions">
                        <p className="hy-gem__explore-h">To explore this further:</p>
                        <div className="hy-gem__fcards">
                          {t.followUps.slice(0, 2).map(f => <button key={f} type="button" className="hy-gem__fcard" onClick={() => onSubmit(f)}><span>{f}</span><GIcon name="returnArrow" /></button>)}
                        </div>
                      </div>
                    ) : null}
                    <ActionRow turn={t} vote={votes[t.id]} onVote={v => vote(t, v)} onRegenerate={() => regenerate(t)} projectId={projectId}
                      menuOpen={typeof menu === 'object' && menu?.turn === t.id} onMenu={open => setMenu(open ? {turn: t.id} : null)}
                      onSources={() => setSheet(t.id)} onDetails={() => setDetails(d => ({...d, [t.id]: !d[t.id]}))} />
                    {details[t.id] ? <div className="hy-gem__details"><StepTrace turn={t} open /><LogLine state={logged[t.id]} /></div> : null}
                    {t.id === lastId ? <p className="hy-gem__disclaimer">{ASSISTANT_NAME} is AI and can make mistakes. Statements without a source are marked Unverified.</p> : null}
                  </div>
                ) : t.pending ? (
                  <StepTrace turn={t} />
                ) : t.error ? (
                  <div className="hy-unverified-block">
                    <HStack gap={1} vAlign="center" wrap="wrap">
                      <UnverifiedChip reason={t.error} />
                      <Text type="supporting" color="secondary">Not answered: {t.error}</Text>
                    </HStack>
                    <LogLine state={logged[t.id]} />
                  </div>
                ) : (
                  <div className="hy-unverified-block">
                    <HStack gap={1} vAlign="center" wrap="wrap">
                      <UnverifiedChip reason="No model connected, so no answer and no source" />
                      <Text type="supporting" color="secondary">Assistant is offline. Start the review engine and try again.</Text>
                    </HStack>
                  </div>
                )}
                </div>
              </div>
            ))}</div>
          )}
          </div>
        </div>
        <div className="hy-ask__composer hy-gem__foot">
          {turns.length === 0 && !showHistory ? (
            <div className="hy-gem__starters">
              <div className="hy-gem__chips">
                {G.suggestionCards(contextLabel).slice(0, 3).map(q => (
                  <button key={q} type="button" className="hy-gem__chip" onClick={() => onSubmit(q)}>{q}</button>
                ))}
              </div>
              {recent[0] ? (
                <div className="hy-gem__recent">
                  <GIcon name="chatList" /><span className="hy-gem__ell">{recent[0].title}</span>
                  <button type="button" className="hy-gem__move" onClick={() => openThread(recent[0].id)}>Move here</button>
                </div>
              ) : null}
            </div>
          ) : null}
          <div className="hy-comp hy-gem__comp">
            {sharing ? (
              <div className="hy-gem__share" title="Saarthi reads the screen you are on">
                <GIcon name="screen" /><span className="hy-gem__ell">Sharing &lsquo;{contextLabel}&rsquo;</span>
                <button type="button" className="hy-gem__ib hy-gem__ib--sm" aria-label="Stop sharing this screen" title="Stop sharing" onClick={() => setSharing(false)}><GIcon name="close" /></button>
              </div>
            ) : null}
            {voice.error ? <p className="hy-comp__warn" role="status">{voice.error}</p> : null}
            <input ref={fileInput} type="file" accept="application/pdf,.pdf" multiple hidden aria-hidden="true" tabIndex={-1}
              onChange={e => { uploadFiles(e.target.files); e.target.value = ''; }} />
            {uploads.length ? (
              <ul className="hy-gem__uploads" aria-label="Uploaded files" aria-live="polite">
                {uploads.map(u => (
                  <li key={u.key} className="hy-gem__share" data-status={u.status} title={u.docType ? `Read as ${u.docType}` : undefined}>
                    <PdfIcon /><span className="hy-gem__ell">{u.file} <span className="hy-gem__sub">· {uploadLabel(u)}</span></span>
                    {u.status === 'uploading' || u.status === 'reading' ? <ThinkingDots /> : null}
                    {u.status === 'ready' || u.status === 'failed' ? (
                      <button type="button" className="hy-gem__ib hy-gem__ib--sm" aria-label={`Dismiss ${u.file}`} title="Dismiss" onClick={() => setUploads(us => us.filter(x => x.key !== u.key))}><GIcon name="close" /></button>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : null}
            <div className="hy-gem__row">
              <button type="button" className="hy-gem__ib" aria-label={menu === 'plus' ? 'Close menu' : 'Add context'} title="Add context" aria-expanded={menu === 'plus'}
                onClick={() => setMenu(m => (m === 'plus' ? null : 'plus'))}><GIcon name={menu === 'plus' ? 'close' : 'plus'} /></button>
              <textarea className="hy-comp__input" aria-label={`Ask ${ASSISTANT_NAME}`} placeholder={`Ask ${ASSISTANT_NAME}`} value={draft} rows={G.composerRows(draft)}
                onChange={e => setDraft(e.target.value)}
                onKeyDown={e => { if (G.composerKey(e.nativeEvent as KeyboardEvent) === 'send') { e.preventDefault(); onSubmit(draft); } }} />
              <button type="button" className="hy-gem__model" aria-label={`Answer mode: ${routeLabel}`} aria-expanded={menu === 'model'} onClick={() => setMenu(m => (m === 'model' ? null : 'model'))}>
                {routeLabel}<GIcon name={menu === 'model' ? 'chevronUp' : 'chevronDown'} />
              </button>
              {anyPending || draft.trim() ? (
                <Button className="hy-comp__send" label={btn.label} tooltip={btn.label} variant="primary" size="md" isIconOnly
                  icon={<Icon icon={btn.icon === 'stop' ? 'stop' : 'arrowUp'} size="md" />} onClick={() => (anyPending ? stop() : onSubmit(draft))} />
              ) : (
                <Button className="hy-ask__mic" data-state={voice.state} label={micLabel(voice.state, voice.reason)} tooltip={micLabel(voice.state, voice.reason)}
                  variant="ghost" size="md" isIconOnly isDisabled={voice.state === 'unavailable' || voice.state === 'transcribing'}
                  isLoading={voice.state === 'transcribing'} aria-pressed={voice.state === 'recording'}
                  icon={<Icon icon="microphone" size="md" />} onClick={voice.toggle} />
              )}
            </div>
            {menu === 'plus' ? (
              <div className="hy-gem__menu hy-gem__menu--plus" role="menu" aria-label="Add context">
                <button type="button" role="menuitemcheckbox" aria-checked={sharing} className="hy-gem__mi" onClick={() => setSharing(s => !s)}>
                  <GIcon name="screen" /><span className="hy-gem__ell">{contextLabel} <span className="hy-gem__sub">· Current screen</span></span>{sharing ? <GIcon name="checkCircle" className="hy-gem__end" /> : null}
                </button>
                <div className="hy-gem__msep" />
                <button type="button" role="menuitem" className="hy-gem__mi" disabled={!bridge?.upload} title={bridge?.upload ? 'Add a PDF to this project; Saarthi can cite it once read' : 'Review engine not connected'}
                  onClick={() => { close(); fileInput.current?.click(); }}><GIcon name="attach" />Upload files</button>
              </div>
            ) : null}
            {menu === 'model' ? (
              <div className="hy-gem__menu hy-gem__menu--model" role="menu" aria-label="Answer mode">
                {([['auto', 'Auto', 'Adapts to your question'], ['tools', 'Review tools only', 'No language model, answers straight from the checks'],
                  ['model', 'Language model', bridge?.llm ? `${bridge.llm} picks the review tools` : 'Not connected']] as const).map(([k, l, d]) => (
                  <button key={k} type="button" role="menuitemradio" aria-checked={route === k} className="hy-gem__mi hy-gem__mi--two" disabled={k === 'model' && !bridge?.llm}
                    onClick={() => { setRoute(k); close(); }}>
                    <span><span className="hy-gem__ml">{l}</span><span className="hy-gem__sub">{d}</span></span>{route === k ? <GIcon name="check" className="hy-gem__end" /> : null}
                  </button>
                ))}
                <div className="hy-gem__mi hy-gem__mi--muted" title={st.detail}><i className="hy-ask__dot" data-on={live ? 'true' : 'false'} />{status}</div>
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}

/** AC15.5: the lead line of a just-landed answer appears word by word (text comes from the parts only). */
function StreamedLead({parts, onDone}: {parts: AnswerPart[]; onDone?: () => void}) {
  const lead = (parts.find(p => p.kind === 'EvidenceCard') as {text?: string} | undefined)?.text ?? '';
  const chunks = G.streamChunks(lead);
  const [n, setN] = useState(1);
  useEffect(() => {
    if (n >= chunks.length) { const d = setTimeout(() => onDone?.(), 250); return () => clearTimeout(d); }
    const id = setTimeout(() => setN(n + 1), 40);
    return () => clearTimeout(id);
  }, [n, chunks.length]);
  return <>{chunks.slice(0, n).join('')}</>;
}

/** Gemini "All sources" sheet: every distinct source of one answer, numbered once (AC15.6). */
function SourcesSheet({parts, onClose}: {parts: AnswerPart[]; onClose: () => void}) {
  const cites = numberSourcesForSheet(parts);
  return (
    <section className="hy-gem__sheet" aria-label="All sources">
      <div className="hy-gem__sheet-h">
        <button type="button" className="hy-gem__sheet-t" onClick={onClose}>All sources <GIcon name="chevronDown" /></button>
        <button type="button" className="hy-gem__ib" aria-label="Back to the answer" title="Back to the answer" onClick={onClose}><GIcon name="collapse" /></button>
      </div>
      <ol className="hy-gem__srcs">
        {cites.map(c => (
          <li key={c.n} className="hy-gem__src" data-resolved={c.resolved ? 'true' : 'false'}>
            <OpenSource source={c.src as EvidenceSource} className="hy-gem__src-btn">
              <PdfIcon size={26} />
              <span className="hy-gem__src-txt">
                <span className="hy-gem__src-t">{c.title}</span>
                <span className="hy-gem__src-x">{c.resolved ? `${c.kind} · ${c.where}` : 'Source not in library'}</span>
              </span>
              <span className="hy-gem__src-n">{c.n}</span>
            </OpenSource>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** AC15.8 in Gemini order: thumbs up, thumbs down, regenerate, copy, more (Add to letter, open checks, sources, details), Sources. */
function ActionRow({turn, vote, onVote, onRegenerate, projectId, menuOpen, onMenu, onSources, onDetails}: {turn: Turn; vote?: string; onVote: (v: 'up' | 'down') => void; onRegenerate: () => void; projectId: string;
  menuOpen: boolean; onMenu: (open: boolean) => void; onSources: () => void; onDetails: () => void}) {
  const [copied, setCopied] = useState(false);
  const parts = turn.parts ?? [];
  const sheet = numberSourcesForSheet(parts);
  const copy = () => {
    const {cites} = G.numberSources(parts, s => s.docId ?? null);
    navigator.clipboard?.writeText(G.copyText(parts, cites)).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }).catch(() => null);
  };
  const toLetter = () => {
    const d = parts.find(p => p.kind === 'ObservationDraft');
    if (!d) return;
    store()?.setItem(G.LETTER_PENDING_KEY, JSON.stringify(d));
    location.hash = `#/p/${projectId}/letter`;
  };
  return (
    <div className="hy-actions hy-gem__actions" role="toolbar" aria-label="Answer actions">
      <button type="button" className="hy-gem__ib" aria-label="Good response" title="Good response" aria-pressed={vote === 'up'} onClick={() => onVote('up')}><GIcon name={vote === 'up' ? 'thumbUpFill' : 'thumbUp'} /></button>
      <button type="button" className="hy-gem__ib" aria-label="Bad response" title="Bad response" aria-pressed={vote === 'down'} onClick={() => onVote('down')}><GIcon name={vote === 'down' ? 'thumbDownFill' : 'thumbDown'} /></button>
      <button type="button" className="hy-gem__ib" aria-label="Redo" title="Redo" onClick={onRegenerate}><GIcon name="redo" /></button>
      <button type="button" className="hy-gem__ib" aria-label={copied ? 'Copied' : 'Copy response with sources'} title={copied ? 'Copied' : 'Copy'} onClick={copy}><GIcon name={copied ? 'check' : 'copy'} /></button>
      <span className="hy-gem__rel">
        <button type="button" className="hy-gem__ib" aria-label="More" title="More" aria-expanded={menuOpen} onClick={() => onMenu(!menuOpen)}><GIcon name="moreHoriz" /></button>
        {menuOpen ? (
          <div className="hy-gem__menu hy-gem__menu--act" role="menu" aria-label="More">
            <button type="button" role="menuitem" className="hy-gem__mi" disabled={!G.canAddToLetter(parts)} title={G.canAddToLetter(parts) ? undefined : 'Only a sourced observation draft can go to the letter'} onClick={() => { onMenu(false); toLetter(); }}><GIcon name="letter" />Add to letter</button>
            {turn.actions?.map(a => <a key={a.label} role="menuitem" className="hy-gem__mi" href={`#/p/${projectId}/${a.screen}`} onClick={() => onMenu(false)}><GIcon name="openNew" />{a.label}</a>)}
            <button type="button" role="menuitem" className="hy-gem__mi" disabled={!sheet.length} onClick={() => { onMenu(false); onSources(); }}><GIcon name="doc" />View sources</button>
            <button type="button" role="menuitem" className="hy-gem__mi" onClick={() => { onMenu(false); onDetails(); }}><GIcon name="info" />See response details</button>
          </div>
        ) : null}
      </span>
      {sheet.length ? (
        <button type="button" className="hy-gem__srcbtn" onClick={onSources} aria-label={`Sources: ${sheet.length}`}><span className="hy-gem__fav"><GIcon name="doc" /></span>Sources</button>
      ) : null}
    </div>
  );
}

/** Spec 02 AC2.11: whether this turn reached the review log (shown in Run history › Activity). */
function LogLine({state}: {state?: string}) {
  if (!state) return null;
  return <p className="hy-ask__logged" data-ok={state === 'saved' ? 'true' : 'false'}>{state === 'saved' ? 'Saved to the review log' : `Not saved to the review log: ${state}`}</p>;
}

/** Honest transparency: the real tool calls behind an answer (no invented "thinking"). */
function StepTrace({turn, open = false}: {turn: Turn; open?: boolean}) {
  useSettingsScope('ask', ASK_DEFAULTS); // AC15.7: collapsed by default whatever the transcript view
  const calls = turn.calls ?? [];
  const secs = turn.ms != null ? ` for ${(turn.ms / 1000).toFixed(1)} s` : '';
  if (turn.pending && turn.steps?.length) {
    return (
      <div className="hy-steps" aria-live="polite">
        <ol className="hy-live">
          {turn.steps.map(st => <li key={st.key} data-done={st.done ? 'true' : 'false'}>{st.label}{st.done ? null : <ThinkingDots />}</li>)}
        </ol>
      </div>
    );
  }
  if (turn.pending) {
    return (
      <div className="hy-steps" aria-live="polite">
        <span style={{display: 'inline-flex', alignItems: 'center', gap: 6}}><ThinkingDots />{turn.model ? 'Reading the reports…' : `Running ${turn.tool}…`}</span>
      </div>
    );
  }
  const n = Math.max(calls.length, turn.tool ? 1 : 0);
  const ran = runtimeLabel(turn);
  return (
    <details className="hy-steps" open={open}>
      <summary>How I got this · {G.howIGotThis(turn).lines[0]} · worked{secs} · {n} step{n === 1 ? '' : 's'} · {turn.parts ? countableParts(turn.parts).length : 0} of {turn.parts?.length ?? 0} parts sourced{turn.model ? ` · ${turn.model}` : ''}{ran ? ` · ${ran}` : ''}</summary>
      <ol>
        {ran ? <li data-runtime={turn.runtime}>Ran on {ran}{turn.runtime === 'dsh' ? ' (dpr-checks skill, read-only dpr_* tools)' : ''}</li> : null}
        {calls.length
          ? calls.map((c, i) => <li key={i}>{STEP_LABEL[c.name] ?? c.name} · {c.sourced} source{c.sourced === 1 ? '' : 's'}</li>)
          : <li>{STEP_LABEL[turn.tool ?? ''] ?? turn.tool}</li>}
      </ol>
    </details>
  );
}

/** POST /api/dpr/ask and feed each NDJSON event to onEvent; a plain-JSON reply (older bridge) is mapped to RUN_FINISHED. */
async function streamAsk(question: string, onEvent: (ev: AskEvent) => void, signal?: AbortSignal): Promise<void> {
  const r = await fetch(dprUrl('/ask'), {method: 'POST', signal, headers: {'content-type': 'application/json', accept: 'application/x-ndjson', 'x-saarthi-client': 'workbench'}, body: JSON.stringify({question})});
  if (!(r.headers.get('content-type') ?? '').includes('ndjson') || !r.body) {
    const env = await r.json();
    return onEvent(env?.ok ? {type: 'RUN_FINISHED', ...env} : {type: 'RUN_ERROR', error: env?.error ?? 'model failed'});
  }
  const reader = r.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const {done, value} = await reader.read();
    if (value) buf += dec.decode(value, {stream: true});
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (line) { try { onEvent(JSON.parse(line)); } catch { /* skip a malformed line */ } }
    }
    if (done) break;
  }
}

/** Reduce one streamed event into the turn. Only real events change the step list. */
export function applyEvent(t: Turn, ev: AskEvent): Turn {
  const steps = [...(t.steps ?? [])];
  const finishOpen = () => steps.forEach((s, i) => { if (!s.done) steps[i] = {...s, done: true}; });
  switch (ev.type) {
    case 'RUN_STARTED':
      return {...t, ...(ev.runtime ? {runtime: String(ev.runtime)} : {}), ...(ev.preset ? {preset: String(ev.preset)} : {})};
    case 'STEP_STARTED':
      finishOpen();
      steps.push({key: `step-${String(ev.round)}`, label: String(ev.step), done: false});
      return {...t, steps};
    case 'TOOL_CALL_START':
      finishOpen();
      steps.push({key: `tool-${String(ev.id)}`, label: `${STEP_LABEL[String(ev.name)] ?? String(ev.name)}…`, done: false});
      return {...t, steps, tool: String(ev.name)};
    case 'TOOL_CALL_RESULT': {
      const i = steps.findIndex(s => s.key === `tool-${String(ev.id)}`);
      const label = ev.name === 'skill' ? STEP_LABEL.skill : `${STEP_LABEL[String(ev.name)] ?? String(ev.name)} · ${Number(ev.sourced ?? 0)} source${Number(ev.sourced) === 1 ? '' : 's'}`;
      if (i >= 0) steps[i] = {...steps[i], label, done: true};
      return {...t, steps};
    }
    case 'RUN_FINISHED': {
      const calls = (ev.calls as {name: string; sourced: number}[] | undefined) ?? [];
      return {...t, pending: false, steps, model: String(ev.model ?? t.model ?? ''), calls,
        runtime: ev.runtime ? String(ev.runtime) : t.runtime, preset: ev.preset ? String(ev.preset) : t.preset, fallback: ev.fallback ? String(ev.fallback) : null, tokens: typeof ev.tokens === 'number' ? ev.tokens : null, parts: (ev.parts as AnswerPart[]) ?? [],
        // AC1.10: follow-ups come from what this answer returned; the server's list is only a fallback.
        followUps: (() => { const f = followUpsFromParts((ev.parts as AnswerPart[]) ?? []); return f.length ? f : (ev.followUps as string[]) ?? []; })(), actions: (ev.actions as {label: string; screen: string}[]) ?? [],
        ms: t.t0 != null ? performance.now() - t.t0 : undefined, tool: calls.map(c => c.name).join(' + ') || 'no tool call'};
    }
    case 'RUN_ERROR':
      return {...t, pending: false, error: String(ev.error ?? 'model failed')};
    default:
      return t;
  }
}
