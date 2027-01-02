import { initDockIpc } from './dockStore';
import { installTvGraphics } from './services/tvGraphics';
import { findLyrics, getFreeSong, searchFreeSongs } from './lyricsFinder';
import { TeamService } from './team/service';
import type { TeamControl } from '../shared/team';
import { chooseDataFolder } from './dataFolder';
import { PRODUCT_NAME } from '../../config/churchProfile';
import { registerAiIpc } from '../ai/electronIo';
import { allowCameraView, cameraViewWindow, closeCameraView } from './cameraView';
import { app, BrowserWindow, desktopCapturer, dialog, ipcMain, screen, session, shell, webContents, type Display, Menu } from 'electron';
import { join } from 'path';
import { mkdirSync, readdirSync, statSync } from 'fs';
import { extname } from 'path';
import { pathToFileURL } from 'url';
import { CHURCH_PROFILE } from '../../config/churchProfile';
import { readPc } from '../shared/pcAudio';
import { installChurch } from './church';
import { detectEncoder, ENCODER_NAMES, ffmpegProbe, type VideoEncoder } from '../../host/encoders';
import { PLATFORM_IDS, PLATFORMS, validServer, type Destination, type PlatformId } from '../../host/destinations';
import { FfmpegRunner, StreamRunner, type RunnerStatus } from '../../host/streamRunner';
import { IpcBridge, type HostMediaConfig, type IpcEvent } from '../../host/ipcBridge';
import { installApp } from './services/appInstall';
import { CH, type AppInfo, type MonitorInfo, type NoticeSettings } from '../shared/ipc';
import { listAudioDevices } from './audioDevices';
import { resolveFfmpegPath } from './ffmpegPath';
import { checkForUpdates } from './updater';
import { ensureActivated } from './license';
import { log } from './log';
import { MediaFeed } from './mediaFeed';
import { NoticeController } from './noticeLoop';
import { createPeer } from './peers';
import { freeUdpPort } from './ports';
import { KeyVault } from './secrets';
import { loadSettings, platformOfServer, readJson, saveSettings, writeJsonAtomic } from './settings';
import { DEFAULT_EXTRAS, sanitizeExtras } from '../shared/extras';
import { sanitizeScenes, type SceneCollection } from '../shared/scenes';
import { AppStore } from './store';
import { installServices } from './services/install';
import { askPolicy, policyAccepted } from './policy';
import { showSplash, type SplashHandle } from './splash';
import { createOperatorWindow, createScreenWindow, createStreamWindow } from './windows';
import { makeAssetLoader } from './remote/assets';
import { parseRemoteControl, RemoteService } from './remote/service';
import { createStageWindow } from './remote/stageWindow';
import { ArmedCapture, installCaptureAccess } from './capture';
import { registerMediaIpc } from './mediaIpc';
import { installStingers } from './stingerIpc';
import { cachedLoader, loadNdiBinding, NdiHub, NdiOutput } from './ndi';

const STREAM_W = 1280;
const STREAM_H = 720;
const STREAM_FPS = 25;
const PROJECTOR_WINDOWED = -1;

if (process.env.FGCK_SAFE_GRAPHICS === '1') app.disableHardwareAcceleration();

process.on('uncaughtException', (error) => log(`Unexpected error: ${error.message}`));
process.on('unhandledRejection', (reason) => log(`Unexpected rejection: ${reason instanceof Error ? reason.message : 'unknown'}`));

// Must run before anything reads the data folder, including the single-instance lock.
if (!app.commandLine.hasSwitch('user-data-dir')) app.setPath('userData', chooseDataFolder(app.getPath('appData')));

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();

let operatorWin: BrowserWindow | null = null;
let screenWin: BrowserWindow | null = null;
let streamWin: BrowserWindow | null = null;
let stageWin: BrowserWindow | null = null;
let preacherWin: BrowserWindow | null = null;
let quitting = false;
let splash: SplashHandle | null = null;

/** Test only (FGCK_FAKE_MIC=1): a generated tone stands in for the microphone, so speech and the tap can be tested without one. */
const FAKE_MIC_INPUT: string[] | undefined =
  process.env.FGCK_FAKE_MIC === '1' ? ['-re', '-f', 'lavfi', '-i', "aevalsrc='0.3*sin(2*PI*220*t)*lt(mod(t,4),1.5)':s=44100:c=stereo"] : undefined;

