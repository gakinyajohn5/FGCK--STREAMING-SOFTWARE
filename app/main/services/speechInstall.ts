import { safeStorage } from 'electron';
import { makeOnlineSpeech } from './onlineSpeech';
import { app, dialog, ipcMain, shell, type BrowserWindow, type IpcMainInvokeEvent } from 'electron';
import { mkdirSync } from 'fs';
import { join } from 'path';
import { CHURCH_PROFILE } from '../../../config/churchProfile';
import { CH, type Reply } from '../../shared/ipc';
import type { SpeechControlResult, SpeechLanguage, SpeechStatus, SpeechSuggestionMessage } from '../../shared/speechTypes';
import { log } from '../log';
import type { MediaFeed } from '../mediaFeed';
import { readJson, writeJsonAtomic } from '../settings';
import { copyModelsFrom } from './modelImport';
import { SpeechService, SystemCpuMeter } from './speech';
import { parseSpeechControl } from './speechContract';
import { SpeechTap, StandaloneCapture } from './speechTap';
import { ModelCatalog, WhisperServerEngine, findEngineExe, type SpeechDirs } from './whisperServer';

export interface SpeechContext {
  feed: MediaFeed;
  ffmpegPath: string | null;
  /** Test only: ffmpeg input used instead of the microphone. */
  testMicInput?: string[];
  isOperator(e: IpcMainInvokeEvent): boolean;
  operatorWindow(): BrowserWindow | null;
  sendToOperator(channel: string, payload: unknown): void;
}
export interface InstalledSpeech {
  service: SpeechService;
  dispose(): Promise<void>;
}

/** Where the speech engine and models live: inside the installed app (resources/speech) and in the user's data folder. */
export function speechDirs(): SpeechDirs {
  return {
    bundled: app.isPackaged ? join(process.resourcesPath, 'speech') : join(__dirname, '..', '..', 'app', 'resources', 'speech'),
    user: join(app.getPath('userData'), 'speech'),
  };
}

/** One language church = that language; two or more = automatic. */
export function defaultSpeechLanguage(): SpeechLanguage {
  const l = CHURCH_PROFILE.languages as readonly SpeechLanguage[];
  return l.length === 1 ? l[0] : 'auto';
}

export function installSpeech(ctx: SpeechContext): InstalledSpeech {
  const dirs = speechDirs();
  const userModels = join(dirs.user, 'models');
  const catalog = new ModelCatalog(dirs);
  const tap = new SpeechTap();
  let service: SpeechService | null = null;
  const capture = new StandaloneCapture(ctx.ffmpegPath ?? 'ffmpeg', log, ctx.testMicInput, () => service?.captureEnded());
  const meter = new SystemCpuMeter();
  // Online keys: kept encrypted by Windows, never sent back to the screen.
  type Name = 'deepgram' | 'assembly';
  const old = (readJson('speech-online.json') ?? {}) as { on?: boolean; key?: string; provider?: 'off' | Name; keys?: Partial<Record<Name, string>> };
  let saved = { provider: old.provider ?? (old.on ? 'deepgram' as const : 'off' as const), keys: old.keys ?? (old.key ? { deepgram: old.key } : {}) as Partial<Record<Name, string>> };
  const online = makeOnlineSpeech(() => {
    const provider = saved.provider;
    if (provider === 'off') return null;
    try {
      const k = saved.keys[provider];
      return k ? { provider, key: safeStorage.decryptString(Buffer.from(k, 'base64')) } : null;
    } catch {
      return null;
    }
  });
  const svc = new SpeechService({
    online: online.transcribe,
    onlineReady: () => saved.provider !== 'off' && !!saved.keys[saved.provider],
    onlineInfo: () => ({ provider: saved.provider, has: { deepgram: !!saved.keys.deepgram, assembly: !!saved.keys.assembly }, ...online.info }),
    feed: ctx.feed,
    tap,
    capture,
    catalog,
    findEngine: () => findEngineExe(dirs),
    makeEngine: (exe, model) => new WhisperServerEngine({ exe, model, log }),
    readCpu: () => meter.read(),
    loadPrefs: () => {
      const raw = readJson('speech.json') as { language?: unknown; model?: unknown } | null;
      return {
        language: raw && (raw.language === 'auto' || raw.language === 'en' || raw.language === 'sw') ? raw.language : null,
        model: raw && typeof raw.model === 'string' ? raw.model : null,
      };
    },
    savePrefs: (p) => {
      try {
        writeJsonAtomic('speech.json', p);
      } catch {
        log('Could not save the speech choices');
      }
    },
    defaultLanguage: defaultSpeechLanguage(),
    modelFolder: userModels,
    sendStatus: (s: SpeechStatus) => ctx.sendToOperator(CH.speechStatus, s),
    sendSuggestion: (m: SpeechSuggestionMessage) => ctx.sendToOperator(CH.speechSuggestion, m),
    log,
  });
  service = svc;
  void svc.init().catch(() => log('speech: set-up failed; spoken suggestions are unavailable'));

  ipcMain.handle(CH.speechControl, async (e, raw: unknown): Promise<Reply<SpeechControlResult>> => {
    if (!ctx.isOperator(e)) return { ok: false, error: 'Not allowed' };
    const o = raw as { action?: unknown; provider?: unknown; keyFor?: unknown; key?: unknown } | null;
    if (o?.action === 'online') {
      const next = { provider: saved.provider, keys: { ...saved.keys } };
      if (o.provider === 'off' || o.provider === 'deepgram' || o.provider === 'assembly') next.provider = o.provider;
      if ((o.keyFor === 'deepgram' || o.keyFor === 'assembly') && typeof o.key === 'string') {
        const key = o.key.trim();
        if (!key) delete next.keys[o.keyFor]; // empty = remove
        else if (/^[A-Za-z0-9]{20,100}$/.test(key) && safeStorage.isEncryptionAvailable()) next.keys[o.keyFor] = safeStorage.encryptString(key).toString('base64');
        else return { ok: false, error: 'That key could not be saved.' };
      }
      saved = next;
      try {
        writeJsonAtomic('speech-online.json', saved);
      } catch {
        return { ok: false, error: 'Could not save the online setting.' };
      }
      online.reset();
      void svc.modelsChanged(); // opens the sound tap for online-only listening
      return { ok: true, value: { status: svc.status() } };
    }
    const c = parseSpeechControl(raw);
    if (!c) return { ok: false, error: 'Not understood' };
    try {
      if (c.action === 'openFolder') {
        mkdirSync(userModels, { recursive: true });
        await shell.openPath(userModels);
        return { ok: true, value: { status: svc.status() } };
      }
      if (c.action === 'importModel') {
        const win = ctx.operatorWindow();
        if (!win) return { ok: false, error: 'Not allowed' };
        const r = await dialog.showOpenDialog(win, { title: 'Choose the folder with the speech model (for example on a USB stick)', properties: ['openDirectory'] });
        if (r.canceled || r.filePaths.length === 0) return { ok: true, value: { status: svc.status(), imported: [] } };
        const res = copyModelsFrom(r.filePaths[0], userModels, log);
        await svc.modelsChanged();
        return { ok: true, value: { status: svc.status(), imported: res.copied } };
      }
      return { ok: true, value: await svc.control(c) };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message.slice(0, 160) : 'Speech request failed' };
    }
  });

  return {
    service: svc,
    async dispose(): Promise<void> {
      ipcMain.removeHandler(CH.speechControl);
      await svc.dispose().catch(() => undefined);
    },
  };
}
