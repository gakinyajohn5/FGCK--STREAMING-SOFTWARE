/**
 * File picker and screen/window capture for the main process (AI 2).
 *
 * Everything here talks to Electron through the small interfaces below, so the unit test can
 * run it with mocks (no Electron needed): app/main/mediaIpc.test.ts.
 */
import { statSync } from 'fs';
import { basename } from 'path';
import { pathToFileURL } from 'url';
import type { CaptureSource, PickedMedia, Reply } from '../shared/ipc';

// ---------------------------------------------------------------------------------- file picker

export type PickKind = 'image' | 'video' | 'audio' | 'any';

/** Extensions we accept, by kind. The kind of a file is ALWAYS taken from this table, never from the caller. */
export const MEDIA_EXTENSIONS: Record<Exclude<PickKind, 'any'>, string[]> = {
  image: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp'],
  video: ['mp4', 'webm', 'm4v', 'mov'],
  audio: ['mp3', 'wav', 'ogg', 'm4a', 'aac', 'flac'],
};

const MAX_PICKED = 200;

export function kindOfFile(path: string): 'image' | 'video' | 'audio' | null {
  const dot = path.lastIndexOf('.');
  if (dot < 0) return null;
  const ext = path.slice(dot + 1).toLowerCase();
  for (const kind of ['image', 'video', 'audio'] as const) if (MEDIA_EXTENSIONS[kind].includes(ext)) return kind;
  return null;
}

/**
 * A local file: a drive-letter path (C:\...) or an absolute POSIX path. Network shares
 * (\\server\share, //server/share, \\?\UNC\...) are refused: a share can disappear mid-service
 * and would make Windows reach out to another computer.
 */
export function isLocalPath(path: string): boolean {
  if (typeof path !== 'string' || path.length === 0 || path.length > 1000) return false;
  if (/^[\\/]{2}/.test(path)) return false; // UNC, \\?\ and \\.\ device paths
  return /^[a-zA-Z]:[\\/]/.test(path) || path.startsWith('/');
}

export function normalizeKind(kind: unknown): PickKind {
  return kind === 'image' || kind === 'video' || kind === 'audio' ? kind : 'any';
}

export interface OpenDialogOptionsLike {
  title?: string;
  properties: Array<'openFile' | 'multiSelections'>;
  filters: Array<{ name: string; extensions: string[] }>;
}
export interface OpenDialogResultLike {
  canceled: boolean;
  filePaths: string[];
}
export interface DialogLike<Win> {
  showOpenDialog(parent: Win, options: OpenDialogOptionsLike): Promise<OpenDialogResultLike>;
  showOpenDialog(options: OpenDialogOptionsLike): Promise<OpenDialogResultLike>;
}

const TITLES: Record<PickKind, string> = {
  image: 'Choose pictures',
  video: 'Choose videos',
  audio: 'Choose sound files',
  any: 'Choose pictures, videos or sound files',
};

export function dialogFilters(kind: PickKind): OpenDialogOptionsLike['filters'] {
  const one = (k: 'image' | 'video' | 'audio', name: string) => ({ name, extensions: MEDIA_EXTENSIONS[k] });
  if (kind === 'image') return [one('image', 'Pictures')];
  if (kind === 'video') return [one('video', 'Videos')];
  if (kind === 'audio') return [one('audio', 'Sound files')];
  return [
    { name: 'All supported files', extensions: [...MEDIA_EXTENSIONS.image, ...MEDIA_EXTENSIONS.video, ...MEDIA_EXTENSIONS.audio] },
    one('image', 'Pictures'),
    one('video', 'Videos'),
    one('audio', 'Sound files'),
  ];
}

