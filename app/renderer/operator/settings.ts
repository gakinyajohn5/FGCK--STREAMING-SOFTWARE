import { renderAiSettings } from './settingsAi';
/** Settings window: General, Stream, Output, Audio, Video, Hotkeys, Advanced. Changes apply at once. */
import { initChurchSetup } from './churchSetup';
import { CHURCH_PROFILE } from '../../../config/churchProfile';
import { listBackgrounds } from '../../../render/backgrounds';
import type { ViewLayout } from '../../../types';
import { registerActs } from './core/acts';
import { refreshCameras } from './core/camera';
import { openDialog } from './core/dialogs';
import { $, api, ctx, esc, note, on, sendStudio, send } from './core/ctx';
import { captureCombo, prettyCombo } from './core/hotkeys';
import { t, getLang, setLang } from './core/i18n';
import { ACTIONS, prefs, resetHotkeys, resetLayout, savePrefs, type ActionId } from './core/prefs';
import { listMotionBackgrounds } from './core/phase2bridge';

export type SettingsPane = 'general' | 'stream' | 'output' | 'audio' | 'video' | 'hotkeys' | 'ai' | 'advanced';
let currentPane: SettingsPane = 'general';
const paneTitle = (p: SettingsPane): string => t(`op.set.${p}`);

export function openSettings(pane?: SettingsPane): void {
  if (pane) showPane(pane);
  openDialog('settingsDialog');
  syncSettings();
  void refreshAudio();
  void refreshCameras();
}

