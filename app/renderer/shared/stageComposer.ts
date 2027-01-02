/**
 * StageComposer draws ONE output (projector "screen" or "stream") on a fixed 1280x720 stage inside `host`.
 * The real output pages and the operator's Preview / Live boxes (outputPreview.ts) both use this class,
 * so what the operator sees is drawn by the same code as what the audience sees.
 *
 * Layers (bottom to top), in the order of the active scene's sources (last source = on top):
 *   background  motion canvas | photo | engine background + dimmer       (scene source `background`)
 *   words       media slide | engine text (songs, verses, camera)       (scene source `words`)
 *   any other source: image, slideshow, media, text, colour, browser, scene, camera, display, window, ndi
 *   overlays    logo, message line (ticker), countdown: always on top    (global, not sources)
 * The engine (render/outputs.ts) paints text and overlays. It is called twice: once with no slide for the
 * background, once for the words, so pictures can sit between the two. Blackout and the test pattern
 * hide every source and show only the engine's own picture.
 *
 * Camera layouts: a camera source in `split` layout makes the words use the other half of its box
 * (only for a words source in `full` layout).
 * Words layouts (props.layout of the words source): full | lowerThird | topBar | overCamera. A lower third and a top bar are
 * a coloured bar + semi-transparent strip in the church colours that slide or fade in and out in 300 ms. Each output draws
 * the FIRST words source that is shown on it, so a duplicated words source with its own "Show on" gives the projector and
 * the stream different layouts.
 */
import { keepPlaying } from './keepPlaying';
import { CHURCH_PROFILE } from '../../../config/churchProfile';
import { buildOutputModel, renderChannelToElement } from '../../../render/outputs';
import { INITIAL_STATE } from '../../../state/reducer';
import type { CameraSourceInfo, StudioState } from '../../../types';
import type { OutputFrame } from '../../../host/ipcBridge';
import { DEFAULT_EXTRAS } from '../../shared/extras';
import type { AppExtras } from '../../shared/extras';
import { makeSource } from '../../shared/scenes';
import type { SceneCollection, Source } from '../../shared/scenes';
import { afterRender } from './stagePost';
import { findMotion, MotionPlayer } from './motion';
import type { MotionFps } from './motion';
import { Fader, Mover } from './transition';
import { BannerLayer } from './bannerLayer';
import { applyBilingual, GREEN_SCREEN, parseMediaRef, parsePhotoBgId, readOutputMode } from './phase2';
import type { MediaKind, OutputMode } from './phase2';
import { SourceSet } from './sourceLayers';
import type { LayerEnv, NdiFrame, SetItem } from './sourceLayers';
import { acquire, hubStats } from './mediaHub';
import type { StreamHandle } from './mediaHub';
import { LT_MS, STAGE_H, STAGE_W, MOVE_MS, readMoveSpeed, activeScene, drawList, isStripLayout, ltStyle, readWordsProps, sourceBox, wordsPlacement, avoidCover, coverTransform, wordsOverride } from './sceneLayout';
import type { Channel, MoveSpeed, Rect, WordsLayout } from './sceneLayout';
import { profileColours, withAlpha } from './lowerThird';

/** What an output draws: the same fields as the `output:frame` message. `output` is optional for previews. */
export type PreviewFrame = Omit<OutputFrame, 'output'> & { output?: Channel };

export interface ComposerOptions {
  channel: Channel;
  /** Operator preview: always silent, no live web pages, smaller motion canvas, no fade. */
  preview?: boolean;
  /** Give the layers their old element ids (#motion #photo #media #stage #ghosts). Only the real output page does. */
  ids?: boolean;
  /** Frame rate of motion backgrounds. Default: extras.motion.fps. */
  motionFps?: MotionFps;
  /** false = draw only background and words (no scene sources). */
  showSources?: boolean;
  /** NDI frames from the main process (optional). */
  ndiFrames?: (name: string, cb: (frame: NdiFrame) => void) => () => void;
}

