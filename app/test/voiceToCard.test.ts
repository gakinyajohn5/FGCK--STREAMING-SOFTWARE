/**
 * A WAV file -> real voice detector -> real speech service -> real speech panel -> real verse detector -> card on screen.
 * Faked: the microphone, whisper-server, the Electron bridge. Run with: npm run test:speech
 */
import { JSDOM } from 'jsdom';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { SpeechSuggestionMessage } from '../shared/speechTypes';
import type { SpeechTap, StandaloneCapture } from '../main/services/speechTap';
import { SpeechService, syntheticSpeech } from '../main/services/speech';
import { pcmToWav, SAMPLE_RATE } from '../main/services/vad';
import { EngineError, ModelCatalog, buildPrompt, defaultThreads, type SpeechEngine } from '../main/services/whisperServer';
import { reduceApp } from '../shared/appEvents';
import { INITIAL_STATE } from '../../state/reducer';
import { findCitations } from '../../state/verseParser';

let fails = 0;
const check = (ok: boolean, name: string): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`);
  if (!ok) fails++;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(ok: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !ok(); i++) await sleep(20);
}

async function main(): Promise<void> {
  // ---- the operator window
  const dom = new JSDOM(readFileSync(resolve('app/renderer/operator/index.html'), 'utf8'), { url: 'https://studio.test/', storageQuota: 60_000_000 });
  const g = globalThis as Record<string, unknown>;
  const sent: { type: string; event?: { type: string; slides?: { ref?: string; lines: string[] }[] } }[] = [];
  let toOperator: (m: SpeechSuggestionMessage) => void = () => undefined;
  const bridge = {
    send: (m: (typeof sent)[number]) => sent.push(m),
    speechControl: async () => ({ ok: false, error: '' }),
    onSpeechStatus: () => () => undefined,
    onSpeechSuggestion: (cb: typeof toOperator) => ((toOperator = cb), () => undefined),
  };
  Object.assign(dom.window, { studioApi: bridge });
  for (const k of ['window', 'document', 'localStorage', 'HTMLElement'] as const) g[k] = k === 'window' ? dom.window : dom.window[k];
  const doc = dom.window.document;
  const { initDetections, getDetector } = await import('../renderer/operator/docks/detections');
  const { initSpeech } = await import('../renderer/operator/docks/speech');
  const { bible } = await import('../renderer/operator/docks/library');
  const { emit } = await import('../renderer/operator/core/ctx');
  await bible.importBible(JSON.parse(readFileSync(resolve('app/data/kjv.pack.json'), 'utf8')));
  initDetections();
  initSpeech(doc.getElementById('voiceBody') as HTMLElement, () => undefined);

  // ---- the main process
  const dir = mkdtempSync(join(tmpdir(), 'fgck-card-'));
  mkdirSync(join(dir, 'models'), { recursive: true });
  writeFileSync(join(dir, 'models', 'ggml-medium-q5_0.bin'), Buffer.alloc(2_200_000));
  writeFileSync(join(dir, 'models', 'ggml-base-q5_1.bin'), Buffer.alloc(1_100_000));
  let say = 'John chapter three verse sixteen.';
  let jobMs = 0;
  let timeouts = false;
  let clock = 1_000_000;
  let queue: Buffer[] = [];
  const logs: string[] = [];
  const engine: SpeechEngine = {
    start: async () => undefined,
    stop: async () => undefined,
    isRunning: () => true,
    onExit: () => undefined,
    transcribe: async (wav) => {
      if (wav.toString('ascii', 0, 4) !== 'RIFF') throw new Error('not a WAV');
      clock += jobMs;
      return say;
    },
  };
  const svc = new SpeechService({
    feed: { setBeforeSpawn: () => undefined, addListener: () => () => undefined, setTapPort: () => undefined, hasMicrophone: () => true, isTapActive: () => true, isWanted: () => true, isRunning: () => true, getAudioDevice: () => 'Mic' },
    tap: { port: 1, bind: async () => 1, setListening: () => undefined, read: () => Buffer.concat(queue.splice(0)), lastDataAt: () => clock, close: () => undefined } as unknown as SpeechTap,
    capture: { start: () => undefined, stop: async () => undefined, isRunning: () => false } as unknown as StandaloneCapture,
    catalog: new ModelCatalog({ bundled: join(dir, 'none'), user: dir }),
    findEngine: () => 'whisper-server.exe',
    makeEngine: (_exe, model) => ({
      ...engine,
      transcribe: async (wav, o) => {
        if (timeouts && model.includes('medium')) throw new EngineError('timeout', 'too slow');
        return engine.transcribe(wav, o);
      },
    }),
    readCpu: () => 10,
    loadPrefs: () => ({ language: 'auto', model: null }),
    savePrefs: () => undefined,
    defaultLanguage: 'auto',
    modelFolder: dir,
    sendStatus: () => undefined,
    sendSuggestion: (m) => toOperator(JSON.parse(JSON.stringify(m)) as SpeechSuggestionMessage),
    log: (l) => logs.push(l),
    now: () => clock,
    tuning: { pollMs: 10 },
  });
  await svc.init();
  await svc.control({ action: 'start' });

  const silence = Buffer.alloc(SAMPLE_RATE * 2);
  const wavFile = join(dir, 'clip.wav');
  writeFileSync(wavFile, pcmToWav(Buffer.concat([silence, syntheticSpeech(2000), silence])));
  const speak = async (text: string): Promise<void> => {
    say = text;
    clock += 30_000; // past the 20 s repeat guard
    const before = logs.filter((l) => l.includes('characters in')).length;
    queue.push(readFileSync(wavFile).subarray(44));
    await until(() => logs.filter((l) => l.includes('characters in')).length > before);
    await getDetector()?.idle();
    await sleep(30);
  };
  const cards = (): string[] => Array.from(doc.querySelectorAll('#dock-detections .det-card')).map((c) => `${c.querySelector('.det-ref')?.textContent} ${c.querySelector('.det-tr')?.textContent}`);

  await speak('John chapter three verse sixteen.');
  check(cards()[0] === 'John 3:16 KJV' && cards().length === 1, `WAV -> one card for John 3:16 (${cards().join(', ')})`);
  check((doc.getElementById('spHeard')?.textContent ?? '').includes('John chapter three'), 'the Voice tab shows the last heard text');
  check(!sent.some((m) => m.event?.type === 'APP_ADD_SLIDES'), 'nothing is sent to Preview without a click');
  (doc.querySelector('[data-det="send"]') as HTMLElement).click();
  await until(() => sent.some((m) => m.event?.type === 'APP_ADD_SLIDES'));
  const slide = sent.find((m) => m.event?.type === 'APP_ADD_SLIDES')?.event?.slides?.[0];
  check(slide?.ref === 'John 3:16 (KJV)' && !!slide.lines[0].startsWith('For God so loved'), 'clicking the card sends the verse in the right translation');
  await speak('For God so loved the world that he gave his only begotten son');
  check(cards().length === 1, 'quoting the same verse does not add a second card');
  await speak('Zaburi ya ishirini na tatu mstari wa kwanza');
  check(cards()[0] === 'Psalms 23:1 KJV', `Kiswahili reference becomes a card (${cards()[0]})`);

  // ---- a second translation chosen in the Bible tab (a one-verse stand-in, not a real Swahili Bible)
  await bible.importBible({ info: { id: 'TEST-SW', name: 'Test Swahili', language: 'sw' }, books: { ROM: { '8': [...Array(27).fill('x'), 'MAANDISHI YA MAJARIBIO'] } } });
  const sel = doc.getElementById('bibleVersion') as HTMLSelectElement;
  sel.innerHTML = '<option value="TEST-SW">TEST-SW</option>';
  emit('bibles');
  await speak('Warumi sura ya nane mstari wa ishirini na nane');
  check(cards()[0]?.endsWith('TEST-SW') && !!doc.querySelector('.det-text')?.textContent?.includes('MAJARIBIO'), `the card follows the Bible tab's translation (${cards()[0]})`);

  // ---- too slow: the smaller model takes over instead of listening switching off
  check(svc.status().model === 'ggml-medium-q5_0.bin', 'medium is used first');
  jobMs = 20_000;
  await speak('Praise the Lord.');
  await speak('Praise the Lord.');
  await until(() => svc.status().state === 'listening');
  check(svc.status().model === 'ggml-base-q5_1.bin' && svc.status().message.includes('smaller model'), `slow medium -> base, with a message (${svc.status().model}, ${svc.status().state})`);

  // ---- "Test this computer": a model that starts but never answers in time
  await svc.control({ action: 'stop' });
  jobMs = 100;
  timeouts = true;
  await svc.control({ action: 'setModel', model: 'ggml-medium-q5_0.bin' });
  const tested = (await svc.control({ action: 'test' })).test;
  check(tested?.ok === true && tested.model === 'ggml-base-q5_1.bin', `test moves on to base when medium times out (${tested?.message})`);

  // ---- pressing a song shows only that song and leaves the screen alone
  const song = (n: string) => ['1', '2'].map((i) => ({ id: `song:${n}:${i}`, kind: 'lyric' as const, section: n, lines: [n + i] }));
  let st = reduceApp(INITIAL_STATE, { type: 'APP_SHOW_SONG', title: 'a', slides: song('a') });
  st = reduceApp(st, { type: 'APP_SHOW_SONG', title: 'b', slides: song('b') });
  check(st.slides.map((s) => s.lines[0]).join() === 'a1,b1,b2' && st.liveIndex === 0 && st.previewIndex === 1, 'new song replaces the list; the slide on screen is held');
  st = reduceApp(st, { type: 'APP_SHOW_SONG', title: 'c', slides: song('c') });
  check(st.slides.map((s) => s.lines[0]).join() === 'a1,c1,c2', 'songs never pile up');
  st = reduceApp(st, { type: 'TAKE_LIVE' });
  check(st.slides.map((s) => s.lines[0]).join() === 'c1,c2' && st.liveIndex === 0 && st.previewIndex === 0, 'the held slide goes once another is shown');
  st = reduceApp(st, { type: 'APP_SHOW_SONG', title: 'c', slides: song('c') });
  check(st.slides.length === 2, 'pressing the song that is on screen adds nothing');

  check((['en', 'sw', 'auto'] as const).every((l) => findCitations(buildPrompt(l)).length === 0), 'the engine hint holds no verse reference it could echo');
  check(defaultThreads(4) === 3 && defaultThreads(8) === 5 && defaultThreads(2) === 2, 'threads follow the processor count');

  await svc.dispose();
  rmSync(dir, { recursive: true, force: true });
  console.log(fails ? `\n${fails} check(s) FAILED` : '\nAll voice-to-card checks passed.');
  process.exit(fails ? 1 : 0);
}
void main();
