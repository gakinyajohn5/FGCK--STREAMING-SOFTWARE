import type { PlatformId } from '../../host/destinations';
import type { PcSettings } from './pcAudio';
import type { AiBridge } from '../ai/types';
/** Typed contract between the main process and the windows. No secrets cross this boundary outward. */
import type { IpcEvent, OperatorCommand } from '../../host/ipcBridge';
import type { SpeechControl, SpeechControlResult, SpeechStatus, SpeechSuggestionMessage } from './speechTypes';
import type { AnnouncementItem } from '../../shell/announcementLoop';
import type { AnyEvent } from './appEvents';
import type { AppExtras, PartialExtras } from './extras';
import type { SceneCollection } from './scenes';

export const CH = {
  command: 'bridge:command', // window -> main (raw bridge message)
  event: 'bridge:event', // main -> window (IpcEvent)
  info: 'app:info', // main -> operator (AppInfo changed)
  cameraDevice: 'app:camera-device', // main -> outputs
  getInfo: 'app:getInfo',
  listAudio: 'app:listAudio',
  setEncoder: 'app:setEncoder',
  setAudio: 'app:setAudio',
  setProjector: 'app:setProjector',
  reopenProjector: 'app:reopenProjector',
  setServerUrl: 'app:setServerUrl',
  setDestination: 'app:setDestination',
  setStreamKey: 'app:setStreamKey',
  forgetStreamKey: 'app:forgetStreamKey',
  setCamera: 'app:setCamera',
  getCameraDevice: 'app:getCameraDevice',
  saveNotices: 'app:saveNotices',
  noticesStart: 'app:noticesStart',
  noticesStop: 'app:noticesStop',
  openRecordings: 'app:openRecordings',
  pcAudioArm: 'app:pcAudioArm', // operator -> main: next getDisplayMedia() carries computer sound
  pcAudioSet: 'app:pcAudioSet', // operator -> main (PcSettings)
  pcAudioData: 'app:pcAudioData', // operator -> main (Int16Array)
  openAppPage: 'app:openAppPage', // operator -> main (AppPageId)
  extras: 'app:extras', // main -> all windows (AppExtras)
  getExtras: 'app:getExtras',
  setExtras: 'app:setExtras', // operator -> main (PartialExtras)
  stats: 'app:stats', // main -> operator (AppStats), about once a second
  listMedia: 'app:listMedia', // operator -> main: pictures and videos in <Videos>/<church>/media
  scenes: 'app:scenes', // main -> all windows (SceneCollection)
  getScenes: 'app:getScenes',
  setScenes: 'app:setScenes', // operator -> main (SceneCollection, whole replace, validated)
  pickMedia: 'app:pickMedia', // operator -> main: open-file window, returns files as file:// URLs
  captureSources: 'app:captureSources', // operator -> main: screens and windows that can be captured
  armCapture: 'app:armCapture', // operator or output -> main: next getDisplayMedia() of this window gets this source (fallback)
  ndiSources: 'app:ndiSources', // operator -> main: NDI sources on the network (or a plain "NDI needs ..." reason)
  ndiWatch: 'app:ndiWatch', // operator or output -> main: start sending ndi:frame for one source to this window
  ndiUnwatch: 'app:ndiUnwatch', // operator or output -> main: stop
  speechStatus: 'speech:status', // main -> operator (SpeechStatus)
  speechSuggestion: 'speech:suggestion', // main -> operator (SpeechSuggestionMessage): suggestion buttons
  lyricsSearch: 'lyrics:search', // operator -> main: names of matching public-domain songs (Wikisource)
  lyricsPage: 'lyrics:page', // operator -> main: the words of one of those pages
  lyricsBrowse: 'lyrics:browse', // operator -> main: search for a song in the normal web browser
  lyricsFind: 'lyrics:find', // operator -> main: open a lyrics website, return the words the operator copies
  lowerThirdsInfo: 'lt:info', // operator -> main: where the lower-thirds page and control panel are (starts the local server)
  lowerThirdsPanel: 'lt:panel', // operator -> main: open the lower-thirds control panel window
  speechControl: 'speech:control', // operator -> main (SpeechControl: start, stop, test, ...), returns Reply<SpeechControlResult>
  ndiFrame: 'ndi:frame', // main -> watching windows (NdiFrame)
  ndiStatus: 'ndi:status', // main -> watching windows (NdiStatus)
  getNdiOutput: 'app:getNdiOutput', // operator -> main: NdiOutputState
  setNdiOutput: 'app:setNdiOutput', // operator -> main: switch the stream picture on/off as an NDI source
  remoteInfo: 'app:remoteInfo', // main -> operator (RemoteInfo)
  remoteControl: 'app:remoteControl', // operator -> main (RemoteControl), returns RemoteInfo
} as const;

