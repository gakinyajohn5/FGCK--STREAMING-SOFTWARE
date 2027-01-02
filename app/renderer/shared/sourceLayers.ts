/**
 * One drawing layer per scene source type, and the SourceSet that keeps an ordered list of them in a host element.
 * Used by StageComposer, so the projector, the stream and the operator's previews draw sources with this one code.
 *
 * Rules every layer follows:
 *  - update() runs on every redraw and only touches the DOM when something changed;
 *  - dispose() releases everything (camera and capture streams, timers, media files);
 *  - a missing or broken file, device or page leaves the layer empty and never throws;
 *  - the Stream output and the previews never play sound (the projector PC plays it once);
 *  - the operator's small previews show a placeholder instead of a live web page.
 * Geometry: SourceSet positions each source's wrapper; layers fill their wrapper.
 */
import { keepPlaying } from './keepPlaying';
import type { SceneCollection, Source } from '../../shared/scenes';
import { CHURCH_PROFILE } from '../../../config/churchProfile';
import { acquire } from './mediaHub';
import { filterCss, playFx } from './sourceFx';
import type { Chroma } from '../../shared/scenes';
import { createKeyer, type Keyer } from './chromaKey';
import { profileColours, withAlpha } from './lowerThird';
import { createOnlinePlayer } from './onlineVideoPlayer';
import type { StreamHandle } from './mediaHub';
import {
  autoFitSize,
  cameraCss,
  cameraPlacement,
  drawList,
  fileKindFromUrl,
  fitToCss,
  hostLabel,
  localUrl,
  ltOnAir,
  ltStyle,
  nestedScene,
  pageUrl,
  parseUrlList,
  readCameraProps,
  safeColor,
  slideshowIndex,
  sourceBox,
  volume01,
  clamp,
} from './sceneLayout';
import type { Channel, Rect } from './sceneLayout';

/** One frame from AI 2's NDI feed: RGBA bytes, width * height * 4 long. */
export interface NdiFrame {
  width: number;
  height: number;
  data: Uint8Array | Uint8ClampedArray | ArrayBuffer;
}

export interface LayerEnv {
  channel(): Channel;
  /** Operator preview: no sound, no live web pages. */
  preview: boolean;
  now(): number;
  /** Camera chosen in Settings; used by a camera source that has no device of its own. */
  defaultCamera(): string | null;
  scenes(): SceneCollection | null;
  /** Ids of the scenes we are inside (for a nested `scene` source), to stop endless loops. */
  trail: readonly string[];
  /** NDI frames for a source name; undefined when the main process offers none (the layer then draws nothing). */
  ndiFrames?: (name: string, cb: (frame: NdiFrame) => void) => () => void;
}

export interface SourceLayer {
  readonly el: HTMLElement;
  /** box = the source's pixel box (x and y are where its wrapper sits; layers use w and h). */
  update(src: Source, box: Rect): void;
  dispose(): void;
}

const div = (): HTMLDivElement => document.createElement('div');

function fill(el: HTMLElement): void {
  const s = el.style;
  s.position = 'absolute';
  s.left = '0';
  s.top = '0';
  s.width = '100%';
  s.height = '100%';
  s.border = '0';
  s.margin = '0';
}

function setIf(el: HTMLElement, prop: 'display' | 'objectFit' | 'filter' | 'transform' | 'visibility', value: string): void {
  if (el.style[prop] !== value) el.style[prop] = value;
}

// ------------------------------------------------------------------ image, slideshow

function imageLayer(): SourceLayer {
  const img = document.createElement('img');
  img.alt = '';
  img.draggable = false;
  fill(img);
  img.style.display = 'none';
  let url: string | null = null;
  const bad = new Set<string>();
  img.onload = () => setIf(img, 'display', 'block');
  img.onerror = () => {
    if (url) bad.add(url);
    setIf(img, 'display', 'none');
  };
  return {
    el: img,
    update(src) {
      setIf(img, 'objectFit', fitToCss(src.fit));
      const u = localUrl(src.props.url, 'image');
      if (u === url) return;
      url = u;
      setIf(img, 'display', 'none');
      if (u && !bad.has(u)) img.src = u;
      else img.removeAttribute('src');
    },
    dispose() {
      img.removeAttribute('src');
    },
  };
}

