import { spawn } from 'child_process';
import { mkdirSync } from 'fs';
import { join } from 'path';
import { CHURCH_PROFILE } from '../config/churchProfile';
import { isEncoderFailure, videoArgs, type VideoEncoder } from './encoders';
import { NO_METRICS, progressParser, StreamMeter, type ProgressSample, type StreamMetrics } from './streamMeter';

export type RunnerChannel = 'stream' | 'recording';
export type RunnerState = 'idle' | 'starting' | 'live' | 'backoff' | 'stopped';

export interface RunnerStatus {
  channel: RunnerChannel;
  state: RunnerState;
  attempt: number;
  retryInMs: number;
  lastError: string | null; // always redacted
  metrics?: StreamMetrics; // set by getStatus, not pushed with events
}

/** Inputs must not use stdin: it is reserved for graceful shutdown. */
export interface StreamConfig {
  serverUrl: string;
  streamKey: string;
  inputArgs: string[];
}

export interface RecordingConfig {
  directory: string;
  inputArgs: string[];
  segmentSeconds: number;
}

export interface EncoderSpec {
  args: string[]; // may contain the stream key: never log
}

/** Hooks must be called asynchronously (after launch returns). */
export interface EncoderHooks {
  onProgress(outTimeUs: number): void;
  onStats?(sample: ProgressSample): void;
  onLog(line: string): void;
  onExit(code: number | null): void;
}

export interface EncoderHandle {
  requestStop(): void;
  kill(): void;
}

export interface EncoderRunner {
  launch(spec: EncoderSpec, hooks: EncoderHooks): EncoderHandle;
}

export interface RunnerOptions {
  baseDelayMs: number;
  maxDelayMs: number;
  stallTimeoutMs: number;
  stableAfterMs: number;
  stopGraceMs: number;
}

const DEFAULTS: RunnerOptions = {
  baseDelayMs: 1_000,
  maxDelayMs: 30_000,
  stallTimeoutMs: 15_000,
  stableAfterMs: 30_000,
  stopGraceMs: 5_000,
};

function lineReader(onLine: (line: string) => void) {
  let buffer = '';
  return (chunk: Buffer) => {
    const parts = (buffer + chunk.toString()).split(/[\r\n]+/);
    buffer = parts.pop() ?? '';
    // Drop oversized fragments: cutting them could leak part of a key.
    if (buffer.length > 8_192) buffer = '';
    parts.forEach(onLine);
  };
}

export class FfmpegRunner implements EncoderRunner {
  constructor(private readonly binary = 'ffmpeg') {}

  launch(spec: EncoderSpec, hooks: EncoderHooks): EncoderHandle {
    const child = spawn(this.binary, spec.args, { windowsHide: true });
    let exited = false;
    const exit = (code: number | null) => {
      if (exited) return;
      exited = true;
      hooks.onExit(code);
    };
    const parse = progressParser((sample) => hooks.onStats?.(sample));
    child.stdout.on('data', lineReader((line) => {
      parse(line);
      const match = /^out_time_us=(\d+)/.exec(line);
      if (match) hooks.onProgress(Number(match[1]));
    }));
    child.stderr.on('data', lineReader((line) => hooks.onLog(line)));
    child.stdin.on('error', () => undefined);
    child.on('error', (error) => {
      hooks.onLog(error.message);
      // A process that never spawned has no pid.
      if (child.pid === undefined) exit(null);
    });
    child.on('close', exit);
    return {
      requestStop: () => {
        if (child.stdin.writable) child.stdin.write('q');
      },
      kill: () => {
        child.kill('SIGKILL');
      },
    };
  }
}

class SupervisedJob {
  private status: RunnerStatus;
  private build: ((encoder: VideoEncoder) => EncoderSpec) | null = null;
  private secrets: string[] = [];
  private handle: EncoderHandle | null = null;
  private launchId = 0;
  private epoch = 0;
  private lastOutTime = 0;
  private deadStarts = 0; // launches in a row that produced nothing
  private softwareOnly = false; // the graphics card failed during this run
  private using: VideoEncoder = 'libx264';
  private readonly meter = new StreamMeter();
  private retryTimer?: ReturnType<typeof setTimeout>;
  private watchdog?: ReturnType<typeof setTimeout>;
  private stableTimer?: ReturnType<typeof setTimeout>;
  private killTimer?: ReturnType<typeof setTimeout>;
  private stopping: Promise<void> | null = null;
  private finishStop: (() => void) | null = null;

