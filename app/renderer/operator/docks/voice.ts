/**
 * Voice dock. The speech engine panel (docks/speech.ts) is mounted here and is the normal way to listen. Below it is the
 * older in-browser engine, a backup the operator chooses by hand; the two never listen at the same time. Neither shows
 * cards here: all heard text goes to the Detections panel, where nothing reaches Preview without a click.
 */
import { CHURCH_PROFILE } from '../../../../config/churchProfile';
import { VoiceController, type EngineKind, type VoiceStatus } from '../../../voice/controller';
import { VOICE_EN, VOICE_SW } from '../../../voice/strings';
import type { PackData, VoiceLang } from '../../../voice/types';
import { ctx, esc, on } from '../core/ctx';
import { getLang } from '../core/i18n';
import { pickInput } from '../core/micMeter';
import { pushTranscript } from './detections';
import { initSpeech } from './speech';

interface Prefs {
  deviceId: string; // '' = default, 'studio' = the Settings > Audio input, otherwise a browser device id
  lang: VoiceLang;
  engine: EngineKind;
}

const KEY = `${CHURCH_PROFILE.shortName.toLowerCase().replace(/\W+/g, '-')}:voice:v1`;

function vt(key: string, vars?: Record<string, string | number>): string {
  const raw = (getLang() === 'sw' ? VOICE_SW[key] : VOICE_EN[key]) ?? VOICE_EN[key] ?? key;
  return vars ? raw.replace(/\{(\w+)\}/g, (m, n: string) => (n in vars ? String(vars[n]) : m)) : raw;
}

function loadPrefs(): Prefs {
  const d: Prefs = { deviceId: '', lang: 'en', engine: 'local' };
  try {
    const p = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Prefs>;
    return {
      deviceId: typeof p.deviceId === 'string' ? p.deviceId : d.deviceId,
      lang: p.lang === 'sw' ? 'sw' : 'en',
      engine: p.engine === 'online' ? 'online' : 'local',
    };
  } catch {
    return d;
  }
}
function savePrefs(): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(prefs));
  } catch {
    // not remembered this time
  }
}

/** Reads a JSON file that ships inside the app (same method as the Library dock: XMLHttpRequest works on file://). */
function loadLocalJson<T>(url: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const req = new XMLHttpRequest();
    req.open('GET', url);
    req.responseType = 'json';
    req.onload = () => (req.response ? resolve(req.response as T) : reject(new Error('empty file')));
    req.onerror = () => reject(new Error('could not read file'));
    req.send();
  });
}
let packsPromise: Promise<PackData[]> | null = null;
function loadPacks(): Promise<PackData[]> {
  packsPromise ??= loadLocalJson<PackData>('../data/kjv.pack.json')
    .then((p) => [p])
    .catch(() => {
      packsPromise = null;
      return [] as PackData[];
    });
  return packsPromise;
}

let prefs: Prefs = loadPrefs();
let root: HTMLElement | null = null;
let controller: VoiceController | null = null;
let status: VoiceStatus = { state: 'off' };
let onlineConfirmed = false; // never remembered: the operator must allow the online service every time
let heardText = '';
let inputs: MediaDeviceInfo[] = [];

