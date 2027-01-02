/** Add a song: library first, then the website finder. Nothing is saved until Save is pressed in the editor. */
import { parseSongFile } from '../../../ai/songText';
import { matchSongs } from '../../../shared/songMatch';

export interface Found { title: string; artist: string; text: string; source: { name: string; url: string } }
interface Song { id: string; title: string; author?: string; sections: { name: string; lines: string[] }[] }
interface Deps {
  list: () => Promise<Song[]>;
  openSaved: (id: string) => void;
  openEditor: (draft: Found) => void;
}

const make = <K extends keyof HTMLElementTagNameMap>(tag: K, text = '', className = ''): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  e.textContent = text;
  e.className = className;
  return e;
};
const button = (text: string, run: () => void, className = 'plain') => {
  const b = make('button', text, className);
  b.type = 'button';
  b.onclick = run;
  return b;
};

export function createSongFinder(deps: Deps): () => void {
  const dialog = make('dialog');
  const field = (label: string, max: number) => {
    const wrap = make('label', label, 'field');
    const input = make('input');
    input.type = 'text';
    input.maxLength = max;
    wrap.append(input);
    return { wrap, input };
  };
  const title = field('Song title (or words you remember)', 100);
  const artist = field('Artist (optional)', 60);
  const message = make('p');
  message.setAttribute('role', 'status');
  const results = make('div');
  const query = () => `${title.input.value.trim()} ${artist.input.value.trim()}`.trim();
  const needTitle = () => {
    if (title.input.value.trim()) return false;
    message.textContent = 'Type the song title first.';
    return true;
  };
  const offline = () => {
    if (navigator.onLine) return false;
    message.textContent = 'No internet. Your library search still works. You can also type or paste the words.';
    return true;
  };
  const use = (draft: Found) => { dialog.close(); deps.openEditor(draft); };

  async function websites(): Promise<void> {
    if (needTitle() || offline()) return;
    message.textContent = 'Choose a page in the website window, then press “Copy these words”.';
    const site = (document.getElementById('lyricSite') as HTMLSelectElement | null)?.value ?? 'all';
    const found = await window.studioApi?.lyricsFind(site, query());
    if (!found) { message.textContent = 'No words copied. Try “Open in browser”, then paste the words.'; return; }
    use({ title: found.title || title.input.value.trim(), artist: artist.input.value.trim(), text: found.text, source: { name: found.site, url: found.url } });
  }

  /** Public-domain songs, listed and opened inside the app. The editor opens so the words can be checked. */
  async function freeSongs(): Promise<void> {
    if (needTitle() || offline()) return;
    message.textContent = 'Searching public-domain songs (Wikisource)…';
    let pages: string[];
    try { pages = (await window.studioApi?.lyricsSearch(title.input.value.trim())) ?? []; }
    catch { message.textContent = 'Could not reach Wikisource. Check the internet, then try again.'; return; }
    results.replaceChildren(...pages.map((page) => {
      const box = button(`${page}  ·  Wikisource`, () => void openPage(page));
      box.style.cssText = 'display:block;width:100%;text-align:left;margin:4px 0';
      return box;
    }));
    message.textContent = pages.length
      ? 'Choose a page. Check the words before saving; your country or song licence rules still apply.'
      : 'No public-domain song found. Import a file, search websites, or type the words.';
  }

  async function openPage(page: string): Promise<void> {
    message.textContent = 'Getting the words…';
    const found = await window.studioApi?.lyricsPage(page).catch(() => null);
    if (!found) { message.textContent = 'No words found on that page. Choose another.'; return; }
    use({ title: found.title, artist: artist.input.value.trim(), text: found.text, source: { name: found.site, url: found.url } });
  }

  const picker = make('input');
  picker.type = 'file';
  picker.accept = '.txt,.cho,.chopro,.chordpro,.pro';
  picker.hidden = true;
  picker.onchange = async () => {
    const file = picker.files?.[0];
    picker.value = '';
    if (!file) return;
    if (file.size > 200_000) { message.textContent = 'That file is too large for one song.'; return; }
    const song = parseSongFile(file.name, await file.text());
    use({ title: song.title, artist: artist.input.value.trim(), text: song.text, source: { name: song.licence || `File: ${file.name}`, url: '' } });
  };

  async function search(): Promise<void> {
    if (needTitle()) return;
    const hits = matchSongs(await deps.list(), title.input.value, artist.input.value);
    results.replaceChildren(...hits.map((s) => {
      const box = button(`${s.title}${s.author ? ` — ${s.author}` : ''}  ·  Your library`, () => { dialog.close(); deps.openSaved(s.id); });
      box.style.cssText = 'display:block;width:100%;text-align:left;margin:4px 0';
      return box;
    }));
    if (hits.length) { message.textContent = 'Choose a song, or search public-domain songs if it is not here.'; return; }
    await freeSongs();
  }

  async function suggest(): Promise<void> {
    if (needTitle() || offline()) return;
    const ask = (window.studioApi as unknown as { aiAsk?: (t: { task: 'songtitles'; text: string }) => Promise<{ ok: boolean; text?: string; error?: string }> })?.aiAsk;
    if (!ask) { message.textContent = 'AI is not set up. Searching works without it.'; return; }
    message.textContent = 'Asking for title ideas…';
    const reply = await ask({ task: 'songtitles', text: query() });
    if (!reply.ok) { message.textContent = reply.error ?? 'No suggestions.'; return; }
    // Only short "Title | Artist" lines are accepted, so no lyrics can come through here.
    const ideas = (reply.text ?? '').split('\n').map((l) => l.split('|').map((p) => p.trim())).filter((p) => p.length === 2 && p[0] && p[0].length <= 80 && p[1].length <= 60).slice(0, 5);
    results.replaceChildren(...ideas.map(([t, a]) => {
      const box = button(`Suggestion (may be wrong): ${t}${a ? ` — ${a}` : ''}`, () => { title.input.value = t; artist.input.value = a; void search(); });
      box.style.cssText = 'display:block;width:100%;text-align:left;margin:4px 0';
      return box;
    }));
    message.textContent = ideas.length ? 'Choose a suggestion to search for it.' : 'No suggestions.';
  }

  const row = make('div', '', 'row');
  row.append(
    button('Search', () => void search(), 'accent'),
    button('Public-domain songs', () => void freeSongs()),
    button('Import song file', () => picker.click()),
    button('Search websites', () => void websites()),
    button('Open in browser', () => { if (!needTitle() && !offline()) void window.studioApi?.lyricsBrowse(query()); }),
    button('Suggest titles (AI)', () => void suggest()),
  );
  const end = make('div', '', 'row end');
  end.append(
    button('Type or paste words myself', () => use({ title: title.input.value.trim(), artist: artist.input.value.trim(), text: '', source: { name: 'Typed or pasted by you', url: '' } })),
    button('Close', () => dialog.close()),
  );
  dialog.append(make('h2', 'Add a song'), title.wrap, artist.wrap, row, picker, message, results, end);
  dialog.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target instanceof HTMLInputElement) { e.preventDefault(); void search(); }
  });
  document.body.append(dialog);
  return () => {
    title.input.value = '';
    artist.input.value = '';
    message.textContent = '';
    results.replaceChildren();
    dialog.showModal();
    title.input.focus();
  };
}