function slideshowLayer(env: LayerEnv): SourceLayer {
  const img = document.createElement('img');
  img.alt = '';
  img.draggable = false;
  fill(img);
  img.style.display = 'none';
  const bad = new Set<string>();
  let urls: string[] = [];
  let seconds = 5;
  let timer: ReturnType<typeof setInterval> | null = null;
  let current = '';
  img.onload = () => setIf(img, 'display', 'block');
  img.onerror = () => {
    bad.add(current);
    pick();
  };
  function pick(): void {
    const good = urls.filter((u) => !bad.has(u));
    if (good.length === 0) {
      current = '';
      img.removeAttribute('src');
      setIf(img, 'display', 'none');
      return;
    }
    const u = good[slideshowIndex(env.now(), good.length, seconds)];
    if (u !== current) {
      current = u;
      img.src = u;
    }
  }
  return {
    el: img,
    update(src) {
      setIf(img, 'objectFit', fitToCss(src.fit));
      seconds = typeof src.props.seconds === 'number' ? src.props.seconds : 5;
      urls = parseUrlList(src.props.urls)
        .map((u) => localUrl(u, 'image'))
        .filter((u): u is string => u !== null);
      pick();
      if (urls.length > 1 && !timer) timer = setInterval(pick, 500);
      else if (urls.length <= 1 && timer) {
        clearInterval(timer);
        timer = null;
      }
    },
    dispose() {
      if (timer) clearInterval(timer);
      timer = null;
      img.removeAttribute('src');
    },
  };
}

// ------------------------------------------------------------------ media (video, audio, or a picture)

function mediaLayer(env: LayerEnv): SourceLayer {
  const wrap = div();
  fill(wrap);
  let el: HTMLMediaElement | HTMLImageElement | null = null;
  let url = '';
  const bad = new Set<string>();
  let release: (() => void) | null = null;

  function teardown(): void {
    release?.();
    release = null;
    if (el instanceof HTMLMediaElement) {
      el.pause();
      el.removeAttribute('src');
      el.load(); // lets go of the file
    }
    el?.remove();
    el = null;
  }
  function fail(u: string): void {
    bad.add(u);
    if (url === u) teardown();
  }
  function build(u: string): void {
    const kind = fileKindFromUrl(u);
    // Sound comes from the projector PC only, once. The Stream window and the previews stay silent.
    const audible = !env.preview && env.channel() === 'screen';
    if (kind === 'audio' && !audible) return;
    if (kind === 'image') {
      const img = document.createElement('img');
      img.alt = '';
      img.draggable = false;
      fill(img);
      img.onerror = () => fail(u);
      img.src = u;
      wrap.appendChild(img);
      el = img;
      return;
    }
    const m = document.createElement(kind === 'audio' ? 'audio' : 'video');
    m.preload = 'auto';
    release = keepPlaying(m, () => fail(u));
    if (kind === 'video') {
      fill(m);
      (m as HTMLVideoElement).playsInline = true;
    } else m.style.display = 'none';
    m.src = u;
    wrap.appendChild(m);
    el = m;
  }
  return {
    el: wrap,
    update(src) {
      const u = localUrl(src.props.url, 'media') ?? '';
      if (u !== url) {
        teardown();
        url = u;
        if (u && !bad.has(u)) build(u);
      }
      if (!el) return;
      setIf(el, 'objectFit', fitToCss(src.fit));
      if (el instanceof HTMLMediaElement) {
        el.loop = src.props.loop === true;
        const audible = !env.preview && env.channel() === 'screen';
        el.muted = !audible || src.props.muted === true;
        el.volume = volume01(src.props.volume, 1);
        // The player bar: a new seek number means "jump there"; paused holds the picture.
        if (el.dataset.seek !== String(src.props.seekSeq ?? '')) {
          el.dataset.seek = String(src.props.seekSeq ?? '');
          if (typeof src.props.seekTo === 'number') el.currentTime = src.props.seekTo;
        }
        el.dataset.hold = src.props.paused === true ? '1' : '';
        if (src.props.paused === true) el.pause();
        else if (el.paused && !el.ended) void el.play().catch(() => undefined);
      }
    },
    dispose() {
      teardown();
      url = '';
    },
  };
}