const OVERLAY_SELECTOR = '.fgck-corner-logo, .fgck-full-logo, .fgck-ticker, .fgck-countdown';
const STAGE_FONT = '"Segoe UI Variable Display", "Segoe UI", system-ui, sans-serif';

let fallbackBackground: Source | null = null;
let fallbackWords: Source | null = null;
/** Used until the scenes arrive, and for a scene that is missing: background and words, nothing else. */
function fallbackList(): Source[] {
  fallbackBackground ??= { ...makeSource('background', 'Background'), id: 'builtin-background' };
  fallbackWords ??= { ...makeSource('words', 'Words'), id: 'builtin-words' };
  return [fallbackBackground, fallbackWords];
}

function absolute(el: HTMLElement, w = '100%', h = '100%'): void {
  const s = el.style;
  s.position = 'absolute';
  s.left = '0';
  s.top = '0';
  s.width = w;
  s.height = h;
}

function place(el: HTMLElement, r: Rect, opacity: number): void {
  const s = el.style;
  s.position = 'absolute';
  s.overflow = 'hidden';
  s.left = `${r.x}px`;
  s.top = `${r.y}px`;
  s.width = `${r.w}px`;
  s.height = `${r.h}px`;
  s.opacity = String(opacity);
}

const coversStage = (r: Rect, opacity: number): boolean => opacity >= 1 && r.x <= 0.5 && r.y <= 0.5 && r.w >= STAGE_W - 1 && r.h >= STAGE_H - 1;

export class StageComposer {
  private frame: PreviewFrame | null = null;
  private extras: AppExtras = DEFAULT_EXTRAS;
  private scenes: SceneCollection | null = null;
  private cameraId: string | null = null;
  private chan: Channel;
  private mode: OutputMode = 'normal';
  private lastWordsKey: string | null = null;
  private lastBgKey: string | null = null;
  private disposed = false;
  // lower third / top bar: first draw has no animation; the last words stay on screen while the strip slides or fades out
  private stripFirst = true;
  private stripWasOn = false;
  private heldSlide: PreviewFrame['slide'] | null = null;
  private holdUntil = 0;
  private holdTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly colours = profileColours(CHURCH_PROFILE);

  // dom
  private readonly layersHost = document.createElement('div');
  private readonly limbo = document.createElement('div'); // keeps the words layer laid out when no words source is drawn
  private readonly overlays = document.createElement('div');
  private readonly bgWrap = document.createElement('div');
  private readonly bgSurface = document.createElement('div');
  private readonly motionCanvas = document.createElement('canvas');
  private readonly photoEl = document.createElement('img');
  private readonly bgStage = document.createElement('div');
  private readonly bgGhosts = document.createElement('div');
  private readonly wordsWrap = document.createElement('div');
  private readonly mediaEl = document.createElement('div');
  private readonly wordsStage = document.createElement('div');
  private readonly wordsGhosts = document.createElement('div');

  private readonly player: MotionPlayer;
  private readonly wordsFader: Fader;
  private readonly bgFader: Fader;
  private lastSceneId = '';
  private readonly mover: Mover | null;
  private moveSpeed: MoveSpeed = 'off';
  private lastItems: SetItem[] = [];
  private readonly banner: BannerLayer | null;
  private readonly set: SourceSet;
  private readonly env: LayerEnv;
  private readonly tickTimer: ReturnType<typeof setInterval>;
  private readonly onVisibility = (): void => this.render();

  // engine camera (the channel's "show camera" switch)
  private engineHandle: StreamHandle | null = null;
  private engineKey: string | null = null;
  private engineStream: MediaStream | null = null;

  // media slide, photo
  private mediaUrl: string | null = null;
  private mediaKind: MediaKind | null = null;
  private photoOk: string | null = null;
  private readonly badFiles = new Set<string>();

  /** Called after every draw (the output page uses it to set the green / transparent page colour). */
  onRendered: (() => void) | null = null;

  /** Read-only status for the test drivers (window.__fgckOutput on the real output page). */
  readonly status: {
    readonly output: string;
    readonly mode: OutputMode;
    readonly scene: string | null;
    readonly motionRunning: boolean;
    readonly photo: string | null;
    readonly media: string | null;
    readonly motionFrames: number;
    readonly motionError: string | null;
    readonly sources: string[];
    readonly cameraStreams: number;
  };