const STYLE = `
.vx{font:12px/1.35 var(--ui,system-ui,sans-serif);color:var(--text,#dedfe3);display:flex;flex-direction:column;gap:8px}
.vx h4{margin:0;font-size:12px;font-weight:600}
.vx .row{display:flex;gap:6px;align-items:center;flex-wrap:wrap}
.vx label{display:flex;flex-direction:column;gap:2px;color:var(--muted,#9a9ca4);min-width:120px;flex:1}
.vx select,.vx input[type=text],.vx button{background:var(--ctl,#3b3c41);color:inherit;border:1px solid var(--edge,#3f4148);border-radius:4px;padding:4px 6px;font:inherit}
.vx button{cursor:pointer}.vx button:hover{background:var(--ctl-hover,#46474d)}
.vx button.primary{background:var(--sel,#2d6fc7);color:var(--sel-ink,#fff);border-color:transparent}
.vx button.on{background:var(--live,#e0392f);color:#fff;border-color:transparent}
.vx .badge{background:var(--warn,#e5a93a);color:#111;border-radius:3px;padding:0 5px;font-weight:600;font-size:11px}
.vx .meter{height:6px;background:var(--panel-2,#303135);border-radius:3px;overflow:hidden;flex:1;min-width:80px}
.vx .meter i{display:block;height:100%;width:0;background:var(--ok,#4fbf7d);transition:width .08s}
.vx .status{color:var(--muted,#9a9ca4)}.vx .status.err{color:var(--warn,#e5a93a)}
.vx .heard{background:var(--panel-2,#303135);border-radius:4px;padding:6px;min-height:2.6em;word-break:break-word}
.vx .heard.partial{opacity:.7}
.vx .card{border:1px solid var(--edge,#3f4148);border-left:3px solid var(--sel,#2d6fc7);border-radius:4px;padding:6px;background:var(--panel-2,#303135)}
.vx .card .top{display:flex;justify-content:space-between;gap:6px;font-weight:600}
.vx .card .meta{color:var(--muted,#9a9ca4);font-weight:400}
.vx .card p{margin:4px 0;color:var(--muted,#9a9ca4)}
.vx .empty{color:var(--muted,#9a9ca4)}
.vx ul{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:2px}
.vx li{display:flex;justify-content:space-between;gap:6px;color:var(--muted,#9a9ca4)}
.vx-float{position:fixed;right:12px;bottom:12px;width:340px;max-height:80vh;overflow:auto;background:var(--panel,#27282b);border:1px solid var(--edge,#3f4148);border-radius:6px;padding:8px;z-index:50;box-shadow:0 4px 18px rgba(0,0,0,.4)}
`;

/** Listening, starting or in typing-test mode (an error or off state lets the operator start again). */
function isActive(): boolean {
  return status.state === 'starting' || status.state === 'listening' || status.state === 'textonly';
}

function engineLabel(): string {
  return vt(prefs.engine === 'online' ? 'voice.engine.name.online' : 'voice.engine.name.local');
}

function statusLine(): { text: string; err: boolean } {
  switch (status.state) {
    case 'off':
      return { text: vt('voice.status.off'), err: false };
    case 'starting':
      return { text: vt('voice.status.starting'), err: false };
    case 'listening':
      return { text: vt('voice.status.listening', { engine: engineLabel() }) + (status.backend === 'main' ? ' ' + vt('voice.worker.main') : ''), err: false };
    case 'textonly':
      return { text: vt('voice.status.textonly', { reason: reasonText(status.reason) }), err: true };
    case 'error':
      return { text: vt('voice.status.error', { reason: reasonText(status.reason) }), err: true };
  }
}
function reasonText(r?: string): string {
  switch (r) {
    case 'nomic':
      return vt('voice.err.nomic');
    case 'denied':
      return vt('voice.err.denied');
    case 'model':
      return vt('voice.err.model', { lang: vt(prefs.lang === 'sw' ? 'voice.lang.sw' : 'voice.lang.en') });
    case 'online':
      return vt('voice.err.online');
    case 'studio':
      return vt('voice.err.studio');
    default:
      return '';
  }
}

function micOptions(): string {
  const studio = ctx.info?.audioDevice ? `<option value="studio">${esc(vt('voice.mic.studio'))}</option>` : '';
  const list = inputs
    .filter((d) => d.deviceId !== 'default' && d.deviceId !== 'communications')
    .map((d, i) => `<option value="${esc(d.deviceId)}">${esc(d.label || `${vt('voice.mic')} ${i + 1}`)}</option>`)
    .join('');
  return `<option value="">${esc(vt('voice.mic.default'))}</option>${studio}${list}`;
}

