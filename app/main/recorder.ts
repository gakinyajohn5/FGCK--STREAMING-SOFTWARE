/**
 * Recording (AI B): the program picture (stream picture or projector picture) with the mixer sound, or sound only.
 *
 *   MediaFeed (the one feeder the stream already uses)  --MPEG-TS over UDP, 127.0.0.1 only-->  this recorder's ffmpeg  -->  parts (.mkv / .mka)
 *   projector window frames (only when "projector picture" is chosen) ------------------------^
 *
 * What it does to the computer (not measured here, see HANDBACK.md):
 *  - The live stream is never touched: the recorder is its own ffmpeg process with its own encoder, started at a lower priority.
 *  - Video recording adds ONE extra x264 encode next to the stream's own (low = small picture + fastest setting, high = heaviest).
 *  - Sound-only recording adds almost nothing, and when no stream is running the feeder also skips the picture.
 *
 * Safety:
 *  - Parts are Matroska files: a power cut loses at most the last second. At the next start the app joins leftover parts by itself.
 *  - Pause closes the part; Resume opens a new one. Stop joins the parts with a fast copy (no re-encoding) into one MP4 (video) or M4A (sound).
 *  - If ffmpeg stops or stalls by itself, a new part is started (up to 20 times) and the recording goes on.
 *  - Free disk is checked on start and every 10 seconds; under 300 MB the recording is stopped and saved.
 */
import { spawn } from 'child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, statfsSync, writeFileSync } from 'fs';
import { basename, extname, join } from 'path';
import type { RecMode, RecOptions, RecordingInfo, RecQuality, RecSource, RecState, RecStatus, Reply } from '../shared/ipc';
import { parseProbe, uniqueName } from './exporter';
import { writeFileAtomic } from './services/fsutil';

// ------------------------------------------------------------------------------------------------ pure helpers

export const MIN_FREE_START_VIDEO = 1024 ** 3; // 1 GB
export const MIN_FREE_START_AUDIO = 300 * 1024 ** 2;
export const LOW_DISK_WARN = 2 * 1024 ** 3;
export const LOW_DISK_STOP = 300 * 1024 ** 2;
export const PART_DIR_PREFIX = '_parts-';

export interface QualityProfile {
  /** Picture size; null keeps the feeder's size. */
  scale: string | null;
  preset: string;
  crf: number;
  maxrateK: number;
  videoThreads: number;
  audioK: number;
  audioChannels: 1 | 2;
  cpuNote: string;
}

export function qualityProfile(q: RecQuality, mode: RecMode): QualityProfile {
  if (mode === 'audio') {
    const audioK = q === 'low' ? 64 : q === 'high' ? 192 : 128;
    return {
      scale: null, preset: 'veryfast', crf: 0, maxrateK: 0, videoThreads: 1, audioK, audioChannels: q === 'low' ? 1 : 2,
      cpuNote: 'Very light. When no stream is running, no picture is made at all.',
    };
  }
  if (q === 'low') {
    return { scale: '854:480', preset: 'ultrafast', crf: 30, maxrateK: 800, videoThreads: 2, audioK: 96, audioChannels: 2, cpuNote: 'Lightest video setting: a smaller picture and the fastest encoder. Files are small.' };
  }
  if (q === 'high') {
    return { scale: null, preset: 'veryfast', crf: 21, maxrateK: 6000, videoThreads: 3, audioK: 192, audioChannels: 2, cpuNote: 'Heaviest: sharp picture and big files. Adds one more video encode next to the stream, so watch the CPU number.' };
  }
  return { scale: null, preset: 'veryfast', crf: 25, maxrateK: 2800, videoThreads: 2, audioK: 128, audioChannels: 2, cpuNote: 'Medium: adds one more video encode next to the stream. About 1.2 GB per hour at most.' };
}

export interface RecordArgsInput {
  mode: RecMode;
  source: RecSource;
  quality: RecQuality;
  partPath: string;
  /** From MediaFeed.recorderInputArgs(): the feeder's picture and sound. */
  feedInputArgs: string[];
  frame: { width: number; height: number; fps: number };
}

const REC_HEAD = ['-hide_banner', '-loglevel', 'warning', '-nostats', '-progress', 'pipe:1', '-y'];

