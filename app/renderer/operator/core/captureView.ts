/**
 * Screen and window capture chooser: a grid of what can be captured (thumbnails from listCaptureSources(),
 * a Refresh button) and a LIVE view of the chosen one. Used by Add Source and Properties.
 * The live view asks the window for the same sourceId the output will use:
 *   getUserMedia({ video: { mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId } } })
 * AI 2 allows that without a prompt (REQUESTS.md). If it fails the thumbnail is shown instead.
 */
import { t } from './i18n';
import { h } from './sourceKit';

export interface CaptureItem {
  id: string;
  name: string;
  kind: 'display' | 'window';
  thumbnail: string;
}
type CaptureReply = { ok: true; value: CaptureItem[] } | { ok: false; error?: string };
interface CaptureCapable {
  listCaptureSources?: () => Promise<CaptureReply>;
}

export interface CaptureChooser {
  settings: HTMLElement;
  live: HTMLElement;
  dispose(): void;
}

export function captureChooser(kind: 'display' | 'window', current: { sourceId: string; label: string }, onPick: (id: string, label: string) => void): CaptureChooser {
  const settings = h('div', 'cap-settings');
  const live = h('div', 'se-live cap-live');
  const head = h('div', 'cap-head');
  const refresh = h('button', 'as-btn small', t('op.cap.refresh'));
  const status = h('span', 'cap-status');
  head.append(refresh, status);
  const grid = h('div', 'cap-grid');
  settings.append(head, grid);

  let items: CaptureItem[] = [];
  let chosen = current.sourceId;
  let stream: MediaStream | undefined;
  let closed = false;
  let watchToken = 0;
  const stopStream = () => {
    stream?.getTracks().forEach((tr) => tr.stop());
    stream = undefined;
  };

  const showLive = async (item: CaptureItem | null, id: string, label: string): Promise<void> => {
    const token = ++watchToken;
    stopStream();
    if (!id) {
      live.replaceChildren(h('p', 'se-hint', t(kind === 'display' ? 'op.cap.pickScreen' : 'op.cap.pickWindow')));
      return;
    }
    const still = () => {
      const box = h('div', 'cap-still');
      if (item?.thumbnail) {
        const img = h('img');
        img.src = item.thumbnail;
        img.alt = label;
        box.append(img);
      }
      box.append(h('p', 'se-hint', item ? t('op.cap.noLive') : t('op.cap.gone', { name: label })));
      live.replaceChildren(box);
    };
    try {
      const constraints = { audio: false, video: { mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId: id, maxWidth: 1280, maxHeight: 720, maxFrameRate: 15 } } };
      const next = await navigator.mediaDevices.getUserMedia(constraints as unknown as MediaStreamConstraints);
      if (closed || token !== watchToken) {
        next.getTracks().forEach((tr) => tr.stop());
        return;
      }
      stream = next;
      const video = h('video');
      video.autoplay = true;
      video.muted = true;
      video.playsInline = true;
      video.srcObject = next;
      live.replaceChildren(video, h('p', 'se-hint', label));
    } catch {
      if (!closed && token === watchToken) still();
    }
  };

  const pick = (item: CaptureItem): void => {
    chosen = item.id;
    onPick(item.id, item.name);
    draw();
    void showLive(item, item.id, item.name);
  };

  function draw(): void {
    const list = items.filter((c) => c.kind === kind);
    grid.replaceChildren(
      ...list.map((c) => {
        const b = h('button', `as-tile${c.id === chosen ? ' sel' : ''}`);
        b.type = 'button';
        if (c.thumbnail) {
          const img = h('img');
          img.src = c.thumbnail;
          img.alt = '';
          b.append(img);
        }
        b.append(h('span', '', c.name));
        b.onclick = () => pick(c);
        return b;
      }),
    );
    if (list.length === 0 && status.textContent === '') status.textContent = t(kind === 'display' ? 'op.cap.noScreens' : 'op.cap.noWindows');
  }

  async function load(): Promise<void> {
    status.textContent = t('op.cap.loading');
    refresh.disabled = true;
    const api = window.studioApi as unknown as CaptureCapable | undefined;
    let r: CaptureReply = { ok: false };
    try {
      if (typeof api?.listCaptureSources === 'function') r = await api.listCaptureSources();
    } catch {
      r = { ok: false };
    }
    if (closed) return;
    refresh.disabled = false;
    if (!r.ok) {
      items = [];
      status.textContent = t('op.cap.unavailable');
      grid.replaceChildren();
      return;
    }
    items = r.value.filter((c) => c && typeof c.id === 'string');
    status.textContent = '';
    draw();
    // Keep the live view of what was chosen before; if it is still listed use its thumbnail.
    if (chosen) void showLive(items.find((c) => c.id === chosen) ?? null, chosen, current.label || chosen);
  }

  refresh.onclick = () => void load();
  void showLive(null, '', '');
  void load();
  return {
    settings,
    live,
    dispose: () => {
      closed = true;
      watchToken++;
      stopStream();
    },
  };
}
