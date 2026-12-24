/**
 * Small helpers shared by the Add Source window, the Properties window and the camera strip.
 * `ndi` is a new source type (AI 2 / merge adds it to app/shared/scenes.ts). Until that file has it, the
 * operator builds the source through makeAny() so this folder compiles with and without the new type.
 */
import { makeSource, type Source, type SourceProps, type SourceType } from '../../../shared/scenes';

export type AnyType = SourceType | 'ndi' | 'video-online';

/**
 * Same as makeSource() but also knows `ndi` (full stage, "contain", like a camera) and `video-online`
 * (full stage; YouTube / Vimeo embed). Until app/shared/scenes.ts lists them (see HANDBACK.md > REQUESTS) the type is cast.
 */
export function makeAny(type: AnyType, name: string, props: SourceProps = {}): Source {
  if (type === 'ndi') return { ...makeSource('camera', name, props), type: 'ndi' as unknown as SourceType };
  if (type === 'video-online') return { ...makeSource('browser', name, { playing: false, volume: 1, muted: false, hideWhenFinished: false, audioTo: 'screen', ...props }), type: 'video-online' as unknown as SourceType, fit: 'contain' };
  return makeSource(type, name, props);
}

export const isNdi = (s: Source): boolean => (s.type as string) === 'ndi';
export const isOnlineVideo = (s: Source): boolean => (s.type as string) === 'video-online';
export const isBuiltIn = (s: Source): boolean => s.type === 'background' || s.type === 'words';

export const h = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
};

/** A label line: text on the left, the control on the right. */
export function line(label: string, control: HTMLElement): HTMLLabelElement {
  const l = h('label', 'se-line');
  l.append(h('span', '', label), control);
  return l;
}

export function numberProp(s: Source, key: string, fallback: number): number {
  const v = s.props[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}
export function boolProp(s: Source, key: string, fallback: boolean): boolean {
  const v = s.props[key];
  return typeof v === 'boolean' ? v : fallback;
}
export function strProp(s: Source, key: string, fallback = ''): string {
  const v = s.props[key];
  return typeof v === 'string' ? v : fallback;
}

/** "Easter Photo.png" -> "Easter Photo" (for a default source name). */
export const baseName = (file: string): string => file.replace(/\.[a-z0-9]{1,5}$/i, '').slice(0, 100) || file;

export const isHttpUrl = (v: string): boolean => {
  try {
    const u = new URL(v);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
};
