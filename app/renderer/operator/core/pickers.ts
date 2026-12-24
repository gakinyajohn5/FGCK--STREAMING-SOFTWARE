/**
 * Choosing a file and showing it big BEFORE it is added.
 *  - pickFiles(): the app's own file window (studioApi.pickMedia). If the main program cannot do it yet
 *    ({ ok:false } or no such method) we fall back to <input type=file>. That gives a preview only: a file
 *    input has no path to save, so the result is marked previewOnly and the callers refuse to save it.
 *  - mediaPreview(): big picture, video with play/pause and a seek bar, or a small audio player.
 */
import { h } from './sourceKit';
import { t } from './i18n';

export type PickKind = 'image' | 'video' | 'audio' | 'any';
export interface Picked {
  url: string;
  kind: 'image' | 'video' | 'audio';
  name: string;
  /** Came from the fallback file input: good for looking at, not for saving. */
  previewOnly?: boolean;
}
type PickReply = { ok: true; value: unknown[] } | { ok: false; error?: string };
interface PickCapable {
  pickMedia?: (kind: PickKind, multiple: boolean) => Promise<PickReply>;
}

const ACCEPT: Record<PickKind, string> = { image: 'image/*', video: 'video/*', audio: 'audio/*', any: 'image/*,video/*,audio/*' };
const kindOfMime = (mime: string): Picked['kind'] | null => (mime.startsWith('image/') ? 'image' : mime.startsWith('video/') ? 'video' : mime.startsWith('audio/') ? 'audio' : null);

function clean(list: unknown[]): Picked[] {
  const out: Picked[] = [];
  for (const raw of list) {
    const f = raw as { url?: unknown; kind?: unknown; name?: unknown };
    if (typeof f?.url !== 'string' || !f.url) continue;
    const kind = f.kind === 'image' || f.kind === 'video' || f.kind === 'audio' ? f.kind : null;
    if (!kind) continue;
    out.push({ url: f.url, kind, name: typeof f.name === 'string' && f.name ? f.name : f.url.split('/').pop() ?? 'file' });
  }
  return out;
}

const blobUrls = new Set<string>();
/** Frees the temporary addresses made by the fallback. Call when a window closes. */
export function releasePreviewFiles(): void {
  blobUrls.forEach((u) => URL.revokeObjectURL(u));
  blobUrls.clear();
}

function pickWithInput(kind: PickKind, multiple: boolean): Promise<Picked[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = ACCEPT[kind];
    input.multiple = multiple;
    input.onchange = () => {
      const out: Picked[] = [];
      for (const f of Array.from(input.files ?? [])) {
        const k = kindOfMime(f.type);
        if (!k || (kind !== 'any' && k !== kind)) continue;
        const url = URL.createObjectURL(f);
        blobUrls.add(url);
        out.push({ url, kind: k, name: f.name, previewOnly: true });
      }
      resolve(out);
    };
    input.oncancel = () => resolve([]);
    input.click();
  });
}

/** previewOnly is true when the fallback was used (REQUESTS.md asks AI 2 for the real picker). */
export async function pickFiles(kind: PickKind, multiple: boolean): Promise<{ files: Picked[]; previewOnly: boolean }> {
  const api = window.studioApi as unknown as PickCapable | undefined;
  if (typeof api?.pickMedia === 'function') {
    try {
      const r = await api.pickMedia(kind, multiple);
      if (r.ok) return { files: clean(r.value), previewOnly: false };
    } catch {
      // Fall through to the file input.
    }
  }
  return { files: await pickWithInput(kind, multiple), previewOnly: true };
}

const clock = (sec: number): string => {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const m = Math.floor(sec / 60);
  return `${m}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
};

export interface PreviewHandle {
  el: HTMLElement;
  /** Stops playing and lets go of the file. */
  stop(): void;
}

export function mediaPreview(url: string, kind: Picked['kind'], name = ''): PreviewHandle {
  const box = h('div', `mp mp-${kind}`);
  const fail = () => box.replaceChildren(h('p', 'mp-err', t('op.mp.cannot')));
  if (kind === 'image') {
    const img = h('img');
    img.alt = name || t('op.mp.preview');
    img.src = url;
    img.onerror = fail;
    box.append(img);
    return { el: box, stop: () => img.removeAttribute('src') };
  }
  if (kind === 'audio') {
    const audio = h('audio');
    audio.controls = true;
    audio.preload = 'metadata';
    audio.src = url;
    audio.onerror = fail;
    if (name) box.append(h('p', 'mp-name', name));
    box.append(audio);
    return { el: box, stop: () => { audio.pause(); audio.removeAttribute('src'); audio.load(); } };
  }
  const video = h('video');
  video.preload = 'metadata';
  video.playsInline = true;
  video.src = url;
  video.onerror = fail;
  const play = h('button', 'plain small mp-play');
  const seek = h('input', 'mp-seek');
  seek.type = 'range';
  seek.min = '0';
  seek.max = '1000';
  seek.value = '0';
  seek.setAttribute('aria-label', t('op.mp.seek'));
  const time = h('span', 'mp-time', '0:00 / 0:00');
  const paint = () => {
    play.textContent = video.paused ? '▶' : '⏸';
    play.setAttribute('aria-label', video.paused ? t('op.mp.play') : t('op.mp.pause'));
  };
  paint();
  let dragging = false;
  play.onclick = () => (video.paused ? void video.play().catch(() => undefined) : video.pause());
  video.onclick = play.onclick;
  video.onplay = video.onpause = paint;
  video.ontimeupdate = () => {
    if (!dragging && video.duration > 0) seek.value = String((video.currentTime / video.duration) * 1000);
    time.textContent = `${clock(video.currentTime)} / ${clock(video.duration)}`;
  };
  video.onloadedmetadata = video.ontimeupdate;
  seek.onpointerdown = () => { dragging = true; };
  seek.onpointerup = () => { dragging = false; };
  seek.oninput = () => {
    if (video.duration > 0) video.currentTime = (video.duration * Number(seek.value)) / 1000;
  };
  const bar = h('div', 'mp-bar');
  bar.append(play, seek, time);
  box.append(video, bar);
  return { el: box, stop: () => { video.pause(); video.removeAttribute('src'); video.load(); } };
}