  constructor(
    channel: RunnerChannel,
    private readonly runner: EncoderRunner,
    private readonly options: RunnerOptions,
    private readonly emit: (status: RunnerStatus) => void,
    private readonly encoder: () => VideoEncoder,
  ) {
    this.status = { channel, state: 'idle', attempt: 0, retryInMs: 0, lastError: null };
  }

  getStatus(): RunnerStatus {
    return { ...this.status, metrics: this.status.state === 'live' ? this.meter.read() : NO_METRICS };
  }

  async start(build: (encoder: VideoEncoder) => EncoderSpec, secrets: string[] = []): Promise<void> {
    const epoch = this.epoch;
    if (this.stopping) await this.stopping;
    if (epoch !== this.epoch) return; // stopped again while waiting
    if (this.build) throw new Error(`${this.status.channel} is already running; stop it first`);
    this.build = build;
    this.secrets = secrets.filter(Boolean);
    this.status.attempt = 0;
    this.status.lastError = null;
    this.deadStarts = 0;
    this.softwareOnly = false;
    this.launch();
  }

  stop(): Promise<void> {
    this.epoch++;
    this.build = null;
    this.clearTimers();
    if (this.stopping) return this.stopping;
    const handle = this.handle;
    if (!handle) {
      if (this.status.state !== 'idle') this.update('stopped');
      return Promise.resolve();
    }
    this.stopping = new Promise<void>((resolve) => {
      this.finishStop = () => {
        clearTimeout(this.killTimer);
        this.launchId++; // ignore any late callbacks
        this.handle = null;
        this.stopping = null;
        this.finishStop = null;
        this.update('stopped');
        resolve();
      };
    });
    const pending = this.stopping;
    this.safely(() => handle.requestStop());
    this.killTimer = setTimeout(() => {
      this.safely(() => handle.kill());
      // Last resort so app shutdown can never hang.
      this.killTimer = setTimeout(() => this.finishStop?.(), this.options.stopGraceMs);
    }, this.options.stopGraceMs);
    return pending;
  }

  private launch(): void {
    if (!this.build) return;
    const id = ++this.launchId;
    const current = () => id === this.launchId;
    this.lastOutTime = 0;
    this.meter.reset();
    this.update('starting');
    try {
      this.using = this.softwareOnly ? 'libx264' : this.encoder();
      this.handle = this.runner.launch(this.build(this.using), {
        onProgress: (time) => {
          if (!current() || !this.build || time <= this.lastOutTime) return;
          this.lastOutTime = time;
          this.armWatchdog();
          if (this.status.state !== 'live') {
            this.update('live');
            this.stableTimer = setTimeout(() => {
              this.status.attempt = 0;
              this.status.lastError = null;
              this.update('live');
            }, this.options.stableAfterMs);
          }
        },
        onStats: (sample) => { if (current()) this.meter.add(sample); },
        onLog: (line) => {
          if (!current() || !line.trim()) return;
          if (this.using !== 'libx264' && isEncoderFailure(line)) this.softwareOnly = true;
          this.status.lastError = this.redact(line);
        },
        onExit: (code) => {
          if (!current()) return;
          if (this.finishStop) return this.finishStop();
          this.handle = null;
          this.retry(this.status.lastError ?? `Encoder exited (code ${code})`);
        },
      });
      this.armWatchdog();
    } catch (error) {
      this.handle = null;
      this.retry(this.redact(error instanceof Error ? error.message : 'Encoder launch failed'));
    }
  }

  private retry(reason: string): void {
    this.clearTimers();
    if (!this.build) return;
    this.deadStarts = this.lastOutTime > 0 ? 0 : this.deadStarts + 1;
    if (this.using !== 'libx264' && this.deadStarts >= 2) this.softwareOnly = true;
    const { baseDelayMs, maxDelayMs } = this.options;
    const delay = Math.min(maxDelayMs, baseDelayMs * 2 ** Math.min(this.status.attempt, 16));
    this.status.attempt++;
    this.status.lastError = reason;
    this.update('backoff', delay);
    this.retryTimer = setTimeout(() => this.launch(), delay);
  }

