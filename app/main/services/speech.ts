import { cpus } from 'os';
import type { SpeechControl, SpeechControlResult, SpeechLanguage, SpeechMissing, SpeechState, SpeechStatus, SpeechSuggestionMessage, SpeechTestResult } from '../../shared/speechTypes';
import { CitationWindow, isHallucination } from './citationWindow';
import { SuggestionBook } from './suggestions';
import type { StandaloneCapture, SpeechTap } from './speechTap';
import { SAMPLE_RATE, Vad, pcmToWav } from './vad';
import { EngineError, ModelCatalog, buildPrompt, defaultThreads, type ModelInfo, type SpeechEngine } from './whisperServer';

/**
 * The service that listens for Bible references (3.0's "spoken suggestions").
 * Audio comes from the stream feeder (the "tap") or from its own small ffmpeg; a voice detector cuts it into
 * utterances; the local speech engine turns each one into text; only matched Bible references leave this file,
 * as suggestion buttons. Nothing goes live by itself. Heard words are never stored.
 */
export interface Tuning {
  pollMs: number;
  /** Switch listening off when the computer is this busy (percent) ... */
  cpuLimit: number;
  /** ... on average over this many seconds. */
  cpuSeconds: number;
  /** After this many slow jobs in a row, use a smaller model (or switch off if there is none). */
  slowJobs: number;
  /** A job is slow when it takes longer than the speech it handled AND longer than this. */
  slowFloorMs: number;
  /** After a CPU switch-off, try again after this long (0 = never). */
  autoRetryMs: number;
  noAudioMs: number;
}
const DEFAULT_TUNING: Tuning = { pollMs: 100, cpuLimit: 85, cpuSeconds: 10, slowJobs: 2, slowFloorMs: 6000, autoRetryMs: 0, noAudioMs: 6000 };

const MESSAGES: Record<SpeechState, string> = {
  off: 'Listening is off.',
  'not-installed': 'Spoken suggestions are not installed on this computer. Everything else works as usual.',
  'no-microphone': 'Choose the sound input in Settings first, then switch listening on.',
  loading: 'Starting the speech engine...',
  listening: 'Listening. Suggestions appear as buttons. Nothing goes live by itself.',
  testing: 'Testing this computer, please wait...',
  'paused-cpu': 'Listening was switched off to protect the stream. Press Listen to try again.',
  error: 'Listening stopped because of a problem.',
};

/** The parts of MediaFeed this service uses. */
export interface SpeechFeed {
  setBeforeSpawn(hook: (() => Promise<void> | null) | null): void;
  addListener(listener: () => void): () => void;
  setTapPort(port: number | null): void;
  hasMicrophone(): boolean;
  isTapActive(): boolean;
  isWanted(): boolean;
  isRunning(): boolean;
  getAudioDevice(): string | null;
}
export interface SpeechPrefs {
  language: SpeechLanguage | null;
  model: string | null;
}
export interface SpeechDeps {
  feed: SpeechFeed;
  tap: SpeechTap;
  capture: StandaloneCapture;
  catalog: ModelCatalog;
  findEngine: () => string | null;
  makeEngine: (exe: string, modelPath: string) => SpeechEngine;
  /** Whole-computer CPU load in percent. */
  readCpu: () => number;
  loadPrefs: () => SpeechPrefs;
  savePrefs: (p: { language: SpeechLanguage; model: string | null }) => void;
  defaultLanguage: SpeechLanguage;
  modelFolder: string;
  sendStatus: (s: SpeechStatus) => void;
  sendSuggestion: (m: SpeechSuggestionMessage) => void;
  log: (line: string) => void;
  now?: () => number;
  /** Online listening; null means use the offline engine. */
  online?: (wav: Buffer, language: SpeechLanguage) => Promise<string | null>;
  onlineInfo?: () => SpeechStatus['online'];
  /** An online service is chosen and has a key, so listening can work without the offline engine. */
  onlineReady?: () => boolean;
  tuning?: Partial<Tuning>;
}

