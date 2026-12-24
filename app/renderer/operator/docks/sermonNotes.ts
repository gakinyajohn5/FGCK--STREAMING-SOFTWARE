/**
 * Sermon notes: listens to the running transcript and makes note cards ("1. Jesus walked on water").
 *  - No AI: the rules in app/ai/points.ts find announced points ("point number one", "my first point",
 *    "the first thing", Kiswahili "jambo la kwanza", ...).
 *  - With an AI key and the box ticked: also unannounced points, sub-points and the verses mentioned.
 * A card only moves when the operator clicks: Show puts the note in Preview as a slide (never live, never on the stream);
 * Edit changes the words; Dismiss hides it. Shown notes are kept in the order they were shown and can be exported as
 * text, as slides, and the transcript as an SRT for the captions (AI B).
 *
 * Wiring (the merger / Claude 1):
 *   - an element id="dock-sermon-notes" (or none: the dock adds its own section), then `initSermonNotes()` in operator.ts
 *   - feed the transcript: in docks/detections.ts `pushTranscript(text, final)` also calls
 *     `feedSermonNotes(text, final)` (exported below). Same thing by event: window.dispatchEvent(new CustomEvent(
 *     'studio:transcript', { detail: { text, final } })).
 */
import type { AppEvent } from '../../../shared/appEvents';
import { SermonNotes, type NoteCard } from '../../../ai/notes';
import { parseSermonJson } from '../../../ai/prompts';
import { onAiStatus, refreshAiStatus, sermonReady } from '../../../ai/status';
import { L, bridge, download, el, esc, mountPoint, note } from '../../../ai/ui';
import { ctx, send } from '../core/ctx';

type Slide = Extract<AppEvent, { type: 'APP_ADD_SLIDES' }>['slides'][number];

const STORE_KEY = 'studio:sermon-notes:v1';
// Free AI plans are small: send a batch at most every 25 s, only when enough new words were spoken, and skip the batch
// while the rules already found the points in it (an announced point needs no AI). The cache in main also stops repeats.
const AI_EVERY_MS = 25_000;
const AI_MIN_CHARS = 300;
const AI_RULES_COVER_BELOW = 800;

const notes = new SermonNotes();
let listening = true;
let useAi = false;
let editing: string | null = null;
let aiMark = 0;
let aiBusy = false;
let aiLastAt = 0;
let repaint: (() => void) | null = null;
let saveTimer: number | undefined;
const lastSegmentAt = (): number => {
  const segs = notes.segments();
  return segs.length ? segs[segs.length - 1].at : 0;
};

/** Called with every piece of speech text. Only final text makes cards (partial text repeats itself). */
export function feedSermonNotes(text: string, final: boolean): void {
  if (!listening || !final) return;
  if (notes.feed(text, final).length > 0) {
    queueSave();
    repaint?.();
  }
}

function queueSave(): void {
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({ ...notes.snapshot(), listening, useAi, aiMark }));
    } catch {
      // Not remembered this time; the panel still works.
    }
  }, 400);
}
function load(): void {
  try {
    const raw = JSON.parse(localStorage.getItem(STORE_KEY) ?? 'null') as Record<string, unknown> | null;
    if (!raw) return;
    notes.restore(raw);
    if (typeof raw.listening === 'boolean') listening = raw.listening;
    if (typeof raw.useAi === 'boolean') useAi = raw.useAi;
    if (typeof raw.aiMark === 'number') aiMark = raw.aiMark;
  } catch {
    // Start empty.
  }
}