/** Opens the file window and returns only usable local files as file:// URLs. Never guesses a path. */
export async function pickMedia<Win>(
  dialog: DialogLike<Win>,
  parent: Win | null,
  kindArg: unknown,
  multipleArg: unknown,
  log: (message: string) => void = () => undefined,
): Promise<Reply<PickedMedia[]>> {
  const kind = normalizeKind(kindArg);
  const multiple = multipleArg === true;
  const options: OpenDialogOptionsLike = {
    title: TITLES[kind],
    properties: multiple ? ['openFile', 'multiSelections'] : ['openFile'],
    filters: dialogFilters(kind),
  };
  let result: OpenDialogResultLike;
  try {
    result = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options);
  } catch (error) {
    log(`File window failed: ${error instanceof Error ? error.message : 'unknown error'}`);
    return { ok: false, error: 'The file window could not be opened' };
  }
  if (result.canceled || result.filePaths.length === 0) return { ok: false, error: 'No file was chosen' };

  const value: PickedMedia[] = [];
  let skipped = 0;
  for (const path of result.filePaths.slice(0, multiple ? MAX_PICKED : 1)) {
    const fileKind = isLocalPath(path) ? kindOfFile(path) : null;
    if (!fileKind || (kind !== 'any' && fileKind !== kind)) {
      skipped++;
      continue;
    }
    try {
      const info = statSync(path);
      if (!info.isFile()) {
        skipped++;
        continue;
      }
      value.push({ name: basename(path).slice(0, 200), kind: fileKind, url: pathToFileURL(path).href, sizeBytes: info.size });
    } catch {
      skipped++;
    }
  }
  if (skipped > 0) log(`File window: ${skipped} chosen file(s) were not usable and were left out`);
  if (value.length === 0) return { ok: false, error: 'None of the chosen files can be used here' };
  return { ok: true, value };
}

// ---------------------------------------------------------------------------------- capture sources

export interface ThumbnailLike {
  isEmpty(): boolean;
  toDataURL(): string;
}
export interface DesktopSourceLike {
  id: string;
  name: string;
  thumbnail: ThumbnailLike;
}
export interface DesktopCapturerLike {
  getSources(options: {
    types: Array<'screen' | 'window'>;
    thumbnailSize: { width: number; height: number };
    fetchWindowIcons?: boolean;
  }): Promise<DesktopSourceLike[]>;
}

const SCREEN_ID = /^screen:\d+:\d+$/;
const WINDOW_ID = /^window:\d+:\d+$/;
/** The only source ids a window may ask for. Real ids look like screen:0:0 and window:1706892:0 */
export const isCaptureSourceId = (id: unknown): id is string => typeof id === 'string' && (SCREEN_ID.test(id) || WINDOW_ID.test(id));

/**
 * Screens and windows, freshly listed on EVERY call (nothing is cached: windows come and go).
 * `exclude` holds the studio's own window ids: capturing the projector inside the projector would
 * draw a mirror-in-a-mirror, so our own windows are not offered. Any other window (Chrome, ...) is.
 */
export async function listCaptureSources(
  capturer: DesktopCapturerLike,
  exclude: string[] = [],
  log: (message: string) => void = () => undefined,
): Promise<Reply<CaptureSource[]>> {
  let sources: DesktopSourceLike[];
  try {
    sources = await capturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 320, height: 180 }, fetchWindowIcons: false });
  } catch (error) {
    log(`Could not list screens and windows: ${error instanceof Error ? error.message : 'unknown error'}`);
    return { ok: false, error: 'Windows would not list the screens and windows' };
  }
  const skip = new Set(exclude);
  const list: CaptureSource[] = [];
  for (const s of sources) {
    if (!isCaptureSourceId(s.id) || skip.has(s.id)) continue;
    const kind: CaptureSource['kind'] = s.id.startsWith('screen:') ? 'display' : 'window';
    const name = String(s.name ?? '').trim().slice(0, 200);
    if (kind === 'window' && !name) continue; // hidden helper windows have no title
    let thumbnail = '';
    try {
      thumbnail = s.thumbnail && !s.thumbnail.isEmpty() ? s.thumbnail.toDataURL() : '';
    } catch {
      thumbnail = '';
    }
    list.push({ id: s.id, name: name || 'Screen', kind, thumbnail });
  }
  // Screens first, then windows by title (stable order while the list refreshes).
  list.sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'display' ? -1 : 1));
  return { ok: true, value: list };
}

// ---------------------------------------------------------------------------------- capture access

/** Our own windows are local pages. The stage window and anything from the network are not. */
export const isOurPage = (url: string): boolean => typeof url === 'string' && url.startsWith('file://');