export class SpeechService {
  private readonly window = new CitationWindow();
  private readonly vad = new Vad();
  private readonly book: SuggestionBook;
  private readonly tune: Tuning;
  private readonly now: () => number;
  private engine: SpeechEngine | null = null;
  private state: SpeechState = 'off';
  private code: string | null = null;
  private note: string | null = null;
  private language: SpeechLanguage;
  private modelPref: string | null;
  private generation = 0; // changes on every start/stop so a late result of an old run is ignored
  private busy = false;
  private pending: { pcm: Buffer; ms: number } | null = null;
  private slowRun = 0;
  private failRun = 0;
  private cpu: number[] = [];
  private level = 0;
  private lastTest: SpeechTestResult | null = null;
  private timerFast: ReturnType<typeof setInterval> | null = null;
  private timerSlow: ReturnType<typeof setInterval> | null = null;
  private unlisten: (() => void) | null = null;
  private lastSig = '';
  private lastLevelSent = 0;
  private captureRetryAt = 0;
  private counters = { utterances: 0, suggested: 0 };
  private tapBound = false;
  private disposed = false;

  constructor(private readonly d: SpeechDeps) {
    this.now = d.now ?? Date.now;
    this.tune = { ...DEFAULT_TUNING, ...d.tuning };
    this.book = new SuggestionBook({ now: this.now });
    const prefs = d.loadPrefs();
    this.language = prefs.language ?? d.defaultLanguage;
    this.modelPref = prefs.model;
  }

  // ---------------------------------------------------------------------------------------------- set-up

  /** Binds the tap socket and tells the feeder about it (only when speech is installed, so a computer without it gets the old stream path). */
  async init(): Promise<void> {
    try {
      await this.d.catalog.refresh();
    } catch {
      // the list just stays as it was
    }
    try {
      await this.d.tap.bind();
      this.tapBound = true;
    } catch {
      this.d.log('speech: could not open the local audio port; spoken suggestions are unavailable');
    }
    this.applyTapPort();
    this.d.feed.setBeforeSpawn(() => (this.d.capture.isRunning() ? this.d.capture.stop() : null));
    this.unlisten = this.d.feed.addListener(() => this.reconcileSource());
    this.push(true);
  }

  private installed(): { engine: string | null; model: ModelInfo | null } {
    return { engine: this.d.findEngine(), model: this.d.catalog.choose(this.modelPref) };
  }

  /** The feeder only gets the extra output when there is something to listen with. */
  private applyTapPort(): void {
    const { engine, model } = this.installed();
    this.d.feed.setTapPort(this.tapBound && ((engine && model) || this.d.onlineReady?.()) ? this.d.tap.port : null);
  }

  // ---------------------------------------------------------------------------------------------- status

  status(): SpeechStatus {
    const { engine, model } = this.installed();
    let state = this.state;
    let message = this.note ?? MESSAGES[state];
    let missing: SpeechMissing | null = null;
    if (state === 'off' || state === 'not-installed') {
      if (!engine && !model) missing = 'both';
      else if (!engine) missing = 'engine';
      else if (!model) missing = 'model';
      if (missing && !this.d.onlineReady?.()) {
        state = 'not-installed';
        message = missing === 'model' ? 'Spoken suggestions need a speech model. Use "Copy model from USB" or put it in the folder shown. Everything else works as usual.' : MESSAGES['not-installed'];
      }
    }
    return {
      online: this.d.onlineInfo?.(),
      state,
      level: state === 'listening' ? this.level : 0,
      language: this.language,
      model: model?.id ?? null,
      models: this.d.catalog.list().map(({ path: _path, ...info }) => info),
      missing,
      modelFolder: this.d.modelFolder,
      message,
      code: this.code,
      test: this.lastTest,
      pendingCount: this.book.count(),
    };
  }

  /** Sends the status if it changed (the level at most twice a second). */
  private push(force = false): void {
    const s = this.status();
    const sig = JSON.stringify({ ...s, level: 0 });
    const t = this.now();
    const levelMoved = s.state === 'listening' && t - this.lastLevelSent >= 500;
    if (!force && sig === this.lastSig && !levelMoved) return;
    this.lastSig = sig;
    this.lastLevelSent = t;
    try {
      this.d.sendStatus(s);
    } catch {
      // the window may be closing
    }
  }

  // ---------------------------------------------------------------------------------------------- control