  private sMotion: string | null = null;
  private sPhoto: string | null = null;

  /** Top of the TV lower third on this page (0-1), or null when none is showing. */
  private coverTop: number | null = null;
  private readonly onCover = (e: Event): void => {
    this.coverTop = (e as CustomEvent<number | null>).detail;
    this.render();
  };

  constructor(private readonly host: HTMLElement, private readonly opts: ComposerOptions) {
    window.addEventListener('tvg-cover', this.onCover);
    this.chan = opts.channel;
    const preview = opts.preview === true;

    this.layersHost.className = 'fgck-layers';
    absolute(this.layersHost);
    this.limbo.className = 'fgck-limbo';
    absolute(this.limbo);
    this.limbo.style.visibility = 'hidden';
    this.limbo.style.pointerEvents = 'none';
    this.overlays.className = 'fgck-overlays';
    absolute(this.overlays);
    this.overlays.style.pointerEvents = 'none';
    this.overlays.style.fontFamily = STAGE_FONT;

    // background layer
    this.bgWrap.className = 'fgck-bg';
    this.bgSurface.style.position = 'absolute';
    this.bgSurface.style.left = '0';
    this.bgSurface.style.top = '0';
    this.bgSurface.style.width = `${STAGE_W}px`;
    this.bgSurface.style.height = `${STAGE_H}px`;
    this.bgSurface.style.transformOrigin = '0 0';
    absolute(this.motionCanvas);
    this.motionCanvas.style.display = 'none';
    absolute(this.photoEl);
    this.photoEl.alt = '';
    this.photoEl.style.objectFit = 'cover';
    this.photoEl.style.display = 'none';
    absolute(this.bgStage);
    absolute(this.bgGhosts);
    this.bgGhosts.style.pointerEvents = 'none';
    this.bgSurface.append(this.motionCanvas, this.photoEl, this.bgStage, this.bgGhosts);
    this.bgWrap.appendChild(this.bgSurface);

    // words layer
    this.wordsWrap.className = 'fgck-words';
    absolute(this.mediaEl);
    this.mediaEl.style.display = 'none';
    this.mediaEl.style.background = '#000';
    absolute(this.wordsStage);
    absolute(this.wordsGhosts);
    this.wordsGhosts.style.pointerEvents = 'none';
    this.wordsWrap.append(this.mediaEl, this.wordsStage, this.wordsGhosts);
    this.limbo.appendChild(this.wordsWrap);

    if (opts.ids) {
      this.motionCanvas.id = 'motion';
      this.photoEl.id = 'photo';
      this.mediaEl.id = 'media';
      this.wordsStage.id = 'stage';
      this.wordsGhosts.id = 'ghosts';
    }

    host.append(this.layersHost, this.limbo, this.overlays);
    // Only the real output pages move things and show banners; the operator's previews do not.
    this.mover = preview ? null : new Mover(host, this.limbo);
    this.banner = new BannerLayer(host);
    // Preview boxes get no messages from the app, so the banner dock tells them directly.
    if (preview) window.addEventListener('fgck-banner', (e) => this.banner?.receive((e as CustomEvent).detail, this.chan));
    const dockOutput = (window as unknown as { dockOutput?: { onMessage(cb: (m: unknown) => void): void } }).dockOutput;
    if (!preview) dockOutput?.onMessage((m) => this.onDockMessage(m));

    this.player = new MotionPlayer(this.motionCanvas, preview ? 480 : STAGE_W, preview ? 270 : STAGE_H);
    this.wordsFader = new Fader(this.wordsStage, this.wordsGhosts);
    this.bgFader = new Fader(this.bgStage, this.bgGhosts);

    const self = this;
    this.env = {
      channel: () => this.chan,
      preview,
      now: () => Date.now(),
      defaultCamera: () => this.cameraId,
      scenes: () => this.scenes,
      // the active scene counts as already "open", so a scene source can never show its own scene
      get trail(): readonly string[] {
        const id = activeScene(self.scenes)?.id;
        return id ? [id] : [];
      },
      ndiFrames: opts.ndiFrames,
    };
    this.set = new SourceSet(this.layersHost, this.env);

    this.status = {
      get output(): string {
        return self.chan;
      },
      get mode(): OutputMode {
        return self.mode;
      },
      get scene(): string | null {
        return self.sMotion;
      },
      get motionRunning(): boolean {
        return self.player.isRunning;
      },
      get photo(): string | null {
        return self.sPhoto;
      },
      get media(): string | null {
        return self.mediaUrl;
      },
      get motionFrames(): number {
        return self.player.frames;
      },
      get motionError(): string | null {
        return self.player.lastError;
      },
      get sources(): string[] {
        // ids of the scene sources drawn now (not background and words), bottom to top
        return Array.from(self.layersHost.children).map((c) => (c as HTMLElement).dataset.sourceId ?? '').filter((id) => id !== '');
      },
      get cameraStreams(): number {
        return hubStats().open;
      },
    };

    // A countdown needs a redraw each second; everything else redraws when something changes.
    this.tickTimer = setInterval(() => {
      const f = this.frame;
      if (f && f.overlays.countdownEndMs > Date.now() - 1500) this.render();
    }, 1000);
    document.addEventListener('visibilitychange', this.onVisibility);
  }