/** The ffmpeg command for ONE part. The key of the stream is not here, and cannot be: the recorder never sees it. */
export function buildRecordArgs(i: RecordArgsInput): string[] {
  const p = qualityProfile(i.quality, i.mode);
  const audioOut = ['-c:a', 'aac', '-b:a', `${p.audioK}k`, '-ar', '44100', '-ac', String(p.audioChannels)];
  const af = ['-af', 'aresample=async=1:first_pts=0'];
  if (i.mode === 'audio') {
    return [...REC_HEAD, ...i.feedInputArgs, '-vn', '-map', '0:a:0', ...af, ...audioOut, '-f', 'matroska', i.partPath];
  }
  const vf = `${p.scale ? `scale=${p.scale},` : ''}format=yuv420p`;
  const videoOut = [
    '-vf', vf, '-c:v', 'libx264', '-preset', p.preset, '-crf', String(p.crf), '-maxrate', `${p.maxrateK}k`, '-bufsize', `${p.maxrateK * 2}k`,
    '-g', '50', '-threads', String(p.videoThreads),
  ];
  if (i.source === 'projector') {
    // Picture from the projector window (frames arrive on stdin), sound from the feeder. -shortest: closing stdin ends the part.
    return [
      ...REC_HEAD,
      '-f', 'rawvideo', '-pix_fmt', 'bgra', '-video_size', `${i.frame.width}x${i.frame.height}`, '-framerate', String(i.frame.fps), '-use_wallclock_as_timestamps', '1', '-i', 'pipe:0',
      ...i.feedInputArgs,
      '-map', '0:v:0', '-map', '1:a:0', ...videoOut, ...af, ...audioOut, '-shortest', '-f', 'matroska', i.partPath,
    ];
  }
  return [...REC_HEAD, ...i.feedInputArgs, '-map', '0:v:0', '-map', '0:a:0?', ...videoOut, ...af, ...audioOut, '-f', 'matroska', i.partPath];
}

/** Joins parts (or just remuxes one) without re-encoding. */
export function buildFinalizeArgs(parts: string[], listFile: string | null, output: string, mode: RecMode): string[] {
  const head = ['-hide_banner', '-loglevel', 'error', '-nostats', '-y'];
  const input = parts.length === 1 || !listFile ? ['-i', parts[0]] : ['-f', 'concat', '-safe', '0', '-i', listFile];
  return [...head, ...input, '-map', '0', '-c', 'copy', ...(mode === 'video' ? ['-movflags', '+faststart'] : []), output];
}

