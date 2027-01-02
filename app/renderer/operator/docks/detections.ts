import { feedSermonNotes } from './sermonNotes';
/**
 * Detections dock: verses suggested by the voice detector, and the queue of verses to show.
 *
 * Nothing here ever goes to the live output. "Send to Preview" and "Show" only add the verse as a slide and select it in
 * Preview (APP_ADD_SLIDES / SELECT_PREVIEW); the operator still has to take it live in the normal way.
 *
 * Wiring (the merger / AI 1 does this, see HANDBACK.md):
 *   - index.html: an element with id="dock-detections"
 *   - operator.ts: `initDetections()`
 *   - AI 4: `getDetector()?.push(text, final)`  (or the exported `pushTranscript(text, final)`)
 */
import { ensureWords } from './scenes';
import { bookLabel, createDetector, type BibleIndex, type Detection, type Detector, type ReadingState, type TranslationInfo } from '../../../detect/index';
import type { AppEvent } from '../../../shared/appEvents';
import { ctx, esc, note, on, send } from '../core/ctx';
import { getLang, t } from '../core/i18n';
import { bible, bibleVersions } from './library';
import { makeRef, type BookId } from '../../../../state/verseParser';

export interface DetectionsOptions {
  /** Where to draw. Default: the element with id="dock-detections". */
  root?: HTMLElement | null;
  /** Loads a Bible. Default: the same installed text the Bible tab uses. */
  loadBible?: (translation?: string) => Promise<BibleIndex>;
  /** Translations the app has, for "read in NIV". Default: the ones in the Bible tab. */
  listTranslations?: () => TranslationInfo[];
}

interface QueueItem {
  uid: string;
  det: Detection;
  skipped: boolean;
}

const STORE_KEY = 'studio:detections:v1';
const MAX_CARDS = 30;
const MAX_QUEUE = 100;

let detector: Detector | null = null;
let rootEl: HTMLElement | null = null;
let cards: Detection[] = [];
let queue: QueueItem[] = [];
let currentUid: string | null = null;
let threshold = 0.6;
let reading: ReadingState | null = null;
let dragUid: string | null = null;
let seq = 0;

export const getDetector = (): Detector | null => detector;
/** For the voice module: same as getDetector()?.push(...). */
export function pushTranscript(text: string, final: boolean): void {
  if (final) console.info(`detect: received ${text.length} characters`); // TEMPORARY diagnostic
  detector?.push(text, final);
  feedSermonNotes(text, final);
}

/** Label with the app's i18n; the English text is the fallback until the key is added to the tables. */
function L(key: string, english: string, vars?: Record<string, string | number>): string {
  const v = t(key);
  const raw = v === key ? english : v;
  return vars ? raw.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : raw;
}

const refLabel = (d: Pick<Detection, 'ref'>): string => {
  const r = d.ref;
  return `${bookLabel(r.book, getLang())} ${r.chapter}:${r.verse}${r.verseEnd ? `\u2013${r.verseEnd}` : ''}`;
};
const cardKey = (d: Detection): string => `det:${d.translation}:${d.ref.book}.${d.ref.chapter}.${d.ref.verse}${d.ref.verseEnd ? `-${d.ref.verseEnd}` : ''}`;

const versionSelect = (): HTMLSelectElement | null => document.getElementById('bibleVersion') as HTMLSelectElement | null;

/** Adds the verse as a slide and selects it in Preview, using the Bible tab's own slide builder. Never touches Live. */
async function toPreview(d: Detection): Promise<void> {
  const r = d.ref;
  const bilingual = !!(document.getElementById('bilingual') as HTMLInputElement | null)?.checked;
  const slides = await bible.refToSlides(makeRef(r.book as BookId, r.chapter, r.verse, r.verseEnd ?? null), { translationId: d.translation, bilingual });
  if (slides.length === 0) {
    note(L('op.det.sendFailed', 'That verse is not in the installed Bible.'), 4000);
    return;
  }
  const direct = !!(document.getElementById('bibleDirect') as HTMLInputElement | null)?.checked;
  ensureWords(slides[0].section ?? refLabel(d), direct);
  const at = ctx.studio.slides.findIndex((s) => s.id === slides[0].id);
  if (at >= 0) send({ type: 'SELECT_PREVIEW', index: at });
  else send({ type: 'APP_ADD_SLIDES', title: slides[0].section ?? refLabel(d), slides });
  if (direct) send({ type: 'TAKE_LIVE' });
}

