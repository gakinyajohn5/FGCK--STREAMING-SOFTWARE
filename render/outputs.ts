import { CHURCH_PROFILE } from '../config/churchProfile';
import type { ChurchProfile } from '../config/churchProfile';
import type {
  CameraSide,
  CameraSourceInfo,
  OutputChannelState,
  OutputTarget,
  SlideItem,
  StudioState,
  ViewLayout,
} from '../types';
import { resolveBackground } from './backgrounds';
import type { CustomBackgroundAsset } from './backgrounds';

/**
 * outputs — model building, DOM rendering, and per-channel helpers.
 *
 * 'stream' (broadcast) and 'screen' (room projector) are independent. Every
 * mutator takes an OutputTarget and changes ONLY the targeted channel(s); the
 * other channel keeps the same object reference.
 *
 * Layouts (the camera is drawn only when the channel's showCamera flag is on,
 * i.e. the operator approved it, and a live camera feed exists):
 *  - 'full'        text fills the frame; no camera.
 *  - 'lower_third' camera (if shown) is the full-frame picture; text in the
 *                  bottom band (styled by your existing CSS).
 *  - 'split'       camera on `cameraSide`, text on the other side. If the
 *                  camera is not shown, split falls back to the 'full' look
 *                  so half of the frame is never left empty.
 */

export type OutputChannelKey = 'stream' | 'screen';
export type ChannelPair = Pick<StudioState, 'stream' | 'screen'>;

