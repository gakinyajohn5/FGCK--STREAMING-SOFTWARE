/** Library dock: songs and Bible search, song editor. Works offline from the local library. */
import { createSongFinder, type Found } from './songFinder';
import { CHURCH_PROFILE } from '../../../../config/churchProfile';
import { BibleStore, songToSlides, type SongRecord, type VerseHit } from '../../../../services/bibleStore';
import { parseCitation } from '../../../../state/verseParser';
import { registerActs } from '../core/acts';
import { refreshMedia } from './media';
import { $, emit, esc, note, on, send } from '../core/ctx';
import { t } from '../core/i18n';

export const bible = new BibleStore();
export let bibleVersions: { id: string; name: string; language: string }[] = [];
let editingSong: SongRecord | null = null;

function slidesToList(title: string, slides: ReturnType<typeof songToSlides>): void {
  if (slides.length === 0) return;
  send({ type: 'APP_ADD_SLIDES', title, slides });
}

export async function renderSongs(): Promise<void> {
  const q = $<HTMLInputElement>('songSearch').value.trim();
  const songs: SongRecord[] = q ? (await bible.searchSongs(q, 30)).map((h) => h.song) : (await bible.listSongs()).sort((a, b) => a.title.localeCompare(b.title));
  const ul = $('songResults');
  if (songs.length === 0) {
    ul.innerHTML = `<li class="empty">${esc(q ? t('op.song.noMatch') : t('op.song.none'))}</li>`;
    return;
  }
  ul.innerHTML = songs
    .map((s) => `<li data-song="${esc(s.id)}"><span class="t">${esc(s.title)}</span><span class="s">${esc(s.language === 'sw' ? t('op.lang.sw') : s.language === 'en' ? t('op.lang.en') : t('op.lang.both'))}</span>
      <span class="acts"><button class="plain small" data-act="song-add" data-id="${esc(s.id)}">${esc(t('op.song.show'))}</button><button class="plain small" data-act="song-edit" data-id="${esc(s.id)}">${esc(t('op.edit'))}</button></span></li>`)
    .join('');
}

/**
 * First run: install the full KJV that ships with the app (build/renderer/data/kjv.pack.json).
 * Offline-first: a failure keeps whatever Bible is already installed.
 */
/** Reads a JSON file that ships inside the app (fetch() cannot read local files, XMLHttpRequest can). */
function loadLocalJson(url: string): Promise<never> {
  return new Promise((resolve, reject) => {
    const req = new XMLHttpRequest();
    req.open('GET', url);
    req.responseType = 'json';
    req.onload = () => (req.response ? resolve(req.response as never) : reject(new Error('empty file')));
    req.onerror = () => reject(new Error('could not read file'));
    req.send();
  });
}

export async function ensureFullBible(): Promise<boolean> {
  try {
    const have = await bible.listBibles();
    if (have.some((b) => b.id === 'KJV' && !b.name.toLowerCase().includes('sample'))) {
      void installExtraBibles();
      return false;
    }
    await bible.importBible(await loadLocalJson('../data/kjv.pack.json'));
    void installExtraBibles();
    return true;
  } catch {
    return false;
  }
}

/** Installs the extra free Bibles in data/extra that are not here yet, one at a time. */
async function installExtraBibles(): Promise<void> {
  try {
    const list = (await loadLocalJson('../data/extra/index.json')) as unknown as { id: string; file: string }[];
    const have = new Set((await bible.listBibles()).map((b) => b.id));
    for (const item of list) {
      if (have.has(item.id)) continue;
      try {
        await bible.importBible(await loadLocalJson(`../data/extra/${item.file}`));
        await refreshBibles();
      } catch (error) {
        console.error(`Bible ${item.id} was not installed`, error);
      }
    }
  } catch {
    /* no extra Bibles shipped */
  }
}