export interface MonitorInfo {
  id: number;
  label: string;
  width: number;
  height: number;
  primary: boolean;
}

export interface MediaFile {
  name: string;
  kind: 'image' | 'video';
  /** file:// URL the outputs can load */
  url: string;
  sizeBytes: number;
}

/** A file chosen in the Windows file window. `kind` is worked out from the extension, never from the caller. */
export interface PickedMedia {
  name: string;
  kind: MediaFile['kind'] | 'audio';
  /** file:// URL of a LOCAL file (no network shares) */
  url: string;
  sizeBytes: number;
}

export type Reply<T> = { ok: true; value: T } | { ok: false; error: string };

/** NDI replies carry a plain-words `reason` (not `error`) so the Add Source window can show it as it is. */
export type NdiReply<T> = { ok: true; value: T } | { ok: false; reason: string };

export interface NdiSource {
  /** Full NDI name, e.g. "STUDIO-PC (vMix - Output 1)". Use it as the source's `ndiName` prop. */
  name: string;
}

/**
 * One picture from an NDI source. `data` is RGBA, 4 bytes per pixel, rows top to bottom, no padding
 * (data.length === width * height * 4), so the window can draw it with
 *   ctx.putImageData(new ImageData(new Uint8ClampedArray(f.data.buffer, f.data.byteOffset, f.data.byteLength), f.width, f.height), 0, 0)
 * Frames wider than 1280 pixels are shrunk in the main process (1920x1080 arrives as 960x540): draw it scaled.
 * At most 30 frames a second; old frames are dropped, never queued.
 */
export interface NdiFrame {
  name: string;
  width: number;
  height: number;
  data: Uint8Array;
  /** counts up per source; a jump means frames were dropped */
  seq: number;
}

export interface NdiStatus {
  name: string;
  state: 'connecting' | 'live' | 'lost';
  message?: string;
}

/** The studio's own picture offered on the network as an NDI source (off until the operator switches it on). */
export interface NdiOutputState {
  available: boolean;
  on: boolean;
  /** NDI name other programs will see (the computer name is added by NDI) */
  name: string;
  /** Plain-words reason when not available or when it stopped */
  reason?: string;
  /** Programs currently receiving it */
  connections: number;
}

export interface CaptureSource {
  id: string;
  name: string;
  kind: 'display' | 'window';
  /** small picture (data URL) for the Add Source window */
  thumbnail: string;
}

export type KeyStorage = 'secure' | 'session' | 'none';

export interface NoticeSettings {
  items: AnnouncementItem[];
  intervalSeconds: number;
}

/** Everything the operator window may know. The stream key itself is never included. */
export interface AppInfo {
  version: string;
  displays: MonitorInfo[];
  projectorDisplayId: number | null;
  screenOutputOpen: boolean;
  streamOutputOpen: boolean;
  audioDevice: string | null;
  serverUrl: string;
  /** At least one platform is on, with an address and a saved key. */
  hasStreamKey: boolean;
  destinations: { id: PlatformId; on: boolean; server: string; hasKey: boolean }[];
  keyStorage: KeyStorage;
  recordingsDir: string;
  cameraDeviceId: string | null;
  videoEncoder: 'auto' | 'x264';
  /** What the next start will use, by name. */
  encoderName: string;
  notices: NoticeSettings;
  noticesRunning: boolean;
  ffmpegReady: boolean;
  feedRunning: boolean;
  feedError: string | null;
  streamWidth: number;
  streamHeight: number;
}