// ------------------------------------------------------------------ text, colour

/**
 * Text source. With props.lt = true it is a LOWER THIRD: coloured bar on the left + semi-transparent strip, text fitted to
 * the box, and an animated in / out (300 ms, props.ltAnim 'fade' | 'slide' | 'none'). It is "on air" while props.live is not
 * false and props.liveUntil (epoch ms, the "show for N seconds" button) has not passed; each output window switches itself
 * off at that time, so the projector and the stream stay together.
 */
function textLayer(env: LayerEnv): SourceLayer {
  const box = div();
  fill(box);
  const s = box.style;
  s.display = 'flex';
  s.alignItems = 'center';
  s.boxSizing = 'border-box';
  s.padding = '0 2%';
  s.whiteSpace = 'pre-wrap';
  s.overflow = 'hidden';
  s.lineHeight = '1.15';
  s.fontFamily = '"Segoe UI Variable Display", "Segoe UI", system-ui, sans-serif';
  s.textShadow = '0 2px 10px rgba(0, 0, 0, .9), 0 0 3px rgba(0, 0, 0, .95)';
  const textNode = document.createElement('span');
  textNode.style.width = '100%';
  box.appendChild(textNode);
  const colours = profileColours(CHURCH_PROFILE);
  let last: Source | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let first = true;
  let fitKey = '';
  let fitted = 0;

  function apply(src: Source): void {
    last = src;
    const p = src.props;
    const lt = p.lt === true;
    const text = typeof p.text === 'string' ? p.text : '';
    if (textNode.textContent !== text) textNode.textContent = text; // text only, never markup
    const size = typeof p.size === 'number' && Number.isFinite(p.size) ? clamp(p.size, 8, 400) : 48;
    const align = p.align === 'left' || p.align === 'right' ? p.align : 'center';
    s.color = safeColor(p.color, lt ? colours.text : '#ffffff');
    s.fontWeight = p.bold === true ? '700' : '400';
    s.justifyContent = align === 'left' ? 'flex-start' : align === 'right' ? 'flex-end' : 'center';
    textNode.style.textAlign = align;
    if (timer) clearTimeout(timer);
    timer = null;
    if (!lt) {
      s.fontSize = `${size}px`;
      s.background = 'none';
      s.boxShadow = 'none';
      s.padding = '0 2%';
      s.opacity = '1';
      s.transform = 'none';
      s.transition = 'none';
      first = true;
      fitKey = '';
      return;
    }
    // ---- lower third look
    const bar = safeColor(p.ltBar, colours.bar);
    const alpha = typeof p.ltStrip === 'number' && Number.isFinite(p.ltStrip) ? clamp(p.ltStrip, 0, 1) : 0.55;
    s.background = withAlpha(colours.strip, alpha);
    s.boxShadow = `inset 12px 0 0 ${bar}`;
    s.padding = '0 2% 0 3%';
    // text auto-fit: the largest size (down to 10 px) that stays inside the strip
    const key = `${text}|${size}|${box.clientWidth}|${box.clientHeight}|${p.bold === true}`;
    if (key !== fitKey && box.clientHeight > 0) {
      fitKey = key;
      fitted = autoFitSize(size, 10, (px) => {
        s.fontSize = `${px}px`;
        return box.scrollHeight <= box.clientHeight + 1 && textNode.scrollWidth <= box.clientWidth + 1;
      });
    }
    s.fontSize = `${fitted > 0 ? fitted : size}px`;
    // animated in / out
    const now = env.now();
    const on = ltOnAir(p, now);
    const anim = p.ltAnim === 'slide' || p.ltAnim === 'none' ? p.ltAnim : 'fade';
    const st = ltStyle(on, anim, 'bottom', 1);
    s.transition = first ? 'none' : st.transition; // the first picture appears at once
    s.opacity = st.opacity;
    s.transform = st.transform;
    first = false;
    // a "show for N seconds" lower third switches itself off at its time
    const until = typeof p.liveUntil === 'number' ? p.liveUntil : 0;
    if (on && until > now) timer = setTimeout(() => last && apply(last), until - now + 30);
  }
  return {
    el: box,
    update(src) {
      apply(src);
    },
    dispose() {
      if (timer) clearTimeout(timer);
      timer = null;
      last = null;
      textNode.textContent = '';
    },
  };
}