// ------------------------------------------------------------------ storage (this computer only)
function save(): void {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify({ threshold, queue, currentUid }));
  } catch {
    // Not remembered this time; the panel still works.
  }
}
function load(): void {
  try {
    const raw = JSON.parse(localStorage.getItem(STORE_KEY) ?? 'null') as { threshold?: unknown; queue?: unknown; currentUid?: unknown } | null;
    if (!raw) return;
    if (typeof raw.threshold === 'number' && raw.threshold >= 0 && raw.threshold <= 1) threshold = raw.threshold;
    if (Array.isArray(raw.queue)) {
      queue = (raw.queue as QueueItem[]).filter((q) => q && typeof q.uid === 'string' && q.det && typeof q.det.text === 'string' && q.det.ref).slice(0, MAX_QUEUE);
    }
    if (typeof raw.currentUid === 'string' && queue.some((q) => q.uid === raw.currentUid)) currentUid = raw.currentUid;
  } catch {
    // Damaged data is ignored.
  }
}

// ------------------------------------------------------------------ drawing
const STYLE = `
.det{display:flex;flex-direction:column;gap:8px;font-size:13px}
.det button{font:inherit;cursor:pointer;padding:3px 8px;border-radius:4px;border:1px solid currentColor;background:transparent;color:inherit;opacity:.85}
.det button:hover:not(:disabled){opacity:1}.det button:disabled{opacity:.35;cursor:default}
.det-head,.det-qhead,.det-reading{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.det-title{font-weight:600;flex:1}.det-thr{display:flex;align-items:center;gap:6px}.det-thr input{width:110px}
.det-reading{padding:4px 8px;border-radius:4px;background:rgba(127,127,127,.18)}
.det-empty{opacity:.65;padding:6px 0}
.det-card{border:1px solid rgba(127,127,127,.45);border-radius:6px;padding:8px;display:flex;flex-direction:column;gap:6px}
.det-card header{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.det-ref{font-weight:600}
.det-badge{font-size:11px;padding:1px 6px;border-radius:10px;background:rgba(127,127,127,.25)}
.det-badge-direct{background:rgba(60,160,90,.35)}.det-badge-quotation{background:rgba(70,130,220,.35)}.det-badge-reading{background:rgba(220,160,40,.35)}
.det-tr{opacity:.7;font-size:11px}.det-text{margin:0;line-height:1.35;max-height:6.5em;overflow:auto}
.det-conf{display:flex;align-items:center;gap:6px}.det-bar{flex:1;height:6px;border-radius:3px;background:rgba(127,127,127,.3);overflow:hidden}
.det-bar i{display:block;height:100%;background:currentColor;opacity:.75}.det-pct{font-variant-numeric:tabular-nums;min-width:3ch;text-align:right}
.det-heard{margin:0;opacity:.7;font-size:12px;font-style:italic}.det-actions{display:flex;gap:6px;flex-wrap:wrap}
.det-queue{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:4px}
.det-q{display:flex;align-items:center;gap:6px;padding:4px 6px;border:1px solid rgba(127,127,127,.35);border-radius:4px}
.det-q[draggable=true]{cursor:grab}.det-q.det-over{outline:2px dashed currentColor}
.det-q.det-current{border-color:currentColor;background:rgba(60,160,90,.22);font-weight:600}.det-q.det-skipped .det-qref{text-decoration:line-through;opacity:.55}
.det-qref{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.det-qbtns{display:flex;gap:4px}
`;

function ensureSkeleton(root: HTMLElement): void {
  if (!document.getElementById('det-style')) {
    const s = document.createElement('style');
    s.id = 'det-style';
    s.textContent = STYLE;
    document.head.appendChild(s);
  }
  root.innerHTML = `
<div class="det">
  <div class="det-head">
    <span class="det-title" data-noi18n></span>
    <label class="det-thr"><span data-det-thr-label data-noi18n></span>
      <input type="range" min="0" max="100" step="1" data-det-thr>
      <output data-det-thr-out></output></label>
    <button type="button" data-det="clear" data-noi18n></button>
  </div>
  <div class="det-reading" data-det-reading hidden></div>
  <div class="det-cards" data-det-cards aria-live="polite"></div>
  <div class="det-qhead">
    <span class="det-title" data-det-qtitle data-noi18n></span>
    <button type="button" data-det="q-next" data-noi18n></button>
    <button type="button" data-det="q-clear" data-noi18n></button>
  </div>
  <ol class="det-queue" data-det-queue></ol>
</div>`;
}