/** Permissions our local pages get: camera/microphone ('media') and screen capture ('display-capture'). */
export const allowPermission = (url: string, permission: string): boolean =>
  isOurPage(url) && (permission === 'media' || permission === 'display-capture' || permission === 'fullscreen');

export interface DisplayMediaRequestLike {
  frame?: { url?: string } | null;
}
export interface SessionLike {
  setPermissionRequestHandler(handler: ((contents: { getURL(): string } | null, permission: string, callback: (granted: boolean) => void) => void) | null): void;
  setPermissionCheckHandler(handler: ((contents: { getURL(): string } | null, permission: string) => boolean) | null): void;
  setDisplayMediaRequestHandler(
    handler: ((request: DisplayMediaRequestLike, callback: (streams: { video?: DesktopSourceLike; audio?: 'loopback' }) => void) => void) | null,
  ): void;
}

/** Remembers, per window, the source its next getDisplayMedia() should get. Expires after 5 seconds, used once. */
export class ArmedCapture {
  private readonly armed = new Map<number, { id: string; at: number }>();
  constructor(private readonly now: () => number = Date.now) {}
  arm(windowId: number, sourceId: unknown): boolean {
    if (!isCaptureSourceId(sourceId)) return false;
    this.armed.set(windowId, { id: sourceId, at: this.now() });
    return true;
  }
  take(windowId: number | null): string | null {
    if (windowId === null) return null;
    const entry = this.armed.get(windowId);
    this.armed.delete(windowId);
    return entry && this.now() - entry.at <= 5_000 ? entry.id : null;
  }
  forget(windowId: number): void {
    this.armed.delete(windowId);
  }
}

export interface CaptureAccessDeps {
  session: SessionLike;
  capturer: { getSources(options: { types: Array<'screen' | 'window'>; thumbnailSize: { width: number; height: number } }): Promise<DesktopSourceLike[]> };
  armed: ArmedCapture;
  /** Window id (webContents id) that made a display-media request, or null if unknown. */
  windowOfRequest(request: DisplayMediaRequestLike): number | null;
  log?: (message: string) => void;
  /** True once, when this request should also carry what the computer is playing (Windows). */
  takeLoopback?(request: DisplayMediaRequestLike): boolean;
}

/**
 * Lets our own pages capture a screen or window with NO prompt:
 *  - getUserMedia({ video:{ mandatory:{ chromeMediaSource:'desktop', chromeMediaSourceId } } }) needs only the
 *    'media' permission, which our local pages have.
 *  - getDisplayMedia() is answered here without a picker: with the source armed for that window
 *    (armCapture), otherwise the first screen. Requests from anything that is not one of our local pages are refused.
 */
export function installCaptureAccess(deps: CaptureAccessDeps): void {
  const log = deps.log ?? (() => undefined);
  deps.session.setPermissionRequestHandler((contents, permission, callback) => callback(allowPermission(contents?.getURL() ?? '', permission)));
  deps.session.setPermissionCheckHandler((contents, permission) => allowPermission(contents?.getURL() ?? '', permission));
  deps.session.setDisplayMediaRequestHandler((request, callback) => {
    if (!isOurPage(request.frame?.url ?? '')) {
      callback({});
      return;
    }
    const loopback = deps.takeLoopback?.(request) === true;
    const wanted = deps.armed.take(deps.windowOfRequest(request));
    deps.capturer
      .getSources({ types: ['screen', 'window'], thumbnailSize: { width: 0, height: 0 } })
      .then((sources) => {
        const pick = (wanted ? sources.find((s) => s.id === wanted) : undefined) ?? (wanted ? undefined : sources.find((s) => s.id.startsWith('screen:')));
        if (!pick) log(wanted ? 'Capture: the chosen screen or window is gone' : 'Capture: no screen found');
        callback(pick ? { video: pick, ...(loopback ? { audio: 'loopback' as const } : {}) } : {});
      })
      .catch((error: unknown) => {
        log(`Capture failed: ${error instanceof Error ? error.message : 'unknown error'}`);
        callback({});
      });
  });
}