export async function refreshBibles(): Promise<void> {
  const keep = $<HTMLSelectElement>('bibleVersion').value;
  bibleVersions = (await bible.listBibles()).map((b) => ({ id: b.id, name: b.name, language: b.language }));
  const sel = $<HTMLSelectElement>('bibleVersion');
  sel.innerHTML = bibleVersions.map((b) => `<option value="${esc(b.id)}">${esc(b.id)} (${esc(b.name)})</option>`).join('');
  const preferred = bibleVersions.find((b) => b.id === (keep || CHURCH_PROFILE.defaultBible)) ?? bibleVersions[0];
  if (preferred) sel.value = preferred.id;
  $('bilingualWrap').hidden = bibleVersions.length < 2;
  $('bibleNote').textContent =
    bibleVersions.length === 0
      ? t('op.bible.noBible')
      : bibleVersions.length === 1 && bibleVersions[0].name.toLowerCase().includes('sample')
        ? t('op.bible.sampleOnly')
        : '';
  emit('bibles');
}

async function bibleSearch(): Promise<void> {
  const text = $<HTMLInputElement>('bibleSearch').value.trim();
  const ul = $('bibleResults');
  if (!text) return;
  const translationId = $<HTMLSelectElement>('bibleVersion').value || undefined;
  const bilingual = $<HTMLInputElement>('bilingual').checked;
  const citation = parseCitation(text);
  if (citation) {
    const slides = await bible.refToSlides(citation.ref, { translationId, bilingual });
    if (slides.length > 0) {
      ul.innerHTML = `<li><span class="t">${esc(slides[0].ref ?? slides[0].section)}</span><span class="s">${esc(slides.length > 1 ? t('op.bible.slidesN', { n: slides.length }) : t('op.bible.slides1', { n: 1 }))}</span>
        <span class="acts"><button class="plain small" data-act="verse-ref" data-ref='${esc(JSON.stringify(citation.ref))}'>${esc(t('op.addToList'))}</button></span></li>`;
      return;
    }
    ul.innerHTML = `<li class="empty">${esc(t('op.bible.notInstalled'))}</li>`;
    return;
  }
  const hits: VerseHit[] = await bible.searchVerses(text, { translationId, limit: 12 });
  ul.innerHTML = hits.length
    ? hits.map((h) => `<li><span class="t">${esc(h.text.slice(0, 120))}</span><span class="acts"><button class="plain small" data-act="verse-ref" data-ref='${esc(JSON.stringify(h.ref))}'>${esc(t('op.addToList'))}</button></span></li>`).join('')
    : `<li class="empty">${esc(t('op.bible.nothing'))}</li>`;
}

let draftSource: Found['source'] | undefined;
let openFinder: () => void = () => undefined;
function openSong(song: SongRecord | null, draft?: Found): void {
  editingSong = song;
  draftSource = draft?.source ?? song?.source;
  $<HTMLInputElement>('songArtist').value = draft?.artist ?? song?.author ?? '';
  $('songSource').textContent = draftSource ? `Source: ${draftSource.name} ${draftSource.url}` : '';
  $('songDialogTitle').textContent = song ? t('songDialog.editTitle') : t('songDialog.newTitle');
  $<HTMLInputElement>('songTitle').value = draft?.title ?? song?.title ?? '';
  $<HTMLTextAreaElement>('songText').value = draft?.text ?? (song ? song.sections.map((s) => `${s.name}\n${s.lines.join('\n')}`).join('\n\n') : '');
  $('songDelete').hidden = !song;
  $<HTMLDialogElement>('songDialog').showModal();
}

async function importBible(input: HTMLInputElement): Promise<void> {
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  try {
    const pack = JSON.parse(await file.text());
    if (!pack?.info?.id || !pack.books) throw new Error('not a Bible file');
    const r = await bible.importBible(pack);
    note(t('op.bible.added', { id: String(pack.info.id).slice(0, 20), n: r.booksImported }));
    await refreshBibles();
  } catch {
    note(t('op.bible.badFile'));
  }
}

