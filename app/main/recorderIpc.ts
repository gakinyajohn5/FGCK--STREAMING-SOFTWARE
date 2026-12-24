/**
 * IPC handlers for recording, export, the media folder and "Edit in..." (AI B).
 *
 * installRecorder() builds the Recorder, the ExportManager and the MediaWatcher from the real Electron pieces that index.ts
 * hands over (tests hand over mocks) and registers the handlers. Rules:
 *  - Operator window only. Anything else gets "Not allowed".
 *  - The window never gives a program path, an output path or an ffmpeg argument. Folders and programs can only be set through the
 *    Windows folder / file windows (pickFolder, pickEditorProgram); the window can only forget them.
 *  - Every input file must be a local file that exists, with a media extension. Network shares are refused.
 *  - Exports are written only into <recordings folder>/exports under a new name.
 *  - Nothing here sees or logs the stream key.
 */
import { existsSync, statSync } from 'fs';
import { basename, extname, join, posix, win32 } from 'path';
import { fileURLToPath } from 'url';
import {
  CH, type ClipExport, type ExportRequest, type FolderPurpose, type JoinExport, type PresetExport, type RecOptions, type RecPrefs, type RecPrefsUpdate, type RecQuality, type RecSource, type RecMode,
  type RecStatus, type Reply, type StartingSoonExport, type TrimExport, type WatchedMedia,
} from '../shared/ipc';
import { isLocalPath } from './capture';
import { defaultFontFile, defaultFontsDir, ExportManager, PRESET_INFO, type SpawnLike } from './exporter';
import { isLaunchable, launchEditor, MediaWatcher, watchKind, type LaunchDeps } from './mediaWatch';
import { Recorder, type FeedLike, type RecSpawn } from './recorder';

// ------------------------------------------------------------------------------------------------ prefs

export interface StoredPrefs {
  recordingsDir: string | null;
  mediaDir: string | null;
  editors: { image: string | null; video: string | null };
  defaults: { mode: RecMode; source: RecSource; quality: RecQuality };
}

export const DEFAULT_STORED: StoredPrefs = {
  recordingsDir: null,
  mediaDir: null,
  editors: { image: null, video: null },
  defaults: { mode: 'video', source: 'stream', quality: 'normal' },
};

const isRec = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Reads recorder.json. A folder or program that is gone is dropped here, not later. */
export function sanitizeStored(raw: unknown, platform: NodeJS.Platform = process.platform): StoredPrefs {
  if (!isRec(raw)) return structuredClone(DEFAULT_STORED);
  const dir = (v: unknown): string | null => {
    if (typeof v !== 'string' || !isLocalPath(v)) return null;
    try {
      return statSync(v).isDirectory() ? v : null;
    } catch {
      return null;
    }
  };
  const ed = isRec(raw.editors) ? raw.editors : {};
  const d = isRec(raw.defaults) ? raw.defaults : {};
  return {
    recordingsDir: dir(raw.recordingsDir),
    mediaDir: dir(raw.mediaDir),
    editors: {
      image: isLaunchable(ed.image, platform) ? (ed.image as string) : null,
      video: isLaunchable(ed.video, platform) ? (ed.video as string) : null,
    },
    defaults: {
      mode: d.mode === 'audio' ? 'audio' : 'video',
      source: d.source === 'projector' ? 'projector' : 'stream',
      quality: d.quality === 'low' || d.quality === 'high' ? d.quality : 'normal',
    },
  };
}

// ------------------------------------------------------------------------------------------------ input checks

export const EXPORT_EXTENSIONS: Record<'video' | 'audio' | 'image', string[]> = {
  video: ['mp4', 'webm', 'm4v', 'mov', 'mkv', 'ts'],
  audio: ['mp3', 'wav', 'ogg', 'm4a', 'aac', 'flac', 'mka'],
  image: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp'],
};

export function exportKind(path: string): 'video' | 'audio' | 'image' | null {
  const ext = extname(path).slice(1).toLowerCase();
  for (const k of ['video', 'audio', 'image'] as const) if (EXPORT_EXTENSIONS[k].includes(ext)) return k;
  return null;
}