function hash(s: string): string {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

/** Puts the note in Preview as a slide. Never touches Live and never reaches the stream by itself. */
function toPreview(card: NoteCard): void {
  const base = notes.exportSlidesFor(card);
  const slide: Slide = { ...base, id: `${base.id}:${hash(card.text)}` };
  const at = ctx.studio.slides.findIndex((s: { id: string }) => s.id === slide.id);
  if (at >= 0) send({ type: 'SELECT_PREVIEW', index: at });
  else send({ type: 'APP_ADD_SLIDES', title: L('ai.notes.title'), slides: [slide] });
}

export function initSermonNotes(opts: { root?: HTMLElement | null } = {}): void {
  const root = mountPoint('dock-sermon-notes', L('ai.notes.title'), opts.root);
  const b = bridge();
  load();
  root.insertAdjacentHTML(
    'beforeend',
    `<label class="ai-row"><input data-f="listen" type="checkbox" style="width:auto"> ${esc(L('ai.notes.listening'))}</label>
    <label class="ai-row"><input data-f="useAi" type="checkbox" style="width:auto"> ${esc(L('ai.notes.useAi'))}</label>
    <div data-f="cards"></div>
    <div class="ai-row">
      <label>${esc(L('ai.notes.add'))}<input data-f="manual" type="text" maxlength="200" autocomplete="off"></label>
      <button class="plain small" type="button" data-a="addManual">${esc(L('ai.notes.addBtn'))}</button>
    </div>
    <div class="ai-row">
      <button class="plain small" type="button" data-a="exportText">${esc(L('ai.notes.exportText'))}</button>
      <button class="plain small" type="button" data-a="copy">${esc(L('ai.notes.copy'))}</button>
      <button class="plain small" type="button" data-a="exportSlides">${esc(L('ai.notes.exportSlides'))}</button>
      <button class="plain small" type="button" data-a="exportSrt">${esc(L('ai.notes.exportSrt'))}</button>
      <button class="plain small" type="button" data-a="clear">${esc(L('ai.notes.clear'))}</button>
    </div>
    <p class="ai-msg" role="status" data-f="msg"></p>`,
  );
  const listen = el<HTMLInputElement>(root, '[data-f=listen]');
  const aiBox = el<HTMLInputElement>(root, '[data-f=useAi]');
  const cardsEl = el<HTMLElement>(root, '[data-f=cards]');
  const manual = el<HTMLInputElement>(root, '[data-f=manual]');
  const msg = el<HTMLElement>(root, '[data-f=msg]');
  const say = (s: string): void => {
    msg.textContent = s;
  };

  function cardHtml(c: NoteCard, shown: boolean): string {
    const label = c.kind === 'point' ? `${c.n ?? ''}.` : '–';
    const verses = c.verses.length ? `<span class="v">${esc(c.verses.join('; '))}</span>` : '';
    const tag = c.source === 'ai' ? ` <span class="v">${esc(L('ai.notes.fromAi'))}</span>` : c.kind === 'sub' ? ` <span class="v">${esc(L('ai.notes.sub'))}</span>` : '';
    if (editing === c.id) {
      return `<li class="ai-card ${c.kind}"><input data-f="editText" data-id="${esc(c.id)}" type="text" maxlength="200" value="${esc(c.text)}">
        <span class="ai-row"><button class="plain small" type="button" data-a="editSave" data-id="${esc(c.id)}">${esc(L('ai.notes.save'))}</button>
        <button class="plain small" type="button" data-a="editCancel">${esc(L('ai.notes.cancel'))}</button></span></li>`;
    }
    return `<li class="ai-card ${c.kind}"><span class="t">${esc(label)} ${esc(c.text)}${tag}</span>${verses}
      <span class="ai-row"><button class="plain small" type="button" data-a="show" data-id="${esc(c.id)}">${esc(L('ai.notes.show'))}</button>
      <button class="plain small" type="button" data-a="edit" data-id="${esc(c.id)}">${esc(L('ai.notes.edit'))}</button>
      ${shown ? '' : `<button class="plain small" type="button" data-a="dismiss" data-id="${esc(c.id)}">${esc(L('ai.notes.dismiss'))}</button>`}</span></li>`;
  }

  function paint(): void {
    const fresh = notes.fresh();
    const shown = notes.shown();
    cardsEl.innerHTML =
      fresh.length + shown.length === 0
        ? `<p class="ai-hint">${esc(L('ai.notes.empty'))}</p>`
        : `${fresh.length ? `<h3>${esc(L('ai.notes.new'))}</h3><ul class="ai-list">${fresh.map((c) => cardHtml(c, false)).join('')}</ul>` : ''}
           ${shown.length ? `<h3>${esc(L('ai.notes.shown'))}</h3><ol class="ai-list">${shown.map((c) => cardHtml(c, true)).join('')}</ol>` : ''}`;
    listen.checked = listening;
    aiBox.checked = useAi;
    aiBox.disabled = !sermonReady();
    aiBox.title = sermonReady() ? '' : L('ai.notes.needPrivacy');
  }
  repaint = () => {
    if (editing === null || !cardsEl.contains(document.activeElement)) paint(); // never redraw under the operator's cursor
  };

  async function askAi(): Promise<void> {
    if (!useAi || !sermonReady() || aiBusy || !b.aiAsk) return;
    const now = Date.now();
    if (now - aiLastAt < AI_EVERY_MS) return;
    const last = lastSegmentAt();
    const chunk = notes.transcriptSince(aiMark).slice(-5500);
    if (chunk.length < AI_MIN_CHARS) return;
    const ruleFound = notes.all().some((c) => c.source === 'rule' && c.at > aiMark);
    if (ruleFound && chunk.length < AI_RULES_COVER_BELOW) return; // the rules understood this part
    aiBusy = true;
    aiLastAt = now;
    try {
      const r = await b.aiAsk({ task: 'sermon', text: chunk });
      if (r.ok) {
        aiMark = last;
        notes.addAi(parseSermonJson(r.text));
        queueSave();
        repaint?.();
      } else say(`${L('ai.notes.aiFail')} ${r.error}`);
    } finally {
      aiBusy = false;
    }
  }
  window.setInterval(() => void askAi(), 5000);
  onAiStatus(paint);
  void refreshAiStatus(b);
  window.addEventListener('studio:transcript', (e) => {
    const d = (e as CustomEvent<{ text?: unknown; final?: unknown }>).detail;
    if (d && typeof d.text === 'string') feedSermonNotes(d.text, d.final === true);
  });

  listen.addEventListener('change', () => {
    listening = listen.checked;
    queueSave();
  });
  aiBox.addEventListener('change', () => {
    useAi = aiBox.checked;
    if (useAi) aiMark = lastSegmentAt() || aiMark; // only words spoken from now on are sent
    queueSave();
  });
  manual.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') root.querySelector<HTMLElement>('[data-a=addManual]')?.click();
  });

  root.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-a]');
    if (!btn) return;
    const id = btn.dataset.id ?? '';
    switch (btn.dataset.a) {
      case 'show': {
        const c = notes.get(id);
        if (c) {
          toPreview(c);
          notes.markShown(id);
          say(L('ai.notes.noteShown'));
        }
        break;
      }
      case 'edit':
        editing = id;
        break;
      case 'editCancel':
        editing = null;
        break;
      case 'editSave': {
        const input = root.querySelector<HTMLInputElement>(`[data-f=editText][data-id="${CSS.escape(id)}"]`);
        if (input) notes.edit(id, input.value);
        editing = null;
        break;
      }
      case 'dismiss':
        notes.dismiss(id);
        break;
      case 'addManual':
        if (notes.addManual(manual.value)) manual.value = '';
        break;
      case 'exportText':
      case 'copy': {
        if (notes.forExport().length === 0) return say(L('ai.notes.nothing'));
        const text = notes.exportText(L('ai.notes.title'));
        if (btn.dataset.a === 'copy') {
          void navigator.clipboard?.writeText(text).then(() => say(L('ai.notes.copied')));
        } else download(`sermon-notes-${new Date().toISOString().slice(0, 10)}.txt`, text);
        return;
      }
      case 'exportSlides': {
        const slides = notes.exportSlides();
        if (slides.length === 0) return say(L('ai.notes.nothing'));
        send({ type: 'APP_ADD_SLIDES', title: L('ai.notes.title'), slides: slides as Slide[] });
        return say(L('ai.notes.slidesAdded'));
      }
      case 'exportSrt': {
        if (notes.segments().length === 0) return say(L('ai.notes.nothing'));
        download(`sermon-transcript-${new Date().toISOString().slice(0, 10)}.srt`, notes.exportSrt(), 'application/x-subrip');
        return;
      }
      case 'clear':
        if (confirm(L('ai.notes.confirmClear'))) {
          notes.clear();
          aiMark = 0;
          editing = null;
        }
        break;
    }
    queueSave();
    paint();
  });
  paint();
}
