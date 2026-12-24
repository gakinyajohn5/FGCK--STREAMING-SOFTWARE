/**
 * Voice controller: microphone -> speech to text -> detector. No operator code in here (the dock owns the screen).
 *
 * What runs where
 *  - Capture: Web Audio on the operator window; chunks of 16 kHz mono are only copied and measured (cheap).
 *  - Offline speech to text: Vosk (WebAssembly, `vosk-browser`) which runs recognition in its own Web Worker.
 *    Needs the vendored script and a model file that ship with the app (see README-voice.md). Not bundled by this module.
 *  - Detection (reference parser + verse matcher): a Web Worker (app/voice/worker.ts). If a worker cannot be created
 *    the same code runs on the main thread instead.
 *  - Online speech service (browser SpeechRecognition): OFF by default, only starts when the caller says the operator
 *    confirmed it. Audio never goes anywhere else.
 * Stop() releases the microphone, closes the audio context and terminates the workers.
 */
import { DetectionHost } from './detect';
import type { FromDetector, PackData, Suggestion, ToDetector, VoiceLang } from './types';

export type EngineKind = 'local' | 'online';

export interface VoiceStatus {
  state: 'off' | 'starting' | 'listening' | 'textonly' | 'error';
  /** a key suffix for the dock: 'nomic' | 'denied' | 'model' | 'online' | 'studio' | 'other' */
  reason?: string;
  engine?: EngineKind;
  backend?: 'worker' | 'main';
  verses?: number;
}

export interface VoiceEvents {
  onLevel(level01: number): void;
  onHeard(text: string, final: boolean): void;
  onSuggest(s: Suggestion[]): void;
  onStatus(s: VoiceStatus): void;
}

export interface VoiceSetup {
  /** URL of the built worker file, relative to the operator page */
  workerUrl: string;
  /** reads the installed Bible packs (the dock passes the app's loader) */
  loadPacks(): Promise<PackData[]>;
  /** where the vendored vosk-browser script and the model files are, relative to the operator page */
  vendor: { script: string; models: Partial<Record<VoiceLang, string>> };
}

export interface StartOptions {
  /** audio input device id; null = browser default */
  deviceId: string | null;
  /** true for the sound mixer's main input: no processing at all */
  lineInput: boolean;
  lang: VoiceLang;
  engine: EngineKind;
  /** the operator ticked the "I allow the online service" box. Without it the online engine never starts. */
  onlineConfirmed: boolean;
  threshold: number;
}

interface Backend {
  kind: 'worker' | 'main';
  post(m: ToDetector): void;
  stop(): void;
}

/** Runs the detector in a Web Worker; if the worker cannot start, the same code runs on the main thread. */
class DetectorBackend implements Backend {
  kind: 'worker' | 'main' = 'worker';
  private worker: Worker | null = null;
  private host: DetectionHost | null = null;
  private lastInit: ToDetector | null = null;

  constructor(url: string, private readonly onMsg: (m: FromDetector) => void) {
    if (typeof Worker === 'undefined') {
      this.toMain();
      return;
    }
    try {
      const w = new Worker(url);
      w.onmessage = (e: MessageEvent<FromDetector>) => this.onMsg(e.data);
      w.onerror = () => {
        // The worker file could not be loaded: carry on in the window with the same code.
        w.terminate();
        this.worker = null;
        this.toMain();
        if (this.lastInit) this.host?.handle(this.lastInit);
      };
      this.worker = w;
    } catch {
      this.toMain();
    }
  }

  private toMain(): void {
    this.kind = 'main';
    this.host = new DetectionHost(this.onMsg);
  }

  post(m: ToDetector): void {
    if (m.type === 'init') this.lastInit = m;
    if (this.worker) this.worker.postMessage(m);
    else this.host?.handle(m);
  }

  stop(): void {
    this.worker?.terminate();
    this.worker = null;
    this.host = null;
  }
}

interface VoskRecognizer {
  on(ev: 'result' | 'partialresult' | 'error', cb: (m: { result?: { text?: string; partial?: string }; error?: string }) => void): void;
  acceptWaveformFloat?(data: Float32Array, sampleRate: number): void;
  remove?(): void;
}
interface VoskModel {
  KaldiRecognizer: new (sampleRate: number) => VoskRecognizer;
  terminate?(): void;
}
interface VoskGlobal {
  createModel(url: string): Promise<VoskModel>;
}

function loadScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const el = document.createElement('script');
    el.src = src;
    el.onload = () => resolve();
    el.onerror = () => reject(new Error('script not found'));
    document.head.appendChild(el);
  });
}

type SpeechRecognitionLike = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
};

const CHUNK_QUIET_FEED_MS = 1600;
const QUIET_PEAK = 0.006;