  get channel(): Channel {
    return this.chan;
  }

  // ------------------------------------------------------------------ inputs

  setChannel(c: Channel): void {
    if (c === this.chan) return;
    this.chan = c;
    this.render();
  }

  setFrame(f: PreviewFrame): void {
    this.frame = f;
  }

  setScenes(c: SceneCollection | null): void {
    this.scenes = c;
    this.render();
  }

  setExtras(x: AppExtras | null | undefined): void {
    this.extras = x ?? DEFAULT_EXTRAS;
    this.render();
  }

  private onDockMessage(message: unknown): void {
    if (this.disposed) return;
    try {
      const m = message as { dock?: unknown; data?: { type?: unknown; speed?: unknown } } | null;
      if (m?.dock === 'banner' && m.data?.type === 'moves') {
        this.moveSpeed = readMoveSpeed(m.data.speed);
        if (this.moveSpeed === 'off') this.mover?.stop();
      } else this.banner?.receive(message, this.chan);
    } catch (error) {
      console.error('dock message failed', error);
    }
  }

  setCameraDevice(id: string | null): void {
    if (id === this.cameraId) return;
    this.cameraId = id;
    this.closeEngineCamera();
    this.render();
  }

  // ------------------------------------------------------------------ engine camera

  private closeEngineCamera(): void {
    this.engineHandle?.release();
    this.engineHandle = null;
    this.engineKey = null;
    this.engineStream = null;
  }

  private syncEngineCamera(f: PreviewFrame): void {
    const wanted = f.channel.showCamera && !f.channel.blackout ? this.cameraId : null;
    if (!wanted) {
      if (this.engineHandle) this.closeEngineCamera();
      return;
    }
    if (this.engineKey === wanted) return;
    this.closeEngineCamera();
    this.engineKey = wanted;
    this.engineHandle = acquire('camera', wanted, (s) => {
      if (this.disposed || this.engineKey !== wanted) return;
      this.engineStream = s;
      this.render();
    });
  }

  // ------------------------------------------------------------------ media slide and photo

  private releaseMedia: (() => void) | null = null;

  private clearMedia(): void {
    this.releaseMedia?.();
    this.releaseMedia = null;
    this.mediaEl.querySelectorAll('video, audio').forEach((m) => {
      const el = m as HTMLMediaElement;
      el.pause();
      el.removeAttribute('src');
      el.load();
    });
    this.mediaEl.textContent = '';
    this.mediaUrl = null;
    this.mediaKind = null;
  }

  private failFile(url: string): void {
    this.badFiles.add(url);
    if (this.mediaUrl === url) this.clearMedia();
    this.render();
  }