  async control(c: SpeechControl): Promise<SpeechControlResult> {
    try {
      switch (c.action) {
        case 'status':
          break;
        case 'start':
          await this.start();
          break;
        case 'stop':
          await this.stop('off');
          break;
        case 'test': {
          const test = await this.runTest();
          return { status: this.status(), test };
        }
        case 'setLanguage':
          this.language = c.language;
          this.savePrefs();
          break;
        case 'setModel': {
          const m = this.d.catalog.list().find((x) => x.id === c.model && x.ok);
          if (!m) throw new Error('That model is not installed');
          this.modelPref = m.id;
          this.savePrefs();
          this.applyTapPort();
          if (this.engine && (this.state === 'listening' || this.state === 'loading')) await this.start(true);
          break;
        }
        case 'accept': {
          const ref = this.book.accept(c.id);
          this.window.clear();
          this.d.sendSuggestion({ type: 'remove', id: c.id });
          this.push();
          return { status: this.status(), ...(ref ? { ref } : {}) };
        }
        case 'dismiss':
          this.book.dismiss(c.id);
          this.d.sendSuggestion({ type: 'remove', id: c.id });
          break;
        case 'importModel':
        case 'openFolder':
          break; // handled where the dialog and the folder are (speechInstall.ts)
      }
    } catch (error) {
      this.d.log(`speech: control ${c.action} failed (${error instanceof Error ? error.message.slice(0, 80) : 'error'})`);
      this.push();
      throw error;
    }
    this.push();
    return { status: this.status() };
  }

  /** Called after models were copied in. */
  async modelsChanged(): Promise<void> {
    await this.d.catalog.refresh().catch(() => undefined);
    this.applyTapPort();
    this.push();
  }

  private savePrefs(): void {
    this.d.savePrefs({ language: this.language, model: this.modelPref });
  }

  // ---------------------------------------------------------------------------------------------- start / stop

  private fellBack: string | null = null;
  private heardAudio = false;

  /** Too slow: restart with the next smaller model and say so. false = there is no smaller one. */
  private useSmallerModel(why: string): boolean {
    const model = this.d.catalog.choose(this.modelPref);
    const smaller = this.d.catalog.smallerThan(model);
    if (!model || !smaller) return false;
    this.fellBack = `The model "${model.label}" ${why} on this computer, so the smaller model "${smaller.label}" is used.`;
    this.modelPref = smaller.id;
    this.d.log(`speech: ${model.id} ${why}; changing to ${smaller.id}`);
    void this.start(true).catch(() => undefined);
    return true;
  }

  async start(restart = false): Promise<void> {
    if (this.state === 'testing') return;
    if (!restart) this.fellBack = null;
    if (!restart && (this.state === 'listening' || this.state === 'loading')) return;
    const { engine: exe, model } = this.installed();
    const local = !!exe && !!model;
    if (!local && !this.d.onlineReady?.()) {
      this.push(true);
      return;
    }
    if (!this.d.feed.hasMicrophone()) {
      this.setState('no-microphone');
      return;
    }
    const gen = ++this.generation;
    await this.teardown();
    this.setState('loading');
    this.resetRun();
    if (!exe || !model) {
      // Online only: no offline engine on this computer.
      if (this.generation !== gen || this.disposed) return;
      this.code = null;
      this.note = null;
      this.setState('listening');
      this.d.tap.setListening(true);
      this.startTimers(gen);
      this.reconcileSource();
      this.d.log(`speech: listening online (language ${this.language})`);
      return;
    }
    const eng = this.d.makeEngine(exe, model.path);
    this.engine = eng;
    eng.onExit((kind) => {
      if (this.engine === eng && this.generation === gen) {
        this.engine = null;
        void this.fail(kind === 'illegal-instruction' ? 'cpu-too-old' : 'engine-stopped', kind === 'illegal-instruction' ? 'This computer is too old for spoken suggestions.' : 'The speech engine stopped. Press Listen to try again.');
      }
    });
    try {
      const ok = await this.d.catalog.verifyEngine(exe);
      if (ok === false) throw new EngineError('start-failed', 'The speech engine file does not match the installer (it may have been changed or blocked).');
      await eng.start();
    } catch (error) {
      if (this.generation !== gen) return;
      const code = error instanceof EngineError ? error.code : 'start-failed';
      // A model that will not start: try the next smaller one instead of giving up.
      const smaller = code === 'illegal-instruction' ? null : this.d.catalog.smallerThan(model);
      if (smaller) {
        this.d.log(`speech: ${model.id} did not start; trying the smaller model ${smaller.id}`);
        this.fellBack = `The model "${model.label}" did not start, so the smaller model "${smaller.label}" is used.`;
        this.modelPref = smaller.id;
        return this.start(true);
      }
      await this.fail(code === 'illegal-instruction' ? 'cpu-too-old' : code === 'timeout' ? 'engine-timeout' : 'engine-failed', code === 'illegal-instruction' ? 'This computer is too old for spoken suggestions.' : error instanceof Error ? error.message : 'The speech engine could not start.');
      return;
    }
    if (this.generation !== gen || this.disposed) {
      await eng.stop();
      return;
    }
    this.code = null;
    this.note = this.fellBack;
    this.setState('listening');
    this.d.tap.setListening(true);
    this.startTimers(gen);
    this.reconcileSource();
    this.d.log(`speech: listening (${model.id}, language ${this.language})`);
  }

