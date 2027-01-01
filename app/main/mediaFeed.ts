/**
 * One shared feeder in front of the two encoders.
 *
 *   Stream window (offscreen)  --BGRA frames-->  [feeder ffmpeg]  --MPEG-TS over UDP-->  :streamPort    -> StreamRunner "stream"
 *   microphone / mixer (dshow) -------------->        |          --MPEG-TS over UDP-->  :recordingPort -> StreamRunner "recording"
 *
 * Why this shape (CPU):
 *  - The engine's StreamRunner runs two separate x264 encoders (stream + recording), so
 *    the expensive H.264 work happens twice by design. To avoid paying for a THIRD heavy
 *    encode, the feeder uses intra-only MPEG-2 (every frame a keyframe, light on the CPU,
 *    cheap for the encoders to decode and able to be joined at any moment). It also
 *    does the BGRA -> YUV conversion and the audio capture once, not twice.
 *  - Frames are only converted when the picture changes; between changes the last frame
 *    is re-sent at a steady rate so audio and video stay in sync.
 *  - The feeder only runs while a stream or recording is wanted.
 * The feeder never sees the stream key and never talks to the network: only 127.0.0.1.
 *
 * Mixer (volume / mute): the audio chain holds `volume@mix`, and ffmpeg's `azmq` filter listens on a private
 * 127.0.0.1 port. setGain() sends "volume@mix volume 0.5" over a tiny built-in ZeroMQ client, so the fader
 * moves the sound with no break. If the port could not be prepared or the command fails, the feeder is
 * restarted instead (a short audio gap) with the new gain baked into its arguments. The same gain is used on every
 * start, so a restart after a crash keeps the fader where it was. Volume and mute apply to the stream AND the recording
 * (there is one feeder), never to the projector.
 */
import { spawn, type ChildProcess } from 'child_process';
import { createServer } from 'net';
import { TAP_RATE } from './services/speechTap';
import { zmqRequest } from './services/zmqLite';
import { createSocket, type Socket } from 'dgram';
import { PC_RATE, PcBuffer, type PcSettings } from '../shared/pcAudio';
import { CLEAN, FLAT, readTone, toneCommands, toneFilter, type Tone } from '../shared/tone';

/** If the feeder stops this soon after starting WITH the speech tap, the tap is switched off and the stream starts without it. */
const TAP_SUSPECT_MS = 8_000;

export interface FeedOptions {
  ffmpegPath: string;
  width: number;
  height: number;
  fps: number;
  streamPort: number;
  recordingPort: number;
  log: (message: string) => void;
  /** Test switch: never open the mixer control port (forces the restart route). */
  noControl?: boolean;
  /** Test switch: ffmpeg input arguments used instead of the microphone (for example a generated tone). */
  audioInputOverride?: string[];
}

export class MediaFeed {
  private proc: ChildProcess | null = null;
  private wanted = false;
  private audioDevice: string | null = null;
  private frame: Buffer;
  private canWrite = true;
  private writer: ReturnType<typeof setInterval> | null = null;
  private restartTimer: ReturnType<typeof setTimeout> | null = null;
  private restartDelay = 1_000;
  private lastError: string | null = null;
  private gain = 1;
  private controlPort: number | null = null;
  private tone: Tone = { ...FLAT };
  private pc: PcSettings = { on: false, volume: 100, delay: 0 };
  private pcPort: number | null = null;
  private readonly pcBuffer = new PcBuffer();
  private pcSocket: Socket | null = null;
  private pcTimer: ReturnType<typeof setInterval> | null = null;
  private toneQueue: Promise<unknown> = Promise.resolve();
  private procControlPort: number | null = null;
  private lastApply: 'live' | 'restart' | 'idle' | 'none' = 'none';
  private onChange: () => void = () => undefined;
  private readonly listeners = new Set<() => void>();
  private tapPort: number | null = null;
  private tapDisabled = false;
  private procTap = false;
  private startedAt = 0;
  private beforeSpawn: (() => Promise<void> | null) | null = null;
  private spawnPending = false;