  /** Returns true when a picture (image or video) covers what is behind the words. Audio never covers anything. */
  private syncMedia(want: { kind: MediaKind; url: string } | null, allowed: boolean): boolean {
    const screenSound = this.chan === 'screen' && !this.opts.preview;
    if (want && (this.badFiles.has(want.url) || (want.kind === 'audio' && !screenSound))) want = null;
    if (!want || !allowed) {
      if (!want) this.clearMedia();
      else this.mediaEl.querySelectorAll('video, audio').forEach((m) => {
        (m as HTMLMediaElement).dataset.hold = '1';
        (m as HTMLMediaElement).pause();
      });
      this.mediaEl.style.display = 'none';
      return false;
    }
    if (want.url !== this.mediaUrl || want.kind !== this.mediaKind) {
      this.clearMedia();
      this.mediaUrl = want.url;
      this.mediaKind = want.kind;
      const url = want.url;
      if (want.kind === 'image') {
        const img = document.createElement('img');
        img.alt = '';
        absolute(img);
        img.style.objectFit = 'contain';
        img.onerror = () => this.failFile(url);
        img.src = url;
        this.mediaEl.appendChild(img);
      } else {
        const el = document.createElement(want.kind === 'video' ? 'video' : 'audio');
        el.preload = 'auto';
        el.muted = !screenSound; // sound is played by the projector PC only, never twice
        if (want.kind === 'video') {
          absolute(el);
          el.style.objectFit = 'contain';
        }
        this.releaseMedia = keepPlaying(el, () => this.failFile(url));
        el.src = url;
        this.mediaEl.appendChild(el);
      }
    }
    const av = this.mediaEl.querySelector('video, audio') as HTMLMediaElement | null;
    if (av) av.dataset.hold = '';
    if (av && av.paused && !av.ended) void av.play().catch(() => undefined);
    const visual = want.kind !== 'audio';
    this.mediaEl.style.display = visual ? 'block' : 'none';
    return visual;
  }

  private syncPhoto(url: string | null): boolean {
    if (!url || this.badFiles.has(url)) {
      this.photoEl.style.display = 'none';
      return false;
    }
    if (this.photoEl.dataset.src !== url) {
      this.photoEl.dataset.src = url;
      this.photoOk = null;
      this.photoEl.onload = () => {
        this.photoOk = url;
        this.render();
      };
      this.photoEl.onerror = () => this.failFile(url);
      this.photoEl.src = url;
    }
    const ok = this.photoOk === url;
    this.photoEl.style.display = ok ? 'block' : 'none';
    return ok;
  }

  // ------------------------------------------------------------------ engine state

  /** The engine only knows its own static background ids: give it the matching static look. */
  private engineState(f: PreviewFrame, slide: PreviewFrame['slide']): StudioState {
    const motion = findMotion(f.channel.bgId);
    const bgId = motion ? motion.staticFallback : parsePhotoBgId(f.channel.bgId) ? 'verse-01' : f.channel.bgId;
    const channel = { ...f.channel, bgId };
    const shown = slide ? { ...slide, lines: applyBilingual(slide.lines, this.extras.bilingual) } : null;
    return {
      ...INITIAL_STATE,
      songTitle: f.songTitle,
      slides: shown ? [shown] : [],
      previewIndex: 0,
      liveIndex: 0,
      stream: channel,
      screen: channel,
      overlays: f.overlays,
    };
  }

  /** Bar + strip look and the 300 ms in / out of a lower third or top bar; every other layout gets a plain box. */
  private styleWordsStrip(layout: WordsLayout, src: Source | undefined, opacity: number, on: boolean): void {
    const st = this.wordsWrap.style;
    if (!src || !isStripLayout(layout)) {
      st.background = 'none';
      st.boxShadow = 'none';
      st.transition = 'none';
      st.transform = 'none';
      this.stripFirst = true;
      return;
    }
    const w = readWordsProps(src.props);
    const bar = w.barColour || this.colours.bar;
    st.background = withAlpha(this.colours.strip, w.stripOpacity);
    st.boxShadow = layout === 'lowerThird' ? `inset 12px 0 0 ${bar}` : `inset 0 -8px 0 ${bar}`;
    const css = ltStyle(on, w.anim, layout === 'topBar' ? 'top' : 'bottom', opacity);
    st.transition = this.stripFirst ? 'none' : css.transition; // the first picture appears at once
    st.opacity = css.opacity;
    st.transform = css.transform;
    this.stripFirst = false;
  }