/** Text for ffmpeg's concat demuxer. Forward slashes work on Windows and avoid backslash escapes. */
export function concatList(parts: string[]): string {
  return parts.map((p) => `file '${p.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n') + '\n';
}

const pad = (n: number, w = 2): string => String(n).padStart(w, '0');

export function stamp(d: Date): string {
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

export function titleSlug(title: unknown): string {
  if (typeof title !== 'string') return '';
  return title
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
}

export function recordingBaseName(prefix: string, at: Date, title: unknown, mode: RecMode): string {
  const t = titleSlug(title);
  return [prefix || 'recording', stamp(at), t, mode === 'audio' ? 'audio' : ''].filter(Boolean).join('-');
}

export function sanitizeRecOptions(raw: unknown, fallback: RecOptions): RecOptions {
  const o = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  const mode: RecMode = o.mode === 'audio' ? 'audio' : o.mode === 'video' ? 'video' : fallback.mode;
  const source: RecSource = o.source === 'projector' ? 'projector' : o.source === 'stream' ? 'stream' : fallback.source;
  const quality: RecQuality = o.quality === 'low' || o.quality === 'high' || o.quality === 'normal' ? o.quality : fallback.quality;
  const title = typeof o.title === 'string' ? o.title.slice(0, 80) : undefined;
  return { mode, source, quality, title };
}

export function diskVerdict(freeBytes: number | null): { lowDisk: boolean; stop: boolean } {
  if (freeBytes === null) return { lowDisk: false, stop: false };
  return { lowDisk: freeBytes < LOW_DISK_WARN, stop: freeBytes < LOW_DISK_STOP };
}

export function gbText(bytes: number): string {
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
}

// ------------------------------------------------------------------------------------------------ the recorder

export interface RecProc {
  stdin: { write(data: Buffer | string): boolean; end(): void; writable: boolean; on(event: 'error', fn: () => void): unknown; once?(event: 'drain', fn: () => void): unknown } | null;
  stdout: { on(event: 'data', fn: (chunk: Buffer) => void): unknown } | null;
  stderr: { on(event: 'data', fn: (chunk: Buffer) => void): unknown } | null;
  on(event: 'close', fn: (code: number | null) => void): unknown;
  on(event: 'error', fn: (error: Error) => void): unknown;
  kill(signal?: NodeJS.Signals): boolean;
  pid?: number;
}
export type RecSpawn = (command: string, args: string[]) => RecProc;
const realSpawn: RecSpawn = (command, args) => spawn(command, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }) as unknown as RecProc;

export interface FeedLike {
  hold(key: string, options?: { audioOnly?: boolean }): void;
  release(key: string): void;
  recorderInputArgs(): string[];
  /** The feeder restarted with another layout: the recorder opens a new part. */
  onLayoutChange?(listener: () => void): () => void;
}

export interface RecorderDeps {
  ffmpegPath: string | null;
  feed: FeedLike;
  /** Recordings folder (changes when the user picks another). */
  folder(): string;
  /** File name start, e.g. "church-name". */
  namePrefix: string;
  frame: { width: number; height: number; fps: number };
  /** The basic recording of the app (recording:start) is running: both cannot read the same feed. */
  legacyRecordingBusy(): boolean;
  /** BGRA frames of the projector window, or null when there is no projector window. Returns the function that stops them. */
  subscribeProjector?(onFrame: (bitmap: Buffer) => void): (() => void) | null;
  onStatus(status: RecStatus): void;
  log(message: string): void;
  spawn?: RecSpawn;
  freeBytes?(path: string): number | null;
  now?(): number;
  lowerPriority?(pid: number): void;
  defaults(): RecOptions;
  /** Test switches (milliseconds). */
  timing?: { tickMs?: number; diskMs?: number; stallMs?: number; stopGraceMs?: number; restartBaseMs?: number };
}

interface Part {
  proc: RecProc;
  path: string;
  gotProgress: boolean;
  stopping: boolean;
  startedAt: number;
  lastProgressAt: number;
  stderr: string;
  writer: ReturnType<typeof setInterval> | null;
  closed: boolean;
}

interface Session {
  opts: RecOptions;
  base: string;
  finalPath: string;
  partsDir: string;
  parts: string[];
  startedWall: number;
  restarts: number;
  stopUnsub: (() => void) | null;
  layoutUnsub: (() => void) | null;
}

const IDLE_NOTE: Record<RecMode, string> = {
  video: qualityProfile('normal', 'video').cpuNote,
  audio: qualityProfile('normal', 'audio').cpuNote,
};

export class Recorder {
  private state: RecState = 'idle';
  private session: Session | null = null;
  private part: Part | null = null;
  private accMs = 0;
  private segStart: number | null = null;
  private marks: number[] = [];
  private message: string | null = null;
  private lastFile: string | null = null;
  private lastElapsed = 0;
  private freeBytes: number | null = null;
  private lowDisk = false;
  private tick: ReturnType<typeof setInterval> | null = null;
  private diskTimer: ReturnType<typeof setInterval> | null = null;
  private watchdog: ReturnType<typeof setInterval> | null = null;
  private restartTimer: ReturnType<typeof setTimeout> | null = null;
  private opts: RecOptions;
  private stopWaiters: (() => void)[] = [];
  private op = false;
  /** Latest projector picture (BGRA). Kept outside the session: the first frame can arrive while subscribing. */
  private projFrame: Buffer = Buffer.alloc(0);
  private readonly durationCache = new Map<string, number | null>();

  constructor(private readonly d: RecorderDeps) {
    this.opts = d.defaults();
  }

  // ---------------------------------------------------------------- public

  isActive(): boolean {
    return this.state === 'starting' || this.state === 'recording' || this.state === 'paused' || this.state === 'finishing';
  }

  status(): RecStatus {
    const opts = this.session?.opts ?? this.opts;
    const profile = qualityProfile(opts.quality, opts.mode);
    return {
      state: this.state,
      mode: opts.mode,
      source: opts.source,
      quality: opts.quality,
      elapsedMs: this.elapsed(),
      fileName: this.session ? basename(this.session.finalPath) : this.lastFile,
      folder: this.d.folder(),
      freeBytes: this.freeBytes,
      lowDisk: this.lowDisk,
      marks: [...this.marks],
      message: this.message,
      cpuNote: this.state === 'idle' && !this.session ? IDLE_NOTE[opts.mode] : profile.cpuNote,
    };
  }

  async start(raw: unknown): Promise<Reply<RecStatus>> {
    if (this.isActive()) return this.fail('A recording is already running.');
    if (this.op) return this.fail('Please wait a moment.');
    this.op = true;
    try {
      const opts = sanitizeRecOptions(raw, this.d.defaults());
      if (!this.d.ffmpegPath) return this.fail('The video program (ffmpeg) was not found, so recording is not possible.');
      if (this.d.legacyRecordingBusy()) return this.fail('The basic recording is running. Stop it first, then start this recorder.');
      const folder = this.d.folder();
      try {
        mkdirSync(folder, { recursive: true });
      } catch {
        return this.fail('The recordings folder cannot be used. Choose another folder.');
      }
      const free = this.readFree(folder);
      const need = opts.mode === 'video' ? MIN_FREE_START_VIDEO : MIN_FREE_START_AUDIO;
      if (free !== null && free < need) return this.fail(`Not enough free space on this disk: ${gbText(free)} free, at least ${gbText(need)} needed. Choose another folder or free some space.`);
      let unsub: (() => void) | null = null;
      if (opts.mode === 'video' && opts.source === 'projector') {
        const size = this.d.frame.width * this.d.frame.height * 4;
        this.projFrame = Buffer.alloc(size, 0);
        const sub = this.d.subscribeProjector?.((bitmap) => {
          if (bitmap.length === size) this.projFrame = bitmap;
        });
        if (!sub) return this.fail('The projector window is not open. Open it first, or record the stream picture instead.');
        unsub = sub;
      }
      const startedAt = new Date((this.d.now ?? Date.now)());
      const base = recordingBaseName(this.d.namePrefix, startedAt, opts.title, opts.mode);
      const ext = opts.mode === 'video' ? '.mp4' : '.m4a';
      const finalName = uniqueName(folder, base, ext);
      const finalBase = finalName.slice(0, -ext.length);
      const partsDir = join(folder, `${PART_DIR_PREFIX}${finalBase}`);
      try {
        mkdirSync(partsDir, { recursive: true });
      } catch {
        unsub?.();
        return this.fail('The recordings folder cannot be written to.');
      }
      this.opts = opts;
      this.session = { opts, base: finalBase, finalPath: join(folder, finalName), partsDir, parts: [], startedWall: (this.d.now ?? Date.now)(), restarts: 0, stopUnsub: unsub, layoutUnsub: null };
      this.accMs = 0;
      this.segStart = null;
      this.marks = [];
      this.message = null;
      this.lastFile = null;
      this.lowDisk = free !== null && free < LOW_DISK_WARN;
      this.freeBytes = free;
      this.state = 'starting';
      this.holdFeed();
      this.session.layoutUnsub = this.d.feed.onLayoutChange?.(() => void this.rotatePart()) ?? null;
      this.launchPart();
      this.startTimers();
      this.d.log(`recorder: started ${opts.mode}${opts.mode === 'video' ? ` (${opts.source} picture, ${opts.quality})` : ` (${opts.quality})`}`);
      this.emit();
      return { ok: true, value: this.status() };
    } finally {
      this.op = false;
    }
  }

  async pause(): Promise<Reply<RecStatus>> {
    if (this.state !== 'recording' && this.state !== 'starting') return this.fail('There is no recording to pause.');
    if (this.op) return this.fail('Please wait a moment.');
    this.op = true;
    try {
      this.closeSegment();
      this.state = 'paused';
      this.message = 'Paused. Sound and picture are not being saved.';
      await this.stopPart();
      this.clearRestart();
      this.session?.stopUnsub?.();
      if (this.session) this.session.stopUnsub = null;
      this.d.feed.release('recorder');
      this.emit();
      return { ok: true, value: this.status() };
    } finally {
      this.op = false;
    }
  }

  async resume(): Promise<Reply<RecStatus>> {
    if (this.state !== 'paused' || !this.session) return this.fail('The recording is not paused.');
    if (this.op) return this.fail('Please wait a moment.');
    this.op = true;
    try {
      const s = this.session;
      if (s.opts.mode === 'video' && s.opts.source === 'projector') {
        const size = this.d.frame.width * this.d.frame.height * 4;
        if (this.projFrame.length !== size) this.projFrame = Buffer.alloc(size, 0);
        const sub = this.d.subscribeProjector?.((bitmap) => {
          if (bitmap.length === size) this.projFrame = bitmap;
        });
        if (!sub) return this.fail('The projector window is not open. Open it, then press Resume.');
        s.stopUnsub = sub;
      }
      this.message = null;
      this.state = 'starting';
      this.holdFeed();
      this.launchPart();
      this.emit();
      return { ok: true, value: this.status() };
    } finally {
      this.op = false;
    }
  }

  async mark(): Promise<Reply<RecStatus>> {
    if (this.state !== 'recording' || !this.session) return this.fail('Marks can only be added while recording.');
    const sec = Math.round(this.elapsed() / 100) / 10;
    this.marks.push(sec);
    this.writeSidecar(this.session.finalPath, null);
    this.emit();
    return { ok: true, value: this.status() };
  }

  async stop(reason?: string): Promise<Reply<RecStatus>> {
    if (!this.session || this.state === 'idle' || this.state === 'error') return { ok: true, value: this.status() };
    if (this.state === 'finishing') {
      await new Promise<void>((resolve) => this.stopWaiters.push(resolve));
      return { ok: true, value: this.status() };
    }
    const s = this.session;
    this.closeSegment();
    this.state = 'finishing';
    this.message = reason ?? 'Saving the recording…';
    this.emit();
    this.clearTimers();
    this.clearRestart();
    await this.stopPart();
    s.stopUnsub?.();
    s.stopUnsub = null;
    s.layoutUnsub?.();
    s.layoutUnsub = null;
    this.d.feed.release('recorder');
    const elapsed = this.elapsed();
    const result = await this.finalize(s.parts, s.partsDir, s.finalPath, s.opts.mode, elapsed / 1000);
    this.lastElapsed = elapsed;
    if (result.ok) {
      this.lastFile = basename(s.finalPath);
      this.message = reason ? `${reason} Saved as ${this.lastFile}.` : `Saved: ${this.lastFile}`;
      this.state = 'idle';
    } else {
      this.lastFile = null;
      this.message = result.error === 'nothing was recorded'
        ? 'Nothing was recorded: no picture or sound reached the recorder.'
        : `The recording could not be joined (${result.error}). The pieces are safe in ${s.partsDir}.`;
      this.state = 'idle';
    }
    this.d.log(`recorder: stopped (${result.ok ? 'saved' : 'kept as parts'})`);
    this.session = null;
    this.accMs = elapsed;
    this.emit();
    const waiters = this.stopWaiters.splice(0);
    waiters.forEach((w) => w());
    return { ok: true, value: this.status() };
  }

  /** Joins parts left by a crash or power cut. Returns the files made. Safe to call at every start-up. */
  async recoverOrphans(): Promise<string[]> {
    const folder = this.d.folder();
    const made: string[] = [];
    let names: string[];
    try {
      names = readdirSync(folder);
    } catch {
      return made;
    }
    for (const name of names) {
      if (!name.startsWith(PART_DIR_PREFIX)) continue;
      const dir = join(folder, name);
      if (this.session && this.session.partsDir === dir) continue;
      let files: string[];
      try {
        if (!statSync(dir).isDirectory()) continue;
        files = readdirSync(dir).filter((f) => /^part-\d+\.(mkv|mka)$/.test(f)).sort();
      } catch {
        continue;
      }
      const parts = files.map((f) => join(dir, f));
      const audio = parts.length > 0 && parts[0].endsWith('.mka');
      if (parts.length === 0) {
        rmSync(dir, { recursive: true, force: true });
        continue;
      }
      const ext = audio ? '.m4a' : '.mp4';
      const base = `${name.slice(PART_DIR_PREFIX.length)}-recovered`;
      const out = join(folder, uniqueName(folder, base, ext));
      const r = await this.finalize(parts, dir, out, audio ? 'audio' : 'video', null, true);
      if (r.ok) {
        made.push(out);
        this.d.log(`recorder: recovered ${basename(out)} from ${parts.length} part(s)`);
      } else this.d.log(`recorder: could not recover ${name}: ${r.error}`);
    }
    return made;
  }

  async list(): Promise<Reply<RecordingInfo[]>> {
    const folder = this.d.folder();
    let names: string[];
    try {
      mkdirSync(folder, { recursive: true });
      names = readdirSync(folder);
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message.slice(0, 160) : 'The recordings folder cannot be read.' };
    }
    const items: RecordingInfo[] = [];
    for (const name of names) {
      const ext = extname(name).toLowerCase();
      if (!['.mp4', '.m4a', '.mkv', '.mp3', '.ts'].includes(ext)) continue;
      const path = join(folder, name);
      let st;
      try {
        st = statSync(path);
      } catch {
        continue;
      }
      if (!st.isFile() || st.size < 1024) continue;
      if (this.session && this.session.finalPath === path) continue;
      const side = this.readSidecar(path);
      items.push({
        name,
        path,
        kind: ext === '.m4a' || ext === '.mp3' ? 'audio' : 'video',
        sizeBytes: st.size,
        modifiedMs: st.mtimeMs,
        durationSec: side?.durationSec ?? this.durationCache.get(`${path}|${st.size}|${st.mtimeMs}`) ?? null,
        marks: side?.marks ?? [],
        recovered: side?.recovered === true || /-recovered\./.test(name) ? true : undefined,
      });
    }
    items.sort((a, b) => b.modifiedMs - a.modifiedMs);
    const top = items.slice(0, 200);
    // Read the length of a few files that have no notes next to them (cached, so it happens once).
    let budget = 6;
    for (const it of top) {
      if (it.durationSec !== null || budget <= 0 || !this.d.ffmpegPath) continue;
      budget--;
      const key = `${it.path}|${it.sizeBytes}|${it.modifiedMs}`;
      const dur = await this.probeDuration(it.path);
      this.durationCache.set(key, dur);
      it.durationSec = dur;
    }
    return { ok: true, value: top };
  }

  async dispose(): Promise<void> {
    if (this.isActive()) await this.stop('The app was closed.');
    this.clearTimers();
    this.clearRestart();
  }

  // ---------------------------------------------------------------- internals

  private now(): number {
    return (this.d.now ?? Date.now)();
  }

  private fail(message: string): Reply<RecStatus> {
    this.message = message;
    this.emit();
    return { ok: false, error: message };
  }

  private elapsed(): number {
    if (this.state === 'idle' && !this.session) return this.lastElapsed || this.accMs;
    return this.accMs + (this.segStart !== null ? this.now() - this.segStart : 0);
  }

  private closeSegment(): void {
    if (this.segStart !== null) {
      this.accMs += this.now() - this.segStart;
      this.segStart = null;
    }
  }

  private readFree(path: string): number | null {
    try {
      if (this.d.freeBytes) return this.d.freeBytes(path);
      const fs = statfsSync(path);
      return Number(fs.bavail) * Number(fs.bsize);
    } catch {
      return null;
    }
  }

  private holdFeed(): void {
    const s = this.session;
    if (!s) return;
    // Sound-only, or the picture comes from the projector window: the feeder only has to carry the sound.
    this.d.feed.hold('recorder', { audioOnly: s.opts.mode === 'audio' || s.opts.source === 'projector' });
  }

  private emit(): void {
    try {
      this.d.onStatus(this.status());
    } catch {
      // A broken listener must not affect the recording.
    }
  }

  private startTimers(): void {
    const t = this.d.timing ?? {};
    this.clearTimers();
    this.tick = setInterval(() => this.emit(), t.tickMs ?? 1000);
    this.diskTimer = setInterval(() => this.checkDisk(), t.diskMs ?? 10_000);
    this.watchdog = setInterval(() => this.checkStall(), Math.min(2000, t.stallMs ?? 2000));
    (this.tick as { unref?: () => void }).unref?.();
    (this.diskTimer as { unref?: () => void }).unref?.();
    (this.watchdog as { unref?: () => void }).unref?.();
  }

  private clearTimers(): void {
    if (this.tick) clearInterval(this.tick);
    if (this.diskTimer) clearInterval(this.diskTimer);
    if (this.watchdog) clearInterval(this.watchdog);
    this.tick = this.diskTimer = this.watchdog = null;
  }

  private clearRestart(): void {
    if (this.restartTimer) clearTimeout(this.restartTimer);
    this.restartTimer = null;
  }

  private checkDisk(): void {
    if (!this.session || (this.state !== 'recording' && this.state !== 'starting' && this.state !== 'paused')) return;
    const free = this.readFree(this.d.folder());
    this.freeBytes = free;
    const v = diskVerdict(free);
    if (v.lowDisk && !this.lowDisk) this.message = `The disk is almost full (${gbText(free ?? 0)} left). Free some space.`;
    this.lowDisk = v.lowDisk;
    if (v.stop && this.state !== 'paused') {
      this.d.log('recorder: disk almost full, stopping');
      void this.stop('Stopped: the disk is almost full.');
      return;
    }
    this.emit();
  }

  private checkStall(): void {
    const p = this.part;
    if (!p || p.closed || p.stopping || (this.state !== 'recording' && this.state !== 'starting')) return;
    const stallMs = this.d.timing?.stallMs ?? 15_000;
    const last = Math.max(p.startedAt, p.lastProgressAt);
    if (this.now() - last > stallMs) {
      this.d.log('recorder: no progress, restarting the part');
      this.message = 'No picture or sound arrived for a while: restarting the recording.';
      try {
        p.proc.kill('SIGKILL');
      } catch {
        // Already gone.
      }
    }
  }

  private launchPart(): void {
    const s = this.session;
    if (!s || !this.d.ffmpegPath) return;
    const n = s.parts.length + 1;
    const ext = s.opts.mode === 'video' ? 'mkv' : 'mka';
    const path = join(s.partsDir, `part-${pad(n, 3)}.${ext}`);
    const args = buildRecordArgs({ mode: s.opts.mode, source: s.opts.source, quality: s.opts.quality, partPath: path, feedInputArgs: this.d.feed.recorderInputArgs(), frame: this.d.frame });
    let proc: RecProc;
    try {
      proc = (this.d.spawn ?? realSpawn)(this.d.ffmpegPath, args);
    } catch (error) {
      this.failStart(error instanceof Error ? error.message : 'could not start ffmpeg');
      return;
    }
    s.parts.push(path);
    const part: Part = { proc, path, gotProgress: false, stopping: false, startedAt: this.now(), lastProgressAt: 0, stderr: '', writer: null, closed: false };
    this.part = part;
    if (proc.pid !== undefined) {
      try {
        this.d.lowerPriority?.(proc.pid);
      } catch {
        // Not fatal.
      }
    }
    proc.stdin?.on('error', () => undefined);
    if (s.opts.mode === 'video' && s.opts.source === 'projector') {
      let canWrite = true;
      const fps = Math.max(1, this.d.frame.fps);
      part.writer = setInterval(() => {
        const stdin = proc.stdin;
        if (!stdin || !stdin.writable || !canWrite || this.projFrame.length === 0) return;
        canWrite = stdin.write(this.projFrame);
        if (!canWrite) stdin.once?.('drain', () => (canWrite = true));
      }, Math.round(1000 / fps));
      (part.writer as { unref?: () => void }).unref?.();
    }
    let buf = '';
    proc.stdout?.on('data', (chunk) => {
      buf = (buf + chunk.toString()).slice(-2000);
      const times = [...buf.matchAll(/out_time_us=(\d+)/g)];
      const last = times[times.length - 1];
      if (!last || Number(last[1]) <= 0) return;
      part.lastProgressAt = this.now();
      if (!part.gotProgress) {
        part.gotProgress = true;
        if (this.part === part && this.state === 'starting') {
          this.state = 'recording';
          // The part has been collecting since it was launched (probing the input takes a moment): count from there, so the clock matches the file.
          this.segStart = part.startedAt;
          if (this.message && /restart|Paused/.test(this.message)) this.message = null;
          this.emit();
        }
      }
    });
    proc.stderr?.on('data', (chunk) => {
      part.stderr = (part.stderr + chunk.toString()).slice(-1500);
    });
    let closed = false;
    const onClose = (code: number | null): void => {
      if (closed) return;
      closed = true;
      this.onPartExit(part, code);
    };
    proc.on('error', (error) => {
      part.stderr += error.message;
      if (proc.pid === undefined) onClose(null);
    });
    proc.on('close', onClose);
  }

  private lastLine(text: string): string {
    return (text.trim().split(/\r?\n/).filter((l) => l.trim()).pop() ?? '').slice(0, 160);
  }

  private failStart(reason: string): void {
    const s = this.session;
    this.clearTimers();
    this.clearRestart();
    this.closeSegment();
    s?.stopUnsub?.();
    s?.layoutUnsub?.();
    this.d.feed.release('recorder');
    if (s) {
      try {
        rmSync(s.partsDir, { recursive: true, force: true });
      } catch {
        // Nothing more to do.
      }
    }
    this.session = null;
    this.part = null;
    this.state = 'error';
    this.message = `The recording could not start: ${reason || 'ffmpeg stopped'}`;
    this.d.log(`recorder: could not start (${reason.slice(0, 120)})`);
    this.emit();
    const waiters = this.stopWaiters.splice(0);
    waiters.forEach((w) => w());
  }

  private onPartExit(part: Part, code: number | null): void {
    part.closed = true;
    if (part.writer) clearInterval(part.writer);
    part.writer = null;
    if (this.part === part) this.part = null;
    if (part.stopping) {
      part.proc.stdout = null;
      return;
    }
    const s = this.session;
    if (!s || (this.state !== 'starting' && this.state !== 'recording')) return;
    this.closeSegment();
    if (!part.gotProgress && s.parts.length === 1) {
      this.failStart(this.lastLine(part.stderr) || `code ${code}`);
      return;
    }
    s.restarts++;
    if (s.restarts > 20) {
      this.d.log('recorder: too many restarts, stopping');
      void this.stop('Stopped: the recording kept failing.');
      return;
    }
    const base = this.d.timing?.restartBaseMs ?? 1000;
    const delay = Math.min(10_000, base * 2 ** Math.min(s.restarts - 1, 4));
    this.d.log(`recorder: part ended unexpectedly (code ${code}${part.stderr ? `, ${this.lastLine(part.stderr)}` : ''}), new part in ${delay} ms`);
    this.message = 'The recording was interrupted and is restarting.';
    this.state = 'starting';
    this.emit();
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      if (this.state === 'starting' && this.session === s) this.launchPart();
    }, delay);
  }

  /** The feeder changed layout: close this part and open a new one (the parts are joined at the end). */
  private async rotatePart(): Promise<void> {
    const s = this.session;
    if (!s || this.op || (this.state !== 'recording' && this.state !== 'starting')) return;
    this.d.log('recorder: the feeder changed layout, opening a new part');
    this.op = true;
    try {
      this.clearRestart();
      await this.stopPart();
      if (this.session === s && (this.state === 'recording' || this.state === 'starting')) this.launchPart();
    } finally {
      this.op = false;
    }
  }

  /** Asks the running part to finish and waits for it (kills it after a short grace time). */
  private stopPart(): Promise<void> {
    const part = this.part;
    if (!part || part.closed) return Promise.resolve();
    part.stopping = true;
    const grace = this.d.timing?.stopGraceMs ?? 6000;
    return new Promise<void>((resolve) => {
      let done = false;
      const finish = (): void => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve();
      };
      part.proc.on('close', finish);
      const stdin = part.proc.stdin;
      const projector = this.session?.opts.mode === 'video' && this.session.opts.source === 'projector';
      try {
        if (part.writer) clearInterval(part.writer);
        part.writer = null;
        if (stdin?.writable) {
          if (projector) stdin.end(); // the picture pipe ends; -shortest ends the part
          else stdin.write('q');
        }
      } catch {
        // Already closed.
      }
      const timer = setTimeout(() => {
        try {
          part.proc.kill('SIGKILL');
        } catch {
          // Already gone.
        }
        setTimeout(finish, 1500);
      }, grace);
      if (part.closed) finish();
    }).finally(() => {
      if (this.part === part) this.part = null;
    });
  }

  private runFfmpeg(args: string[]): Promise<{ code: number | null; stderr: string }> {
    return new Promise((resolve) => {
      let stderr = '';
      let proc: RecProc;
      try {
        proc = (this.d.spawn ?? realSpawn)(this.d.ffmpegPath ?? 'ffmpeg', args);
      } catch (error) {
        resolve({ code: null, stderr: error instanceof Error ? error.message : 'could not start ffmpeg' });
        return;
      }
      if (proc.pid !== undefined) {
        try {
          this.d.lowerPriority?.(proc.pid);
        } catch {
          // Not fatal.
        }
      }
      proc.stdout?.on('data', () => undefined);
      proc.stderr?.on('data', (c) => {
        stderr = (stderr + c.toString()).slice(-1500);
      });
      let done = false;
      const end = (code: number | null): void => {
        if (done) return;
        done = true;
        resolve({ code, stderr });
      };
      proc.on('error', (e) => {
        stderr += e.message;
        end(null);
      });
      proc.on('close', end);
    });
  }

  private async probeDuration(path: string): Promise<number | null> {
    const r = await this.runFfmpeg(['-hide_banner', '-i', path]);
    return parseProbe(r.stderr).durationSec;
  }

  private async finalize(parts: string[], partsDir: string, output: string, mode: RecMode, elapsedSec: number | null, recovered = false): Promise<{ ok: true } | { ok: false; error: string }> {
    // A part counts when it is big, or when ffmpeg can read some length from it. Silent sound is only a few KB, so size alone is not enough.
    const usable: string[] = [];
    for (const p of parts) {
      let size = 0;
      try {
        size = statSync(p).size;
      } catch {
        continue;
      }
      if (size <= 0) continue;
      if (size > 20_000 || ((await this.probeDuration(p)) ?? 0) > 0.3) usable.push(p);
    }
    if (usable.length === 0) {
      try {
        rmSync(partsDir, { recursive: true, force: true });
      } catch {
        // Nothing more to do.
      }
      return { ok: false, error: 'nothing was recorded' };
    }
    let listFile: string | null = null;
    if (usable.length > 1) {
      listFile = join(partsDir, 'parts.txt');
      writeFileSync(listFile, concatList(usable), 'utf8');
    }
    const tmpOut = `${output}.partial${extname(output)}`;
    const r = await this.runFfmpeg(buildFinalizeArgs(usable, listFile, tmpOut, mode));
    if (r.code !== 0 || !existsSync(tmpOut)) {
      try {
        rmSync(tmpOut, { force: true });
      } catch {
        // Nothing more to do.
      }
      return { ok: false, error: this.lastLine(r.stderr) || `code ${r.code}` };
    }
    renameSync(tmpOut, output);
    const dur = await this.probeDuration(output);
    this.writeSidecar(output, dur ?? elapsedSec, recovered);
    try {
      rmSync(partsDir, { recursive: true, force: true });
    } catch {
      this.d.log('recorder: could not remove the part folder');
    }
    return { ok: true };
  }

  private writeSidecar(finalPath: string, durationSec: number | null, recovered = false): void {
    const side = `${finalPath}.json`;
    let prev: { durationSec?: number | null } | null = null;
    try {
      prev = JSON.parse(readFileSync(side, 'utf8')) as { durationSec?: number | null };
    } catch {
      prev = null;
    }
    const body = {
      version: 1,
      durationSec: durationSec ?? prev?.durationSec ?? null,
      marks: this.marks,
      mode: this.session?.opts.mode,
      source: this.session?.opts.source,
      quality: this.session?.opts.quality,
      recovered: recovered || undefined,
    };
    try {
      writeFileAtomic(side, JSON.stringify(body));
    } catch {
      this.d.log('recorder: could not write the notes file');
    }
  }

  private readSidecar(path: string): { durationSec: number | null; marks: number[]; recovered?: boolean } | null {
    try {
      const raw = JSON.parse(readFileSync(`${path}.json`, 'utf8')) as Record<string, unknown>;
      const marks = Array.isArray(raw.marks) ? raw.marks.filter((m): m is number => typeof m === 'number' && Number.isFinite(m) && m >= 0).slice(0, 200) : [];
      return { durationSec: typeof raw.durationSec === 'number' && Number.isFinite(raw.durationSec) ? raw.durationSec : null, marks, recovered: raw.recovered === true };
    } catch {
      return null;
    }
  }
}
