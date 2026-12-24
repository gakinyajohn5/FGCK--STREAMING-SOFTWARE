/**
 * NDI for the main process (AI 2).
 *
 * The binding (`@stagetimerio/grandiose`, an N-API addon) is an OPTIONAL dependency. It is loaded only
 * when NDI is first used, through a require with a variable name, so:
 *  - `npm install` / `npm run build` never depend on it (if it fails to build, the studio simply has no NDI);
 *  - the app starts normally when it is missing or when the NDI runtime cannot load;
 *  - every NDI call then answers { ok:false, reason:'NDI needs the NDI runtime installed' } and nothing else breaks.
 *
 * No Electron imports here: app/main/mediaIpc.test.ts drives all of this with a fake binding.
 */
import { CH, type NdiFrame, type NdiOutputState, type NdiReply, type NdiSource, type NdiStatus } from '../shared/ipc';

export const NDI_MISSING = 'NDI needs the NDI runtime installed';
const MODULE_NAME = '@stagetimerio/grandiose';

// ---------------------------------------------------------------------------------- binding shape

export interface NdiSourceLike {
  name: string;
  urlAddress?: string;
}
export interface NdiFinderLike {
  wait(timeoutMs?: number): Promise<boolean>;
  sources(): NdiSourceLike[];
  destroy(): Promise<void>;
}
export interface NdiVideoFrameLike {
  xres: number;
  yres: number;
  lineStrideBytes: number;
  fourCC: number;
  data: Uint8Array;
}
export interface NdiReceiverLike {
  video(timeoutMs?: number): Promise<NdiVideoFrameLike>;
}
export interface NdiSendFrameLike {
  xres: number;
  yres: number;
  frameRateN: number;
  frameRateD: number;
  fourCC: number;
  pictureAspectRatio: number;
  frameFormatType: number;
  lineStrideBytes: number;
  data: Uint8Array;
}
export interface NdiSenderLike {
  video(frame: NdiSendFrameLike): Promise<void>;
  connections(): number;
  destroy(): Promise<void>;
}
export interface NdiLib {
  find(options?: { showLocalSources?: boolean }): Promise<NdiFinderLike>;
  receive(options: { source: NdiSourceLike; colorFormat?: number; bandwidth?: number; allowVideoFields?: boolean; name?: string }): Promise<NdiReceiverLike>;
  send(options: { name: string; clockVideo?: boolean; clockAudio?: boolean }): Promise<NdiSenderLike>;
  COLOR_FORMAT_BGRX_BGRA: number;
  BANDWIDTH_HIGHEST: number;
  FOURCC_BGRA: number;
  FOURCC_BGRX: number;
  FORMAT_TYPE_PROGRESSIVE: number;
}

export type NdiLoad = { ok: true; lib: NdiLib } | { ok: false; reason: string; detail?: string };
export type NdiLoader = () => NdiLoad;

/** Loads the binding on first use. Never throws. */
export const loadNdiBinding: NdiLoader = () => {
  try {
    const name = MODULE_NAME; // a variable, so the bundler leaves this require alone
    const lib = require(name) as Partial<NdiLib> | null;
    if (!lib || typeof lib.find !== 'function' || typeof lib.receive !== 'function' || typeof lib.send !== 'function') {
      return { ok: false, reason: NDI_MISSING, detail: 'the NDI module is not the expected one' };
    }
    return { ok: true, lib: lib as NdiLib };
  } catch (error) {
    return { ok: false, reason: NDI_MISSING, detail: error instanceof Error ? error.message.split('\n')[0] : 'could not load' };
  }
};

/** Remembers a successful load for good and a failed one for 10 seconds (so repeated clicks do not hammer the disk). */
export function cachedLoader(loader: NdiLoader, now: () => number = Date.now, log: (message: string) => void = () => undefined): NdiLoader {
  let good: NdiLoad | null = null;
  let bad: { at: number; value: NdiLoad } | null = null;
  return () => {
    if (good) return good;
    if (bad && now() - bad.at < 10_000) return bad.value;
    const value = loader();
    if (value.ok) good = value;
    else {
      bad = { at: now(), value };
      log(`NDI is not available: ${value.detail ?? value.reason}`);
    }
    return value;
  };
}

// ---------------------------------------------------------------------------------- picture conversion