export class VoiceController {
  private backend: DetectorBackend | null = null;
  private stream: MediaStream | null = null;
  private ac: AudioContext | null = null;
  private node: ScriptProcessorNode | null = null;
  private model: VoskModel | null = null;
  private rec: VoskRecognizer | null = null;
  private sr: SpeechRecognitionLike | null = null;
  private running = false;
  private generation = 0;
  private quietMs = 0;
  private level = 0;
  private lastPartialAt = 0;
  private lastPartial = '';
  private lastLevelAt = 0;

  constructor(private readonly setup: VoiceSetup, private readonly ev: VoiceEvents) {}

  get isOn(): boolean {
    return this.running;
  }

  /** Starts everything. Never throws: problems come back through onStatus. */
  async start(o: StartOptions): Promise<void> {
    if (this.running) this.stop();
    this.running = true;
    const gen = ++this.generation;
    this.ev.onStatus({ state: 'starting', engine: o.engine });
    const fail = (reason: string): void => {
      if (gen !== this.generation) return;
      this.stopQuiet();
      this.ev.onStatus({ state: 'error', reason });
    };
    try {
      // 1. detection backend with the installed Bible text
      const packs = await this.setup.loadPacks().catch(() => [] as PackData[]);
      if (gen !== this.generation) return;
      this.backend = new DetectorBackend(this.setup.workerUrl, (m) => this.fromDetector(m, o));
      this.backend.post({ type: 'init', packs, threshold: o.threshold });

      // 2. speech source
      if (o.engine === 'online') {
        if (!o.onlineConfirmed) return fail('online');
        if (!this.startOnline(o.lang, gen)) return fail('online');
        this.ev.onStatus({ state: 'listening', engine: 'online', backend: this.backend.kind });
        return;
      }
      const url = this.setup.vendor.models[o.lang];
      let local: 'ok' | 'model' = 'ok';
      if (!url) local = 'model';
      else {
        try {
          await this.startVosk(url, gen);
        } catch {
          local = 'model';
        }
      }
      if (gen !== this.generation) return;
      if (local === 'model') {
        // No offline model: keep the typing test working, but do not open the microphone for nothing.
        this.ev.onStatus({ state: 'textonly', reason: 'model', engine: 'local', backend: this.backend.kind });
        return;
      }
      await this.openMic(o, gen);
      if (gen !== this.generation) return;
      this.ev.onStatus({ state: 'listening', engine: 'local', backend: this.backend.kind });
    } catch (err) {
      const name = err instanceof DOMException ? err.name : '';
      if (name === 'NotAllowedError' || name === 'SecurityError') return fail('denied');
      if (name === 'NotFoundError' || name === 'OverconstrainedError') return fail('nomic');
      return fail('other');
    }
  }

  /** Text that did not come from the microphone (the typing test box). Works whenever the controller is on. */
  feedText(text: string, final = true): void {
    if (!this.backend) return;
    this.ev.onHeard(text, final);
    this.backend.post({ type: 'text', text, final });
  }

  setThreshold(value: number): void {
    this.backend?.post({ type: 'threshold', value });
  }

  /** Stops listening, lets the microphone go and ends the workers. */
  stop(): void {
    this.generation++;
    this.stopQuiet();
    this.ev.onLevel(0);
    this.ev.onStatus({ state: 'off' });
  }

  private stopQuiet(): void {
    this.running = false;
    try {
      this.sr?.abort();
    } catch {
      // already stopped
    }
    if (this.sr) {
      this.sr.onend = null;
      this.sr.onresult = null;
      this.sr.onerror = null;
    }
    this.sr = null;
    if (this.node) {
      this.node.onaudioprocess = null;
      this.node.disconnect();
    }
    this.node = null;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    void this.ac?.close().catch(() => undefined);
    this.ac = null;
    try {
      this.rec?.remove?.();
      this.model?.terminate?.();
    } catch {
      // the engine is gone anyway
    }
    this.rec = null;
    this.model = null;
    this.backend?.stop();
    this.backend = null;
    this.level = 0;
    this.quietMs = 0;
    this.lastPartial = '';
  }

  // ---- detection results

  private fromDetector(m: FromDetector, o: StartOptions): void {
    if (m.type === 'suggest') this.ev.onSuggest(m.suggestions);
    else if (m.type === 'ready') this.ev.onStatus({ state: this.sr || this.rec ? 'listening' : 'starting', engine: o.engine, backend: this.backend?.kind, verses: m.verses });
  }

  // ---- speech text from any engine