async function boot(): Promise<void> {
  initDockIpc();
  const tvControl = installTvGraphics();
  registerAiIpc();
  if (!(await ensureActivated())) { app.exit(0); return; }
  app.setName(PRODUCT_NAME);
  const fresh = !policyAccepted();
  installChurch(fresh); // before the splash, which shows the church's logo
  splash = showSplash();
  await splash.whenShown();
  if (fresh) {
    const asking = askPolicy(); // opens its window first: closing the only window would quit the app
    splash.abort();
    const terms = await asking;
    if (!terms.accepted) { app.quit(); return; }
    splash = showSplash(); // opened before the terms window closes, so the app never has zero windows
    terms.close();
    await splash.whenShown();
  }
  const settings = loadSettings();
  const oldVault = new KeyVault(); // the single key from before platforms
  const vaults = Object.fromEntries(PLATFORM_IDS.map((id) => [id, new KeyVault(`stream-key-${id}.bin`)])) as Record<PlatformId, KeyVault>;
  const store = new AppStore();
  const ffmpegPath = resolveFfmpegPath();
  if (!ffmpegPath) log('ffmpeg was not found: streaming and recording are unavailable');

  const [streamPort, recordingPort] = [await freeUdpPort(), await freeUdpPort()];
  const feed = new MediaFeed({
    ffmpegPath: ffmpegPath ?? 'ffmpeg',
    ...(FAKE_MIC_INPUT ? { audioInputOverride: FAKE_MIC_INPUT } : {}),
    width: STREAM_W,
    height: STREAM_H,
    fps: STREAM_FPS,
    streamPort,
    recordingPort,
    log,
  });
  feed.setAudioDevice(settings.audioDevice);

  // Recordings: <Videos>/<shortName>, e.g. C:\Users\Name\Videos\FGCK Kiserian
  const folder = (CHURCH_PROFILE.folder ?? CHURCH_PROFILE.shortName).replace(/[<>:"/\\|?*]/g, '').trim() || 'Recordings';
  const recordingsDir = join(app.getPath('videos'), folder);
  try {
    mkdirSync(recordingsDir, { recursive: true });
  } catch {
    log('Could not create the recordings folder yet; will retry when recording starts');
  }

  const media: HostMediaConfig = {
    streamInputArgs: feed.inputArgs('stream'),
    relayPorts: Object.fromEntries(await Promise.all(PLATFORM_IDS.map(async (id) => [id, await freeUdpPort()]))) as Record<PlatformId, number>,
    recording: { directory: recordingsDir, inputArgs: feed.inputArgs('recording'), segmentSeconds: 600 },
  };
  // Found in the background; anything started before it finishes uses the processor.
  let gpuEncoder: VideoEncoder = 'libx264';
  const chosenEncoder = (): VideoEncoder => (settings.videoEncoder === 'x264' ? 'libx264' : gpuEncoder);
  const runner = new StreamRunner(new FfmpegRunner(ffmpegPath ?? 'ffmpeg'), {}, undefined, chosenEncoder);
  // Move the old address and key to the platform they belong to, once.
  if (oldVault.has()) {
    const id = platformOfServer(settings.serverUrl);
    const key = oldVault.get();
    if (id === 'tiktok') settings.tiktokServer ||= settings.serverUrl;
    if (key && !vaults[id].has() && vaults[id].set(key)) {
      oldVault.forget();
      saveSettings(settings);
    }
  }
  const serverOf = (id: PlatformId): string => PLATFORMS[id].fixed ?? (id === 'tiktok' ? settings.tiktokServer : settings.serverUrl);
  const destinationOf = (id: PlatformId): Destination | null => {
    const key = settings.platformsOn[id] && validServer(id, serverOf(id)) ? vaults[id].get() : null;
    return key ? { id, server: serverOf(id), key } : null;
  };
  const readyDestinations = (): Destination[] => PLATFORM_IDS.map(destinationOf).filter((d): d is Destination => !!d);
  const bridge = new IpcBridge(store, runner, media);
  const notices = new NoticeController(store, () => pushInfo());

  // ---------------------------------------------------------------- info for the operator
  const monitors = (): MonitorInfo[] => {
    const primaryId = screen.getPrimaryDisplay().id;
    return screen.getAllDisplays().map((d, i) => ({
      id: d.id,
      label: d.label || `Monitor ${i + 1}`,
      width: d.bounds.width,
      height: d.bounds.height,
      primary: d.id === primaryId,
    }));
  };
  const buildInfo = (): AppInfo => ({
    version: app.getVersion(),
    displays: monitors(),
    projectorDisplayId: settings.projectorDisplayId,
    screenOutputOpen: !!screenWin && !screenWin.isDestroyed(),
    streamOutputOpen: !!streamWin && !streamWin.isDestroyed(),
    audioDevice: settings.audioDevice,
    serverUrl: settings.serverUrl,
    hasStreamKey: PLATFORM_IDS.some((id) => settings.platformsOn[id] && validServer(id, serverOf(id)) && vaults[id].has()),
    destinations: PLATFORM_IDS.map((id) => ({ id, on: settings.platformsOn[id], server: serverOf(id), hasKey: vaults[id].has() })),
    keyStorage: PLATFORM_IDS.map((id) => vaults[id].storage()).find((s) => s === 'session') ?? oldVault.storage(),
    recordingsDir,
    cameraDeviceId: settings.cameraDeviceId,
    videoEncoder: settings.videoEncoder,
    encoderName: ENCODER_NAMES[chosenEncoder()],
    notices: settings.notices,
    noticesRunning: notices.isRunning(),
    ffmpegReady: ffmpegPath !== null,
    feedRunning: feed.isRunning(),
    feedError: feed.getError(),
    streamWidth: STREAM_W,
    streamHeight: STREAM_H,
  });
  const pushInfo = (): void => {
    if (operatorWin && !operatorWin.isDestroyed()) operatorWin.webContents.send(CH.info, buildInfo());
  };
  feed.setOnChange(pushInfo);

  // ---------------------------------------------------------------- projector placement
  const projectorDisplay = (): Display | null => {
    const all = screen.getAllDisplays();
    const primary = screen.getPrimaryDisplay();
    const chosen = settings.projectorDisplayId;
    if (chosen === PROJECTOR_WINDOWED) return null;
    if (chosen !== null) return all.find((d) => d.id === chosen) ?? all.find((d) => d.id !== primary.id) ?? null;
    return all.find((d) => d.id !== primary.id) ?? null; // automatic: any second monitor
  };
  const openProjector = (): void => {
    closeCameraView(); // monitors or the projector changed: never risk the view ending up on it
    if (screenWin && !screenWin.isDestroyed()) {
      const old = screenWin;
      screenWin = null;
      old.removeAllListeners('closed');
      old.destroy();
    }
    const display = projectorDisplay();
    const win = createScreenWindow(display);
    screenWin = win;
    detachScreen?.();
    detachScreen = bridge.attach(createPeer('screen', win.webContents));
    win.on('closed', () => {
      if (screenWin === win) screenWin = null;
      pushInfo();
    });
    log(display ? 'Projector window opened full screen on a second monitor' : 'Projector window opened as a normal window');
    pushInfo();
  };
  let detachScreen: (() => void) | undefined;

  // ---------------------------------------------------------------- feed control
  const wantFeed = (status?: RunnerStatus): void => {
    const busy = (s: RunnerStatus) => s.state === 'starting' || s.state === 'live' || s.state === 'backoff';
    const any = ['stream', 'recording'].some((c) => busy(runner.getStatus(c as 'stream' | 'recording')));
    if (any) {
      if (!feed.isWanted()) {
        feed.setWanted(true);
        streamWin?.webContents.invalidate(); // force a fresh frame right now
      }
    } else if (feed.isWanted() && status) {
      setTimeout(() => {
        const still = ['stream', 'recording'].some((c) => busy(runner.getStatus(c as 'stream' | 'recording')));
        if (!still) feed.setWanted(false);
      }, 2_000);
    }
  };
  runner.subscribe((status) => {
    log(`${status.channel}: ${status.state} (attempt ${status.attempt})${status.lastError ? ` - ${status.lastError}` : ''}`);
    wantFeed(status);
  });

  // ---------------------------------------------------------------- IPC for the operator
  const fromOperator = (e: Electron.IpcMainInvokeEvent): boolean =>
    !!operatorWin && !operatorWin.isDestroyed() && e.sender === operatorWin.webContents && e.senderFrame === e.sender.mainFrame;
  const handle = <A extends unknown[], R>(channel: string, fn: (...args: A) => R | Promise<R>) =>
    ipcMain.handle(channel, (e, ...args) => {
      if (!fromOperator(e)) throw new Error('Not allowed');
      return fn(...(args as A));
    });

  installStingers({ handle, dir: join(app.getPath('userData'), 'stingers'), outputs: () => [screenWin, streamWin] });

  // Claude 4 services: mixer, stats, profiles, plans, service log, backups.
  const services = installServices({
    store,
    runner,
    feed,
    getSettings: () => settings,
    isOperator: fromOperator,
    sendToOperator: (channel, payload) => {
      if (operatorWin && !operatorWin.isDestroyed()) operatorWin.webContents.send(channel, payload);
    },
    operatorWindow: () => (operatorWin && !operatorWin.isDestroyed() ? operatorWin : null),
    ffmpegPath,
    ...(FAKE_MIC_INPUT ? { testMicInput: FAKE_MIC_INPUT } : {}),
  });

  // ---------------------------------------------------------------- phone remote + singers' stage display
  const closeStage = (): void => {
    if (stageWin && !stageWin.isDestroyed()) {
      const old = stageWin;
      stageWin = null;
      old.removeAllListeners('closed');
      old.destroy();
    }
    stageWin = null;
  };
  const lookups = new Map<number, (answer: unknown) => void>();
  let lookupNo = 0;
  const team: TeamService = new TeamService({
    store,
    tv: tvControl,
    church: () => CHURCH_PROFILE.churchName,
    address: () => remote.info().url?.replace(/\/remote.*$/, '/team') ?? null,
    lookup: (q) =>
      new Promise((resolve) => {
        const id = ++lookupNo;
        lookups.set(id, resolve);
        setTimeout(() => lookups.delete(id) && resolve(null), 5000);
        operatorWin?.webContents.send('team:lookup', id, q);
      }),
  });
  handle('team:control', (c: unknown) => team.control(c as TeamControl));
  ipcMain.on('team:answer', (e, id: number, answer: unknown) => {
    if (e.sender !== operatorWin?.webContents) return;
    lookups.get(id)?.(answer);
    lookups.delete(id);
  });
  const remote: RemoteService = new RemoteService({
    team: (...args) => team.api(...args),
    store,
    church: CHURCH_PROFILE.shortName,
    asset: makeAssetLoader(join(__dirname, '..', 'renderer')),
    log,
    loadPrefs: () => readJson('remote.json'),
    savePrefs: (prefs) => {
      try {
        writeJsonAtomic('remote.json', prefs);
      } catch {
        log('Could not save the phone remote choice');
      }
    },
    pushInfo: (info) => {
      if (operatorWin && !operatorWin.isDestroyed()) operatorWin.webContents.send(CH.remoteInfo, info);
    },
    openStageWindow: (url, displayId) => {
      closeStage();
      const display = typeof displayId === 'number' ? (screen.getAllDisplays().find((d) => d.id === displayId) ?? null) : null;
      const win = createStageWindow(url, display);
      stageWin = win;
      win.on('closed', () => {
        if (stageWin === win) stageWin = null;
        remote.stageWindowChanged();
      });
    },
    closeStageWindow: closeStage,
    isStageWindowOpen: () => !!stageWin && !stageWin.isDestroyed(),
    openPreacherWindow: (url: string) => {
      if (preacherWin && !preacherWin.isDestroyed()) return preacherWin.focus();
      preacherWin = createStageWindow(url, null);
    },
    forceOff: process.env.FGCK_REMOTE === '0',
  });
  handle(CH.remoteControl, (raw: unknown) => {
    const control = parseRemoteControl(raw);
    return control ? remote.control(control) : remote.info();
  });
  void remote.init();

  handle(CH.getInfo, () => buildInfo());
  if (ffmpegPath) {
    void detectEncoder(ffmpegProbe(ffmpegPath)).then((found) => {
      gpuEncoder = found;
      log(`Video encoder found: ${ENCODER_NAMES[found]}`);
      pushInfo();
    });
  }
  handle(CH.setEncoder, (choice: unknown) => {
    settings.videoEncoder = choice === 'x264' ? 'x264' : 'auto';
    saveSettings(settings);
    pushInfo();
  });
  handle(CH.listAudio, () => (ffmpegPath ? listAudioDevices(ffmpegPath) : []));
  handle(CH.setAudio, (name: string | null) => {
    settings.audioDevice = typeof name === 'string' && name ? name.slice(0, 300) : null;
    saveSettings(settings);
    feed.setAudioDevice(settings.audioDevice);
    pushInfo();
  });
  handle(CH.setProjector, (id: number | null) => {
    settings.projectorDisplayId = typeof id === 'number' ? id : null;
    saveSettings(settings);
    openProjector();
  });
  handle(CH.reopenProjector, () => openProjector());
  handle(CH.setServerUrl, (url: string) => {
    const clean = typeof url === 'string' ? url.trim().slice(0, 300) : '';
    settings.serverUrl = clean;
    saveSettings(settings);
    pushInfo();
    return /^rtmps:\/\/\S+$/i.test(clean);
  });
  const isPlatform = (id: unknown): id is PlatformId => (PLATFORM_IDS as readonly unknown[]).includes(id);
  /** While streaming, a change applies to that platform alone. */
  const applyDestination = (id: PlatformId): void => {
    void runner.setDestination(id, destinationOf(id)).catch(() => log(`Could not start the ${PLATFORMS[id].name} stream`));
    pushInfo();
  };
  handle(CH.setDestination, (id: unknown, change: unknown) => {
    if (!isPlatform(id)) return;
    const c = (change ?? {}) as { on?: unknown; server?: unknown };
    if (typeof c.on === 'boolean') settings.platformsOn[id] = c.on;
    if (typeof c.server === 'string' && !PLATFORMS[id].fixed) {
      const clean = c.server.trim().slice(0, 300);
      if (clean === serverOf(id)) return;
      if (id === 'tiktok') settings.tiktokServer = clean;
      else settings.serverUrl = clean;
    }
    saveSettings(settings);
    applyDestination(id);
  });
  handle(CH.setStreamKey, (id: unknown, key: unknown) => {
    if (!isPlatform(id) || typeof key !== 'string' || !key.trim() || /\s/.test(key.trim())) return { stored: false, keyStorage: oldVault.storage() };
    const stored = vaults[id].set(key);
    applyDestination(id);
    return { stored, keyStorage: vaults[id].storage() };
  });
  handle(CH.forgetStreamKey, (id: unknown) => {
    if (!isPlatform(id)) return;
    vaults[id].forget();
    applyDestination(id);
  });
  handle(CH.setCamera, (id: string | null) => {
    settings.cameraDeviceId = typeof id === 'string' && id ? id.slice(0, 500) : null;
    saveSettings(settings);
    [screenWin, streamWin].forEach((w) => w && !w.isDestroyed() && w.webContents.send(CH.cameraDevice, settings.cameraDeviceId));
    pushInfo();
  });
  handle(CH.saveNotices, (n: NoticeSettings) => {
    if (!n || !Array.isArray(n.items)) return;
    settings.notices = {
      items: n.items
        .filter((i) => i && typeof i.id === 'string' && typeof i.title === 'string' && typeof i.body === 'string')
        .slice(0, 50)
        .map((i) => ({ id: i.id.slice(0, 80), title: i.title.slice(0, 120), body: i.body.slice(0, 600) })),
      intervalSeconds: typeof n.intervalSeconds === 'number' ? Math.max(3, Math.min(600, n.intervalSeconds)) : 12,
    };
    saveSettings(settings);
    pushInfo();
  });
  handle(CH.noticesStart, () => {
    notices.start(settings.notices);
  });
  handle(CH.noticesStop, () => notices.stop());
  handle(CH.listMedia, () => {
    // Pictures and videos the church puts in <Videos>/<church>/media (created if missing).
    try {
      const dir = join(recordingsDir, 'media');
      mkdirSync(dir, { recursive: true });
      const images = ['.png', '.jpg', '.jpeg', '.gif', '.webp'];
      const videos = ['.mp4', '.webm', '.m4v', '.mov'];
      const value = readdirSync(dir)
        .map((name) => ({ name, ext: extname(name).toLowerCase(), path: join(dir, name) }))
        .filter((f) => images.includes(f.ext) || videos.includes(f.ext))
        .slice(0, 300)
        .map((f) => ({ name: f.name, kind: (images.includes(f.ext) ? 'image' : 'video') as 'image' | 'video', url: pathToFileURL(f.path).href, sizeBytes: statSync(f.path).size }));
      return { ok: true as const, value };
    } catch (error) {
      return { ok: false as const, error: error instanceof Error ? error.message : 'Could not read the media folder' };
    }
  });
  handle(CH.openAppPage, async (id: unknown) => {
    // Not awaited: a long download must not block the window.
    if (id === 'concat' || id === 'artcraft') void installApp(id, operatorWin);
  });
  handle(CH.openRecordings, async () => {
    mkdirSync(recordingsDir, { recursive: true });
    await shell.openPath(recordingsDir);
  });
  // Extras (transition, motion, mixer, bilingual): validated here, then sent to every window.
  const everyWindow = () => [operatorWin, screenWin, streamWin].filter((w): w is BrowserWindow => !!w && !w.isDestroyed());
  handle(CH.setExtras, (update: unknown) => {
    settings.extras = sanitizeExtras(update, settings.extras);
    saveSettings(settings);
    services.onExtrasChanged(settings.extras);
    everyWindow().forEach((w) => w.webContents.send(CH.extras, settings.extras));
    return settings.extras;
  });
  ipcMain.handle(CH.getExtras, (e) => (everyWindow().some((w) => w.webContents === e.sender) ? settings.extras : DEFAULT_EXTRAS));
  // Scenes and sources: validated here, saved, then sent to every window. Whole-collection replace.
  let scenes: SceneCollection = sanitizeScenes(readJson('scenes.json'));
  ipcMain.on('fgck:refocus', (e) => { const w = BrowserWindow.fromWebContents(e.sender); w?.blur(); w?.focus(); });
  handle(CH.lyricsBrowse, async (query: unknown) => {
    const q = String(query ?? '').trim().slice(0, 160);
    if (q) await shell.openExternal(`https://duckduckgo.com/?q=${encodeURIComponent(`${q} lyrics`)}`);
  });
  handle(CH.lyricsSearch, (query: unknown) => searchFreeSongs(query));
  handle(CH.lyricsPage, (page: unknown) => getFreeSong(page));
  handle(CH.lyricsFind, (site: unknown, query: unknown) => findLyrics(site, query, BrowserWindow.getFocusedWindow()));
  handle(CH.setScenes, (collection: unknown) => {
    scenes = sanitizeScenes(collection);
    try {
      writeJsonAtomic('scenes.json', scenes);
    } catch {
      log('Could not save scenes');
    }
    everyWindow().forEach((w) => w.webContents.send(CH.scenes, scenes));
    return scenes;
  });
  ipcMain.handle(CH.getScenes, (e) => (everyWindow().some((w) => w.webContents === e.sender) ? scenes : sanitizeScenes(null)));
  // File window, screen/window capture and NDI (AI 2). Handlers and their rules live in mediaIpc.ts.
  const isOurWindow = (e: Electron.IpcMainInvokeEvent): boolean =>
    everyWindow().some((w) => w.webContents === e.sender) && e.senderFrame === e.sender.mainFrame;
  const ndiLoader = cachedLoader(loadNdiBinding, Date.now, log);
  const ndiOutput = new NdiOutput(ndiLoader, `${CHURCH_PROFILE.shortName} Studio`, log, STREAM_FPS);
  const ndi = new NdiHub({
    loader: ndiLoader,
    send: (id, channel, payload) => {
      const wc = webContents.fromId(id);
      if (wc && !wc.isDestroyed()) wc.send(channel, payload);
    },
    log,
    ownName: () => ndiOutput.name(),
  });
  const armedCapture = new ArmedCapture();
  let loopbackArmed: { id: number; at: number } | null = null;
  handle(CH.pcAudioArm, () => {
    if (process.platform !== 'win32') return { ok: false, error: 'Computer sound can only be captured on Windows.' };
    if (!operatorWin || operatorWin.isDestroyed()) return { ok: false, error: 'The control window is not ready.' };
    loopbackArmed = { id: operatorWin.webContents.id, at: Date.now() };
    return { ok: true };
  });
  let pcPort: number | null = null;
  handle(CH.pcAudioSet, async (raw: unknown) => {
    const pc = readPc(raw);
    if (pc.on && pcPort === null) pcPort = await freeUdpPort();
    feed.setPc(pc, pcPort);
  });
  ipcMain.on(CH.pcAudioData, (e, chunk: unknown) => {
    if (operatorWin && !operatorWin.isDestroyed() && e.sender === operatorWin.webContents && e.senderFrame === e.sender.mainFrame && chunk instanceof Int16Array && chunk.length <= 32_768 && chunk.length % 2 === 0) feed.pushPc(chunk);
  });
  registerMediaIpc({
    ipcMain,
    dialog,
    desktopCapturer,
    operatorWindow: () => (operatorWin && !operatorWin.isDestroyed() ? operatorWin : null),
    ownSourceIds: () => [operatorWin, screenWin, streamWin, stageWin, preacherWin, cameraViewWindow()].filter((w): w is BrowserWindow => !!w && !w.isDestroyed()).map((w) => w.getMediaSourceId()),
    fromOperator: (e) => fromOperator(e as Electron.IpcMainInvokeEvent),
    fromOurWindow: (e) => isOurWindow(e as Electron.IpcMainInvokeEvent),
    windowId: (e) => (e as Electron.IpcMainInvokeEvent).sender.id,
    armed: armedCapture,
    ndi,
    ndiOutput,
    log,
  });
  // A window that closes stops whatever it was watching or had armed.
  app.on('web-contents-created', (_e, wc) => {
    const id = wc.id;
    wc.once('destroyed', () => {
      ndi.dropWindow(id);
      armedCapture.forget(id);
    });
  });
  // Outputs ask which camera to use (they are separate windows from the operator).
  ipcMain.handle(CH.getCameraDevice, (e) =>
    [screenWin, streamWin].some((w) => w && !w.isDestroyed() && w.webContents === e.sender) ? settings.cameraDeviceId : null,
  );

  // Camera and screen capture: only our own local pages may ask, and they get an answer without any prompt.
  installCaptureAccess({
    session: session.defaultSession as unknown as Parameters<typeof installCaptureAccess>[0]['session'],
    capturer: desktopCapturer,
    armed: armedCapture,
    takeLoopback: (request) => {
      const armed = loopbackArmed;
      const frame = (request as { frame?: Electron.WebFrameMain | null }).frame;
      if (!armed || !frame || webContents.fromFrame(frame)?.id !== armed.id) return false;
      loopbackArmed = null;
      return Date.now() - armed.at <= 5_000;
    },
    windowOfRequest: (request) => {
      const frame = (request as { frame?: Electron.WebFrameMain | null }).frame;
      return frame ? (webContents.fromFrame(frame)?.id ?? null) : null;
    },
    log,
  });

  // ---------------------------------------------------------------- windows
  streamWin = createStreamWindow(STREAM_W, STREAM_H, STREAM_FPS);
  streamWin.webContents.on('paint', (_e, _dirty, image) => {
    if (!feed.isWanted() && !ndiOutput.isOn()) return;
    const size = image.getSize();
    const toFeed = (img: Electron.NativeImage) => {
      const s = img.getSize();
      const bitmap = (s.width === STREAM_W && s.height === STREAM_H ? img : img.resize({ width: STREAM_W, height: STREAM_H, quality: 'good' })).toBitmap();
      if (feed.isWanted()) feed.setFrame(bitmap);
      ndiOutput.push(bitmap, STREAM_W, STREAM_H); // does nothing unless the operator switched NDI output on
    };
    if (size.width >= STREAM_W && size.height >= STREAM_H) {
      toFeed(image); // full frame (scaled down first on high-DPI screens)
    } else {
      // Only a changed patch was delivered: grab the whole picture instead.
      void streamWin?.webContents.capturePage().then(toFeed).catch(() => undefined);
    }
  });
  // The hidden stream window only paints when something changes. While NDI output is on, ask for a fresh
  // picture every second so a program that connects during a still slide gets one at once.
  setInterval(() => {
    if (ndiOutput.isOn() && streamWin && !streamWin.isDestroyed()) streamWin.webContents.invalidate();
  }, 1_000).unref();
  streamWin.on('closed', () => {
    streamWin = null;
    pushInfo();
  });
  bridge.attach(createPeer('stream', streamWin.webContents));
  openProjector();

  operatorWin = createOperatorWindow();
  operatorWin.once('ready-to-show', () => void splash?.close());
  bridge.attach(
    createPeer('operator', operatorWin.webContents, {
      intercept: (message, reply) => {
        const m = message as { type?: unknown } | null;
        if (m?.type === 'operator:ready') remote.pushInfo(); // the operator window is listening now
        if (m?.type === 'stream:start') {
          const destinations = readyDestinations();
          if (destinations.length === 0) {
            reply({ type: 'command:error', command: 'stream:start', message: 'Switch on a platform and save its stream key first.' } satisfies IpcEvent);
            return null;
          }
          wantFeed();
          feed.setWanted(true);
          streamWin?.webContents.invalidate();
          return { type: 'stream:start', destinations };
        }
        if (m?.type === 'recording:start') {
          feed.setWanted(true);
          streamWin?.webContents.invalidate();
        }
        return message;
      },
    }),
  );
  // No built-in Electron menu: its hidden shortcuts (reload, close, zoom) could hit during a service.
  if (process.platform !== 'darwin') Menu.setApplicationMenu(null);
  // Ctrl+Alt+S opens or closes the singers' stage window (until the operator screen has a button for it).
  operatorWin.webContents.on('before-input-event', (_event, input) => {
    if (input.type === 'keyDown' && input.control && input.alt && !input.shift && String(input.key).toLowerCase() === 's') {
      void remote.control(stageWin && !stageWin.isDestroyed() ? { action: 'closeStage' } : { action: 'openStage' });
    }
  });
  operatorWin.on('close', (event) => {
    if (quitting) return;
    const busy = ['stream', 'recording'].filter((c) => {
      const s = runner.getStatus(c as 'stream' | 'recording').state;
      return s === 'starting' || s === 'live' || s === 'backoff';
    });
    if (busy.length > 0 && operatorWin) {
      const choice = dialog.showMessageBoxSync(operatorWin, {
        type: 'warning',
        buttons: ['Keep running', 'Stop and close'],
        defaultId: 0,
        cancelId: 0,
        title: 'Stream or recording is running',
        message: 'Closing now will end the live stream and the recording.',
      });
      if (choice === 0) event.preventDefault();
    }
  });
  allowCameraView(operatorWin, projectorDisplay);
  operatorWin.on('closed', () => {
    operatorWin = null;
    app.quit();
  });

  // Plug the projector in mid-service and it takes over by itself.
  const replace = () => {
    openProjector();
  };
  screen.on('display-added', replace);
  screen.on('display-removed', replace);

  app.on('second-instance', () => {
    if (operatorWin) {
      if (operatorWin.isMinimized()) operatorWin.restore();
      operatorWin.focus();
    }
  });

  app.on('before-quit', (event) => {
    if (quitting) return;
    quitting = true;
    event.preventDefault();
    notices.stop();
    store.flush();
    void remote
      .dispose()
      .catch(() => undefined)
      .then(() => Promise.all([ndi.dispose(), ndiOutput.dispose()]))
      .catch(() => undefined)
      .then(() => bridge.dispose())
      .catch(() => undefined)
      .then(() => feed.dispose())
      .finally(() => app.exit(0));
  });
  log('Studio started');
  checkForUpdates(() => operatorWin, log);
}

if (gotLock) void app.whenReady().then(boot).catch((error) => {
  splash?.abort();
  log(`Start-up failed: ${error instanceof Error ? error.message : 'unknown error'}`);
  dialog.showErrorBox('Could not start', 'The studio could not start. Please close it and open it again.');
  app.exit(1);
});
app.on('window-all-closed', () => app.quit());
