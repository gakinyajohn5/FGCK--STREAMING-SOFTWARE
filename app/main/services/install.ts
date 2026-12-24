/**
 * Entry point for the main-process services (Claude 4). index.ts makes ONE call (see REQUESTS.md):
 *
 *   const services = installServices({ store, runner, feed, getSettings: () => settings,
 *     isOperator: fromOperator, sendToOperator: (ch, payload) => operatorWin?.webContents.send(ch, payload) });
 *
 * Everything here is best-effort: a failure is logged and the projector keeps running.
 * Nothing here ever reads, stores or sends the stream key.
 */
import { app, ipcMain, shell, type BrowserWindow, type IpcMainInvokeEvent } from 'electron';
import { cpus } from 'os';
import { join } from 'path';
import type { StudioState } from '../../../types';
import { CH, type Reply } from '../../shared/ipc';
import type { MediaFeed } from '../mediaFeed';
import { log } from '../log';
import type { Settings } from '../settings';
import { BackupService } from './backups';
import { JsonCollection } from './collection';
import { SVC, type PlanInput, type Profile, type Result, type ServicePlan } from './contract';
import { errorText } from './fsutil';
import { MixerController } from './mixer';
import { profileFromSettings, validatePlan, validateProfile } from './profiles';
import { ServiceLog } from './serviceLog';
import { LowerThirdsServer } from './lowerThirds';
import { installSpeech, type InstalledSpeech } from './speechInstall';
import { StatsPump, cpuFromMetrics, type RunnerLike } from './stats';

export interface ServicesContext {
  store: { getState(): StudioState; subscribe(listener: () => void): () => void; flush(): void };
  runner: RunnerLike;
  feed: MediaFeed;
  /** Always returns the live settings object (so extras changes are seen). */
  getSettings(): Settings;
  isOperator(e: IpcMainInvokeEvent): boolean;
  sendToOperator(channel: string, payload: unknown): void;
  /** The operator window (parent of the model-folder window). */
  operatorWindow?(): BrowserWindow | null;
  /** Path of ffmpeg, for the speech service's own microphone capture. */
  ffmpegPath?: string | null;
  /** Test only: ffmpeg input used instead of the microphone. */
  testMicInput?: string[];
}

export interface Services {
  /** Apply new extras (mixer) at once instead of waiting for the one-second check. */
  onExtrasChanged(extras: import('../../shared/extras').AppExtras): void;
  dispose(): void;
}

const BACKUP_FIRST_MS = 20_000;
const BACKUP_EVERY_MS = 10 * 60_000;