export function initLibrary(): void {
  openFinder = createSongFinder({
    list: () => bible.listSongs(),
    openSaved: (id) => void bible.getSong(id).then((s) => openSong(s ?? null)),
    openEditor: (draft) => openSong(null, draft),
  });
  registerActs({
    tab: (el) => {
      const which = el.dataset.tab ?? 'songs';
      const panes: Record<string, [string, string]> = { songs: ['paneSongs', 'tabSongs'], bible: ['paneBible', 'tabBible'], media: ['paneMedia', 'tabMedia'], bg: ['paneBg', 'tabBg'] };
      for (const [name, [pane, tab]] of Object.entries(panes)) {
        $(pane).hidden = name !== which;
        $(tab).setAttribute('aria-selected', String(name === which));
      }
      if (which === 'media') void refreshMedia();
    },
    'song-new': () => openFinder(),
    'song-web': async () => {
      const q = $<HTMLInputElement>('songSearch').value.trim();
      if (!q) { note('Type the song title in the search box first.'); return; }
      const found = await window.studioApi?.lyricsFind($<HTMLSelectElement>('lyricSite').value, q);
      if (!found) return;
      openSong(null, { title: found.title || q, artist: '', text: found.text, source: { name: found.site, url: found.url } });
    },
    'song-edit': async (el) => openSong((await bible.getSong(el.dataset.id ?? '')) ?? null),
    'song-add': async (el) => {
      const song = await bible.getSong(el.dataset.id ?? '');
      if (song) send({ type: 'APP_SHOW_SONG', title: song.title, slides: songToSlides(song, 4) });
    },
    'song-cancel': () => $<HTMLDialogElement>('songDialog').close(),
    'song-delete': async () => {
      if (editingSong && confirm(t('op.song.confirmDelete', { title: editingSong.title }))) {
        await bible.deleteSong(editingSong.id);
        $<HTMLDialogElement>('songDialog').close();
        await renderSongs();
      }
    },
    'bible-go': () => bibleSearch(),
    'bible-import': () => $<HTMLInputElement>('bibleFile').click(),
    'verse-ref': async (el) => {
      const ref = JSON.parse(el.dataset.ref ?? 'null');
      const slides = await bible.refToSlides(ref, { translationId: $<HTMLSelectElement>('bibleVersion').value || undefined, bilingual: $<HTMLInputElement>('bilingual').checked });
      slidesToList(slides[0]?.section ?? t('op.bible.scripture'), slides);
      if ($<HTMLInputElement>('bibleDirect').checked) send({ type: 'TAKE_LIVE' });
    },
  });
  on('lang', () => { void renderSongs(); void refreshBibles(); });
  // Pressing anywhere on a song (not only its button) shows it.
  $('songResults').addEventListener('click', (e) => {
    const target = e.target as HTMLElement;
    if (target.closest('button')) return;
    target.closest<HTMLElement>('li[data-song]')?.querySelector<HTMLElement>('[data-act="song-add"]')?.click();
  });
  $('songSearch').addEventListener('input', () => void renderSongs());
  $('bibleSearch').addEventListener('keydown', (e) => { if (e.key === 'Enter') void bibleSearch(); });
  $('bibleFile').addEventListener('change', (e) => void importBible(e.target as HTMLInputElement));
  $('songForm').addEventListener('submit', (e) => {
    e.preventDefault();
    void (async () => {
      const title = $<HTMLInputElement>('songTitle').value.trim();
      if (!title) return;
      // One copy of the library is kept from before this feature first saves anything.
      if (!(await window.dockApi?.load('songbackup'))) {
        const ok = await window.dockApi?.save('songbackup', { songs: await bible.listSongs(), at: new Date().toISOString() });
        if (!ok) note('The song backup could not be made. Your song is still being saved.');
      }
      await bible.saveSong({ ...(editingSong ? { id: editingSong.id } : {}), title, text: $<HTMLTextAreaElement>('songText').value, author: $<HTMLInputElement>('songArtist').value.trim(), source: draftSource });
      $<HTMLDialogElement>('songDialog').close();
      await renderSongs();
    })();
  });
}