  private heard(text: string, final: boolean): void {
    const clean = text.replace(/\s+/g, ' ').trim();
    if (!clean) return;
    this.ev.onHeard(clean, final);
    if (!final) {
      const now = Date.now();
      // Partial text is only checked a few times a second, and only when it grew by a few words.
      if (now - this.lastPartialAt < 700 || clean === this.lastPartial || clean.split(' ').length < 6) return;
      this.lastPartialAt = now;
      this.lastPartial = clean;
    } else {
      this.lastPartial = '';
    }
    this.backend?.post({ type: 'text', text: clean, final });
  }

  // ---- offline engine (Vosk)

  private async startVosk(modelUrl: string, gen: number): Promise<void> {
    const w = window as unknown as { Vosk?: VoskGlobal };
    if (!w.Vosk) await loadScript(this.setup.vendor.script);
    if (!w.Vosk) throw new Error('vosk missing');
    // A missing or unreadable model must fail, not wait forever.
    const model = await Promise.race([w.Vosk.createModel(modelUrl), new Promise<never>((_r, rej) => setTimeout(() => rej(new Error('model timeout')), 90_000))]);
    if (gen !== this.generation) {
      model.terminate?.();
      return;
    }
    this.model = model;
    const rec = new model.KaldiRecognizer(16000);
    rec.on('result', (m) => this.heard(m.result?.text ?? '', true));
    rec.on('partialresult', (m) => this.heard(m.result?.partial ?? '', false));
    this.rec = rec;
  }

  // ---- microphone

  private async openMic(o: StartOptions, gen: number): Promise<void> {
    const processing = !o.lineInput;
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        ...(o.deviceId ? { deviceId: { exact: o.deviceId } } : {}),
        echoCancellation: false,
        noiseSuppression: processing,
        autoGainControl: processing,
      },
    });
    if (gen !== this.generation) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }
    this.stream = stream;
    const ac = new AudioContext({ sampleRate: 16000 });
    this.ac = ac;
    const src = ac.createMediaStreamSource(stream);
    const node = ac.createScriptProcessor(4096, 1, 1);
    const mute = ac.createGain();
    mute.gain.value = 0; // the processor must be connected to run; nothing is played
    node.onaudioprocess = (e) => this.onAudio(e.inputBuffer.getChannelData(0), ac.sampleRate);
    src.connect(node);
    node.connect(mute);
    mute.connect(ac.destination);
    this.node = node;
  }

  private onAudio(data: Float32Array, rate: number): void {
    let peak = 0;
    for (let i = 0; i < data.length; i++) {
      const a = Math.abs(data[i]);
      if (a > peak) peak = a;
    }
    const ms = (data.length / rate) * 1000;
    this.level = peak > this.level ? peak : this.level * 0.85;
    const now = Date.now();
    if (now - this.lastLevelAt > 80) {
      this.lastLevelAt = now;
      this.ev.onLevel(Math.min(1, Math.sqrt(this.level) * 1.2));
    }
    // Long silence: stop feeding the engine so the CPU rests; keep feeding a moment after speech so it can finish its sentence.
    this.quietMs = peak < QUIET_PEAK ? this.quietMs + ms : 0;
    if (this.quietMs > CHUNK_QUIET_FEED_MS) return;
    const rec = this.rec;
    if (rec && rec.acceptWaveformFloat) rec.acceptWaveformFloat(new Float32Array(data), rate);
  }

  // ---- online engine (browser SpeechRecognition): only after the operator confirmed

  private startOnline(lang: VoiceLang, gen: number): boolean {
    const w = window as unknown as { SpeechRecognition?: new () => SpeechRecognitionLike; webkitSpeechRecognition?: new () => SpeechRecognitionLike };
    const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!Ctor) return false;
    const sr = new Ctor();
    sr.lang = lang === 'sw' ? 'sw-KE' : 'en-KE';
    sr.continuous = true;
    sr.interimResults = true;
    sr.onresult = (e) => {
      for (let i = e.resultIndex; i < e.results.length; i++) this.heard(e.results[i][0].transcript, e.results[i].isFinal);
    };
    sr.onerror = (e) => {
      if (gen !== this.generation) return;
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') this.failLive('denied');
      else if (e.error === 'network' || e.error === 'language-not-supported') this.failLive('online');
    };
    sr.onend = () => {
      // The service ends itself after a while: restart while the operator keeps it on.
      if (gen === this.generation && this.running) {
        try {
          sr.start();
        } catch {
          // will be restarted by the next end event or by the operator
        }
      }
    };
    this.sr = sr;
    try {
      sr.start();
    } catch {
      return false;
    }
    return true;
  }

  private failLive(reason: string): void {
    this.stopQuiet();
    this.ev.onLevel(0);
    this.ev.onStatus({ state: 'error', reason });
  }
}
