/**
 * Voice input for the Ask composer, on the repo's existing local speech path: the same loopback ASR
 * server the main client's voice pill uses (scripts/asr_inference_server.py, POST /transcribe with a
 * webm clip as `file` plus `language`, reply {text}). Audio never leaves this machine: there is no
 * remote recogniser and no key. The browser Web Speech API is deliberately not used, because some
 * browsers send that audio to a cloud service. When the browser cannot record, or the local server is
 * not running, the mic is shown disabled with the reason as its tooltip.
 */
export const LOCAL_ASR_URL = 'http://127.0.0.1:8008';
/** Workbench questions are asked in English; the ASR server auto-detects where its engine can. */
export const ASR_LANGUAGE = 'en';

export type VoiceStatus = {ok: true} | {ok: false; reason: string};
type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

/** Can this browser record a clip at all? (getUserMedia + MediaRecorder; no network involved.) */
export function recordingSupport(env: {navigator?: {mediaDevices?: {getUserMedia?: unknown}}; MediaRecorder?: unknown}): VoiceStatus {
  if (typeof env.navigator?.mediaDevices?.getUserMedia !== 'function') return {ok: false, reason: 'Voice input is not supported in this browser (no microphone access).'};
  if (typeof env.MediaRecorder !== 'function') return {ok: false, reason: 'Voice input is not supported in this browser (no audio recorder).'};
  return {ok: true};
}

/** Is the local speech server up with an engine loaded? Any failure means "off", never a guess. */
export async function probeLocalAsr(fetchImpl: Fetch, base = LOCAL_ASR_URL): Promise<VoiceStatus> {
  const off = {ok: false as const, reason: `Voice input needs the local speech server at ${base}. Start it to use the mic.`};
  try {
    const r = await fetchImpl(`${base}/health`, {cache: 'no-store'});
    if (!r.ok) return off;
    const j = (await r.json()) as {status?: string; engine?: string};
    if (j?.status !== 'ok') return off;
    if (!j.engine || j.engine === 'none') return {ok: false, reason: 'The local speech server is running but has no speech model loaded.'};
    return {ok: true};
  } catch {
    return off;
  }
}

/** Send one recorded clip to the local server; resolves to the trimmed transcript ('' when nothing was heard). */
export async function transcribeClip(clip: Blob, fetchImpl: Fetch, base = LOCAL_ASR_URL, language = ASR_LANGUAGE): Promise<string> {
  const form = new FormData();
  form.append('file', clip, 'ask-voice.webm');
  form.append('language', language);
  const r = await fetchImpl(`${base}/transcribe`, {method: 'POST', body: form});
  if (!r.ok) throw new Error(`Local speech server error ${r.status}`);
  const j = (await r.json()) as {text?: unknown};
  return typeof j?.text === 'string' ? j.text.trim() : '';
}

/** Put a transcript into the draft: appended after what is already typed, never replacing it. */
export function withTranscript(draft: string, text: string): string {
  const t = text.trim();
  if (!t) return draft;
  return draft.trim() ? `${draft.replace(/\s+$/, '')} ${t}` : t;
}

export type MicState = 'unavailable' | 'idle' | 'recording' | 'transcribing';

/** Mic button label/tooltip for each state (the reason text when unavailable). */
export function micLabel(state: MicState, reason?: string): string {
  switch (state) {
    case 'recording': return 'Stop recording and transcribe';
    case 'transcribing': return 'Transcribing…';
    case 'unavailable': return reason ?? 'Voice input is unavailable.';
    default: return 'Ask by voice (transcribed on this computer)';
  }
}