const MAX_SIDE = 8192;

/**
 * NDI gives BGRA/BGRX with a row stride. The windows want plain RGBA rows (ImageData). Pictures wider than
 * maxWidth are shrunk by whole-pixel skipping (1920 -> 960), which keeps the cost small enough for 30 frames a second.
 * Returns null for a frame that does not make sense (never throws, never reads outside the buffer).
 */
export function convertFrame(
  frame: NdiVideoFrameLike,
  bgrxFourCC: number,
  maxWidth = 1280,
): { width: number; height: number; data: Uint8Array } | null {
  const w = frame?.xres;
  const h = frame?.yres;
  if (!Number.isInteger(w) || !Number.isInteger(h) || w < 2 || h < 2 || w > MAX_SIDE || h > MAX_SIDE) return null;
  const stride = frame.lineStrideBytes > 0 ? frame.lineStrideBytes : w * 4;
  const src = frame.data;
  if (!src || stride < w * 4 || src.length < stride * (h - 1) + w * 4) return null;
  const f = Math.max(1, Math.ceil(w / maxWidth));
  const ow = Math.floor(w / f);
  const oh = Math.floor(h / f);
  const out = new Uint8Array(ow * oh * 4);
  const opaque = frame.fourCC === bgrxFourCC;
  let o = 0;
  for (let y = 0; y < oh; y++) {
    let i = y * f * stride;
    for (let x = 0; x < ow; x++) {
      out[o] = src[i + 2];
      out[o + 1] = src[i + 1];
      out[o + 2] = src[i];
      out[o + 3] = opaque ? 255 : src[i + 3];
      o += 4;
      i += f * 4;
    }
  }
  return { width: ow, height: oh, data: out };
}

// ---------------------------------------------------------------------------------- receiving

export interface NdiHubDeps {
  loader: NdiLoader;
  /** Sends one message to one window (by webContents id). Destroyed windows are the caller's business. */
  send(windowId: number, channel: string, payload: unknown): void;
  log(message: string): void;
  /** Our own NDI output name, so the studio does not list (and loop on) itself. */
  ownName?: () => string | null;
  maxFps?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

interface Watch {
  name: string;
  source: NdiSourceLike;
  windows: Set<number>;
  stopped: boolean;
  live: boolean;
  state: NdiStatus['state'];
  seq: number;
  lastSent: number;
}

const MAX_WATCHED = 4; // sources received at the same time (each costs CPU and network)

export class NdiHub {
  private finder: NdiFinderLike | null = null;
  private firstFind = true;
  private queue: Promise<unknown> = Promise.resolve();
  private readonly known = new Map<string, NdiSourceLike>();
  private readonly watches = new Map<string, Watch>();
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private disposed = false;

