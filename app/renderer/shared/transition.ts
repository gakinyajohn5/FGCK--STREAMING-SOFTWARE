/**
 * Fade between slides (extras.transition). Works the same in the Screen and the offscreen Stream window.
 *
 * begin(): copies the picture that is on the stage now into a "ghost" on top of it and fades the ghost out.
 * after(): runs after every engine render; while a fade is running and the stage itself is see-through
 * (motion, photo, media, green, transparent), the new text fades in so old and new text do not overlap.
 * The dimmer and the camera are never faded. Media slides are not covered (they cut in).
 */

import type { Source } from '../../shared/scenes';
import { pairSources } from './sceneLayout';

export interface TransitionSpec {
  kind: 'cut' | 'fade';
  durationMs: number;
}

const FADE_SKIP = '.fgck-dimmer, video, .fgck-camera-video';

export class Fader {
  private fadeStart = 0;
  private fadeMs = 0;
  private ghosts: HTMLElement[] = [];

  constructor(private readonly stage: HTMLElement, private readonly host: HTMLElement) {}

  get active(): boolean {
    return this.fadeMs > 0 && performance.now() < this.fadeStart + this.fadeMs;
  }

  /** Call BEFORE the engine draws new content. */
  begin(spec: TransitionSpec | null | undefined): void {
    const ms = spec && spec.kind === 'fade' ? Math.max(0, Math.min(2000, spec.durationMs || 0)) : 0;
    if (ms < 30) {
      this.clear();
      return;
    }
    const ghost = this.stage.cloneNode(true) as HTMLElement;
    ghost.removeAttribute('id');
    ghost.classList.add('fgck-ghost');
    ghost.querySelectorAll('video').forEach((v) => v.remove()); // a cloned camera would be a black box
    ghost.style.position = 'absolute';
    ghost.style.left = '0';
    ghost.style.top = '0';
    ghost.style.width = `${this.stage.offsetWidth || 1280}px`; // the words layer can be a half of the stage (camera split)
    ghost.style.height = `${this.stage.offsetHeight || 720}px`;
    ghost.style.pointerEvents = 'none';
    ghost.style.transform = 'none';
    // Freeze the clone's own animations (ticker) where they are.
    ghost.querySelectorAll<HTMLElement>('*').forEach((el) => (el.style.animationPlayState = 'paused'));
    while (this.ghosts.length >= 2) this.ghosts.shift()?.remove();
    this.host.appendChild(ghost);
    this.ghosts.push(ghost);
    this.fadeStart = performance.now();
    this.fadeMs = ms;
    const anim = ghost.animate([{ opacity: 1 }, { opacity: 0 }], { duration: ms, easing: 'ease-in-out', fill: 'forwards' });
    const done = (): void => {
      ghost.remove();
      this.ghosts = this.ghosts.filter((g) => g !== ghost);
    };
    anim.onfinish = done;
    setTimeout(done, ms + 200); // in case animations are not ticking
  }

  /** Call AFTER every engine render. `seeThrough` = the stage paints no opaque background. */
  after(seeThrough: boolean): void {
    if (!seeThrough || !this.active) return;
    const elapsed = performance.now() - this.fadeStart;
    Array.from(this.stage.children).forEach((child) => {
      const el = child as HTMLElement;
      if (el.matches(FADE_SKIP)) return;
      el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: this.fadeMs, delay: -elapsed, easing: 'ease-in-out' });
    });
  }

  clear(): void {
    this.ghosts.forEach((g) => g.remove());
    this.ghosts = [];
    this.fadeMs = 0;
  }
}

/**
 * Smooth moves between scenes: what is in both scenes glides (position, size, opacity only), the rest fades.
 *
 * snapshot() BEFORE the composer rearranges its boxes, play() AFTER. Starting again, or stop(), removes
 * every ghost and animation first, so a second click can never leave pictures behind.
 */
export interface MoveItem {
  src: Pick<Source, 'id' | 'type' | 'props'>;
  el: HTMLElement;
}
interface Pose { left: string; top: string; width: string; height: string; opacity: string }
export interface Snapshot {
  items: MoveItem[];
  poses: Pose[];
  ghosts: HTMLElement[];
}

/** An average frame longer than this (about 14 a second) means the computer is not keeping up. */
const SLOW_FRAME_MS = 70;
const COOL_DOWN_MS = 60_000;

/** False in safe graphics mode (no hardware acceleration): scenes then cut. */
export function graphicsCanAnimate(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl', { failIfMajorPerformanceCaveat: true });
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    return !!gl;
  } catch {
    return false;
  }
}