  // ------------------------------------------------------------------ drawing

  render(): void {
    const f = this.frame;
    if (!f || this.disposed) return;
    try {
      this.draw(f);
    } catch (error) {
      // Keep the last good picture on screen.
      console.error('draw failed', error instanceof Error ? error.message : error);
    }
  }

  private draw(f: PreviewFrame): void {
    const chan = this.chan;
    const ex = this.extras;
    const preview = this.opts.preview === true;
    const mode = readOutputMode(ex, chan);
    this.mode = mode;
    const normal = mode === 'normal';
    const hidden = !!f.channel.blackout || !!f.overlays.testPattern;
    this.host.style.backgroundColor = mode === 'green' ? GREEN_SCREEN : mode === 'transparent' ? 'transparent' : '#000';

    this.syncEngineCamera(f);

    // ---- which sources are drawn, and where
    const scene = activeScene(this.scenes);
    // A words source can be kept for songs only or Bible verses only.
    const kind = f.slide?.kind === 'lyric' ? 'song' : f.slide?.kind === 'scripture' ? 'bible' : '';
    const drawn = (hidden ? [] : scene ? drawList(scene, chan) : fallbackList())
      .filter((s) => s.type !== 'words' || !s.props.only || !kind || s.props.only === kind);
    const bgSrc = normal ? drawn.find((s) => s.type === 'background') : undefined;
    const wordsSrc = drawn.find((s) => s.type === 'words');
    const full: Rect = { x: 0, y: 0, w: STAGE_W, h: STAGE_H };
    // The words source's own layout decides where the words go (a camera split only matters for `full`).
    const placement = hidden ? { rect: full, layout: 'full' as WordsLayout } : wordsPlacement(this.opts.showSources === false ? drawn.filter((x) => x.type !== 'camera') : drawn, wordsSrc);
    const wordsBox = hidden ? placement.rect : avoidCover(placement.rect, this.coverTop, isStripLayout(placement.layout));
    let bgBox = bgSrc ? sourceBox(bgSrc) : full;
    // Beside a split camera a full-screen background fills the other half instead of hiding behind the camera.
    const beside = bgSrc && this.opts.showSources !== false && bgBox.w === STAGE_W && bgBox.h === STAGE_H ? wordsOverride(drawn) : null;
    if (beside) bgBox = beside;
    const strip = !hidden && !!wordsSrc && isStripLayout(placement.layout);
    const hasWords = !!f.slide && f.slide.kind !== 'blank';
    if (strip) {
      if (hasWords) {
        this.heldSlide = f.slide;
        this.stripWasOn = true;
      } else if (this.stripWasOn) {
        this.stripWasOn = false;
        this.holdUntil = Date.now() + LT_MS + 60;
        if (this.holdTimer) clearTimeout(this.holdTimer);
        this.holdTimer = setTimeout(() => this.render(), LT_MS + 90); // clear the held words once the strip is gone
      }
    } else {
      this.stripWasOn = false;
      this.heldSlide = null;
    }
    const held = strip && !hasWords && Date.now() < this.holdUntil ? this.heldSlide : null;

    // ---- words and background wrappers (placed before the engine measures anything)
    const wordsOpacity = hidden || !wordsSrc ? 1 : wordsSrc.opacity;
    place(this.wordsWrap, wordsBox, wordsOpacity);
    this.styleWordsStrip(strip ? placement.layout : 'full', wordsSrc, wordsOpacity, hasWords);
    if (bgSrc) {
      place(this.bgWrap, bgBox, bgSrc.opacity);
      const sx = bgBox.w / STAGE_W;
      const sy = bgBox.h / STAGE_H;
      this.bgSurface.style.transform = beside ? coverTransform(beside) : sx === 1 && sy === 1 ? 'none' : `scale(${sx}, ${sy})`;
      this.bgWrap.style.overflow = 'hidden';
    }

    // ---- scene sources in order
    const items: SetItem[] = [];
    let seenBg = false;
    let seenWords = false;
    if (hidden) {
      items.push({ src: wordsSrc ?? fallbackList()[1], box: full, builtin: this.wordsWrap });
    } else {
      for (const s of drawn) {
        if (s.type === 'background') {
          if (s === bgSrc && !seenBg) {
            seenBg = true;
            items.push({ src: s, box: bgBox, builtin: this.bgWrap });
          }
        } else if (s.type === 'words') {
          if (!seenWords) {
            seenWords = true;
            items.push({ src: s, box: wordsBox, builtin: this.wordsWrap });
          }
        } else if (this.opts.showSources !== false) {
          items.push({ src: s, box: sourceBox(s) });
        }
      }
    }
    this.banner?.setCovered(hidden);
    // ---- smooth moves: picture the old arrangement before it changes
    const sceneChanged = !!this.lastSceneId && !!scene && scene.id !== this.lastSceneId;
    const ms = MOVE_MS[this.moveSpeed];
    let snap = null;
    try {
      if (sceneChanged && ms && !hidden && this.mover?.ready) snap = this.mover.snapshot(this.moveItems(this.lastItems));
      else if (sceneChanged || hidden) this.mover?.stop();
    } catch (error) {
      console.error('smooth move skipped', error);
    }
    this.set.reconcile(items);
    this.lastItems = items;
    // The engine still paints logo, message line and countdown when no words source is drawn:
    // keep its stage laid out (invisible) so they can be measured and copied to the overlay layer.
    if (this.wordsWrap.parentElement !== this.layersHost && this.wordsWrap.parentElement !== this.limbo) this.limbo.appendChild(this.wordsWrap);

    // ---- what the words layer shows
    const wordsShown = hidden || !!wordsSrc;
    const slide = wordsShown ? held ?? f.slide : null;
    const media = wordsShown && f.slide?.kind === 'blank' ? parseMediaRef(f.slide.ref) : null;
    const mediaVisual = this.syncMedia(media, !hidden && wordsShown);
    const bgCovered = mediaVisual && coversStage(wordsBox, wordsOpacity);

    // ---- fades (not in the operator's previews)
    const spec = preview ? null : ex.transition;
    // Scene change: fade the new scene in (Cut swaps at once).
    if (!snap && sceneChanged && spec?.kind === 'fade') this.host.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: spec.durationMs, easing: 'ease-in-out' });
    this.lastSceneId = scene?.id ?? '';
    const state = this.engineState(f, slide);
    const wordsKey = JSON.stringify([state.slides[0]?.id, state.slides[0]?.lines, state.slides[0]?.ref, f.channel.blankText, f.channel.blackout, f.channel.layout, f.channel.bgId, f.overlays.testPattern, mode]);
    if (this.lastWordsKey !== null && wordsKey !== this.lastWordsKey) this.wordsFader.begin(spec);
    this.lastWordsKey = wordsKey;
    const bgKey = JSON.stringify([f.channel.bgId, f.channel.blackout, f.overlays.testPattern, mode, bgSrc?.id]);
    if (this.lastBgKey !== null && bgKey !== this.lastBgKey) this.bgFader.begin(snap ? null : spec); // a move handles the picture itself
    this.lastBgKey = bgKey;

    // ---- words pass: the engine paints text, logo, message line, countdown, camera
    const now = Date.now();
    const camera: CameraSourceInfo | null = this.engineStream ? { deviceId: this.engineKey ?? '', label: 'Camera', active: true, motionDetected: false } : null;
    const model = buildOutputModel(state, chan, CHURCH_PROFILE, {}, 0, camera);
    renderChannelToElement(this.wordsStage, model, { cameraStream: this.engineStream, nowMs: now });
    if (this.wordsStage.clientHeight > 0) afterRender(this.wordsStage, now);

    // ---- background pass: the engine paints only its background and dimmer
    const bgDrawn = !!bgSrc && !hidden;
    const motion = bgDrawn && !bgCovered && ex.motion.enabled ? findMotion(f.channel.bgId) : null;
    const photo = this.syncPhoto(bgDrawn && !bgCovered && !motion ? parsePhotoBgId(f.channel.bgId) : null);
    if (bgDrawn) {
      const bgModel = buildOutputModel(this.engineState(f, null), chan, CHURCH_PROFILE, {}, 0, null);
      renderChannelToElement(this.bgStage, bgModel, { cameraStream: null, nowMs: now });
      Array.from(this.bgStage.children).forEach((c) => {
        if (!c.classList.contains('fgck-dimmer')) c.remove();
      });
      if (motion || photo || bgCovered) {
        this.bgStage.style.backgroundColor = 'transparent';
        this.bgStage.style.backgroundImage = 'none';
      }
      const dim = this.bgStage.querySelector<HTMLElement>('.fgck-dimmer');
      if (dim && bgCovered) dim.style.display = 'none';
      // Motion scenes get ONLY the operator's dimmer (same 0-80 clamp as the engine). The engine would also add the
      // fallback static background's own dark overlay, which made the scenes far too dark. Static backgrounds are untouched.
      if (dim && motion) {
        const d = Math.min(80, Math.max(0, Number(f.channel.dimmer) || 0)) / 100;
        dim.style.background = `rgba(0,0,0,${d})`;
      }
    }
    this.bgWrap.style.display = bgDrawn ? 'block' : 'none';

    // ---- motion canvas
    const pausedByHiding = (chan === 'screen' || preview) && document.hidden;
    const fps = this.opts.motionFps ?? ex.motion.fps;
    this.player.set(motion, fps, !!motion && !pausedByHiding, ex.motion.speed);
    this.motionCanvas.style.display = motion ? 'block' : 'none';

    // ---- words stage: see-through (the background layer is underneath) unless blackout or test pattern
    if (hidden) {
      this.overlays.textContent = '';
      this.wordsFader.after(false);
    } else {
      this.wordsStage.style.backgroundColor = 'transparent';
      this.wordsStage.style.backgroundImage = 'none';
      const dim = this.wordsStage.querySelector<HTMLElement>('.fgck-dimmer');
      if (dim) dim.style.display = 'none';
      // Logo, message line and countdown always sit on top of every source: copy them to the overlay layer.
      const found = Array.from(this.wordsStage.querySelectorAll<HTMLElement>(OVERLAY_SELECTOR));
      this.overlays.replaceChildren(...found.map((c) => c.cloneNode(true)));
      found.forEach((c) => (c.style.display = 'none'));
      this.wordsFader.after(true);
    }

    this.sMotion = motion ? motion.id : null;
    this.sPhoto = photo ? parsePhotoBgId(f.channel.bgId) : null;
    if (snap) {
      try {
        this.mover?.play(snap, this.moveItems(items), ms);
      } catch (error) {
        this.mover?.stop();
        console.error('smooth move failed', error);
      }
    }
    this.onRendered?.();
  }

  /** The boxes on the stage for a list of drawn items. */
  private moveItems(items: readonly SetItem[]): { src: Source; el: HTMLElement }[] {
    const boxes = Array.from(this.layersHost.children) as HTMLElement[];
    return items.flatMap((it) => {
      const el = it.builtin ?? boxes.find((b) => b.dataset.sourceId === it.src.id);
      return el && el.parentElement === this.layersHost ? [{ src: it.src, el }] : [];
    });
  }

  // ------------------------------------------------------------------ end

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    clearInterval(this.tickTimer);
    window.removeEventListener('tvg-cover', this.onCover);
    if (this.holdTimer) clearTimeout(this.holdTimer);
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.player.stop();
    this.wordsFader.clear();
    this.bgFader.clear();
    this.mover?.stop();
    this.banner?.hide();
    this.set.dispose(); // releases every camera and capture stream of the scene sources
    this.closeEngineCamera();
    this.clearMedia();
    this.photoEl.removeAttribute('src');
    this.host.textContent = '';
  }
}
