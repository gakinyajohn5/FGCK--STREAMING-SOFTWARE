/** Controls dock: Start Streaming, Start Recording, Studio Mode, Settings, Exit. */
import { registerActs } from '../core/acts';
import { $, api, ctx, note, on, recordingBusy, streamBusy } from '../core/ctx';
import { t } from '../core/i18n';
import { icon } from '../core/icons';
import { prefs, savePrefs } from '../core/prefs';
import { openSettings } from '../settings';

export function toggleStream(): void {
  if (streamBusy()) {
    api.send({ type: 'stream:stop' });
    return;
  }
  const info = ctx.info;
  if (!info?.serverUrl || !info.hasStreamKey) {
    note(t('op.ctl.needKey'));
    openSettings('stream');
    return;
  }
  api.startStream();
}
export function toggleRecording(): void {
  api.send({ type: recordingBusy() ? 'recording:stop' : 'recording:start' });
}
export function toggleStudioMode(): void {
  prefs.studioMode = !prefs.studioMode;
  savePrefs();
}
export function exitApp(): void {
  window.close(); // the main process asks first when a stream or recording is running
}

function setBtn(id: string, label: string, ic: Parameters<typeof icon>[0], cls: string[]): void {
  const b = $(id);
  const l = b.querySelector('.cl');
  if (l) l.textContent = label;
  const i = b.firstElementChild;
  if (i) i.innerHTML = icon(ic);
  b.classList.remove('stop', 'rec-on', 'starting');
  cls.forEach((c) => b.classList.add(c));
}

export function renderControls(): void {
  const s = ctx.runner.stream.status?.state;
  const r = ctx.runner.recording.status?.state;
  document.body.classList.toggle('streaming', s === 'starting' || s === 'live' || s === 'backoff');
  if (s === 'starting') setBtn('btnStream', t('op.ctl.starting'), 'stop', ['starting']);
  else if (s === 'live') setBtn('btnStream', t('op.ctl.stopStream'), 'stop', ['stop']);
  else if (s === 'backoff') setBtn('btnStream', t('op.ctl.reconnecting'), 'stop', ['stop']);
  else setBtn('btnStream', t('op.ctl.startStream'), 'play', []);
  if (r === 'starting') setBtn('btnRec', t('op.ctl.starting'), 'stop', ['starting']);
  else if (r === 'live') setBtn('btnRec', t('op.ctl.stopRec'), 'stop', ['rec-on']);
  else if (r === 'backoff') setBtn('btnRec', t('op.ctl.restarting'), 'stop', ['rec-on']);
  else setBtn('btnRec', t('op.ctl.startRec'), 'rec', []);
  const stMode = $('btnStudio');
  stMode.setAttribute('aria-pressed', String(prefs.studioMode));
}

export function initControls(): void {
  registerActs({
    'stream-start': () => toggleStream(),
    'rec-start': () => toggleRecording(),
    'studio-toggle': () => toggleStudioMode(),
    settings: () => openSettings(),
    exit: () => exitApp(),
  });
  on('lang', renderControls);
  on('runner', renderControls);
  on('prefs', renderControls);
}