/** Pushed once a second. Bitrate and drops are optional: only filled if the runner can report them. */
export interface AppStats {
  cpuPercent: number;
  streamUptimeMs: number;
  recordingUptimeMs: number;
  feedRunning: boolean;
  bitrateKbps?: number;
  droppedFrames?: number;
  streamSpeed?: number;
  newDroppedFrames?: number;
}

/**
 * State of the phone remote, shown in Settings > Stream. The PIN is for the operator's eyes only:
 * it changes on every start and on request, and is never written to a file or the log.
 */
export interface RemoteInfo {
  running: boolean;
  /** Phone page, e.g. http://192.168.1.20:8787/remote . Type the PIN on the phone. */
  url: string | null;
  pin: string | null;
  /** Singers' stage page for a tablet, e.g. http://192.168.1.20:8787/stage . Same PIN. */
  stageUrl?: string | null;
  /** Remote switched on in this app (it starts on by default). */
  enabled?: boolean;
  /** Phones and tablets that used the PIN in the last 20 seconds. */
  clients?: number;
  /** The singers' stage window on this computer is open. */
  stageOpen?: boolean;
  /** Private preacher's timer. Never part of StudioState, so the projector and stream cannot draw it. */
  preacher?: { endMs: number; note: string };
  /** View-only link for the preacher's tablet. Changes each time the app starts. */
  preacherUrl?: string | null;
  /** Plain-words problem, e.g. the remote could not start. */
  error?: string | null;
}

export type RemoteControl =
  | { action: 'status' }
  | { action: 'start' }
  | { action: 'stop' }
  | { action: 'newPin' }
  | { action: 'preacherStart'; minutes: number }
  | { action: 'preacherStop' }
  | { action: 'preacherNote'; note: string }
  | { action: 'openPreacher' }
  /** Opens the stage display on this computer; with displayId it fills that monitor. */
  | { action: 'openStage'; displayId?: number }
  | { action: 'closeStage' };

export type OperatorMessage =
  | Exclude<OperatorCommand, { type: 'studio:dispatch' }>
  | { type: 'studio:dispatch'; event: AnyEvent };

