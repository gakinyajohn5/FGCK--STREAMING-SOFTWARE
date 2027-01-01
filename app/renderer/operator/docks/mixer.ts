/**
 * Audio mixer dock.
 *  - Microphone: a REAL level meter from the sound device chosen in Settings > Audio (Web Audio, matched by label).
 *  - Master: REAL volume and mute (saved in the app extras; the sound backend applies them to the stream).
 *    Its meter is an estimate: the microphone level after the master volume and mute.
 * Music / Aux was a sample channel that is not connected to anything, so it is gone (a note says so).
 */
import { $, api, ctx, esc, on } from '../core/ctx';
import { t } from '../core/i18n';
import { icon } from '../core/icons';
import { MicMeter, type MeterReading } from '../core/micMeter';
import { prefs } from '../core/prefs';
import { servicesApi } from '../core/services';
import { activeScene, onSceneChange, setSourceProps } from './scenes';
import { initAudioPanel } from './audioPanel';
import { readTone } from '../../../shared/tone';

export const toDb = (v: number): string => (v <= 0 ? '-∞ dB' : `${(20 * Math.log10(v / 100)).toFixed(1)} dB`);

let meter: MicMeter;
let pfl = '';
const pflButton = (id: string): string => `<button type="button" class="pfl" data-pfl="${id}" aria-pressed="${pfl === id}" title="Hear on headphones">PFL</button>`;
interface MixPreset { name: string; volume: number; muted: boolean; pan: number; low: number; mid: number; high: number; videos: { id: string; volume: number; muted: boolean }[] }
const PRESETS = 'mixer.presets.v1';
function initPresets(root: HTMLElement): void {
  const box = Object.assign(document.createElement('div'), { className: 'mix-presets' });
  const name = Object.assign(document.createElement('input'), { placeholder: 'Preset name', maxLength: 30, ariaLabel: 'Preset name' });
  const save = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Save preset' });
  const list = document.createElement('div');
  let presets: MixPreset[] = [];
  try { const raw: unknown = JSON.parse(localStorage.getItem(PRESETS) ?? '[]'); if (Array.isArray(raw)) presets = raw as MixPreset[]; } catch { /* none saved */ }
  const keep = () => { try { localStorage.setItem(PRESETS, JSON.stringify(presets)); } catch { /* not remembered */ } };
  const apply = (p: MixPreset) => {
    // A disabled master fader means the sound is locked while live.
    const locked = root.querySelector<HTMLInputElement>('[data-vol="master"]')?.disabled;
    if (!locked) void api.setExtras({ mixer: { volume: p.volume, muted: p.muted, pan: p.pan, low: p.low, mid: p.mid, high: p.high } });
    const here = activeScene().sources;
    for (const v of p.videos) if (here.some((s) => s.id === v.id && !s.locked)) setSourceProps(v.id, { volume: v.volume, muted: v.muted });
  };
  const draw = () => list.replaceChildren(...presets.map((p) => {
    const row = Object.assign(document.createElement('div'), { className: 'design-tile' });
    const use = Object.assign(document.createElement('button'), { type: 'button', textContent: p.name, onclick: () => apply(p) });
    const del = Object.assign(document.createElement('button'), { type: 'button', textContent: '×', title: `Delete ${p.name}`, onclick: () => { presets = presets.filter((x) => x !== p); keep(); draw(); } });
    row.append(use, del);
    return row;
  }));
  save.onclick = () => {
    const m = ctx.extras.mixer, tone = readTone(m);
    const videos = activeScene().sources.filter((s) => s.type === 'media' || (s.type as string) === 'video-online').map((s) => ({ id: s.id, volume: Number(s.props.volume ?? 1), muted: s.props.muted === true }));
    const item: MixPreset = { name: name.value.trim() || `Preset ${presets.length + 1}`, volume: m.volume, muted: m.muted, ...tone, videos };
    presets = [...presets.filter((x) => x.name !== item.name), item].slice(-10);
    name.value = '';
    keep();
    draw();
  };
  box.append(name, save, list);
  root.append(box);
  draw();
}
const HEADING = 'margin:10px 0 4px;font-size:11px;font-weight:700;color:var(--muted);border-bottom:1px solid var(--line)';
const SCALE = '<div class="scale" aria-hidden="true"><span>-60</span><span>-40</span><span>-20</span><span>0 dB</span></div>';
const peaks: Record<string, { level: number; at: number }> = {};
let lastApply = '';

