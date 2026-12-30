/**
 * Library > Media: photos and videos from Videos/<CHURCH_PROFILE.shortName>/media.
 * Click a file (or "Choose file…") to see it BIG first: picture, video with play/pause and a seek bar, or a small
 * audio player. Then "Add to scene" makes a source in the active scene, "Show as slide" keeps the old behaviour.
 * The main process lists the folder (request in REQUESTS.md). Until that exists the panel says so.
 * "Show" puts a slide { kind:'blank', lines:[], ref: mediaRef(kind, fileUrl) } in the slide list.
 * "As background" (photos only) makes the picture the background of both outputs with photoBgId(fileUrl).
 */
import { CHURCH_PROFILE } from '../../../../config/churchProfile';
import type { SlideItem } from '../../../../types';
import { registerActs } from '../core/acts';
import { $, ctx, esc, note, on, send, sendStudio } from '../core/ctx';
import { t } from '../core/i18n';
import { mediaLister, type MediaFile } from '../core/mediaApi';
import { mediaPreview, pickFiles, releasePreviewFiles, type PreviewHandle } from '../core/pickers';
import { mediaRef, photoBgId } from '../core/phase2bridge';
import { baseName, makeAny } from '../core/sourceKit';
import { addSources } from './scenes';

/** What the big preview shows: a file from the folder list or one chosen with "Choose file…". */
interface Chosen { name: string; url: string; kind: 'image' | 'video' | 'audio'; previewOnly: boolean }
let chosen: Chosen | null = null;
let handle: PreviewHandle | null = null;
let files: MediaFile[] = [];
let state: 'idle' | 'loading' | 'ok' | 'noapi' | 'error' = 'idle';
let errorText = '';

const sizeText = (n: number): string => (n >= 1_048_576 ? t('op.media.sizeMb', { n: (n / 1_048_576).toFixed(1) }) : t('op.media.size', { n: Math.max(1, Math.round(n / 1024)) }));

export function renderMedia(): void {
  $('mediaFolder').textContent = t('op.media.folder', { name: CHURCH_PROFILE.folder ?? CHURCH_PROFILE.shortName });
  const note_ = $('mediaNote');
  const list = $('mediaList');
  note_.textContent = '';
  if (state === 'noapi') {
    list.innerHTML = `<li class="empty">${esc(t('op.media.noApi'))}</li>`;
    return;
  }
  if (state === 'loading') {
    list.innerHTML = `<li class="empty">${esc(t('op.media.loading'))}</li>`;
    return;
  }
  if (state === 'error') {
    list.innerHTML = `<li class="empty">${esc(t('op.media.failed', { error: errorText }))}</li>`;
    return;
  }
  if (files.length === 0) {
    list.innerHTML = `<li class="empty">${esc(t('op.media.empty'))}</li>`;
    return;
  }
  list.innerHTML = files
    .map((f, i) => {
      const pic = f.kind === 'image' ? `<img class="th" alt="" loading="lazy" src="${esc(f.url)}">` : `<img class="th" alt="" data-video="${esc(f.url)}"${stills.get(f.url) ? ` src="${stills.get(f.url)}"` : ''}>`;
      return `<li data-act="media-select" data-i="${i}" class="${chosen?.url === f.url ? 'sel' : ''}">${pic}<span class="nm"><span class="t" title="${esc(f.name)}">${esc(f.name)}</span><span class="s">${esc(f.kind === 'image' ? t('op.media.image') : t('op.media.video'))} · ${esc(sizeText(f.sizeBytes))}</span></span>
        <span class="acts"><button class="plain small" data-act="media-show" data-i="${i}">${esc(t('op.media.show'))}</button>${f.kind === 'image' ? `<button class="plain small" data-act="media-bg" data-i="${i}">${esc(t('op.media.asBg'))}</button>` : ''}</span></li>`;
    })
    .join('');
  void makeStills();
}

/** One small still picture per video, made once, one file at a time, so the list never keeps videos open. */
const stills = new Map<string, string>(); // url -> data picture ('' = could not read it)
let making = false;

function grabStill(url: string): Promise<string> {
  return new Promise((resolve) => {
    const v = document.createElement('video');
    let done = false;
    const finish = (data: string) => {
      if (done) return;
      done = true;
      clearTimeout(limit);
      v.removeAttribute('src');
      v.load();
      resolve(data);
    };
    const limit = setTimeout(() => finish(''), 8000);
    v.muted = true;
    v.preload = 'auto';
    v.onerror = () => finish('');
    v.onloadedmetadata = () => { v.currentTime = Math.min(1, (v.duration || 0) / 2); };
    v.onseeked = () => {
      try {
        const c = document.createElement('canvas');
        c.width = 160;
        c.height = 90;
        c.getContext('2d')!.drawImage(v, 0, 0, 160, 90);
        finish(c.toDataURL('image/jpeg', 0.7));
      } catch {
        finish('');
      }
    };
    v.src = url;
  });
}

