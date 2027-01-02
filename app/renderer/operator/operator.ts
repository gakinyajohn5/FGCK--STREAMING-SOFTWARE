import { startTeam } from './docks/addons/team';
import { startIcons } from './core/iconize';
import { PRODUCT_NAME } from '../../../config/churchProfile';
import { initTour } from './tour';
import { mountPlayerBar } from './core/playerBar';
import { initAssistants } from './docks/assistants';
import { initSongSearch } from './docks/songSearch';
import { initSermonNotes } from './docks/sermonNotes';
/**
 * Operator window entry. Builds the studio shell (menu bar, docks, status bar, Settings)
 * and connects it to the studio state. All names come from CHURCH_PROFILE.
 */
import { CHURCH_PROFILE } from '../../../config/churchProfile';
import type { IpcEvent } from '../../../host/ipcBridge';
import { panicClear } from '../../../shell/presets';
import { cancelStinger } from './core/stinger';
import { initBanner, renderBanner } from './banner';
import { initActs, registerActs } from './core/acts';
import { refreshCameras, restartSensor } from './core/camera';
import { api, ctx, emit, note, on, send, sendStudio } from './core/ctx';
import { attachHotkeys, type ActionRunner } from './core/hotkeys';
import { applyI18n } from './core/i18n';
import { icon, type IconName } from './core/icons';
import { initFloat } from './core/float';
import { initLayout, toggleDock } from './core/layout';
import { prefs, type DockId } from './core/prefs';
import { initCentre, renderCentre, step, takeNow, toggleWords } from './docks/centre';
import { initBackgrounds, renderBackgrounds } from './docks/backgrounds';
import { initControls, renderControls, toggleRecording, toggleStream, toggleStudioMode } from './docks/controls';
import { initLayers, renderLayers } from './docks/layers';
import { ensureFullBible, initLibrary, refreshBibles, renderSongs } from './docks/library';
import { initMedia, renderMedia } from './docks/media';
import { initMixer, renderMixer } from './docks/mixer';
import { initServiceLog, renderServiceLog } from './docks/servicelog';
import { initScenes } from './docks/scenes';
import { initSlides, renderSlides } from './docks/slides';
import { initWebDocks } from './docks/webDocks';
import { initBibleBrowser } from './docks/bibleBrowser';
import { initTransitions, renderTransitions } from './docks/transitions';
import { fullscreen, initMenus } from './menus';
import { initPlansProfiles } from './plansProfiles';
import { initSettings, openSettings, refreshAudio, syncSettings } from './settings';
import { initStatusBar, renderStatusBar } from './statusbar';
import { initTools, renderNotices, renderShortcutList } from './tools';
// TODO(ai4): when AI 4's app/renderer/operator/docks/voice.ts is merged, uncomment the import and the initVoice() call below.
// initVoice() fills the Voice dock (#dockVoice / #voiceBody in index.html; shown from View > Docks).
import { initVoice } from './docks/voice';
import { initAddonDocks } from './docks/addons';
import { initDetections } from './docks/detections';

function handleEvent(event: IpcEvent): void {
  switch (event.type) {
    case 'studio:state':
      ctx.studio = event.state;
      emit('studio');
      break;
    case 'runner:status': {
      const ch = ctx.runner[event.status.channel];
      ch.status = event.status;
      ch.at = Date.now();
      // The timer keeps running through a reconnect and restarts only after a real stop.
      if (event.status.state === 'live' && ch.liveSince === null) ch.liveSince = Date.now();
      if (event.status.state === 'idle' || event.status.state === 'stopped') ch.liveSince = null;
      emit('runner');
      break;
    }
    case 'command:error':
      note(event.message);
      break;
    default:
      break;
  }
}

function showChurchName(): void {
  const set = (id: string, text: string) => {
    const el = document.getElementById(id);
    if (el) el.textContent = text;
  };
  set('churchName', CHURCH_PROFILE.churchName);
  set('locationLine', CHURCH_PROFILE.location);
  document.title = PRODUCT_NAME;
}