// ------------------------------------------------------------------ online video (YouTube / Vimeo embed)

function videoOnlineLayer(env: LayerEnv): SourceLayer {
  const player = createOnlinePlayer({ channel: () => env.channel(), preview: env.preview });
  return {
    el: player.el,
    update(src) {
      player.update(src.props);
    },
    dispose() {
      player.dispose();
    },
  };
}

function colourLayer(): SourceLayer {
  const box = div();
  fill(box);
  return {
    el: box,
    update(src) {
      const c = safeColor(src.props.color, '#000000');
      if (box.style.backgroundColor !== c) box.style.backgroundColor = c;
    },
    dispose() {
      /* nothing to release */
    },
  };
}

// ------------------------------------------------------------------ browser

function browserLayer(env: LayerEnv): SourceLayer {
  const box = div();
  fill(box);
  box.style.overflow = 'hidden';
  let shown = '';
  let frameEl: HTMLIFrameElement | null = null;
  return {
    el: box,
    update(src) {
      const u = pageUrl(src.props.url) ?? '';
      if (u === shown) return;
      shown = u;
      frameEl?.remove();
      frameEl = null;
      box.textContent = '';
      if (!u) return;
      if (env.preview) {
        // The operator's small boxes do not load the page a second time (sound, logins, load).
        box.style.background = '#1f2937';
        box.style.color = '#e5e7eb';
        box.style.display = 'flex';
        box.style.alignItems = 'center';
        box.style.justifyContent = 'center';
        box.style.font = '600 28px "Segoe UI", system-ui, sans-serif';
        box.textContent = hostLabel(u);
        return;
      }
      const f = document.createElement('iframe');
      fill(f);
      f.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms');
      f.setAttribute('referrerpolicy', 'no-referrer');
      f.setAttribute('allow', '');
      f.tabIndex = -1;
      f.style.pointerEvents = 'none';
      f.style.background = 'transparent';
      f.src = u;
      box.appendChild(f);
      frameEl = f;
    },
    dispose() {
      frameEl?.remove();
      frameEl = null;
      box.textContent = '';
      shown = '';
    },
  };
}

// ------------------------------------------------------------------ camera, display and window capture

interface LiveVideo {
  chroma(c: Chroma | undefined): void;
  el: HTMLElement;
  /** Opens (or switches to) a stream; '' closes it. */
  open(kind: 'camera' | 'desktop', id: string): void;
  frame(box: Rect): void;
  style(fit: string, css: { filter: string; transform: string }): void;
  dispose(): void;
}

