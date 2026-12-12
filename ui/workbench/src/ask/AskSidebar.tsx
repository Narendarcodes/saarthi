import {ASK_DEFAULTS, useSettingsScope} from '../settings/store';
import {useCallback, useEffect, useRef, useState} from 'react';
import {HalftoneShader} from '../brand/HalftoneShader';
import {Button} from '@astryxdesign/core/Button';
import {ChatComposer} from '@astryxdesign/core/Chat';
import {HStack} from '@astryxdesign/core/HStack';
import {Icon} from '@astryxdesign/core/Icon';
import {Text} from '@astryxdesign/core/Text';
import {VStack} from '@astryxdesign/core/VStack';
import {UnverifiedChip} from '../evidence/EvidenceChip';
import {AnswerView, countableParts} from './answerRegistry';
import {planQuestion, toParts, type AskContext} from './toolAnswer';
import type {AnswerPart} from './answerRegistry';
import {Saarthi, ThinkingDots, type SaarthiState} from './Saarthi';
import {followUpsFromParts} from './followUps.ts';
import {askLogPayload} from './askLog.ts';
import '../review/s02.css';
import {askStatus} from './status.ts';
import {clearThreads, listThreads, saveThread, threadTitle, type Thread} from './threads.ts';
import {runTool, suggestionsFor} from './runTool.ts';
import './a1a2.css';
import {micLabel, probeLocalAsr, recordingSupport, transcribeClip, withTranscript, type MicState} from './voice';
import {dprUrl} from '../data/api';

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

type Turn = {id: number; question: string; tool?: string; model?: string; parts?: AnswerPart[]; error?: string; pending?: boolean; stopped?: boolean;
  calls?: {name: string; sourced: number}[]; ms?: number; t0?: number; tokens?: number | null;
  /** Phase 2: live steps from streamed AG-UI-named events (real tool calls only). */
  steps?: {key: string; label: string; done: boolean}[]; followUps?: string[]; viaTools?: boolean; actions?: {label: string; screen: string}[]};

type AskEvent = {type: string; [k: string]: unknown};

/** Assistant persona: name confirmed by the owner 5 Dec 2026 20:45 IST; animated mascot in Saarthi.tsx. */
export const ASSISTANT_NAME = 'Saarthi';
const STEP_LABEL: Record<string, string> = {
  dpr_findings: 'Read the check results (findings)',
  dpr_facts: 'Read extracted values',
  dpr_standards_search: 'Searched IRC codes',
  dpr_evidence_search: 'Searched the DPR reports',
};

