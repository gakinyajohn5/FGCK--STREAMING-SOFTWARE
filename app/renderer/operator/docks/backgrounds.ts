/**
 * Library > Backgrounds: swatches for the still backgrounds and the animated ones (they play on hover/selection).
 * "Use for" = Projector / Stream / Both. A click first PREVIEWS the background in the Preview box only
 * ("Preview first", on by default); "Take" then sends it to the live outputs. With "Preview first" off a click
 * goes live at once, as before. Double-click also takes.
 */
import { listBackgrounds } from '../../../../render/backgrounds';
import type { OutputTarget } from '../../../../types';
import { registerActs } from '../core/acts';
import { $, ctx, on, sendStudio } from '../core/ctx';
import { t } from '../core/i18n';
import { prefs, savePrefs } from '../core/prefs';
import { setPreviewBg } from './previews';
import { MotionPlayer, findMotion, listMotionBackgrounds } from '../../shared/motion';

type Target = OutputTarget; // 'screen' | 'stream' | 'both'
let target: Target = 'both';
let sig = '';
let preFirst = true;
let pending: { id: string; name: string } | null = null;

const TABS = ['sacred', 'tunnels', 'worship', 'static', 'mine'] as const;
let tab: (typeof TABS)[number] = 'sacred';
let players: MotionPlayer[] = [];

export function renderBackgrounds(): void {
  const s = ctx.studio;
  const isSel = (id: string) => (target === 'both' ? s.screen.bgId === id && s.stream.bgId === id : s[target].bgId === id);
  document.querySelectorAll<HTMLElement>('[data-act="bg-target"]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === target)));
  $('bgNote').textContent = ctx.extras.motion.enabled ? '' : t('op.bg.motionOff');
  const speed = $('bgSpeed') as HTMLSelectElement;
  speed.value = String(ctx.extras.motion.speed);
  speed.onchange = () => void window.studioApi?.setExtras({ motion: { speed: Number(speed.value) } });
  const bar = $('bgBar');
  bar.hidden = !pending;
  if (pending) {
    const where = t(target === 'screen' ? 'op.bg.projector' : target === 'stream' ? 'op.bg.stream' : 'op.bg.both');
    $('bgPending').textContent = t('op.bg.pending', { name: pending.name });
    $('bgTake').textContent = t('op.bg.takeTo', { where });
  }
  const key = [tab, target, s.screen.bgId, s.stream.bgId, pending?.id ?? '', preFirst].join('|');
  if (key === sig) return;
  sig = key;
  players.forEach((p) => p.stop());
  players = [];
  const tabs = document.createElement('div');
  tabs.className = 'bgtabs';
  tabs.append(...TABS.map((name) => {
    const b = document.createElement('button');
    b.textContent = name[0].toUpperCase() + name.slice(1);
    b.setAttribute('aria-pressed', String(name === tab));
    b.onclick = () => { tab = name; renderBackgrounds(); };
    return b;
  }));
  const card = (id: string, name: string, swatch: string) => {
    const b = document.createElement('button');
    b.className = `bgchip ${isSel(id) ? 'sel' : ''} ${pending?.id === id ? 'pending' : ''}`;
    b.dataset.act = 'bg-pick';
    b.dataset.id = id;
    b.title = name;
    b.dataset.name = name;
    b.ondblclick = () => take(id);
    const sw = document.createElement('span');
    sw.className = 'sw';
    sw.style.background = swatch;
    const nm = document.createElement('span');
    nm.className = 'nm';
    nm.textContent = name;
    b.append(sw, nm);
    return b;
  };
  const cards = tab === 'static'
    ? (['sacred', 'worship', 'tunnels', 'verse'] as const).flatMap((c) => listBackgrounds(c as 'sacred')).map((x) => card(x.id, x.name, x.cssBackground))
    : listMotionBackgrounds().filter((m) => m.category.toLowerCase() === tab).map((m) => {
        const b = card(m.bgId, m.name, m.swatch);
        const canvas = document.createElement('canvas');
        canvas.style.cssText = 'width:100%;height:100%;display:block';
        b.querySelector('.sw')?.append(canvas);
        const player = new MotionPlayer(canvas, 320, 180);
        players.push(player);
        const run = (on_: boolean) => { player.set(findMotion(m.bgId), 15, on_); if (!on_) player.drawOnce(); };
        run(isSel(m.bgId));
        b.onmouseenter = () => run(true);
        b.onmouseleave = () => run(isSel(m.bgId));
        return b;
      });
  $('bgGrid').replaceChildren(tabs, ...cards);
}

/** Sends a background to the live outputs and clears the Preview-only copy. */
function take(bgId: string): void {
  sendStudio({ type: 'SET_CHANNEL_BG', target, bgId });
  clearPending();
}
function clearPending(): void {
  if (pending) setPreviewBg('both', null);
  pending = null;
  sig = '';
  renderBackgrounds();
}

export function initBackgrounds(): void {
  registerActs({
    'bg-target': (el) => {
      const next: Target = el.dataset.v === 'screen' || el.dataset.v === 'stream' ? el.dataset.v : 'both';
      if (pending && next !== target) {
        setPreviewBg('both', null);
        target = next;
        setPreviewBg(target, pending.id);
      } else target = next;
      sig = '';
      renderBackgrounds();
    },
    'bg-prefirst': (el) => {
      preFirst = (el as HTMLInputElement).checked;
      if (!preFirst) clearPending();
    },
    'bg-pick': (el) => {
      const bgId = el.dataset.id ?? '';
      if (!bgId) return;
      if (!preFirst) { take(bgId); return; }
      pending = { id: bgId, name: el.dataset.name ?? bgId };
      setPreviewBg('both', null);
      setPreviewBg(target, bgId);
      // The Preview box shows one output at a time: follow the choice so the operator sees the change.
      if (target !== 'both' && prefs.liveView !== target) { prefs.liveView = target; savePrefs(); }
      sig = '';
      renderBackgrounds();
    },
    'bg-take': () => { if (pending) take(pending.id); },
    'bg-clear': () => clearPending(),
  });
  on('studio', renderBackgrounds);
  on('extras', renderBackgrounds);
  on('lang', () => { sig = ''; renderBackgrounds(); });
  renderBackgrounds();
}