const q = (sel: string): HTMLElement => rootEl?.querySelector(sel) as HTMLElement;

function drawStatic(): void {
  if (!rootEl) return;
  q('.det-title').textContent = L('op.det.title', 'Verse detections');
  q('[data-det-thr-label]').textContent = L('op.det.threshold', 'Minimum confidence');
  const slider = q('[data-det-thr]') as HTMLInputElement;
  if (document.activeElement !== slider) slider.value = String(Math.round(threshold * 100));
  slider.setAttribute('aria-label', L('op.det.threshold', 'Minimum confidence'));
  q('[data-det-thr-out]').textContent = `${Math.round(threshold * 100)}%`;
  (q('[data-det="clear"]') as HTMLButtonElement).textContent = L('op.det.clear', 'Clear');
  q('[data-det-qtitle]').textContent = L('op.det.queue', 'Queue');
  (q('[data-det="q-next"]') as HTMLButtonElement).textContent = L('op.det.showNext', 'Show next');
  (q('[data-det="q-clear"]') as HTMLButtonElement).textContent = L('op.det.clearQueue', 'Clear queue');
}

function drawReading(): void {
  const el = q('[data-det-reading]');
  if (!reading) {
    el.hidden = true;
    return;
  }
  el.hidden = false;
  const where = `${bookLabel(reading.book, getLang())} ${reading.chapter}:${reading.verse}`;
  el.innerHTML = `<span>${esc(L('op.det.reading', 'Reading mode: {where}', { where }))}</span>
    <button type="button" data-det="stop-reading">${esc(L('op.det.stopReading', 'Stop reading'))}</button>`;
}

const BADGE_KEY = {
  direct: ['op.det.badgeDirect', 'Reference'],
  quotation: ['op.det.badgeQuote', 'Quote'],
  reading: ['op.det.badgeReading', 'Reading'],
} as const;

/** The version shown on a card; a list when more than one Bible is installed. */
function versionPicker(d: Detection): string {
  if (bibleVersions.length < 2) return `<span class="det-tr">${esc(d.translation)}</span>`;
  const options = bibleVersions.map((b) => `<option value="${esc(b.id)}"${b.id === d.translation ? ' selected' : ''}>${esc(b.id)}</option>`).join('');
  return `<select class="det-tr" data-det-version="${esc(d.id)}" aria-label="${esc(L('op.det.version', 'Bible version'))}">${options}</select>`;
}

/** Re-reads one card's verse in another version. Preview and Live change only when the operator sends it. */
async function changeVersion(e: Event): Promise<void> {
  const el = e.target as HTMLSelectElement;
  const card = cards.find((c) => c.id === el.dataset?.detVersion);
  if (!card) return;
  const r = card.ref;
  const passage = await bible.getPassage(makeRef(r.book as BookId, r.chapter, r.verse, r.verseEnd ?? null), el.value);
  if (!passage || passage.missing || passage.verses.length === 0) {
    el.value = card.translation;
    note(L('op.det.sendFailed', 'That verse is not in the installed Bible.'), 4000);
    return;
  }
  cards = cards.map((c) => (c.id === card.id ? { ...c, translation: passage.translationId, text: passage.verses.map((v) => v.text).join(' ') } : c));
  drawCards();
}

function drawCards(): void {
  const el = q('[data-det-cards]');
  if (cards.length === 0) {
    el.innerHTML = `<div class="det-empty">${esc(L('op.det.empty', 'Nothing heard yet. Verses that are said or read aloud will appear here.'))}</div>`;
    return;
  }
  el.innerHTML = cards
    .map((d) => {
      const pct = Math.round(d.confidence * 100);
      const [bk, be] = BADGE_KEY[d.strategy];
      return `<article class="det-card" data-id="${esc(d.id)}">
  <header><span class="det-ref">${esc(refLabel(d))}</span><span class="det-badge det-badge-${d.strategy}">${esc(L(bk, be))}</span>${versionPicker(d)}</header>
  <p class="det-text">${esc(d.text)}</p>
  <div class="det-conf"><div class="det-bar" role="meter" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}" aria-label="${esc(L('op.det.confidence', 'Confidence'))}"><i style="width:${pct}%"></i></div><span class="det-pct">${pct}%</span></div>
  <p class="det-heard">${esc(L('op.det.heard', 'Heard:'))} \u201c${esc(d.heard)}\u201d</p>
  <div class="det-actions">
    <button type="button" data-det="send" data-id="${esc(d.id)}">${esc(L('op.det.send', 'Send to Preview'))}</button>
    <button type="button" data-det="enqueue" data-id="${esc(d.id)}">${esc(L('op.det.addQueue', 'Add to queue'))}</button>
    <button type="button" data-det="dismiss" data-id="${esc(d.id)}">${esc(L('op.det.dismiss', 'Dismiss'))}</button>
  </div>
</article>`;
    })
    .join('');
}