type Bridge = AskContext & {llm?: string | null; llm_ok?: boolean | null; llm_reason?: string | null};
function useBridge(): Bridge | null {
  const [ctx, setCtx] = useState<Bridge | null>(null);
  useEffect(() => {
    let live = true;
    fetch('/api/dpr/health', {cache: 'no-store'})
      .then(r => (r.ok ? r.json() : null))
      .catch(() => null)
      .then(j => live && j?.ok && setCtx({project: j.project ?? null, edition: String(j.edition), llm: j.llm ?? null, llm_ok: j.llm_ok ?? null, llm_reason: j.llm_reason ?? null}));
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

const session = () => { try { return globalThis.sessionStorage; } catch { return undefined; } };

export function AskSidebar({contextLabel, projectId: projectIdProp, screen, onClose}: {contextLabel: string; projectId?: string; screen?: string; onClose?: () => void}) {
  const projectId = projectIdProp ?? 'p1';
  // Spec 13 A2: threads are kept per project (session storage); workspace screens have their own list.
  const scope = projectIdProp ?? '_workspace';
  const [turns, setTurns] = useState<Turn[]>([]);
  const [threadId, setThreadId] = useState<string | null>(null);
  const [recent, setRecent] = useState<Thread<Turn>[]>(() => listThreads<Turn>(session(), scope));
  const [menuOpen, setMenuOpen] = useState(false);
  const aborts = useRef(new Map<number, AbortController>());
  const stoppedIds = useRef(new Set<number>());
  const [draft, setDraft] = useState('');
  const voice = useVoice(useCallback((text: string) => setDraft(d => withTranscript(d, text)), []));
  const bridge = useBridge();
  const st = askStatus(bridge);
  const update = (id: number, patch: Partial<Turn>) => setTurns(ts => ts.map(t => (t.id === id ? {...t, ...patch} : t)));
  // Spec 02 AC2.11: each finished turn (answer or error) is saved once to the review log via the bridge.
  const [logged, setLogged] = useState<Record<number, string>>({});
  const sent = useRef(new Set<number>());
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

  // A2: switching project shows that project's chats only.
  const shownScope = useRef(scope);
  useEffect(() => {
    if (shownScope.current === scope) return;
    shownScope.current = scope;
    aborts.current.forEach(a => a.abort());
    setTurns([]); setThreadId(null); setMenuOpen(false);
    setRecent(listThreads<Turn>(session(), scope));
  }, [scope]);
  // Abort any running tool call when the panel unmounts (project switch remounts it).
  useEffect(() => { const m = aborts.current; return () => m.forEach(a => a.abort()); }, []);
  // A2: save the thread once no turn is running (finished turns only).
  useEffect(() => {
    if (!threadId || !turns.length || turns.some(t => t.pending)) return;
    setRecent(saveThread<Turn>(session(), scope, {id: threadId, title: threadTitle(turns[0].question), updated: Date.now(), turns}));
  }, [turns, threadId, scope]);
  const newChat = () => { aborts.current.forEach(a => a.abort()); setTurns([]); setThreadId(null); setMenuOpen(false); };
  const openThread = (t: Thread<Turn>) => { t.turns.forEach(x => sent.current.add(x.id)); setTurns(t.turns); setThreadId(t.id); setMenuOpen(false); };
  const clearAll = () => { clearThreads(session(), scope); setRecent([]); newChat(); };
  /** AC13.6: Stop aborts the request and marks the turn Stopped; anything that arrives later is ignored. */
  const stop = (id: number) => { stoppedIds.current.add(id); aborts.current.get(id)?.abort(); aborts.current.delete(id); update(id, {pending: false, stopped: true}); };
  const retry = (t: Turn) => { setTurns(ts => ts.filter(x => x.id !== t.id)); onSubmit(t.question); };

  const onSubmit = (value: string) => {
    const q = value.trim();
    if (!q) return;
    const id = Date.now();
    if (!threadId) setThreadId(String(id));
    if (bridge && st.useModel) {
      // Phase 2: the model picks dpr_* tools server-side; the bridge streams AG-UI-named events as NDJSON.
      setTurns(t => [...t, {id, question: q, tool: `${bridge.llm} (choosing tools)`, model: bridge.llm ?? undefined, pending: true, t0: performance.now(), steps: []}]);
      streamAsk(q, ev => { if (!stoppedIds.current.has(id)) setTurns(ts => ts.map(t => (t.id === id ? applyEvent(t, ev) : t))); })
        .catch(e => { if (!stoppedIds.current.has(id)) update(id, {pending: false, error: String(e)}); });
      return;
    }
    const call = bridge ? planQuestion(q, bridge) : null;
    const t0 = performance.now();
    setTurns(t => [...t, {id, question: q, ...(call ? {tool: call.name, pending: true} : {})}]);
    if (!bridge) return;
    if (!call) return update(id, {error: 'No project selected.'});
    const ac = new AbortController();
    aborts.current.set(id, ac);
    runTool(call, (u, i) => fetch(u, i), ac.signal).then(out => {
      aborts.current.delete(id);
      if ('stopped' in out) return;
      if (out.ok) update(id, {pending: false, ms: performance.now() - t0, parts: toParts(call, out.result), viaTools: true, followUps: followUpsFromParts(toParts(call, out.result)),
        actions: call.name === 'dpr_findings' ? [{label: 'Open all checks in Evaluation Centre', screen: 'evaluation-centre'}] : []});
      else update(id, {pending: false, ms: performance.now() - t0, error: out.error});
    });
  };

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
  const mood: SaarthiState = anyPending ? 'thinking' : replying ? 'replying' : 'idle';
  const lastId = turns.length ? turns[turns.length - 1].id : null;

  const live = st.on;
  const status = st.label;
  return (
    <div className="hy-ask">
      <div className="hy-ask__card">
        {/* Owner 5 Dec 2026: the Saarthi logo appears only here, in the assistant panel. */}
        <div className="hy-ask__head hy-halftone-host">
          <HalftoneShader motif="jaali" intensity={0.6} />
          <span className="hy-ask__logo"><Saarthi state={mood} size={28} bubble={false} label={ASSISTANT_NAME} /></span>
          <div className="hy-halftone-scrim">
            <div className="hy-ask__name">{ASSISTANT_NAME}</div>
            <div className="hy-ask__role">Review assistant</div>
          </div>
          <span className="hy-ask__status" title={st.detail} data-state={st.useModel ? 'model' : st.on ? 'tools' : 'off'}>
            <i className="hy-ask__dot" data-on={live ? 'true' : 'false'} />{status}
          </span>
          {onClose ? (
            <Button className="hy-ask__close" label="Close assistant" tooltip="Close assistant" variant="ghost" size="sm" isIconOnly
              icon={<Icon icon="close" size="sm" />} onClick={onClose} />
          ) : null}
        </div>
        <div className="sa-shell__bar" onKeyDown={e => { if (e.key === 'Escape' && menuOpen) { e.stopPropagation(); setMenuOpen(false); } }}>
          <span className="sa-shell__title" title={turns[0]?.question}>{turns.length ? threadTitle(turns[0].question) : 'New chat'}</span>
          <button type="button" className="sa-shell__btn" onClick={newChat} disabled={!turns.length}>New chat</button>
          <button type="button" className="sa-shell__btn" data-icon="true" aria-label="Chat menu" aria-haspopup="menu" aria-expanded={menuOpen} onClick={() => setMenuOpen(o => !o)}>⋮</button>
          {menuOpen ? (
            <div className="sa-menu" role="menu" aria-label="Chat menu">
              <div className="sa-menu__h">Recent chats</div>
              {recent.length ? recent.map(t => (
                <button key={t.id} type="button" role="menuitem" title={t.title} onClick={() => openThread(t)}>{t.title}</button>
              )) : <div className="sa-menu__empty">No chats yet for this project</div>}
              <hr />
              <button type="button" role="menuitem" onClick={clearAll} disabled={!recent.length && !turns.length}>Clear chats</button>
            </div>
          ) : null}
        </div>
        <div className="hy-ask__body">
          {turns.length === 0 ? (
            <div className="hy-ask__hello hy-halftone-host">
              <HalftoneShader motif="rangoli" intensity={0.5} />
              <div className="hy-ask__mascot"><Saarthi state={mood} size={150} label={ASSISTANT_NAME} /></div>
              <p className="hy-ask__greet">How can I help you?</p>
              <p className="hy-ask__intro">Every answer cites the report page or IRC clause it comes from.</p>
              <div className="hy-ask__pills">
                {suggestionsFor(screen).map(q => (
                  <button key={q} type="button" className="hy-ask__pill" onClick={() => onSubmit(q)}>{q}</button>
                ))}
              </div>
              {recent[0] ? <button type="button" className="sa-continue" title={recent[0].title} onClick={() => openThread(recent[0])}>Continue here: {recent[0].title}</button> : null}
            </div>
          ) : (
            <div className="hy-ask__turns">{turns.map(t => (
              <VStack key={t.id} gap={2}>
                <div className="hy-ask__q">{t.question}</div>
                <div className="hy-ask__who"><Saarthi state={t.pending ? 'thinking' : t.id === lastId ? (mood === 'replying' ? 'replying' : 'idle') : 'idle'} size={30} bubble={false} label={ASSISTANT_NAME} />{ASSISTANT_NAME}{t.pending ? <ThinkingDots label={`${ASSISTANT_NAME} is working`} /> : null}</div>
                {t.parts ? (
                  <VStack gap={2}>
                    <AnswerView parts={t.parts} />
                    {t.viaTools && bridge?.llm ? <p className="hy-ask__via">Answered straight from the review tools because the language model is offline.</p> : null}
                    {t.actions?.length ? (
                      <div className="hy-next">
                        {t.actions.map(a => <a key={a.label} className="hy-next__act" href={`#/p/${projectId}/${a.screen}`}>{a.label}</a>)}
                      </div>
                    ) : null}
                    {t.followUps?.length && t.id === lastId ? (
                      <div className="hy-next" aria-label="Suggested follow-up questions">
                        {t.followUps.map(f => <button key={f} type="button" className="hy-ask__pill" onClick={() => onSubmit(f)}>{f}</button>)}
                      </div>
                    ) : null}
                    <StepTrace turn={t} />
                    <LogLine state={logged[t.id]} />
                  </VStack>
                ) : t.pending ? (
                  <>
                    <StepTrace turn={t} />
                    <div className="sa-skel" aria-hidden="true"><i /><i /><i /></div>
                    <div className="sa-turn-state" data-state="answering"><button type="button" className="sa-shell__btn" onClick={() => stop(t.id)}>Stop</button></div>
                  </>
                ) : t.stopped ? (
                  <div className="sa-turn-state" data-state="stopped"><b>Stopped</b><button type="button" className="sa-shell__btn" onClick={() => retry(t)}>Retry</button></div>
                ) : t.error ? (
                  <div className="hy-unverified-block">
                    <HStack gap={1} vAlign="center" wrap="wrap">
                      <UnverifiedChip reason={t.error} />
                      <Text type="supporting" color="secondary">Not answered: {t.error}</Text>
                      <button type="button" className="sa-shell__btn" onClick={() => retry(t)}>Retry</button>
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
              </VStack>
            ))}</div>
          )}
        </div>
        <div className="hy-ask__composer">
          <span className="hy-ask__ctx" title="The screen you are on">◎ {contextLabel}</span>
          <ChatComposer onSubmit={onSubmit} value={draft} onChange={setDraft} placeholder="Ask something…" density="compact"
            status={voice.error ? {type: 'warning', message: voice.error} : undefined}
            sendActions={
              <Button className="hy-ask__mic" data-state={voice.state} label={micLabel(voice.state, voice.reason)} tooltip={micLabel(voice.state, voice.reason)}
                variant="ghost" size="md" isIconOnly isDisabled={voice.state === 'unavailable' || voice.state === 'transcribing'}
                isLoading={voice.state === 'transcribing'} aria-pressed={voice.state === 'recording'}
                icon={<Icon icon="microphone" size="md" />} onClick={voice.toggle} />
            } />
        </div>
      </div>
      <div className="hy-ask__foot">Statements without a source are marked Unverified</div>
    </div>
  );
}

/** Spec 02 AC2.11: whether this turn reached the review log (shown in Run history › Activity). */
function LogLine({state}: {state?: string}) {
  if (!state) return null;
  return <p className="hy-ask__logged" data-ok={state === 'saved' ? 'true' : 'false'}>{state === 'saved' ? 'Saved to the review log' : `Not saved to the review log: ${state}`}</p>;
}

/** Honest transparency: the real tool calls behind an answer (no invented "thinking"). */
function StepTrace({turn}: {turn: Turn}) {
  const view = useSettingsScope('ask', ASK_DEFAULTS).value.transcriptView;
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
  return (
    <details className="hy-steps" open={view === 'normal' || undefined}>
      <summary>Worked{secs} · {n} step{n === 1 ? '' : 's'} · {turn.parts ? countableParts(turn.parts).length : 0} of {turn.parts?.length ?? 0} parts sourced{turn.model ? ` · ${turn.model}` : ''}</summary>
      <ol>
        {calls.length
          ? calls.map((c, i) => <li key={i}>{STEP_LABEL[c.name] ?? c.name} · {c.sourced} source{c.sourced === 1 ? '' : 's'}</li>)
          : <li>{STEP_LABEL[turn.tool ?? ''] ?? turn.tool}</li>}
      </ol>
    </details>
  );
}

/** POST /api/dpr/ask and feed each NDJSON event to onEvent; a plain-JSON reply (older bridge) is mapped to RUN_FINISHED. */
async function streamAsk(question: string, onEvent: (ev: AskEvent) => void): Promise<void> {
  const r = await fetch(dprUrl('/ask'), {method: 'POST', headers: {'content-type': 'application/json', accept: 'application/x-ndjson', 'x-saarthi-client': 'workbench'}, body: JSON.stringify({question})});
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
      const label = `${STEP_LABEL[String(ev.name)] ?? String(ev.name)} · ${Number(ev.sourced ?? 0)} source${Number(ev.sourced) === 1 ? '' : 's'}`;
      if (i >= 0) steps[i] = {...steps[i], label, done: true};
      return {...t, steps};
    }
    case 'RUN_FINISHED': {
      const calls = (ev.calls as {name: string; sourced: number}[] | undefined) ?? [];
      return {...t, pending: false, steps, model: String(ev.model ?? t.model ?? ''), calls, tokens: typeof ev.tokens === 'number' ? ev.tokens : null, parts: (ev.parts as AnswerPart[]) ?? [],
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