  constructor(private readonly o: FeedOptions) {
    this.frame = Buffer.alloc(o.width * o.height * 4, 0); // black until the first paint
  }

  /** Where each encoder should read from. The URLs only exist on this computer. */
  inputArgs(channel: 'stream' | 'recording'): string[] {
    const port = channel === 'stream' ? this.o.streamPort : this.o.recordingPort;
    return ['-f', 'mpegts', '-i', `udp://127.0.0.1:${port}?fifo_size=5000000&overrun_nonfatal=1`];
  }

  setOnChange(listener: () => void): void {
    this.onChange = listener;
  }

  /** More than one listener (the speech service). Returns the remover. Listeners must never throw; if they do it is ignored. */
  addListener(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Port of the speech tap (already bound by the main process). null = no tap. Takes effect at the next start. */
  setTapPort(port: number | null): void {
    this.tapPort = port;
  }

  /** The running feeder was started with the tap output. */
  isTapActive(): boolean {
    return this.proc !== null && this.procTap;
  }

  /** The tap was switched off after it looked like it caused an exit. Cleared when the microphone changes. */
  isTapDisabled(): boolean {
    return this.tapDisabled;
  }

  getAudioDevice(): string | null {
    return this.audioDevice;
  }

  /** A microphone (or test input) exists, so there is something to listen to. */
  hasMicrophone(): boolean {
    return !!this.o.audioInputOverride || (process.platform === 'win32' && !!this.audioDevice);
  }

  /**
   * Called just before the feeder starts. If it returns a promise the start waits for it (the speech service uses this to let go of the
   * microphone first, so the stream can never lose it to speech). Returning null means nothing to wait for: the start stays immediate.
   */
  setBeforeSpawn(hook: (() => Promise<void> | null) | null): void {
    this.beforeSpawn = hook;
  }

  isWanted(): boolean {
    return this.wanted;
  }

  isRunning(): boolean {
    return this.proc !== null;
  }

  getError(): string | null {
    return this.lastError;
  }

  /** Picks a free local port for the mixer control channel. Call once at start-up; without it every change restarts the feeder. */
  async prepareControl(): Promise<void> {
    if (this.controlPort !== null) return;
    this.controlPort = await new Promise<number | null>((resolve) => {
      const server = createServer();
      server.once('error', () => resolve(null));
      server.listen(0, '127.0.0.1', () => {
        const address = server.address();
        const port = typeof address === 'object' && address ? address.port : null;
        server.close(() => resolve(port));
      });
    });
  }

  hasLiveControl(): boolean {
    return this.proc !== null && this.procControlPort !== null;
  }

  getGain(): number {
    return this.gain;
  }

  getLastApply(): 'live' | 'restart' | 'idle' | 'none' {
    return this.lastApply;
  }

  /** 0 (silent) to 1 (full). Applied at once when the feeder runs, otherwise at its next start. Never throws. */
  async setGain(value: number): Promise<'live' | 'restart' | 'idle' | 'unchanged'> {
    const gain = Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 1;
    if (Math.abs(gain - this.gain) < 0.0005) return 'unchanged';
    this.gain = gain;
    const child = this.proc;
    if (!child) {
      this.lastApply = 'idle';
      return 'idle';
    }
    const port = this.procControlPort;
    if (port !== null) {
      // The feeder may still be starting up: try for about two seconds before giving up.
      for (let attempt = 0; attempt < 8; attempt++) {
        if (this.proc !== child) return 'restart'; // replaced meanwhile: the new feeder started with this gain
        try {
          const reply = await zmqRequest(port, `volume@mix volume ${this.gain.toFixed(3)}`, 800);
          if (reply.startsWith('0')) {
            this.lastApply = 'live';
            return 'live';
          }
          this.o.log(`mixer: feeder refused the volume command (${reply.slice(0, 40)})`);
          break;
        } catch {
          await new Promise((r) => setTimeout(r, 250));
        }
      }
    }
    if (this.proc === child) {
      this.o.log('mixer: applying volume by restarting the feeder');
      this.restartNow();
    }
    this.lastApply = 'restart';
    return 'restart';
  }

  /**
   * Going out pan and EQ. Applied while running through the control channel; it NEVER restarts the feeder.
   * 'locked' = it is running without a control channel, so the change waits for the next start.
   */
  setTone(value: Partial<Tone> | unknown): Promise<'live' | 'locked' | 'idle' | 'unchanged'> {
    const tone = readTone(value, this.tone);
    if (JSON.stringify(tone) === JSON.stringify(this.tone)) return Promise.resolve('unchanged');
    const restart = tone.delay !== this.tone.delay || CLEAN.some((k) => tone[k] !== this.tone[k]);
    this.tone = tone;
    // The delay and voice clean-up filters are built into the sound chain, so switching one restarts the feeder (a short gap).
    if (restart && this.proc) {
      this.restartNow();
      return Promise.resolve('live');
    }
    const run = this.toneQueue.then(() => this.applyTone());
    this.toneQueue = run.catch(() => undefined);
    return run;
  }

  private async applyTone(): Promise<'live' | 'locked' | 'idle'> {
    const child = this.proc;
    const port = this.procControlPort;
    if (!child) return 'idle';
    if (port === null) return 'locked';
    for (const command of toneCommands(this.tone)) {
      let done = false;
      for (let attempt = 0; attempt < 8 && !done; attempt++) {
        if (this.proc !== child) return 'live'; // a new feeder started with the new values already in it
        try {
          const reply = await zmqRequest(port, command, 800);
          if (!reply.startsWith('0')) break;
          done = true;
        } catch {
          await new Promise((r) => setTimeout(r, 250));
        }
      }
      if (!done) {
        this.o.log(`mixer: the feeder did not accept "${command}"; it applies at the next start`);
        return 'locked';
      }
    }
    return 'live';
  }

  /** Computer sound. Switching it on or off restarts the feeder (short gap); volume and delay apply at once. */
  setPc(settings: PcSettings, port: number | null = this.pcPort): void {
    const changed = settings.on !== this.pc.on;
    this.pc = { ...settings };
    this.pcPort = port;
    if (!changed) return;
    this.pcBuffer.clear();
    if (this.pc.on) this.startPc();
    else this.stopPc();
    if (this.proc) this.restartNow();
  }

  pushPc(chunk: Int16Array): void {
    if (this.pc.on) this.pcBuffer.push(chunk);
  }

  private startPc(): void {
    this.stopPc();
    const socket = createSocket('udp4');
    socket.on('error', () => undefined);
    this.pcSocket = socket;
    let last = performance.now();
    let owed = 0;
    this.pcTimer = setInterval(() => {
      const now = performance.now();
      owed = Math.min(owed + ((now - last) * PC_RATE) / 1000, PC_RATE / 5);
      last = now;
      while (owed >= 480 && this.pcPort !== null) {
        owed -= 480; // 10 ms
        const gain = this.gain === 0 ? 0 : this.pc.volume / 100; // master mute silences computer sound too
        socket.send(Buffer.from(this.pcBuffer.pull(480, gain, this.pc.delay).buffer), this.pcPort, '127.0.0.1');
      }
    }, 10);
  }

  private stopPc(): void {
    if (this.pcTimer) clearInterval(this.pcTimer);
    this.pcTimer = null;
    this.pcSocket?.close();
    this.pcSocket = null;
  }

  setFrame(bitmap: Buffer): void {
    if (bitmap.length === this.o.width * this.o.height * 4) this.frame = bitmap;
  }

  setAudioDevice(name: string | null): void {
    if (name === this.audioDevice) return;
    this.audioDevice = name;
    this.tapDisabled = false;
    if (this.proc) this.restartNow();
    else this.notify();
  }

  setWanted(wanted: boolean): void {
    if (wanted === this.wanted) return;
    this.wanted = wanted;
    if (wanted) this.spawnFeeder();
    else this.stopFeeder();
    this.notify();
  }

  async dispose(): Promise<void> {
    this.wanted = false;
    this.stopPc();
    this.stopFeeder();
  }

  // ------------------------------------------------------------------ internals

  private tapWanted(): boolean {
    return this.tapPort !== null && !this.tapDisabled && this.hasMicrophone();
  }

  private args(): string[] {
    const { width, height, fps, streamPort, recordingPort } = this.o;
    const audioIn =
      this.o.audioInputOverride ??
      (process.platform === 'win32' && this.audioDevice
        ? ['-f', 'dshow', '-thread_queue_size', '512', '-audio_buffer_size', '50', '-i', `audio=${this.audioDevice}`]
        : ['-re', '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo']); // silent audio so streams always have a sound track
    const out = (port: number) => `[f=mpegts]udp://127.0.0.1:${port}?pkt_size=1316`;
    const head = [
      '-hide_banner', '-loglevel', 'warning', '-nostats',
      '-f', 'rawvideo', '-pix_fmt', 'bgra', '-video_size', `${width}x${height}`,
      '-framerate', String(fps), '-use_wallclock_as_timestamps', '1', '-i', 'pipe:0',
      ...audioIn,
      ...(this.pc.on && this.pcPort !== null
        ? ['-f', 's16le', '-ar', String(PC_RATE), '-ac', '2', '-thread_queue_size', '512', '-i', `udp://127.0.0.1:${this.pcPort}?fifo_size=100000&overrun_nonfatal=1`]
        : []),
    ];
    const mixing = this.pc.on && this.pcPort !== null;
    const video = ['-vf', `fps=${fps},format=yuv420p`, '-c:v', 'mpeg2video', '-g', '1', '-q:v', '3'];
    const audioOut = ['-c:a', 'aac', '-b:a', '128k', '-ar', '44100', '-ac', '2'];
    const tee = ['-f', 'tee', `${out(streamPort)}|${out(recordingPort)}`];
    this.procTap = this.tapWanted();
    if (!this.procTap && mixing) {
      return [...head, '-filter_complex', this.mixGraph('[1:a]'), '-map', '0:v', '-map', '[aout]', ...video, ...audioOut, ...tee];
    }
    if (!this.procTap) {
      return [...head, '-map', '0:v', '-map', '1:a', ...video, '-af', this.audioFilter(), ...audioOut, ...tee];
    }
    // With the speech tap the audio is split: one copy for the stream and recording, one copy (16 kHz mono) for the speech service.
    const graph = `[1:a]asplit=2[am][at];${mixing ? this.mixGraph('[am]') : `[am]${this.audioFilter()}[aout]`};[at]aresample=${TAP_RATE},aformat=sample_fmts=s16:channel_layouts=mono[atap]`;
    return [
      ...head,
      '-filter_complex', graph,
      '-map', '0:v', '-map', '[aout]',
      ...video, ...audioOut, ...tee,
      '-map', '[atap]', '-c:a', 'pcm_s16le', '-f', 's16le', `udp://127.0.0.1:${this.tapPort}?pkt_size=1280`,
    ];
  }

  /** Microphone chain plus computer sound (input 2), limited so the sum cannot clip. */
  private mixGraph(mic: string): string {
    return `${mic}${this.audioFilter()}[mic];[2:a]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo[pc];` +
      '[mic][pc]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.95:level=disabled[aout]';
  }

  private audioFilter(): string {
    const control = this.controlPort !== null && !this.o.noControl ? `azmq=bind_address=tcp\\\\://127.0.0.1\\\\:${this.controlPort},` : '';
    this.procControlPort = control ? this.controlPort : null;
    // The fader comes after the clean-up, so moving it does not change what the gate and compressor hear.
    return `${control}${toneFilter(this.tone)},volume@mix=volume=${this.gain.toFixed(3)}:eval=once,aresample=async=1:first_pts=0`;
  }

  private spawnFeeder(): void {
    if (this.proc || !this.wanted || this.spawnPending) return;
    let wait: Promise<void> | null = null;
    try {
      wait = this.beforeSpawn ? this.beforeSpawn() : null;
    } catch {
      wait = null;
    }
    if (wait) {
      this.spawnPending = true;
      void wait.catch(() => undefined).then(() => {
        this.spawnPending = false;
        this.spawnFeeder();
      });
      return;
    }
    this.spawnNow();
  }

  private spawnNow(): void {
    if (this.proc || !this.wanted) return;
    let child: ChildProcess;
    try {
      child = spawn(this.o.ffmpegPath, this.args(), { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] });
    } catch (error) {
      this.fail(error instanceof Error ? error.message : 'Could not start the video feeder');
      return;
    }
    this.proc = child;
    this.canWrite = true;
    let tail = '';
    child.stderr?.on('data', (chunk: Buffer) => {
      tail = (tail + chunk.toString()).slice(-600);
      const line = chunk.toString().trim().split(/\r?\n/)[0];
      if (line) this.o.log(`feeder: ${line}`);
    });
    child.stdin?.on('error', () => undefined);
    child.stdin?.on('drain', () => {
      this.canWrite = true;
    });
    child.on('error', (error) => {
      this.o.log(`feeder error: ${error.message}`);
      if (child.pid === undefined) this.onExit(child, tail || error.message);
    });
    child.on('close', () => this.onExit(child, tail));

    this.writer = setInterval(() => {
      const stdin = child.stdin;
      if (!stdin || !stdin.writable || !this.canWrite) return; // drop a frame rather than pile up memory
      this.canWrite = stdin.write(this.frame);
    }, Math.round(1000 / this.o.fps));
    this.restartDelay = 1_000;
    this.lastError = null;
    this.startedAt = Date.now();
    this.o.log(this.procTap ? 'feeder started (with speech tap)' : 'feeder started');
    this.notify();
  }

