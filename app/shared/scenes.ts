/**
 * Scenes and Sources (OBS style). Owned by Claude 1; everyone else imports only.
 *
 * Scene  = a named set of Sources (bottom to top). Switching scene changes what the outputs draw.
 * Source = one thing drawn on the outputs: picture, video, text, camera, screen capture, web page ...
 * Built-in sources 'background' and 'words' (songs and verses from the slide list) exist in every new scene,
 * so the order against pictures and video can be changed. Global overlays (logo in corner, message line,
 * countdown, test pattern) stay in StudioState and are NOT sources.
 *
 * Geometry is in fractions of the 1280x720 stage: x, y, w, h in 0..1 (1 = full width/height).
 */
import { CHURCH_PROFILE } from '../../config/churchProfile';

export type SourceType =
  | 'background' | 'words'                                   // built-in
  | 'colour' | 'image' | 'slideshow' | 'media' | 'text'      // files and text
  | 'camera' | 'display' | 'window' | 'browser' | 'ndi'        // live pictures
  | 'scene'                                                  // another scene inside this one
  | 'audioInput';                                            // sound device (mixer)

export type SourceOutputs = 'both' | 'screen' | 'stream';
export type SourceFit = 'contain' | 'cover' | 'stretch';

/** Props by type (all optional, validated and clamped by sanitizeScenes):
 *  colour {color:'#rrggbb'} | image {url} | slideshow {urls:string[] as JSON string, seconds} | media {url, loop, muted, volume}
 *  text {text, size(px at 720p), color, bold, align:'left'|'center'|'right'} | camera {deviceId, label}
 *  display {sourceId, label} | window {sourceId, label} | browser {url} | scene {sceneId} | audioInput {deviceId, label}
 */
export type SourceProps = Record<string, string | number | boolean>;

export interface Source {
  id: string;
  name: string;
  type: SourceType;
  visible: boolean;
  locked: boolean;
  outputs: SourceOutputs;
  x: number; y: number; w: number; h: number;
  fit: SourceFit;
  opacity: number; // 0-1
  props: SourceProps;
  /** OBS-style transform (all optional): rotation in degrees, flips, crop as fractions of the box (0 to 0.9) */
  rot?: number; flipH?: boolean; flipV?: boolean;
  crop?: { l: number; t: number; r: number; b: number };
  /** Label colour in the Sources list */
  color?: string;
  blend?: BlendMode;
  /** true = sharp pixels when scaled (point filtering) */
  sharp?: boolean;
  filters?: SourceFilters;
  /** Played when the source is shown or hidden with the eye */
  showFx?: SourceFx;
  hideFx?: SourceFx;
  /** Sources with the same link share name, settings and filters (Paste as reference) */
  link?: string;
}

export const FX_KINDS = ['fade', 'slide', 'swipe', 'wipe', 'black'] as const;
export interface SourceFx { kind: (typeof FX_KINDS)[number]; ms: number }
export const KEYS = ['green', 'blue', 'black'] as const;

export const BLEND_MODES = ['normal', 'screen', 'multiply', 'lighten', 'darken', 'plus-lighter', 'difference'] as const;
export type BlendMode = (typeof BLEND_MODES)[number];
/** 1 = unchanged, blur in stage pixels */
export interface Chroma { color: string; strength: number; edge: number; spill: number }
export interface SourceFilters {
  /** Green screen for camera and NDI sources (values 0 to 1) */
  chroma?: Chroma; brightness: number; contrast: number; saturate: number; blur: number;
  /** Degrees */
  hue?: number;
  /** 0 to 1 */
  sharpen?: number;
  /** Colour to cut out, and how strongly (0 to 1) */
  key?: (typeof KEYS)[number]; keyStrength?: number }

export interface Scene {
  id: string;
  name: string;
  /** Optional CHURCH_PROFILE preset id: choosing the scene also applies that preset's layouts. */
  preset?: string;
  sources: Source[];
}

export interface SceneCollection {
  scenes: Scene[];
  activeSceneId: string;
}