  constructor(private readonly deps: NdiHubDeps) {
    this.now = deps.now ?? Date.now;
    this.sleep = deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  /** Whole calls one after another: the finder is shared and must not be created twice. */
  private serial<T>(job: () => Promise<T>): Promise<T> {
    const run = this.queue.then(job, job);
    this.queue = run.catch(() => undefined);
    return run;
  }

  listSources(): Promise<NdiReply<NdiSource[]>> {
    return this.serial(async () => {
      const loaded = this.deps.loader();
      if (!loaded.ok) return { ok: false as const, reason: loaded.reason };
      try {
        if (!this.finder) this.finder = await loaded.lib.find({ showLocalSources: true });
        await this.finder.wait(this.firstFind ? 1500 : 400); // first look needs a moment for the network to answer
        this.firstFind = false;
        const own = this.deps.ownName?.() ?? null;
        const found = this.finder.sources().filter((s) => s && typeof s.name === 'string' && s.name.length > 0 && s.name.length <= 300);
        this.known.clear();
        const seen = new Set<string>();
        const value: NdiSource[] = [];
        for (const s of found) {
          if (seen.has(s.name) || (own && s.name.endsWith(`(${own})`))) continue;
          seen.add(s.name);
          this.known.set(s.name, s);
          value.push({ name: s.name });
        }
        value.sort((a, b) => a.name.localeCompare(b.name));
        return { ok: true as const, value };
      } catch (error) {
        this.deps.log(`NDI: could not look for sources: ${error instanceof Error ? error.message : 'unknown error'}`);
        const broken = this.finder;
        this.finder = null;
        void broken?.destroy().catch(() => undefined);
        return { ok: false as const, reason: 'The NDI search did not work. Try again.' };
      }
    });
  }

  async watch(windowId: number, name: unknown): Promise<NdiReply<null>> {
    if (typeof name !== 'string' || name.length === 0 || name.length > 300) return { ok: false, reason: 'Choose an NDI source first' };
    const loaded = this.deps.loader();
    if (!loaded.ok) return { ok: false, reason: loaded.reason };
    let w = this.watches.get(name);
    if (!w) {
      if (this.watches.size >= MAX_WATCHED) return { ok: false, reason: 'Too many NDI sources are open at once' };
      // Only sources that were seen on the network may be opened: a window can never point us at any address.
      let source = this.known.get(name);
      if (!source) {
        await this.listSources();
        source = this.known.get(name);
      }
      if (!source) return { ok: false, reason: 'That NDI source is not on the network right now' };
      w = this.watches.get(name); // another window may have started it while we looked
      if (!w) {
        w = { name, source, windows: new Set([windowId]), stopped: false, live: false, state: 'connecting', seq: 0, lastSent: 0 };
        this.watches.set(name, w);
        void this.run(w, loaded.lib); // the window is already in the set, so it hears "connecting" too
        return { ok: true, value: null };
      }
    }
    w.windows.add(windowId);
    // A window that joins a running source hears where it stands right now.
    this.deps.send(windowId, CH.ndiStatus, (w.state === 'lost' ? { name, state: 'lost', message: 'The NDI source stopped or went away' } : { name, state: w.state }) satisfies NdiStatus);
    return { ok: true, value: null };
  }

  unwatch(windowId: number, name: unknown): void {
    if (typeof name !== 'string') return;
    const w = this.watches.get(name);
    if (!w) return;
    w.windows.delete(windowId);
    if (w.windows.size === 0) {
      w.stopped = true;
      this.watches.delete(name);
    }
  }

  /** A window closed: forget everything it was watching. */
  dropWindow(windowId: number): void {
    for (const name of [...this.watches.keys()]) this.unwatch(windowId, name);
  }

  watching(): string[] {
    return [...this.watches.keys()];
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    for (const w of this.watches.values()) w.stopped = true;
    this.watches.clear();
    const finder = this.finder;
    this.finder = null;
    await finder?.destroy().catch(() => undefined);
  }

  private tell(w: Watch, state: NdiStatus['state'], message?: string): void {
    w.state = state;
    const status: NdiStatus = message ? { name: w.name, state, message } : { name: w.name, state };
    w.windows.forEach((id) => this.deps.send(id, CH.ndiStatus, status));
  }

  private async run(w: Watch, lib: NdiLib): Promise<void> {
    const minGap = 1000 / Math.max(1, Math.min(30, this.deps.maxFps ?? 30));
    let receiver: NdiReceiverLike | null = null;
    let backoff = 1000;
    let quiet = 0;
    while (!w.stopped && !this.disposed) {
      try {
        if (!receiver) {
          this.tell(w, 'connecting');
          receiver = await lib.receive({
            source: w.source,
            colorFormat: lib.COLOR_FORMAT_BGRX_BGRA, // always 4 bytes per pixel: no YUV maths here
            bandwidth: lib.BANDWIDTH_HIGHEST,
            allowVideoFields: false,
            name: 'Studio preview',
          });
        }
        const frame = await receiver.video(2000);
        if (w.stopped) break;
        quiet = 0;
        backoff = 1000;
        const t = this.now();
        if (t - w.lastSent < minGap) continue; // too early: drop it, never queue
        const picture = convertFrame(frame, lib.FOURCC_BGRX);
        if (!picture) {
          await this.sleep(10);
          continue;
        }
        w.lastSent = t;
        if (!w.live) {
          w.live = true;
          this.tell(w, 'live');
        }
        const message: NdiFrame = { name: w.name, width: picture.width, height: picture.height, data: picture.data, seq: ++w.seq };
        w.windows.forEach((id) => this.deps.send(id, CH.ndiFrame, message));
      } catch (error) {
        if (w.stopped) break;
        const text = error instanceof Error ? error.message : String(error);
        if (/time/i.test(text) && receiver) {
          // No picture for 2 seconds: the sender may be paused. Say so after three in a row.
          if (++quiet >= 3 && w.live) {
            w.live = false;
            this.tell(w, 'lost', 'No picture from this NDI source');
          }
          await this.sleep(0);
          continue;
        }
        this.deps.log(`NDI: ${w.name}: ${text.slice(0, 120)}`);
        receiver = null;
        if (w.live || quiet === 0) this.tell(w, 'lost', 'The NDI source stopped or went away');
        w.live = false;
        quiet = 1;
        await this.sleep(backoff);
        backoff = Math.min(backoff * 2, 5000);
      }
    }
  }
}

// ---------------------------------------------------------------------------------- sending (optional)

/** Offers the stream picture on the network as an NDI source. Off until switched on. Frames are dropped, never queued. */
export class NdiOutput {
  private sender: NdiSenderLike | null = null;
  private busy = false;
  private failures = 0;
  private reason: string | undefined;
  private changing: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly loader: NdiLoader,
    private readonly displayName: string,
    private readonly log: (message: string) => void,
    private readonly fps = 25,
  ) {}