const meterMessage = (r: MeterReading): string => {
  const name = ctx.info?.audioDevice ?? '';
  switch (r.status) {
    case 'nodevice': return t('op.mix.micChoose');
    case 'opening': return t('op.mix.micWaiting');
    case 'denied': return t('op.mix.micDenied');
    case 'notfound': return t('op.mix.micNotFound', { name });
    case 'failed': return t('op.mix.micFailed');
    case 'live': return t('op.mix.micLive');
    default: return t('op.mix.micChoose');
  }
};

function micRow(): string {
  const device = ctx.info?.audioDevice ?? '';
  return `<div class="ch" data-ch="mic">
    <div class="cn">${esc(t('op.mix.mic'))}<small>${esc(device || t('op.mix.noDevice'))}</small></div>
    ${pflButton('mic')}
    <div class="meter" title="${esc(t('op.mix.meterTip'))}" role="meter" aria-label="${esc(t('op.mix.mic'))}" aria-valuemin="-60" aria-valuemax="0"><i data-meter="mic"></i><b></b></div>${SCALE}
    <div class="db" data-db="mic">--</div>
    <div class="mstate" data-mstate="mic"></div>
  </div>`;
}

function masterRow(): string {
  const m = ctx.extras.mixer;
  const name = t('op.mix.master');
  return `<div class="ch" data-ch="master">
    <div class="cn">${esc(name)}<small data-apply title="${esc(t('op.mix.statusTip'))}">${esc(lastApply)}</small></div>
    ${pflButton('master')}
    <div class="meter" title="${esc(t('op.mix.masterMeterTip'))}"><i data-meter="master"></i><b></b></div>${SCALE}
    <div class="db" data-db="master">${m.muted ? esc(t('op.mix.muted')) : toDb(m.volume)}</div>
    <div class="fader">
      <button class="${m.muted ? 'muted' : ''}" data-mute="master" aria-label="${esc((m.muted ? t('op.mix.unmute') : t('op.mix.mute')) + ' ' + name)}" aria-pressed="${m.muted}" title="${esc(m.muted ? t('op.mix.unmute') : t('op.mix.mute'))}">${icon(m.muted ? 'mute' : 'speaker')}</button>
      <input type="range" min="0" max="100" value="${m.volume}" data-vol="master" aria-label="${esc(name + ' ' + t('op.mix.volume'))}">
      <output>${m.volume}%</output>
    </div>
  </div>`;
}

/** One channel for each video or sound source in the active scene (this is the projector sound). */
function sourceRows(): string {
  return activeScene().sources.filter((s) => s.type === 'media' || (s.type as string) === 'video-online').map((s) => {
    const vol = Math.round(Math.max(0, Math.min(1, Number(s.props.volume ?? 1))) * 100);
    const muted = s.props.muted === true;
    return `<div class="ch"><div class="cn">${esc(s.name)}</div><div class="db">${muted ? esc(t('op.mix.muted')) : toDb(vol)}</div>
      <div class="fader"><button data-smute="${esc(s.id)}" data-on="${muted}" class="${muted ? 'muted' : ''}" aria-label="${esc(`Mute ${s.name}`)}" aria-pressed="${muted}" ${s.locked ? 'disabled' : ''}>${icon(muted ? 'mute' : 'speaker')}</button>
      <input type="range" min="0" max="100" value="${vol}" data-svol="${esc(s.id)}" aria-label="${esc(`${s.name} volume`)}" ${s.locked ? 'disabled' : ''}><output>${vol}%</output></div></div>`;
  }).join('');
}

let sig = '';
export function renderMixer(): void {
  const m = ctx.extras.mixer;
  const root = $('mixer');
  const top = root.querySelector<HTMLElement>('#mixTop')!;
  const bottom = root.querySelector<HTMLElement>('#mixBottom')!;
  // Do not rebuild while the operator is dragging a fader. (The pan, EQ and headphone controls are never rebuilt.)
  if ((top.contains(document.activeElement) || bottom.contains(document.activeElement)) && document.activeElement?.tagName === 'INPUT') {
    const master = root.querySelector<HTMLInputElement>('[data-vol="master"]');
    if (master && document.activeElement !== master) master.value = String(m.volume);
    return;
  }
  const upper = `<div class="mix">${micRow()}<h4 style="${HEADING}">Going out (stream and recording)</h4>${masterRow()}</div>`;
  const videos = sourceRows();
  const lower = `${videos ? `<h4 style="${HEADING}">Videos (projector sound)</h4><div class="mix">${videos}</div>` : ''}<p class="hint">${esc(t('op.mix.noMusic'))}</p>`;
  if (upper + lower === sig) return;
  sig = upper + lower;
  top.innerHTML = upper;
  bottom.innerHTML = lower;
  paint(meter.current);
}