function render(): void {
  if (!root) return;
  const on_ = isActive();
  const online = prefs.engine === 'online';
  const line = statusLine();
  const keep = (id: string): string => {
    const el = root?.querySelector<HTMLInputElement>(`#${id}`);
    return el ? el.value : '';
  };
  const testValue = keep('vxTest');
  root.innerHTML = `<div class="vx">
    <div class="row"><h4>${esc(vt('voice.title'))}</h4>${online ? `<span class="badge">${esc(vt('voice.online.badge'))}</span>` : ''}</div>
    <div class="row">
      <label>${esc(vt('voice.mic'))}<select id="vxMic" ${on_ ? 'disabled' : ''}>${micOptions()}</select></label>
      <label>${esc(vt('voice.lang'))}<select id="vxLang" ${on_ ? 'disabled' : ''}><option value="en">${esc(vt('voice.lang.en'))}</option><option value="sw">${esc(vt('voice.lang.sw'))}</option></select></label>
    </div>
    <div class="row">
      <label>${esc(vt('voice.engine'))}<select id="vxEngine" ${on_ ? 'disabled' : ''}><option value="local">${esc(vt('voice.engine.local'))}</option><option value="online">${esc(vt('voice.engine.online'))} (${esc(vt('voice.online.badge'))})</option></select></label>
    </div>
    ${online ? `<label class="row" style="flex-direction:row;color:var(--warn,#e5a93a)"><input type="checkbox" id="vxOnlineOk" ${onlineConfirmed ? 'checked' : ''} ${on_ ? 'disabled' : ''}> ${esc(vt('voice.online.confirm'))}</label><div class="status err">${esc(vt('voice.online.warn'))}</div>` : ''}
    <div class="row"><button id="vxToggle" class="${on_ ? 'on' : 'primary'}" data-vx="toggle">${esc(vt(on_ ? 'voice.off' : 'voice.on'))}</button>
      <span>${esc(vt('voice.level'))}</span><div class="meter"><i id="vxMeter"></i></div></div>
    <div class="status ${line.err ? 'err' : ''}" id="vxStatus">${esc(line.text)}</div>
    <div><h4>${esc(vt('voice.heard'))}</h4><div class="heard" id="vxHeard">${heardText ? esc(heardText) : `<span class="empty">${esc(vt('voice.heard.none'))}</span>`}</div></div>
    <div class="row"><label>${esc(vt('voice.test'))}<input id="vxTest" type="text" placeholder="${esc(vt('voice.test.hint'))}" value="${esc(testValue)}"></label><button data-vx="test">${esc(vt('voice.test.go'))}</button></div>
  </div>`;
  root.querySelector<HTMLSelectElement>('#vxMic')!.value = prefs.deviceId;
  root.querySelector<HTMLSelectElement>('#vxLang')!.value = prefs.lang;
  root.querySelector<HTMLSelectElement>('#vxEngine')!.value = prefs.engine;
}

function setHeard(text: string, final: boolean): void {
  heardText = text.slice(-400);
  pushTranscript(text, final); // merged: feeds the Detections panel
  const el = root?.querySelector<HTMLElement>('#vxHeard');
  if (el) {
    el.textContent = heardText;
    el.classList.toggle('partial', !final);
  }
}

async function refreshInputs(): Promise<void> {
  try {
    inputs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput');
  } catch {
    inputs = [];
  }
  if (root && status.state === 'off') render();
}

async function toggle(): Promise<void> {
  if (!controller) return;
  if (controller.isOn || isActive()) {
    controller.stop();
    return;
  }
  let deviceId: string | null = prefs.deviceId || null;
  let lineInput = false;
  if (prefs.deviceId === 'studio') {
    await refreshInputs();
    const match = ctx.info?.audioDevice ? pickInput(ctx.info.audioDevice, inputs.map((d) => ({ deviceId: d.deviceId, label: d.label }))) : null;
    if (!match) {
      status = { state: 'error', reason: 'studio' };
      render();
      return;
    }
    deviceId = match.deviceId;
    lineInput = true;
  }
  await controller.start({
    deviceId,
    lineInput,
    lang: prefs.lang,
    engine: prefs.engine,
    onlineConfirmed,
    threshold: 0.6, // cards come from the Detections panel, which has its own slider
  });
}

function onClick(e: MouseEvent): void {
  const el = (e.target as HTMLElement).closest<HTMLElement>('[data-vx]');
  if (!el) return;
  const act = el.dataset.vx;
  if (act === 'toggle') void toggle();
  else if (act === 'test') {
    const input = root?.querySelector<HTMLInputElement>('#vxTest');
    const text = input?.value.trim() ?? '';
    if (text && controller) controller.feedText(text, true);
  }
}

