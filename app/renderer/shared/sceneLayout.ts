/**
 * Pure maths and helpers for drawing a scene (no DOM, unit-tested in layout.test.ts).
 * The stage is 1280x720. Source geometry is in fractions of the stage (see app/shared/scenes.ts).
 *
 * Camera layouts (props.layout of a camera source), all measured inside the source's own box:
 *   full  the camera fills the box (object-fit from the source's `fit`)
 *   split the box is cut 50/50: camera on one side, the WORDS on the other side.
 *         Camera on the left by default; pipCorner 'tr' or 'br' puts the camera on the right.
 *   pip   small camera box (PIP_SCALE of the box) in pipCorner, default 'br'; the words stay full size
 */
import type { Scene, SceneCollection, Source } from '../../shared/scenes';

export const STAGE_W = 1280;
export const STAGE_H = 720;
export type Channel = 'screen' | 'stream';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
export type CameraLayout = 'full' | 'split' | 'pip';
export type Corner = 'tl' | 'tr' | 'bl' | 'br';

/** Width and height of the picture-in-picture box, as a fraction of the camera source's box. */
export const PIP_SCALE = 0.3;
/** Gap between the picture-in-picture box and the box edge, as a fraction of the box's shorter side. */
export const PIP_MARGIN = 0.03;

export const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

// ------------------------------------------------------------------ geometry

type Geo = Pick<Source, 'x' | 'y' | 'w' | 'h'>;

/** Pixel box of a source inside a base box (the stage, or the box of a nested scene). */
export function sourceBox(s: Geo, baseW = STAGE_W, baseH = STAGE_H): Rect {
  return { x: s.x * baseW, y: s.y * baseH, w: s.w * baseW, h: s.h * baseH };
}

/** The small picture-in-picture box inside `box`, in the given corner. */
export function pipRect(box: Rect, corner: Corner): Rect {
  const w = box.w * PIP_SCALE;
  const h = box.h * PIP_SCALE;
  const m = Math.min(box.w, box.h) * PIP_MARGIN;
  const right = corner === 'tr' || corner === 'br';
  const bottom = corner === 'bl' || corner === 'br';
  return {
    x: right ? box.x + box.w - w - m : box.x + m,
    y: bottom ? box.y + box.h - h - m : box.y + m,
    w,
    h,
  };
}

/** Two exact halves of `box`: camera on `cameraSide`, words on the other side. */
export function splitRects(box: Rect, cameraSide: 'left' | 'right'): { camera: Rect; words: Rect } {
  const half = box.w / 2;
  const left: Rect = { x: box.x, y: box.y, w: half, h: box.h };
  const right: Rect = { x: box.x + half, y: box.y, w: half, h: box.h };
  return cameraSide === 'left' ? { camera: left, words: right } : { camera: right, words: left };
}

/** Where the camera goes inside `box`, and (split only) where the words must go instead of their own box. */
export function cameraPlacement(box: Rect, layout: CameraLayout, corner: Corner | null): { camera: Rect; words: Rect | null } {
  if (layout === 'split') {
    const r = splitRects(box, corner === 'tr' || corner === 'br' ? 'right' : 'left'); // no corner given: camera on the left
    return { camera: r.camera, words: r.words };
  }
  if (layout === 'pip') return { camera: pipRect(box, corner ?? 'br'), words: null };
  return { camera: { ...box }, words: null };
}

// ------------------------------------------------------------------ camera props

export interface CameraProps {
  deviceId: string;
  layout: CameraLayout;
  /** pipCorner as given, or null when it was not given (pip then uses bottom right, split puts the camera on the left) */
  corner: Corner | null;
  mirror: boolean;
  /** 1 = no zoom, at most 4 */
  zoom: number;
  /** 1 = unchanged (CSS filter scale), 0..3 */
  brightness: number;
  contrast: number;
}

/** A number that may arrive as a percentage (100 = normal) is turned into a multiplier (1 = normal). */
function multiplier(v: unknown, fallback: number, lo: number, hi: number): number {
  if (!finite(v)) return fallback;
  return clamp(v > 10 ? v / 100 : v, lo, hi);
}

