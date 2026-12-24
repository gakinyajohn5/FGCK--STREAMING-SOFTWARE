/** Effect filters (chroma key, luma key, sharpen) and show / hide transitions for one source's box. */
import type { SourceFilters, SourceFx } from '../../shared/scenes';

/** Last row of an SVG colour matrix: the new alpha. Keyed colour gives 0, everything else 1. */
export function keyRow(key: NonNullable<SourceFilters['key']>, strength: number): number[] {
  const k = 8;
  if (key === 'black') {
    const t = 0.02 + strength * 0.4;
    return [0.2126 * k, 0.7152 * k, 0.0722 * k, 0, -k * t];
  }
  const t = 0.4 - strength * 0.38;
  const g = key === 'green' ? -k : k / 2;
  const b = key === 'blue' ? -k : k / 2;
  return [k / 2, g, b, 0, 1 + k * t];
}

const NS = 'http://www.w3.org/2000/svg';
let defs: SVGSVGElement | null = null;
function node(parent: Element, name: string, attrs: Record<string, string>): void {
  const el = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  parent.append(el);
}
/** Returns a url(#...) for the key and sharpen settings, making the SVG filter once per setting. */
function svgFilter(f: SourceFilters): string {
  if (!f.key && !f.sharpen) return '';
  const strength = f.keyStrength ?? 0.5, sharp = f.sharpen ?? 0;
  const id = `fk-${f.key ?? 'none'}-${Math.round(strength * 100)}-${Math.round(sharp * 100)}`;
  if (!document.getElementById(id)) {
    if (!defs) {
      defs = document.createElementNS(NS, 'svg');
      defs.setAttribute('width', '0');
      defs.setAttribute('height', '0');
      defs.style.position = 'absolute';
      document.body.append(defs);
    }
    const filter = document.createElementNS(NS, 'filter');
    filter.id = id;
    filter.setAttribute('color-interpolation-filters', 'sRGB');
    let last = 'SourceGraphic';
    if (sharp) {
      node(filter, 'feConvolveMatrix', { order: '3', preserveAlpha: 'true', kernelMatrix: `0 ${-sharp} 0 ${-sharp} ${1 + 4 * sharp} ${-sharp} 0 ${-sharp} 0`, result: 'sharp' });
      last = 'sharp';
    }
    if (f.key) {
      node(filter, 'feColorMatrix', { in: last, type: 'matrix', values: `1 0 0 0 0 0 1 0 0 0 0 0 1 0 0 ${keyRow(f.key, strength).join(' ')}`, result: 'mask' });
      // "in" keeps parts that were already see-through see-through
      node(filter, 'feComposite', { in: last, in2: 'mask', operator: 'in' });
    }
    defs.append(filter);
  }
  return `url(#${id})`;
}

export function filterCss(f: SourceFilters | undefined): string {
  if (!f) return '';
  return `${svgFilter(f)} brightness(${f.brightness}) contrast(${f.contrast}) saturate(${f.saturate}) hue-rotate(${f.hue ?? 0}deg) blur(${f.blur}px)`.trim();
}

/** Animates the box in or out. Uses translate and clip-path so rotation and flips are left alone. */
export function playFx(el: HTMLElement, fx: SourceFx, out: boolean): Animation | null {
  if (typeof el.animate !== 'function') return null;
  if (fx.kind === 'wipe' || fx.kind === 'black') {
    // Soft wipe slides a feathered mask across; "black" dips the brightness.
    if (fx.kind === 'wipe') Object.assign(el.style, { maskImage: 'linear-gradient(90deg, #000 40%, transparent 60%)', maskSize: '300% 100%' });
    const from: Keyframe = fx.kind === 'wipe' ? { maskPosition: '100% 0' } : { filter: 'brightness(0)', opacity: 0 };
    const to: Keyframe = fx.kind === 'wipe' ? { maskPosition: '0% 0' } : { filter: el.style.filter || 'brightness(1)', opacity: el.style.opacity || '1' };
    const mid: Keyframe[] = fx.kind === 'black' ? [{ filter: 'brightness(0)', opacity: el.style.opacity || '1' }] : [];
    const frames = [from, ...mid, to];
    const anim = el.animate(out ? frames.reverse() : frames, { duration: fx.ms, easing: 'ease-in-out', fill: out ? 'forwards' : 'none' });
    if (!out) anim.addEventListener('finish', () => { el.style.maskImage = ''; el.style.maskSize = ''; });
    return anim;
  }
  const clip = el.style.clipPath || 'inset(0% 0% 0% 0%)';
  const away: Keyframe = fx.kind === 'slide' ? { translate: '-1280px 0' } : fx.kind === 'swipe' ? { clipPath: 'inset(0% 100% 0% 0%)' } : { opacity: 0 };
  const here: Keyframe = fx.kind === 'slide' ? { translate: '0 0' } : fx.kind === 'swipe' ? { clipPath: clip } : { opacity: el.style.opacity || '1' };
  return el.animate(out ? [here, away] : [away, here], { duration: fx.ms, easing: 'ease-in-out', fill: out ? 'forwards' : 'none' });
}