/** A path or a file:// URL (with or without ?v=...) to a plain local path, or null. */
export function toLocalPath(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 1500) return null;
  let path = raw;
  if (/^file:/i.test(raw)) {
    try {
      const u = new URL(raw);
      u.search = '';
      u.hash = '';
      if (u.host !== '') return null; // file://server/share
      path = fileURLToPath(u);
    } catch {
      return null;
    }
  }
  return isLocalPath(path) ? path : null;
}

type Check<T> = { ok: true; value: T } | { ok: false; error: string };

export function localFile(raw: unknown, kinds: ('video' | 'audio' | 'image')[], what: string): Check<string> {
  const path = toLocalPath(raw);
  if (!path) return { ok: false, error: `${what}: choose a file on this computer.` };
  const kind = exportKind(path);
  if (!kind || !kinds.includes(kind)) return { ok: false, error: `${what}: this kind of file cannot be used here.` };
  try {
    const st = statSync(path);
    if (!st.isFile() || st.size <= 0) return { ok: false, error: `${what}: the file is empty or cannot be found.` };
  } catch {
    return { ok: false, error: `${what}: the file cannot be found.` };
  }
  return { ok: true, value: path };
}

const seconds = (v: unknown, max = 24 * 3600): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= max ? v : null);

export function sanitizeExport(raw: unknown): Check<{ req: ExportRequest; label: string }> {
  if (!isRec(raw)) return { ok: false, error: 'Nothing to export.' };
  switch (raw.kind) {
    case 'preset': {
      const preset = raw.preset;
      if (preset !== 'whatsapp' && preset !== 'youtube' && preset !== 'vertical' && preset !== 'mp3') return { ok: false, error: 'Choose a format.' };
      const input = localFile(raw.input, preset === 'mp3' ? ['video', 'audio'] : ['video'], 'File');
      if (!input.ok) return input;
      const start = raw.start === undefined ? undefined : seconds(raw.start);
      const end = raw.end === undefined ? undefined : seconds(raw.end);
      if (start === null || end === null) return { ok: false, error: 'The start or end time is not valid.' };
      if (start !== undefined && end !== undefined && end <= start) return { ok: false, error: 'The end must be after the start.' };
      const c = isRec(raw.cleanup) ? raw.cleanup : {};
      const v = isRec(raw.vertical) ? raw.vertical : {};
      const req: PresetExport = {
        kind: 'preset', input: input.value, preset, start, end,
        cleanup: { normalize: c.normalize === true, denoise: c.denoise === true, trimSilence: c.trimSilence === true },
        vertical: { mode: v.mode === 'crop' ? 'crop' : 'fit', cropX: typeof v.cropX === 'number' && Number.isFinite(v.cropX) ? Math.max(0, Math.min(1, v.cropX)) : 0.5 },
      };
      return { ok: true, value: { req, label: `${PRESET_INFO[preset].label}: ${basename(input.value).slice(0, 50)}` } };
    }
    case 'trim': {
      const input = localFile(raw.input, ['video', 'audio'], 'File');
      if (!input.ok) return input;
      const start = seconds(raw.start);
      const end = seconds(raw.end);
      if (start === null || end === null || end <= start) return { ok: false, error: 'The end must be after the start.' };
      const req: TrimExport = { kind: 'trim', input: input.value, start, end, accurate: raw.accurate !== false };
      return { ok: true, value: { req, label: `Cut: ${basename(input.value).slice(0, 50)}` } };
    }
    case 'join': {
      if (!Array.isArray(raw.items) || raw.items.length < 2) return { ok: false, error: 'Choose at least two files to join.' };
      if (raw.items.length > 30) return { ok: false, error: 'At most 30 files can be joined at once.' };
      const items: JoinExport['items'] = [];
      for (let i = 0; i < raw.items.length; i++) {
        const it = raw.items[i];
        const f = localFile(isRec(it) ? it.path : null, ['video', 'image'], `File ${i + 1}`);
        if (!f.ok) return f;
        const secs = isRec(it) && typeof it.imageSeconds === 'number' && Number.isFinite(it.imageSeconds) ? Math.max(1, Math.min(60, it.imageSeconds)) : undefined;
        items.push({ path: f.value, imageSeconds: secs });
      }
      return { ok: true, value: { req: { kind: 'join', items }, label: `Join ${items.length} files` } };
    }
    case 'clip': {
      const input = localFile(raw.input, ['video'], 'Recording');
      if (!input.ok) return input;
      const start = seconds(raw.start);
      const end = seconds(raw.end);
      if (start === null || end === null || end <= start) return { ok: false, error: 'The end must be after the start.' };
      if (end - start > 15 * 60) return { ok: false, error: 'A clip can be at most 15 minutes long.' };
      let captionsPath: string | undefined;
      if (raw.captionsPath !== undefined && raw.captionsPath !== null && raw.captionsPath !== '') {
        const p = toLocalPath(raw.captionsPath);
        if (!p || !/\.(srt|txt)$/i.test(p)) return { ok: false, error: 'Captions must be a .srt or .txt file on this computer.' };
        try {
          const st = statSync(p);
          if (!st.isFile() || st.size === 0 || st.size > 2 * 1024 * 1024) return { ok: false, error: 'The captions file is empty or too big.' };
        } catch {
          return { ok: false, error: 'The captions file cannot be found.' };
        }
        captionsPath = p;
      }
      const c = isRec(raw.cleanup) ? raw.cleanup : {};
      const v = isRec(raw.vertical) ? raw.vertical : {};
      const req: ClipExport = {
        kind: 'clip', input: input.value, start, end, format: raw.format === 'vertical' ? 'vertical' : 'horizontal', captionsPath,
        cleanup: { normalize: c.normalize === true, denoise: c.denoise === true },
        vertical: { mode: v.mode === 'crop' ? 'crop' : 'fit', cropX: typeof v.cropX === 'number' && Number.isFinite(v.cropX) ? Math.max(0, Math.min(1, v.cropX)) : 0.5 },
      };
      return { ok: true, value: { req, label: `Clip: ${basename(input.value).slice(0, 50)}` } };
    }
    case 'startingSoon': {
      const minutes = typeof raw.minutes === 'number' && Number.isFinite(raw.minutes) ? Math.round(raw.minutes) : NaN;
      if (!(minutes >= 1 && minutes <= 120)) return { ok: false, error: 'Choose 1 to 120 minutes.' };
      let background: string | undefined;
      if (raw.background) {
        const f = localFile(raw.background, ['video', 'image'], 'Background');
        if (!f.ok) return f;
        background = f.value;
      }
      let music: string | undefined;
      if (raw.music) {
        const f = localFile(raw.music, ['audio'], 'Music');
        if (!f.ok) return f;
        music = f.value;
      }
      const title = typeof raw.title === 'string' ? raw.title.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 80) : undefined;
      const req: StartingSoonExport = { kind: 'startingSoon', minutes, title: title || undefined, background, music };
      return { ok: true, value: { req, label: `Starting soon (${minutes} min)` } };
    }
    default:
      return { ok: false, error: 'This kind of export is not known.' };
  }
}