/** Reads the camera props leniently: wrong or missing values fall back to the defaults. */
export function readCameraProps(props: Record<string, unknown> | undefined): CameraProps {
  const p = props ?? {};
  const layout: CameraLayout = p.layout === 'split' || p.layout === 'pip' ? p.layout : 'full';
  const corner: Corner | null = p.pipCorner === 'tl' || p.pipCorner === 'tr' || p.pipCorner === 'bl' || p.pipCorner === 'br' ? p.pipCorner : null;
  return {
    deviceId: typeof p.deviceId === 'string' ? p.deviceId : '',
    layout,
    corner,
    mirror: p.mirror === true || p.mirror === 'true' || p.mirror === 1,
    zoom: multiplier(p.zoom, 1, 1, 4),
    brightness: multiplier(p.brightness, 1, 0, 3),
    contrast: multiplier(p.contrast, 1, 0, 3),
  };
}

/** CSS for the camera picture: mirror and zoom are a transform, brightness and contrast a filter. */
export function cameraCss(c: Pick<CameraProps, 'mirror' | 'zoom' | 'brightness' | 'contrast'>): { filter: string; transform: string } {
  const filter = c.brightness !== 1 || c.contrast !== 1 ? `brightness(${round(c.brightness)}) contrast(${round(c.contrast)})` : 'none';
  const parts: string[] = [];
  if (c.mirror) parts.push('scaleX(-1)');
  if (c.zoom !== 1) parts.push(`scale(${round(c.zoom)})`);
  return { filter, transform: parts.length ? parts.join(' ') : 'none' };
}
const round = (n: number): string => String(Math.round(n * 1000) / 1000);

export function fitToCss(fit: string): 'contain' | 'cover' | 'fill' {
  return fit === 'contain' ? 'contain' : fit === 'cover' ? 'cover' : 'fill';
}

// ------------------------------------------------------------------ which sources are drawn

/** A source is drawn on a channel when it is visible and its `outputs` includes that channel. */
export function drawnOn(src: Pick<Source, 'visible' | 'outputs'>, channel: Channel): boolean {
  return src.visible && (src.outputs === 'both' || src.outputs === channel);
}

export function activeScene(c: SceneCollection | null | undefined): Scene | null {
  if (!c || c.scenes.length === 0) return null;
  return c.scenes.find((s) => s.id === c.activeSceneId) ?? c.scenes[0];
}

/** Sources of a scene in drawing order (last = on top), already filtered for the channel. */
export function drawList(scene: Scene, channel: Channel): Source[] {
  return scene.sources.filter((s) => drawnOn(s, channel));
}

/** The scene a `scene` source shows. null when missing, already on the way down (a cycle) or too deep. */
export const MAX_NEST = 3;
export function nestedScene(c: SceneCollection | null | undefined, id: unknown, trail: readonly string[]): Scene | null {
  if (!c || typeof id !== 'string' || trail.includes(id) || trail.length >= MAX_NEST) return null;
  return c.scenes.find((s) => s.id === id) ?? null;
}

/**
 * When a camera source in split layout is drawn, the words use the other half of its box
 * instead of their own box. Returns null when there is none.
 */
export function wordsOverride(list: readonly Source[], baseW = STAGE_W, baseH = STAGE_H): Rect | null {
  for (const s of list) {
    if (s.type !== 'camera') continue;
    const cam = readCameraProps(s.props);
    if (cam.layout === 'split') return cameraPlacement(sourceBox(s, baseW, baseH), 'split', cam.corner).words;
  }
  return null;
}

// ------------------------------------------------------------------ small value helpers

/** Slideshow position from the wall clock, so the Screen and the Stream show the same picture. */
export function slideshowIndex(nowMs: number, count: number, seconds: number): number {
  if (count <= 0) return 0;
  const s = clamp(finite(seconds) ? seconds : 5, 1, 600);
  return Math.floor(nowMs / 1000 / s) % count;
}

/** `urls` is stored as a JSON string array (a prop can only be a string, number or boolean). */
export function parseUrlList(raw: unknown): string[] {
  if (typeof raw !== 'string' || !raw) return [];
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((u): u is string => typeof u === 'string' && u.length > 0).slice(0, 200) : [];
  } catch {
    return [];
  }
}