/** What the "Add Source" window lists, in OBS order. `later` types are shown greyed with the note. */
export interface SourceCatalogEntry {
  type: SourceType | 'appAudio' | 'audioOutput';
  label: string;
  state: 'now' | 'later';
  note?: string;
}
export const SOURCE_CATALOG: SourceCatalogEntry[] = [
  { type: 'appAudio', label: 'Application Audio Capture (BETA)', state: 'later', note: 'Not available yet' },
  { type: 'audioInput', label: 'Audio Input Capture', state: 'now' },
  { type: 'audioOutput', label: 'Audio Output Capture', state: 'later', note: 'Not available yet' },
  { type: 'browser', label: 'Browser', state: 'now' },
  { type: 'colour', label: 'Colour', state: 'now' },
  { type: 'display', label: 'Display Capture', state: 'now' },
  { type: 'image', label: 'Image', state: 'now' },
  { type: 'slideshow', label: 'Image Slide Show', state: 'now' },
  { type: 'media', label: 'Media', state: 'now' },
  { type: 'ndi', label: 'NDI Source', state: 'now' },
  { type: 'scene', label: 'Scene', state: 'now' },
  { type: 'text', label: 'Text', state: 'now' },
  { type: 'camera', label: 'Video Capture Device', state: 'now' },
  { type: 'window', label: 'Window Capture', state: 'now' },
];

const LIMITS = { scenes: 50, sources: 100, str: 300, url: 2000 };
const TYPES: SourceType[] = ['background', 'words', 'colour', 'image', 'slideshow', 'media', 'text', 'camera', 'display', 'window', 'browser', 'ndi', 'scene', 'audioInput'];