/** A <video> inside a clipping box, fed by the shared MediaHub. Closes the device when disposed. */
function liveVideo(): LiveVideo {
  const wrap = div();
  fill(wrap);
  const clip = div();
  clip.style.position = 'absolute';
  clip.style.overflow = 'hidden';
  clip.style.visibility = 'hidden'; // until the first picture arrives (no black box)
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.autoplay = true;
  fill(video);
  video.style.transformOrigin = '50% 50%';
  video.onplaying = () => setIf(clip, 'visibility', 'visible');
  clip.appendChild(video);
  wrap.appendChild(clip);
  let handle: StreamHandle | null = null;
  let key = '';
  let keyer: Keyer | null = null;
  let chroma: Chroma | undefined;
  let frameId = 0;

  function paint(): void {
    frameId = 0;
    if (!chroma || !keyer) return;
    if (video.videoWidth) {
      try { keyer.draw(video, video.videoWidth, video.videoHeight, chroma); video.style.opacity = '0'; keyer.canvas.style.display = ''; keyer.canvas.style.transformOrigin = '50% 50%'; }
      catch { video.style.opacity = ''; keyer.canvas.style.display = 'none'; }
      // The keyed picture follows the camera's fit, zoom and mirror.
      for (const p of ['objectFit', 'transform', 'filter'] as const) setIf(keyer.canvas, p, video.style[p]);
    }
    frameId = requestAnimationFrame(paint);
  }
  function stopKey(): void {
    cancelAnimationFrame(frameId);
    frameId = 0;
    keyer?.dispose();
    keyer?.canvas.remove();
    keyer = null;
    video.style.opacity = '';
  }

  function close(): void {
    handle?.release();
    handle = null;
    key = '';
    video.srcObject = null;
    setIf(clip, 'visibility', 'hidden');
  }
  return {
    el: wrap,
    open(kind, id) {
      const k = id ? `${kind}:${id}` : '';
      if (k === key) return;
      close();
      if (!id) return;
      key = k;
      handle = acquire(kind, id, (s) => {
        if (key !== k) return;
        video.srcObject = s;
        if (s) void video.play().catch(() => undefined);
        else setIf(clip, 'visibility', 'hidden');
      });
    },
    frame(box) {
      const s = clip.style;
      s.left = `${box.x}px`;
      s.top = `${box.y}px`;
      s.width = `${box.w}px`;
      s.height = `${box.h}px`;
    },
    style(fit, css) {
      setIf(video, 'objectFit', fit);
      setIf(video, 'filter', css.filter);
      // Zoom glides instead of jumping. A mirror flip is instant (gliding it would squash the picture).
      const flipped = video.style.transform.includes('scaleX(-1)') !== css.transform.includes('scaleX(-1)');
      video.style.transition = flipped ? 'none' : 'transform 0.6s ease-in-out, filter 0.6s ease-in-out';
      setIf(video, 'transform', css.transform);
    },
    chroma(c) {
      chroma = c;
      if (!c) { stopKey(); return; }
      if (!keyer) {
        keyer = createKeyer();
        if (!keyer) return;
        fill(keyer.canvas);
        clip.appendChild(keyer.canvas);
      }
      if (!frameId) paint();
    },
    dispose() { chroma = undefined; stopKey(); close(); },
  };
}

/** Moves a zoomed picture left/right and up/down (panX, panY from -1 to 1). Nothing moves without zoom. */
export function framed(css: { filter: string; transform: string }, zoom: number, props: Record<string, unknown> | undefined): { filter: string; transform: string } {
  const pan = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(-1, Math.min(1, v)) : 0);
  const x = -pan(props?.panX) * (zoom - 1) * 50, y = -pan(props?.panY) * (zoom - 1) * 50;
  if (!x && !y) return css;
  return { filter: css.filter, transform: `translate(${x}%, ${y}%) ${css.transform === 'none' ? '' : css.transform}`.trim() };
}

