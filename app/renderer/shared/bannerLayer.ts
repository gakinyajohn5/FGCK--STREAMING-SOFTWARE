/**
 * The name-over-video banner. One per output window, drawn by StageComposer above the whole stage.
 * The Banner dock sends the messages; the dock preview draws the words with the same code.
 */
import { STAGE_H, STAGE_W } from './sceneLayout';
import type { Channel } from './sceneLayout';

export interface BannerSpec {
  /** A new number restarts the video; the same number only updates the words. */
  seq: number;
  videoUrl: string;
  loop: boolean;
  name: string;
  role: string;
  /** Top left corner of the words, as a fraction of the stage. */
  x: number;
  y: number;
  /** Name size in stage pixels (720p). The role is 60 % of it. */
  size: number;
  colour: string;
}
export type BannerData = { type: 'show'; spec: BannerSpec } | { type: 'hide' };

const clamp = (v: unknown, lo: number, hi: number, fb: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fb);
const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.slice(0, max) : '');

/** Anything that is not a file on this computer is treated as "no video". */
export function readSpec(raw: unknown): BannerSpec {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const url = text(r.videoUrl, 2000);
  return {
    seq: clamp(r.seq, 0, Number.MAX_SAFE_INTEGER, 0),
    videoUrl: /^(file|blob):/i.test(url) ? url : '',
    loop: r.loop === true,
    name: text(r.name, 80),
    role: text(r.role, 120),
    x: clamp(r.x, 0, 0.95, 0.08),
    y: clamp(r.y, 0, 0.95, 0.74),
    size: clamp(r.size, 20, 120, 48),
    colour: typeof r.colour === 'string' && /^#[0-9a-f]{6}$/i.test(r.colour) ? r.colour : '#ffffff',
  };
}

/** Puts the name and role on a 1280x720 box. `bar` = the plain bar used when there is no video. */
export function paintWords(box: HTMLElement, s: BannerSpec, bar: boolean): void {
  Object.assign(box.style, {
    position: 'absolute',
    left: `${s.x * STAGE_W}px`,
    top: `${s.y * STAGE_H}px`,
    maxWidth: `${(1 - s.x) * STAGE_W}px`,
    boxSizing: 'border-box',
    padding: '8px 20px',
    background: bar ? 'rgba(10,20,45,0.92)' : 'transparent',
    color: s.colour,
    fontFamily: '"Segoe UI", system-ui, sans-serif',
    textShadow: '0 2px 4px rgba(0,0,0,0.8)',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    lineHeight: '1.2',
  });
  const line = (value: string, px: number, weight: string): HTMLElement => {
    const d = box.ownerDocument.createElement('div');
    d.textContent = value;
    Object.assign(d.style, { fontSize: `${px}px`, fontWeight: weight, overflow: 'hidden', textOverflow: 'ellipsis' });
    return d;
  };
  box.replaceChildren(line(s.name, s.size, '700'), ...(s.role ? [line(s.role, Math.round(s.size * 0.6), '400')] : []));
}

export class BannerLayer {
  private readonly el = document.createElement('div');
  private readonly words = document.createElement('div');
  private video: HTMLVideoElement | null = null;
  private videoHost: HTMLElement | null = null;
  private spec: BannerSpec | null = null;
  private broken = false;
  private covered = false;

  constructor(stage: HTMLElement) {
    this.el.className = 'fgck-banner';
    Object.assign(this.el.style, { position: 'absolute', left: '0', top: '0', width: `${STAGE_W}px`, height: `${STAGE_H}px`, pointerEvents: 'none', display: 'none' });
    this.el.appendChild(this.words);
    stage.appendChild(this.el);
  }

  /** A message from the dock, for the window that draws `channel`. */
  receive(message: unknown, channel: Channel): void {
    const m = message as { dock?: unknown; target?: unknown; data?: { type?: unknown; spec?: unknown } } | null;
    if (!m || m.dock !== 'banner' || !m.data) return;
    // A banner meant for the other output also takes ours down: only one plays at a time.
    if (m.data.type === 'show' && (m.target === 'both' || m.target === channel)) this.show(readSpec(m.data.spec));
    else this.hide();
  }

  private show(s: BannerSpec): void {
    const restart = !this.spec || this.spec.seq !== s.seq || this.spec.videoUrl !== s.videoUrl || this.spec.loop !== s.loop;
    this.spec = s;
    if (restart) this.startVideo(s);
    paintWords(this.words, s, this.broken);
    this.words.style.zIndex = '1';
    this.apply();
  }

  private startVideo(s: BannerSpec): void {
    this.stopVideo();
    this.broken = !s.videoUrl;
    if (this.broken) return;
    // The shadow root keeps this video's "ended" away from the page, so it never fires a "video finished" rule.
    const host = document.createElement('div');
    const v = document.createElement('video');
    v.muted = true;
    v.loop = s.loop;
    v.preload = 'auto';
    Object.assign(v.style, { position: 'absolute', left: '0', top: '0', width: `${STAGE_W}px`, height: `${STAGE_H}px`, objectFit: 'contain' });
    v.onerror = () => {
      if (this.video !== v || !this.spec) return;
      this.stopVideo();
      this.broken = true;
      paintWords(this.words, this.spec, true);
    };
    v.src = s.videoUrl;
    host.attachShadow({ mode: 'open' }).appendChild(v);
    this.el.insertBefore(host, this.words);
    this.video = v;
    this.videoHost = host;
  }

  private stopVideo(): void {
    const v = this.video;
    this.video = null;
    if (v) {
      v.onerror = null;
      v.pause();
      v.removeAttribute('src');
      v.load();
    }
    this.videoHost?.remove();
    this.videoHost = null;
  }

  /** Blackout and the test pattern cover the banner too. */
  setCovered(covered: boolean): void {
    if (covered === this.covered) return;
    this.covered = covered;
    this.apply();
  }

  private apply(): void {
    const on = !!this.spec && !this.covered;
    this.el.style.display = on ? 'block' : 'none';
    const v = this.video;
    if (!v) return;
    if (!on) v.pause();
    else if (v.paused && !v.ended) void v.play()?.catch(() => undefined);
  }

  hide(): void {
    this.stopVideo();
    this.spec = null;
    this.words.replaceChildren();
    this.apply();
  }
}