  async stop(next: 'off' | 'paused-cpu'): Promise<void> {
    this.generation++;
    await this.teardown();
    this.code = null;
    this.note = null;
    this.setState(next);
  }

  private async fail(code: string, message: string): Promise<void> {
    this.generation++;
    await this.teardown();
    this.code = code;
    this.note = message;
    this.setState('error');
    this.d.log(`speech: stopped (${code})`);
  }

  /** Stops everything that listens and forgets everything that was heard. */
  private async teardown(): Promise<void> {
    this.stopTimers();
    this.d.tap.setListening(false);
    this.vad.reset();
    this.window.clear();
    this.pending = null;
    for (const m of this.book.clear()) this.d.sendSuggestion(m);
    const eng = this.engine;
    this.engine = null;
    const stops: Promise<void>[] = [];
    try {
      stops.push(this.d.capture.stop());
    } catch {
      // nothing running
    }
    if (eng) stops.push(eng.stop());
    await Promise.all(stops.map((p) => p.catch(() => undefined)));
  }

  private setState(state: SpeechState): void {
    this.state = state;
    if (state !== 'error') this.code = null;
    if (state !== 'error' && state !== 'listening') this.note = null;
    this.push(true);
  }

  private resetRun(): void {
    this.slowRun = 0;
    this.failRun = 0;
    this.cpu = [];
    this.busy = false;
    this.pending = null;
    this.level = 0;
    this.heardAudio = false;
  }

  // ---------------------------------------------------------------------------------------------- microphone source

  /**
   * Who provides the audio. If the feeder runs with the tap, it does. Otherwise a small ffmpeg of our own does (fallback B),
   * but never while the feeder is starting or backing off (then the stream has the microphone to itself).
   */
  private reconcileSource(): void {
    if (this.disposed || this.state !== 'listening') return;
    const f = this.d.feed;
    try {
      if (f.isTapActive()) {
        void this.d.capture.stop();
      } else if (f.isWanted() && !f.isRunning()) {
        void this.d.capture.stop();
      } else if (!this.d.capture.isRunning() && this.now() >= this.captureRetryAt) {
        const device = f.getAudioDevice();
        this.d.capture.start(device ?? '', this.d.tap.port);
      }
    } catch {
      this.d.log('speech: could not switch the microphone source');
    }
  }

  /** Called by the capture helper when its ffmpeg ended by itself. */
  captureEnded(): void {
    if (this.state !== 'listening') return;
    this.captureRetryAt = this.now() + 10000;
    this.note = 'The microphone could not be opened for listening (another program may be using it). Trying again...';
    this.push();
  }

  // ---------------------------------------------------------------------------------------------- the working loops

  private startTimers(gen: number): void {
    this.stopTimers();
    this.timerFast = setInterval(() => this.pump(gen), this.tune.pollMs);
    this.timerSlow = setInterval(() => this.second(gen), 1000);
  }
  private stopTimers(): void {
    if (this.timerFast) clearInterval(this.timerFast);
    if (this.timerSlow) clearInterval(this.timerSlow);
    this.timerFast = null;
    this.timerSlow = null;
  }

