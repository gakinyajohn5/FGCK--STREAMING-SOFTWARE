/**
 * Song search and import.
 *  - Type a title: matching songs of the local library are listed. If the song is not there, bring the words in
 *    (paste, a web page address, or a text file). The studio never writes lyrics itself.
 *  - The words always open in an EDITOR first. Nothing is saved until the operator clicks "Save to library".
 *  - Optional AI (needs a key): clean up and split the words, translate English <-> Kiswahili side by side.
 *
 * Wiring (the merger / Claude 1): an element id="dock-song-search" (or none: the dock adds its own section),
 * then `initSongSearch()` in operator.ts.
 */
import { formatSections, htmlToText, previewSlides, tidySong } from '../../../ai/songText';
import { L, bridge, el, esc, mountPoint, note } from '../../../ai/ui';
import { bible } from './library';

export function initSongSearch(opts: { root?: HTMLElement | null } = {}): void {
  const root = mountPoint('dock-song-search', L('ai.song.title'), opts.root);
  const b = bridge();
  root.insertAdjacentHTML(
    'beforeend',
    `<label>${esc(L('ai.song.search'))}<input data-f="q" type="search" maxlength="120" autocomplete="off"></label>
    <div class="ai-row"><button class="plain small" type="button" data-a="search">${esc(L('ai.song.searchBtn'))}</button></div>
    <ul class="ai-list" data-f="results"></ul>
    <h3>${esc(L('ai.song.bring'))}</h3>
    <label>${esc(L('ai.song.paste'))}<textarea data-f="paste" maxlength="60000"></textarea></label>
    <div class="ai-row">
      <label>${esc(L('ai.song.url'))}<input data-f="url" type="url" maxlength="500" placeholder="https://" autocomplete="off"></label>
      <button class="plain small" type="button" data-a="fetch">${esc(L('ai.song.fetch'))}</button>
      <button class="plain small" type="button" data-a="file">${esc(L('ai.song.file'))}</button>
      <input data-f="fileInput" type="file" accept=".txt,.text,.md,text/plain" hidden>
      <button class="plain small" type="button" data-a="use">${esc(L('ai.song.use'))}</button>
    </div>
    <p class="ai-warn">${esc(L('ai.song.rights'))}</p>
    <h3>${esc(L('ai.song.editor'))}</h3>
    <label>${esc(L('ai.song.name'))}<input data-f="title" type="text" maxlength="200" autocomplete="off"></label>
    <textarea data-f="text" aria-label="${esc(L('ai.song.editor'))}" maxlength="60000"></textarea>
    <div class="ai-row">
      <button class="plain small" type="button" data-a="tidy">${esc(L('ai.song.tidy'))}</button>
      <button class="plain small" type="button" data-a="undo">${esc(L('ai.song.undo'))}</button>
      <button type="button" data-a="save">${esc(L('ai.song.save'))}</button>
    </div>
    <p class="ai-msg" role="status" data-f="msg"></p>
    <p class="ai-hint" data-f="slides"></p>
    <ol class="ai-list" data-f="slideList"></ol>`,
  );
  const q = el<HTMLInputElement>(root, '[data-f=q]');
  const results = el<HTMLElement>(root, '[data-f=results]');
  const paste = el<HTMLTextAreaElement>(root, '[data-f=paste]');
  const url = el<HTMLInputElement>(root, '[data-f=url]');
  const fileInput = el<HTMLInputElement>(root, '[data-f=fileInput]');
  const title = el<HTMLInputElement>(root, '[data-f=title]');
  const text = el<HTMLTextAreaElement>(root, '[data-f=text]');
  const msg = el<HTMLElement>(root, '[data-f=msg]');
  const slidesInfo = el<HTMLElement>(root, '[data-f=slides]');
  const slideList = el<HTMLElement>(root, '[data-f=slideList]');
  const say = (s: string): void => {
    msg.textContent = s;
  };
  let undoText: string | null = null;

  function paintSlides(): void {
    const sl = previewSlides(text.value);
    slidesInfo.textContent = sl.length ? L('ai.song.slides', { n: sl.length }) : '';
    slideList.innerHTML = sl.map((s) => `<li class="ai-card"><span class="v">${esc(s.section)}</span><span>${esc(s.lines.join(' / '))}</span></li>`).join('');
  }
  text.addEventListener('input', paintSlides);

  function setText(next: string): void {
    undoText = text.value;
    text.value = next;
    paintSlides();
  }

  async function search(): Promise<void> {
    const term = q.value.trim();
    if (!term) {
      results.innerHTML = '';
      return;
    }
    if (!title.value) title.value = term;
    const hits = (await bible.searchSongs(term, 10)).map((h: { song: { id: string; title: string } }) => h.song);
    results.innerHTML = hits.length
      ? hits
          .map(
            (s: { id: string; title: string }) => `<li class="ai-card"><span class="t">${esc(s.title)}</span><span class="ai-row">
        <button class="plain small" type="button" data-a="open" data-id="${esc(s.id)}">${esc(L('ai.song.open'))}</button>
        <button class="plain small" type="button" data-act="song-add" data-id="${esc(s.id)}">${esc(L('ai.song.addList'))}</button></span></li>`,
          )
          .join('')
      : `<li class="ai-hint">${esc(L('ai.song.none'))}</li>`;
  }

  async function save(titleText: string, body: string): Promise<{ id?: string } | null> {
    const name = titleText.trim();
    if (!name) {
      say(L('ai.song.needName'));
      return null;
    }
    if (!body.trim()) {
      say(L('ai.song.needText'));
      return null;
    }
    // Only ever called from a button click: nothing here saves by itself.
    const saved = (await bible.saveSong({ title: name, text: body })) as { id?: string } | undefined;
    say(L('ai.song.saved'));
    note(L('ai.song.saved'));
    return saved ?? {};
  }

  root.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target === q) void search();
  });
  fileInput.addEventListener('change', () => {
    const f = fileInput.files?.[0];
    fileInput.value = '';
    if (!f) return;
    if (f.size > 500_000) return say(L('ai.song.fileFail'));
    void f.text().then((s) => (paste.value = /<\w+[^>]*>/.test(s) ? htmlToText(s) : s)).catch(() => say(L('ai.song.fileFail')));
  });
  root.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-a]');
    if (!btn) return;
    void (async () => {
      switch (btn.dataset.a) {
        case 'search':
          return search();
        case 'open': {
          const s = await bible.getSong(btn.dataset.id ?? '');
          if (!s) return;
          title.value = s.title;
          setText(formatSections(s.sections.map((x: { name: string; lines: string[] }) => ({ name: x.name, lines: x.lines }))));
          undoText = null;
          return;
        }
        case 'file':
          return fileInput.click();
        case 'fetch': {
          if (!b.aiFetchUrl) return say(L('ai.settings.noBridge'));
          say(L('ai.song.working'));
          const r = await b.aiFetchUrl(url.value);
          if (!r.ok) return say(r.error || L('ai.song.fetchFail'));
          paste.value = r.text;
          return say('');
        }
        case 'use': {
          if (!paste.value.trim()) return say(L('ai.song.needText'));
          if (!title.value.trim()) title.value = q.value.trim();
          setText(tidySong(paste.value)); // rules only; the operator reads and fixes it
          return say('');
        }
        case 'tidy':
          return setText(tidySong(text.value));
        case 'undo':
          if (undoText !== null) {
            text.value = undoText;
            undoText = null;
            paintSlides();
          }
          return;
        case 'save': {
          const saved = await save(title.value, text.value);
          if (saved?.id) {
            slideList.insertAdjacentHTML('beforebegin', `<p class="ai-row"><button class="plain small" type="button" data-act="song-add" data-id="${esc(saved.id)}">${esc(L('ai.song.addList'))}</button></p>`);
          }
          return;
        }
      }
    })();
  });
  paintSlides();
}
