/** Pick version, book, chapter and verses, then send them to Preview or straight to the screens. */
import { BOOK_NAMES, CHAPTER_COUNT } from '../../../voice/books';
import { makeRef, type BookId } from '../../../../state/verseParser';
import { ctx, note, send, sendStudio, on } from '../core/ctx';
import { icon } from '../core/icons';
import { bible } from './library';

export function initBibleBrowser(): void {
  const pane = document.getElementById('paneBible');
  const version = document.getElementById('bibleVersion') as HTMLSelectElement;
  if (!pane) return;
  const box = document.createElement('div');
  box.className = 'bp';
  box.innerHTML = `<label class="bp-book">Book<select></select></label><label>Chapter<select></select></label>
    <label>From verse<select></select></label><label>To verse<select></select></label>
    <p class="bp-text" aria-live="polite"></p>
    <button type="button" class="plain">${icon('monitor')} Send to Preview</button>
    <button type="button" class="plain accent">${icon('send')} Show now</button>`;
  pane.querySelector('.row.small')!.after(box);
  const [book, chapter, from, to] = Array.from(box.querySelectorAll('select'));
  const [preview, live] = Array.from(box.querySelectorAll('button'));
  const text = box.querySelector('p')!;
  let verses: { verse: number; text: string }[] = [];
  let ticket = 0;

  const fillBooks = () => {
    const keep = book.value, sw = /sw/i.test(version.selectedOptions[0]?.textContent ?? '') || /swahili/i.test(version.selectedOptions[0]?.textContent ?? '');
    book.replaceChildren(...BOOK_NAMES.map((b) => new Option(sw ? b.sw : b.en, b.id)));
    if (keep) book.value = keep;
  };
  const show = () => {
    if (Number(to.value) < Number(from.value)) to.value = from.value;
    text.textContent = verses.filter((v) => v.verse >= Number(from.value) && v.verse <= Number(to.value)).map((v) => `${v.verse} ${v.text}`).join(' ');
  };
  const load = async () => {
    const mine = ++ticket;
    preview.disabled = live.disabled = true;
    const passage = await bible.getPassage(makeRef(book.value as BookId, Number(chapter.value), null, null), version.value || undefined);
    if (mine !== ticket) return;
    verses = passage?.verses ?? [];
    for (const s of [from, to]) s.replaceChildren(...verses.map((v) => new Option(String(v.verse))));
    preview.disabled = live.disabled = verses.length === 0;
    show();
    if (!verses.length) text.textContent = 'This chapter is not in the installed Bible.';
  };
  const fillChapters = () => {
    chapter.replaceChildren(...Array.from({ length: CHAPTER_COUNT[book.value] ?? 0 }, (_, i) => new Option(String(i + 1))));
    void load();
  };
  const put = async (goLive: boolean) => {
    const a = Number(from.value), b = Number(to.value);
    const slides = await bible.refToSlides(makeRef(book.value as BookId, Number(chapter.value), a, b > a ? b : null), {
      translationId: version.value || undefined,
      bilingual: (document.getElementById('bilingual') as HTMLInputElement).checked,
    });
    if (!slides.length) { note('That passage could not be loaded.'); return; }
    // Reuse the passage if it is already in the list, so Preview then Show now does not add it twice.
    const found = ctx.studio.slides.findIndex((_, i) => slides.every((n, k) => {
      const have = ctx.studio.slides[i + k];
      return have?.ref === n.ref && have?.lines.join() === n.lines.join();
    }));
    const index = found >= 0 ? found : ctx.studio.slides.length;
    if (found < 0) send({ type: 'APP_ADD_SLIDES', title: slides[0].section, slides });
    sendStudio({ type: 'SELECT_PREVIEW', index });
    if (goLive) sendStudio({ type: 'TAKE_LIVE', index });
  };

  book.onchange = fillChapters;
  chapter.onchange = () => void load();
  from.onchange = () => { to.value = from.value; show(); };
  to.onchange = show;
  preview.onclick = () => void put(false);
  live.onclick = () => void put(true);
  const reload = () => { fillBooks(); if (chapter.options.length) void load(); else fillChapters(); };
  version.addEventListener('change', reload);
  on('bibles', reload);
  reload();
}