/** Outputs load only local files, data pictures and blobs (their page policy allows nothing else). */
export function localUrl(url: unknown, kind: 'image' | 'media'): string | null {
  if (typeof url !== 'string' || !url) return null;
  if (/^(file:|blob:)/i.test(url)) return url;
  if (kind === 'image' && /^data:image\//i.test(url)) return url;
  return null;
}

export type FileKind = 'image' | 'video' | 'audio';
export function fileKindFromUrl(url: string): FileKind {
  const path = url.split(/[?#]/)[0].toLowerCase();
  if (/\.(png|jpe?g|gif|webp|bmp|svg|avif)$/.test(path)) return 'image';
  if (/\.(mp3|wav|ogg|oga|m4a|aac|flac|opus)$/.test(path)) return 'audio';
  return 'video';
}

/** Browser sources: only web or local file addresses; never javascript: or data:. */
export function pageUrl(url: unknown): string | null {
  return typeof url === 'string' && /^(https?:|file:)/i.test(url) ? url : null;
}

export function safeColor(v: unknown, fallback: string): string {
  return typeof v === 'string' && /^#[0-9a-f]{3,8}$/i.test(v) ? v : fallback;
}

/** A volume that may be 0..1 or 0..100. */
export function volume01(v: unknown, fallback = 1): number {
  if (!finite(v)) return fallback;
  return clamp(v > 1 ? v / 100 : v, 0, 1);
}

/** Host name for the placeholder that stands in for a web page inside the operator's small previews. */
export function hostLabel(url: unknown): string {
  const u = pageUrl(url);
  if (!u) return '';
  try {
    return new URL(u).host || u.slice(0, 40);
  } catch {
    return u.slice(0, 40);
  }
}

// ------------------------------------------------------------------ words layout (per words source)

/**
 * props.layout of a `words` source (the built-in one or a duplicate):
 *   full        the words use the source's own box (and give way to a camera in `split` layout, as before)
 *   lowerThird  a strip near the bottom of the box, coloured bar + semi-transparent strip, text fitted to it
 *   topBar      a strip along the top of the box
 *   overCamera  the words stay full size over whatever is behind them: a camera `split` is IGNORED (no half split)
 */
export type WordsLayout = 'full' | 'lowerThird' | 'topBar' | 'overCamera';
export const WORDS_LAYOUTS: readonly WordsLayout[] = ['full', 'lowerThird', 'topBar', 'overCamera'];
export type LtAnim = 'fade' | 'slide' | 'none';

/** Strip sizes as a fraction of the words box. */
export const LOWER_THIRD_H = 0.28;
export const LOWER_THIRD_INSET = 0.04; // left and right, fraction of the box width
export const LOWER_THIRD_BOTTOM = 0.05; // gap under the strip, fraction of the box height
export const TOP_BAR_H = 0.2;
/** Time of the in / out animation of every lower third and bar. */
export const LT_MS = 300;

export interface WordsProps {
  layout: WordsLayout;
  /** '' = use the church colour */
  barColour: string;
  /** 0..1 opacity of the strip behind the words */
  stripOpacity: number;
  anim: LtAnim;
}

export function readWordsProps(props: Record<string, unknown> | undefined): WordsProps {
  const p = props ?? {};
  // Default lyrics to the whole canvas. A camera split should not unexpectedly push
  // newly-added song lyrics into one side; users can explicitly choose 'full' for split-aware text.
  const layout: WordsLayout = p.layout === 'full' || p.layout === 'lowerThird' || p.layout === 'topBar' || p.layout === 'overCamera'
    ? p.layout
    : 'overCamera';
  const anim: LtAnim = p.anim === 'slide' || p.anim === 'none' ? p.anim : 'fade';
  return {
    layout,
    barColour: typeof p.barColour === 'string' && /^#[0-9a-f]{3,8}$/i.test(p.barColour) ? p.barColour : '',
    stripOpacity: finite(p.stripOpacity) ? clamp(p.stripOpacity, 0, 1) : 0.55,
    anim,
  };
}

export const isStripLayout = (l: WordsLayout): boolean => l === 'lowerThird' || l === 'topBar';

/** Where the words go inside the words source's box for a layout (full and overCamera keep the whole box). */
export function wordsRect(box: Rect, layout: WordsLayout): Rect {
  if (layout === 'lowerThird') {
    const h = box.h * LOWER_THIRD_H;
    const inset = box.w * LOWER_THIRD_INSET;
    return { x: box.x + inset, y: box.y + box.h - h - box.h * LOWER_THIRD_BOTTOM, w: box.w - inset * 2, h };
  }
  if (layout === 'topBar') return { x: box.x, y: box.y, w: box.w, h: box.h * TOP_BAR_H };
  return { ...box };
}

/**
 * The words box for the words source that is drawn: its own layout decides.
 * Only `full` gives way to a camera split; lowerThird, topBar and overCamera never do.
 */
export function wordsPlacement(list: readonly Source[], words: Source | undefined, baseW = STAGE_W, baseH = STAGE_H): { rect: Rect; layout: WordsLayout } {
  const stage: Rect = { x: 0, y: 0, w: baseW, h: baseH };
  if (!words) return { rect: stage, layout: 'full' };
  const layout = readWordsProps(words.props).layout;
  const box = sourceBox(words, baseW, baseH);
  // Words the operator has moved or resized stay where they were put, even beside a split camera.
  const moved = Math.abs(box.x) + Math.abs(box.y) + Math.abs(box.w - baseW) + Math.abs(box.h - baseH) > 1;
  if (layout === 'full') return { rect: moved ? box : wordsOverride(list, baseW, baseH) ?? box, layout };
  return { rect: wordsRect(box, layout), layout };
}

/** CSS of the words box (or a text lower third) for "on air" and "off air". Both states carry the same transition. */
export function ltStyle(on: boolean, anim: LtAnim, edge: 'bottom' | 'top', opacity = 1): { opacity: string; transform: string; transition: string } {
  const o = clamp(opacity, 0, 1);
  if (anim === 'none') return { opacity: on ? String(o) : '0', transform: 'none', transition: 'none' };
  const transition = `opacity ${LT_MS}ms ease, transform ${LT_MS}ms ease`;
  if (on) return { opacity: String(o), transform: 'none', transition };
  return { opacity: '0', transform: anim === 'slide' ? `translateY(${edge === 'top' ? '-120%' : '120%'})` : 'none', transition };
}

/** A text lower third is on air when `live` is not false and the "show for N seconds" time (liveUntil, epoch ms) has not passed. */
export function ltOnAir(props: Record<string, unknown> | undefined, nowMs: number): boolean {
  const p = props ?? {};
  if (p.live === false) return false;
  return !(finite(p.liveUntil) && p.liveUntil > 0 && nowMs >= p.liveUntil);
}

/** Epoch ms when a "show for N seconds" button should switch the lower third off (N clamped to 1..600). */
export function liveUntilFor(nowMs: number, seconds: number): number {
  return Math.round(nowMs + clamp(finite(seconds) ? seconds : 8, 1, 600) * 1000);
}

/** Largest font size from `start` down to `min` (steps of 6 %) for which `fits(px)` is true; `min` when nothing fits. */
export function autoFitSize(start: number, min: number, fits: (px: number) => boolean): number {
  let px = Math.max(min, start);
  for (let i = 0; i < 40 && px > min; i++) {
    if (fits(px)) return px;
    px = Math.max(min, Math.floor(px * 0.94));
  }
  return px;
}

// ------------------------------------------------------------------ scene operations (pure: the docks call these)

/** Choosing a scene only changes which scene is active. Every scene and source is returned untouched. */
export function chooseScene(c: SceneCollection, id: string): SceneCollection {
  return c.scenes.some((s) => s.id === id) ? { ...c, activeSceneId: id } : c;
}

/** New sources go on TOP (the end of the list). Nothing is removed, replaced or reordered. Ids stay unique. */
export function addOnTop(sources: readonly Source[], added: readonly Source[], mint: () => string): Source[] {
  const used = new Set(sources.map((s) => s.id));
  const fresh = added.map((s) => {
    let id = s.id;
    while (!id || used.has(id)) id = mint();
    used.add(id);
    return id === s.id ? s : { ...s, id };
  });
  return [...sources, ...fresh];
}

export const isWords = (s: Pick<Source, 'type'>): boolean => s.type === 'words';

/** The built-in words source cannot be removed; a duplicate can, while at least one words source stays. */
export function canRemoveWords(sources: readonly Source[], s: Source): boolean {
  return !s.locked && isWords(s) && sources.filter(isWords).length > 1;
}

/** A copy of a words source with its own layout and "Show on". It sits directly above the original. */
export function duplicateWords(sources: readonly Source[], original: Source, mint: () => string, over: Partial<Pick<Source, 'outputs' | 'name'>> & { layout?: WordsLayout } = {}): Source[] {
  const copy: Source = { ...structuredClone(original), id: mint(), name: over.name ?? `${original.name} copy`, locked: false };
  if (over.outputs) copy.outputs = over.outputs;
  if (over.layout) copy.props = { ...copy.props, layout: over.layout };
  const i = sources.findIndex((x) => x.id === original.id);
  const out = [...sources];
  out.splice(i < 0 ? out.length : i + 1, 0, copy);
  return out;
}

/**
 * The quick selector: set the words layout for ONE output.
 *  - the words source that is only on this output just changes layout;
 *  - one that is on BOTH outputs is split: the original keeps the other output, a copy gets this one with the new layout.
 * Never touches any other source.
 */
export function setWordsLayout(sources: readonly Source[], channel: Channel, layout: WordsLayout, mint: () => string): Source[] {
  const other: Channel = channel === 'screen' ? 'stream' : 'screen';
  const words = sources.filter(isWords);
  const mine = words.find((w) => w.outputs === channel) ?? words.find((w) => w.outputs === 'both');
  if (!mine) return sources.map((s) => s);
  if (mine.outputs === channel) return sources.map((s) => (s === mine ? { ...s, props: { ...s.props, layout } } : s));
  if (readWordsProps(mine.props).layout === layout) return sources.map((s) => s);
  const label = channel === 'screen' ? 'projector' : 'stream';
  const updated = sources.map((s) => (s === mine ? { ...s, outputs: other } : s));
  return duplicateWords(updated, { ...mine, outputs: other }, mint, { outputs: channel, name: `${mine.name.replace(/ \((projector|stream)\)$/, '')} (${label})`, layout });
}

/** What layout is shown for an output (the words source drawn there, else 'full'). */
export function wordsLayoutFor(sources: readonly Source[], channel: Channel): WordsLayout {
  const w = sources.find((s) => isWords(s) && drawnOn(s, channel));
  return w ? readWordsProps(w.props).layout : 'full';
}

// ------------------------------------------------------------------ smooth moves (which source becomes which)

export type MoveSpeed = 'off' | 'fast' | 'gentle';
export const MOVE_MS: Record<MoveSpeed, number> = { off: 0, fast: 250, gentle: 600 };
export const readMoveSpeed = (v: unknown): MoveSpeed => (v === 'fast' || v === 'gentle' ? v : 'off');

type Movable = Pick<Source, 'id' | 'type' | 'props'>;

/** Two sources with the same key show the same thing, even when their ids differ between scenes. */
export function moveKey(s: Movable): string {
  if (s.type === 'words' || s.type === 'background') return s.type;
  const p = s.props ?? {};
  const what = p.deviceId ?? p.url ?? p.urls ?? p.sourceId ?? p.sceneId ?? p.text ?? p.color ?? p.name;
  return what === undefined || what === '' ? `${s.type}:${s.id}` : `${s.type}:${String(what)}`;
}

/** For every new source, the index of the old source it grows out of, or -1. Same id wins, then same content. */
export function pairSources(before: readonly Movable[], after: readonly Movable[]): number[] {
  const used = new Set<number>();
  const out = after.map((a) => {
    const i = before.findIndex((b) => b.id === a.id && b.type === a.type);
    if (i >= 0) used.add(i);
    return i;
  });
  after.forEach((a, n) => {
    if (out[n] >= 0) return;
    const i = before.findIndex((b, j) => !used.has(j) && moveKey(b) === moveKey(a));
    if (i >= 0) used.add(i);
    out[n] = i;
  });
  return out;
}

/**
 * Keeps the words above a TV lower third. `coverTop` is where the graphic starts, as a fraction of the stage height.
 * A strip moves up whole; other words get a shorter box (the text is fitted to it) and move up only if needed.
 */
export function avoidCover(r: Rect, coverTop: number | null, strip = false, baseH = STAGE_H): Rect {
  if (coverTop === null) return r;
  const limit = Math.max(baseH * 0.25, coverTop * baseH - 12);
  if (r.y + r.h <= limit) return r;
  const least = strip ? r.h : Math.min(r.h, baseH * 0.4);
  const y = Math.max(0, Math.min(r.y, limit - least));
  return { x: r.x, y, w: r.w, h: Math.min(r.h, limit - y) };
}

/** Fills `area` with the 16:9 background without stretching it; the spare edges are cut off. */
export function coverTransform(area: Rect, baseW = STAGE_W, baseH = STAGE_H): string {
  const s = Math.max(area.w / baseW, area.h / baseH);
  return `translate(${(area.w - baseW * s) / 2}px, ${(area.h - baseH * s) / 2}px) scale(${s})`;
}
