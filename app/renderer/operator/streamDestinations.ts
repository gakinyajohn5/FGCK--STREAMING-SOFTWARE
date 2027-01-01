/** Settings, Stream: one card per platform. A saved key is never sent back to this window. */
import { PLATFORM_IDS, PLATFORMS, uploadMbps, validServer, type PlatformId } from '../../../host/destinations';
import type { RunnerState } from '../../../host/streamRunner';
import { api, ctx, note } from './core/ctx';
import { t } from './core/i18n';

interface Card {
  on: HTMLInputElement;
  server: HTMLInputElement;
  key: HTMLInputElement;
  show: HTMLButtonElement;
  state: HTMLElement;
  status: HTMLElement;
  warn: HTMLElement;
}
const cards = new Map<PlatformId, Card>();
const live = new Map<PlatformId, { state: RunnerState; lastError: string | null }>();
let upload: HTMLElement | null = null;

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}): HTMLElementTagNameMap[K] =>
  Object.assign(document.createElement(tag), props);
const field = (text: string, ...inputs: HTMLElement[]): HTMLElement => {
  const label = el('label', { className: 'field' });
  const row = el('span', { className: 'row' });
  row.append(...inputs);
  label.append(text, row);
  return label;
};
function hide(card: Card): void {
  card.key.type = 'password';
  card.show.textContent = t('op.dest.show');
}
export function clearTypedKeys(): void {
  for (const card of cards.values()) {
    card.key.value = '';
    hide(card);
  }
}

export function initDestinations(root: HTMLElement): void {
  upload = el('p', { className: 'hint' });
  root.append(upload);
  for (const id of PLATFORM_IDS) {
    const box = el('fieldset');
    const on = el('input', { type: 'checkbox' });
    const onLabel = el('label', { className: 'check' });
    onLabel.append(on, ` ${t('op.dest.on')}`);
    const server = el('input', { type: 'text', autocomplete: 'off', spellcheck: false, placeholder: 'rtmps://…', readOnly: !!PLATFORMS[id].fixed });
    const key = el('input', { type: 'password', autocomplete: 'off', spellcheck: false, placeholder: t('op.dest.paste') });
    const show = el('button', { type: 'button', className: 'plain', textContent: t('op.dest.show') });
    const save = el('button', { type: 'button', className: 'plain', textContent: t('op.dest.save') });
    const forget = el('button', { type: 'button', className: 'plain small', textContent: t('op.dest.forget') });
    const state = el('p', { className: 'hint' });
    const status = el('p', { className: 'hint' });
    const warn = el('p', { className: 'hint' });
    const card = { on, server, key, show, state, status, warn };
    cards.set(id, card);

    on.onchange = () => void api.setDestination(id, { on: on.checked });
    server.onchange = () => void api.setDestination(id, { server: server.value });
    // Show works only on what is being typed now: the field is emptied once the key is saved.
    show.onclick = () => {
      if (key.type !== 'password') return hide(card);
      key.type = 'text';
      show.textContent = t('op.dest.hide');
    };
    save.onclick = async () => {
      const value = key.value;
      key.value = ''; // the window never keeps the key
      hide(card);
      if (!PLATFORMS[id].fixed) await api.setDestination(id, { server: server.value });
      const r = await api.setStreamKey(id, value);
      note(r.stored ? t('op.set.keySaved') : r.keyStorage === 'session' ? t('op.set.keySession') : t('op.set.keyFirstSave'));
    };
    forget.onclick = async () => {
      if (!confirm(t('op.set.keyForgotConfirm'))) return;
      await api.forgetStreamKey(id);
      note(t('op.set.keyForgot'), 5000);
    };
    // YouTube and Facebook have one known address, so there is nothing to show or type.
    const address = PLATFORMS[id].fixed ? [] : [field(t('op.dest.server'), server)];
    box.append(el('legend', { textContent: PLATFORMS[id].name }), onLabel, ...address, field(t('op.dest.key'), key, show, save), state, forget, warn, status);
    root.append(box);
  }
  api.onEvent((event) => {
    if (event.type !== 'runner:status' || event.status.channel !== 'stream') return;
    live.clear();
    for (const d of event.status.destinations ?? []) live.set(d.id, d);
    renderDestinations();
  });
}

export function renderDestinations(): void {
  const info = ctx.info;
  if (!info || !upload) return;
  for (const d of info.destinations) {
    const card = cards.get(d.id)!;
    card.on.checked = d.on;
    if (document.activeElement !== card.server) card.server.value = d.server;
    card.state.textContent = d.hasKey ? t(info.keyStorage === 'session' ? 'op.set.keyState.session' : 'op.set.keyState.secure') : t('op.set.keyState.none');
    card.warn.textContent = d.server && !validServer(d.id, d.server) ? t('op.dest.bad') : /^rtmp:/i.test(d.server) ? t('op.dest.plain') : '';
    const s = live.get(d.id);
    card.status.textContent = `${t(`op.dest.state.${s?.state ?? 'idle'}`)}${s?.state === 'backoff' && s.lastError ? ` (${s.lastError})` : ''}`;
  }
  const n = info.destinations.filter((d) => d.on).length;
  upload.textContent = t('op.dest.upload', { n, need: uploadMbps(n), safe: Math.ceil(uploadMbps(n) * 1.5) });
}