function showPane(pane: SettingsPane): void {
  currentPane = pane;
  document.querySelectorAll<HTMLElement>('#setNav button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.set === pane)));
  document.querySelectorAll<HTMLElement>('.set-pane').forEach((p) => { p.hidden = p.dataset.pane !== pane; });
  $('setTitle').textContent = paneTitle(pane);
}

// ------------------------------------------------------------------ look (layout, background, camera side)
const LAYOUTS: [ViewLayout, string][] = [['full', 'op.set.look.layoutFull'], ['lower_third', 'op.set.look.layoutLower'], ['split', 'op.set.look.layoutSplit']];
function buildLook(): void {
  const groups: [string, { id: string; name: string }[]][] = [
    [t('op.bg.group.motion'), listMotionBackgrounds().map((m) => ({ id: m.id, name: m.name }))],
    [t('op.bg.group.sacred'), listBackgrounds('sacred')],
    [t('op.bg.group.worship'), listBackgrounds('worship')],
    [t('op.bg.group.tunnels'), listBackgrounds('tunnels')],
    [t('op.bg.group.verse'), listBackgrounds('verse')],
  ];
  const opts = groups
    .filter(([, l]) => l.length > 0)
    .map(([n, l]) => `<optgroup label="${esc(n)}">${l.map((b) => `<option value="${esc(b.id)}">${esc(b.name)}</option>`).join('')}</optgroup>`)
    .join('');
  const block = (tg: 'screen' | 'stream', title: string) => `<div class="lookblock">
    <h3>${esc(title)}</h3>
    <div class="seg" role="group" aria-label="${esc(`${title} ${t('op.set.look.layout')}`)}">${LAYOUTS.map(([v, k]) => `<button data-act="layout" data-t="${tg}" data-v="${v}" aria-pressed="false">${esc(t(k))}</button>`).join('')}</div>
    <select data-look="bg" data-t="${tg}" aria-label="${esc(`${title} ${t('op.set.look.background')}`)}">${opts}</select>
    <label class="field">${esc(t('op.set.look.darken'))} <input type="range" min="0" max="90" data-look="dimmer" data-t="${tg}"></label>
    <div class="seg" role="group" aria-label="${esc(`${title} ${t('op.set.look.camera')}`)}">
      <button data-act="side" data-t="${tg}" data-v="left" aria-pressed="false">${esc(t('op.set.look.camLeft'))}</button>
      <button data-act="side" data-t="${tg}" data-v="right" aria-pressed="false">${esc(t('op.set.look.camRight'))}</button></div>
  </div>`;
  $('lookBox').innerHTML = block('screen', t('op.set.look.projector')) + block('stream', t('op.set.look.stream'));
}

// ------------------------------------------------------------------ audio list
export async function refreshAudio(): Promise<void> {
  const list = await api.listAudioDevices();
  const sel = $<HTMLSelectElement>('audioDevice');
  const current = ctx.info?.audioDevice ?? '';
  sel.innerHTML = `<option value="">${esc(t('op.set.noSound'))}</option>${list.map((n) => `<option value="${esc(n)}">${esc(n)}</option>`).join('')}`;
  if (current && !list.includes(current)) sel.insertAdjacentHTML('beforeend', `<option value="${esc(current)}">${esc(t('op.set.notFound', { name: current }))}</option>`);
  sel.value = current;
  if (list.length === 0) note(t('op.set.noMics'), 6000);
}

// ------------------------------------------------------------------ hotkeys list
let pendingAction: ActionId | null = null;
function renderHotkeys(): void {
  $('hotkeyList').innerHTML = ACTIONS.map((a) => {
    const keys = prefs.hotkeys[a.id];
    const shown = keys.length ? keys.map((k) => `<kbd>${esc(prettyCombo(k))}</kbd>`).join('') : `<span class="none">${esc(t('op.set.none'))}</span>`;
    const waiting = pendingAction === a.id;
    return `<div class="hk"><span>${esc(t(`op.hk.${a.id}`))}</span><span>${waiting ? `<em>${esc(t('op.set.pressKey'))}</em>` : shown}</span>
      <button class="plain small" data-act="hk-change" data-a="${a.id}">${esc(waiting ? t('op.set.cancel') : t('op.set.change'))}</button>
      <button class="plain small" data-act="hk-clear" data-a="${a.id}" ${keys.length ? '' : 'disabled'}>${esc(t('op.set.clear'))}</button></div>`;
  }).join('');
}

async function changeHotkey(id: ActionId): Promise<void> {
  if (pendingAction) { pendingAction = null; renderHotkeys(); return; }
  pendingAction = id;
  renderHotkeys();
  const combo = await captureCombo();
  pendingAction = null;
  if (combo) {
    const taken = ACTIONS.find((a) => a.id !== id && prefs.hotkeys[a.id].includes(combo));
    if (taken) {
      prefs.hotkeys[taken.id] = prefs.hotkeys[taken.id].filter((k) => k !== combo);
      note(t('op.set.movedHere', { combo: prettyCombo(combo), from: t(`op.hk.${taken.id}`) }), 4000);
    }
    prefs.hotkeys[id] = [combo];
    savePrefs();
  }
  renderHotkeys();
}

// ------------------------------------------------------------------ sync from state
export function syncSettings(): void {
  const setVal = (id: string, v: string) => {
    const el = $<HTMLInputElement>(id);
    if (document.activeElement !== el) el.value = v;
  };
  const setChk = (id: string, v: boolean) => {
    const el = $<HTMLInputElement>(id);
    if (document.activeElement !== el) el.checked = v;
  };
  $('setChurch').textContent = `${CHURCH_PROFILE.churchName} (${CHURCH_PROFILE.location})`;
  const lang = $<HTMLSelectElement>('uiLang');
  if (document.activeElement !== lang) lang.value = getLang();
  setChk('prefMeter', prefs.meter);
  setChk('prefClickLive', prefs.clickLive);
  setChk('prefStatusBar', prefs.statusBar);
  setChk('prefLocked', prefs.locked);

  const info = ctx.info;
  if (info) {
    setVal('serverUrl', info.serverUrl);
    $('keyState').textContent = info.hasStreamKey
      ? info.keyStorage === 'secure'
        ? t('op.set.keyState.secure')
        : t('op.set.keyState.session')
      : t('op.set.keyState.none');
    $('goNote').textContent = t('op.set.recordingsTo', { dir: info.recordingsDir });
    const enc = $<HTMLSelectElement>('videoEncoder');
    if (document.activeElement !== enc) enc.value = info.videoEncoder;
    $('encoderNow').textContent = t('op.set.encoderNow', { name: info.encoderName });
    $('outSize').textContent = t('op.set.picSize', { w: info.streamWidth, h: info.streamHeight });
    $('outTool').textContent = info.ffmpegReady ? `${t('op.set.toolReady')}${info.feedRunning ? t('op.set.toolFeed') : ''}` : t('op.set.toolMissing');
    const proj = $<HTMLSelectElement>('projector');
    if (document.activeElement !== proj) {
      proj.innerHTML =
        `<option value="auto">${esc(t('op.set.projAuto'))}</option>` +
        info.displays.map((d) => `<option value="${d.id}">${esc(d.label)} ${d.width}×${d.height}${d.primary ? esc(t('op.set.projPrimary')) : ''}</option>`).join('') +
        `<option value="window">${esc(t('op.set.projWindow'))}</option>`;
      proj.value = info.projectorDisplayId === null ? 'auto' : info.projectorDisplayId === -1 ? 'window' : String(info.projectorDisplayId);
    }
    $('projectorNote').textContent = info.displays.length < 2 ? t('op.set.oneMonitor') : t('op.set.monitors', { n: info.displays.length });
  }

  const s = ctx.studio;
  document.querySelectorAll<HTMLElement>('[data-act="layout"]').forEach((b) => b.setAttribute('aria-pressed', String(s[b.dataset.t as 'screen' | 'stream'].layout === b.dataset.v)));
  document.querySelectorAll<HTMLElement>('[data-act="side"]').forEach((b) => b.setAttribute('aria-pressed', String(s[b.dataset.t as 'screen' | 'stream'].cameraSide === b.dataset.v)));
  document.querySelectorAll<HTMLSelectElement>('select[data-look="bg"]').forEach((el) => { if (document.activeElement !== el) el.value = s[el.dataset.t as 'screen' | 'stream'].bgId; });
  document.querySelectorAll<HTMLInputElement>('input[data-look="dimmer"]').forEach((el) => { if (document.activeElement !== el) el.value = String(s[el.dataset.t as 'screen' | 'stream'].dimmer); });

  const x = ctx.extras;
  setChk('motionOn', x.motion.enabled);
  setVal('motionFps', String(x.motion.fps));
  setVal('bilingualMode', x.bilingual);
  renderHotkeys();
}

export function initSettings(): void {
  initChurchSetup();
  buildLook();
  renderAiSettings($('aiSettingsSection'));
  const dlg = $<HTMLDialogElement>('settingsDialog');
  const targetOf = (el: HTMLElement) => el.dataset.t as 'screen' | 'stream';

  $('setNav').addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('button[data-set]');
    if (b) showPane(b.dataset.set as SettingsPane);
  });
  dlg.addEventListener('close', () => {
    pendingAction = null;
    const url = $<HTMLInputElement>('serverUrl').value;
    if (ctx.info && url !== ctx.info.serverUrl) void api.setServerUrl(url);
    $<HTMLInputElement>('streamKey').value = '';
  });

  registerActs({
    layout: (el) => sendStudio({ type: 'SET_CHANNEL_LAYOUT', target: targetOf(el), layout: el.dataset.v as ViewLayout }),
    side: (el) => sendStudio({ type: 'SET_CAMERA_SIDE', target: targetOf(el), cameraSide: el.dataset.v as 'left' | 'right' }),
    'key-save': async () => {
      const input = $<HTMLInputElement>('streamKey');
      await api.setServerUrl($<HTMLInputElement>('serverUrl').value);
      const r = await api.setStreamKey(input.value);
      input.value = ''; // the window never keeps the key
      note(r.stored ? t('op.set.keySaved') : r.keyStorage === 'session' ? t('op.set.keySession') : t('op.set.keyFirstSave'));
    },
    'key-forget': async () => {
      if (!confirm(t('op.set.keyForgotConfirm'))) return;
      await api.forgetStreamKey();
      note(t('op.set.keyForgot'), 5000);
    },
    'audio-refresh': () => refreshAudio(),
    'open-recordings': () => api.openRecordingsFolder(),
    'projector-reopen': () => api.reopenProjector(),
    'layout-reset': () => { resetLayout(); },
    'hotkeys-reset': () => { resetHotkeys(); renderHotkeys(); },
    'hk-change': (el) => changeHotkey(el.dataset.a as ActionId),
    'hk-clear': (el) => {
      prefs.hotkeys[el.dataset.a as ActionId] = [];
      savePrefs();
      renderHotkeys();
    },
  });

  dlg.addEventListener('input', (e) => {
    const el = e.target as HTMLInputElement;
    if (el.dataset.look === 'bg') sendStudio({ type: 'SET_CHANNEL_BG', target: targetOf(el), bgId: el.value });
    if (el.dataset.look === 'dimmer') send({ type: 'APP_DIMMER', target: targetOf(el), value: Number(el.value) });
  });
  dlg.addEventListener('change', (e) => {
    const el = e.target as HTMLInputElement;
    switch (el.id) {
      case 'serverUrl': void api.setServerUrl(el.value); break;
      case 'videoEncoder': void api.setVideoEncoder(el.value === 'x264' ? 'x264' : 'auto'); break;
      case 'audioDevice': void api.setAudioDevice(el.value || null); break;
      case 'cameraDevice': void api.setCameraDevice(el.value || null); break;
      case 'projector': void api.setProjectorDisplay(el.value === 'auto' ? null : el.value === 'window' ? -1 : Number(el.value)); break;
      case 'uiLang': setLang(el.value === 'sw' ? 'sw' : 'en'); break;
      case 'prefMeter': prefs.meter = el.checked; savePrefs(); break;
      case 'prefClickLive': prefs.clickLive = el.checked; savePrefs(); break;
      case 'prefStatusBar': prefs.statusBar = el.checked; savePrefs(); break;
      case 'prefLocked': prefs.locked = el.checked; savePrefs(); break;
      case 'motionOn': void api.setExtras({ motion: { enabled: el.checked } }); break;
      case 'motionFps': void api.setExtras({ motion: { fps: Number(el.value) as 15 | 25 | 30 } }); break;
      case 'bilingualMode': void api.setExtras({ bilingual: el.value as 'both' | 'first' | 'second' }); break;
      default: break;
    }
  });
  $('cameraDevice').addEventListener('focus', () => void refreshCameras());

  on('lang', () => {
    buildLook();
    showPane(currentPane);
    syncSettings();
    void refreshAudio();
    void refreshCameras();
  });
  on('info', syncSettings);
  const clean = Array.from(document.querySelectorAll<HTMLInputElement>('[data-clean]'));
  const delay = document.getElementById('audioDelay') as HTMLInputElement;
  delay.addEventListener('change', () => {
    const ms = Math.max(0, Math.min(2000, Math.round(Number(delay.value) || 0)));
    delay.value = String(ms);
    void api.setExtras({ mixer: { delay: ms } });
  });
  const showClean = () => {
    clean.forEach((b) => { b.checked = ctx.extras.mixer[b.dataset.clean as 'gate'] === 1; });
    delay.value = String(ctx.extras.mixer.delay ?? 0);
  };
  clean.forEach((b) => b.addEventListener('change', () => void api.setExtras({ mixer: { [b.dataset.clean as string]: b.checked ? 1 : 0 } })));
  on('extras', showClean);
  showClean();
  on('studio', syncSettings);
  on('extras', syncSettings);
  on('prefs', syncSettings);
}
