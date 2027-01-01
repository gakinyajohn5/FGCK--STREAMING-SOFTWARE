/**
 * Fake-stream test: a mock EncoderRunner stands in for ffmpeg.
 * Shows that when the stream drops, the runner backs off and recovers, the recording is
 * untouched, the projector peer keeps receiving frames, and the key never leaks.
 */
import { IpcBridge, type IpcEvent, type IpcPeer } from '../../host/ipcBridge';
import { StreamRunner, type EncoderHandle, type EncoderHooks, type EncoderRunner, type EncoderSpec, type RunnerStatus } from '../../host/streamRunner';
import { INITIAL_STATE } from '../../state/reducer';
import { reduceApp, sanitizeEvent, type AnyEvent } from '../shared/appEvents';
import { CameraWatch } from '../../shell/cameraWatch';
import { parseDshowAudioDevices } from '../main/audioDevices';
import type { StudioState } from '../../types';

const KEY = 'sk_live_SECRET123456';
let failures = 0;
const check = (ok: boolean, what: string) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`);
  if (!ok) failures++;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

class MockEncoder implements EncoderRunner {
  launches: { channel: 'stream' | 'recording'; hooks: EncoderHooks; stop: () => void }[] = [];
  /** How the next launches of the stream behave: 'fail' exits at once, 'ok' runs. */
  streamMode: 'fail' | 'ok' = 'fail';
  launch(spec: EncoderSpec, hooks: EncoderHooks): EncoderHandle {
    const channel: 'stream' | 'recording' = spec.args.includes('segment') ? 'recording' : 'stream';
    const sender = spec.args.includes('flv'); // only the platform senders feel the network
    let alive = true;
    let timer: ReturnType<typeof setInterval> | null = null;
    const end = (code: number | null) => {
      if (!alive) return;
      alive = false;
      if (timer) clearInterval(timer);
      setTimeout(() => hooks.onExit(code), 0);
    };
    const entry = { channel, hooks, stop: () => end(1) };
    this.launches.push(entry);
    setTimeout(() => {
      if (sender && this.streamMode === 'fail') {
        hooks.onLog(`Connection to rtmps://live.example.com/app/${KEY} failed (key ${KEY})`);
        end(1);
        return;
      }
      let t = 1;
      timer = setInterval(() => alive && hooks.onProgress((t += 1_000_000)), 10);
    }, 0);
    return { requestStop: () => end(0), kill: () => end(null) };
  }
}