  /** Moves audio from the tap into the detector, and finished utterances into the engine. */
  pump(gen: number = this.generation): void {
    if (this.generation !== gen || this.state !== 'listening') return;
    try {
      const pcm = this.d.tap.read();
      if (pcm.length === 0) return;
      if (!this.heardAudio) {
        this.heardAudio = true;
        this.d.log('speech: audio is arriving from the microphone'); // TEMPORARY diagnostic
      }
      for (const u of this.vad.push(pcm)) this.offerUtterance(u.pcm, u.ms);
      this.level = this.level * 0.5 + this.vad.level() * 0.5;
    } catch {
      this.d.log('speech: audio step failed');
    }
  }

  private offerUtterance(pcm: Buffer, ms: number): void {
    if (this.busy) {
      // Keep what is already waiting, so no words are lost while the engine works (the newest 15 s at most).
      const joined = this.pending ? Buffer.concat([this.pending.pcm, pcm]) : pcm;
      const kept = joined.subarray(Math.max(0, joined.length - 15 * SAMPLE_RATE * 2));
      this.pending = { pcm: kept, ms: Math.round((kept.length / 2 / SAMPLE_RATE) * 1000) };
      return;
    }
    void this.run(pcm, ms, this.generation);
  }

  private async run(pcm: Buffer, ms: number, gen: number): Promise<void> {
    const eng = this.engine;
    if (!eng && !this.d.onlineReady?.()) return;
    this.busy = true;
    const t0 = this.now();
    try {
      const wav = pcmToWav(pcm);
      const text = (await this.d.online?.(wav, this.language)) ?? (eng ? await eng.transcribe(wav, { language: this.language, prompt: buildPrompt(this.language) }) : null);
      if (text === null) {
        // Online only and it did not answer: say why and keep listening.
        if (this.generation === gen) {
          this.note = `Online listening is not answering: ${this.d.onlineInfo?.()?.problem || 'no connection'}. It will try again.`;
          this.push(true);
        }
        return;
      }
      if (!eng) this.note = null;
      if (this.generation !== gen) return;
      const took = Math.max(1, this.now() - t0);
      this.counters.utterances++;
      this.failRun = 0;
      this.slowRun = took > Math.max(ms, this.tune.slowFloorMs) ? this.slowRun + 1 : 0;
      // TEMPORARY diagnostic (length and time only; the words themselves are never written to the log).
      this.d.log(`speech: utterance ${(ms / 1000).toFixed(1)} s -> ${text.length} characters in ${took} ms`);
      this.handleText(text, ms, took);
      if (this.slowRun >= this.tune.slowJobs) this.trip('the speech engine is slower than the speaker');
    } catch (error) {
      if (this.generation !== gen) return;
      this.d.log(`speech: the engine gave no text (${error instanceof EngineError ? error.code : 'error'})`);
      if (error instanceof EngineError && error.code === 'timeout' && this.useSmallerModel('took too long')) return;
      this.failRun++;
      if (this.failRun >= 3) await this.fail('engine-failed', error instanceof Error ? error.message : 'The speech engine stopped answering.');
    } finally {
      this.busy = false;
      const next = this.pending;
      this.pending = null;
      if (next && this.generation === gen && this.state === 'listening') void this.run(next.pcm, next.ms, gen);
    }
  }

  /** The text of ONE utterance: parsed, then dropped. Only matched phrases ever leave this function. */
  handleText(text: string, ms = 0, tookMs = 0): void {
    if (isHallucination(text)) return;
    this.d.sendSuggestion({ type: 'heard', text: text.slice(0, 1000), ms, tookMs });
    const found = this.window.push(text, this.now());
    if (found.length === 0) return;
    const messages = this.book.offer(found);
    for (const m of messages) {
      if (m.type === 'upsert') this.counters.suggested++;
      this.d.sendSuggestion(m);
    }
    if (messages.length) {
      this.d.log(`speech: ${messages.filter((m) => m.type === 'upsert').length} suggestion(s) offered`);
      this.push();
    }
  }