/** Is `path` inside `root`? Uses the path rules of `platform` (Windows: case-insensitive); no prefix or ".." tricks. */
export function isInside(root: string, path: string, platform: NodeJS.Platform = process.platform): boolean {
  const lib = platform === 'win32' ? win32 : posix;
  const norm = (p: string) => (platform === 'win32' ? lib.resolve(p).toLowerCase() : lib.resolve(p));
  const r = norm(root);
  const p = norm(path);
  return p === r || p.startsWith(r.endsWith(lib.sep) ? r : r + lib.sep);
}

// ------------------------------------------------------------------------------------------------ install

export interface IpcMainLike {
  handle(channel: string, listener: (event: any, ...args: any[]) => unknown): void;
}
interface OpenDialogLike<Win> {
  showOpenDialog(parent: Win, options: { title?: string; properties: string[]; filters?: { name: string; extensions: string[] }[] }): Promise<{ canceled: boolean; filePaths: string[] }>;
  showOpenDialog(options: { title?: string; properties: string[]; filters?: { name: string; extensions: string[] }[] }): Promise<{ canceled: boolean; filePaths: string[] }>;
}

export interface InstallRecorderDeps<Win> {
  ipcMain: IpcMainLike;
  dialog: OpenDialogLike<Win>;
  shell: { showItemInFolder(path: string): void };
  operatorWindow(): Win | null;
  fromOperator(event: unknown): boolean;
  /** Send to the operator window only. */
  send(channel: string, payload: unknown): void;
  ffmpegPath: string | null;
  feed: FeedLike;
  namePrefix: string;
  defaultRecordingsDir: string;
  frame: { width: number; height: number; fps: number };
  legacyRecordingBusy(): boolean;
  /** The stream or the basic recording is live: exports then use fewer threads. */
  streamLive(): boolean;
  subscribeProjector?(onFrame: (bitmap: Buffer) => void): (() => void) | null;
  loadPrefs(): unknown;
  savePrefs(prefs: StoredPrefs): void;
  log(message: string): void;
  lowerPriority?(pid: number): void;
  platform?: NodeJS.Platform;
  /** Test switches. */
  spawn?: RecSpawn;
  exportSpawn?: SpawnLike;
  launch?: LaunchDeps;
  watchDeps?: Partial<ConstructorParameters<typeof MediaWatcher>[0]>;
  recorderTiming?: NonNullable<ConstructorParameters<typeof Recorder>[0]['timing']>;
  freeBytes?(path: string): number | null;
  tempRoot?: string;
}

