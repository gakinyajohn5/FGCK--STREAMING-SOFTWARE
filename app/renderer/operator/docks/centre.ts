/** Centre of the screen: Preview, Live Projector and Live Stream boxes, the "Show now" button and the transport row. */
import { panicClear } from '../../../../shell/presets';
import { registerActs } from '../core/acts';
import { $, api, ctx, on, send, sendStudio } from '../core/ctx';
import { t } from '../core/i18n';
import { prefs, savePrefs } from '../core/prefs';
import { drawPreviews, initPreviews } from './previews';
import { publishScenes } from './scenes';
import { cancelStinger, withStinger } from '../core/stinger';

function takePlain(index?: number): void {
  publishScenes();
  sendStudio(index === undefined ? { type: 'TAKE_LIVE' } : { type: 'TAKE_LIVE', index });
}
export function takeNow(index?: number): void {
  withStinger('take', () => takePlain(index));
}
export const step = (d: number): void => sendStudio({ type: 'SELECT_PREVIEW', index: ctx.studio.previewIndex + d });
export const toggleWords = (): void => {
  const both = ctx.studio.screen.blankText && ctx.studio.stream.blankText;
  sendStudio({ type: 'BLANK_TEXT', target: 'both', value: !both });
};

const fadeMs = (): number => ctx.extras.transition.durationMs || 300;
/** Sets the transition first, so the outputs have it before the new slide arrives. */
async function takeWith(kind: 'cut' | 'fade'): Promise<void> {
  await api.setExtras({ transition: { kind, durationMs: fadeMs() } });
  takePlain(); // the Cut and Fade buttons mean exactly that
}
function blackBoth(): void {
  const to = !(ctx.studio.screen.blackout && ctx.studio.stream.blackout);
  for (const target of ['screen', 'stream'] as const) if (ctx.studio[target].blackout !== to) send({ type: 'APP_BLACKOUT', target });
}

/** Preview, Live Projector and Live Stream are all drawn here (see previews.ts). */
export function renderMonitors(): void {
  drawPreviews();
}

export function renderCentre(): void {
  const s = ctx.studio;
  const bothBlank = s.screen.blankText && s.stream.blankText;
  const set = (id: string, text: string, on_: boolean) => {
    const el = $(id);
    el.textContent = text;
    el.classList.toggle('on', on_);
  };
  set('btnBlank', bothBlank ? t('op.showWords') : t('op.hideWords'), bothBlank);
  set('btnBlackScreen', s.screen.blackout ? t('op.projBlackBack') : t('op.tools.blackProj'), s.screen.blackout);
  set('btnBlackStream', s.stream.blackout ? t('op.streamBlackBack') : t('op.tools.blackStream'), s.stream.blackout);
  const none = s.slides.length === 0;
  $('btnQuickFade').textContent = `Fade (${fadeMs()} ms)`;
  $('btnQuickBlack').classList.toggle('on', s.screen.blackout && s.stream.blackout);
  ($('btnTake') as HTMLButtonElement).disabled = none;
  ($('btnTakeBar') as HTMLButtonElement).disabled = none;
  $('takeSub').textContent = none ? '' : s.previewIndex === s.liveIndex ? t('op.take.already') : t('op.take.slideNext', { n: s.previewIndex + 1 });
  document.querySelectorAll<HTMLElement>('[data-act="live-view"]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === prefs.liveView)));
  renderMonitors();
}

export function initCentre(): void {
  initPreviews();
  registerActs({
    take: () => takeNow(),
    'quick-cut': () => void takeWith('cut'),
    'quick-fade': () => void takeWith('fade'),
    'quick-black': () => blackBoth(),
    prev: () => step(-1),
    next: () => step(1),
    // Slides panel: move one slide AND put it on screen.
    'slide-back': () => { step(-1); takeNow(); },
    'slide-next': () => { step(1); takeNow(); },
    'blank-words': () => toggleWords(),
    'black-screen': () => send({ type: 'APP_BLACKOUT', target: 'screen' }),
    'black-stream': () => send({ type: 'APP_BLACKOUT', target: 'stream' }),
    panic: () => { cancelStinger(); panicClear(sendStudio); },
    'live-view': (el) => {
      prefs.liveView = el.dataset.v === 'stream' ? 'stream' : 'screen';
      savePrefs();
    },
  });
  const bar = $<HTMLInputElement>('tbar');
  bar.addEventListener('change', () => {
    if (Number(bar.value) >= 95) void takeWith('fade');
    bar.value = '0';
  });
  on('extras', renderCentre);
  on('studio', renderCentre);
  on('prefs', renderCentre);
  on('lang', renderCentre);
  on('tick', renderMonitors); // keeps the countdown and message line moving
}