function injectIcons(): void {
  startIcons();
  startTeam();
  document.querySelectorAll<HTMLElement>('[data-icon]').forEach((el) => {
    el.innerHTML = icon(el.dataset.icon as IconName);
  });
}

function renderAllOnce(): void {
  renderBanner();
  renderControls();
  renderCentre();
  renderSlides();
  renderLayers();
  renderMixer();
  renderTransitions();
  renderStatusBar();
  renderNotices();
  renderShortcutList();
  renderServiceLog();
  renderMedia();
  renderBackgrounds();
  syncSettings();
}

async function init(): Promise<void> {
  showChurchName();
  injectIcons();
  applyI18n();
  initActs();
  initLayout();
  initMenus();
  initBanner();
  initCentre();
  // Mount the core production docks immediately. These should remain usable even if
  // a later optional library/AI dock encounters a startup problem.
  initScenes();
  initLayers();
  initMixer();
  initTransitions();
  initSlides();
  initLibrary();
  initBibleBrowser();
  initSongSearch();
  initSermonNotes();
  initAssistants();
  initFloat();
  initMedia();
  initBackgrounds();
  initControls();
  initServiceLog();
  initPlansProfiles();
  initSettings();
  initTools();
  initStatusBar();
  initDetections();
  initVoice();
  initWebDocks();
  initTour();
  const host = window as unknown as { fgckRefocus?: () => void };
  const ask = window.confirm.bind(window), tell = window.alert.bind(window);
  window.confirm = (m) => { const yes = ask(m); host.fgckRefocus?.(); return yes; };
  window.alert = (m) => { tell(m); host.fgckRefocus?.(); };

  registerActs({
    'dock-close': (el) => {
      if (!prefs.locked) toggleDock(el.dataset.dock as DockId);
    },
  });

  const run: ActionRunner = {
    prev: () => step(-1),
    next: () => step(1),
    take: () => takeNow(),
    words: () => toggleWords(),
    panic: () => { cancelStinger(); panicClear(sendStudio); },
    blackScreen: () => send({ type: 'APP_BLACKOUT', target: 'screen' }),
    blackStream: () => send({ type: 'APP_BLACKOUT', target: 'stream' }),
    studioMode: () => toggleStudioMode(),
    toggleStream: () => toggleStream(),
    toggleRecording: () => toggleRecording(),
    settings: () => openSettings(),
    fullscreen: () => fullscreen(),
  };
  attachHotkeys(run);
  on('prefs', renderShortcutList);
  on('lang', () => {
    renderAllOnce();
    applyI18n();
    void renderSongs();
    void refreshBibles();
  });

  api.onEvent(handleEvent);
  api.onInfo((i) => {
    const cameraChanged = ctx.info?.cameraDeviceId !== i.cameraDeviceId;
    ctx.info = i;
    emit('info');
    if (cameraChanged) restartSensor();
  });
  api.onExtras((x) => {
    ctx.extras = x;
    emit('extras');
  });
  api.onStats((s) => {
    ctx.stats = { value: s, at: Date.now() };
    emit('stats');
  });
  api.onRemoteInfo((r) => {
    ctx.remote = r;
    emit('remote');
  });

  ctx.info = await api.getInfo();
  ctx.extras = await api.getExtras();
  api.send({ type: 'operator:ready' });
  emit('info');
  emit('extras');
  renderAllOnce();
  applyI18n();
  initAddonDocks();
  await Promise.all([renderSongs(), refreshBibles(), refreshAudio(), refreshCameras()]);
  void ensureFullBible().then((added) => (added ? refreshBibles() : undefined)); // full Bible installs in the background on first run
  restartSensor();
  setInterval(() => emit('tick'), 1000);
}

void init();

mountPlayerBar();