function drawQueue(): void {
  const el = q('[data-det-queue]');
  (q('[data-det="q-next"]') as HTMLButtonElement).disabled = queue.every((i) => i.skipped);
  (q('[data-det="q-clear"]') as HTMLButtonElement).disabled = queue.length === 0;
  if (queue.length === 0) {
    el.innerHTML = `<li class="det-empty">${esc(L('op.det.queueEmpty', 'The queue is empty.'))}</li>`;
    return;
  }
  el.innerHTML = queue
    .map((item, i) => {
      const cur = item.uid === currentUid;
      const label = `${refLabel(item.det)} (${item.det.translation})`;
      const b = (act: string, text: string, disabled = false): string =>
        `<button type="button" data-det="${act}" data-uid="${esc(item.uid)}" aria-label="${esc(`${text}: ${label}`)}"${disabled ? ' disabled' : ''}>${esc(text)}</button>`;
      return `<li class="det-q${cur ? ' det-current' : ''}${item.skipped ? ' det-skipped' : ''}" draggable="true" data-uid="${esc(item.uid)}"${cur ? ' aria-current="true"' : ''}>
  <span class="det-qref" title="${esc(item.det.text)}">${esc(label)}</span>
  <span class="det-qbtns">${b('show', L('op.det.show', 'Show'))}${b('up', '\u2191', i === 0)}${b('down', '\u2193', i === queue.length - 1)}${b('skip', item.skipped ? L('op.det.unskip', 'Unskip') : L('op.det.skip', 'Skip'))}${b('remove', L('op.det.remove', 'Remove'))}</span>
</li>`;
    })
    .join('');
}

function drawAll(): void {
  if (!rootEl) return;
  drawStatic();
  drawReading();
  drawCards();
  drawQueue();
}

// ------------------------------------------------------------------ actions
function addCard(d: Detection): void {
  console.info(`detect: card ${d.ref.book} ${d.ref.chapter}:${d.ref.verse} (${d.strategy}, ${Math.round(d.confidence * 100)}%, ${d.translation})`); // TEMPORARY diagnostic
  cards = [d, ...cards.filter((c) => cardKey(c) !== cardKey(d))].slice(0, MAX_CARDS);
  drawCards();
}

function enqueue(d: Detection): void {
  if (queue.some((i) => cardKey(i.det) === cardKey(d))) {
    note(L('op.det.alreadyQueued', 'Already in the queue.'), 3000);
    return;
  }
  if (queue.length >= MAX_QUEUE) {
    note(L('op.det.queueFull', 'The queue is full.'), 3000);
    return;
  }
  queue.push({ uid: `q${Date.now().toString(36)}${++seq}`, det: d, skipped: false });
  save();
  drawQueue();
}

function showQueueItem(uid: string): void {
  const item = queue.find((i) => i.uid === uid);
  if (!item) return;
  void toPreview(item.det);
  currentUid = uid;
  save();
  drawQueue();
}

function move(uid: string, to: number): void {
  const from = queue.findIndex((i) => i.uid === uid);
  if (from < 0) return;
  const [item] = queue.splice(from, 1);
  queue.splice(Math.max(0, Math.min(to, queue.length)), 0, item);
  save();
  drawQueue();
}