  private onExit(child: ChildProcess, tail: string): void {
    if (this.proc !== child) return;
    this.clearWriter();
    this.proc = null;
    const hadTap = this.procTap;
    const young = Date.now() - this.startedAt < TAP_SUSPECT_MS;
    this.procTap = false;
    if (this.wanted && hadTap && young && !(this.procControlPort !== null && /zmq/i.test(tail))) {
      this.tapDisabled = true;
      this.o.log('speech tap: the feeder stopped soon after starting with the tap; restarting without it');
    }
    this.notify();
    if (!this.wanted) return;
    if (this.procControlPort !== null && /zmq/i.test(tail)) {
      // This ffmpeg has no azmq filter (or cannot open the port): stop using it so the stream still starts. Volume then uses restarts.
      this.controlPort = null;
      this.procControlPort = null;
      this.o.log('mixer: this ffmpeg cannot use the live volume channel; volume changes will restart the feeder');
    }
    this.lastError = (tail.trim().split(/\r?\n/).pop() ?? 'Video feeder stopped').slice(0, 200);
    this.o.log(`feeder exited, restarting in ${this.restartDelay} ms`);
    this.restartTimer = setTimeout(() => this.spawnFeeder(), this.restartDelay);
    this.restartDelay = Math.min(this.restartDelay * 2, 10_000);
  }

  private fail(message: string): void {
    this.lastError = message.slice(0, 200);
    this.o.log(`feeder failed: ${this.lastError}`);
    if (this.wanted) {
      this.restartTimer = setTimeout(() => this.spawnFeeder(), this.restartDelay);
      this.restartDelay = Math.min(this.restartDelay * 2, 10_000);
    }
    this.notify();
  }

  private restartNow(): void {
    const child = this.proc;
    if (!child) return;
    this.clearWriter();
    this.proc = null;
    try {
      child.kill();
    } catch {
      // Already gone.
    }
    if (this.wanted) this.spawnFeeder();
  }

  private stopFeeder(): void {
    if (this.restartTimer) clearTimeout(this.restartTimer);
    this.restartTimer = null;
    this.clearWriter();
    const child = this.proc;
    this.proc = null;
    if (child) {
      try {
        child.stdin?.end();
        child.kill();
      } catch {
        // Already gone.
      }
      this.o.log('feeder stopped');
    }
  }

  private notify(): void {
    this.onChange();
    this.listeners.forEach((l) => {
      try {
        l();
      } catch {
        // a listener must never break the feeder
      }
    });
  }

  private clearWriter(): void {
    if (this.writer) clearInterval(this.writer);
    this.writer = null;
  }
}
