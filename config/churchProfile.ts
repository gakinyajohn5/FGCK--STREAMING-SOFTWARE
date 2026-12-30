import { CameraSide, ViewLayout } from '../types';

export interface ServicePreset {
  id: string;
  name: string;
  streamLayout: ViewLayout;
  screenLayout: ViewLayout;
}

export interface ChurchProfile {
  churchName: string;
  /** Logo as a data: URL; unset = the built-in logo. */
  logo?: string;
  brand?: { accent: string };
  /** Name of the folder in Videos; kept when the church is renamed. */
  folder?: string;
  shortName: string;
  location: string;
  languages: ('en' | 'sw')[];
  defaultBible: string;
  defaultStreamLabel: string;
  defaultSnoozeMs: number;
  cameraDefaults: {
    askBeforeDisplay: boolean;
    defaultShowOnStream: boolean;
    defaultShowOnScreen: boolean;
    defaultCameraSide: CameraSide;
  };
  presets: ServicePreset[];
}

/** The product's name. Church details come from the setup screen instead. */
export const PRODUCT_NAME = 'NodeFinity Church Studio';

export const CHURCH_PROFILE: ChurchProfile = {
  churchName: 'Our Church',
  shortName: 'Church',
  location: '',
  languages: ['en', 'sw'],
  defaultBible: 'KJV',
  defaultStreamLabel: 'Church Live',
  defaultSnoozeMs: 120_000,
  cameraDefaults: {
    askBeforeDisplay: true,
    defaultShowOnStream: false,
    defaultShowOnScreen: false,
    defaultCameraSide: 'left',
  },
  presets: [
    {
      id: 'praise',
      name: 'Praise & Worship',
      streamLayout: 'lower_third',
      screenLayout: 'full',
    },
    {
      id: 'sermon',
      name: 'Sermon & Scripture',
      streamLayout: 'split',
      screenLayout: 'full',
    },
    {
      id: 'announcements',
      name: 'Notices & Giving',
      streamLayout: 'full',
      screenLayout: 'full',
    },
    {
      id: 'choir',
      name: 'Choir / Special Item',
      streamLayout: 'lower_third',
      screenLayout: 'full',
    },
  ],
};

/** Fixed key for saved screen settings, so renaming the church never loses them. */
export const STORE_ID = 'fgck-kiserian';

export type ChurchSettings = Partial<Pick<ChurchProfile, 'churchName' | 'shortName' | 'location' | 'logo' | 'brand' | 'folder'>> & { needsSetup?: boolean };

/** Accepts only well-formed values; anything else keeps the built-in one. */
export function cleanChurch(raw: unknown): ChurchSettings {
  const r = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const out: ChurchSettings = {};
  const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  if (text(r.churchName, 80)) out.churchName = text(r.churchName, 80);
  if (text(r.shortName, 30)) out.shortName = text(r.shortName, 30);
  if (typeof r.location === 'string') out.location = text(r.location, 80);
  if (typeof r.logo === 'string' && r.logo.length < 1_500_000 && /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(r.logo)) out.logo = r.logo;
  const accent = (r.brand as { accent?: unknown } | undefined)?.accent;
  if (typeof accent === 'string' && /^#[0-9a-f]{6}$/i.test(accent)) out.brand = { accent };
  if (text(r.folder, 30)) out.folder = text(r.folder, 30);
  if (r.needsSetup === true) out.needsSetup = true;
  return out;
}

// In app windows the preload provides the saved details before any other code reads the profile.
export const SAVED_CHURCH = cleanChurch((globalThis as { churchSaved?: unknown }).churchSaved);
export function applyChurch(saved: ChurchSettings): void {
  Object.assign(CHURCH_PROFILE, saved);
  CHURCH_PROFILE.defaultStreamLabel = `${CHURCH_PROFILE.shortName} Live`;
}
applyChurch(SAVED_CHURCH);