function onClick(e: Event): void {
  const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-det]');
  if (!btn || !rootEl?.contains(btn)) return;
  const act = btn.dataset.det;
  const id = btn.dataset.id;
  const uid = btn.dataset.uid;
  const card = id ? cards.find((c) => c.id === id) : undefined;
  switch (act) {
    case 'send':
      if (card) void toPreview(card);
      break;
    case 'enqueue':
      if (card) enqueue(card);
      break;
    case 'dismiss':
      cards = cards.filter((c) => c.id !== id);
      drawCards();
      break;
    case 'clear':
      cards = [];
      drawCards();
      break;
    case 'show':
      if (uid) showQueueItem(uid);
      break;
    case 'up':
    case 'down': {
      const at = queue.findIndex((i) => i.uid === uid);
      if (at >= 0 && uid) move(uid, act === 'up' ? at - 1 : at + 1);
      break;
    }
    case 'skip': {
      const item = queue.find((i) => i.uid === uid);
      if (item) {
        item.skipped = !item.skipped;
        save();
        drawQueue();
      }
      break;
    }
    case 'remove':
      queue = queue.filter((i) => i.uid !== uid);
      if (currentUid === uid) currentUid = null;
      save();
      drawQueue();
      break;
    case 'q-clear':
      queue = [];
      currentUid = null;
      save();
      drawQueue();
      break;
    case 'q-next': {
      const from = queue.findIndex((i) => i.uid === currentUid);
      const next = queue.slice(from + 1).find((i) => !i.skipped);
      if (next) showQueueItem(next.uid);
      else note(L('op.det.queueEnd', 'No more verses in the queue.'), 3000);
      break;
    }
    case 'stop-reading':
      detector?.push('Stop reading.', true);
      break;
    default:
  }
}

function onInput(e: Event): void {
  const el = e.target as HTMLInputElement;
  if (!el.matches('[data-det-thr]')) return;
  threshold = Number(el.value) / 100;
  detector?.setThreshold(threshold);
  q('[data-det-thr-out]').textContent = `${Math.round(threshold * 100)}%`;
  save();
}

function onDrag(e: DragEvent): void {
  const li = (e.target as HTMLElement).closest<HTMLElement>('li.det-q');
  if (e.type === 'dragstart') {
    dragUid = li?.dataset.uid ?? null;
    if (dragUid && e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', dragUid);
    }
    return;
  }
  if (!dragUid) return;
  if (e.type === 'dragover' && li) {
    e.preventDefault();
    rootEl?.querySelectorAll('.det-over').forEach((n) => n.classList.remove('det-over'));
    li.classList.add('det-over');
  } else if (e.type === 'drop' && li) {
    e.preventDefault();
    const to = queue.findIndex((i) => i.uid === li.dataset.uid);
    if (to >= 0) move(dragUid, to);
    dragUid = null;
  } else if (e.type === 'dragend') {
    dragUid = null;
    rootEl?.querySelectorAll('.det-over').forEach((n) => n.classList.remove('det-over'));
  }
}

// ------------------------------------------------------------------ start
const defaultLoad = async (translation?: string): Promise<BibleIndex> => {
  const pack = await bible.exportPack(translation);
  if (!pack) throw new Error('no Bible is installed');
  return pack as BibleIndex;
};
const installedTranslations = (): TranslationInfo[] => bibleVersions.map((b) => ({ id: b.id, name: b.name }));

/** Builds the panel and the detector. Safe to call once; returns the detector (null when there is no place to draw). */
export function initDetections(opts: DetectionsOptions = {}): Detector | null {
  const root = opts.root === undefined ? document.getElementById('dock-detections') : opts.root;
  if (!root) {
    console.warn('detections: no element with id "dock-detections"; the panel was not started');
    return null;
  }
  if (detector) return detector;
  rootEl = root;
  load();
  ensureSkeleton(root);

  detector = createDetector({
    loadBible: opts.loadBible ?? defaultLoad,
    listTranslations: opts.listTranslations ?? installedTranslations,
  });
  detector.setThreshold(threshold);
  detector.setLanguage(getLang());
  detector.onDetection(addCard);
  detector.onReading((s) => {
    reading = s;
    drawReading();
  });
  detector.onTranslationRequest((id) => {
    const sel = versionSelect();
    if (sel) sel.value = id;
    note(L('op.det.translationAsked', 'Verses are now read in {id}.', { id }), 4000);
  });
  // Verses come from the translation chosen in the Bible tab; reload when Bibles are installed or changed.
  const follow = (): void => detector?.setTranslation(versionSelect()?.value ?? '');
  versionSelect()?.addEventListener('change', follow);
  on('bibles', () => {
    drawCards();
    detector?.reload();
    follow();
  });

  root.addEventListener('click', onClick);
  root.addEventListener('input', onInput);
  root.addEventListener('change', (e) => void changeVersion(e));
  for (const type of ['dragstart', 'dragover', 'drop', 'dragend'] as const) root.addEventListener(type, onDrag as EventListener);
  on('lang', () => {
    detector?.setLanguage(getLang());
    drawAll();
  });
  drawAll();
  return detector;
}