async function main(): Promise<void> {
  // ---- real reducer-backed store, fake windows
  let state: StudioState = INITIAL_STATE;
  const listeners = new Set<() => void>();
  const store = {
    getState: () => state,
    dispatch: (e: unknown) => {
      const safe = sanitizeEvent(e);
      if (safe) {
        state = reduceApp(state, safe as AnyEvent);
        listeners.forEach((l) => l());
      }
    },
    subscribe: (l: () => void) => (listeners.add(l), () => listeners.delete(l)),
  };
  const mock = new MockEncoder();
  const runner = new StreamRunner(mock, { baseDelayMs: 40, maxDelayMs: 160, stallTimeoutMs: 5_000, stableAfterMs: 100, stopGraceMs: 200 }, () => undefined);
  const bridge = new IpcBridge(store, runner, {
    relayPorts: { youtube: 5101, facebook: 5102, tiktok: 5103, custom: 5104 },
      streamInputArgs: ['-f', 'mpegts', '-i', 'udp://127.0.0.1:1'],
    recording: { directory: '/tmp/fgck-test', inputArgs: ['-f', 'mpegts', '-i', 'udp://127.0.0.1:2'], segmentSeconds: 600 },
  });

  const screenFrames: string[] = [];
  const operatorEvents: IpcEvent[] = [];
  const screenPeer: IpcPeer = { role: 'screen', send: (e) => { if (e.type === 'output:frame') screenFrames.push(e.frame.slide?.section ?? '-'); }, onMessage: () => () => undefined };
  let operatorSend: (m: unknown) => void = () => undefined;
  const operatorPeer: IpcPeer = {
    role: 'operator',
    send: (e) => operatorEvents.push(e),
    onMessage: (l) => ((operatorSend = l), () => undefined),
  };
  bridge.attach(screenPeer);
  bridge.attach(operatorPeer);

  // Slides: show the first one on the projector.
  operatorSend({ type: 'studio:dispatch', event: { type: 'APP_ADD_SLIDES', title: 'T', slides: [
    { id: 'a', kind: 'lyric', section: 'Verse 1', lines: ['one'] },
    { id: 'b', kind: 'lyric', section: 'Chorus', lines: ['two'] },
  ] } });
  operatorSend({ type: 'studio:dispatch', event: { type: 'TAKE_LIVE', index: 0 } });
  check(state.liveIndex === 0 && state.slides.length === 2, 'app events load slides and take one live');

  // ---- start recording and a stream that cannot connect
  operatorSend({ type: 'recording:start' });
  operatorSend({ type: 'stream:start', destinations: [{ id: 'custom', server: 'rtmps://live.example.com/app', key: KEY }] });
  const delays: number[] = [];
  const seen: RunnerStatus[] = [];
  runner.subscribe((s) => { seen.push(s); if (s.channel === 'stream' && s.state === 'backoff') delays.push(s.retryInMs); });
  await sleep(500);
  check(delays.length >= 3, `stream backed off repeatedly (${delays.length} retries)`);
  check(delays.every((d, i) => i === 0 || d >= delays[i - 1]) && Math.max(...delays) <= 160, `backoff grows then caps: ${delays.join(', ')} ms`);
  check(runner.getStatus('recording').state === 'live', 'recording stays LIVE while the stream is down');

  // ---- projector keeps working during the outage
  const before = screenFrames.length;
  operatorSend({ type: 'studio:dispatch', event: { type: 'TAKE_LIVE', index: 1 } });
  check(screenFrames.length > before && screenFrames[screenFrames.length - 1] === 'Chorus', 'projector received the next slide during the outage');

  // ---- recover
  mock.streamMode = 'ok';
  await sleep(500);
  check(runner.getStatus('stream').state === 'live', 'stream recovered to LIVE by itself');

  // ---- drop the network again after it was live
  const streamLaunch = [...mock.launches].reverse().find((l) => l.channel === 'stream');
  mock.streamMode = 'fail';
  streamLaunch?.stop();
  await sleep(150);
  check(runner.getStatus('stream').state === 'backoff', 'a live stream that drops goes back to backoff');
  mock.streamMode = 'ok';
  await sleep(500);
  check(runner.getStatus('stream').state === 'live', 'and recovers again');
  check(runner.getStatus('recording').state === 'live' && mock.launches.filter((l) => l.channel === 'recording').length === 1, 'recording was never restarted');

  // ---- secrets
  const everything = JSON.stringify([seen, operatorEvents.filter((e) => e.type !== 'studio:state')]);
  check(!everything.includes(KEY), 'the stream key appears in no status or error sent to the operator');
  check(!JSON.stringify(operatorEvents).includes(KEY), 'the stream key appears in nothing sent to the operator window');

  // ---- bad events are refused
  const slidesBefore = state.slides.length;
  store.dispatch({ type: 'APP_ADD_SLIDES', title: 'x', slides: 'nope' });
  store.dispatch({ type: 'SET_CHANNEL_LAYOUT', target: 'both', layout: 'wide' });
  check(state.slides.length === slidesBefore && state.screen.layout === INITIAL_STATE.screen.layout, 'malformed events are ignored');

  // ---- stop cleanly
  await bridge.dispose();
  check(runner.getStatus('stream').state === 'stopped' && runner.getStatus('recording').state === 'stopped', 'shutdown stops both cleanly');

  // ---- camera watch uses the church profile
  const events: string[] = [];
  let cs = INITIAL_STATE;
  const watch = new CameraWatch({ dispatch: (e) => { events.push(e.type); cs = reduceApp(cs, e); }, getState: () => cs });
  watch.update([{ deviceId: 'c1', label: 'Hall cam', active: true, motionDetected: false }]);
  check(cs.cameraPrompt?.deviceId === 'c1' && !cs.stream.showCamera && !cs.screen.showCamera, 'camera asks first and shows nothing by itself');
  watch.update([{ deviceId: 'c1', label: 'Hall cam', active: true, motionDetected: false }]);
  check(events.length === 1, 'it does not ask twice');
  cs = reduceApp(cs, { type: 'ANSWER_CAMERA_PROMPT', decision: 'hide', nowMs: Date.now() });
  watch.update([{ deviceId: 'c1', label: 'Hall cam', active: true, motionDetected: false }]);
  check(cs.cameraPrompt === null, 'after "don\'t show" it stays quiet');
  watch.update([]);
  watch.update([{ deviceId: 'c1', label: 'Hall cam', active: true, motionDetected: false }]);
  check(cs.cameraPrompt !== null, 'it asks again when the camera is unplugged and back');

  // ---- audio device parsing
  const sample = '[dshow @ 0x1] "Integrated Camera" (video)\n[dshow @ 0x1]   Alternative name "@device_pnp"\n[dshow @ 0x1] "Microphone (Realtek Audio)" (audio)\n[dshow @ 0x1]   Alternative name "@device_cm_{x}"\n[dshow @ 0x1] "Line In (USB Mixer)" (audio)';
  const mics = parseDshowAudioDevices(sample);
  check(mics.length === 2 && mics[0] === 'Microphone (Realtek Audio)', 'audio device list is read correctly');

  console.log(failures === 0 ? '\nAll checks passed.' : `\n${failures} check(s) FAILED.`);
  process.exit(failures === 0 ? 0 : 1);
}

void main();