export function installServices(ctx: ServicesContext): Services {
  const userData = app.getPath('userData');
  const profiles = new JsonCollection<Profile>(join(userData, 'profiles'), validateProfile, log);
  const plans = new JsonCollection<ServicePlan>(join(userData, 'plans'), validatePlan, log);
  const serviceLog = new ServiceLog(join(userData, 'service-logs'), join(userData, 'exports'), log);
  const backups = new BackupService(userData, log);
  const mixer = new MixerController(ctx.feed, log);
  const disposers: (() => void)[] = [];
  const handled: string[] = [];

  // ---------------------------------------------------------------- mixer
  const syncMixer = (): void => {
    try {
      mixer.sync(ctx.getSettings().extras);
    } catch (error) {
      log(`mixer sync failed: ${errorText(error)}`);
    }
  };
  syncMixer();
  void ctx.feed
    .prepareControl()
    .catch(() => undefined)
    .then(syncMixer);

  // ---------------------------------------------------------------- stats (also re-checks extras every second)
  const stats = new StatsPump({
    runner: ctx.runner,
    readCpu: () => cpuFromMetrics(app.getAppMetrics(), cpus().length),
    feedRunning: () => ctx.feed.isRunning(),
    send: (s) => ctx.sendToOperator(CH.stats, s),
    onTick: syncMixer,
  });
  stats.start();
  disposers.push(() => stats.stop(), () => mixer.dispose());

  // ---------------------------------------------------------------- service log: what goes live
  let lastLogged = '';
  const onState = (): void => {
    try {
      const st = ctx.store.getState();
      const slide = st.slides[st.liveIndex];
      if (!slide || slide.kind === 'blank' || (st.stream.blackout && st.screen.blackout)) return;
      const key = `${slide.id}|${st.songTitle}`;
      if (key === lastLogged) return;
      lastLogged = key;
      serviceLog.record({
        songTitle: slide.kind === 'lyric' ? st.songTitle : slide.ref || slide.section,
        kind: slide.kind,
        section: slide.section,
        ref: slide.ref ?? '',
        firstLine: slide.lines[0] ?? '',
        slideId: slide.id,
      });
    } catch (error) {
      log(`service log failed: ${errorText(error)}`);
    }
  };
  disposers.push(ctx.store.subscribe(onState));

  // ---------------------------------------------------------------- backups
  const safeBackup = (force = false) => backups.run(force);
  const first = setTimeout(() => safeBackup(), BACKUP_FIRST_MS);
  const every = setInterval(() => safeBackup(), BACKUP_EVERY_MS);
  const onQuit = (): void => {
    try {
      ctx.store.flush();
    } catch {
      // The backup below still runs on the last autosave.
    }
    safeBackup();
  };
  app.on('before-quit', onQuit);
  disposers.push(() => clearTimeout(first), () => clearInterval(every), () => app.removeListener('before-quit', onQuit));

  // ---------------------------------------------------------------- IPC (operator only; every reply is a Result, nothing throws)
  const handle = <A extends unknown[], R>(channel: string, fn: (...args: A) => R | Promise<R>): void => {
    handled.push(channel);
    ipcMain.handle(channel, async (e, ...args): Promise<Result<R>> => {
      if (!ctx.isOperator(e)) return { ok: false, error: 'Not allowed' };
      try {
        return { ok: true, value: await fn(...(args as A)) };
      } catch (error) {
        log(`${channel} failed: ${errorText(error)}`);
        return { ok: false, error: errorText(error) };
      }
    });
  };
  const cleanName = (v: unknown): string => {
    const n = typeof v === 'string' ? v.trim() : '';
    if (n.length < 1 || n.length > 80) throw new Error('Give it a name (1 to 80 characters)');
    return n;
  };
  const cleanId = (v: unknown): string => {
    if (typeof v !== 'string') throw new Error('Invalid name');
    return v;
  };
  const summary = (d: { id: string; name: string; savedAt: string }) => ({ id: d.id, name: d.name, savedAt: d.savedAt });

  handle(SVC.profilesList, () => profiles.list());
  handle(SVC.profilesLoad, (id: unknown) => {
    const p = profiles.load(cleanId(id));
    if (!p) throw new Error('That profile is missing or damaged');
    return p;
  });
  handle(SVC.profilesSave, (name: unknown) => {
    const n = cleanName(name);
    const s = ctx.getSettings();
    return summary(profiles.save(profiles.chooseId(n), (id) => profileFromSettings(id, n, s)));
  });
  handle(SVC.profilesDelete, (id: unknown) => {
    profiles.delete(cleanId(id));
    return true as const;
  });

  handle(SVC.plansList, () => plans.list());
  handle(SVC.plansLoad, (id: unknown) => {
    const p = plans.load(cleanId(id));
    if (!p) throw new Error('That plan is missing or damaged');
    return p;
  });
  handle(SVC.plansSave, (input: unknown) => {
    const raw = (typeof input === 'object' && input !== null ? input : {}) as Partial<PlanInput>;
    const n = cleanName(raw.name);
    const st = ctx.store.getState();
    const slides = raw.slides ?? st.slides;
    const songTitle = typeof raw.songTitle === 'string' ? raw.songTitle : raw.slides ? '' : st.songTitle;
    const wanted = typeof raw.id === 'string' ? raw.id : undefined;
    return summary(plans.save(plans.chooseId(n, wanted), (id) => ({ version: 1, id, name: n, savedAt: new Date().toISOString(), songTitle, slides })));
  });
  handle(SVC.plansDelete, (id: unknown) => {
    plans.delete(cleanId(id));
    return true as const;
  });

  const infoOf = (id: string) => serviceLog.list().find((i) => i.id === id) ?? { id, rows: 0, startedAt: '', current: id === serviceLog.currentServiceId() };
  handle(SVC.logList, () => serviceLog.list());
  handle(SVC.logNewService, (label: unknown) => infoOf(serviceLog.newService(typeof label === 'string' ? label : undefined)));
  handle(SVC.logExportSongs, (id: unknown) => serviceLog.exportSongs(typeof id === 'string' ? id : undefined));
  handle(SVC.logOpenFolder, async () => {
    await shell.openPath(join(userData, 'exports'));
    return true as const;
  });

  handle(SVC.backupsList, () => backups.list());
  handle(SVC.backupsRun, () => backups.run(true));
  handle(SVC.mixerStatus, () => mixer.status());

  // Animated lower thirds (built-in tool, served on this computer only; started the first time it is used).
  const ltRoot = app.isPackaged ? join(process.resourcesPath, 'lower-thirds') : join(__dirname, '..', '..', 'app', 'resources', 'lower-thirds');
  const lowerThirds = new LowerThirdsServer(ltRoot, log);
  // Started with the app, so a saved lower-thirds source loads without opening the tool first.
  void lowerThirds.info().catch((error) => log(`Lower thirds could not start: ${errorText(error)}`));
  ipcMain.handle(CH.lowerThirdsInfo, async (e): Promise<Reply<{ sourceUrl: string; panelUrl: string }>> => {
    if (!ctx.isOperator(e)) return { ok: false, error: 'Not allowed' };
    try {
      return { ok: true, value: await lowerThirds.info() };
    } catch (error) {
      return { ok: false, error: errorText(error) };
    }
  });
  ipcMain.handle(CH.lowerThirdsPanel, async (e): Promise<Reply<{ sourceUrl: string; panelUrl: string }>> => {
    if (!ctx.isOperator(e)) return { ok: false, error: 'Not allowed' };
    try {
      return { ok: true, value: await lowerThirds.openPanel(ctx.operatorWindow?.() ?? null) };
    } catch (error) {
      return { ok: false, error: errorText(error) };
    }
  });
  disposers.push(() => {
    ipcMain.removeHandler(CH.lowerThirdsInfo);
    ipcMain.removeHandler(CH.lowerThirdsPanel);
    lowerThirds.close();
  });

  // Spoken Bible suggestions (3.0's speech service). A computer without the engine and model simply shows "not installed".
  let speech: InstalledSpeech | null = null;
  try {
    speech = installSpeech({
      feed: ctx.feed,
      ffmpegPath: ctx.ffmpegPath ?? null,
      ...(ctx.testMicInput ? { testMicInput: ctx.testMicInput } : {}),
      isOperator: ctx.isOperator,
      operatorWindow: () => ctx.operatorWindow?.() ?? null,
      sendToOperator: ctx.sendToOperator,
    });
  } catch (error) {
    log(`speech: not started (${errorText(error)})`);
  }
  disposers.push(() => void speech?.dispose());

  log('Services started (mixer, stats, profiles, plans, service log, backups, speech)');
  return {
    onExtrasChanged(extras): void {
      mixer.sync(extras);
    },
    dispose(): void {
      disposers.forEach((d) => {
        try {
          d();
        } catch {
          // Keep going.
        }
      });
      handled.forEach((c) => ipcMain.removeHandler(c));
    },
  };
}