function cameraLayer(env: LayerEnv): SourceLayer {
  const el = div();
  fill(el);
  let live = liveVideo();
  let old: LiveVideo | null = null;
  let id: string | null = null;
  let timer = 0;
  el.appendChild(live.el);
  // "Default" with no camera chosen elsewhere means the first camera on the computer.
  let first = '';
  let again: (() => void) | null = null;
  const findFirst = () => {
    void navigator.mediaDevices?.enumerateDevices().then((list) => {
      const found = list.find((d) => d.kind === 'videoinput')?.deviceId ?? '';
      if (found !== first) { first = found; again?.(); }
    }).catch(() => undefined);
  };
  const dropOld = () => {
    window.clearTimeout(timer);
    old?.dispose();
    old?.el.remove();
    old = null;
  };
  // An unplugged camera is opened again when the devices change.
  const replug = () => {
    findFirst();
    const video = live.el.querySelector('video');
    const track = (video?.srcObject as MediaStream | null)?.getVideoTracks()[0];
    if (id && track?.readyState !== 'live') {
      live.open('camera', '');
      live.open('camera', id);
    }
  };
  navigator.mediaDevices?.addEventListener('devicechange', replug);
  findFirst();
  const layer: SourceLayer = {
    el,
    update(src, box) {
      again = () => layer.update(src, box);
      const cam = readCameraProps(src.props);
      const want = cam.deviceId || env.defaultCamera() || first;
      const ms = Math.max(0, Math.min(2000, Number(src.props.fadeMs) || 0));
      if (id && want && want !== id) {
        // The old picture stays until the new one is playing, then cuts or fades.
        dropOld();
        const prev = live;
        const next = liveVideo();
        old = prev;
        live = next;
        next.el.style.opacity = '0';
        next.el.style.transition = ms ? `opacity ${ms}ms linear` : 'none';
        next.el.querySelector('video')?.addEventListener('playing', () => {
          if (live !== next) return;
          next.el.style.opacity = '1';
          window.clearTimeout(timer);
          timer = window.setTimeout(dropOld, ms);
        });
        timer = window.setTimeout(() => { next.el.style.opacity = '1'; dropOld(); }, 3000);
        el.appendChild(next.el);
      }
      id = want;
      live.open('camera', want);
      live.chroma(src.filters?.chroma);
      const place = cameraPlacement({ x: 0, y: 0, w: box.w, h: box.h }, cam.layout, cam.corner).camera;
      live.frame(place);
      // A half or a corner box is filled; a full box follows the source's own fit.
      live.style(cam.layout === 'full' ? fitToCss(src.fit) : 'cover', framed(cameraCss(cam), cam.zoom, src.props));
    },
    dispose() {
      navigator.mediaDevices?.removeEventListener('devicechange', replug);
      dropOld();
      live.dispose();
    },
  };
  return layer;
}

function captureLayer(): SourceLayer {
  const live = liveVideo();
  return {
    el: live.el,
    update(src, box) {
      live.open('desktop', typeof src.props.sourceId === 'string' ? src.props.sourceId : '');
      live.frame({ x: 0, y: 0, w: box.w, h: box.h });
      live.style(fitToCss(src.fit), { filter: 'none', transform: 'none' });
    },
    dispose: live.dispose,
  };
}

// ------------------------------------------------------------------ NDI

function ndiLayer(env: LayerEnv): SourceLayer {
  const canvas = document.createElement('canvas');
  fill(canvas);
  canvas.style.display = 'none';
  let name = '';
  let off: (() => void) | null = null;
  const ctx = canvas.getContext('2d');
  // NDI frames are keyed on a second WebGL canvas, then copied to the visible one.
  let keyer: Keyer | null = null;
  let chroma: Chroma | undefined;
  let last: ImageData | null = null;
  function show(img: ImageData): void {
    if (!ctx) return;
    if (chroma) keyer ??= createKeyer();
    if (!chroma || !keyer) { ctx.putImageData(img, 0, 0); return; }
    keyer.draw(img, img.width, img.height, chroma);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(keyer.canvas, 0, 0);
  }
  function draw(f: NdiFrame): void {
    try {
      const w = Math.round(f.width);
      const h = Math.round(f.height);
      if (!ctx || !(w > 0 && h > 0 && w <= 4096 && h <= 4096)) return;
      const bytes = f.data instanceof ArrayBuffer ? new Uint8ClampedArray(f.data) : new Uint8ClampedArray(f.data.buffer, f.data.byteOffset, f.data.byteLength);
      if (bytes.length !== w * h * 4) return;
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      last = new ImageData(new Uint8ClampedArray(bytes), w, h);
      show(last);
      setIf(canvas, 'display', 'block');
    } catch {
      /* a bad frame is skipped */
    }
  }
  function stop(): void {
    off?.();
    off = null;
    name = '';
    last = null;
    setIf(canvas, 'display', 'none');
  }
  return {
    el: canvas,
    update(src) {
      chroma = src.filters?.chroma;
      if (last) show(last); // slider changes show at once on a still feed
      setIf(canvas, 'objectFit', fitToCss(src.fit));
      const n = typeof src.props.ndiName === 'string' ? src.props.ndiName : '';
      if (n === name) return;
      stop();
      name = n;
      // No feed (the NDI tools are not installed or the main process offers none): draw nothing, no error.
      if (n && env.ndiFrames) off = env.ndiFrames(n, draw);
    },
    dispose() { stop(); keyer?.dispose(); },
  };
}

