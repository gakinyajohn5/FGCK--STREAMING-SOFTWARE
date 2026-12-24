/** Slides dock: the list of slides, with right-click menu (Show now, Duplicate, Remove). */
import { registerActs } from '../core/acts';
import { $, ctx, esc, note, on, send, sendStudio } from '../core/ctx';
import { showContextMenu, sep, type MenuItem } from '../core/menu';
import { t } from '../core/i18n';
import { prefs } from '../core/prefs';
import { takeNow } from './centre';

const MAX_SLIDES = 600;

export function addBlank(): void {
  send({ type: 'APP_ADD_SLIDES', title: ctx.studio.songTitle, slides: [{ id: `blank:${Date.now()}`, kind: 'blank', section: t('op.slides.blankName'), lines: [] }] });
}
export function clearList(): void {
  if (confirm(t('op.slides.confirmClear'))) send({ type: 'APP_CLEAR_SLIDES' });
}
export function removeSlide(i: number): void {
  const s = ctx.studio;
  if (i < 0 || i >= s.slides.length) return;
  if (i === s.liveIndex && s.slides.length > 1) {
    note(t('op.slides.isLive'), 5000);
    return;
  }
  send({ type: 'APP_REMOVE_SLIDE', index: i });
}
export function duplicateSlide(i: number): void {
  const s = ctx.studio;
  const src = s.slides[i];
  if (!src) return;
  if (s.slides.length >= MAX_SLIDES) {
    note(t('op.slides.full'), 5000);
    return;
  }
  const copy = { ...src, id: `${src.id.split('~')[0].slice(0, 150)}~copy${Date.now().toString(36)}` };
  const slides = [...s.slides.slice(0, i + 1), copy, ...s.slides.slice(i + 1)];
  send({ type: 'APP_REPLACE_ALL', title: s.songTitle, slides, previewIndex: i + 1, liveIndex: s.liveIndex > i ? s.liveIndex + 1 : s.liveIndex });
}

let lastPreview = -1;
export function renderSlides(): void {
  const s = ctx.studio;
  $('listTitle').textContent = s.songTitle ? t('op.slides.titleWith', { title: s.songTitle }) : t('slides.title');
  const list = $('slides');
  if (s.slides.length === 0) {
    list.innerHTML = `<li class="empty">${esc(t('op.slides.empty'))}</li>`;
    return;
  }
  list.innerHTML = s.slides
    .map((sl, i) => {
      const cls = ['slide', i === s.previewIndex ? 'preview' : '', i === s.liveIndex ? 'live' : ''].join(' ');
      const text = sl.kind === 'blank' ? (sl.ref ? t('op.slides.mediaText') : t('op.slides.blankText')) : sl.lines.map((l) => l.split('//')[0].trim()).join(' / ');
      return `<li class="${cls}" data-i="${i}" tabindex="0" aria-label="${esc(t('op.slides.slideN', { n: i + 1 }))}"><span class="n">${i + 1}</span><div class="sec">${esc(sl.kind === 'blank' ? sl.section : (sl.ref ?? sl.section))}${sl.held ? ' (still on screen)' : ''}</div><div class="txt">${esc(text)}</div>${i === s.liveIndex ? `<span class="tag">${esc(t('op.slides.liveTag'))}</span>` : ''}</li>`;
    })
    .join('');
  if (lastPreview !== s.previewIndex) {
    lastPreview = s.previewIndex;
    list.querySelector('.slide.preview')?.scrollIntoView({ block: 'nearest' });
  }
}

function slideMenu(i: number): MenuItem[] {
  const isLive = i === ctx.studio.liveIndex;
  return [
    { label: t('op.slides.menuShow'), shortcut: 'Enter', run: () => takeNow(i) },
    { label: t('op.slides.menuDup'), run: () => duplicateSlide(i) },
    { label: t('op.slides.menuRemove'), disabled: isLive && ctx.studio.slides.length > 1, title: isLive ? t('op.slides.liveTip') : undefined, run: () => removeSlide(i) },
    sep(),
    { label: t('op.edit.addBlank'), run: addBlank },
  ];
}

export function initSlides(): void {
  const list = $('slides');
  registerActs({
    'add-blank': () => addBlank(),
    'clear-list': () => clearList(),
    'dup-selected': () => duplicateSlide(ctx.studio.previewIndex),
    'remove-selected': () => removeSlide(ctx.studio.previewIndex),
  });
  list.addEventListener('click', (e) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('.slide');
    if (!el) return;
    const index = Number(el.dataset.i);
    if (!prefs.studioMode && prefs.clickLive) takeNow(index);
    else sendStudio({ type: 'SELECT_PREVIEW', index });
  });
  list.addEventListener('dblclick', (e) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('.slide');
    if (el) takeNow(Number(el.dataset.i));
  });
  list.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    const el = (e.target as HTMLElement).closest<HTMLElement>('.slide');
    if (el) {
      const i = Number(el.dataset.i);
      sendStudio({ type: 'SELECT_PREVIEW', index: i });
      showContextMenu(e.clientX, e.clientY, slideMenu(i));
    } else {
      showContextMenu(e.clientX, e.clientY, [{ label: t('op.edit.addBlank'), run: addBlank }, { label: t('op.slides.menuClear'), disabled: ctx.studio.slides.length === 0, run: clearList }]);
    }
  });
  on('studio', renderSlides);
  on('lang', renderSlides);
}
