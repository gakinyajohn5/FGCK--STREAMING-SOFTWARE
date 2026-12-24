/** Layers dock: what is drawn on the outputs. Eye = show/hide, lock = protects it from accidental clicks. */
import { registerActs } from '../core/acts';
import { openDialog } from '../core/dialogs';
import { $, ctx, esc, on, send } from '../core/ctx';
import { icon, type IconName } from '../core/icons';
import { t } from '../core/i18n';
import { showContextMenu } from '../core/menu';
import { prefs, savePrefs } from '../core/prefs';
import { toggleWords } from './centre';
import { actOnSource, setSourceProps, activeScene, moveSource, onSceneChange, selectedSource, type LayerAct } from './scenes';

type LayerId = 'test' | 'countdown' | 'ticker' | 'logo' | 'biglogo' | 'camera' | 'lyrics';
/** `name` and `readOnly` are string-table keys. */
interface LayerDef { id: LayerId; name: string; icon: IconName; hasProps?: boolean; readOnly?: string }

const LAYERS: LayerDef[] = [
  { id: 'test', name: 'op.layer.test', icon: 'pattern' },
  { id: 'countdown', name: 'op.layer.countdown', icon: 'clock', hasProps: true },
  { id: 'ticker', name: 'op.layer.ticker', icon: 'ticker', hasProps: true },
  { id: 'logo', name: 'op.layer.logo', icon: 'badge' },
  { id: 'biglogo', name: 'op.layer.biglogo', icon: 'image' },
  { id: 'lyrics', name: 'op.layer.lyrics', icon: 'text' },
];

let selected: LayerId = 'lyrics';
let rememberedTicker = '';

function isVisible(id: LayerId): boolean {
  const s = ctx.studio;
  switch (id) {
    case 'test': return s.overlays.testPattern;
    case 'countdown': return s.overlays.countdownEndMs > Date.now();
    case 'ticker': return s.overlays.tickerText !== '';
    case 'logo': return s.overlays.logoCorner;
    case 'biglogo': return s.overlays.logoFull;
    case 'camera': return s.screen.showCamera || s.stream.showCamera;
    case 'lyrics': return !(s.screen.blankText && s.stream.blankText);
  }
}

function setVisible(id: LayerId, show: boolean): void {
  const s = ctx.studio;
  switch (id) {
    case 'test': send({ type: 'APP_TEST_PATTERN', value: show }); break;
    case 'countdown': {
      if (!show) { send({ type: 'APP_COUNTDOWN', endMs: 0 }); break; }
      const m = Math.max(1, Math.min(180, Number($<HTMLInputElement>('countMin').value) || 10));
      send({ type: 'APP_COUNTDOWN', endMs: Date.now() + m * 60_000, pos: $<HTMLSelectElement>('countPos').value as 'corner' });
      break;
    }
    case 'ticker':
      if (!show) {
        rememberedTicker = s.overlays.tickerText || rememberedTicker;
        prefs.lastTicker = rememberedTicker;
        savePrefs();
        send({ type: 'APP_TICKER', text: '' });
      } else if (rememberedTicker) send({ type: 'APP_TICKER', text: rememberedTicker });
      else openDialog('wordsDialog');
      break;
    case 'logo': send({ type: 'APP_LOGO', logoCorner: show }); break;
    case 'biglogo': send({ type: 'APP_LOGO', logoFull: show }); break;
    case 'lyrics': if (show === isVisible('lyrics')) break; toggleWords(); break;
    case 'camera': break;
  }
}

const locked = (id: LayerId): boolean => prefs.layerLocks[id] === true;
function toggleEye(id: LayerId): void {
  const def = LAYERS.find((l) => l.id === id);
  if (!def || def.readOnly || locked(id)) return;
  setVisible(id, !isVisible(id));
}
function toggleLock(id: LayerId): void {
  prefs.layerLocks[id] = !locked(id);
  savePrefs();
  renderLayers();
}

/** The active scene's sources, top first. */
function renderSources(): void {
  const rows = [...activeScene().sources].reverse().map((s) => {
    const b = (act: LayerAct, label: string, text: string, off = false) => `<button class="tg" data-sa="${act}" title="${label}" aria-label="${esc(`${label} ${s.name}`)}" ${off ? 'disabled' : ''}>${text}</button>`;
    return `<li class="${s.visible ? '' : 'off'} ${selectedSource()?.id === s.id ? 'sel' : ''}" data-s="${esc(s.id)}" draggable="${!s.locked}" title="Drag to move up or down">
      <span class="ln"><span>${esc(s.name)}</span></span>
      ${s.type === 'media' || (s.type as string) === 'video-online' ? `<button class="tg snd" data-smute="${esc(s.id)}" aria-pressed="${s.props.muted === true}" aria-label="${esc(`${s.props.muted === true ? 'Unmute' : 'Mute'} ${s.name}`)}" title="${s.props.muted === true ? 'Unmute' : 'Mute'}">${icon(s.props.muted === true ? 'mute' : 'speaker')}</button>` : ''}
      ${b('eye', s.visible ? 'Hide' : 'Show', icon(s.visible ? 'eye' : 'eyeOff'), s.locked)}
      ${b('lock', s.locked ? 'Unlock' : 'Lock', icon(s.locked ? 'lock' : 'unlock'))}
    </li>`;
  }).join('');
  const host = $('layerSources');
  host.innerHTML = rows;
  host.querySelectorAll<HTMLButtonElement>('[data-smute]').forEach((btn) => btn.addEventListener('click', (e) => {
    e.stopPropagation();
    const source = activeScene().sources.find((x) => x.id === btn.dataset.smute);
    if (source && !source.locked) setSourceProps(source.id, { muted: source.props.muted !== true });
  }));
}