  /** The name that NDI adds the computer name to, e.g. "STUDIO-PC (<name>)" */
  name(): string {
    return this.displayName;
  }

  isOn(): boolean {
    return this.sender !== null;
  }

  state(): NdiOutputState {
    const loaded = this.loader();
    let connections = 0;
    try {
      connections = this.sender ? this.sender.connections() : 0;
    } catch {
      connections = 0;
    }
    const base = { available: loaded.ok, on: this.sender !== null, name: this.displayName, connections };
    const reason = this.sender ? undefined : this.reason ?? (loaded.ok ? undefined : loaded.reason);
    return reason ? { ...base, reason } : base;
  }

  setOn(on: boolean): Promise<NdiOutputState> {
    const job = async (): Promise<NdiOutputState> => {
      if (on === this.isOn()) return this.state();
      if (!on) {
        await this.close();
        this.reason = undefined;
        return this.state();
      }
      const loaded = this.loader();
      if (!loaded.ok) {
        this.reason = loaded.reason;
        return this.state();
      }
      try {
        this.sender = await loaded.lib.send({ name: this.displayName, clockVideo: false, clockAudio: false });
        this.failures = 0;
        this.reason = undefined;
        this.log('NDI output is on');
      } catch (error) {
        this.sender = null;
        this.reason = 'NDI output could not start';
        this.log(`NDI output could not start: ${error instanceof Error ? error.message : 'unknown error'}`);
      }
      return this.state();
    };
    const run = this.changing.then(job, job);
    this.changing = run.catch(() => undefined);
    return run;
  }

  /** One finished picture, BGRA, width x height x 4 bytes. Safe to call 25 times a second; never throws. */
  push(bitmap: Uint8Array, width: number, height: number): void {
    const sender = this.sender;
    if (!sender || this.busy || bitmap.length < width * height * 4) return;
    const loaded = this.loader();
    if (!loaded.ok) return;
    this.busy = true;
    const data: Uint8Array = Buffer.isBuffer(bitmap) ? bitmap : Buffer.from(bitmap.buffer, bitmap.byteOffset, bitmap.byteLength);
    let pending: Promise<void>;
    try {
      pending = sender.video({
        xres: width,
        yres: height,
        frameRateN: this.fps * 1000,
        frameRateD: 1000,
        fourCC: loaded.lib.FOURCC_BGRA,
        pictureAspectRatio: width / height,
        frameFormatType: loaded.lib.FORMAT_TYPE_PROGRESSIVE,
        lineStrideBytes: width * 4,
        data,
      });
    } catch (error) {
      pending = Promise.reject(error);
    }
    pending.then(
      () => {
        this.failures = 0;
        this.busy = false;
      },
      (error: unknown) => {
        this.busy = false;
        this.log(`NDI output frame failed: ${error instanceof Error ? error.message : 'unknown error'}`);
        if (++this.failures >= 5) {
          this.reason = 'NDI output stopped after repeated errors';
          void this.close();
        }
      },
    );
  }

  private async close(): Promise<void> {
    const sender = this.sender;
    this.sender = null;
    this.busy = false;
    await sender?.destroy().catch(() => undefined);
  }

  async dispose(): Promise<void> {
    await this.changing.catch(() => undefined);
    await this.close();
  }
}