// ------------------------------------------------------------------ nested scene

function sceneLayer(env: LayerEnv): SourceLayer {
  const host = div();
  fill(host);
  host.style.overflow = 'hidden';
  let sceneId = '';
  let inner: SourceSet | null = null;
  return {
    el: host,
    update(src, box) {
      const id = typeof src.props.sceneId === 'string' ? src.props.sceneId : '';
      const collection = env.scenes();
      const scene = nestedScene(collection, id, env.trail);
      if (id !== sceneId) {
        inner?.dispose();
        inner = null;
        sceneId = id;
      }
      if (!scene) return;
      if (!inner) inner = new SourceSet(host, { ...env, trail: [...env.trail, scene.id] });
      // A nested scene brings its other sources; the words and the background belong to the outer stage.
      const items = drawList(scene, env.channel())
        .filter((s) => s.type !== 'background' && s.type !== 'words' && s.type !== 'audioInput')
        .map((s) => ({ src: s, box: sourceBox(s, box.w, box.h) }));
      inner.reconcile(items);
    },
    dispose() {
      inner?.dispose();
      inner = null;
      sceneId = '';
    },
  };
}

// ------------------------------------------------------------------ factory and set

export function createLayer(type: string, env: LayerEnv): SourceLayer | null {
  switch (type) {
    case 'image':
      return imageLayer();
    case 'slideshow':
      return slideshowLayer(env);
    case 'media':
      return mediaLayer(env);
    case 'text':
      return textLayer(env);
    case 'video-online':
      return videoOnlineLayer(env);
    case 'colour':
      return colourLayer();
    case 'browser':
      return browserLayer(env);
    case 'camera':
      return cameraLayer(env);
    case 'display':
    case 'window':
      return captureLayer();
    case 'ndi':
      return ndiLayer(env);
    case 'scene':
      return sceneLayer(env);
    default:
      return null; // background and words are built by the composer; audioInput has no picture
  }
}

export interface SetItem {
  src: Source;
  /** Pixel box of the source inside the host. */
  box: Rect;
  /** background / words: the composer's own wrapper element, kept alive between scenes. */
  builtin?: HTMLElement;
}

interface Entry {
  type: string;
  wrapper: HTMLElement;
  layer: SourceLayer | null;
}

/** Keeps the wrappers of a scene's sources in a host element, in drawing order (last = on top). */
export class SourceSet {
  private readonly map = new Map<string, Entry>();
  /** Sources that were switched off at the last redraw: if one appears now, its eye was just turned on. */
  private hidden = new Set<string>();

  constructor(private readonly host: HTMLElement, private readonly env: LayerEnv) {}

  /** Ids of the sources drawn now, bottom to top. */
  get ids(): string[] {
    return Array.from(this.map.keys());
  }