function onChange(e: Event): void {
  const el = e.target as HTMLInputElement | HTMLSelectElement;
  if (el.id === 'vxMic') prefs.deviceId = el.value;
  else if (el.id === 'vxLang') prefs.lang = el.value === 'sw' ? 'sw' : 'en';
  else if (el.id === 'vxEngine') {
    prefs.engine = el.value === 'online' ? 'online' : 'local';
    onlineConfirmed = false;
    render();
  } else if (el.id === 'vxOnlineOk') onlineConfirmed = (el as HTMLInputElement).checked;
  else return;
  savePrefs();
}

function mountPoint(host?: HTMLElement | null): HTMLElement {
  const given = host ?? document.getElementById('voiceBody');
  if (given) return given;
  // No place was prepared by the operator page: use a small floating panel with its own open/close button.
  const btn = document.createElement('button');
  btn.textContent = vt('voice.title');
  btn.style.cssText = 'position:fixed;right:12px;bottom:12px;z-index:49;padding:4px 8px;border-radius:4px;border:1px solid var(--edge,#3f4148);background:var(--ctl,#3b3c41);color:var(--text,#dedfe3);font:12px var(--ui,system-ui,sans-serif);cursor:pointer';
  const panel = document.createElement('div');
  panel.className = 'vx-float';
  panel.hidden = true;
  btn.addEventListener('click', () => {
    panel.hidden = !panel.hidden;
    btn.style.display = panel.hidden ? '' : 'none';
  });
  const close = document.createElement('button');
  close.textContent = '×';
  close.setAttribute('aria-label', vt('voice.dismiss'));
  close.style.cssText = 'float:right;background:none;border:0;color:inherit;font-size:16px;cursor:pointer';
  close.addEventListener('click', () => btn.click());
  const body = document.createElement('div');
  panel.append(close, body);
  document.body.append(btn, panel);
  return body;
}

/** Call once from the operator entry. Optional `host` = an element to fill; default `#voiceDock`, else a floating panel. */
export function initVoice(host?: HTMLElement | null): void {
  if (root) return;
  if (!document.getElementById('vxStyle')) {
    const style = document.createElement('style');
    style.id = 'vxStyle';
    style.textContent = STYLE;
    document.head.appendChild(style);
  }
  // Top: the speech engine (the normal way). Below: the in-browser backup, shown and usable only when chosen.
  const mount = mountPoint(host);
  const speechHost = document.createElement('div');
  root = document.createElement('div');
  mount.append(speechHost, root);
  controller = new VoiceController(
    {
      workerUrl: '../voice/worker.js',
      loadPacks,
      vendor: { script: '../voice/vendor/vosk.js', models: { en: '../voice/models/vosk-en.tar.gz', sw: '../voice/models/vosk-sw.tar.gz' } },
    },
    {
      onLevel: (l) => {
        const m = root?.querySelector<HTMLElement>('#vxMeter');
        if (m) m.style.width = `${Math.round(l * 100)}%`;
      },
      onHeard: setHeard,
      onSuggest: () => undefined, // one place for cards: the Detections panel
      onStatus: (s) => {
        const wasOff = status.state === 'off';
        status = s;
        const label = root?.querySelector<HTMLElement>('#vxStatus');
        // Redraw everything only when the on/off state changed (the selects are locked while listening).
        if (wasOff !== (s.state === 'off') || !label) render();
        else {
          const line = statusLine();
          label.textContent = line.text;
          label.classList.toggle('err', line.err);
        }
      },
    },
  );
  root.addEventListener('click', onClick);
  root.addEventListener('change', onChange);
  root.addEventListener('input', onChange);
  root.addEventListener('keydown', (e) => {
    if ((e.target as HTMLElement).id === 'vxTest' && e.key === 'Enter') {
      e.preventDefault();
      root?.querySelector<HTMLElement>('[data-vx="test"]')?.click();
    }
  });
  navigator.mediaDevices?.addEventListener?.('devicechange', () => void refreshInputs());
  on('lang', render);
  on('info', () => {
    if (status.state === 'off') render();
  });
  render();
  initSpeech(speechHost, (engine) => {
    if (root) root.hidden = engine !== 'browser';
    if (engine !== 'browser') controller?.stop();
  });
  void refreshInputs();
  window.addEventListener('beforeunload', () => controller?.stop());
}