export const newId = (prefix: string): string => `${prefix}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export function makeSource(type: SourceType, name: string, props: SourceProps = {}): Source {
  const full = type === 'background' || type === 'words' || type === 'colour' || type === 'display' || type === 'window' || type === 'camera' || type === 'browser' || type === 'ndi';
  return {
    id: newId('src'), name, type, visible: true, locked: false, outputs: 'both',
    x: 0, y: 0, w: full ? 1 : 0.5, h: full ? 1 : 0.5,
    fit: type === 'image' || type === 'media' || type === 'camera' || type === 'ndi' ? 'contain' : 'stretch',
    opacity: 1, props,
  };
}

export function defaultScenes(): SceneCollection {
  const base = (id: string, name: string, preset?: string): Scene => ({
    id, name, ...(preset ? { preset } : {}),
    sources: [makeSource('background', 'Background'), makeSource('words', 'Words (songs and verses)')],
  });
  // The user builds their own scenes. The church's service types are only offered as optional
  // suggestions (Scenes dock, sparkle button), never created for them.
  const scenes = [base('scene-main', 'Scene 1')];
  return { scenes, activeSceneId: scenes[0].id };
}

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown, max: number, fb = ''): string => (typeof v === 'string' ? v.slice(0, max) : fb);
const num = (v: unknown, lo: number, hi: number, fb: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fb);
const SAFE_URL = /^(https?:|file:|data:image\/|blob:)/i;

function cleanProps(raw: unknown): SourceProps {
  const out: SourceProps = {};
  if (!isRec(raw)) return out;
  for (const [k, v] of Object.entries(raw).slice(0, 20)) {
    if (!/^[a-zA-Z][a-zA-Z0-9]{0,30}$/.test(k)) continue;
    if (typeof v === 'boolean') out[k] = v;
    else if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
    else if (typeof v === 'string') {
      const isUrl = k === 'url';
      const s = v.slice(0, isUrl ? LIMITS.url : k === 'urls' ? 20000 : LIMITS.str);
      if (isUrl && s && !SAFE_URL.test(s)) continue; // never javascript: and friends
      out[k] = s;
    }
  }
  return out;
}

function cleanSource(raw: unknown, seen: Set<string>): Source | null {
  if (!isRec(raw) || !TYPES.includes(raw.type as SourceType)) return null;
  let id = str(raw.id, 80) || newId('src');
  while (seen.has(id)) id = newId('src');
  seen.add(id);
  return {
    id, name: str(raw.name, 120, 'Source') || 'Source', type: raw.type as SourceType,
    visible: raw.visible !== false, locked: raw.locked === true,
    outputs: raw.outputs === 'screen' || raw.outputs === 'stream' ? raw.outputs : 'both',
    x: num(raw.x, -2, 3, 0), y: num(raw.y, -2, 3, 0), w: num(raw.w, 0.01, 4, 1), h: num(raw.h, 0.01, 4, 1),
    fit: raw.fit === 'contain' || raw.fit === 'cover' ? raw.fit : 'stretch',
    opacity: num(raw.opacity, 0, 1, 1), props: cleanProps(raw.props),
    ...cleanTransform(raw),
  };
}
function cleanTransform(raw: Rec): Partial<Source> {
  const out: Partial<Source> = {};
  const rot = num(raw.rot, -360, 360, 0);
  if (typeof raw.color === 'string' && /^#[0-9a-f]{6}$/i.test(raw.color)) out.color = raw.color;
  if (raw.blend !== 'normal' && BLEND_MODES.includes(raw.blend as BlendMode)) out.blend = raw.blend as BlendMode;
  if (raw.sharp === true) out.sharp = true;
  if (typeof raw.link === 'string' && raw.link) out.link = raw.link.slice(0, 80);
  if (isRec(raw.filters)) {
    const f = raw.filters;
    out.filters = { brightness: num(f.brightness, 0, 2, 1), contrast: num(f.contrast, 0, 2, 1), saturate: num(f.saturate, 0, 2, 1), blur: num(f.blur, 0, 40, 0),
      hue: num(f.hue, 0, 360, 0), sharpen: num(f.sharpen, 0, 1, 0), keyStrength: num(f.keyStrength, 0, 1, 0.5),
      ...(isRec(f.chroma) && /^#[0-9a-f]{6}$/i.test(String(f.chroma.color)) ? { chroma: { color: String(f.chroma.color), strength: num(f.chroma.strength, 0, 1, 0.35), edge: num(f.chroma.edge, 0, 1, 0.3), spill: num(f.chroma.spill, 0, 1, 0.5) } } : {}),
      ...(KEYS.includes(f.key as (typeof KEYS)[number]) ? { key: f.key as (typeof KEYS)[number] } : {}) };
  }
  for (const k of ['showFx', 'hideFx'] as const) {
    const x = raw[k];
    if (isRec(x) && FX_KINDS.includes(x.kind as SourceFx['kind'])) out[k] = { kind: x.kind as SourceFx['kind'], ms: num(x.ms, 50, 5000, 300) };
  }
  if (rot !== 0) out.rot = ((Math.round(rot * 10) / 10 % 360) + 360) % 360;
  if (raw.flipH === true) out.flipH = true;
  if (raw.flipV === true) out.flipV = true;
  if (isRec(raw.crop)) {
    const c = raw.crop, l = num(c.l, 0, 0.9, 0), t = num(c.t, 0, 0.9, 0), r = num(c.r, 0, 0.9, 0), b = num(c.b, 0, 0.9, 0);
    if ((l || t || r || b) && l + r < 0.95 && t + b < 0.95) out.crop = { l, t, r, b };
  }
  return out;
}

/** Always returns a valid collection (at least one scene, a valid active scene, unique ids, no scene cycles). */
export function sanitizeScenes(raw: unknown): SceneCollection {
  if (!isRec(raw) || !Array.isArray(raw.scenes)) return defaultScenes();
  const sceneIds = new Set<string>();
  const scenes: Scene[] = [];
  for (const s of raw.scenes.slice(0, LIMITS.scenes)) {
    if (!isRec(s)) continue;
    let id = str(s.id, 80) || newId('scene');
    while (sceneIds.has(id)) id = newId('scene');
    sceneIds.add(id);
    const seen = new Set<string>();
    const sources = (Array.isArray(s.sources) ? s.sources.slice(0, LIMITS.sources) : []).map((x) => cleanSource(x, seen)).filter((x): x is Source => x !== null);
    scenes.push({ id, name: str(s.name, 120, 'Scene') || 'Scene', ...(typeof s.preset === 'string' && s.preset ? { preset: s.preset.slice(0, 80) } : {}), sources });
  }
  if (scenes.length === 0) return defaultScenes();
  // A scene source may only point at an existing scene, never at itself.
  for (const sc of scenes) for (const src of sc.sources) if (src.type === 'scene' && (!sceneIds.has(String(src.props.sceneId)) || src.props.sceneId === sc.id)) src.visible = false;
  const active = typeof raw.activeSceneId === 'string' && sceneIds.has(raw.activeSceneId) ? raw.activeSceneId : scenes[0].id;
  return { scenes, activeSceneId: active };
}
