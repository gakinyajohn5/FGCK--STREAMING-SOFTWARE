/**
 * Headless test of 3.0's speech service parts (no Electron, no speech engine, no microphone): the ring buffer, the voice detector,
 * the citation window, suggestion buttons, model list and copy, the command checker, the feeder's speech tap, and the whole
 * SpeechService with a fake engine. Run: npm run test:speech
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import type { SpeechStatus, SpeechSuggestionMessage } from '../../shared/speechTypes';
import { MediaFeed } from '../mediaFeed';
import { CitationWindow, isHallucination } from './citationWindow';
import { copyModelsFrom } from './modelImport';
import { SpeechService, SystemCpuMeter, syntheticSpeech, type SpeechFeed } from './speech';
import { parseSpeechControl } from './speechContract';
import { RingBuffer, standaloneArgs, type SpeechTap, type StandaloneCapture } from './speechTap';
import { SuggestionBook } from './suggestions';
import { freeTcpPort } from './tcpPort';
import { SAMPLE_RATE, Vad, pcmToWav } from './vad';
import { ModelCatalog, buildPrompt, isModelFileName, type SpeechEngine } from './whisperServer';

let fails = 0;
const check = (ok: boolean, what: string): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`);
  if (!ok) fails++;
};
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

async function main(): Promise<void> {
  // ---- ring buffer
  const ring = new RingBuffer(8);
  ring.write(Buffer.from([1, 2, 3, 4, 5, 6]));
  ring.write(Buffer.from([7, 8, 9, 10]));
  check(ring.read().equals(Buffer.from([3, 4, 5, 6, 7, 8, 9, 10])) && ring.lost === 2, 'ring buffer keeps the newest audio and counts what it dropped');
  ring.write(Buffer.from([1]));
  ring.clear();
  check(ring.read().length === 0, 'ring buffer is empty after clear');

  // ---- voice detector and wav
  const vad = new Vad();
  const quiet = Buffer.alloc(SAMPLE_RATE * 2); // 1 s of silence
  const talk = syntheticSpeech(1500);
  const utter = [...vad.push(quiet), ...vad.push(talk), ...vad.push(quiet)];
  check(utter.length === 1 && utter[0].ms > 1000 && utter[0].reason === 'pause', 'voice detector cuts one utterance out of silence, speech, silence');
  check(vad.push(quiet).length === 0, 'silence alone gives no utterance');
  const wav = pcmToWav(Buffer.alloc(100));
  check(wav.length === 144 && wav.toString('ascii', 0, 4) === 'RIFF' && wav.readUInt32LE(24) === SAMPLE_RATE, 'wav header is correct');

  // ---- citation window, hallucinations, suggestions
  const win = new CitationWindow();
  const found = win.push('Please open John chapter 3 verse 16', 1000);
  check(found.length >= 1 && found[0].label === 'John 3:16' && !found[0].chapterOnly, `citation window finds John 3:16 (${found[0]?.label})`);
  const sw = new CitationWindow().push('Fungueni Yohana sura ya tatu mstari wa kumi na sita', 1000);
  check(sw.length >= 1 && sw[0].ref.chapter === 3 && sw[0].ref.verseStart === 16, 'citation window finds a Kiswahili reference');
  const two = new CitationWindow();
  two.push('Romans chapter 8', 1000);
  const joined = two.push('verse 28', 3000);
  check(joined.some((c) => c.ref.verseStart === 28), 'a reference said in two breaths is joined');
  check(two.push('hello', 99999).length === 0, 'old words fall out of the window');
  check(isHallucination('Thank you for watching.') && isHallucination('[BLANK_AUDIO]') && !isHallucination('John 3:16'), 'silence "hallucinations" are ignored');

  let clock = 0;
  const book = new SuggestionBook({ now: () => clock });
  const m1 = book.offer(found);
  check(m1.length === 1 && m1[0].type === 'upsert' && book.count() === 1, 'a suggestion is offered');
  check(book.offer(found).length === 0, 'the same reference again only refreshes the existing button');
  const id = m1[0].type === 'upsert' ? m1[0].suggestion.id : '';
  check(book.accept(id)?.chapter === 3 && book.count() === 0, 'accept returns the reference and removes the button');
  check(book.offer(found).length === 0, 'after use the same reference stays quiet for a while');
  clock = 61_000;
  check(book.offer(found).length === 1, '... and comes back after the quiet time');
  clock = 100_000;
  check(book.expire().length === 1 && book.count() === 0, 'buttons expire');

  // ---- command checker
  check(parseSpeechControl({ action: 'start' })?.action === 'start' && parseSpeechControl({ action: 'setLanguage', language: 'sw' })?.action === 'setLanguage', 'valid speech commands are accepted');
  check(parseSpeechControl({ action: 'setLanguage', language: 'fr' }) === null && parseSpeechControl({ action: 'setModel', model: '../evil.exe' }) === null && parseSpeechControl('x') === null && parseSpeechControl({ action: 'accept', id: 'a b' }) === null, 'bad commands are refused');

  // ---- models
  check(isModelFileName('ggml-base.bin') && !isModelFileName('evil.exe') && !isModelFileName('ggml-.bin'), 'only ggml-*.bin counts as a model');
  const tmp = mkdtempSync(join(tmpdir(), 'fgck-speech-'));
  try {
    const usb = join(tmp, 'usb');
    mkdirSync(join(usb, 'sub'), { recursive: true });
    writeFileSync(join(usb, 'ggml-base.bin'), Buffer.alloc(1_100_000));
    writeFileSync(join(usb, 'sub', 'ggml-tiny.bin'), Buffer.alloc(1_100_000));
    writeFileSync(join(usb, 'ggml-small.bin'), Buffer.alloc(10)); // too small
    writeFileSync(join(usb, 'notes.txt'), 'x');
    const user = join(tmp, 'user');
    const res = copyModelsFrom(usb, join(user, 'models'), () => undefined);
    check(res.copied.sort().join() === 'ggml-base.bin,ggml-tiny.bin' && res.skipped.join() === 'ggml-small.bin', 'model copy takes the good files and skips the too-small one');
    const catalog = new ModelCatalog({ bundled: join(tmp, 'bundled'), user });
    await catalog.refresh();
    check(catalog.list().length === 2 && catalog.choose(null)?.id === 'ggml-base.bin' && catalog.choose('ggml-tiny.bin')?.id === 'ggml-tiny.bin', 'model list and choice (base preferred, wanted one honoured)');
    check((await catalog.verifyEngine(join(tmp, 'none.exe'))) === null, 'no pinned checksum = engine is not checked');
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  check(buildPrompt('en').includes('John') && buildPrompt('auto').includes('Yohana'), 'the hint text matches the language');
  check((await freeTcpPort()) > 0, 'a free local port is found');
  check(standaloneArgs('Mic', 5000).includes('udp://127.0.0.1:5000?pkt_size=1280') && standaloneArgs('Mic', 5000, ['-i', 'x']).includes('x'), 'own microphone capture arguments');
  check(new SystemCpuMeter(() => [{ times: { user: 1, nice: 0, sys: 1, idle: 8, irq: 0 } }]).read() === 0, 'cpu meter starts at 0');

  // ---- the feeder's speech tap
  const base = { ffmpegPath: 'ffmpeg', width: 16, height: 16, fps: 5, streamPort: 5001, recordingPort: 5002, log: () => undefined, audioInputOverride: ['-f', 'lavfi', '-i', 'anullsrc'] };
  const feed = new MediaFeed(base);
  const argsOf = (f: MediaFeed): string[] => (f as unknown as { args(): string[] }).args();
  check(!argsOf(feed).includes('-filter_complex'), 'feeder without a tap port: the old stream path (no extra output)');
  feed.setTapPort(5555);
  const tapArgs = argsOf(feed);
  check(tapArgs.includes('-filter_complex') && tapArgs.includes('udp://127.0.0.1:5555?pkt_size=1280') && feed.hasMicrophone(), 'feeder with a tap port: audio is split and a 16 kHz copy goes to the speech port');
  let hook = 0;
  feed.setBeforeSpawn(() => {
    hook++;
    return null;
  });
  let heard = 0;
  const off = feed.addListener(() => heard++);
  feed.setWanted(false);
  off();
  check(hook === 0 && heard === 0, 'feeder hooks stay quiet when nothing starts');

  // ---- the whole service with a fake engine, tap and feed
  let pcmQueue: Buffer[] = [];
  const statuses: SpeechStatus[] = [];
  const messages: SpeechSuggestionMessage[] = [];
  let engineRunning = false;
  const calls: string[] = [];
  const engine: SpeechEngine = {
    start: async () => { engineRunning = true; },
    stop: async () => { engineRunning = false; },
    isRunning: () => engineRunning,
    onExit: () => undefined,
    transcribe: async (_wav, o) => {
      calls.push(o.language);
      return 'Please turn to John chapter 3 verse 16.';
    },
  };
  const tap = {
    port: 4000,
    bind: async () => 4000,
    setListening: () => undefined,
    read: () => Buffer.concat(pcmQueue.splice(0)),
    lastDataAt: () => Date.now(),
    close: () => undefined,
  } as unknown as SpeechTap;
  const capture = { start: () => undefined, stop: async () => undefined, isRunning: () => false } as unknown as StandaloneCapture;
  let tapPort: number | null = -1;
  const fakeFeed: SpeechFeed = {
    setBeforeSpawn: () => undefined,
    addListener: () => () => undefined,
    setTapPort: (p) => { tapPort = p; },
    hasMicrophone: () => true,
    isTapActive: () => true,
    isWanted: () => true,
    isRunning: () => true,
    getAudioDevice: () => 'Mic',
  };
  const dir = mkdtempSync(join(tmpdir(), 'fgck-speech2-'));
  try {
    mkdirSync(join(dir, 'user', 'models'), { recursive: true });
    writeFileSync(join(dir, 'user', 'models', 'ggml-base.bin'), Buffer.alloc(1_100_000));
    const catalog = new ModelCatalog({ bundled: join(dir, 'b'), user: join(dir, 'user') });
    let saved: unknown = null;
    const svc = new SpeechService({
      feed: fakeFeed, tap, capture, catalog,
      findEngine: () => 'C:/fake/whisper-server.exe',
      makeEngine: () => engine,
      readCpu: () => 10,
      loadPrefs: () => ({ language: null, model: null }),
      savePrefs: (p) => { saved = p; },
      defaultLanguage: 'auto',
      modelFolder: join(dir, 'user', 'models'),
      sendStatus: (s) => statuses.push(s),
      sendSuggestion: (m) => messages.push(m),
      log: () => undefined,
      tuning: { pollMs: 20 },
    });
    await svc.init();
    check(tapPort === 4000 && svc.status().state === 'off' && svc.status().model === 'ggml-base.bin', 'service starts "off" and gives the feeder the tap port');
    await svc.control({ action: 'start' });
    check(svc.status().state === 'listening', 'start: listening');
    pcmQueue = [Buffer.alloc(SAMPLE_RATE * 2), syntheticSpeech(1500), Buffer.alloc(SAMPLE_RATE * 2)];
    for (let i = 0; i < 30 && messages.length === 0; i++) await sleep(30);
    const up = messages.find((m) => m.type === 'upsert');
    check(!!up && up.type === 'upsert' && up.suggestion.label === 'John 3:16', `spoken "John chapter 3 verse 16" became a suggestion (${up?.type === 'upsert' ? up.suggestion.label : 'none'})`);
    check(calls.length >= 1 && calls[0] === 'auto', 'the engine was asked with the chosen language');
    await svc.control({ action: 'setLanguage', language: 'sw' });
    check((saved as { language: string }).language === 'sw', 'language choice is saved');
    const accepted = up && up.type === 'upsert' ? await svc.control({ action: 'accept', id: up.suggestion.id }) : null;
    check(accepted?.ref?.chapter === 3, 'accept hands back the reference');
    await svc.control({ action: 'stop' });
    check(svc.status().state === 'off' && !engineRunning, 'stop: off and the engine is stopped');
    const t = await svc.control({ action: 'test' });
    check(!!t.test && t.test.ok === true && !engineRunning, 'test this computer runs and stops the engine again');
    await svc.dispose();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  console.log(fails ? `\n${fails} check(s) FAILED` : '\nAll speech checks passed.');
  process.exit(fails ? 1 : 0);
}
void main();