  /** The once-a-second housekeeping (the timer calls this; tests call it directly). */
  tickSecond(): void {
    this.second(this.generation);
  }
  private second(gen: number): void {
    if (this.generation !== gen || this.state !== 'listening') return;
    try {
      for (const m of this.book.expire()) this.d.sendSuggestion(m);
      this.window.prune(this.now());
      this.cpu.push(this.d.readCpu());
      if (this.cpu.length > this.tune.cpuSeconds) this.cpu.shift();
      if (this.cpu.length >= this.tune.cpuSeconds) {
        const mean = this.cpu.reduce((a, b) => a + b, 0) / this.cpu.length;
        if (mean >= this.tune.cpuLimit) {
          this.trip(`the computer was ${Math.round(mean)}% busy`);
          return;
        }
      }
      const last = this.d.tap.lastDataAt();
      const silentFor = last === 0 ? Infinity : this.now() - last;
      if (silentFor > this.tune.noAudioMs && !this.note) {
        this.note = 'Waiting for sound from the microphone...';
      } else if (silentFor <= this.tune.noAudioMs && this.note?.startsWith('Waiting for sound')) {
        this.note = null;
      }
      this.reconcileSource();
      this.push();
    } catch {
      this.d.log('speech: housekeeping step failed');
    }
  }

  /** The guard: switch listening OFF so the encoders keep the computer. */
  private trip(reason: string): void {
    if (this.useSmallerModel('was too slow')) return;
    this.d.log(`speech: switched off to protect the stream (${reason})`);
    void this.stop('paused-cpu').then(() => {
      if (this.tune.autoRetryMs > 0) {
        const gen = this.generation;
        setTimeout(() => {
          if (this.generation === gen && this.state === 'paused-cpu' && !this.disposed) void this.start().catch(() => undefined);
        }, this.tune.autoRetryMs);
      }
    });
  }

  // ---------------------------------------------------------------------------------------------- "Test this computer"

  /**
   * Speed test: a warm-up and two timed runs on 6 seconds of speech-like sound. Uses the running engine if listening is on
   * (so the number includes what the stream already costs), otherwise starts the engine for the test and stops it again.
   */
  async runTest(): Promise<SpeechTestResult> {
    const { engine: exe, model: first } = this.installed();
    let model = first as ModelInfo; // checked for null below, before any use
    const base = { threads: defaultThreads(), cores: cpus().length, model: first?.id ?? '' };
    const failed = (message: string): SpeechTestResult => this.finishTest({ ok: false, realTimeFactor: 0, inferenceMs: 0, audioMs: 0, cpuPercent: 0, verdict: 'failed', message, ...base });
    if (!exe || !model) return failed('Spoken suggestions are not installed, so there is nothing to test.');
    if (this.state === 'testing') return this.lastTest ?? failed('A test is already running.');
    const wasListening = this.state === 'listening' && this.engine !== null;
    const previous = this.state;
    let eng = this.engine;
    let own = false;
    this.state = 'testing';
    this.note = null;
    this.push(true);
    const gen = this.generation;
    try {
      const clip = syntheticSpeech(6000);
      const prompt = buildPrompt(this.language);
      const lang = this.language;
      let cpu0 = 0;
      let times: number[] = [];
      // A model that does not start OR does not answer in time: try the next smaller one.
      for (;;) {
        try {
          if (!eng) {
            eng = this.d.makeEngine(exe, model.path);
            own = true;
            await eng.start();
          }
          const ask = { language: lang, prompt, timeoutMs: 60000 };
          await eng.transcribe(pcmToWav(syntheticSpeech(1500)), ask);
          cpu0 = this.d.readCpu();
          times = [];
          for (let i = 0; i < 2; i++) {
            const t0 = this.now();
            await eng.transcribe(pcmToWav(clip), ask);
            times.push(Math.max(1, this.now() - t0));
          }
          break;
        } catch (error) {
          const code = error instanceof EngineError ? error.code : 'error';
          this.d.log(`speech: test failed with ${model.id} (${code})`);
          const smaller: ModelInfo | null = code === 'illegal-instruction' ? null : this.d.catalog.smallerThan(model);
          if (!smaller) throw error;
          if (own && eng) await eng.stop().catch(() => undefined);
          eng = null;
          model = smaller;
          this.modelPref = smaller.id;
          base.model = smaller.id;
        }
      }
      const cpu = Math.max(cpu0, this.d.readCpu());
      const ms = Math.round((times[0] + times[1]) / 2);
      const rtf = Math.round((ms / 6000) * 100) / 100;
      const verdict = rtf < 0.7 ? 'good' : rtf < 1 ? 'borderline' : 'too-slow';
      const secs = (ms / 1000).toFixed(1);
      const message =
        verdict === 'good'
          ? `Good: it took ${secs} s to listen to 6 s of speech. Listening can be switched on.`
          : verdict === 'borderline'
            ? `Just fast enough: ${secs} s for 6 s of speech. Suggestions may come a few seconds late, and listening may switch itself off when the stream is busy.`
            : `Too slow: ${secs} s for 6 s of speech. Listening is not recommended on this computer. A faster computer or a smaller model is needed.`;
      let message2 = model !== first ? `${message} The bigger model did not work here, so "${model.label}" is now selected.` : message;
      if (verdict === 'too-slow') {
        const smaller = this.d.catalog.smallerThan(model);
        if (smaller) {
          this.modelPref = smaller.id;
          message2 += ` The smaller model "${smaller.label}" is now selected: press Test this computer again.`;
        }
      }
      return this.finishTest({ ok: true, realTimeFactor: rtf, inferenceMs: ms, audioMs: 6000, cpuPercent: Math.round(cpu), verdict, message: message2, ...base });
    } catch (error) {
      const illegal = error instanceof EngineError && error.code === 'illegal-instruction';
      if (illegal) return failed('This computer is too old for spoken suggestions (its processor cannot run the speech engine).');
      const code = error instanceof EngineError ? error.code : 'error';
      const why = code === 'timeout' ? 'was too slow to answer' : code === 'start-failed' ? 'could not be started' : code === 'crashed' ? 'stopped by itself' : `did not work (${code})`;
      return failed(`The test could not finish: with the model "${model.label}" the speech engine ${why}. Put the smaller model ggml-base-q5_1.bin in the models folder ("Open the models folder") and test again.`);
    } finally {
      if (own && eng) await eng.stop().catch(() => undefined);
      if (this.generation === gen && this.state === 'testing') {
        this.state = previous === 'listening' && !wasListening ? 'off' : previous;
        this.push(true);
      }
    }
  }

