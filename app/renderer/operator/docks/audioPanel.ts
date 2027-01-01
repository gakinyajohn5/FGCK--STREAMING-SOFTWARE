/**
 * Inside the Audio mixer dock: pan and EQ for the sound going out, and the headphone controls.
 * Going out is saved with the app (the feeder applies it). Headphone settings stay in this window;
 * whether Listen is on is never saved, so it always starts off.
 */
import { EQ_MAX, FLAT, readTone, type Tone } from '../../../shared/tone';
import { api, ctx, on } from '../core/ctx';
import { Headphones, type Level } from '../core/headphones';
import { PcCapture } from '../core/pcCapture';
import { t } from '../core/i18n';
import { readPc } from '../../../shared/pcAudio';
import { prefs } from '../core/prefs';
import { servicesApi } from '../core/services';

const KEY = 'headphones.v1';
export interface PhoneSettings extends Tone {
  volume: number; // 0 to 100
  device: string;
}
const PHONES_DEFAULT: PhoneSettings = { ...FLAT, volume: 50, device: '' };

export function readPhones(raw: unknown): PhoneSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    ...readTone(r),
    volume: typeof r.volume === 'number' && Number.isFinite(r.volume) ? Math.max(0, Math.min(100, Math.round(r.volume))) : PHONES_DEFAULT.volume,
    device: typeof r.device === 'string' ? r.device : '',
  };
}

const BANDS = [['pan', 'Pan (left / right)', -100, 100], ['low', 'Low', -EQ_MAX, EQ_MAX], ['mid', 'Middle', -EQ_MAX, EQ_MAX], ['high', 'High', -EQ_MAX, EQ_MAX]] as const;
const show = (band: keyof Tone, v: number): string =>
  band === 'pan' ? (v === 0 ? 'Centre' : `${Math.abs(v)}% ${v < 0 ? 'left' : 'right'}`) : `${v > 0 ? '+' : ''}${v} dB`;

const make = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}): HTMLElementTagNameMap[K] =>
  Object.assign(document.createElement(tag), props);

function slider(label: string, min: number, max: number, data: string): { row: HTMLElement; input: HTMLInputElement; out: HTMLOutputElement } {
  const row = make('label', { className: 'field' });
  const head = make('span');
  const out = make('output');
  head.append(`${label}: `, out);
  const input = make('input', { type: 'range', min: String(min), max: String(max), step: '1' });
  input.dataset.audio = data;
  input.setAttribute('aria-label', label);
  row.append(head, input);
  return { row, input, out };
}

