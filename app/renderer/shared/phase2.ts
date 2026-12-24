/**
 * Phase 2 helpers shared by the output page and the operator:
 * bilingual modes, media slides, photo backgrounds, green / transparent output modes.
 * Pure functions, no DOM (unit-tested in phase2.test.ts).
 */

export type BilingualMode = 'both' | 'first' | 'second';
export type OutputMode = 'normal' | 'green' | 'transparent';
export type MediaKind = 'image' | 'video' | 'audio';

/** Chroma-key green used for green-screen output. */
export const GREEN_SCREEN = '#00b140';
/** Engine limits (sanitizeEvent): slide ref 200 characters, bgId 100 characters. */
export const MAX_REF = 200;
export const MAX_BG_ID = 100;

const isRec = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isMode = (v: unknown): v is OutputMode => v === 'normal' || v === 'green' || v === 'transparent';

/**
 * Reads `extras.output[screen|stream]`. The field is requested from Claude 1 (REQUESTS);
 * until AppExtras has it, every window stays 'normal'.
 */
export function readOutputMode(extras: unknown, output: 'screen' | 'stream'): OutputMode {
  if (!isRec(extras) || !isRec(extras.output)) return 'normal';
  const m = extras.output[output];
  return isMode(m) ? m : 'normal';
}

/** A lyric line is `first // second`. Lines without `//` are shown unchanged in every mode. */
export function bilingualLine(line: string, mode: BilingualMode): string {
  if (mode === 'both' || typeof line !== 'string') return line;
  const at = line.indexOf('//');
  if (at < 0) return line;
  const first = line.slice(0, at).trim();
  const second = line.slice(at + 2).replace(/\/\//g, ' ').trim();
  if (mode === 'first') return first || second;
  return second || first;
}

export function applyBilingual(lines: readonly string[], mode: BilingualMode): string[] {
  return lines.map((l) => bilingualLine(l, mode));
}

/** Only local files: an internet address is never loaded by an output. */
export function isLocalFileUrl(url: unknown): url is string {
  if (typeof url !== 'string' || !/^file:\/\//i.test(url)) return false;
  try {
    return new URL(url).protocol === 'file:';
  } catch {
    return false;
  }
}

/** Slide ref for a full-screen media slide. The slide itself is `{ kind: 'blank', lines: [] }`. Returns null when too long or not a local file. */
export function mediaRef(kind: MediaKind, fileUrl: string): string | null {
  if (!isLocalFileUrl(fileUrl)) return null;
  const ref = `media:${kind}:${fileUrl}`;
  return ref.length <= MAX_REF ? ref : null;
}

export function parseMediaRef(ref: unknown): { kind: MediaKind; url: string } | null {
  if (typeof ref !== 'string') return null;
  const m = /^media:(image|video|audio):(.+)$/.exec(ref);
  if (!m || !isLocalFileUrl(m[2])) return null;
  return { kind: m[1] as MediaKind, url: m[2] };
}

export const PHOTO_PREFIX = 'photo:';

/** bgId for a custom photo background. Returns null when too long (bgId max 100) or not a local file. */
export function photoBgId(fileUrl: string): string | null {
  if (!isLocalFileUrl(fileUrl)) return null;
  const id = PHOTO_PREFIX + fileUrl;
  return id.length <= MAX_BG_ID ? id : null;
}

export function parsePhotoBgId(bgId: unknown): string | null {
  if (typeof bgId !== 'string' || !bgId.startsWith(PHOTO_PREFIX)) return null;
  const url = bgId.slice(PHOTO_PREFIX.length);
  return isLocalFileUrl(url) ? url : null;
}