  private finishTest(result: SpeechTestResult): SpeechTestResult {
    this.lastTest = result;
    this.d.log(`speech: test ${result.verdict} (${result.inferenceMs} ms for ${result.audioMs} ms, ${result.cores} cores)`);
    return result;
  }

  // ---------------------------------------------------------------------------------------------- end

  async dispose(): Promise<void> {
    this.disposed = true;
    this.generation++;
    this.unlisten?.();
    this.d.feed.setBeforeSpawn(null);
    await this.teardown();
    this.d.tap.close();
  }
}

/** Speech-like test sound (a voice-ish tone with a syllable rhythm). Not real speech: it only measures speed. */
export function syntheticSpeech(ms: number): Buffer {
  const n = Math.round((SAMPLE_RATE * ms) / 1000);
  const out = Buffer.alloc(n * 2);
  let seed = 12345;
  const rand = (): number => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) * 2 - 1;
  for (let i = 0; i < n; i++) {
    const t = i / SAMPLE_RATE;
    const f0 = 120 + 25 * Math.sin(2 * Math.PI * 0.7 * t);
    let v = 0;
    for (let h = 1; h <= 10; h++) v += Math.sin(2 * Math.PI * f0 * h * t) / h;
    const syllable = 0.5 + 0.5 * Math.sin(2 * Math.PI * 3.5 * t);
    const s = (v * 0.35 * syllable + rand() * 0.02) * 0.6;
    out.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(s * 32767))), i * 2);
  }
  return out;
}

/** Whole-computer CPU load in percent, from the change in the processors' time counters between two reads. */
export class SystemCpuMeter {
  private prev: { idle: number; total: number } | null = null;
  constructor(private readonly sample: () => { times: { user: number; nice: number; sys: number; idle: number; irq: number } }[] = cpus) {}
  read(): number {
    let idle = 0;
    let total = 0;
    for (const c of this.sample()) {
      const t = c.times;
      idle += t.idle;
      total += t.user + t.nice + t.sys + t.idle + t.irq;
    }
    const prev = this.prev;
    this.prev = { idle, total };
    if (!prev || total <= prev.total) return 0;
    const busy = 1 - (idle - prev.idle) / (total - prev.total);
    return Math.max(0, Math.min(100, Math.round(busy * 1000) / 10));
  }
}
