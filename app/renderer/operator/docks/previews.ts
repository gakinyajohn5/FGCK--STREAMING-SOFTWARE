/**
 * The three boxes under the centre, always visible together:
 *   Preview (next up)  |  Live Projector  |  Live Stream
 * Each one draws what that output draws. The Preview box can also show a background that is NOT live yet
 * (Library > Backgrounds > "Preview first"): see setPreviewBg().
 *
 * TODO(ai3): AI 3 builds app/renderer/shared/outputPreview.ts with
 *   mountOutputPreview(el, 'screen' | 'stream', getFrame, { fps, showSources }): { update(); stop() }
 * which draws the true animated background, the words and the visible sources of the active scene. Until that
 * file is merged every box keeps the old drawing below (renderChannelToElement). The swap is in PreviewBox.draw():
 * mount once with `getFrame = () => this.frame` and call `handle.update()` instead of renderChannelToElement.
 */
import { CHURCH_PROFILE } from '../../../../config/churchProfile';
import { buildOutputModel, renderChannelToElement } from '../../../../render/outputs';
import type { StudioState } from '../../../../types';
import { mountOutputPreview, type OutputPreviewHandle } from '../../shared/outputPreview';
import { afterRender } from '../../shared/stagePost';
import { $, ctx } from '../core/ctx';
import { prefs } from '../core/prefs';
import { windowBridge } from '../../shared/stageBridge';
import { draftScenes } from './scenes';

export type Channel = 'screen' | 'stream';

class PreviewBox {
  private readonly stage: HTMLElement;
  private handle?: OutputPreviewHandle;
  private handleChannel?: Channel;
  private frame: Parameters<typeof mountOutputPreview>[2] extends () => infer F ? F : never = null;
  constructor(private readonly box: HTMLElement, private readonly draft = false) {
    this.stage = box.querySelector('.stage') as HTMLElement;
    const fit = () => {
      if (box.clientWidth > 0) this.stage.style.transform = `scale(${box.clientWidth / 1280})`;
    };
    new ResizeObserver(fit).observe(box);
    fit();
  }
  draw(channel: Channel, index: number, state: StudioState): void {
    try {
      const now = Date.now();
      // True preview: the same drawing code as the real outputs (animated background, sources, camera).
      this.frame = { output: channel, songTitle: state.songTitle, slide: state.slides[index] ?? null, channel: state[channel], overlays: state.overlays };
      this.box.dataset.channel = channel;
      if (this.handleChannel !== channel) {
        this.handle?.stop();
        this.handle = mountOutputPreview(this.box, channel, () => this.frame, { fps: 15, bridge: this.draft ? { ...windowBridge(), getScenes: draftScenes.get, onScenes: draftScenes.on } : undefined });
        this.handleChannel = channel;
        this.stage.style.display = 'none';
      }
      this.handle?.update();
      return;
      // Old drawing kept below as a fallback if the preview helper throws.
      renderChannelToElement(this.stage, buildOutputModel(state, channel, CHURCH_PROFILE, {}, index), { nowMs: now });
      afterRender(this.stage, now);
    } catch {
      this.stage.style.display = '';
      this.handle = undefined;
      this.handleChannel = undefined;
      // Keep the last picture.
    }
  }
}

/** The stream monitor stays closed until asked for (it also opens by itself while streaming). */
function initStreamView(): void {
  const button = document.getElementById('streamViewBtn');
  if (!button) return;
  const set = (on: boolean) => {
    document.body.classList.toggle('show-stream', on);
    button.setAttribute('aria-pressed', String(on));
    try { localStorage.setItem('fgck.streamView', on ? 'on' : 'off'); } catch { /* not remembered */ }
  };
  let saved = false;
  try { saved = localStorage.getItem('fgck.streamView') === 'on'; } catch { /* closed */ }
  set(saved);
  button.onclick = () => set(!document.body.classList.contains('show-stream'));
}

let preview: PreviewBox;
let liveScreen: PreviewBox;
let liveStream: PreviewBox;

/** Backgrounds the operator is looking at but has not sent live. Only the Preview box uses them. */
const pendingBg: Partial<Record<Channel, string>> = {};

export function setPreviewBg(target: Channel | 'both', bgId: string | null): void {
  for (const ch of ['screen', 'stream'] as const) {
    if (target !== 'both' && target !== ch) continue;
    if (bgId) pendingBg[ch] = bgId;
    else delete pendingBg[ch];
  }
  drawPreviews();
}
export const previewBgFor = (channel: Channel): string | undefined => pendingBg[channel];

function stateFor(channel: Channel): StudioState {
  const bgId = pendingBg[channel];
  if (!bgId) return ctx.studio;
  return { ...ctx.studio, [channel]: { ...ctx.studio[channel], bgId } } as StudioState;
}

export function drawPreviews(): void {
  const s = ctx.studio;
  if (prefs.studioMode) preview.draw(prefs.liveView, s.previewIndex, stateFor(prefs.liveView));
  liveScreen.draw('screen', s.liveIndex, s);
  liveStream.draw('stream', s.liveIndex, s);
}

export function initPreviews(): void {
  // TV graphics over every monitor box, only while something is showing.
  setInterval(() => void (window.dockApi as unknown as { tvUrl?: () => Promise<string | null> } | undefined)?.tvUrl?.().then((url) => {
    for (const [id, out] of [['monPreview', 'screen'], ['monLive', 'screen'], ['monLiveStream', 'stream']] as const) {
      const box = document.getElementById(id);
      if (!box) continue;
      let frame = box.querySelector<HTMLIFrameElement>(':scope > iframe.tv-mon');
      if (!url) { frame?.remove(); continue; }
      const channel = id === 'monPreview' && box.dataset.channel === 'stream' ? 'stream' : out;
      const src = `${url}?view=screen&out=${channel}`;
      if (!frame) {
        frame = document.createElement('iframe');
        frame.className = 'tv-mon';
        frame.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;border:0;pointer-events:none;z-index:5;color-scheme:normal';
        box.style.position = 'relative';
        box.append(frame);
      }
      if (frame.getAttribute('src') !== src) frame.src = src;
    }
  }), 1000);
  preview = new PreviewBox($('monPreview'), true);
  liveScreen = new PreviewBox($('monLive'));
  liveStream = new PreviewBox($('monLiveStream'));
  initStreamView();
}