async function makeStills(): Promise<void> {
  if (making) return;
  making = true;
  try {
    let f: MediaFile | undefined;
    while ((f = files.find((x) => x.kind === 'video' && !stills.has(x.url)))) {
      const url = f.url;
      const data = await grabStill(url);
      stills.set(url, data);
      if (data) document.querySelectorAll<HTMLImageElement>('#mediaList img[data-video]').forEach((i) => { if (i.dataset.video === url) i.src = data; });
    }
  } finally {
    making = false;
  }
}

function closePreview(): void {
  handle?.stop();
  handle = null;
  chosen = null;
  releasePreviewFiles();
  $('mediaPreview').hidden = true;
  $('mediaPrevBox').replaceChildren();
  renderMedia();
}

function previewFile(c: Chosen): void {
  handle?.stop();
  chosen = c;
  handle = mediaPreview(c.url, c.kind, c.name);
  $('mediaPrevBox').replaceChildren(handle.el);
  $('mediaPrevName').textContent = c.previewOnly ? `${c.name} — ${t('op.mp.previewOnly')}` : c.name;
  const noSave = c.previewOnly;
  ($('mediaAddScene') as HTMLButtonElement).disabled = noSave || (c.kind !== 'image' && c.kind !== 'video' && c.kind !== 'audio');
  ($('mediaShowSel') as HTMLButtonElement).disabled = noSave || c.kind === 'audio';
  $('mediaPreview').hidden = false;
  renderMedia();
}

/** "Add to scene": a source in the active scene (picture -> Image, video/audio -> Media). */
function addToScene(c: Chosen): void {
  const src = c.kind === 'image'
    ? makeAny('image', baseName(c.name), { url: c.url })
    : makeAny('media', baseName(c.name), { url: c.url, loop: c.kind === 'video', muted: false, volume: 1 });
  addSources([src]);
  note(t('op.media.addedScene', { name: c.name }), 3500);
}

export async function refreshMedia(): Promise<void> {
  const lister = mediaLister();
  if (!lister) {
    state = 'noapi';
    renderMedia();
    return;
  }
  state = 'loading';
  renderMedia();
  try {
    const r = await lister();
    if (r.ok) {
      files = r.value.filter((f) => f && typeof f.url === 'string' && (f.kind === 'image' || f.kind === 'video'));
      state = 'ok';
    } else {
      state = 'error';
      errorText = r.error.slice(0, 160);
    }
  } catch {
    state = 'error';
    errorText = '…';
  }
  renderMedia();
}

function showFile(i: number): void {
  const f = files[i];
  if (!f) return;
  showAsSlide(f, i);
}

function showAsSlide(f: { name: string; kind: 'image' | 'video'; url: string }, i = 0): void {
  const ref = mediaRef(f.kind, f.url);
  if (!ref) {
    note(t('op.media.badRef'), 5000);
    return;
  }
  const slide: SlideItem = { id: `media:${Date.now().toString(36)}:${i}`, kind: 'blank', section: f.name.slice(0, 80), lines: [], ref };
  send({ type: 'APP_ADD_SLIDES', title: ctx.studio.songTitle, slides: [slide] });
  note(t('op.media.added', { name: f.name }), 3500);
}

function useAsBackground(i: number): void {
  const f = files[i];
  if (!f || f.kind !== 'image') return;
  const bgId = photoBgId(f.url);
  if (!bgId) {
    note(t('op.media.badRef'), 5000);
    return;
  }
  sendStudio({ type: 'SET_CHANNEL_BG', target: 'both', bgId });
  note(t('op.media.bgSet', { name: f.name }), 3500);
}

export function initMedia(): void {
  registerActs({
    'media-refresh': () => refreshMedia(),
    'media-show': (el, e) => { e.stopPropagation(); showFile(Number(el.dataset.i)); },
    'media-bg': (el, e) => { e.stopPropagation(); useAsBackground(Number(el.dataset.i)); },
    'media-select': (el) => {
      const f = files[Number(el.dataset.i)];
      if (f) previewFile({ name: f.name, url: f.url, kind: f.kind, previewOnly: false });
    },
    'media-pick': async () => {
      const r = await pickFiles('any', false);
      const f = r.files[0];
      if (f) previewFile({ name: f.name, url: f.url, kind: f.kind, previewOnly: r.previewOnly });
    },
    'media-add-scene': () => { if (chosen && !chosen.previewOnly) addToScene(chosen); },
    'media-show-sel': () => { if (chosen && !chosen.previewOnly && chosen.kind !== 'audio') showAsSlide({ name: chosen.name, kind: chosen.kind, url: chosen.url }); },
    'media-prev-close': () => closePreview(),
  });
  on('lang', renderMedia);
  renderMedia();
}