/** Moves the meter bars and the numbers without rebuilding the dock. */
function paint(r: MeterReading): void {
  const root = $('mixer');
  const m = ctx.extras.mixer;
  const gainDb = m.volume <= 0 ? -Infinity : 20 * Math.log10(m.volume / 100);
  const live = r.status === 'live' && r.db !== null;
  const bar = (id: string, level: number) => {
    const el = root.querySelector<HTMLElement>(`[data-meter="${id}"]`);
    if (!el) return;
    const v = Math.max(0, Math.min(1, level)), now = performance.now();
    el.style.clipPath = `inset(${100 - v * 100}% 0 0 0)`;
    // Peak marker: holds for 1.5 s so a short shout can still be seen.
    if (!peaks[id] || v >= peaks[id].level || now - peaks[id].at > 1500) peaks[id] = { level: v, at: now };
    const mark = el.nextElementSibling as HTMLElement | null;
    if (mark) { mark.style.bottom = `${peaks[id].level * 100}%`; mark.hidden = peaks[id].level === 0; }
  };
  bar('mic', live ? r.level : 0);
  const masterDb = live && !m.muted ? (r.db as number) + gainDb : -60;
  bar('master', live ? Math.max(0, (masterDb + 60) / 60) : 0);
  const micDb = root.querySelector<HTMLElement>('[data-db="mic"]');
  if (micDb) micDb.textContent = live ? `${Math.round(r.db as number)} dB` : '--';
  const state = root.querySelector<HTMLElement>('[data-mstate="mic"]');
  if (state && state.textContent !== meterMessage(r)) state.textContent = meterMessage(r);
  root.querySelector('[data-ch="mic"] .meter')?.setAttribute('aria-valuenow', live ? String(Math.round(r.db as number)) : '-60');
}

/** Starts or stops the meter to match the chosen device, the Settings switch and whether the dock is shown. */
function syncMeter(): void {
  const wanted = prefs.meter && prefs.docks.mixer;
  if (!wanted) {
    if (meter.current.status !== 'off') meter.stop();
    return;
  }
  void meter.start(ctx.info?.audioDevice ?? null);
}

let applyTimer: number | undefined;
function refreshApplyNote(): void {
  window.clearTimeout(applyTimer);
  applyTimer = window.setTimeout(() => {
    void servicesApi()
      ?.getMixerStatus()
      .then((r) => {
        if (!r.ok) return;
        const how = r.value.lastApply === 'live' ? 'op.mix.how.live' : r.value.lastApply === 'restart' ? 'op.mix.how.restart' : r.value.lastApply === 'idle' ? 'op.mix.how.idle' : '';
        lastApply = how ? t('op.mix.applying', { how: t(how) }) : '';
        const el = $('mixer').querySelector<HTMLElement>('[data-apply]');
        if (el) el.textContent = lastApply;
        sig = ''; // the next full render keeps the note
      })
      .catch(() => undefined);
  }, 350);
}