  /** A dead network can leave FFmpeg hanging rather than exiting. */
  private armWatchdog(): void {
    clearTimeout(this.watchdog);
    this.watchdog = setTimeout(() => {
      this.status.lastError = 'No encoder progress; restarting';
      this.safely(() => this.handle?.kill());
    }, this.options.stallTimeoutMs);
  }

  private clearTimers(): void {
    clearTimeout(this.retryTimer);
    clearTimeout(this.watchdog);
    clearTimeout(this.stableTimer);
  }

  private redact(text: string): string {
    let safe = text.replace(/rtmps?:\/\/\S+/gi, 'rtmps://[redacted]');
    for (const secret of this.secrets) {
      safe = safe.split(secret).join('[redacted]');
      safe = safe.split(encodeURIComponent(secret)).join('[redacted]');
    }
    return safe.slice(0, 300);
  }

  private safely(action: () => void): void {
    try {
      action();
    } catch {
      // Process may already be gone.
    }
  }

  private update(state: RunnerState, retryInMs = 0): void {
    this.status.state = state;
    this.status.retryInMs = retryInMs;
    this.safely(() => this.emit(this.getStatus()));
  }
}

function encodeArgs(inputArgs: string[], encoder: VideoEncoder): string[] {
  return [
    '-hide_banner', '-loglevel', 'warning', '-nostats', '-progress', 'pipe:1',
    ...inputArgs,
    ...videoArgs(encoder),
    '-c:a', 'aac', '-b:a', '128k', '-ar', '44100',
  ];
}

export class StreamRunner {
  private readonly listeners = new Set<(status: RunnerStatus) => void>();
  private readonly jobs: Record<RunnerChannel, SupervisedJob>;

  constructor(
    runner: EncoderRunner = new FfmpegRunner(),
    options: Partial<RunnerOptions> = {},
    private readonly ensureDir: (dir: string) => void = (dir) => {
      mkdirSync(dir, { recursive: true });
    },
    encoder: () => VideoEncoder = () => 'libx264',
  ) {
    const merged = { ...DEFAULTS, ...options };
    const emit = (status: RunnerStatus) => {
      this.listeners.forEach((listener) => {
        try {
          listener(status);
        } catch {
          // A broken listener must not affect the encoder.
        }
      });
    };
    // Separate processes: a stream failure never interrupts the recording.
    this.jobs = {
      stream: new SupervisedJob('stream', runner, merged, emit, encoder),
      recording: new SupervisedJob('recording', runner, merged, emit, encoder),
    };
  }

  subscribe(listener: (status: RunnerStatus) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getStatus(channel: RunnerChannel): RunnerStatus {
    return this.jobs[channel].getStatus();
  }

  async startStream(config: StreamConfig): Promise<void> {
    const server = config.serverUrl.trim().replace(/\/+$/, '');
    const key = config.streamKey.trim();
    // Messages deliberately never echo the values.
    if (!/^rtmps:\/\/\S+$/i.test(server)) throw new Error('Server URL must start with rtmps://');
    if (!key || /\s/.test(key)) throw new Error('Stream key is empty or contains spaces');
    await this.jobs.stream.start((encoder) => ({ args: [...encodeArgs(config.inputArgs, encoder), '-f', 'flv', `${server}/${key}`] }), [key]);
  }

  async startRecording(config: RecordingConfig): Promise<void> {
    const { directory, inputArgs, segmentSeconds } = config;
    const slug = CHURCH_PROFILE.shortName.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    await this.jobs.recording.start((encoder) => {
      this.ensureDir(directory); // retried if the drive is unavailable
      return {
        args: [
          ...encodeArgs(inputArgs, encoder),
          '-metadata', `title=${CHURCH_PROFILE.defaultStreamLabel}`,
          '-f', 'segment', '-segment_time', String(segmentSeconds),
          '-segment_format', 'mpegts', // readable even after a power cut
          '-reset_timestamps', '1', '-strftime', '1',
          join(directory, `${slug}-%Y%m%d-%H%M%S.ts`),
        ],
      };
    });
  }

  stopStream(): Promise<void> {
    return this.jobs.stream.stop();
  }

  stopRecording(): Promise<void> {
    return this.jobs.recording.stop();
  }

  async shutdown(): Promise<void> {
    await Promise.all([this.stopStream(), this.stopRecording()]);
  }
}