/** Normalised rectangle (0..1 of the output frame). */
export interface Region {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CameraPlacement {
  deviceId: string | null;
  region: Region;
  /** Side used in 'split'; null when the camera is full-frame. */
  side: CameraSide | null;
}

export interface ParsedBilingualLine {
  primary: string;
  secondary?: string;
}

export interface RenderedSlideContent {
  section: string;
  ref?: string;
  lines: ParsedBilingualLine[];
}

export interface RenderedOutputModel {
  channel: OutputChannelKey;
  churchName: string;
  shortName: string;
  streamLabel: string;
  blackout: boolean;
  blankText: boolean;
  testPattern: boolean;
  layout: OutputChannelState['layout'];
  /** True only when the camera will actually be drawn (flag on, layout allows it, feed available). */
  showCamera: boolean;
  cameraSide: OutputChannelState['cameraSide'];
  camera: CameraPlacement | null;
  textRegion: Region;
  dimmerOpacity: number;
  backgroundCss: string;
  backgroundImageUrl?: string;
  accentColor: string;
  songTitle: string;
  slide: RenderedSlideContent | null;
  overlays: {
    logoFull: boolean;
    logoCorner: boolean;
    tickerText: string;
    tickerPos: StudioState['overlays']['tickerPos'];
    countdownEndMs: number;
    countdownPos: StudioState['overlays']['countdownPos'];
  };
}

export interface RenderOptions {
  /** Live camera stream for this channel. Left untouched when omitted. */
  cameraStream?: MediaStream | null;
  /** "Now" for the countdown overlay; re-render each second to tick. Default Date.now(). */
  nowMs?: number;
}

// ---------------------------------------------------------------- geometry

export const FULL_FRAME: Region = { x: 0, y: 0, width: 1, height: 1 };
export const LOWER_THIRD_REGION: Region = { x: 0.04, y: 0.68, width: 0.92, height: 0.28 };
/** Share of the width given to the camera in split layout. */
export const SPLIT_CAMERA_RATIO = 0.5;

export function splitRegions(
  side: CameraSide,
  cameraRatio: number = SPLIT_CAMERA_RATIO,
): { camera: Region; text: Region } {
  const ratio = Math.min(0.9, Math.max(0.1, cameraRatio));
  const textWidth = 1 - ratio;
  if (side === 'left') {
    return {
      camera: { x: 0, y: 0, width: ratio, height: 1 },
      text: { x: ratio, y: 0, width: textWidth, height: 1 },
    };
  }
  return {
    camera: { x: textWidth, y: 0, width: ratio, height: 1 },
    text: { x: 0, y: 0, width: textWidth, height: 1 },
  };
}

/**
 * Decide where the camera and text go for one channel.
 * `activeCamera`: undefined = trust the channel's showCamera flag; null =
 * no camera feed (nothing drawn); an object = draw it only if `active`.
 */
export function resolveCameraPlacement(
  ch: OutputChannelState,
  activeCamera?: CameraSourceInfo | null,
): { camera: CameraPlacement | null; textRegion: Region } {
  const feedOk = activeCamera === undefined ? true : activeCamera !== null && activeCamera.active;
  const allowed = ch.showCamera && !ch.blackout && feedOk;
  const deviceId = activeCamera ? activeCamera.deviceId : null;

  switch (ch.layout) {
    case 'full':
      return { camera: null, textRegion: FULL_FRAME };
    case 'lower_third':
      return {
        camera: allowed ? { deviceId, region: FULL_FRAME, side: null } : null,
        textRegion: LOWER_THIRD_REGION,
      };
    case 'split': {
      if (!allowed) return { camera: null, textRegion: FULL_FRAME };
      const regions = splitRegions(ch.cameraSide);
      return {
        camera: { deviceId, region: regions.camera, side: ch.cameraSide },
        textRegion: regions.text,
      };
    }
    default: {
      const unreachable: never = ch.layout;
      throw new Error(`Unsupported layout: ${String(unreachable)}`);
    }
  }
}

/** Preferred active camera, else the first active one, else null. */
export function pickCamera(
  cameras: readonly CameraSourceInfo[],
  preferredDeviceId?: string,
): CameraSourceInfo | null {
  if (preferredDeviceId !== undefined) {
    const preferred = cameras.find((c) => c.deviceId === preferredDeviceId && c.active);
    if (preferred !== undefined) return preferred;
  }
  return cameras.find((c) => c.active) ?? null;
}

// ------------------------------------------------------------------- model

export function splitBilingualLine(rawLine: string): ParsedBilingualLine {
  const parts = rawLine.split('//');
  if (parts.length >= 2) {
    return {
      primary: parts[0].trim(),
      secondary: parts.slice(1).join('//').trim(),
    };
  }
  return { primary: rawLine.trim() };
}

function toRenderedSlide(slide: SlideItem | undefined): RenderedSlideContent | null {
  if (!slide || slide.kind === 'blank') return null;
  return {
    section: slide.section,
    ref: slide.ref,
    lines: slide.lines.map(splitBilingualLine),
  };
}

function clampNumber(n: number, lo: number, hi: number): number {
  if (!Number.isFinite(n)) return lo;
  return Math.max(lo, Math.min(hi, n));
}

export function buildOutputModel(
  state: StudioState,
  channelKey: OutputChannelKey,
  profile: ChurchProfile,
  customBackgrounds: Record<string, CustomBackgroundAsset> = {},
  sourceSlideIndex: number = state.liveIndex,
  activeCamera?: CameraSourceInfo | null,
): RenderedOutputModel {
  const ch: OutputChannelState = state[channelKey];
  // Own-property check so ids like "constructor" can never resolve to prototype members.
  const ownCustom = Object.prototype.hasOwnProperty.call(customBackgrounds, ch.bgId);
  const bg = resolveBackground(ch.bgId, ownCustom ? customBackgrounds : {});
  const isCustom = 'imageUrl' in bg;

  // The dimmer stacks on top of the background's own recommended overlay, so the
  // slider always has an effect (0 = background default, 80 = heavy dim).
  const dimmer = clampNumber(ch.dimmer, 0, 80) / 100;
  const dimmerOpacity =
    Math.round(Math.min(0.92, 1 - (1 - dimmer) * (1 - bg.recommendedOverlayOpacity)) * 1000) / 1000;

  const activeSlide =
    ch.blankText || ch.blackout ? null : toRenderedSlide(state.slides[sourceSlideIndex]);

  const placement = resolveCameraPlacement(ch, activeCamera);

  return {
    channel: channelKey,
    churchName: profile.churchName,
    shortName: profile.shortName,
    streamLabel: profile.defaultStreamLabel,
    blackout: ch.blackout,
    blankText: ch.blankText,
    testPattern: state.overlays.testPattern,
    layout: ch.layout,
    showCamera: placement.camera !== null,
    cameraSide: ch.cameraSide,
    camera: placement.camera,
    textRegion: placement.textRegion,
    dimmerOpacity,
    backgroundCss: isCustom ? '' : bg.cssBackground,
    backgroundImageUrl: isCustom ? bg.imageUrl : undefined,
    accentColor: isCustom ? '#fbbf24' : bg.accentColor,
    songTitle: state.songTitle,
    slide: activeSlide,
    overlays: {
      logoFull: state.overlays.logoFull,
      logoCorner: state.overlays.logoCorner,
      tickerText: state.overlays.tickerText,
      tickerPos: state.overlays.tickerPos,
      countdownEndMs: state.overlays.countdownEndMs,
      countdownPos: state.overlays.countdownPos,
    },
  };
}

/** Both outputs at once. Each model uses only its own channel's state. */
export function buildOutputModels(
  state: StudioState,
  profile: ChurchProfile,
  customBackgrounds: Record<string, CustomBackgroundAsset> = {},
  activeCamera?: CameraSourceInfo | null,
): { stream: RenderedOutputModel; screen: RenderedOutputModel } {
  return {
    stream: buildOutputModel(state, 'stream', profile, customBackgrounds, state.liveIndex, activeCamera),
    screen: buildOutputModel(state, 'screen', profile, customBackgrounds, state.liveIndex, activeCamera),
  };
}

// --------------------------------------------------------------- DOM render

const cameraVideos = new WeakMap<HTMLElement, HTMLVideoElement>();

function pct(v: number): string {
  return `${Math.round(v * 10000) / 100}%`;
}

function regionStyle(r: Region): string {
  return `position:absolute;left:${pct(r.x)};top:${pct(r.y)};width:${pct(r.width)};height:${pct(r.height)};`;
}

function releaseCamera(container: HTMLElement): void {
  const video = cameraVideos.get(container);
  if (!video) return;
  video.srcObject = null; // drop the reference; the host owns (and stops) the stream
  video.remove();
  cameraVideos.delete(container);
}

function acquireCameraVideo(
  container: HTMLElement,
  placement: CameraPlacement,
  stream: MediaStream | null | undefined,
): HTMLVideoElement {
  let video = cameraVideos.get(container);
  if (!video) {
    video = container.ownerDocument.createElement('video');
    video.className = 'fgck-camera-video';
    video.autoplay = true;
    video.muted = true; // never play camera audio through the output
    video.playsInline = true;
    cameraVideos.set(container, video);
  }
  if (stream !== undefined && video.srcObject !== stream) video.srcObject = stream;
  video.style.cssText = `${regionStyle(placement.region)}object-fit:cover;background:#000;`;
  video.dataset.side = placement.side ?? 'full';
  return video;
}

export function formatCountdown(remainingMs: number): string {
  const total = Math.max(0, Math.ceil(remainingMs / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function renderChannelToElement(
  container: HTMLElement,
  model: RenderedOutputModel,
  options: RenderOptions = {},
): void {
  container.dataset.channel = model.channel;
  container.dataset.layout = model.layout;
  container.style.position = 'relative';
  container.style.overflow = 'hidden';
  container.style.backgroundColor = '#05070c';

  if (model.blackout) {
    releaseCamera(container);
    container.style.backgroundImage = 'none';
    container.innerHTML = '';
    return;
  }

  if (model.testPattern) {
    releaseCamera(container);
    container.style.backgroundImage =
      'linear-gradient(90deg, #e5e7eb 14.2%, #facc15 14.2% 28.4%, #22d3ee 28.4% 42.6%, #4ade80 42.6% 56.8%, #e879f9 56.8% 71%, #f87171 71% 85.2%, #3b82f6 85.2% 100%)';
    container.innerHTML = `<div style="position:absolute;inset:0;display:grid;place-items:center;background:rgba(0,0,0,0.45);color:#fff;font-weight:800;letter-spacing:0.06em;">${escapeHtml(model.churchName)} — ${escapeHtml(model.streamLabel)}</div>`;
    return;
  }

  if (model.backgroundImageUrl) {
    container.style.backgroundImage = `url("${model.backgroundImageUrl.replace(/"/g, '%22')}")`;
    container.style.backgroundSize = 'cover';
    container.style.backgroundPosition = 'center';
  } else {
    container.style.backgroundImage = model.backgroundCss;
    container.style.backgroundSize = 'cover';
    container.style.backgroundPosition = 'center';
  }

  // Reuse one <video> per container so re-rendering never restarts the camera.
  let video: HTMLVideoElement | null = null;
  if (model.camera) {
    video = acquireCameraVideo(container, model.camera, options.cameraStream);
  } else {
    releaseCamera(container);
  }

  // A split layout with no camera looks exactly like 'full'.
  const effectiveLayout = model.layout === 'split' && model.camera === null ? 'full' : model.layout;

  const linesHtml = model.slide
    ? model.slide.lines
        .map((line) => {
          if (line.secondary) {
            return `<div class="fgck-line-pair"><div class="fgck-line-primary">${escapeHtml(line.primary)}</div><div class="fgck-line-secondary" style="color:${escapeHtml(model.accentColor)}">${escapeHtml(line.secondary)}</div></div>`;
          }
          return `<div class="fgck-line-primary">${escapeHtml(line.primary)}</div>`;
        })
        .join('')
    : '';

  const refBadge = model.slide?.ref
    ? `<div class="fgck-ref" style="color:${escapeHtml(model.accentColor)}">${escapeHtml(model.slide.ref)}</div>`
    : '';

  const textInlineStyle =
    effectiveLayout === 'split'
      ? ` style="${regionStyle(model.textRegion)}display:flex;flex-direction:column;justify-content:center;box-sizing:border-box;padding:0 3%;"`
      : '';

  const textBlockHtml = model.slide
    ? `<div class="fgck-text-layer"${textInlineStyle}>${refBadge}<div class="fgck-lines">${linesHtml}</div></div>`
    : '';

  // Keeps lower-third text legible over a live camera picture.
  const scrimHtml =
    video && effectiveLayout === 'lower_third'
      ? '<div class="fgck-camera-scrim" style="position:absolute;left:0;right:0;bottom:0;height:42%;background:linear-gradient(to top,rgba(0,0,0,0.7),rgba(0,0,0,0));pointer-events:none;"></div>'
      : '';

  const cornerLogoHtml = model.overlays.logoCorner
    ? `<img class="fgck-corner-logo" src="${CHURCH_PROFILE.logo ?? '../../assets/logo-placeholder@2x.png'}" alt="${escapeHtml(model.shortName)}">`
    : '';

  const fullLogoHtml = model.overlays.logoFull
    ? `<div class="fgck-full-logo"><img class="fgck-full-logo-img" src="${CHURCH_PROFILE.logo ?? '../../assets/logo-placeholder@2x.png'}" alt=""><div class="fgck-full-logo-title">${escapeHtml(model.churchName)}</div><div class="fgck-full-logo-sub">${escapeHtml(model.streamLabel)}</div></div>`
    : '';

  const tickerHtml = model.overlays.tickerText
    ? `<div class="fgck-ticker fgck-ticker-${escapeHtml(model.overlays.tickerPos)}">${escapeHtml(model.overlays.tickerText)}</div>`
    : '';

  const remainingMs = model.overlays.countdownEndMs - (options.nowMs ?? Date.now());
  const countdownHtml =
    model.overlays.countdownEndMs > 0 && remainingMs > 0
      ? `<div class="fgck-countdown fgck-countdown-${escapeHtml(model.overlays.countdownPos)}">${escapeHtml(formatCountdown(remainingMs))}</div>`
      : '';

  container.innerHTML = `
    <div class="fgck-dimmer" style="position:absolute;inset:0;background:rgba(0,0,0,${model.dimmerOpacity});pointer-events:none;"></div>
    ${scrimHtml}
    <div class="fgck-stage fgck-layout-${escapeHtml(effectiveLayout)}" style="position:relative;width:100%;height:100%;">
      ${textBlockHtml}
    </div>
    ${cornerLogoHtml}
    ${fullLogoHtml}
    ${tickerHtml}
    ${countdownHtml}
  `;

  if (video) {
    // Behind the text, above the dimmer. Re-inserted in the same task, so playback is not interrupted.
    const dimmerEl = container.querySelector('.fgck-dimmer');
    if (dimmerEl) dimmerEl.after(video);
    else container.prepend(video);
  }
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// ------------------------------------------------- per-channel state helpers

export function targetsOf(target: OutputTarget): OutputChannelKey[] {
  return target === 'both' ? ['stream', 'screen'] : [target];
}

/** Starting state for a channel. The camera never starts visible while askBeforeDisplay is on. */
export function createInitialChannel(
  channel: OutputChannelKey,
  bgId = 'sacred-01',
  layout: ViewLayout = 'full',
): OutputChannelState {
  const defaults = CHURCH_PROFILE.cameraDefaults;
  const wantsCamera = channel === 'stream' ? defaults.defaultShowOnStream : defaults.defaultShowOnScreen;
  return {
    layout,
    bgId,
    dimmer: 25,
    showCamera: defaults.askBeforeDisplay ? false : wantsCamera,
    cameraSide: defaults.defaultCameraSide,
    blankText: false,
    blackout: false,
  };
}

function withPatch(state: OutputChannelState, patch: Partial<OutputChannelState>): OutputChannelState {
  const keys = Object.keys(patch) as Array<keyof OutputChannelState>;
  return keys.every((key) => state[key] === patch[key]) ? state : { ...state, ...patch };
}

/** Apply a patch to the targeted channel(s) only; the other keeps its reference. */
export function patchChannels(
  pair: ChannelPair,
  target: OutputTarget,
  patch: Partial<OutputChannelState>,
): ChannelPair {
  const ids = targetsOf(target);
  const stream = ids.includes('stream') ? withPatch(pair.stream, patch) : pair.stream;
  const screen = ids.includes('screen') ? withPatch(pair.screen, patch) : pair.screen;
  return stream === pair.stream && screen === pair.screen ? pair : { stream, screen };
}

export function setChannelLayout(pair: ChannelPair, target: OutputTarget, layout: ViewLayout): ChannelPair {
  return patchChannels(pair, target, { layout });
}

export function setChannelCameraSide(pair: ChannelPair, target: OutputTarget, cameraSide: CameraSide): ChannelPair {
  return patchChannels(pair, target, { cameraSide });
}

export function setChannelShowCamera(pair: ChannelPair, target: OutputTarget, showCamera: boolean): ChannelPair {
  return patchChannels(pair, target, { showCamera });
}

/**
 * Apply the operator's answer to a camera prompt.
 *  - 'stream' | 'screen' | 'both': show the camera on those channels only.
 *  - 'hide': hide the camera on both channels.
 *  - 'snooze': no change.
 */
export function applyCameraDecision(
  pair: ChannelPair,
  decision: OutputTarget | 'hide' | 'snooze',
): ChannelPair {
  if (decision === 'snooze') return pair;
  if (decision === 'hide') return setChannelShowCamera(pair, 'both', false);
  return setChannelShowCamera(pair, decision, true);
}

/** Apply a service preset's layouts from the church profile. Unknown ids are ignored. */
export function applyPreset(pair: ChannelPair, presetId: string): ChannelPair {
  const preset = CHURCH_PROFILE.presets.find((p) => p.id === presetId);
  if (preset === undefined) return pair;
  const stream = withPatch(pair.stream, { layout: preset.streamLayout });
  const screen = withPatch(pair.screen, { layout: preset.screenLayout });
  return stream === pair.stream && screen === pair.screen ? pair : { stream, screen };
}
