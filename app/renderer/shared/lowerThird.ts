/**
 * Colours of a lower third (coloured bar, strip, text) taken from the church profile.
 * config/churchProfile.ts is not part of this partial copy, so the profile is read defensively: the first valid
 * #hex found under brand / colors / colours / palette / theme / branding is used (names: accent, primary, brand ...).
 * HANDBACK.md asks Claude 1 to confirm the real field names (one line in REQUESTS).
 */
export interface LtColours {
  bar: string;
  strip: string;
  text: string;
}

export const DEFAULT_LT_COLOURS: LtColours = { bar: '#d4a017', strip: '#000000', text: '#ffffff' };

const HEX = /^#[0-9a-f]{3,8}$/i;
const GROUPS = ['brand', 'colors', 'colours', 'palette', 'theme', 'branding'];
const BAR_NAMES = ['accent', 'primary', 'brand', 'main', 'highlight', 'color', 'colour'];
const STRIP_NAMES = ['background', 'dark', 'secondary', 'surface'];
const TEXT_NAMES = ['text', 'foreground', 'light'];

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function pick(profile: unknown, names: string[]): string | null {
  if (!isObj(profile)) return null;
  for (const g of GROUPS) {
    const group = profile[g];
    if (typeof group === 'string' && HEX.test(group) && names.includes('color')) return group;
    if (!isObj(group)) continue;
    for (const n of names) {
      const v = group[n];
      if (typeof v === 'string' && HEX.test(v)) return v;
    }
  }
  return null;
}

export function profileColours(profile: unknown): LtColours {
  return {
    bar: pick(profile, BAR_NAMES) ?? DEFAULT_LT_COLOURS.bar,
    strip: pick(profile, STRIP_NAMES) ?? DEFAULT_LT_COLOURS.strip,
    text: pick(profile, TEXT_NAMES) ?? DEFAULT_LT_COLOURS.text,
  };
}

/** #rgb / #rrggbb + 0..1 alpha -> rgba(...) (the strip is semi-transparent). Other values fall back to black. */
export function withAlpha(hex: string, alpha: number): string {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})([0-9a-f]{2})?$/i.exec(hex);
  const a = Math.min(1, Math.max(0, Number.isFinite(alpha) ? alpha : 0.55));
  if (!m) return `rgba(0, 0, 0, ${a})`;
  const full = m[1].length === 3 ? m[1].split('').map((c) => c + c).join('') : m[1];
  const n = parseInt(full, 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}