export function initAudioPanel(root: HTMLElement): void {
  let phones: PhoneSettings;
  try { phones = readPhones(JSON.parse(localStorage.getItem(KEY) ?? 'null')); } catch { phones = readPhones(null); }
  const savePhones = () => { try { localStorage.setItem(KEY, JSON.stringify(phones)); } catch { /* not remembered */ } };
  const player = new Headphones();
  let asked = false; // Listen was pressed and not yet switched off

  // ---- Going out
  const goingOut = make('div');
  goingOut.setAttribute('role', 'group');
  goingOut.setAttribute('aria-label', 'Going out: pan and EQ');
  const outSliders = BANDS.map(([band, label, min, max]) => ({ band, ...slider(label, min, max, `out-${band}`) }));
  const outReset = make('button', { type: 'button', textContent: 'Reset Going out' });
  const lockNote = make('p', { className: 'hint', hidden: true, textContent: 'Locked while live: this computer’s video program cannot change the sound without stopping the stream or recording. Change it before you start.' });
  goingOut.append(...outSliders.map((s) => s.row), outReset, lockNote);

  // ---- Headphones
  const hp = make('div');
  hp.setAttribute('role', 'group');
  hp.setAttribute('aria-label', 'Headphones');
  const heading = make('h4', { textContent: 'Headphones (only you hear this)' });
  heading.style.cssText = 'margin:10px 0 4px;font-size:11px;font-weight:700;color:var(--muted);border-bottom:1px solid var(--line)';
  const listen = make('button', { type: 'button', textContent: 'Listen' });
  listen.setAttribute('aria-pressed', 'false');
  const status = make('p', { className: 'hint', textContent: 'Listen is off.' });
  const warning = make('p', { className: 'hint', textContent: 'Use headphones. Listening on loudspeakers can cause howling.' });
  const deviceRow = make('label', { className: 'field', textContent: 'Headphone device' });
  const device = make('select');
  deviceRow.append(device);
  const volume = slider('Volume', 0, 100, 'hp-volume');
  const hpSliders = BANDS.map(([band, label, min, max]) => ({ band, ...slider(label, min, max, `hp-${band}`) }));
  const hpReset = make('button', { type: 'button', textContent: 'Reset headphones' });
  hp.append(heading, listen, status, warning, deviceRow, volume.row, ...hpSliders.map((s) => s.row), hpReset);
  // ---- Computer sound. Always starts off, so notifications never reach the stream by surprise.
  const PC_KEY = 'pcAudio.v1';
  let pc = readPc(null);
  try { pc = { ...readPc(JSON.parse(localStorage.getItem(PC_KEY) ?? 'null')), on: false }; } catch { /* defaults */ }
  const capture = new PcCapture();
  const pcBox = make('div');
  pcBox.setAttribute('role', 'group');
  pcBox.setAttribute('aria-label', t('op.pc.title'));
  const pcButton = make('button', { type: 'button', textContent: t('op.pc.add') });
  pcButton.setAttribute('aria-pressed', 'false');
  const pcStatus = make('p', { className: 'hint', textContent: t('op.pc.hint') });
  const pcVolume = slider(t('op.pc.volume'), 0, 100, 'pc-volume');
  const pcDelay = slider(t('op.pc.delay'), 0, 2000, 'pc-delay');
  pcDelay.input.step = '10';
  pcBox.append(pcButton, pcStatus, pcVolume.row, pcDelay.row);
  root.append(goingOut, pcBox, hp);
  const pcPaint = () => {
    pcVolume.input.value = String(pc.volume); pcVolume.out.textContent = `${pc.volume}%`;
    pcDelay.input.value = String(pc.delay); pcDelay.out.textContent = `${pc.delay} ms`;
    pcButton.textContent = t(pc.on ? 'op.pc.remove' : 'op.pc.add');
    pcButton.setAttribute('aria-pressed', String(pc.on));
  };
  const pcSend = () => {
    pcPaint();
    void api.pcAudioSet(pc);
    try { localStorage.setItem(PC_KEY, JSON.stringify(pc)); } catch { /* not remembered */ }
  };
  const pcOff = (why: string) => { capture.stop(); pc.on = false; pcStatus.textContent = why; pcSend(); };
  pcButton.addEventListener('click', async () => {
    if (pc.on) return pcOff(t('op.pc.hint'));
    pcButton.disabled = true;
    off(t('op.pc.noListen')); // Listen would be captured again and heard twice
    const problem = await capture.start(() => pcOff(t('op.pc.stopped')));
    pcButton.disabled = false;
    if (problem) { pcStatus.textContent = problem; return; }
    pc.on = true;
    pcStatus.textContent = t('op.pc.on');
    pcSend();
  });
  pcVolume.input.addEventListener('input', () => { pc.volume = Number(pcVolume.input.value); pcSend(); });
  pcDelay.input.addEventListener('input', () => { pc.delay = Number(pcDelay.input.value); pcSend(); });
  pcPaint();
  pcSend(); // a reloaded window starts with computer sound off in the main program too

  // The mixer dock has its own handlers for faders; these controls are not theirs.
  for (const type of ['input', 'change', 'click', 'dblclick']) root.addEventListener(type, (e) => e.stopPropagation());

  const outLevel = (): Level => {
    const m = ctx.extras.mixer;
    return { gain: m.muted ? 0 : m.volume / 100, ...readTone(m) };
  };
  let source: 'mic' | 'master' = 'master';
  const tellPfl = () => root.parentElement?.dispatchEvent(new CustomEvent('pflstate', { detail: asked ? source : '' }));
  // PFL on the microphone is pre-fader: master volume, mute and EQ are left out.
  const feed = () => player.set(source === 'mic' ? { gain: 1, ...FLAT } : outLevel(), { gain: phones.volume / 100, pan: phones.pan, low: phones.low, mid: phones.mid, high: phones.high });

  const paintOut = () => {
    for (const s of outSliders) {
      const v = readTone(ctx.extras.mixer)[s.band];
      if (document.activeElement !== s.input) s.input.value = String(v);
      s.out.textContent = show(s.band, Number(s.input.value));
    }
  };
  const paintPhones = () => {
    volume.input.value = String(phones.volume);
    volume.out.textContent = `${phones.volume}%`;
    for (const s of hpSliders) {
      s.input.value = String(phones[s.band]);
      s.out.textContent = show(s.band, phones[s.band]);
    }
  };

  let sendTimer: number | undefined;
  let pending: Partial<Tone> = {};
  const sendOut = (change: Partial<Tone>) => {
    Object.assign(pending, change);
    window.clearTimeout(sendTimer);
    sendTimer = window.setTimeout(() => {
      const mixer = pending;
      pending = {};
      void api.setExtras({ mixer });
    }, 80);
  };
  for (const s of outSliders) {
    s.input.addEventListener('input', () => {
      const v = Number(s.input.value);
      s.out.textContent = show(s.band, v);
      sendOut({ [s.band]: v });
    });
    s.input.addEventListener('dblclick', () => { s.input.value = '0'; s.input.dispatchEvent(new Event('input', { bubbles: true })); });
  }
  outReset.addEventListener('click', () => {
    window.clearTimeout(sendTimer);
    pending = {};
    for (const s of outSliders) { s.input.value = '0'; s.out.textContent = show(s.band, 0); }
    void api.setExtras({ mixer: { volume: 100, ...FLAT } }); // mute is left as it is
  });

  const hpChanged = () => { paintPhones(); feed(); savePhones(); };
  volume.input.addEventListener('input', () => { phones.volume = Number(volume.input.value); hpChanged(); });
  for (const s of hpSliders) {
    s.input.addEventListener('input', () => { phones[s.band] = Number(s.input.value); hpChanged(); });
    s.input.addEventListener('dblclick', () => { phones[s.band] = 0; hpChanged(); });
  }
  hpReset.addEventListener('click', () => { phones = { ...PHONES_DEFAULT, device: phones.device }; hpChanged(); });

  const off = (why = 'Listen is off.') => {
    asked = false;
    player.stop();
    listen.textContent = 'Listen';
    listen.setAttribute('aria-pressed', 'false');
    listen.classList.remove('muted');
    status.textContent = why;
    tellPfl();
  };
  let microphone: string | null = null;
  const start = async () => {
    if (pc.on) { status.textContent = t('op.pc.noListen'); return; }
    asked = true;
    microphone = ctx.info?.audioDevice ?? null;
    listen.textContent = 'Stop listening';
    listen.setAttribute('aria-pressed', 'true');
    status.textContent = 'Starting…';
    tellPfl();
    feed();
    const problem = await player.start(microphone, phones.device);
    if (!asked) return;
    if (problem) off(problem);
    else if (player.on) status.textContent = source === 'mic' ? 'PFL: microphone before the fader.' : ctx.extras.mixer.muted ? 'Listening. Going out is muted, so you hear silence.' : 'Listening.';
  };
  listen.addEventListener('click', () => { if (asked) off(); else { source = 'master'; void start(); } });
  root.parentElement?.addEventListener('pfl', (e) => {
    const next = (e as CustomEvent<'mic' | 'master'>).detail;
    if (asked && source === next) return off();
    source = next;
    void start();
  });

  const listDevices = async () => {
    const outputs = (await navigator.mediaDevices?.enumerateDevices() ?? []).filter((d) => d.kind === 'audiooutput' && d.deviceId !== 'default' && d.deviceId !== 'communications');
    device.replaceChildren(new Option('Computer’s default', ''), ...outputs.map((d, i) => new Option(d.label || `Sound output ${i + 1}`, d.deviceId)));
    // A saved device that is not plugged in stays selected, so Listen fails instead of using the speakers.
    if (phones.device && !outputs.some((d) => d.deviceId === phones.device)) device.add(new Option('Saved device (not connected)', phones.device));
    device.value = phones.device;
  };
  device.addEventListener('change', () => { phones.device = device.value; savePhones(); if (asked) off('Headphone device changed. Press Listen again.'); });
  // Unplugging headphones can move the sound to the loudspeakers: stop at once.
  navigator.mediaDevices?.addEventListener('devicechange', () => {
    if (asked) off('A sound device was plugged in or removed, so Listen was switched off.');
    void listDevices().catch(() => undefined);
  });

  const lock = async () => {
    let locked = false;
    if (ctx.info?.feedRunning) {
      const r = await servicesApi()?.getMixerStatus().catch(() => null);
      locked = !!r && r.ok && !r.value.liveControl;
    }
    lockNote.hidden = !locked;
    for (const el of [outReset, ...outSliders.map((s) => s.input)]) el.disabled = locked;
    const master = root.parentElement?.querySelectorAll<HTMLInputElement | HTMLButtonElement>('[data-ch="master"] input, [data-ch="master"] button') ?? [];
    master.forEach((el) => { el.disabled = locked; });
  };

  on('extras', () => { paintOut(); feed(); void lock(); });
  on('info', () => {
    if (asked && (ctx.info?.audioDevice ?? null) !== microphone) off('The microphone changed. Press Listen again.');
    void lock();
  });
  on('prefs', () => { if (asked && !prefs.docks.mixer) off(); });
  window.addEventListener('beforeunload', () => player.stop());
  paintOut();
  paintPhones();
  void listDevices().catch(() => undefined);
}