export interface RecorderController {
  recorder: Recorder;
  exporter: ExportManager;
  watcher: MediaWatcher;
  /** Where the library should look for media (the watched folder, or null). */
  mediaDir(): string | null;
  recordingsDir(): string;
  /** A recording of the new recorder is running (for the "closing now ends the recording" question). */
  isRecording(): boolean;
  /** An export is running. */
  isExporting(): boolean;
  start(): Promise<void>;
  dispose(): Promise<void>;
}

export function installRecorder<Win>(d: InstallRecorderDeps<Win>): RecorderController {
  const platform = d.platform ?? process.platform;
  let prefs = sanitizeStored(d.loadPrefs(), platform);
  const persist = (): void => {
    try {
      d.savePrefs(prefs);
    } catch {
      d.log('recorder: could not save the choices');
    }
  };
  const recordingsDir = (): string => prefs.recordingsDir ?? d.defaultRecordingsDir;
  const exportsDir = (): string => join(recordingsDir(), 'exports');

  const recorder = new Recorder({
    ffmpegPath: d.ffmpegPath, feed: d.feed, folder: recordingsDir, namePrefix: d.namePrefix, frame: d.frame,
    legacyRecordingBusy: d.legacyRecordingBusy, subscribeProjector: d.subscribeProjector,
    onStatus: (s: RecStatus) => d.send(CH.recStatusEvent, s),
    log: d.log, spawn: d.spawn, lowerPriority: d.lowerPriority, freeBytes: d.freeBytes,
    defaults: () => ({ ...prefs.defaults }),
    timing: d.recorderTiming,
  });
  const exporter = new ExportManager({
    ffmpegPath: d.ffmpegPath, exportsDir, busyLive: () => d.streamLive() || recorder.isActive(),
    onProgress: (p) => d.send(CH.exportProgress, p), log: d.log, spawn: d.exportSpawn, lowerPriority: d.lowerPriority,
    tempRoot: d.tempRoot, fontFile: () => defaultFontFile(platform), fontsDir: () => defaultFontsDir(platform),
  });
  const watcher = new MediaWatcher({ emit: (m: WatchedMedia) => d.send(CH.mediaAdded, m), log: d.log, ...d.watchDeps });

  const operatorOnly = <A extends unknown[], R>(channel: string, fn: (event: unknown, ...args: A) => R | Promise<R>): void =>
    d.ipcMain.handle(channel, (event, ...args) => {
      if (!d.fromOperator(event)) throw new Error('Not allowed');
      return fn(event, ...(args as A));
    });

  const view = (): RecPrefs => ({
    recordingsDir: recordingsDir(),
    exportsDir: exportsDir(),
    mediaDir: prefs.mediaDir,
    editors: { ...prefs.editors },
    defaults: { ...prefs.defaults },
  });

  operatorOnly(CH.recStart, async (_e, opts: unknown) => {
    const r = await recorder.start(opts);
    if (r.ok) {
      prefs = { ...prefs, defaults: { mode: r.value.mode, source: r.value.source, quality: r.value.quality } }; // remember the last choice
      persist();
    }
    return r;
  });
  operatorOnly(CH.recStop, () => recorder.stop());
  operatorOnly(CH.recPause, () => recorder.pause());
  operatorOnly(CH.recResume, () => recorder.resume());
  operatorOnly(CH.recMark, () => recorder.mark());
  operatorOnly(CH.recStatus, () => recorder.status());
  operatorOnly(CH.listRecordings, () => recorder.list());

  operatorOnly(CH.exportFile, (_e, raw: unknown): Reply<{ id: string }> => {
    const checked = sanitizeExport(raw);
    if (!checked.ok) return { ok: false, error: checked.error };
    return { ok: true, value: exporter.submit(checked.value.req, checked.value.label) };
  });
  operatorOnly(CH.exportCancel, (_e, id: unknown): boolean => typeof id === 'string' && exporter.cancel(id.slice(0, 80)));

  operatorOnly(CH.pickFolder, async (_e, purposeRaw: unknown): Promise<Reply<string>> => {
    const purpose: FolderPurpose | null = purposeRaw === 'recordings' || purposeRaw === 'media' ? purposeRaw : null;
    if (!purpose) return { ok: false, error: 'Unknown folder choice.' };
    if (purpose === 'recordings' && recorder.isActive()) return { ok: false, error: 'Stop the recording before choosing another folder.' };
    const parent = d.operatorWindow();
    const options = { title: purpose === 'recordings' ? 'Choose the folder for recordings' : 'Choose the media folder to watch', properties: ['openDirectory', 'createDirectory'] };
    let result;
    try {
      result = parent ? await d.dialog.showOpenDialog(parent, options) : await d.dialog.showOpenDialog(options);
    } catch {
      return { ok: false, error: 'The folder window could not be opened.' };
    }
    const chosen = result.canceled ? undefined : result.filePaths[0];
    if (!chosen) return { ok: false, error: 'No folder chosen.' };
    if (!isLocalPath(chosen)) return { ok: false, error: 'Choose a folder on this computer (not a network folder).' };
    try {
      if (!statSync(chosen).isDirectory()) return { ok: false, error: 'That is not a folder.' };
    } catch {
      return { ok: false, error: 'That folder cannot be used.' };
    }
    if (purpose === 'recordings') {
      prefs = { ...prefs, recordingsDir: chosen };
      persist();
      void recorder.recoverOrphans().catch(() => undefined);
    } else {
      const w = watcher.setFolder(chosen);
      if (!w.ok) return { ok: false, error: w.error };
      prefs = { ...prefs, mediaDir: chosen };
      persist();
    }
    return { ok: true, value: chosen };
  });

  operatorOnly(CH.getRecPrefs, (): RecPrefs => view());
  operatorOnly(CH.setRecPrefs, (_e, raw: unknown): RecPrefs => {
    const u: RecPrefsUpdate = isRec(raw) ? (raw as RecPrefsUpdate) : {};
    if (isRec(u.defaults)) {
      const dd = u.defaults;
      prefs = {
        ...prefs,
        defaults: {
          mode: dd.mode === 'audio' ? 'audio' : dd.mode === 'video' ? 'video' : prefs.defaults.mode,
          source: dd.source === 'projector' ? 'projector' : dd.source === 'stream' ? 'stream' : prefs.defaults.source,
          quality: dd.quality === 'low' || dd.quality === 'normal' || dd.quality === 'high' ? dd.quality : prefs.defaults.quality,
        },
      };
    }
    if (isRec(u as Record<string, unknown>) && (raw as Record<string, unknown>).mediaDir === null) {
      watcher.setFolder(null);
      prefs = { ...prefs, mediaDir: null };
    }
    if (isRec(u.editors)) {
      const e = u.editors as Record<string, unknown>;
      prefs = { ...prefs, editors: { image: e.image === null ? null : prefs.editors.image, video: e.video === null ? null : prefs.editors.video } };
    }
    persist();
    return view();
  });

  operatorOnly(CH.pickEditorProgram, async (_e, kindRaw: unknown): Promise<Reply<string>> => {
    if (kindRaw !== 'image' && kindRaw !== 'video') return { ok: false, error: 'Choose for pictures or for videos.' };
    const parent = d.operatorWindow();
    const options = {
      title: kindRaw === 'image' ? 'Choose the program for pictures (for example Krita or Inkscape)' : 'Choose the program for videos (for example Kdenlive)',
      properties: ['openFile'],
      filters: platform === 'win32' ? [{ name: 'Programs', extensions: ['exe'] }] : undefined,
    };
    let result;
    try {
      result = parent ? await d.dialog.showOpenDialog(parent, options) : await d.dialog.showOpenDialog(options);
    } catch {
      return { ok: false, error: 'The file window could not be opened.' };
    }
    const chosen = result.canceled ? undefined : result.filePaths[0];
    if (!chosen) return { ok: false, error: 'No program chosen.' };
    if (!isLaunchable(chosen, platform)) return { ok: false, error: 'That is not a program that can be started (it must be an .exe file on this computer).' };
    prefs = { ...prefs, editors: { ...prefs.editors, [kindRaw]: chosen } };
    persist();
    return { ok: true, value: chosen };
  });

  operatorOnly(CH.openInEditor, async (_e, raw: unknown): Promise<Reply<{ program: string }>> => {
    const path = toLocalPath(raw);
    if (!path) return { ok: false, error: 'This file is not on this computer, so it cannot be opened in another program.' };
    const kind = watchKind(path);
    if (kind !== 'image' && kind !== 'video') return { ok: false, error: 'Only pictures and videos can be opened in another program.' };
    try {
      if (!statSync(path).isFile()) return { ok: false, error: 'The file cannot be found.' };
    } catch {
      return { ok: false, error: 'The file cannot be found.' };
    }
    const program = prefs.editors[kind];
    if (!program) return { ok: false, error: kind === 'image' ? 'Choose a picture program in Settings first (for example Krita or Inkscape).' : 'Choose a video program in Settings first (for example Kdenlive).' };
    const r = await launchEditor(program, path, d.launch);
    if (r.ok && !watcher.watchFile(path)) d.log('recorder: too many files watched, this one will not refresh by itself');
    return r;
  });

  operatorOnly(CH.revealFile, (_e, raw: unknown): boolean => {
    const path = toLocalPath(raw);
    if (!path || !existsSync(path)) return false;
    const roots = [recordingsDir(), prefs.mediaDir].filter((r): r is string => !!r);
    if (!roots.some((r) => isInside(r, path, platform))) return false; // only our own folders
    d.shell.showItemInFolder(path);
    return true;
  });

  operatorOnly(CH.listWatchedMedia, (): Reply<WatchedMedia[]> => (watcher.folder() ? { ok: true, value: watcher.list() } : { ok: true, value: [] }));

  return {
    recorder, exporter, watcher,
    mediaDir: () => prefs.mediaDir,
    recordingsDir,
    isRecording: () => recorder.isActive(),
    isExporting: () => exporter.isBusy(),
    async start() {
      if (prefs.mediaDir) {
        const w = watcher.setFolder(prefs.mediaDir);
        if (!w.ok) d.log('recorder: the watched media folder could not be opened');
      }
      try {
        const made = await recorder.recoverOrphans();
        if (made.length > 0) d.send(CH.recStatusEvent, recorder.status());
      } catch {
        d.log('recorder: recovery failed');
      }
    },
    async dispose() {
      await exporter.dispose();
      await recorder.dispose();
      watcher.dispose();
    },
  };
}