  reconcile(items: readonly SetItem[]): void {
    const order: HTMLElement[] = [];
    const keep = new Set<string>();
    const all = this.env.scenes()?.scenes.flatMap((x) => x.sources) ?? [];
    for (const it of items) {
      const id = it.src.id;
      let e = this.map.get(id);
      const fresh = !e;
      if (e && (e.type !== it.src.type || (it.builtin && e.wrapper !== it.builtin))) {
        this.drop(id, null);
        e = undefined;
      }
      if (!e) {
        if (it.builtin) e = { type: it.src.type, wrapper: it.builtin, layer: null };
        else {
          const layer = createLayer(it.src.type, this.env);
          if (!layer) continue;
          const wrapper = div();
          const s = wrapper.style;
          s.position = 'absolute';
          s.overflow = 'hidden';
          s.pointerEvents = 'none';
          wrapper.dataset.sourceId = id;
          wrapper.dataset.sourceType = it.src.type;
          wrapper.appendChild(layer.el);
          e = { type: it.src.type, wrapper, layer };
        }
        this.map.set(id, e);
      }
      keep.add(id);
      if (e.layer) {
        const s = e.wrapper.style;
        const left = `${it.box.x}px`;
        const top = `${it.box.y}px`;
        const w = `${it.box.w}px`;
        const h = `${it.box.h}px`;
        if (s.left !== left) s.left = left;
        if (s.top !== top) s.top = top;
        if (s.width !== w) s.width = w;
        if (s.height !== h) s.height = h;
        const o = String(clamp(it.src.opacity, 0, 1));
        if (s.opacity !== o) s.opacity = o;
        const tf = `rotate(${it.src.rot ?? 0}deg) scale(${it.src.flipH ? -1 : 1}, ${it.src.flipV ? -1 : 1})`;
        const c = it.src.crop;
        const clip = c ? `inset(${c.t * 100}% ${c.r * 100}% ${c.b * 100}% ${c.l * 100}%)` : '';
        if (s.transform !== tf && !(tf === 'rotate(0deg) scale(1, 1)' && s.transform === '')) s.transform = tf === 'rotate(0deg) scale(1, 1)' ? '' : tf;
        if (s.clipPath !== clip) s.clipPath = clip;
        const look = filterCss(it.src.filters);
        if (s.filter !== look) s.filter = look;
        const blend = it.src.blend ?? '';
        if (s.mixBlendMode !== blend) s.mixBlendMode = blend;
        e.layer.update(it.src, it.box);
        const scaling = it.src.sharp ? 'pixelated' : '';
        e.wrapper.querySelectorAll<HTMLElement>('img, video, canvas').forEach((el) => { if (el.style.imageRendering !== scaling) el.style.imageRendering = scaling; });
      }
      if (fresh && e.layer && it.src.showFx && this.hidden.has(id)) playFx(e.wrapper, it.src.showFx, false);
      order.push(e.wrapper);
    }
    const inUse = new Set(order);
    for (const [id, e] of Array.from(this.map)) {
      if (keep.has(id)) continue;
      const src = all.find((x) => x.id === id);
      const out = e.layer && src && !src.visible && src.hideFx ? playFx(e.wrapper, src.hideFx, true) : null;
      if (!out) { this.drop(id, inUse); continue; }
      // Stays where it is in the stack until the animation ends.
      this.map.delete(id);
      e.wrapper.dataset.leaving = '1';
      const done = () => { e.layer?.dispose(); e.wrapper.remove(); };
      out.onfinish = done;
      out.oncancel = done;
    }
    this.hidden = new Set(all.filter((x) => !x.visible).map((x) => x.id));
    let ref: ChildNode | null = this.host.firstChild;
    for (const w of order) {
      while (ref && (ref as HTMLElement).dataset?.leaving) ref = ref.nextSibling;
      if (w === ref) ref = ref.nextSibling;
      else this.host.insertBefore(w, ref);
    }
  }

  private drop(id: string, inUse: Set<HTMLElement> | null): void {
    const e = this.map.get(id);
    if (!e) return;
    this.map.delete(id);
    e.layer?.dispose(); // releases camera and capture streams, timers and files
    if (!inUse || !inUse.has(e.wrapper)) e.wrapper.remove();
  }

  dispose(): void {
    for (const id of Array.from(this.map.keys())) this.drop(id, null);
  }
}