export function initMixer(): void {
  meter = new MicMeter((r) => paint(r));
  const root = $('mixer');
  let timer: number | undefined;
  root.innerHTML = '<div id="mixTop"></div><div id="mixAudio"></div><div id="mixBottom"></div>';
  initAudioPanel(root.querySelector<HTMLElement>('#mixAudio')!);
  const big = Object.assign(document.createElement('button'), { type: 'button', className: 'mix-big', textContent: 'Big mixer' });
  const bar = Object.assign(document.createElement('div'), { className: 'mix-title', title: 'Drag to move' });
  const min = Object.assign(document.createElement('button'), { type: 'button', textContent: '—', title: 'Minimise' });
  const shut = Object.assign(document.createElement('button'), { type: 'button', textContent: '×', title: 'Close' });
  bar.append(Object.assign(document.createElement('b'), { textContent: 'Audio mixer' }), min, shut);
  // Closing forgets the size and place; the next opening is half the screen again.
  const setBig = (v: boolean) => { root.classList.toggle('big', v); root.classList.remove('min'); root.style.cssText = ''; min.textContent = '—'; big.textContent = v ? 'Close big mixer' : 'Big mixer'; };
  shut.addEventListener('click', (e) => { e.stopPropagation(); setBig(false); });
  min.addEventListener('click', (e) => { e.stopPropagation(); const small = root.classList.toggle('min'); min.textContent = small ? '▢' : '—'; min.title = small ? 'Restore' : 'Minimise'; });
  bar.addEventListener('pointerdown', (e) => {
    if ((e.target as HTMLElement).closest('button')) return;
    const box = root.getBoundingClientRect(), dx = e.clientX - box.left, dy = e.clientY - box.top;
    bar.setPointerCapture(e.pointerId);
    bar.onpointermove = (m) => {
      root.style.left = `${Math.max(0, Math.min(window.innerWidth - 120, m.clientX - dx))}px`;
      root.style.top = `${Math.max(0, Math.min(window.innerHeight - 40, m.clientY - dy))}px`;
    };
    bar.onpointerup = bar.onpointercancel = () => { bar.onpointermove = null; };
  });
  root.append(bar);
  big.addEventListener('click', (e) => { e.stopPropagation(); setBig(!root.classList.contains('big')); });
  root.addEventListener('keydown', (e) => { if (e.key === 'Escape') setBig(false); });
  root.prepend(big);
  initPresets(root);
  const side = root.querySelector<HTMLElement>('.mix-presets')!;
  const tone = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Tone & headphones', className: 'mix-tone' });
  tone.addEventListener('click', (e) => { e.stopPropagation(); tone.setAttribute('aria-pressed', String(root.classList.toggle('tone'))); });
  side.prepend(big, tone);
  const paintPfl = () => root.querySelectorAll<HTMLElement>('[data-pfl]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.pfl === pfl)));
  root.addEventListener('pflstate', (e) => { pfl = (e as CustomEvent<string>).detail; paintPfl(); });
  root.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-pfl]');
    if (b) root.dispatchEvent(new CustomEvent('pfl', { detail: b.dataset.pfl }));
  });
  root.addEventListener('input', (e) => {
    const el = e.target as HTMLInputElement;
    const out = el.parentElement?.querySelector('output');
    if (out && el.type === 'range') out.textContent = `${el.value}%`;
    if (el.dataset.vol !== 'master') return;
    const v = Number(el.value);
    const db = root.querySelector<HTMLElement>('[data-db="master"]');
    if (db) db.textContent = ctx.extras.mixer.muted ? t('op.mix.muted') : toDb(v);
    window.clearTimeout(timer);
    timer = window.setTimeout(() => void api.setExtras({ mixer: { volume: v } }), 80);
  });
  root.addEventListener('change', (e) => {
    const el = e.target as HTMLInputElement;
    if (el.dataset.svol) {
      el.blur();
      setSourceProps(el.dataset.svol, { volume: Number(el.value) / 100 });
    }
    if (el.dataset.vol === 'master') {
      window.clearTimeout(timer);
      void api.setExtras({ mixer: { volume: Number(el.value) } });
    }
  });
  root.addEventListener('dblclick', (e) => {
    const el = e.target as HTMLInputElement;
    if (el.type !== 'range' || el.disabled) return;
    el.value = '100';
    for (const type of ['input', 'change']) el.dispatchEvent(new Event(type, { bubbles: true }));
  });
  root.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-mute="master"]');
    const sm = (e.target as HTMLElement).closest<HTMLElement>('[data-smute]');
    if (sm) setSourceProps(sm.dataset.smute!, { muted: sm.dataset.on !== 'true' });
    if (btn) void api.setExtras({ mixer: { muted: !ctx.extras.mixer.muted } });
  });
  on('extras', () => { renderMixer(); paint(meter.current); refreshApplyNote(); });
  on('info', () => { renderMixer(); syncMeter(); });
  on('prefs', syncMeter);
  on('lang', () => { sig = ''; renderMixer(); });
  window.addEventListener('beforeunload', () => meter.stop(false));
  // Render controls and channel labels before the first IPC extras event arrives.
  onSceneChange(renderMixer);
  renderMixer();
  syncMeter();
}