let lastHtml = '';
export function renderLayers(): void {
  if (ctx.studio.overlays.tickerText) rememberedTicker = ctx.studio.overlays.tickerText;
  const html = LAYERS.map((l) => {
    const vis = isVisible(l.id);
    const lk = locked(l.id);
    const eyeDisabled = !!l.readOnly || lk;
    const name = t(l.name);
    const state = l.id === 'ticker' && vis ? esc(ctx.studio.overlays.tickerText.slice(0, 24)) : '';
    return `<li class="${vis ? '' : 'off'} ${selected === l.id ? 'sel' : ''}" data-l="${l.id}" tabindex="0">
      <span class="ln">${icon(l.icon)}<span>${esc(name)}</span>${state ? `<span class="st">${state}</span>` : ''}</span>
      <button class="tg ${vis ? 'is-on' : ''}" data-act="layer-eye" data-l="${l.id}" ${eyeDisabled ? 'disabled' : ''} title="${l.readOnly ? esc(t(l.readOnly)) : lk ? t('op.layer.locked') : vis ? t('op.layer.hide') : t('op.layer.show')}" aria-label="${esc(`${vis ? t('op.layer.hide') : t('op.layer.show')} ${name}`)}" aria-pressed="${vis}">${icon(vis ? 'eye' : 'eyeOff')}</button>
      <button class="tg ${lk ? 'is-on' : ''}" data-act="layer-lock" data-l="${l.id}" title="${lk ? t('op.layer.unlock') : t('op.layer.lock')}" aria-label="${esc(`${lk ? t('op.layer.unlock') : t('op.layer.lock')} ${name}`)}" aria-pressed="${lk}">${icon(lk ? 'lock' : 'unlock')}</button>
    </li>`;
  }).join('');
  if (html === lastHtml) return;
  lastHtml = html;
  $('layers').innerHTML = html;
}

export function initLayers(): void {
  rememberedTicker = prefs.lastTicker;
  registerActs({
    'layer-eye': (el, e) => { e.stopPropagation(); toggleEye(el.dataset.l as LayerId); },
    'layer-lock': (el, e) => { e.stopPropagation(); toggleLock(el.dataset.l as LayerId); },
    'layer-props': () => openDialog('wordsDialog'),
  });
  $('layerSources').addEventListener('click', (e) => {
    const el = e.target as HTMLElement;
    const id = el.closest<HTMLElement>('li')?.dataset.s;
    if (id) actOnSource(id, (el.closest<HTMLElement>('[data-sa]')?.dataset.sa as LayerAct | undefined) ?? 'select');
  });
  const rows = $('layerSources');
  const rowId = (e: Event) => (e.target as HTMLElement).closest<HTMLElement>('li')?.dataset.s;
  rows.addEventListener('dragstart', (e) => e.dataTransfer?.setData('text/plain', rowId(e) ?? ''));
  rows.addEventListener('dragover', (e) => e.preventDefault());
  rows.addEventListener('drop', (e) => {
    e.preventDefault();
    const to = rowId(e), from = e.dataTransfer?.getData('text/plain');
    if (to && from) moveSource(from, to);
  });
  onSceneChange(renderSources);
  renderSources();
  const list = $('layers');
  const idOf = (e: Event) => (e.target as HTMLElement).closest<HTMLElement>('li')?.dataset.l as LayerId | undefined;
  list.addEventListener('click', (e) => {
    const id = idOf(e);
    if (id && !(e.target as HTMLElement).closest('button')) { selected = id; lastHtml = ''; renderLayers(); }
  });
  list.addEventListener('dblclick', (e) => {
    const id = idOf(e);
    if (id && LAYERS.find((l) => l.id === id)?.hasProps && !(e.target as HTMLElement).closest('button')) openDialog('wordsDialog');
  });
  list.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    const id = idOf(e);
    if (!id) return;
    selected = id;
    lastHtml = '';
    renderLayers();
    const def = LAYERS.find((l) => l.id === id) as LayerDef;
    showContextMenu(e.clientX, e.clientY, [
      { label: isVisible(id) ? t('op.layer.hide') : t('op.layer.show'), disabled: !!def.readOnly || locked(id), title: def.readOnly ? t(def.readOnly) : undefined, run: () => toggleEye(id) },
      { label: locked(id) ? t('op.layer.unlock') : t('op.layer.lock'), run: () => toggleLock(id) },
      ...(def.hasProps ? [{ label: t('op.layer.props'), run: () => openDialog('wordsDialog') }] : []),
    ]);
  });
  on('studio', renderLayers);
  on('lang', () => { lastHtml = ''; renderLayers(); });
  on('tick', renderLayers); // a countdown that ends hides its eye
  // Paint the initial layer list; waiting for the first studio event left this dock blank.
  renderLayers();
}