export interface OperatorApi extends Partial<AiBridge> {
  send(message: OperatorMessage): void;
  /** Starts the stream with the saved server and key. The key never passes through the window. */
  startStream(): void;
  onEvent(listener: (event: IpcEvent) => void): () => void;
  onInfo(listener: (info: AppInfo) => void): () => void;
  getInfo(): Promise<AppInfo>;
  listAudioDevices(): Promise<string[]>;
  setAudioDevice(name: string | null): Promise<void>;
  setProjectorDisplay(id: number | null): Promise<void>;
  reopenProjector(): Promise<void>;
  setServerUrl(url: string): Promise<boolean>;
  /** Write-only: hands the key to the main process, which stores it encrypted. */
  setVideoEncoder(choice: 'auto' | 'x264'): Promise<void>;
  setStreamKey(id: PlatformId, key: string): Promise<{ stored: boolean; keyStorage: KeyStorage }>;
  forgetStreamKey(id: PlatformId): Promise<void>;
  setDestination(id: PlatformId, change: { on?: boolean; server?: string }): Promise<void>;
  setCameraDevice(id: string | null): Promise<void>;
  saveNotices(settings: NoticeSettings): Promise<void>;
  startNotices(): Promise<void>;
  stopNotices(): Promise<void>;
  openRecordingsFolder(): Promise<void>;
  pcAudioArm(): Promise<{ ok: true } | { ok: false; error: string }>;
  pcAudioSet(settings: PcSettings): Promise<void>;
  pcAudioData(chunk: Int16Array): void;
  openAppPage(id: AppPageId): Promise<void>;
  listMedia(): Promise<{ ok: true; value: MediaFile[] } | { ok: false; error: string }>;
  getScenes(): Promise<SceneCollection>;
  setScenes(collection: SceneCollection): Promise<SceneCollection>;
  onScenes(listener: (collection: SceneCollection) => void): () => void;
  /**
   * Opens the Windows file window. kind filters the files. Local files only (no network shares).
   * Cancel, or no usable file, gives { ok:false, error } (nothing to add).
   */
  pickMedia(kind: 'image' | 'video' | 'audio' | 'any', multiple: boolean): Promise<Reply<PickedMedia[]>>;
  /** Screens and windows for Display/Window Capture. Fresh list on every call (no cache). The studio's own windows are left out. */
  listCaptureSources(): Promise<Reply<CaptureSource[]>>;
  /** Fallback only: tells main which source the NEXT getDisplayMedia() of this window should get (see HANDBACK.md). */
  armCapture(sourceId: string): Promise<boolean>;
  /** NDI sources on the network, or { ok:false, reason:'NDI needs the NDI runtime installed' } when NDI cannot run here. */
  listNdiSources(): Promise<NdiReply<NdiSource[]>>;
  /** Starts ndi:frame for one source (a name from listNdiSources). Several windows may watch the same source. */
  ndiWatch(name: string): Promise<NdiReply<null>>;
  ndiUnwatch(name: string): Promise<void>;
  onNdiFrame(listener: (frame: NdiFrame) => void): () => void;
  onNdiStatus(listener: (status: NdiStatus) => void): () => void;
  getNdiOutput(): Promise<NdiOutputState>;
  setNdiOutput(on: boolean): Promise<NdiOutputState>;
  getExtras(): Promise<AppExtras>;
  setExtras(update: PartialExtras): Promise<AppExtras>;
  onExtras(listener: (extras: AppExtras) => void): () => void;
  onStats(listener: (stats: AppStats) => void): () => void;
  onRemoteInfo(listener: (info: RemoteInfo) => void): () => void;
  /** Spoken Bible suggestions (3.0's speech service in the main process). */
  speechControl(control: SpeechControl): Promise<Reply<SpeechControlResult>>;
  /** Animated lower thirds (built-in tool). */
  lyricsFind(site: string, query: string): Promise<{ title: string; text: string; site: string; url: string } | null>;
  lyricsBrowse(query: string): Promise<void>;
  lyricsSearch(query: string): Promise<string[]>;
  lyricsPage(page: string): Promise<{ title: string; text: string; site: string; url: string } | null>;
  lowerThirdsInfo(): Promise<Reply<{ sourceUrl: string; panelUrl: string }>>;
  lowerThirdsPanel(): Promise<Reply<{ sourceUrl: string; panelUrl: string }>>;
  onSpeechStatus(listener: (status: SpeechStatus) => void): () => void;
  onSpeechSuggestion(listener: (message: SpeechSuggestionMessage) => void): () => void;
  /** Optional until the operator preload exposes it (see REQUESTS.md). */
  remoteControl?(control: RemoteControl): Promise<RemoteInfo>;
}

export interface OutputApi {
  ready(): void;
  onEvent(listener: (event: IpcEvent) => void): () => void;
  getCameraDevice(): Promise<string | null>;
  onCameraDevice(listener: (id: string | null) => void): () => void;
  getExtras(): Promise<AppExtras>;
  onExtras(listener: (extras: AppExtras) => void): () => void;
  getScenes(): Promise<SceneCollection>;
  onScenes(listener: (collection: SceneCollection) => void): () => void;
  /** Fallback only: tells main which source the NEXT getDisplayMedia() of this window should get. */
  armCapture(sourceId: string): Promise<boolean>;
  ndiWatch(name: string): Promise<NdiReply<null>>;
  ndiUnwatch(name: string): Promise<void>;
  onNdiFrame(listener: (frame: NdiFrame) => void): () => void;
  onNdiStatus(listener: (status: NdiStatus) => void): () => void;
}

declare global {
  interface Window {
    studioApi?: OperatorApi;
    outputApi?: OutputApi;
  }
}

/** Other developers' apps. Only these official download pages can be opened from the Apps screen. */
export const APP_PAGES = {
  concat: 'https://github.com/jub0t/Concat/releases/latest',
  artcraft: 'https://github.com/storytold/craft-launcher/releases/latest',
} as const;
export type AppPageId = keyof typeof APP_PAGES;
