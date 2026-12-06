// node --experimental-strip-types --test tests/voice.test.ts  (no microphone, no network: fetch is a stub)
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {LOCAL_ASR_URL, micLabel, probeLocalAsr, recordingSupport, transcribeClip, withTranscript} from '../src/ask/voice.ts';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {status, headers: {'content-type': 'application/json'}});

test('the ASR endpoint is loopback only', () => {
  assert.equal(new URL(LOCAL_ASR_URL).hostname, '127.0.0.1');
  assert.equal(new URL(LOCAL_ASR_URL).port, '8008');
});

test('recording support needs getUserMedia and MediaRecorder', () => {
  assert.equal(recordingSupport({}).ok, false);
  assert.equal(recordingSupport({navigator: {mediaDevices: {getUserMedia: () => 0}}}).ok, false);
  const ok = recordingSupport({navigator: {mediaDevices: {getUserMedia: () => 0}}, MediaRecorder: function () {}});
  assert.equal(ok.ok, true);
});

test('probe: server up with an engine enables the mic; anything else disables it with a reason', async () => {
  const seen: string[] = [];
  assert.deepEqual(await probeLocalAsr(async u => (seen.push(u), json({status: 'ok', engine: 'nemo'}))), {ok: true});
  assert.deepEqual(seen, [`${LOCAL_ASR_URL}/health`]);
  for (const f of [async () => json({status: 'ok', engine: 'none'}), async () => json({}, 503), async () => { throw new TypeError('refused'); }]) {
    const s = await probeLocalAsr(f);
    assert.equal(s.ok, false);
    assert.ok(!s.ok && s.reason.length > 10);
  }
});

test('transcribe posts the clip as multipart file + language to /transcribe and trims the text', async () => {
  let url = '', body: FormData | undefined;
  const text = await transcribeClip(new Blob(['x'], {type: 'audio/webm'}), async (u, i) => {
    url = u; body = i?.body as FormData;
    return json({text: '  why did the checks fail? ', language: 'en'});
  });
  assert.equal(url, `${LOCAL_ASR_URL}/transcribe`);
  assert.ok(body?.get('file') instanceof Blob);
  assert.equal(body?.get('language'), 'en');
  assert.equal(text, 'why did the checks fail?');
  await assert.rejects(transcribeClip(new Blob(['x']), async () => json({detail: 'x'}, 503)), /503/);
  assert.equal(await transcribeClip(new Blob(['x']), async () => json({})), '');
});

test('a transcript is appended to the draft, never replacing it', () => {
  assert.equal(withTranscript('', 'hello'), 'hello');
  assert.equal(withTranscript('Which numbers  ', 'differ?'), 'Which numbers differ?');
  assert.equal(withTranscript('keep me', '   '), 'keep me');
});

test('mic labels: unavailable shows the reason as the tooltip', () => {
  assert.equal(micLabel('unavailable', 'Start the server'), 'Start the server');
  assert.match(micLabel('idle'), /voice/i);
  assert.match(micLabel('recording'), /stop/i);
});

test('no remote recogniser and no key in the voice module', () => {
  const src = readFileSync(new URL('../src/ask/voice.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /new\s+(webkit)?SpeechRecognition|https:\/\/|api[_-]?key/i);
});