function pose(el: HTMLElement): Pose {
  // computed values include a move that is still running, so a new move starts from where things are now
  const c = el.isConnected ? getComputedStyle(el) : null;
  const read = (k: keyof Pose): string => c?.[k] || el.style[k];
  return { left: read('left'), top: read('top'), width: read('width'), height: read('height'), opacity: read('opacity') || '1' };
}

/** A still copy of a box. Videos and canvases are copied as one picture; web pages cannot be copied. */
function still(el: HTMLElement, at: Pose): HTMLElement {
  const copy = el.cloneNode(true) as HTMLElement;
  copy.removeAttribute('id');
  delete copy.dataset.sourceId;
  copy.querySelectorAll('[id]').forEach((n) => n.removeAttribute('id'));
  copy.querySelectorAll('iframe, audio').forEach((n) => n.remove());
  const from = el.querySelectorAll<HTMLVideoElement | HTMLCanvasElement>('video, canvas');
  copy.querySelectorAll<HTMLElement>('video, canvas').forEach((n, i) => {
    const source = from[i];
    const picture = document.createElement('canvas');
    picture.width = (source instanceof HTMLVideoElement ? source.videoWidth : source.width) || 2;
    picture.height = (source instanceof HTMLVideoElement ? source.videoHeight : source.height) || 2;
    picture.style.cssText = (n as HTMLElement).style.cssText;
    picture.className = n.className;
    try { picture.getContext('2d')?.drawImage(source, 0, 0, picture.width, picture.height); } catch { /* not ready: stays empty */ }
    n.replaceWith(picture);
  });
  Object.assign(copy.style, at);
  return copy;
}

export class Mover {
  private readonly layer = document.createElement('div');
  private running: Animation[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private frameReq = 0;
  private slowUntil = 0;

  constructor(host: HTMLElement, before: ChildNode | null, private readonly capable: () => boolean = graphicsCanAnimate) {
    this.layer.className = 'fgck-moves';
    Object.assign(this.layer.style, { position: 'absolute', left: '0', top: '0', width: '100%', height: '100%', pointerEvents: 'none' });
    host.insertBefore(this.layer, before);
  }

  private ok: boolean | null = null;
  get ready(): boolean {
    this.ok ??= this.capable();
    return this.ok && Date.now() >= this.slowUntil && typeof this.layer.animate === 'function';
  }

  snapshot(items: readonly MoveItem[]): Snapshot {
    const shown = items.filter((i) => i.el.isConnected);
    const poses = shown.map((i) => pose(i.el));
    this.stop();
    return { items: shown, poses, ghosts: shown.map((i, n) => still(i.el, poses[n])) };
  }

  play(snap: Snapshot, after: readonly MoveItem[], ms: number): void {
    const pairs = pairSources(snap.items.map((i) => i.src), after.map((i) => i.src));
    const timing: KeyframeAnimationOptions = { duration: ms, easing: 'ease-in-out' };
    after.forEach((item, n) => {
      const from = pairs[n] >= 0 ? snap.poses[pairs[n]] : null;
      const to = pose(item.el);
      this.running.push(item.el.animate(from ? [from, to] as unknown as Keyframe[] : [{ opacity: 0 }, { opacity: to.opacity }], timing));
    });
    const kept = new Set(pairs);
    snap.ghosts.forEach((ghost, i) => {
      if (kept.has(i)) return;
      this.layer.appendChild(ghost);
      this.running.push(ghost.animate([{ opacity: snap.poses[i].opacity }, { opacity: 0 }], { ...timing, fill: 'forwards' }));
    });
    this.timer = setTimeout(() => this.stop(), ms + 100);
    this.watch(ms);
  }

  /** Times the frames of this move; if they are too slow, the next scene changes cut for a while. */
  private watch(ms: number): void {
    if (typeof requestAnimationFrame !== 'function') return;
    const start = performance.now();
    let frames = 0;
    const tick = (now: number): void => {
      frames++;
      if (now - start < ms) this.frameReq = requestAnimationFrame(tick);
      else if ((now - start) / frames > SLOW_FRAME_MS) this.slowUntil = Date.now() + COOL_DOWN_MS;
    };
    this.frameReq = requestAnimationFrame(tick);
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.frameReq) cancelAnimationFrame(this.frameReq);
    this.frameReq = 0;
    this.running.forEach((a) => a.cancel());
    this.running = [];
    this.layer.textContent = '';
  }
}
